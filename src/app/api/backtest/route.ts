import { NextResponse } from 'next/server';
import { getPool, getPoolOhlcv, dataSource, wasCached } from '@/lib/coingecko';
import { getTokenSecurity } from '@/lib/token-security';
import {
  backtest,
  feeApr,
  realizedVolAnnualized,
  worstCaseCurve,
  breakevenMovesPct,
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
    // Freshness stamp (F9): when this result was generated.
    const generatedAt = new Date().toISOString();
    // Data trace: every real API call this request made, with its measured
    // duration — or "cached" when the server cache served it. A cached row
    // is labelled as cached, never presented as a fresh live call. Only
    // calls this request actually made are listed — never a fabricated row.
    // Each row also carries fetchedAt (F8) so the UI can cite the endpoint
    // + time behind every displayed figure.
    const trace: { endpoint: string; status: number; detail: string; fetchedAt: string }[] = [];
    const fetchedAtByKey = new Map<string, string>();
    const timed = async <T>(path: string, fn: () => Promise<T>): Promise<T> => {
      const t0 = Date.now();
      const out = await fn();
      const cached = wasCached(path);
      const fetchedAt = new Date(t0).toISOString();
      trace.push({ endpoint: `GET ${path}`, status: 200, detail: cached ? 'cached' : `${Date.now() - t0} ms`, fetchedAt });
      fetchedAtByKey.set(path, fetchedAt);
      return out;
    };
    // timed() takes the FULL request path (including query string) so
    // wasCached() looks up the exact cache key — otherwise a cached pool
    // fetch would be mislabelled with a "0 ms" live duration.
    const pool = await timed(`/networks/solana/pools/${address}?include=base_token,quote_token,dex`, () => getPool(address));
    // Daily candles first; brand-new trending pools often have <7 days of
    // history, so fall back to hourly candles (same OHLCV endpoint) rather
    // than failing the backtest.
    let candles = await timed(
      `/networks/solana/pools/${address}/ohlcv/day?aggregate=1&limit=${days + 1}`,
      () => getPoolOhlcv(address, 'day', 1, days + 1),
    );
    let timeframeUsed: 'day' | 'hour' = 'day';
    if (candles.length < 7) {
      const hourly = await timed(
        `/networks/solana/pools/${address}/ohlcv/hour?aggregate=1&limit=${Math.min(days * 24, 1000)}`,
        () => getPoolOhlcv(address, 'hour', 1, Math.min(days * 24, 1000)),
      );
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
    // Realised volatility (annualised) from hourly closes. Reuse the hourly
    // candles when the backtest already fell back to them; otherwise fetch
    // the last 24 hourly bars. A failure here never fails the backtest —
    // the number is a bonus, not a dependency. The reason for a missing
    // number is returned as realizedVolReason so the UI can state it
    // (QC Round 3, N2) instead of showing a bare "—" or a "+0%".
    let realizedVolAnnualizedPct: number | null = null;
    let realizedVolError: string | null = null;
    let realizedVolCloses = 0;
    let volEndpoint = '';
    try {
      const hourlyCloses =
        timeframeUsed === 'hour'
          ? candles
          : await timed(
              `/networks/solana/pools/${address}/ohlcv/hour?aggregate=1&limit=25`,
              () => getPoolOhlcv(address, 'hour', 1, 25),
            );
      realizedVolCloses = hourlyCloses.length;
      volEndpoint =
        timeframeUsed === 'hour'
          ? `/networks/solana/pools/${address}/ohlcv/hour?aggregate=1&limit=${Math.min(days * 24, 1000)}`
          : `/networks/solana/pools/${address}/ohlcv/hour?aggregate=1&limit=25`;
      realizedVolAnnualizedPct = realizedVolAnnualized(hourlyCloses, 24 * 365);
    } catch (e) {
      realizedVolAnnualizedPct = null;
      realizedVolError = e instanceof Error ? e.message : 'hourly data failed to load';
    }
    // A vol number needs enough history to mean anything: fewer than 12
    // hourly closes cannot support an annualised figure, and a single
    // return would read as a measured 0% (QC Round 2, N2). The UI gets a
    // machine-readable reason so it can say why the number is absent
    // instead of showing a bare "—" or a "+0%".
    let realizedVolReason: 'too-little-history' | 'load-failed' | null = null;
    if (realizedVolError != null) {
      realizedVolReason = 'load-failed';
    } else if (realizedVolCloses < 12) {
      realizedVolAnnualizedPct = null;
      realizedVolReason = 'too-little-history';
    } else if (realizedVolAnnualizedPct == null) {
      realizedVolReason = 'too-little-history';
    }
    // Token-security signal for the BASE token (F7). Never fails the
    // backtest: on RPC failure the result carries nulls + a reason.
    const tokenSecurityOutcome = await getTokenSecurity(pool.baseAddress).catch((e) => ({
      security: null,
      error: e instanceof Error ? e.message : 'token data unavailable',
    }));
    const poolEndpoint = `/networks/solana/pools/${address}?include=base_token,quote_token,dex`;
    const ohlcvEndpoint =
      timeframeUsed === 'day'
        ? `/networks/solana/pools/${address}/ohlcv/day?aggregate=1&limit=${days + 1}`
        : `/networks/solana/pools/${address}/ohlcv/hour?aggregate=1&limit=${Math.min(days * 24, 1000)}`;
    // Per-number provenance (F8): for each displayed figure, the endpoint
    // that produced it + the time it was fetched.
    const provenance = {
      feeApr: {
        endpoint: `GET ${poolEndpoint}`,
        source: dataSource(),
        fetchedAt: fetchedAtByKey.get(poolEndpoint) ?? generatedAt,
      },
      backtest: {
        endpoint: `GET ${ohlcvEndpoint}`,
        source: dataSource(),
        timeframe: timeframeUsed,
        candles: candles.length,
        fetchedAt: fetchedAtByKey.get(ohlcvEndpoint) ?? generatedAt,
      },
      realizedVol:
        realizedVolError != null
          ? { error: 'hourly data failed to load' }
          : {
              endpoint: `GET ${volEndpoint}`,
              source: dataSource(),
              fetchedAt: fetchedAtByKey.get(volEndpoint) ?? generatedAt,
            },
      tokenSecurity:
        tokenSecurityOutcome.security != null
          ? {
              endpoint: 'Solana mainnet RPC: getAccountInfo (mint) + getTokenLargestAccounts',
              source: 'solana-mainnet-rpc',
              fetchedAt: tokenSecurityOutcome.security.fetchedAt,
            }
          : { error: tokenSecurityOutcome.error ?? 'token data unavailable' },
    };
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
    const breakevenMoves = breakevenMovesPct(plan, result.feeIncomePct);

    return NextResponse.json({
      source: dataSource(),
      generatedAt,
      timeframeUsed,
      trace,
      provenance,
      tokenSecurity: tokenSecurityOutcome.security,
      tokenSecurityError: tokenSecurityOutcome.error,
      realizedVolAnnualizedPct,
      realizedVolReason,
      realizedVolCloses,
      pool: {
        address: pool.address,
        name: pool.name,
        dex: pool.dexId,
        baseSymbol: pool.baseSymbol,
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
      breakevenMoves,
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
