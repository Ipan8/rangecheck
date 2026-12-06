# RangeCheck — LP Position Planner for Solana

> **Backtest a liquidity position before you provide it.** Pick a Solana pool, set a
> hypothetical position, and see fee income vs impermanent loss over real price history —
> with the risk in front, not buried.

Built for the **CoinGecko API × Superteam Solana Hackathon** (Long Tail track:
Trading & Financial Markets), 1–15 Dec 2026. Built during the hackathon window.

## Verification (6 Dec 2026)

- Math unit tests: **68/68 pass** (`npx tsx scripts/test-math.ts` — CPMM/DLMM math,
  fee APR, APR quality flags, realised volatility, worst-case curve, both-sided
  breakeven, below-grid breakeven interpolation, vol needs ≥2 returns,
  net = fees + IL + HODL reconciliation, fee-% normalisation,
  token-security parsing + top-10 share + stablecoin exemption + RPC error
  reasons that never leak raw upstream text).
- Local smoke: **56/56 pass** (`node scripts/smoke.mjs http://localhost:3000` —
  trending + established lists, pool detail, OHLCV, DLMM + CPMM backtests, data
  trace, realised vol, same-pair compare, name search, reconciliation,
  both-sided breakeven, per-number provenance, freshness stamp, token security).
- Browser verification: full user flow at **360 / 768 / 1280 / 1920px** + dark mode,
  0 console errors, 0 page errors, 0 px horizontal overflow at every width
  (`verify-2026-12-06-round3/qc3-browser.mjs` + `qc3-followup.mjs` + screenshots).
- Live smoke: **55/55 pass** against the deployed URL
  (`node scripts/smoke.mjs https://rangecheck-ipan12.vercel.app`, 6 Dec 2026
  ~09:50 WIB, deployment `dpl_tfNuwrZwHTEutfaRF1Azv9NX7C3Q`) — 55 is the live
  count because the repeat-backtest cached-trace check is local-only.
- QC: Round 3 (6 Dec) was a **CLEAN PASS** — N1 breakeven below-grid interpolation,
  N2 realised-vol n/a reasons, N3 chart label chips, and N4 fee-APR n/a reason
  fixed and re-verified end to end (unit 68/68, local smoke 56/56, live smoke
  55/55, browser flow 0 errors); F10 compare-row click verified live on the
  exact non-list sibling; F12 screenshots re-shot from the upgraded app.

## What it does

1. **Find a pool** — paste a token mint or pool address, or browse established Solana pools (majors only, TVL ≥ $100k, 30+ days old; the raw trending feed is one click away).
2. **See the token's top pools** — same pair, side by side: TVL, 24h volume, realised fee
   APR (volume × fee% ÷ TVL), 24h price change. Fee APR carries a quality flag — `high turnover` / `spike` when 24h volume is many times the TVL, because the APR annualises one hot day and is not a yield.
3. **Plan a position** — size in USD, Meteora DLMM bins below/above the price (or full-range
   CPMM), horizon 7–180 days.
4. **Backtest it on real OHLCV** — fee income vs impermanent loss, day by day, plus max
   drawdown, % time in range, and the first breakeven day. The chart plots the position against HODL, so the gap between the lines is fees minus impermanent loss.
5. **Compare the same plan across the pair's top pools** — the same position run on every top pool for the pair, ranked by backtested net. The pool with the highest fee APR is not always the one that keeps the most.
6. **Read the risk panel first** — worst-case IL at −50%/−25%/−10%/+10%/+25%/+50%/+100%
   price moves, the price move at which fees stop covering IL, realised volatility (annualised, from hourly closes), token security for the pool's base token (mint/freeze authority + top-10 holder share, from Solana mainnet RPC — `n/a` with the reason when the call fails, never a guess), and a warning when your position is a large share of the pool's TVL. Every assumption is
   listed next to the number it feeds, every result figure cites the endpoint + fetch time that produced it, and a "Data behind this result" panel lists the exact live CoinGecko API calls behind the numbers.

No profits are promised. Every result is labelled a backtest on past data.

## How CoinGecko API is used

All market data comes from CoinGecko's onchain API (GeckoTerminal dataset):

| Endpoint | Used for |
|---|---|
| `GET /networks/solana/trending_pools` | Trending Solana pools on the home screen |
| `GET /networks/solana/tokens/{address}/pools` | Top pools for a token (comparison table) |
| `GET /networks/solana/pools/{address}` | Pool detail: price, TVL, volume, fee %, transactions |
| `GET /networks/solana/pools/{address}/ohlcv/{timeframe}` | Real OHLCV candles that drive the backtest |
| `GET /search/pools` | Pool search by name/symbol |

The server data layer (`src/lib/coingecko.ts`) switches base URL from env:

- **No key (default):** keyless GeckoTerminal API `api.geckoterminal.com/api/v2` — the same
  onchain dataset, no sign-up. (Note: `api.coingecko.com/api/v3/onchain/*` returns 401
  without a key — verified live 5 Dec 2026.)
- **With `COINGECKO_API_KEY`:** CoinGecko Pro API `pro-api.coingecko.com/api/v3/onchain`
  with the `x-cg-pro-api-key` header — deeper history (back to Sep 2021), 500 RPM,
  exclusive endpoints.

All calls are proxied through Next.js route handlers (`src/app/api/*`) with a 60s
(pool) / 5-min (OHLCV) server-side cache, so the key never reaches the browser.
Data is attributed wherever shown ("Powered by CoinGecko API").

## How Solana is used

- **Wallet connect (Wallet Standard)** via `@solana/kit` 8 + `@solana/kit-plugin-wallet`
  + `@solana/react` — no wallet-adapter. Transaction v1.
- **Read-only on-chain read:** the connected wallet's SPL token balances
  (`getTokenAccountsByOwner`) prefill the planner with what you actually hold.
- **Signed transaction (devnet, $0):** "Record this plan on-chain" signs a **memo
  transaction on devnet** containing the plan summary (pool, size, range, backtest
  verdict hash). It moves no funds; the signature links to Solana Explorer. Mainnet is
  never touched — there is no real-money move anywhere in the app.
- No private keys or seeds are ever asked for, stored, or used by the app.

## The math (honest, documented)

`src/lib/lp-math.ts` — ported from the Meridian DLMM paper-trading evaluator
(dry-run validated Nov 2026):

- **CPMM (Raydium AMM / full-range):** classic IL, `IL(r) = 2√r/(1+r) − 1`.
- **DLMM (Meteora):** bin model — position starts ~100% in quote spread over N bins below
  entry; bins convert quote→base as price crosses them; **fees accrue only while the
  price is inside the range**, at the pool's fee rate (reported when available,
  otherwise the DEX default — flagged in-app) × volume × position share of TVL.
- **HODL benchmark:** the same entry capital held 50/50 without rebalancing.
- **Approximations, shown in-app:** pool fee % is `null` on every pool observed live
  so far (25/25) → the DEX default fee is used and flagged as an assumption; OHLCV
  volume is pool volume, not fee volume; the backtest steps once per candle (daily,
  or hourly for pools with less than 7 days of daily history — intraday range exits
  are not modelled).

## Setup

```bash
npm install
cp .env.example .env.local   # optional — app works without a key (keyless path)
npm run dev                  # http://localhost:3000
```

`.env.local` (never committed):

```env
COINGECKO_API_KEY=            # optional — CoinGecko Analyst/Pro key (server-side only)
NEXT_PUBLIC_SOLANA_RPC_URL=https://api.devnet.solana.com
```

Production build: `npm run build && npm start`. Deploy: Vercel (import the repo, set the
env vars above, deploy).

## Screenshots

![Home — established Solana pools](public/screenshots/01-home.png)

![Backtest result with risk panel first](public/screenshots/02-backtest.png)

Screenshots taken from the live upgraded app during verification
(`verify-2026-12-06-round3/`), 6 Dec 2026. The pool shown (Orca SOL / USDC)
is an established pool — its +1,225% fee APR is a 24h snapshot on a $13.8M TVL
pool, flagged `spike`, which is exactly why the risk panel sits next to it.

## Verification

- Math unit tests: `npx tsx scripts/test-math.ts` (68 checks, all pass — CPMM/DLMM math, fee APR, APR quality flags, realised volatility, worst-case curve, both-sided breakeven, below-grid breakeven interpolation, vol needs ≥2 returns, net = fees + IL + HODL reconciliation identity, fee-% normalisation, token-security parsing + top-10 share + stablecoin exemption + RPC error reasons that never leak raw upstream text).
- API smoke test: `node scripts/smoke.mjs http://localhost:3000` (56 checks against
  live CoinGecko data — trending + established lists, pool detail, OHLCV, DLMM + CPMM backtests, data trace, realised vol, same-pair compare, name search, reconciliation, both-sided breakeven, friendly compare errors, per-number provenance, freshness stamp, token security; 55 of 56 run live — the repeat-backtest cached-trace check is local-only).
- Browser verification: `node verify-2026-12-06-round3/qc3-browser.mjs` + `qc3-followup.mjs` (Playwright — full user flow
  incl. name search, gibberish search, compare-row click incl. the exact
  non-list sibling repro, repeat-backtest cached trace, 0 console errors,
  0 page errors, 0 failed requests; screenshots in `verify-2026-12-06-round3/`);
  plus the UI pass at 360 / 768 / 1280 / 1920px + dark mode in the same scripts
  (0 console errors, 0 page errors, 0 px horizontal overflow at every width).

## Attribution

Market and onchain data: [CoinGecko API](https://www.coingecko.com/en/api) — "Powered by
CoinGecko API". Built on Solana.

## Disclaimer

RangeCheck is a planning and education tool, not financial advice. Backtests use past
data; past performance does not predict future returns. Liquidity providing can lose
money — read the risk panel before any decision.
