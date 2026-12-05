/**
 * Unit tests for src/lib/lp-math.ts — run with: npx tsx scripts/test-math.ts
 * These are pure-math checks with synthetic candles (no network).
 * Exit 0 = all pass.
 */
import {
  cpmmIL,
  dlmmPositionValue,
  backtest,
  feeApr,
  aprQuality,
  realizedVolAnnualized,
  worstCaseCurve,
  breakevenMovePct,
  type Candle,
} from '../src/lib/lp-math';

let failures = 0;
function check(name: string, cond: boolean, detail = '') {
  if (cond) console.log(`  PASS ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name} ${detail}`);
  }
}
const approx = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;

// Synthetic candles: price flat at 100 for 10 days, volume 1_000_000/day.
function flatCandles(n: number, price = 100, volume = 1_000_000): Candle[] {
  const out: Candle[] = [];
  for (let i = 0; i < n; i++) {
    out.push({ t: 1700000000 + i * 86400, open: price, high: price, low: price, close: price, volume });
  }
  return out;
}
// Rising candles: +2%/day for 10 days.
function risingCandles(n: number): Candle[] {
  const out: Candle[] = [];
  let p = 100;
  for (let i = 0; i < n; i++) {
    out.push({ t: 1700000000 + i * 86400, open: p, high: p * 1.02, low: p, close: p, volume: 1_000_000 });
    p *= 1.02;
  }
  return out;
}

console.log('CPMM IL:');
check('IL(1) = 0', approx(cpmmIL(1), 0));
check('IL(4) = -20%', approx(cpmmIL(4), -0.2), `got ${cpmmIL(4)}`);
check('IL(0.25) = -20% (symmetric)', approx(cpmmIL(0.25), -0.2), `got ${cpmmIL(0.25)}`);
check('IL(2) ≈ -5.72%', approx(cpmmIL(2), -0.057190958, 1e-6), `got ${cpmmIL(2)}`);

console.log('DLMM bin model:');
{
  const { value, kNow } = dlmmPositionValue(100, 100, 1000, 20, 25);
  check('flat price: value == size', approx(value, 1000, 1e-6), `got ${value}`);
  check('flat price: kNow == 0', kNow === 0, `got ${kNow}`);
  const up = dlmmPositionValue(100, 200, 1000, 20, 25);
  check('price 2x above range: value == size (100% quote, no gain)', approx(up.value, 1000, 1e-6), `got ${up.value}`);
  const down = dlmmPositionValue(100, 50, 1000, 20, 25);
  check('price -50% (below range): value < size', down.value < 1000 && down.value > 0, `got ${down.value}`);
}

console.log('Backtest — flat price, CPMM:');
{
  const r = backtest(
    { kind: 'cpmm', sizeUsd: 1000, binsBelow: 20, binsAbove: 10, binStepBps: 25, feePct: 0.0025, tvlUsd: 1_000_000 },
    flatCandles(10),
    'raydium',
  );
  // fee/day = 1_000_000 * 0.0025 * (1000/1_000_000) = $2.50 → 10 days = $25
  check('fees ≈ $25', approx(r.feeIncomeUsd, 25, 0.01), `got ${r.feeIncomeUsd}`);
  check('IL = 0 on flat price', approx(r.ilPct, 0, 1e-9), `got ${r.ilPct}`);
  check('net ≈ +2.5%', approx(r.netPct, 2.5, 0.01), `got ${r.netPct}`);
  check('time in range 100%', approx(r.timeInRangePct, 100));
  check('breakeven day 0 or 1', r.breakevenDay !== null && r.breakevenDay <= 1, `got ${r.breakevenDay}`);
}

console.log('Backtest — rising price, CPMM:');
{
  const r = backtest(
    { kind: 'cpmm', sizeUsd: 1000, binsBelow: 20, binsAbove: 10, binStepBps: 25, feePct: 0.0025, tvlUsd: 1_000_000 },
    risingCandles(10),
    'raydium',
  );
  check('price rose ~19.5%', r.priceChangePct > 19 && r.priceChangePct < 20, `got ${r.priceChangePct}`);
  check('IL negative on move', r.ilPct < 0, `got ${r.ilPct}`);
  check('fees positive', r.feeIncomeUsd > 0, `got ${r.feeIncomeUsd}`);
  check('max drawdown >= 0', r.maxDrawdownPct >= 0);
}

console.log('Backtest — rising price, DLMM narrow range:');
{
  const r = backtest(
    { kind: 'dlmm', sizeUsd: 1000, binsBelow: 5, binsAbove: 5, binStepBps: 25, feePct: 0.0025, tvlUsd: 1_000_000 },
    risingCandles(10),
    'meteora',
  );
  // +2%/day vs 5 bins * 0.25% = 1.25% range above entry → out of range after day 1
  check('time in range < 50% (narrow range, fast rise)', r.timeInRangePct < 50, `got ${r.timeInRangePct}`);
  check('fees smaller than CPMM full-range case', r.feeIncomeUsd < 25, `got ${r.feeIncomeUsd}`);
}

console.log('APR quality flag + realised vol:');
{
  // Calibrated on live SOL/USDC (6 Dec 2026): Raydium 0.63x = ok,
  // Raydium CLMM 7.7x = high, Orca 13.4x = spike.
  check('aprQuality 0.63x turnover = ok', aprQuality(5_941_147, 9_369_512).flag === 'ok');
  check('aprQuality 7.7x turnover = high', aprQuality(35_003_617, 4_547_737).flag === 'high');
  check('aprQuality 13.4x turnover = spike', aprQuality(177_804_076, 13_266_626).flag === 'spike');
  check('aprQuality reports turnover value', approx(aprQuality(177_804_076, 13_266_626).turnover ?? -1, 13.4, 0.05));
  check('aprQuality null inputs = unknown', aprQuality(null, 1000).flag === 'unknown');
  check('aprQuality zero TVL = unknown', aprQuality(1000, 0).flag === 'unknown');
}
{
  // Flat price -> 0 vol.
  check('realizedVol flat = 0', realizedVolAnnualized(flatCandles(10), 365) === 0);
  // Alternating 100 / 110 closes: log returns +0.09531 / -0.09531, mean 0,
  // sample std (population, n) = 0.09531 -> annualised daily = *sqrt(365) ~182%.
  const alt: Candle[] = [];
  for (let i = 0; i < 10; i++) {
    const price = i % 2 === 0 ? 100 : 110;
    alt.push({ t: 1700000000 + i * 86400, open: price, high: price, low: price, close: price, volume: 1_000_000 });
  }
  const v = realizedVolAnnualized(alt, 365);
  check('realizedVol alternating ±10% ≈ 182% annualised', v != null && Math.abs(v - 182.1) < 2, `got ${v}`);
  check('realizedVol <2 candles = null', realizedVolAnnualized(flatCandles(1), 365) === null);
  // Hourly: same alternating closes over 24 hourly bars -> *sqrt(8760).
  const vH = realizedVolAnnualized(alt, 8760);
  check('realizedVol hourly annualisation > daily', vH != null && v != null && vH > v, `got ${vH} vs ${v}`);
}

console.log('Fee APR + worst case:');
check('feeApr: 1M vol * 365 * 0.25% / 1M TVL = 91.25%', approx(feeApr(1_000_000, 0.0025, 1_000_000) ?? -1, 0.9125, 1e-9));
check('feeApr null on zero TVL', feeApr(1_000_000, 0.0025, 0) === null);
{
  const curve = worstCaseCurve(
    { kind: 'cpmm', sizeUsd: 1000, binsBelow: 20, binsAbove: 10, binStepBps: 25, feePct: 0.0025, tvlUsd: 1_000_000 },
    [-50, 50],
  );
  check('worst case -50% ≈ -5.72%', approx(curve[0].ilPct, -5.72, 0.01), `got ${curve[0].ilPct}`);
  check('worst case +50% ≈ -2.02%', approx(curve[1].ilPct, -2.02, 0.05), `got ${curve[1].ilPct}`);
  const be = breakevenMovePct(
    { kind: 'cpmm', sizeUsd: 1000, binsBelow: 20, binsAbove: 10, binStepBps: 25, feePct: 0.0025, tvlUsd: 1_000_000 },
    2.5,
  );
  check('breakeven move exists for 2.5% fees', be !== null, `got ${be}`);
}

console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
