import { NextResponse } from 'next/server';
import { getPool, getPoolOhlcv, getTokenTopPools, dataSource } from '@/lib/coingecko';
import { backtest, type PlanInput } from '@/lib/lp-math';

/**
 * GET /api/compare?address=<pool>&sizeUsd=1000&kind=dlmm&binsBelow=20
 *   &binsAbove=10&binStepBps=25&days=30
 * Runs the SAME hypothetical plan across the selected pool's pair (top pools
 * for the same base+quote, ranked by TVL) and ranks them by backtested net.
 * The selected pool is always included. Sibling OHLCV fetches start
 * staggered (1.5 s apart) so one burst does not 429 the whole table on the
 * keyless tier. One pool failing never fails the whole comparison — a row
 * carries a short friendly error, never a raw upstream error string.
 */
function friendlyRowError(e: unknown): string {
  const msg = e instanceof Error ? e.message : 'Backtest failed';
  if (msg.includes('429')) return 'CoinGecko rate limit — retry in a few seconds';
  if (msg.includes('404')) return 'Pool data unavailable';
  return 'Backtest failed for this pool';
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const address = searchParams.get('address')?.trim();
  if (!address) return NextResponse.json({ error: 'Pass ?address=' }, { status: 400 });

  const kind = (searchParams.get('kind') === 'cpmm' ? 'cpmm' : 'dlmm') as PlanInput['kind'];
  const sizeUsd = Math.max(10, Math.min(1_000_000, Number(searchParams.get('sizeUsd') ?? 1000) || 1000));
  const binsBelow = Math.max(1, Math.min(200, Number(searchParams.get('binsBelow') ?? 20) || 20));
  const binsAbove = Math.max(0, Math.min(200, Number(searchParams.get('binsAbove') ?? 10) || 10));
  const binStepBps = Math.max(1, Math.min(1000, Number(searchParams.get('binStepBps') ?? 25) || 25));
  const days = Math.max(7, Math.min(180, Number(searchParams.get('days') ?? 30) || 30));

  try {
    const selected = await getPool(address);
    const siblings = (await getTokenTopPools(selected.baseAddress))
      .filter((p) => p.quoteAddress === selected.quoteAddress && p.address !== selected.address)
      .sort((a, b) => (b.tvlUsd ?? 0) - (a.tvlUsd ?? 0))
      .slice(0, 4);
    const pools = [selected, ...siblings];

    const rows = await Promise.all(
      pools.map(async (pool, i) => {
        // Stagger starts: 5 parallel OHLCV bursts 429 most rows at once on
        // the keyless tier. 1.5 s apart keeps the table fast but polite.
        if (i > 0) await new Promise((r) => setTimeout(r, i * 1500));
        const base = {
          address: pool.address,
          name: pool.name,
          dex: pool.dexId,
          tvlUsd: pool.tvlUsd,
          volume24hUsd: pool.volume24hUsd,
          feePctReported: pool.feePct,
          // Marked on every path (success or error) so the UI + smoke test
          // can always identify the selected pool's row.
          selected: pool.address === selected.address,
        };
        try {
          let candles = await getPoolOhlcv(pool.address, 'day', 1, days + 1);
          let timeframeUsed: 'day' | 'hour' = 'day';
          if (candles.length < 7) {
            const hourly = await getPoolOhlcv(pool.address, 'hour', 1, Math.min(days * 24, 1000));
            if (hourly.length > candles.length) {
              candles = hourly;
              timeframeUsed = 'hour';
            }
          }
          if (candles.length < 2) {
            return { ...base, error: `Not enough price history (${candles.length} candles)` };
          }
          const plan: PlanInput = {
            kind,
            sizeUsd,
            binsBelow,
            binsAbove,
            binStepBps,
            feePct: pool.feePct,
            tvlUsd: pool.tvlUsd ?? 0,
          };
          const r = backtest(plan, candles, pool.dexId);
          return {
            ...base,
            candlesUsed: r.candlesUsed,
            timeframeUsed,
            netPct: r.netPct,
            feeIncomePct: r.feeIncomePct,
            ilPct: r.ilPct,
            maxDrawdownPct: r.maxDrawdownPct,
            timeInRangePct: r.timeInRangePct,
            breakevenDay: r.breakevenDay,
          };
        } catch (e) {
          console.error(`compare row ${pool.address} failed:`, e instanceof Error ? e.message : e);
          return { ...base, error: friendlyRowError(e) };
        }
      }),
    );

    rows.sort((a, b) => {
      const an = 'netPct' in a && typeof a.netPct === 'number' ? a.netPct : -Infinity;
      const bn = 'netPct' in b && typeof b.netPct === 'number' ? b.netPct : -Infinity;
      return bn - an;
    });

    return NextResponse.json({
      source: dataSource(),
      plan: { kind, sizeUsd, binsBelow, binsAbove, binStepBps, days },
      pools: rows,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Compare failed' },
      { status: 502 },
    );
  }
}
