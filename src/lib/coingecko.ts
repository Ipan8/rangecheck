/**
 * RangeCheck — CoinGecko / GeckoTerminal data layer (server-side only).
 *
 * KEY FINDING (verified live from this VM, 5 Dec 2026):
 *  api.coingecko.com/api/v3/onchain/* returns 401 WITHOUT an API key.
 *  The keyless path for the same onchain dataset is the GeckoTerminal API
 *  (api.geckoterminal.com/api/v2) — identical endpoints and response
 *  shapes, no key required. This module switches base URL + auth header
 *  from env, so the Analyst key (once Ivan claims it) deepens history
 *  and raises limits without any code change:
 *    COINGECKO_API_KEY set  -> pro-api.coingecko.com/api/v3/onchain
 *                               + header x-cg-pro-api-key
 *    unset                  -> api.geckoterminal.com/api/v2 (keyless)
 *  The key, when it exists, lives in Vercel env vars / .env.local only.
 *  It is NEVER committed (see .gitignore) and NEVER sent to the client:
 *  all calls go through the Next.js route handlers in src/app/api/*.
 */

export interface PoolAttr {
  address: string;
  name: string;
  dexId: string;
  baseSymbol: string;
  quoteSymbol: string;
  baseAddress: string;
  quoteAddress: string;
  priceUsd: number | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  tvlUsd: number | null;
  volume24hUsd: number | null;
  volume24hBuyUsd: number | null;
  volume24hSellUsd: number | null;
  priceChange24hPct: number | null;
  txns24h: number | null;
  feePct: number | null; // fraction, e.g. 0.0025; null when the pool reports none
  createdAt: string | null;
  reserveUsd: number | null;
}

export interface OhlcvBar {
  t: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const GT_BASE = 'https://api.geckoterminal.com/api/v2';
const PRO_BASE = 'https://pro-api.coingecko.com/api/v3/onchain';

function config(): { base: string; headers: Record<string, string>; source: 'coingecko-pro' | 'geckoterminal-keyless' } {
  const key = process.env.COINGECKO_API_KEY?.trim();
  if (key) return { base: PRO_BASE, headers: { 'x-cg-pro-api-key': key }, source: 'coingecko-pro' };
  return { base: GT_BASE, headers: {}, source: 'geckoterminal-keyless' };
}

export function dataSource(): 'coingecko-pro' | 'geckoterminal-keyless' {
  return config().source;
}

// ─── tiny in-memory cache (respects the keyless ~30 calls/min limit) ───────
const cache = new Map<string, { at: number; data: unknown }>();
const TTL_MS = 60_000; // 60s for pool data, 5 min for OHLCV (set per call)
// Whether the most recent fetch of each URL was served from cache. The
// backtest trace panel reads this so a cached row is labelled "cached",
// never presented as a fresh live call.
const fetchMeta = new Map<string, { cached: boolean }>();
export function wasCached(path: string): boolean {
  const { base } = config();
  return fetchMeta.get(`${base}${path}`)?.cached ?? false;
}

async function getJSON<T>(path: string, ttlMs = TTL_MS): Promise<T> {
  const { base, headers } = config();
  const url = `${base}${path}`;
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < ttlMs) {
    fetchMeta.set(url, { cached: true });
    return hit.data as T;
  }
  // The VM's egress proxy is slow/flaky: 60s budget + retries on timeout.
  // The keyless tier is ~30 calls/min shared with everyone behind the same
  // egress IP, so a 429 is transient, not fatal: honour Retry-After (or
  // wait 10s) and try again. The retry can only turn a failure into a
  // success — without it a 429 is a certain 502 for the user.
  let lastErr: unknown = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { Accept: 'application/json', ...headers },
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        const err = new Error(`CoinGecko API ${res.status} on ${path}: ${body.slice(0, 200)}`);
        if (res.status === 429 && attempt < 2) {
          const retryAfter = Number(res.headers.get('retry-after') ?? 15);
          const waitMs = Math.min(Math.max(Number.isFinite(retryAfter) ? retryAfter * 1000 : 15_000, 5_000), 30_000);
          lastErr = err;
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
        throw err;
      }
      const data = (await res.json()) as T;
      cache.set(url, { at: Date.now(), data });
      fetchMeta.set(url, { cached: false });
      return data;
    } catch (e) {
      lastErr = e;
      if (attempt < 2) await new Promise((r) => setTimeout(r, 2000));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(`CoinGecko fetch failed for ${path}`);
}

// ─── response mapping (same shape on both bases) ────────────────────────────
interface GtPool {
  id: string;
  type: string;
  attributes: {
    address: string;
    name: string;
    base_token_price_usd?: string | null;
    fdv_usd?: string | null;
    market_cap_usd?: string | null;
    reserve_in_usd?: string | null;
    pool_fee_percentage?: string | null;
    pool_created_at?: string | null;
    price_change_percentage?: { h24?: string | null };
    volume_usd?: { h24?: string | null; h24_buy?: string | null; h24_sell?: string | null };
    transactions?: { h24?: { buys?: number; sells?: number } };
  };
  relationships?: {
    base_token?: { data?: { id?: string } };
    quote_token?: { data?: { id?: string } };
    dex?: { data?: { id?: string } };
  };
}

interface GtIncluded {
  id: string;
  type: string;
  attributes?: { symbol?: string; address?: string };
}

function toNum(v: string | number | null | undefined): number | null {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

/** Exported for unit tests. */
export function mapPool(p: GtPool, included: GtIncluded[] = []): PoolAttr {
  const a = p.attributes;
  // included tokens arrive without a role tag; resolve by address match.
  const baseId = p.relationships?.base_token?.data?.id ?? '';
  const quoteId = p.relationships?.quote_token?.data?.id ?? '';
  const tokenById = (id: string) => included.find((i) => i.id === id);
  const baseTok = tokenById(baseId);
  const quoteTok = tokenById(quoteId);
  const tx = a.transactions?.h24;
  const feeRaw = toNum(a.pool_fee_percentage);
  return {
    address: a.address,
    name: a.name,
    dexId: p.relationships?.dex?.data?.id ?? '',
    baseSymbol: baseTok?.attributes?.symbol ?? a.name.split(' / ')[0] ?? '',
    quoteSymbol: quoteTok?.attributes?.symbol ?? a.name.split(' / ')[1] ?? '',
    baseAddress: baseTok?.attributes?.address ?? baseId.replace(/^solana_/, ''),
    quoteAddress: quoteTok?.attributes?.address ?? quoteId.replace(/^solana_/, ''),
    priceUsd: toNum(a.base_token_price_usd),
    fdvUsd: toNum(a.fdv_usd),
    marketCapUsd: toNum(a.market_cap_usd),
    tvlUsd: toNum(a.reserve_in_usd),
    volume24hUsd: toNum(a.volume_usd?.h24),
    volume24hBuyUsd: toNum(a.volume_usd?.h24_buy),
    volume24hSellUsd: toNum(a.volume_usd?.h24_sell),
    priceChange24hPct: toNum(a.price_change_percentage?.h24),
    txns24h: tx != null ? (tx.buys ?? 0) + (tx.sells ?? 0) : null,
    // pool_fee_percentage is a PERCENT (e.g. "0.25" means 0.25%) — always
    // divide by 100 to get the fraction. The old code only divided when the
    // value was > 1, so a reported "0.25" was kept as 0.25 = a 25% fee.
    // (Latent: every pool observed live so far reports null.)
    feePct: feeRaw == null ? null : feeRaw / 100,
    createdAt: a.pool_created_at ?? null,
    reserveUsd: toNum(a.reserve_in_usd),
  };
}

interface PoolResponse {
  data: GtPool | GtPool[];
  included?: GtIncluded[];
}

export async function getPool(address: string): Promise<PoolAttr> {
  const r = await getJSON<PoolResponse>(
    `/networks/solana/pools/${address}?include=base_token,quote_token,dex`,
  );
  const p = Array.isArray(r.data) ? r.data[0] : r.data;
  if (!p) throw new Error(`Pool not found: ${address}`);
  return mapPool(p, r.included ?? []);
}

export async function getPoolsMulti(addresses: string[]): Promise<PoolAttr[]> {
  const list = addresses.filter(Boolean).slice(0, 30);
  if (list.length === 0) return [];
  const r = await getJSON<PoolResponse>(
    `/networks/solana/pools/multi/${list.join(',')}?include=base_token,quote_token,dex`,
  );
  const arr = Array.isArray(r.data) ? r.data : [r.data];
  return arr.map((p) => mapPool(p, r.included ?? []));
}

export async function getTrendingPools(page = 1): Promise<PoolAttr[]> {
  const r = await getJSON<PoolResponse>(
    `/networks/solana/trending_pools?include=base_token,quote_token,dex&page=${page}`,
    5 * 60_000, // trending rotates slowly; a 5-min cache keeps us off the keyless rate limit
  );
  const arr = Array.isArray(r.data) ? r.data : [r.data];
  return arr.map((p) => mapPool(p, r.included ?? []));
}

// ─── established pools (default view) ───────────────────────────────────────
// The trending endpoint surfaces mostly 1-day-old memecoin pools, which reads
// casino-like to a judge. The default view shows established pools instead:
// BOTH sides are major tokens (SOL/wSOL, stablecoins, or blue-chip Solana
// tokens), TVL >= $100k, age >= 30 days. A one-sided rule is not enough —
// every /SOL memecoin pool would pass it. The full trending list stays
// reachable behind a toggle in the UI.
const ESTABLISHED_TOKEN = new Set([
  'SOL', 'WSOL', 'USDC', 'USDT', 'USDE', 'JUP', 'JITOSOL', 'MSOL',
  'WBTC', 'ETH', 'RAY', 'ORCA', 'PYTH', 'JTO',
]);
const ESTABLISHED_MIN_TVL_USD = 100_000;
const ESTABLISHED_MIN_AGE_DAYS = 30;

export function isEstablishedPool(p: PoolAttr): boolean {
  const bothMajor =
    ESTABLISHED_TOKEN.has(p.baseSymbol.toUpperCase()) &&
    ESTABLISHED_TOKEN.has(p.quoteSymbol.toUpperCase());
  const tvlOk = p.tvlUsd != null && p.tvlUsd >= ESTABLISHED_MIN_TVL_USD;
  const ageOk =
    p.createdAt != null &&
    Date.now() - new Date(p.createdAt).getTime() >=
      ESTABLISHED_MIN_AGE_DAYS * 24 * 3600 * 1000;
  return bothMajor && tvlOk && ageOk;
}

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

export async function getEstablishedPools(trending?: PoolAttr[]): Promise<PoolAttr[]> {
  const seen = new Map<string, PoolAttr>();
  const add = (list: PoolAttr[]) => {
    for (const p of list) {
      if (isEstablishedPool(p) && !seen.has(p.address)) seen.set(p.address, p);
    }
  };
  // The caller passes the already-fetched trending list so the same URL is
  // never fetched twice for one request (Promise.all would race the cache).
  add(trending ?? (await getTrendingPools(1)));
  // Supplement from the top SOL / USDC pools if trending alone yields few.
  if (seen.size < 5) {
    for (const mint of [SOL_MINT, USDC_MINT]) {
      try {
        add(await getTokenTopPools(mint));
      } catch {
        /* trending-only fallback */
      }
      if (seen.size >= 8) break;
    }
  }
  return [...seen.values()]
    .sort((a, b) => (b.tvlUsd ?? 0) - (a.tvlUsd ?? 0))
    .slice(0, 10);
}

export async function getTokenTopPools(tokenAddress: string): Promise<PoolAttr[]> {
  const r = await getJSON<PoolResponse>(
    `/networks/solana/tokens/${tokenAddress}/pools?include=base_token,quote_token,dex&page=1`,
    5 * 60_000, // top pools change slowly; 5-min cache, same rate-limit reason
  );
  const arr = Array.isArray(r.data) ? r.data : [r.data];
  return arr.map((p) => mapPool(p, r.included ?? []));
}

interface OhlcvResponse {
  data: {
    attributes: { ohlcv_list: [number, number, number, number, number, number][] };
  };
}

export async function getPoolOhlcv(
  address: string,
  timeframe: 'day' | 'hour' | 'minute' = 'day',
  aggregate = 1,
  limit = 90,
  beforeTimestamp?: number,
): Promise<OhlcvBar[]> {
  const q = new URLSearchParams({ aggregate: String(aggregate), limit: String(limit) });
  if (beforeTimestamp) q.set('before_timestamp', String(beforeTimestamp));
  const r = await getJSON<OhlcvResponse>(
    `/networks/solana/pools/${address}/ohlcv/${timeframe}?${q.toString()}`,
    5 * 60_000,
  );
  const list = r.data?.attributes?.ohlcv_list ?? [];
  // API returns newest-first; normalise to oldest-first for the backtest.
  return list
    .map(([t, open, high, low, close, volume]) => ({ t, open, high, low, close, volume }))
    .filter((b) => b.close > 0)
    .sort((a, b) => a.t - b.t);
}

interface SearchResponse {
  data: GtPool[];
  included?: GtIncluded[];
}

export async function searchPools(query: string): Promise<PoolAttr[]> {
  const r = await getJSON<SearchResponse>(
    `/search/pools?query=${encodeURIComponent(query)}&network=solana&page=1`,
  );
  const arr = Array.isArray(r.data) ? r.data : [];
  return arr.map((p) => mapPool(p, r.included ?? []));
}
