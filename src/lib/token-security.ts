/**
 * RangeCheck — token-security signal (server-side only).
 *
 * For the selected pool's BASE token, read from Solana MAINNET RPC:
 *   - mint authority + freeze authority (via @solana-program/token
 *     `fetchMint` — the mint account decodes both authorities + supply)
 *   - top-10 holder share (via `getTokenLargestAccounts`, top 20 accounts)
 *
 * Why RPC, not the GeckoTerminal token endpoint: the token endpoint does
 * not return mint/freeze authority or holders (verified 6 Dec 2026).
 *
 * HONESTY RULE — no AMM subtraction: the top-10 figure is the raw sum of
 * the ten largest token accounts divided by total supply. DEX liquidity
 * vaults sit in those accounts, so the label says so explicitly:
 * "Top-10 holders: X% of supply (includes DEX liquidity vaults)". We do
 * NOT claim vaults were subtracted — vault accounts cannot be reliably
 * identified, and guessing would be a fabricated adjustment.
 *
 * This fetch NEVER fails the backtest: every failure path returns nulls
 * with a short reason, and the UI renders `n/a` + reason, never a guess.
 */

import { address, createSolanaRpc, type Address, type Option } from '@solana/kit';
import { fetchMint } from '@solana-program/token';

const MAINNET_RPC_URL = 'https://api.mainnet-beta.solana.com';
const CACHE_TTL_MS = 5 * 60_000;
const FETCH_TIMEOUT_MS = 20_000;

/** Stablecoins keep mint authority by design — never a red flag for them. */
const STABLECOIN_SYMBOLS = new Set(['USDC', 'USDT', 'USDE']);

export function isStablecoinSymbol(symbol: string | null | undefined): boolean {
  return symbol != null && STABLECOIN_SYMBOLS.has(symbol.toUpperCase());
}

export type AuthorityState = 'none' | 'active';

/** Pure: decode a kit Option<Address> into 'none' | 'active'. Exported for tests. */
export function authorityState(opt: Option<Address> | null | undefined): AuthorityState {
  return opt != null && typeof opt === 'object' && opt.__option === 'Some' ? 'active' : 'none';
}

/**
 * Pure: top-10 holder share of total supply, in percent.
 * `top10UiAmounts` are the uiAmount values of the ten largest accounts;
 * `supplyRaw` is the mint's raw supply (bigint) with `decimals`.
 * Returns null when the supply is zero/unknown so the UI renders n/a.
 * Exported for tests.
 */
export function top10SharePct(
  top10UiAmounts: (number | null)[],
  supplyRaw: bigint,
  decimals: number,
): number | null {
  if (supplyRaw <= BigInt(0) || !(decimals >= 0)) return null;
  const supplyUi = Number(supplyRaw) / Math.pow(10, decimals);
  if (!(supplyUi > 0) || !Number.isFinite(supplyUi)) return null;
  const top10 = top10UiAmounts.reduce(
    (sum: number, v) => sum + (typeof v === 'number' && Number.isFinite(v) ? v : 0),
    0,
  );
  return (top10 / supplyUi) * 100;
}

export interface TokenSecurity {
  /** The mint address that was checked. */
  mint: string;
  mintAuthority: AuthorityState;
  freezeAuthority: AuthorityState;
  /** Top-10 holder share of total supply (%), null when it could not be computed. */
  top10SharePct: number | null;
  /** Reason the top-10 figure is missing (null when present). */
  top10Error: string | null;
  /** ISO timestamp of the RPC fetch. */
  fetchedAt: string;
}

export interface TokenSecurityOutcome {
  security: TokenSecurity | null;
  /** Reason the whole check is unavailable (null when `security` is present). */
  error: string | null;
}

const cache = new Map<string, { at: number; outcome: TokenSecurityOutcome }>();

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${label} timed out`)), ms)),
  ]);
}

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * Short, user-facing reason for an RPC failure. Raw upstream error text is
 * never surfaced: it can contain long encoded blobs and is unreadable in
 * the UI (QC Round 1, F9 — no raw upstream errors anywhere in the UI).
 * Exported for tests.
 */
export function shortRpcReason(e: unknown): string {
  const raw = e instanceof Error ? e.message : 'RPC request failed';
  if (raw.includes('429')) return 'public RPC rate-limited this call — retry in a bit';
  if (raw.includes('fetch failed')) return 'request failed — the public RPC may be rate-limiting this call';
  return 'request failed — try again';
}

/**
 * Fetch the token-security signal for one mint. Server-side only.
 * 1 mint fetch + 1 largest-accounts fetch, cached ~5 min per mint.
 * Never throws for a bad mint / RPC failure — returns nulls with a reason.
 */
export async function getTokenSecurity(mintAddress: string): Promise<TokenSecurityOutcome> {
  const mint = (mintAddress ?? '').trim();
  if (!BASE58_RE.test(mint)) {
    return { security: null, error: 'not a valid mint address' };
  }
  const hit = cache.get(mint);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.outcome;

  const outcome = await fetchTokenSecurity(mint);
  cache.set(mint, { at: Date.now(), outcome });
  return outcome;
}

async function fetchTokenSecurity(mint: string): Promise<TokenSecurityOutcome> {
  const rpc = createSolanaRpc(MAINNET_RPC_URL);
  let mintAccount;
  try {
    mintAccount = await withTimeout(fetchMint(rpc, address(mint)), FETCH_TIMEOUT_MS, 'Solana RPC mint fetch');
  } catch (e) {
    // Token-2022 mints do not decode as SPL Token mints — that is a data
    // limitation, not a verdict on the token.
    return { security: null, error: `token data unavailable (${shortRpcReason(e)})` };
  }
  const fetchedAt = new Date().toISOString();
  const { mintAuthority, freezeAuthority, supply, decimals } = mintAccount.data;

  let top10: number | null = null;
  let top10Error: string | null = null;
  try {
    const res = await withTimeout(
      rpc.getTokenLargestAccounts(address(mint)).send(),
      FETCH_TIMEOUT_MS,
      'Solana RPC largest-accounts fetch',
    );
    const accounts = res.value ?? [];
    const uiAmounts = accounts.slice(0, 10).map((a) => {
      if (typeof a.uiAmount === 'number') return a.uiAmount;
      const raw = Number(a.amount);
      return Number.isFinite(raw) ? raw / Math.pow(10, a.decimals) : null;
    });
    top10 = top10SharePct(uiAmounts, supply, decimals);
    if (top10 == null) top10Error = 'supply is zero or unknown';
  } catch (e) {
    top10Error = `holder data unavailable (${shortRpcReason(e)})`;
  }

  return {
    security: {
      mint,
      mintAuthority: authorityState(mintAuthority),
      freezeAuthority: authorityState(freezeAuthority),
      top10SharePct: top10,
      top10Error,
      fetchedAt,
    },
    error: null,
  };
}
