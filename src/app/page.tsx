'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { aprQuality, resolveFeePct } from '@/lib/lp-math';
import type { Holding } from '@/components/WalletPanel';

// Wallet UI is client-only (Wallet Standard discovery reads browser state
// that does not exist during SSR — rendering it server-side causes a
// React hydration mismatch, error #418).
const WalletPanel = dynamic(
  () => import('@/components/WalletPanel').then((m) => m.WalletPanel),
  { ssr: false, loading: () => <div className="card"><p className="muted">Loading wallets…</p></div> },
);

interface Pool {
  address: string;
  name: string;
  dexId: string;
  baseSymbol: string;
  quoteSymbol: string;
  baseAddress: string;
  quoteAddress: string;
  priceUsd: number | null;
  fdvUsd: number | null;
  tvlUsd: number | null;
  volume24hUsd: number | null;
  priceChange24hPct: number | null;
  txns24h: number | null;
  feePct: number | null;
  createdAt: string | null;
}

interface ProvenanceEntry {
  endpoint?: string;
  source?: string;
  timeframe?: 'day' | 'hour';
  candles?: number;
  fetchedAt?: string;
  error?: string;
}

interface TokenSecurityData {
  mint: string;
  mintAuthority: 'none' | 'active';
  freezeAuthority: 'none' | 'active';
  top10SharePct: number | null;
  top10Error: string | null;
  fetchedAt: string;
}

interface BacktestResponse {
  source: string;
  generatedAt: string;
  timeframeUsed: 'day' | 'hour';
  trace: { endpoint: string; status: number; detail: string; fetchedAt?: string }[];
  provenance: {
    feeApr: ProvenanceEntry;
    backtest: ProvenanceEntry;
    realizedVol: ProvenanceEntry;
    tokenSecurity: ProvenanceEntry;
  };
  tokenSecurity: TokenSecurityData | null;
  tokenSecurityError: string | null;
  realizedVolAnnualizedPct: number | null;
  realizedVolReason: 'too-little-history' | 'load-failed' | null;
  realizedVolCloses: number;
  pool: Pool & { feePctReported: number | null; baseSymbol: string };
  plan: {
    kind: string;
    sizeUsd: number;
    binsBelow: number;
    binsAbove: number;
    binStepBps: number;
    days: number;
    feePctUsed: number;
    feePctAssumed: boolean;
  };
  feeApr24h: number | null;
  backtest: {
    candlesUsed: number;
    fromTs: number;
    toTs: number;
    entryPrice: number;
    exitPrice: number;
    priceChangePct: number;
    feeIncomeUsd: number;
    feeIncomePct: number;
    ilUsd: number;
    ilPct: number;
    hodlReturnPct: number;
    netUsd: number;
    netPct: number;
    maxDrawdownPct: number;
    timeInRangePct: number;
    breakevenDay: number | null;
    series: { t: number; valueUsd: number; feesUsd: number; netPct: number; hodlUsd: number; inRange: boolean; ilPct: number }[];
  };
  worstCase: { movePct: number; ilPct: number; inRange: boolean }[];
  breakevenMoves: { up: number | null; down: number | null };
  disclaimer: string;
}

interface CompareRow {
  address: string;
  name: string;
  dex: string;
  tvlUsd: number | null;
  volume24hUsd: number | null;
  feePctReported: number | null;
  selected?: boolean;
  candlesUsed?: number;
  timeframeUsed?: 'day' | 'hour';
  netPct?: number;
  feeIncomePct?: number;
  ilPct?: number;
  maxDrawdownPct?: number;
  timeInRangePct?: number;
  breakevenDay?: number | null;
  error?: string;
}

interface CompareResponse {
  source: string;
  plan: { kind: string; sizeUsd: number; days: number };
  pools: CompareRow[];
}

const fmtUsd = (n: number | null | undefined, d = 2) =>
  n == null || !Number.isFinite(n) ? '—' : `$${n.toLocaleString(undefined, { maximumFractionDigits: d, minimumFractionDigits: 0 })}`;
const fmtPct = (n: number | null | undefined, d = 2) =>
  n == null || !Number.isFinite(n) ? '—' : `${n >= 0 ? '+' : ''}${n.toFixed(d)}%`;
// A breakeven move below 1% is not "0%" — fmtPct(x, 0) would round it to
// "+0%", which reads as "no move at all". Show the bound instead (N1).
const fmtBreakevenMove = (n: number | null | undefined) =>
  n == null || !Number.isFinite(n) ? '—' : Math.abs(n) < 1 ? '<1%' : fmtPct(n, 0);
// A drawdown is a loss magnitude — never show it with a "+" sign (F11).
const fmtLoss = (n: number | null | undefined, d = 2) =>
  n == null || !Number.isFinite(n) ? '—' : `${Math.abs(n).toFixed(d)}%`;
// Upstream errors arrive as raw strings with JSON blobs and ref_ids —
// never show those verbatim. Map to a short human sentence (F9).
const friendlyError = (e: unknown): string => {
  const msg = e instanceof Error ? e.message : 'Request failed';
  if (msg.includes('429')) return 'CoinGecko rate limit — wait a few seconds and retry.';
  if (msg.includes('404')) return 'No data found for that pool — it may be too new or delisted.';
  const head = msg.split('{')[0].trim();
  return head.length > 0 ? head.slice(0, 160) : 'Request failed — try again.';
};
const fmtDate = (ts: number) => new Date(ts * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const fmtTime = (iso: string | null | undefined) => {
  if (!iso) return 'n/a';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? 'n/a' : d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
};
const STABLECOIN_SYMBOLS = new Set(['USDC', 'USDT', 'USDE']);
const isStablecoin = (s: string | null | undefined) => s != null && STABLECOIN_SYMBOLS.has(s.toUpperCase());

// Minimal inline SVG icon set (one consistent stroke) for section headers
// and module tiles — no emoji, no icon font, no new dependency.
const svgProps = {
  width: 18,
  height: 18,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};
const I = {
  search: (<svg {...svgProps}><circle cx="11" cy="11" r="7" /><line x1="16.5" y1="16.5" x2="21" y2="21" /></svg>),
  grid: (<svg {...svgProps}><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></svg>),
  shield: (<svg {...svgProps}><path d="M12 3l7 3v5c0 4.5-3 8.5-7 10-4-1.5-7-5.5-7-10V6l7-3z" /></svg>),
  chart: (<svg {...svgProps}><path d="M3 17l6-6 4 4 8-8" /></svg>),
  layers: (<svg {...svgProps}><path d="M12 3l9 5-9 5-9-5 9-5z" /><path d="M3 13l9 5 9-5" /></svg>),
  list: (<svg {...svgProps}><line x1="8" y1="6" x2="21" y2="6" /><line x1="8" y1="12" x2="21" y2="12" /><line x1="8" y1="18" x2="21" y2="18" /><circle cx="3.5" cy="6" r="0.5" /><circle cx="3.5" cy="12" r="0.5" /><circle cx="3.5" cy="18" r="0.5" /></svg>),
  sliders: (<svg {...svgProps}><line x1="4" y1="7" x2="20" y2="7" /><line x1="4" y1="12" x2="20" y2="12" /><line x1="4" y1="17" x2="20" y2="17" /><circle cx="9" cy="7" r="2" /><circle cx="15" cy="12" r="2" /><circle cx="7" cy="17" r="2" /></svg>),
  wallet: (<svg {...svgProps}><path d="M3 7a2 2 0 012-2h14a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" /><line x1="3" y1="10" x2="21" y2="10" /></svg>),
  home: (<svg {...svgProps}><path d="M3 11l9-8 9 8" /><path d="M5 10v10h14V10" /></svg>),
  dollar: (<svg {...svgProps}><line x1="12" y1="2" x2="12" y2="22" /><path d="M17 6.5c0-1.5-2.2-2.5-5-2.5s-5 1-5 2.5 1.5 2.3 5 3c3.5.7 5 1.5 5 3s-2.2 2.5-5 2.5-5-1-5-2.5" /></svg>),
};

// Per-number provenance (F8): one quiet source line under a figure — the
// endpoint + fetch time live in the title attribute, not on the page.
// Missing provenance renders n/a with a reason, never a bare dash (F9).
function Prov({ entry, short }: { entry: ProvenanceEntry | null | undefined; short: string }) {
  if (!entry) return <p className="prov">n/a — provenance unavailable</p>;
  if (entry.error) return <p className="prov">n/a — {entry.error}</p>;
  const extra = entry.candles != null ? ` · ${entry.candles} candles` : '';
  return (
    <p className="prov" title={`${entry.endpoint ?? ''}${extra} · fetched ${entry.fetchedAt ?? 'unknown'}`}>
      {short} · {fmtTime(entry.fetchedAt)}
    </p>
  );
}

function feeAprOf(p: Pool): number | null {
  if (p.volume24hUsd == null || p.tvlUsd == null || p.tvlUsd <= 0) return null;
  // One shared assumed-fee source with the backtest (resolveFeePct): the
  // table APR and the result APR must be the same number for the same pool.
  const fee = resolveFeePct(p.feePct, p.dexId).fee;
  return (p.volume24hUsd * 365 * fee) / p.tvlUsd;
}

function NetChart({ series, sizeUsd }: { series: BacktestResponse['backtest']['series']; sizeUsd: number }) {
  const W = 640;
  const H = 180;
  const pad = 8;
  const vals = series.map((s) => s.netPct);
  // HODL benchmark as % vs entry size. The gap between the two lines is
  // fees + IL (net minus HODL return) — NOT the IL alone.
  const hodlVals = series.map((s) => ((s.hodlUsd - sizeUsd) / sizeUsd) * 100);
  const min = Math.min(0, ...vals, ...hodlVals);
  const max = Math.max(0, ...vals, ...hodlVals);
  const span = max - min || 1;
  const x = (i: number) => pad + (i / Math.max(1, series.length - 1)) * (W - pad * 2);
  const y = (v: number) => pad + (1 - (v - min) / span) * (H - pad * 2);
  const points = series.map((s, i) => `${x(i)},${y(s.netPct)}`).join(' ');
  const hodlPoints = series.map((s, i) => `${x(i)},${y(hodlVals[i])}`).join(' ');
  const zeroY = y(0);
  // Min/max labels: sit next to their line points, clamped inside the
  // chart, with a card-coloured chip behind the text so they never sit on
  // the line or the edge (QC Round 2, N3 — a flat series put "+0.00% min"
  // on the line itself, struck through at the bottom edge).
  const maxText = `${fmtPct(max)} max`;
  const minText = `${fmtPct(min)} min`;
  const labelW = (t: string) => t.length * 6.5 + 6;
  let maxLabelY = Math.min(Math.max(y(max) + 14, pad + 11), H - pad - 2);
  const minLabelY = Math.min(Math.max(y(min) - 6, pad + 11), H - pad - 2);
  if (Math.abs(maxLabelY - minLabelY) < 13) maxLabelY = Math.max(minLabelY - 14, pad + 11);
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Net PnL vs HODL over the backtest window">
        <line x1={pad} y1={zeroY} x2={W - pad} y2={zeroY} stroke="#888" strokeDasharray="2 3" />
        <polyline points={hodlPoints} fill="none" stroke="#888" strokeWidth="1.5" strokeDasharray="5 3" />
        <polyline points={points} fill="none" stroke="#a78bfa" strokeWidth="2" />
        <rect x={pad - 3} y={maxLabelY - 11} width={labelW(maxText)} height={14} rx={2} style={{ fill: 'var(--card)' }} opacity={0.92} />
        <text x={pad} y={maxLabelY} fontSize="11" fill="#888">
          {maxText}
        </text>
        <rect x={pad - 3} y={minLabelY - 11} width={labelW(minText)} height={14} rx={2} style={{ fill: 'var(--card)' }} opacity={0.92} />
        <text x={pad} y={minLabelY} fontSize="11" fill="#888">
          {minText}
        </text>
      </svg>
      <p className="muted">
        <span style={{ color: '#a78bfa' }}>— Your position (net)</span>
        {' · '}
        <span>- - HODL the same capital (no LP)</span>. The gap between the lines is
        fees minus impermanent loss — the LP&apos;s edge over simply holding.
      </p>
    </div>
  );
}

// APR quality flag chip — the SAME chip the pool table and the result stat
// show next to an APR. The APR annualises ONE day of volume: when 24h
// volume is many times the TVL the number is a hot-day snapshot, not a
// yield — so it is flagged, never hidden. (Shadow judge F1: the hero's big
// APR was the one place it appeared bare, so the hero reuses this chip.)
function AprFlag({ pool }: { pool: Pool }) {
  const { turnover, flag } = aprQuality(pool.volume24hUsd, pool.tvlUsd);
  return (
    <>
      {flag === 'high' && (
        <span className="flag flag-high" title={`24h volume is ${turnover?.toFixed(1)}× TVL — this APR annualises a hot day; treat it as a snapshot, not a yield.`}>
          {' '}high turnover
        </span>
      )}
      {flag === 'spike' && (
        <span className="flag flag-spike" title={`24h volume is ${turnover?.toFixed(1)}× TVL — this APR annualises one extreme day and is not a yield.`}>
          {' '}spike · {turnover?.toFixed(1)}×
        </span>
      )}
    </>
  );
}

// Fee APR cell with a quality flag (value + AprFlag above).
function AprCell({ pool }: { pool: Pool }) {
  const apr = feeAprOf(pool);
  return (
    <>
      {pool.tvlUsd ? fmtPct((apr ?? 0) * 100) : '—'}
      <AprFlag pool={pool} />
    </>
  );
}

export default function Home() {
  const [trending, setTrending] = useState<Pool[]>([]);
  const [established, setEstablished] = useState<Pool[]>([]);
  const [showAllTrending, setShowAllTrending] = useState(false);
  const [trendingError, setTrendingError] = useState<string | null>(null);
  const [source, setSource] = useState<string>('');
  const [query, setQuery] = useState('');
  const [pools, setPools] = useState<Pool[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [selected, setSelected] = useState<Pool | null>(null);
  const [kind, setKind] = useState<'dlmm' | 'cpmm'>('dlmm');
  const [sizeUsd, setSizeUsd] = useState(1000);
  const [binsBelow, setBinsBelow] = useState(20);
  const [binsAbove, setBinsAbove] = useState(10);
  const [binStepBps, setBinStepBps] = useState(25);
  const [days, setDays] = useState(30);
  const [result, setResult] = useState<BacktestResponse | null>(null);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [compare, setCompare] = useState<CompareResponse | null>(null);
  const [comparing, setComparing] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);
  const [holdings, setHoldings] = useState<Holding[]>([]);
  // Short hint under the module tiles when a jump cannot build its
  // section yet (pools still loading, backtest failed) — QC Round 5.
  const [navHint, setNavHint] = useState<string | null>(null);
  // Latest scroll intent ('result' | 'compare' | tile target). A Run
  // auto-scroll must not fire after the user has moved on — e.g. Run then
  // Compare in quick succession (QC Round 5, second pass): the slower
  // completion wins the viewport, not the first one to finish.
  const lastScrollTarget = useRef<string | null>(null);

  useEffect(() => {
    fetch('/api/trending')
      .then((r) => r.json())
      .then((d) => {
        if (d.error) throw new Error(d.error);
        setTrending(d.pools ?? []);
        setEstablished(d.established ?? []);
        setSource(d.source ?? '');
      })
      .catch((e) => setTrendingError(e.message));
  }, []);

  const search = useCallback(async () => {
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    setSearchError(null);
    try {
      const isAddr = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q);
      let d: { error?: string; pool?: Pool; pools?: Pool[] };
      if (isAddr) {
        d = await (await fetch(`/api/pools?address=${encodeURIComponent(q)}`)).json();
        if (d.error) throw new Error(d.error);
        const list: Pool[] = d.pool ? [d.pool] : [];
        setPools(list);
        if (list.length > 0) setSelected(list[0]);
        else setSearchError('No pool found at that address.');
      } else {
        d = await (await fetch(`/api/pools?token=${encodeURIComponent(q)}`)).json();
        if (d.error) throw new Error(d.error);
        let list: Pool[] = d.pools ?? [];
        if (list.length === 0) {
          d = await (await fetch(`/api/pools?q=${encodeURIComponent(q)}`)).json();
          if (d.error) throw new Error(d.error);
          list = d.pools ?? [];
        }
        setPools(list);
        if (list.length > 0) setSelected(list[0]);
        if (list.length === 0) setSearchError('No pools found for that input. Try a token mint, a pool address, or a token name.');
      }
    } catch (e) {
      setSearchError(friendlyError(e));
    } finally {
      setSearching(false);
    }
  }, [query]);

  // Scroll a section into view once it renders (React state updates lag
  // the fetch by a tick) — poll up to 3s, then fall back + hint instead
  // of leaving a dead click. Used by tile/nav jumps and by the Run
  // backtest button (QC Round 5).
  const scrollToId = useCallback((id: string, fallbackId: string | null, hint?: string) => {
    let tries = 0;
    const tick = () => {
      const el = document.getElementById(id);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        setNavHint(null);
        return;
      }
      if (++tries < 30) {
        setTimeout(tick, 100);
        return;
      }
      if (fallbackId) document.getElementById(fallbackId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      if (hint) setNavHint(hint);
    };
    tick();
  }, []);

  const runBacktest = useCallback(async (poolOverride?: Pool, opts?: { scrollToResult?: boolean }) => {
    const pool = poolOverride ?? selected;
    if (!pool) return;
    if (opts?.scrollToResult) lastScrollTarget.current = 'result';
    setRunning(true);
    setRunError(null);
    try {
      const params = new URLSearchParams({
        address: pool.address,
        kind,
        sizeUsd: String(sizeUsd),
        binsBelow: String(binsBelow),
        binsAbove: String(binsAbove),
        binStepBps: String(binStepBps),
        days: String(days),
      });
      const d = await (await fetch(`/api/backtest?${params}`)).json();
      if (d.error) throw new Error(d.error);
      setResult(d as BacktestResponse);
      // The result renders ~1 viewport below the fold — scroll it into
      // view on completion (QC Round 5 nit), same scroll the tiles use —
      // but only if the user has not moved on to something else since.
      if (opts?.scrollToResult && lastScrollTarget.current === 'result') scrollToId('result', null);
    } catch (e) {
      setRunError(friendlyError(e));
    } finally {
      setRunning(false);
    }
  }, [selected, kind, sizeUsd, binsBelow, binsAbove, binStepBps, days, scrollToId]);

  // Same plan, every top pool for this pair — ranked by backtested net.
  const runCompare = useCallback(async (poolOverride?: Pool, opts?: { scrollToCompare?: boolean }) => {
    const pool = poolOverride ?? selected;
    if (!pool) return;
    if (opts?.scrollToCompare) lastScrollTarget.current = 'compare';
    setComparing(true);
    setCompareError(null);
    try {
      const params = new URLSearchParams({
        address: pool.address,
        kind,
        sizeUsd: String(sizeUsd),
        binsBelow: String(binsBelow),
        binsAbove: String(binsAbove),
        binStepBps: String(binStepBps),
        days: String(days),
      });
      const d = await (await fetch(`/api/compare?${params}`)).json();
      if (d.error) throw new Error(d.error);
      setCompare(d as CompareResponse);
      // The compare table renders inside #plan, above the viewport once
      // the Run scroll has moved past it — scroll it into view on
      // completion (QC Round 5, second pass), same guard as the Run scroll.
      if (opts?.scrollToCompare && lastScrollTarget.current === 'compare') scrollToId('compare', null);
    } catch (e) {
      setCompareError(friendlyError(e));
    } finally {
      setComparing(false);
    }
  }, [selected, kind, sizeUsd, binsBelow, binsAbove, binStepBps, days, scrollToId]);

  const holdingForSelected = useMemo(() => {
    if (!selected) return null;
    return holdings.find((h) => h.mint === selected.baseAddress) ?? null;
  }, [holdings, selected]);

  const planToRecord = useMemo(() => {
    if (!selected || !result) return null;
    return {
      app: 'rangecheck',
      pool: selected.address,
      pair: selected.name,
      kind,
      sizeUsd,
      binsBelow: kind === 'dlmm' ? binsBelow : undefined,
      binsAbove: kind === 'dlmm' ? binsAbove : undefined,
      binStepBps: kind === 'dlmm' ? binStepBps : undefined,
      days: result.backtest.candlesUsed,
      netPct: Number(result.backtest.netPct.toFixed(2)),
      feePct: Number(result.backtest.feeIncomePct.toFixed(2)),
      ilPct: Number(result.backtest.ilPct.toFixed(2)),
    };
  }, [selected, result, kind, sizeUsd, binsBelow, binsAbove, binStepBps]);

  // Hero snapshot (display-only): top Fee APR + total TVL of the pools the
  // list below shows — same lists, same numbers, no new data source.
  const heroPools = established.length > 0 ? established : trending;
  const heroStats = useMemo(() => {
    if (heroPools.length === 0) return null;
    let topApr: { pool: Pool; apr: number } | null = null;
    let totalTvl = 0;
    let totalVol = 0;
    for (const p of heroPools) {
      totalTvl += p.tvlUsd ?? 0;
      totalVol += p.volume24hUsd ?? 0;
      const apr = feeAprOf(p);
      if (apr != null && (topApr == null || apr > topApr.apr)) topApr = { pool: p, apr };
    }
    const topTvl = [...heroPools].sort((a, b) => (b.tvlUsd ?? 0) - (a.tvlUsd ?? 0))[0];
    return { topApr, totalTvl, totalVol, topTvl, count: heroPools.length };
  }, [heroPools]);

  // Default view: established pools (majors, deep TVL, 30+ days old).
  // The raw trending feed stays one click away.
  const shownPools = showAllTrending || established.length === 0 ? trending : established;

  // Module tiles + bottom nav jump to sections that render only after a
  // pool is picked / a backtest runs. A plain anchor to a missing id is a
  // dead click (QC Round 5 — Ivan tapped every tile on a cold load and
  // nothing happened). goTo() builds the missing state first, then scrolls.
  // A click ALWAYS produces a visible response — never a dead click.
  type NavTarget = 'find' | 'pools' | 'plan' | 'risk' | 'result' | 'compare' | 'trace' | 'wallet';
  const NEEDS_POOL: NavTarget[] = ['plan', 'risk', 'result', 'compare', 'trace'];

  const goTo = useCallback(async (target: NavTarget) => {
    // A tile/nav click is the newest intent — it cancels any pending
    // Run/Compare auto-scroll still in flight.
    lastScrollTarget.current = target;
    let pool = selected;
    if (NEEDS_POOL.includes(target) && !pool) {
      // No pool picked yet: auto-select the top established pool so the
      // section has something to show (same list the page already shows).
      pool = shownPools[0] ?? null;
      if (pool) {
        setSelected(pool);
        setResult(null);
        setCompare(null);
      }
    }
    if (NEEDS_POOL.includes(target) && !pool) {
      setNavHint('Pools are still loading — try again in a moment.');
      scrollToId('find', null);
      return;
    }
    if ((target === 'risk' || target === 'result' || target === 'trace') && pool) {
      // (Re)run when there is no result, or the result is for another pool
      // (a search can change the selection without clearing the result).
      if (!result || result.pool.address !== pool.address) await runBacktest(pool);
    }
    if (target === 'compare' && pool) {
      const matchesPool = compare?.pools.some((r) => r.selected && r.address === pool.address) ?? false;
      if (!matchesPool) await runCompare(pool);
    }
    scrollToId(target, pool ? 'plan' : 'find', 'That section is not ready yet — see the planner below.');
  }, [selected, result, compare, shownPools, runBacktest, runCompare, scrollToId]);

  return (
    <main>
      <header className="page-head">
        <div className="hero">
          <h1>RangeCheck</h1>
          <p>
            LP Position Planner for Solana — backtest a liquidity position before you provide
            it. Fee income vs impermanent loss, on real price history, with the risk in front.
          </p>
          <div className="pills">
            <span className="live-pill">Live · {source === 'coingecko-pro' ? 'CoinGecko Pro' : 'CoinGecko'}</span>
            <span className="badge">Powered by CoinGecko API</span>
            <span className="badge">Solana · devnet for on-chain records</span>
          </div>
          <div className="hero-numbers">
            <div className="hero-num">
              <b>
                {heroStats?.topApr ? fmtPct(heroStats.topApr.apr * 100, 0) : '—'}
                {heroStats?.topApr && <AprFlag pool={heroStats.topApr.pool} />}
              </b>
              <span>Top Fee APR (24h snapshot)</span>
              <small>{heroStats?.topApr ? heroStats.topApr.pool.name : 'loading pools…'}</small>
            </div>
            <div className="hero-num">
              <b>{heroStats ? fmtUsd(heroStats.totalTvl, 0) : '—'}</b>
              <span>Established TVL</span>
              <small>{heroStats ? `${heroStats.count} pools` : 'loading pools…'}</small>
            </div>
          </div>
        </div>
        <div className="tiles">
          <div className="tile-stat">
            {I.layers}
            <b>{heroStats ? heroStats.count : '—'}</b>
            <span>Pools</span>
            <small>established</small>
          </div>
          <div className="tile-stat">
            {I.chart}
            <b>{heroStats?.topTvl ? fmtUsd(heroStats.topTvl.tvlUsd, 0) : '—'}</b>
            <span>Top pool TVL</span>
            <small>{heroStats?.topTvl ? heroStats.topTvl.name : '—'}</small>
          </div>
          <div className="tile-stat">
            {I.dollar}
            <b>{heroStats ? fmtUsd(heroStats.totalVol, 0) : '—'}</b>
            <span>24h volume</span>
            <small>established pools</small>
          </div>
          <div className="tile-stat">
            {I.shield}
            <b>{source === 'coingecko-pro' ? 'Pro' : source ? 'Keyless' : '—'}</b>
            <span>Data source</span>
            <small>{source === 'coingecko-pro' ? 'CoinGecko Pro API' : 'CoinGecko onchain'}</small>
          </div>
        </div>
        <div className="modules-head">{I.grid} Workflow modules</div>
        <nav className="modules" aria-label="Workflow modules">
          <a className="module module-purple" href="#find" onClick={(e) => { e.preventDefault(); void goTo('find'); }}>{I.search}<b>Find a pool</b><span>Search &amp; pick a pool</span></a>
          <a className="module module-green" href="#plan" onClick={(e) => { e.preventDefault(); void goTo('plan'); }}>{I.sliders}<b>Plan a position</b><span>Size, range &amp; horizon</span></a>
          <a className="module module-red" href="#risk" onClick={(e) => { e.preventDefault(); void goTo('risk'); }}>{I.shield}<b>Risk panel</b><span>Worst case before profit</span></a>
          <a className="module module-blue" href="#result" onClick={(e) => { e.preventDefault(); void goTo('result'); }}>{I.chart}<b>Backtest result</b><span>Fees vs IL, real history</span></a>
          <a className="module module-orange" href="#compare" onClick={(e) => { e.preventDefault(); void goTo('compare'); }}>{I.layers}<b>Compare pools</b><span>Same plan, every top pool</span></a>
          <a className="module module-pink" href="#trace" onClick={(e) => { e.preventDefault(); void goTo('trace'); }}>{I.list}<b>Data trace</b><span>Every API call, traced</span></a>
        </nav>
        {navHint && <p className="nav-hint" role="status">{navHint}</p>}
      </header>

      <section className="card band-purple" id="find">
        <h2>{I.search} 1 · Find a pool</h2>
        <p className="muted">
          Paste a token mint, a pool address, or a token name. Or pick an established Solana pool below.
        </p>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && search()}
          placeholder="Token mint, pool address, or name (e.g. SOL)"
          className="search-input"
        />
        <button className="btn" onClick={search} disabled={searching}>
          {searching ? 'Searching…' : 'Search'}
        </button>
        {searchError && <p className="error">{searchError}</p>}
        {pools.length > 0 && (
          <div className="tablewrap">
          <table>
            <thead>
              <tr>
                <th>Pool</th>
                <th>DEX</th>
                <th>Price</th>
                <th>TVL</th>
                <th>Vol 24h</th>
                <th>Fee APR*</th>
                <th>24h</th>
              </tr>
            </thead>
            <tbody>
              {pools.map((p) => (
                <tr
                  key={p.address}
                  className={`clickable ${selected?.address === p.address ? 'selected' : ''}`}
                  onClick={() => {
                    setSelected(p);
                    setResult(null);
                  }}
                >
                  <td>{p.name}</td>
                  <td>{p.dexId || '—'}</td>
                  <td>{fmtUsd(p.priceUsd, 6)}</td>
                  <td>{fmtUsd(p.tvlUsd, 0)}</td>
                  <td>{fmtUsd(p.volume24hUsd, 0)}</td>
                  <td><AprCell pool={p} /></td>
                  <td className={p.priceChange24hPct != null && p.priceChange24hPct < 0 ? 'bad' : 'good'}>
                    {fmtPct(p.priceChange24hPct)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
        <p className="muted">
          * Fee APR = 24h volume × 365 × fee% ÷ TVL. Fee% is the DEX default when
          the pool reports none — every pool observed so far reports none, so
          treat the APR as an estimate built on a default, not a reported rate.
          It assumes volume and fee share stay at today&apos;s level — they won&apos;t.
          Treat it as a snapshot, not a promise.
          A <span className="flag flag-high">high turnover</span> or{' '}
          <span className="flag flag-spike">spike</span> flag means 24h volume is many times
          the TVL, so the APR annualises one hot day — it is not a yield.
        </p>
      </section>

      <section className="card" id="pools">
        <h2>{I.home} {showAllTrending ? 'Trending Solana pools' : 'Established Solana pools'}</h2>
        <p className="muted">
          {showAllTrending
            ? 'The raw trending feed — newest memecoins included.'
            : 'Majors only: SOL, stablecoins, and blue-chip Solana tokens on both sides, TVL ≥ $100k, at least 30 days old. Deeper liquidity and longer history — a saner starting point for a backtest.'}
        </p>
        <button className="btn" onClick={() => setShowAllTrending((v) => !v)}>
          {showAllTrending ? 'Show established pools only' : 'Show all trending pools'}
        </button>
        {trendingError && <p className="error">{trendingError}</p>}
        {shownPools.length === 0 && !trendingError && <p className="muted">Loading pools…</p>}
        {shownPools.length > 0 && (
          <div className="tablewrap">
          <table>
            <thead>
              <tr>
                <th>Pool</th>
                <th>DEX</th>
                <th>Price</th>
                <th>TVL</th>
                <th>Vol 24h</th>
                <th>Fee APR*</th>
                <th>24h</th>
              </tr>
            </thead>
            <tbody>
              {shownPools.slice(0, 10).map((p) => (
                <tr
                  key={p.address}
                  className={`clickable ${selected?.address === p.address ? 'selected' : ''}`}
                  onClick={() => {
                    setSelected(p);
                    setResult(null);
                  }}
                >
                  <td>{p.name}</td>
                  <td>{p.dexId || '—'}</td>
                  <td>{fmtUsd(p.priceUsd, 6)}</td>
                  <td>{fmtUsd(p.tvlUsd, 0)}</td>
                  <td>{fmtUsd(p.volume24hUsd, 0)}</td>
                  <td><AprCell pool={p} /></td>
                  <td className={p.priceChange24hPct != null && p.priceChange24hPct < 0 ? 'bad' : 'good'}>
                    {fmtPct(p.priceChange24hPct)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
        <p className="muted">
          * Fee APR = 24h volume × 365 × fee% ÷ TVL. Fee% is the DEX default when
          the pool reports none — every pool observed so far reports none, so
          treat the APR as an estimate built on a default, not a reported rate.
        </p>
      </section>

      {selected && (
        <section className="card band-green" id="plan">
          <h2>{I.sliders} 2 · Plan a position — {selected.name}</h2>
          <p className="muted">
            Pool <span className="mono">{selected.address}</span> · DEX {selected.dexId || 'unknown'} ·
            TVL {fmtUsd(selected.tvlUsd, 0)} · Vol 24h {fmtUsd(selected.volume24hUsd, 0)} ·
            created {selected.createdAt ? new Date(selected.createdAt).toLocaleDateString() : 'unknown'}
          </p>
          {holdingForSelected && (
            <p className="good">
              Your connected wallet holds {holdingForSelected.uiAmount.toLocaleString()} {selected.baseSymbol}.
            </p>
          )}
          <div>
            <label>
              Position type{' '}
              <select value={kind} onChange={(e) => setKind(e.target.value as 'dlmm' | 'cpmm')}>
                <option value="dlmm">Meteora DLMM (concentrated bins)</option>
                <option value="cpmm">CPMM full range (Raydium / Orca)</option>
              </select>
            </label>
            <label>
              Size (USD){' '}
              <input
                type="number"
                min={10}
                max={1000000}
                value={sizeUsd}
                onChange={(e) => setSizeUsd(Number(e.target.value) || 0)}
              />
            </label>
            <label>
              Horizon (days){' '}
              <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
                {[7, 14, 30, 60, 90, 180].map((d) => (
                  <option key={d} value={d}>
                    {d} days
                  </option>
                ))}
              </select>
            </label>
          </div>
          {kind === 'dlmm' && (
            <div>
              <label>
                Bins below price{' '}
                <input type="number" min={1} max={200} value={binsBelow} onChange={(e) => setBinsBelow(Number(e.target.value) || 1)} />
              </label>
              <label>
                Bins above price{' '}
                <input type="number" min={0} max={200} value={binsAbove} onChange={(e) => setBinsAbove(Number(e.target.value) || 0)} />
              </label>
              <label>
                Bin step (bps){' '}
                <input type="number" min={1} max={1000} value={binStepBps} onChange={(e) => setBinStepBps(Number(e.target.value) || 25)} />
              </label>
              <p className="muted">
                DLMM range ≈ {fmtUsd(selected.priceUsd != null ? selected.priceUsd * Math.pow(1 + binStepBps / 10000, -binsBelow) : null, 6)} –{' '}
                {fmtUsd(selected.priceUsd != null ? selected.priceUsd * Math.pow(1 + binStepBps / 10000, binsAbove) : null, 6)} (quote per base).
                Fees accrue only while the price stays inside this range.
              </p>
            </div>
          )}
          <button className="btn" onClick={() => void runBacktest(undefined, { scrollToResult: true })} disabled={running}>
            {running ? 'Backtesting…' : 'Run backtest on real history'}
          </button>{' '}
          <button className="btn btn-ghost" onClick={() => void runCompare(undefined, { scrollToCompare: true })} disabled={comparing}>
            {comparing ? 'Comparing pools…' : 'Compare this plan across the pair’s top pools'}
          </button>
          {runError && <p className="error">{runError}</p>}
          {compareError && <p className="error">{compareError}</p>}
          {compare && compare.pools.length > 0 && (
            <div id="compare">
              <h3>Same plan, every top pool for {selected.name} — ranked by backtested net</h3>
              <p className="muted">
                The same ${sizeUsd.toLocaleString()} {kind === 'dlmm' ? 'DLMM' : 'CPMM full-range'} plan,
                {kind === 'dlmm' ? ` ${binsBelow} bins below / ${binsAbove} above at ${binStepBps} bps,` : ''}{' '}
                {days} days, run on each pool&apos;s own price history. Ranked by net result — the
                pool with the highest fee APR is not always the one that keeps the most.
              </p>
              <div className="tablewrap">
              <table>
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Pool</th>
                    <th>DEX</th>
                    <th>TVL</th>
                    <th>Net</th>
                    <th>Fees</th>
                    <th>IL</th>
                    <th>Max DD</th>
                    <th>In range</th>
                    <th>Breakeven</th>
                  </tr>
                </thead>
                <tbody>
                  {compare.pools.map((r, i) => (
                    <tr
                      key={r.address}
                      className={`clickable ${r.selected ? 'selected' : ''}`}
                      onClick={async () => {
                        const pool = pools.find((p) => p.address === r.address)
                          ?? trending.find((p) => p.address === r.address)
                          ?? established.find((p) => p.address === r.address);
                        if (pool) {
                          setSelected(pool);
                          setResult(null);
                          setCompare(null);
                          return;
                        }
                        // Sibling pools are not in the home lists — fetch the
                        // pool by address instead of silently doing nothing.
                        try {
                          const d = await (await fetch(`/api/pools?address=${encodeURIComponent(r.address)}`)).json();
                          if (d.error) throw new Error(d.error);
                          if (d.pool) {
                            setSelected(d.pool as Pool);
                            setResult(null);
                            setCompare(null);
                          }
                        } catch (e) {
                          setCompareError(friendlyError(e));
                        }
                      }}
                    >
                      <td>{r.error ? '—' : i + 1}</td>
                      <td>{r.name}{r.selected ? ' (this pool)' : ''}</td>
                      <td>{r.dex || '—'}</td>
                      <td>{fmtUsd(r.tvlUsd, 0)}</td>
                      <td className={r.netPct != null ? (r.netPct >= 0 ? 'good' : 'bad') : ''}>
                        {r.error ? r.error : fmtPct(r.netPct)}
                      </td>
                      <td>{r.feeIncomePct != null ? fmtPct(r.feeIncomePct) : '—'}</td>
                      <td className={r.ilPct != null && r.ilPct < 0 ? 'bad' : ''}>
                        {r.ilPct != null ? fmtPct(r.ilPct) : '—'}
                      </td>
                      <td>{r.maxDrawdownPct != null ? fmtLoss(r.maxDrawdownPct) : '—'}</td>
                      <td>{r.timeInRangePct != null ? fmtPct(r.timeInRangePct, 0) : '—'}</td>
                      <td>{r.breakevenDay == null ? (r.error ? '—' : 'Never') : `Day ${r.breakevenDay}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
              <p className="muted">Click a row to load that pool into the planner.</p>
            </div>
          )}
        </section>
      )}

      {result && (
        <>
          <section className="card band-red" id="risk">
            <h2>{I.shield} Risk panel — read this first</h2>
            <p className="muted">Data as of {fmtTime(result.generatedAt)} (your local time).</p>
            <div className="tablewrap">
            <table>
              <thead>
                <tr>
                  <th>If price moves</th>
                  <th>Impermanent loss</th>
                  <th>In range?</th>
                </tr>
              </thead>
              <tbody>
                {result.worstCase.map((w) => (
                  <tr key={w.movePct}>
                    <td>{fmtPct(w.movePct, 0)}</td>
                    <td className={w.ilPct < -5 ? 'bad' : w.ilPct < 0 ? 'warn' : 'good'}>{fmtPct(w.ilPct)}</td>
                    <td>{w.inRange ? 'Yes' : 'No — fees stop'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <p>
              {result.breakevenMoves.up == null && result.breakevenMoves.down == null ? (
                <>Fees from this backtest cover impermanent loss for every price move up to ±200% in the model.</>
              ) : (
                <>
                  Fees from this backtest ({fmtPct(result.backtest.feeIncomePct)}) stop covering
                  impermanent loss if the price moves beyond{' '}
                  {result.breakevenMoves.up != null && result.breakevenMoves.down != null ? (
                    <><b>{fmtBreakevenMove(result.breakevenMoves.up)}</b> up or <b>{fmtBreakevenMove(result.breakevenMoves.down)}</b> down</>
                  ) : result.breakevenMoves.up != null ? (
                    <><b>{fmtBreakevenMove(result.breakevenMoves.up)}</b> up</>
                  ) : (
                    <><b>{fmtBreakevenMove(result.breakevenMoves.down)}</b> down</>
                  )}.
                </>
              )}
            </p>
            <p>
              Realised volatility (annualised, from the last 24 hourly closes):{' '}
              <b>{result.realizedVolAnnualizedPct != null ? fmtPct(result.realizedVolAnnualizedPct, 0) : result.realizedVolReason === 'too-little-history' ? '— (too little history)' : result.realizedVolReason === 'load-failed' ? '— (couldn\'t load — retry)' : '— (no data)'}</b>.
              Higher volatility means a concentrated range exits faster — and the worst-case
              rows above get closer.
            </p>
            {/* Token security (F7) — the pool's BASE token, from Solana
                mainnet RPC. A signal, not a verdict: amber, never red.
                Stablecoins keep mint authority by design — stated, not
                flagged. Missing data renders n/a with the reason (F9). */}
            <h3>Token security — {selected?.baseSymbol ?? 'base token'}</h3>
            {result.tokenSecurity ? (
              <>
                <p>
                  Mint authority:{' '}
                  {result.tokenSecurity.mintAuthority === 'none' ? (
                    <b className="good">none — fixed supply</b>
                  ) : isStablecoin(selected?.baseSymbol) ? (
                    <>active — expected for a fiat-backed stablecoin</>
                  ) : (
                    <b className="warn">active — new tokens can be minted</b>
                  )}
                  {' · '}Freeze authority:{' '}
                  {result.tokenSecurity.freezeAuthority === 'none' ? (
                    <b className="good">none</b>
                  ) : (
                    <b className="warn">active — accounts can be frozen</b>
                  )}
                </p>
                <p>
                  Top-10 holders:{' '}
                  {result.tokenSecurity.top10SharePct != null ? (
                    <b>{result.tokenSecurity.top10SharePct.toFixed(1)}% of supply (includes DEX liquidity vaults)</b>
                  ) : (
                    <>n/a — {result.tokenSecurity.top10Error ?? 'holder data unavailable'}</>
                  )}
                </p>
                <Prov entry={result.provenance?.tokenSecurity} short="Solana mainnet RPC" />
              </>
            ) : (
              <p>Token security: n/a — {result.tokenSecurityError ?? 'token data unavailable'}</p>
            )}
            <p className="warn">
              This pool&apos;s 24h price change is {fmtPct(selected?.priceChange24hPct ?? null)}.
              {selected?.priceChange24hPct != null && Math.abs(selected.priceChange24hPct) > 20
                ? ' High 24h volatility — a concentrated range can exit in hours.'
                : ''}
              {selected?.tvlUsd != null && selected.tvlUsd < 50000
                ? ' Low TVL — your position would be a large share of the pool and fee estimates are fragile.'
                : ''}
              {selected?.tvlUsd != null && selected.tvlUsd >= 50000 && (result.plan.sizeUsd / selected.tvlUsd) > 0.01
                ? ` Your ${fmtUsd(result.plan.sizeUsd, 0)} position is ${((result.plan.sizeUsd / selected.tvlUsd) * 100).toFixed(1)}% of this pool's TVL — fee estimates are fragile at that share, and entering or exiting moves the price.`
                : ''}
            </p>
          </section>

          <section className="card band-blue" id="result">
            <h2>{I.chart} 3 · Backtest result — {result.backtest.candlesUsed} {result.timeframeUsed === 'hour' ? 'hourly' : 'daily'} candles of real history</h2>
            <p className="muted">
              {fmtDate(result.backtest.fromTs)} → {fmtDate(result.backtest.toTs)} · entry{' '}
              {fmtUsd(result.backtest.entryPrice, 6)} · exit {fmtUsd(result.backtest.exitPrice, 6)} ·
              price moved {fmtPct(result.backtest.priceChangePct)} · Data as of {fmtTime(result.generatedAt)}
            </p>
            <div className="grid">
              <div className="stat">
                <b className={result.backtest.netPct >= 0 ? 'good' : 'bad'}>{fmtPct(result.backtest.netPct)}</b>
                <span>Net vs entry capital ({fmtUsd(result.backtest.netUsd)})</span>
                <Prov entry={result.provenance?.backtest} short="ohlcv" />
              </div>
              <div className="stat">
                <b className="good">{fmtPct(result.backtest.feeIncomePct)}</b>
                <span>Fees earned ({fmtUsd(result.backtest.feeIncomeUsd)})</span>
                <Prov entry={result.provenance?.backtest} short="ohlcv" />
              </div>
              <div className="stat">
                <b className={result.backtest.ilPct >= 0 ? 'good' : 'bad'}>{fmtPct(result.backtest.ilPct)}</b>
                <span>Impermanent loss vs HODL ({fmtUsd(result.backtest.ilUsd)})</span>
                <Prov entry={result.provenance?.backtest} short="ohlcv" />
              </div>
              <div className="stat">
                <b className={result.backtest.hodlReturnPct >= 0 ? 'good' : 'bad'}>{fmtPct(result.backtest.hodlReturnPct)}</b>
                <span>HODL return (same capital, no LP)</span>
                <Prov entry={result.provenance?.backtest} short="ohlcv" />
              </div>
              <div className="stat">
                <b>{fmtLoss(result.backtest.maxDrawdownPct)}</b>
                <span>Max drawdown</span>
                <Prov entry={result.provenance?.backtest} short="ohlcv" />
              </div>
              <div className="stat">
                <b>{fmtPct(result.backtest.timeInRangePct, 0)}</b>
                <span>Time in range</span>
                <Prov entry={result.provenance?.backtest} short="ohlcv" />
              </div>
              <div className="stat">
                <b>{result.backtest.breakevenDay == null ? 'Never' : `Day ${result.backtest.breakevenDay}`}</b>
                <span>First breakeven day</span>
                <Prov entry={result.provenance?.backtest} short="ohlcv" />
              </div>
              <div className="stat">
                <b>{result.feeApr24h == null ? 'n/a' : fmtPct(result.feeApr24h * 100)}</b>
                <span>
                  Fee APR (24h snapshot)
                  {result.feeApr24h == null && (
                    <> — {selected?.volume24hUsd == null ? 'no 24h volume reported' : 'TVL missing'}</>
                  )}
                  {selected && aprQuality(selected.volume24hUsd, selected.tvlUsd).flag === 'high' && (
                    <span className="flag flag-high">high turnover</span>
                  )}
                  {selected && aprQuality(selected.volume24hUsd, selected.tvlUsd).flag === 'spike' && (
                    <span className="flag flag-spike">spike</span>
                  )}
                </span>
                <Prov entry={result.provenance?.feeApr} short="pool" />
              </div>
            </div>
            <NetChart series={result.backtest.series} sizeUsd={result.plan.sizeUsd} />
            <p className="muted">
              Net PnL (%) over the backtest window. Dotted grey line = breakeven (0%).
              Dashed grey line = HODL. Net = fees + IL + HODL return — the four stats
              above always add up.
            </p>
          </section>

          <section className="card">
            <h2>{I.list} Assumptions behind these numbers</h2>
            <ul className="muted">
              <li>
                Fee rate used: {(result.plan.feePctUsed * 100).toFixed(2)}%{' '}
                {result.plan.feePctAssumed
                  ? '(ASSUMED — the pool reports no fee %, so a DEX default was used)'
                  : '(reported by the pool)'}
              </li>
              <li>Fee estimate = pool volume × fee% × (your position ÷ TVL), only while the price is inside the range (DLMM).</li>
              <li>HODL benchmark = the same entry capital held 50/50 in the two tokens, no rebalancing.</li>
              <li>Backtest steps once per {result.timeframeUsed === 'hour' ? 'hourly' : 'daily'} candle — intraday exits from the range are not modelled.</li>
              <li>{result.backtest.candlesUsed} {result.timeframeUsed === 'hour' ? 'hourly' : 'daily'} candles used ({fmtDate(result.backtest.fromTs)} → {fmtDate(result.backtest.toTs)}){result.timeframeUsed === 'hour' ? ' — hourly candles because this pool has less than 7 days of daily history.' : '.'}</li>
              <li>{result.disclaimer}</li>
            </ul>
          </section>

          <section className="card band-pink" id="trace">
            <h2>{I.layers} Data behind this result</h2>
            <p className="muted">
              Every number above came from these CoinGecko API calls (via the server
              proxy — the key, if any, never reaches the browser). Rows marked{' '}
              <b>cached</b> were served from the server cache (≤5 min old) instead of
              a fresh fetch. Source:{' '}
              {result.source === 'coingecko-pro' ? 'CoinGecko Pro API' : 'CoinGecko onchain (keyless)'}.
            </p>
            <div className="tablewrap">
            <table>
              <thead>
                <tr>
                  <th>API call</th>
                  <th>Status</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {(result.trace ?? []).map((t, i) => (
                  <tr key={i}>
                    <td className="mono">{t.endpoint}</td>
                    <td className="good">{t.status}</td>
                    <td>{t.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            <p className="muted">
              {result.backtest.candlesUsed} {result.timeframeUsed === 'hour' ? 'hourly' : 'daily'} candles
              ({fmtDate(result.backtest.fromTs)} → {fmtDate(result.backtest.toTs)}). Only calls this
              request actually made are listed.
            </p>
          </section>
        </>
      )}

      <div id="wallet">
        <WalletPanel onHoldings={setHoldings} planToRecord={planToRecord} />
      </div>

      <nav className="bottomnav" aria-label="Sections">
        <a href="#pools" onClick={(e) => { e.preventDefault(); void goTo('pools'); }}>{I.home}<span>Pools</span></a>
        <a href="#plan" onClick={(e) => { e.preventDefault(); void goTo('plan'); }}>{I.sliders}<span>Plan</span></a>
        <a href="#result" onClick={(e) => { e.preventDefault(); void goTo('result'); }}>{I.chart}<span>Results</span></a>
        <a href="#wallet" onClick={(e) => { e.preventDefault(); void goTo('wallet'); }}>{I.wallet}<span>Wallet</span></a>
      </nav>

      <footer>
        <p>
          Market and onchain data: <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">CoinGecko API</a>.
          Built for the CoinGecko API × Superteam Solana Hackathon, Dec 2026. RangeCheck is a
          planning tool, not financial advice — backtests use past data and past performance
          does not predict future returns.
        </p>
      </footer>
    </main>
  );
}
