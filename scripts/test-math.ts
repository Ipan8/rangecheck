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
  breakevenMovesPct,
  resolveFeePct,
  type Candle,
} from '../src/lib/lp-math';
import { mapPool } from '../src/lib/coingecko';
import { authorityState, top10SharePct, isStablecoinSymbol, shortRpcReason } from '../src/lib/token-security';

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

console.log('Reconciliation identity + both-sided breakeven (QC Round 1: F2, F8):');
{
  // Rising price, DLMM narrow range — the QC example shape (net negative
  // while fees are positive). Identity must hold EXACTLY by construction:
  // net = fees + IL + HODL return, all vs entry capital.
  const rising: Candle[] = [];
  for (let i = 0; i < 30; i++) {
    const price = 100 * Math.pow(1.01, i);
    rising.push({ t: 1700000000 + i * 86400, open: price, high: price, low: price, close: price, volume: 1_000_000 });
  }
  const r = backtest(
    { kind: 'dlmm', sizeUsd: 1000, binsBelow: 20, binsAbove: 10, binStepBps: 25, feePct: 0.0025, tvlUsd: 1_000_000 },
    rising,
    'meteora',
  );
  const sum = r.feeIncomePct + r.ilPct + r.hodlReturnPct;
  check('net = fees + IL + HODL return (DLMM rising)', approx(r.netPct, sum, 1e-9), `net ${r.netPct} vs sum ${sum}`);
  check('hodlReturnPct positive on rising price', r.hodlReturnPct > 0, `got ${r.hodlReturnPct}`);
  const r2 = backtest(
    { kind: 'cpmm', sizeUsd: 1000, binsBelow: 20, binsAbove: 10, binStepBps: 25, feePct: null, tvlUsd: 1_000_000 },
    rising,
    'raydium',
  );
  check('net = fees + IL + HODL return (CPMM rising)', approx(r2.netPct, r2.feeIncomePct + r2.ilPct + r2.hodlReturnPct, 1e-9));
  // Both-sided breakeven: DLMM, fees 9.09% — up crosses near +18%, down near -22%.
  const moves = breakevenMovesPct(
    { kind: 'dlmm', sizeUsd: 1000, binsBelow: 20, binsAbove: 10, binStepBps: 25, feePct: 0.0025, tvlUsd: 1_000_000 },
    9.09,
  );
  check('breakeven up side exists', moves.up != null, `got ${moves.up}`);
  check('breakeven down side exists', moves.down != null, `got ${moves.down}`);
  check('breakeven up ≈ +18%', moves.up != null && moves.up > 15 && moves.up < 20, `got ${moves.up}`);
  check('breakeven down ≈ -22%', moves.down != null && moves.down < -20 && moves.down > -25, `got ${moves.down}`);
  check('breakevenMovePct returns the tighter side', breakevenMovePct(
    { kind: 'dlmm', sizeUsd: 1000, binsBelow: 20, binsAbove: 10, binStepBps: 25, feePct: 0.0025, tvlUsd: 1_000_000 },
    9.09,
  ) === moves.up);
}

console.log('Fee normalisation (QC Round 1: F13):');
{
  // pool_fee_percentage is PERCENT: "0.25" means 0.25% -> fraction 0.0025.
  const base = {
    id: 'solana_X', type: 'pool',
    attributes: {
      address: 'X', name: 'A / B', pool_fee_percentage: '0.25',
      base_token_price_usd: '1', fdv_usd: null, market_cap_usd: null,
      reserve_in_usd: '1000000', pool_created_at: null,
      price_change_percentage: {}, volume_usd: {}, transactions: {},
    },
    relationships: { base_token: { data: { id: 'solana_A' } }, quote_token: { data: { id: 'solana_B' } }, dex: { data: { id: 'orca' } } },
  };
  const p = mapPool(base as never, []);
  check('mapPool "0.25" percent -> 0.0025 fraction', p.feePct === 0.0025, `got ${p.feePct}`);
  const pNull = mapPool({ ...base, attributes: { ...base.attributes, pool_fee_percentage: null } } as never, []);
  check('mapPool null fee stays null', pNull.feePct === null, `got ${pNull.feePct}`);
  check('resolveFeePct trusts a real 0.25% fee', resolveFeePct(0.0025, 'orca').fee === 0.0025 && !resolveFeePct(0.0025, 'orca').assumed);
  check('resolveFeePct rejects a mis-scaled 25% fee', resolveFeePct(0.25, 'orca').assumed && resolveFeePct(0.25, 'orca').fee === 0.003, `got ${JSON.stringify(resolveFeePct(0.25, 'orca'))}`);
  check('resolveFeePct null -> orca default 0.30%', resolveFeePct(null, 'orca').fee === 0.003 && resolveFeePct(null, 'orca').assumed);
}

console.log('Token security (F7): mint authority, top-10 share, stablecoin exemption:');
{
  // Mint-authority parsing: kit Option shape { __option: 'Some', value } /
  // { __option: 'None' } — the shape fetchMint decodes from the mint account.
  check('authorityState Some -> active', authorityState({ __option: 'Some', value: 'Auth1111111111111111111111111111111111111' } as never) === 'active');
  check('authorityState None -> none', authorityState({ __option: 'None' } as never) === 'none');
  check('authorityState null -> none', authorityState(null) === 'none');
  // Top-10 share: 10 accounts holding 10 each, supply 1,000,000,000 raw at 6 decimals = 1,000 units -> 10%.
  check('top10SharePct 100 / 1000 = 10%', approx(top10SharePct([10, 10, 10, 10, 10, 10, 10, 10, 10, 10], BigInt(1_000_000_000), 6) ?? -1, 10, 1e-9));
  check('top10SharePct ignores null entries', approx(top10SharePct([50, null, null, null, null, null, null, null, null, null], BigInt(1_000_000_000), 6) ?? -1, 5, 1e-9));
  check('top10SharePct zero supply = null', top10SharePct([10, 10], BigInt(0), 6) === null);
  // Stablecoin exemption: USDC/USDT/USDE keep mint authority by design.
  check('isStablecoinSymbol USDC', isStablecoinSymbol('USDC') === true);
  check('isStablecoinSymbol usdc (case-insensitive)', isStablecoinSymbol('usdc') === true);
  check('isStablecoinSymbol SOL is not a stablecoin', isStablecoinSymbol('SOL') === false);
  check('isStablecoinSymbol null is not a stablecoin', isStablecoinSymbol(null) === false);
  // Error reasons never leak raw upstream text into the UI (F9): a 429 is
  // named, a transport failure is named, anything else gets a short generic
  // reason — never the raw blob.
  check('shortRpcReason 429 -> rate-limited', shortRpcReason(new Error('HTTP error (429): Too Many Requests')).includes('rate-limited'));
  check('shortRpcReason fetch failed -> request failed', shortRpcReason(new Error('fetch failed')).includes('request failed'));
  check('shortRpcReason unknown blob -> short generic reason', shortRpcReason(new Error('Solana error #8100002; Decode this error by running `npx @solana/errors decode -- 8100002')) === 'request failed — try again');
  check('shortRpcReason never echoes the raw text', !shortRpcReason(new Error('Solana error #8100002; secret-blob-xyz')).includes('8100002'));
}

console.log('QC Round 3 (N1/N2): below-grid breakeven interpolation + vol needs ≥2 returns:');
{
  const dlmm = { kind: 'dlmm', sizeUsd: 1000, binsBelow: 20, binsAbove: 10, binStepBps: 25, feePct: 0.0025, tvlUsd: 1_000_000 } as const;
  // N1: Blepp/SOL shape — +0.004% fees on a young pool. The true crossing
  // is far below the 5% grid floor; the old code returned ±5%.
  const tiny = breakevenMovesPct(dlmm, 0.004);
  check('breakeven below-grid up is tiny but > 0', tiny.up != null && tiny.up > 0 && tiny.up < 1, `got ${tiny.up}`);
  check('breakeven below-grid down is tiny but < 0', tiny.down != null && tiny.down < 0 && tiny.down > -1, `got ${tiny.down}`);
  // Zero fees: the crossing is at no move at all.
  const zero = breakevenMovesPct(dlmm, 0);
  check('breakeven zero fees = 0 both sides', zero.up === 0 && zero.down === 0, `got ${JSON.stringify(zero)}`);
  // Regression: the 9.09% case still interpolates between grid points.
  const big = breakevenMovesPct(dlmm, 9.09);
  check('breakeven 9.09% up still ≈ +18%', big.up != null && big.up > 15 && big.up < 20, `got ${big.up}`);
  check('breakeven 9.09% down still ≈ -22%', big.down != null && big.down < -20 && big.down > -25, `got ${big.down}`);
  // N2: a single return has zero variance around its own mean — that is
  // not a measured 0% vol.
  const two: Candle[] = [
    { t: 1700000000, open: 100, high: 100, low: 100, close: 100, volume: 1_000_000 },
    { t: 1700003600, open: 100, high: 101, low: 100, close: 101, volume: 1_000_000 },
  ];
  check('realizedVol 2 closes (1 return) = null', realizedVolAnnualized(two, 8760) === null);
  // Flat price with 2+ returns is still a genuine 0.
  check('realizedVol flat 10 closes still = 0', realizedVolAnnualized(flatCandles(10), 365) === 0);
}

console.log(failures === 0 ? '\nALL TESTS PASSED' : `\n${failures} TEST(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
