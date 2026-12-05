import { NextResponse } from 'next/server';
import { getPool, getPoolOhlcv, dataSource } from '@/lib/coingecko';
import {
  backtest,
  feeApr,
  worstCaseCurve,
  breakevenMovePct,
  type PlanInput,
} from '@/lib/lp-math';

/**
 * GET /api/backtest?address=<pool>&sizeUsd=1000&kind=dlmm&binsBelow=20
 *   &binsAbove=10&binStepBps=25&days=30
 * Runs the LP backtest server-side over real CoinGecko OHLCV.
 * `kind=cpmm` ignores bins/binStep.
 */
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
    const pool = await getPool(address);
    // Daily candles first; brand-new trending pools often have <7 days of
    // history, so fall back to hourly candles (same OHLCV endpoint) rather
    // than failing the backtest.
    let candles = await getPoolOhlcv(address, 'day', 1, days + 1);
    let timeframeUsed: 'day' | 'hour' = 'day';
    if (candles.length < 7) {
      const hourly = await getPoolOhlcv(address, 'hour', 1, Math.min(days * 24, 1000));
      if (hourly.length > candles.length) {
        candles = hourly;
        timeframeUsed = 'hour';
      }
    }
    if (candles.length < 2) {
      return NextResponse.json(
        { error: `Not enough price history for this pool (${candles.length} candles)` },
        { status: 422 },
      );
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
    const result = backtest(plan, candles, pool.dexId);
    const apr = pool.volume24hUsd != null ? feeApr(pool.volume24hUsd, result.feePctUsed, pool.tvlUsd ?? 0) : null;
    const worst = worstCaseCurve(plan, [-50, -25, -10, 10, 25, 50, 100]);
    const breakevenMove = breakevenMovePct(plan, result.feeIncomePct);

    return NextResponse.json({
      source: dataSource(),
      timeframeUsed,
      pool: {
        address: pool.address,
        name: pool.name,
        dex: pool.dexId,
        priceUsd: pool.priceUsd,
        tvlUsd: pool.tvlUsd,
        volume24hUsd: pool.volume24hUsd,
        priceChange24hPct: pool.priceChange24hPct,
        feePctReported: pool.feePct,
        createdAt: pool.createdAt,
      },
      plan: {
        kind,
        sizeUsd,
        binsBelow,
        binsAbove,
        binStepBps,
        days: result.candlesUsed,
        feePctUsed: result.feePctUsed,
        feePctAssumed: result.feePctAssumed,
      },
      feeApr24h: apr,
      backtest: result,
      worstCase: worst,
      breakevenMovePct: breakevenMove,
      disclaimer:
        'Backtest on past data. Past performance does not predict future returns. Fee estimate assumes volume and fee share stay at the levels in the data window.',
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Backtest failed' },
      { status: 502 },
    );
  }
}
