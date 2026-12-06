#!/usr/bin/env node
/**
 * Smoke test for RangeCheck (local prod server).
 * Usage: npm start (port 3000) in one shell, then: node scripts/smoke.mjs [baseUrl]
 * Checks: home page 200 + key strings, /api/trending live data,
 * /api/pools by address, /api/ohlcv candles, /api/backtest full math.
 * Writes verify-result.json next to this script. Exit 0 = all pass.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.argv[2] || 'http://localhost:3000';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(__dirname, 'verify-result.json');

const checks = [];
function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail: String(detail).slice(0, 300) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + String(detail).slice(0, 200) : ''}`);
}

async function getJSON(p) {
  // Live (non-localhost) runs hit a fresh serverless instance per request,
  // so the in-memory cache can't absorb the burst — pace the calls to stay
  // under the keyless ~30/min limit. Local runs set no delay.
  const delayMs = Number(process.env.SMOKE_DELAY_MS ?? 0);
  if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
  const r = await fetch(`${BASE}${p}`, { signal: AbortSignal.timeout(150_000) });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* keep raw */ }
  return { status: r.status, json, text };
}

const errors = [];
async function main() {
  // 1. Home page
  {
    const r = await fetch(`${BASE}/`);
    const text = await r.text();
    check('home 200', r.status === 200, `status ${r.status}`);
    check('home has RangeCheck title', text.includes('RangeCheck'));
    check('home has CoinGecko attribution', text.includes('CoinGecko'));
    check('home has risk wording', text.toLowerCase().includes('risk'));
    check('home has wallet section', text.includes('Solana wallet') || text.includes('Loading wallets'));
  }

  // 2. Trending (live CoinGecko data)
  let poolAddr = null;
  {
    const { status, json } = await getJSON('/api/trending');
    check('trending 200', status === 200, `status ${status}`);
    check('trending source field', json && typeof json.source === 'string', json?.source);
    check('trending returns pools', Array.isArray(json?.pools) && json.pools.length >= 5, `${json?.pools?.length} pools`);
    check('trending returns established list', Array.isArray(json?.established), `${json?.established?.length} established`);
    const est = json?.established ?? [];
    check(
      'established pools are majors-only + TVL>=100k + 30d old',
      est.length >= 1 &&
        est.every((p) => {
          const major = (s) =>
            ['SOL', 'WSOL', 'USDC', 'USDT', 'USDE', 'JUP', 'JITOSOL', 'MSOL', 'WBTC', 'ETH', 'RAY', 'ORCA', 'PYTH', 'JTO'].includes(
              (s || '').toUpperCase(),
            );
          const bothMajor = major(p.baseSymbol) && major(p.quoteSymbol);
          const tvlOk = p.tvlUsd != null && p.tvlUsd >= 100_000;
          const ageOk =
            p.createdAt != null &&
            Date.now() - new Date(p.createdAt).getTime() >= 30 * 24 * 3600 * 1000;
          return bothMajor && tvlOk && ageOk;
        }),
      est.map((p) => p.name).join(', '),
    );
    const p = json?.pools?.[0];
    check('trending pool has address+name+tvl', p?.address && p?.name && p?.tvlUsd != null, p ? `${p.name} tvl=${p.tvlUsd}` : 'none');
    // Downstream checks exercise the DEFAULT view's first pool.
    poolAddr = (json?.established?.[0]?.address) ?? p?.address;
  }

  // 3. Pool by address + OHLCV
  if (poolAddr) {
    const { status, json } = await getJSON(`/api/pools?address=${poolAddr}`);
    check('pool-by-address 200', status === 200, `status ${status}`);
    check('pool detail matches address', json?.pool?.address === poolAddr, json?.pool?.name);

    const o = await getJSON(`/api/ohlcv?address=${poolAddr}&timeframe=day&limit=30`);
    check('ohlcv 200', o.status === 200, `status ${o.status}`);
    const candles = o.json?.candles ?? [];
    check('ohlcv returns candles', candles.length >= 1, `${candles.length} candles`);
    if (candles.length > 0) {
      const c = candles[0];
      check('candle shape [t,o,h,l,c,v]', ['t', 'open', 'high', 'low', 'close', 'volume'].every((k) => typeof c[k] === 'number'), JSON.stringify(c).slice(0, 120));
      check('candles sorted oldest-first', candles.every((x, i) => i === 0 || x.t >= candles[i - 1].t));
    }

    // 4. Backtest end-to-end (DLMM + CPMM)
    let firstBacktest = null;
    for (const kind of ['dlmm', 'cpmm']) {
      const b = await getJSON(`/api/backtest?address=${poolAddr}&kind=${kind}&sizeUsd=1000&binsBelow=20&binsAbove=10&binStepBps=25&days=30`);
      if (kind === 'dlmm') firstBacktest = b.json;
      check(`backtest ${kind} 200`, b.status === 200, `status ${b.status} ${b.json?.error ?? ''}`);
      const r = b.json?.backtest;
      if (r) {
        check(`backtest ${kind} net is finite`, Number.isFinite(r.netPct), `netPct=${r.netPct}`);
        check(`backtest ${kind} fees >= 0`, r.feeIncomeUsd >= 0, `fees=${r.feeIncomeUsd}`);
        check(`backtest ${kind} series length matches candles`, r.series?.length === r.candlesUsed, `${r.series?.length}/${r.candlesUsed}`);
        check(`backtest ${kind} time-in-range 0-100`, r.timeInRangePct >= 0 && r.timeInRangePct <= 100, `${r.timeInRangePct}`);
        check(`backtest ${kind} worst-case 7 rows`, Array.isArray(b.json.worstCase) && b.json.worstCase.length === 7, `${b.json.worstCase?.length}`);
        check(`backtest ${kind} disclaimer present`, typeof b.json.disclaimer === 'string' && b.json.disclaimer.length > 20);
        check(`backtest ${kind} timeframe reported`, b.json.timeframeUsed === 'day' || b.json.timeframeUsed === 'hour', b.json.timeframeUsed);
      } else {
        check(`backtest ${kind} has result object`, false, b.json?.error ?? 'no backtest');
      }
    }

    // 4b. Data trace + realised vol (new in the gap-closing upgrade)
    {
      const t = firstBacktest?.trace;
      check('backtest trace lists real calls', Array.isArray(t) && t.length >= 2, t?.map((x) => x.endpoint).join(' | '));
      check('backtest trace all status 200', Array.isArray(t) && t.every((x) => x.status === 200));
      check(
        'backtest trace endpoints are real CoinGecko paths',
        Array.isArray(t) && t.every((x) => x.endpoint.startsWith('GET /networks/solana/')),
      );
      const v = firstBacktest?.realizedVolAnnualizedPct;
      check('backtest realised vol present or null', v === null || (typeof v === 'number' && v >= 0), `vol=${v}`);
    }

    // 4b2. Reconciliation + both-sided breakeven (QC Round 1: F2, F8)
    {
      const r = firstBacktest?.backtest;
      check('backtest reports HODL return', r && Number.isFinite(r.hodlReturnPct), `hodl=${r?.hodlReturnPct}`);
      check(
        'net = fees + IL + HODL return',
        r && Math.abs(r.netPct - (r.feeIncomePct + r.ilPct + r.hodlReturnPct)) < 0.01,
        r ? `net ${r.netPct} vs ${r.feeIncomePct} + ${r.ilPct} + ${r.hodlReturnPct}` : 'no result',
      );
      const bm = firstBacktest?.breakevenMoves;
      check(
        'breakevenMoves has both sides',
        bm && ('up' in bm) && ('down' in bm) && (bm.up === null || typeof bm.up === 'number') && (bm.down === null || typeof bm.down === 'number'),
        JSON.stringify(bm),
      );
    }

    // 4b3. Name search works (QC Round 1: F1) — "SOL" is the placeholder's
    // own example and must return pools, not a 502.
    {
      const s = await getJSON('/api/pools?token=SOL');
      check('search by token name 200', s.status === 200, `status ${s.status} ${s.json?.error ?? ''}`);
      check('search by token name returns pools', Array.isArray(s.json?.pools) && s.json.pools.length >= 1, `${s.json?.pools?.length} pools`);
    }

    // 4b4. Freshness + provenance + token security (F7/F8/F9)
    {
      const bt = firstBacktest;
      check('backtest generatedAt is an ISO timestamp', typeof bt?.generatedAt === 'string' && !Number.isNaN(Date.parse(bt.generatedAt)), bt?.generatedAt);
      const prov = bt?.provenance;
      check('backtest provenance present', prov && typeof prov === 'object', Object.keys(prov ?? {}).join(', '));
      check(
        'provenance feeApr cites pool endpoint + time',
        prov?.feeApr?.endpoint?.startsWith('GET /networks/solana/pools/') && typeof prov.feeApr.fetchedAt === 'string',
        prov?.feeApr?.endpoint,
      );
      check(
        'provenance backtest cites OHLCV endpoint + candle count',
        prov?.backtest?.endpoint?.includes('/ohlcv/') && typeof prov.backtest.candles === 'number' && prov.backtest.candles >= 2,
        prov?.backtest?.endpoint,
      );
      check(
        'provenance realisedVol has endpoint or an error reason',
        prov?.realizedVol && (typeof prov.realizedVol.endpoint === 'string' || typeof prov.realizedVol.error === 'string'),
        JSON.stringify(prov?.realizedVol),
      );
      check(
        'token security present or n/a with a reason (never a guess)',
        (bt?.tokenSecurity && ['none', 'active'].includes(bt.tokenSecurity.mintAuthority) && ['none', 'active'].includes(bt.tokenSecurity.freezeAuthority)) ||
          (typeof bt?.tokenSecurityError === 'string' && bt.tokenSecurityError.length > 0),
        bt?.tokenSecurity ? `mint=${bt.tokenSecurity.mintAuthority} freeze=${bt.tokenSecurity.freezeAuthority} top10=${bt.tokenSecurity.top10SharePct}` : bt?.tokenSecurityError,
      );
      if (bt?.tokenSecurity?.top10SharePct != null) {
        check('top-10 share is a sane percent (0-100)', bt.tokenSecurity.top10SharePct >= 0 && bt.tokenSecurity.top10SharePct <= 100, `${bt.tokenSecurity.top10SharePct}`);
      }
    }

    // 4c. Same-pair compare (new in the gap-closing upgrade)
    {
      const c = await getJSON(`/api/compare?address=${poolAddr}&kind=dlmm&sizeUsd=1000&binsBelow=20&binsAbove=10&binStepBps=25&days=30`);
      check('compare 200', c.status === 200, `status ${c.status} ${c.json?.error ?? ''}`);
      const rows = c.json?.pools ?? [];
      check('compare returns >= 2 pools', rows.length >= 2, `${rows.length} pools`);
      check('compare includes the selected pool', rows.some((r) => r.selected === true));
      const ranked = rows.filter((r) => typeof r.netPct === 'number');
      check(
        'compare rows ranked by net desc',
        ranked.every((r, i) => i === 0 || r.netPct <= ranked[i - 1].netPct),
        ranked.map((r) => `${r.name}:${r.netPct?.toFixed(1)}`).join(', '),
      );
      check('compare rows carry IL + max DD + time in range', ranked.length > 0 && ranked.every((r) => Number.isFinite(r.ilPct) && Number.isFinite(r.maxDrawdownPct) && Number.isFinite(r.timeInRangePct)));
      check(
        'compare row errors are friendly (no raw upstream text)',
        rows.every((r) => !r.error || !r.error.includes('CoinGecko API')),
        rows.filter((r) => r.error).map((r) => r.error).join(' | '),
      );
    }

    // 4d. Trace honesty on a repeat backtest (QC Round 1: F6) — local only:
    // a fresh serverless instance per request has no shared cache, so the
    // cached labelling can only be verified against one warm server.
    if (BASE.includes('localhost')) {
      const b2 = await getJSON(`/api/backtest?address=${poolAddr}&kind=cpmm&sizeUsd=1000&binsBelow=20&binsAbove=10&binStepBps=25&days=30`);
      const t2 = b2.json?.trace ?? [];
      check(
        'repeat backtest trace marks cached rows',
        t2.length >= 2 && t2.every((x) => x.detail === 'cached'),
        t2.map((x) => `${x.endpoint} -> ${x.detail}`).join(' | '),
      );
    }
  } else {
    errors.push('no pool address from trending — downstream checks skipped');
  }

  // 5. Error handling: bad address should 502/422, not 500 crash
  {
    const { status } = await getJSON('/api/pools?address=11111111111111111111111111111111');
    check('bad pool address handled (not 500)', status !== 500, `status ${status}`);
  }

  const failed = checks.filter((c) => !c.ok);
  const result = {
    at: new Date().toISOString(),
    base: BASE,
    passed: checks.length - failed.length,
    failed: failed.length,
    checks,
    errors,
  };
  fs.writeFileSync(OUT, JSON.stringify(result, null, 2));
  console.log(`\n${result.passed}/${checks.length} checks passed — wrote ${OUT}`);
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('SMOKE FATAL', e);
  process.exit(2);
});
