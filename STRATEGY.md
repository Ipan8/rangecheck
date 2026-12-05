# STRATEGY — Long Tail: LP Position Planner ("RangeCheck")
## CoinGecko API Hackathon on Solana (Superteam × CoinGecko)

- **Builder:** Ivan (Irfan Husni Fuadi), independent builder, Indonesia. Agent: Suneo.
- **Track:** Trading & Financial Markets — https://superteam.fun/earn/listing/long-tail-trading-and-financial-markets-with-coingecko-data/
- **Dates (verified from listing, read 5 Dec 2026 22:39 WIB):**
  - Hackathon build window: 1–15 Dec 2026. Submit deadline: **15 Dec 2026 23:59 UTC = 16 Dec 2026 06:59 WIB**.
  - Results: 22 Dec 2026.
  - Analyst API key claim form closes: **12 Dec 2026 23:59 UTC = 13 Dec 06:59 WIB** — Ivan-only step (see §6).
- **Prizes (this track):** 1st $3,000 USDC + 1-yr CoinGecko Lite plan ($5,988) · 2nd $2,000 USDC + Lite · 3rd $1,250 USDC + Lite · 4th/5th Analyst plan only (NO cash). Cash goes to 1st–3rd only. Total pool across 4 tracks $25,000 USDC.

## 1. Official rules (prebuild gate — read from the listing)

- Submit: live app link + public GitHub repo + demo video ≤ 3 min + README with setup steps, `.env.example` (no real keys), sections **"How CoinGecko API is used"** + **"How Solana is used"**, 2–4 screenshots/GIFs, CoinGecko attribution wherever data is shown.
- Project must be built during the hackathon (1–15 Dec). One project, one track. CoinGecko API data must be CORE to the product. Project must use Solana (onchain data, wallet connect, sign, pay, or program).
- NOT considered: slides/mockups/concept video without a working build; CoinGecko mentioned but not meaningfully used; a Builder-Kit recipe re-skinned; leaked API keys; fabricated results.
- Judging: Usefulness (real problem, would someone use it next week?) · CoinGecko data at work · Execution (works end to end, judge can run it from README) · Solana integration · Design & demo (clear 3-min story).
- **This track's lens (verbatim): "are the numbers right, and is the risk handled?"** — "The numbers must be right and the risk visible. You don't need to show profits."
- FAQ: mainnet or devnet, either. Paper trading is fine. No need to show profits.

## 2. What wins on Superteam Earn (pattern from Suneo's own record)

- HSK MandatePay (DoraHacks, shadow judge 66% SUBMIT): won the gate on strategy receipt → build → independent verification → fix loop → proof archived. Lesson: judges score the LIVE thing, not the pitch; every number must be re-read from evidence, not memory.
- INVERTIA lesson: a text mock scored 92/100 while the real judge ranked it 314/441. A shadow score is not QC and not a judge.
- Meridian (own LP evaluator, 20 Nov 2026): the honest math is the product. Breakeven analysis showed a +5% TP / −50% SL strategy needs >71–93% winrate — the numbers, shown honestly, ARE the value. Judges in this track explicitly reward that honesty.
- Winning pattern for this track: real data driving every number, fee/slippage assumptions shown next to every result, risk in front (not buried), a specific user (Solana LP deciding where to put money this week).

## 3. Concept — "RangeCheck": LP Position Planner for Solana

**User:** a Solana LP deciding whether to provide liquidity to a Meteora DLMM / Orca / Raydium pool, and which pool for the same pair.
**Flow:**
1. Paste a token mint (or pool address) — or pick from trending Solana pools.
2. App fetches the token's top pools from CoinGecko/GeckoTerminal onchain API, with real volume, TVL, price change, transactions.
3. User sets a hypothetical position: size (USD), range (DLMM bins below/above, or full-range CPMM), horizon (7/30/90 days).
4. App **backtests that exact position over real OHLCV history**: fee income vs impermanent loss, day by day, using the Meridian DLMM bin model (fees accrue ONLY while price is inside the range; bins convert SOL↔base as price crosses them) and the constant-product IL formula for CPMM pools.
5. **Pool comparison table** for the same pair: realized fee APR (volume × fee% ÷ TVL), IL over the horizon, net result, max drawdown, % time in range, breakeven holding days.
6. **Risk panel, first:** worst-case IL at ±10/25/50% price moves, "you lose money if price moves beyond ±X%", pool age, TVL/volatility flags, and every assumption listed next to the number it feeds (fee % source, data window, model limits).

**Differentiator (vs the Builder Kit "Screener with a decision log" recipe and vs generic dashboards):**
- Not a screener — a **planner with a backtest**. The judge can change the range and watch the fee-vs-IL verdict flip; the decision, not the list, is the product.
- **DLMM bin math reused from Meridian** (proven evaluator, documented approximations, PnL-sanity guard) — not a hand-waved "IL = 2√r/(1+r)" for every pool type.
- **Risk-first UX:** the loss scenarios render before the profit scenarios. No "APY 4,000%" without the IL next to it.
- **On-chain plan record:** connect a Solana wallet → optionally sign a **devnet memo transaction** recording the plan hash (paper position, $0, no mainnet money) — a real signed transaction, verifiable on explorer. Paper trading is explicitly allowed by the FAQ.

**What it is NOT:** not a trading bot, not auto-buy, not a promise of profit, not financial advice. Every result is labelled "backtest on past data — past performance does not predict future returns".

## 4. Data — CoinGecko API (verified live 5 Dec 2026)

**Critical finding from live testing (5 Dec ~22:39 WIB):** `api.coingecko.com/api/v3/onchain/*` returns **401 without an API key** ("Requests without API key are not allowed for this endpoint"). The keyless path for onchain data is the **GeckoTerminal API** (`https://api.geckoterminal.com/api/v2`, same CoinGecko onchain dataset, no key) — verified live from the VM:
- `GET /networks/solana/trending_pools` → 200, real pools (e.g. Jesus/SOL `6QBZTrQjWFe5o57yVivdHbjizXoWRV4pw5nZ9iCSgBby`).
- `GET /networks/solana/pools/{address}?include=base_token,quote_token,dex` → 200, full pool attributes (price, FDV, volume, txns, `pool_fee_percentage`).
- `GET /networks/solana/pools/{address}/ohlcv/day?aggregate=1&limit=5` → 200, real `[timestamp, open, high, low, close, volume]` candles.
- `GET /api/v3/ping` → 200 ("To the Moon!").

**Architecture:** one data layer (`lib/coingecko.ts`) with a switchable base URL + optional key header:
- **Dev / no-key (now):** GeckoTerminal `api.geckoterminal.com/api/v2` — identical onchain endpoints and response shapes.
- **With Analyst key (after Ivan claims it):** `pro-api.coingecko.com/api/v3/onchain` + `x-cg-pro-api-key` header — deeper history (back to Sep 2021 vs 6 months), 500 RPM, exclusive endpoints. The app reads `COINGECKO_API_KEY` from env; if absent it uses the keyless path and says so in the UI footer.
- **Endpoints used:** pool by address · pools multi · token top pools (`/tokens/{address}/pools`) · pool OHLCV (`/ohlcv/{day|hour|minute}`, aggregate, currency=usd) · trending pools (Solana) · search pools · simple token price. All attribution per CoinGecko brand guide ("Powered by CoinGecko API" + link).

**Honesty notes (shown in-app, next to the numbers):**
- `pool_fee_percentage` is `null` on some pools (e.g. the Jesus/SOL pool above) → the app falls back to the DEX default fee (Raydium 0.25%, Orca Whirlpool per-pool, Meteora DLMM variable) and **flags it as an assumption**.
- OHLCV volume is pool volume, not fee volume; fee estimate = volume × fee% × (position TVL share). Fee APR is computed, never quoted from a third party.
- Backtest window is limited by available history (keyless: ~6 months); the UI shows the exact candle count and date range used.

## 5. Solana integration (per solana-dev skill)

- **Stack:** Next.js (App Router) + TypeScript. Wallet via **@solana/kit 8** plugin client (`@solana/kit-plugin-wallet`, `walletSigner`) + `@solana/react` — NOT wallet-adapter (deprecated path per skill). Transaction v1 (`transactionConfig: { version: 1 }`).
- **What Solana does in the product:**
  1. Wallet connect (Wallet Standard) — address shown, no funds touched.
  2. Read-only on-chain read: wallet's SOL + SPL token balances via public RPC (`getTokenAccountsByOwner`) to prefill "you hold X" in the planner.
  3. **Devnet memo transaction** ("Record this plan on-chain"): user signs a memo tx on devnet (faucet SOL, $0) containing the plan hash + key params; tx signature + explorer link shown. This is the signed-transaction proof judges can verify. Mainnet is never touched; no real-money move exists in the app.
- **Safety:** never ask for / store private keys or seeds; agent wallet `0xa9cB01C54930511202fd75734bcdDe8FbE9B2453` is the demo address shown in README/video only — the app never signs with it. No mainnet transactions, no swaps, no claims.

## 6. Ivan-only step — Analyst API key claim (DO NOT do this as Ivan)

- **Form:** https://tally.so/r/4arjxO — "CoinGecko API × Superteam Solana Hackathon | Claim your Analyst access"
- **Closes:** 12 Dec 2026 23:59 UTC (**13 Dec 06:59 WIB**).
- **Fields (read from the live form 5 Dec 22:38 WIB):** email address (key sent here) · name · X handle or profile link (optional) · Superteam Earn profile link (used to match registration) · GitHub profile URL (optional) · country of residence (required, eligibility).
- **Draft answers for Ivan (fill from his phone/browser):**
  - Email: `garasigerobak@gmail.com` (his hackathon/login email on record)
  - Name: Irfan Husni Fuadi
  - X handle: `@Garasi201` (active; @ivannaa808 is suspended — do NOT use it)
  - Superteam Earn profile: Ivan's Earn profile link (he must paste his own — Suneo does not have it)
  - GitHub: https://github.com/Ipan8
  - Country: Indonesia
- **After the key arrives by email:** Ivan forwards/pastes ONLY the fact that it arrived (never the key in chat); Suneo puts it in Vercel env vars + `.env.local` (gitignored), never in the repo. The app already works without it (keyless path), the key only deepens history + raises limits.

## 7. Build plan (this phase)

1. ✅ Phase 0 — this file + gate receipt (below).
2. Scaffold Next.js app in `~/workspace/long-tail-coingecko/` (TypeScript, App Router, no DB, server-side CoinGecko proxy route with in-memory cache to respect rate limits).
3. Core lib: `lib/lp-math.ts` — CPMM IL formula + DLMM bin model ported from Meridian `paper-trading/evaluator.mjs` (documented approximations kept) + fee accrual + backtest engine + risk metrics (max DD, time-in-range, breakeven days, worst-case IL curve).
4. UI (English): search/token input → top-pools table → planner form → backtest chart (SVG, no heavy chart lib) + comparison table + risk panel + assumptions box + wallet connect + devnet memo record.
5. README (English) with setup, `.env.example`, "How CoinGecko API is used", "How Solana is used", screenshots (taken after UI works).
6. Local smoke test (Playwright or curl + node script): app boots, trending loads, pool+OHLCV load, backtest returns sane numbers, 0 console errors.
7. QC clean pass (entry-quality-control, fresh-eyes review → fix → FULL re-verify) + shadow judge → evidence archived under `verify-YYYY-MM-DD/`.
8. Push manifest prepared for repo `Ipan8` (repo creation needs a browser task — parent arranges; DO NOT create the repo from here).
9. **Not in this phase:** Vercel deploy (needs repo), demo video (after app + QC — VO Kore, CRF 18, ≤3 min, English), final submit (16 Dec).

## 8. Risks & honest odds

- **Field unknown, likely crowded** (4 tracks, $25k total value, cash only top 3 per track). The Builder Kit gives every entrant a working reference — differentiation must be real math + risk honesty, not polish.
- **Keyless rate limits** (GeckoTerminal ~30 calls/min) — mitigated by server-side caching + small candle counts; Analyst key removes this.
- **DLMM fee model is an approximation** (per-bin fee share, dynamic fees) — disclosed in-app; the backtest is labelled an estimate, never a guarantee.
- **Time:** 10 days to deadline. Scope is deliberately one screen + one engine, no auth, no DB, no program deployment (a program would add audit surface with no judging payoff — wallet + signed memo tx satisfies "meaningful Solana use" alongside on-chain data reads).

---

## PREBUILD GATE RECEIPT

| Gate item | Status | Evidence |
|---|---|---|
| Official rules read | ✅ PASS | Listing fetched live 5 Dec 22:33 WIB (page crawled 4 min prior): prizes, eligibility, submit requirements, judging lens, FAQ |
| CoinGecko toolchain studied | ✅ PASS | MCP/Docs/Agent Skill + Builder Kit links on listing; Agent Skill install `npx skills add coingecko/skills -g -y` noted; endpoints verified against docs.coingecko.com (pool OHLCV, token OHLCV, keyless public API) |
| Live data path proven | ✅ PASS | GeckoTerminal keyless API live from VM 5 Dec 22:39 WIB: trending pools 200, pool detail 200, OHLCV 200 (real candles). CoinGecko `/onchain` without key = 401 (proven, not assumed) |
| Winner pattern studied | ✅ PASS | §2 — HSK SOP + INVERTIA lesson + Meridian honest-math precedent |
| Differentiator defined | ✅ PASS | §3 — planner+backtest (not screener), DLMM bin math, risk-first, devnet memo plan record |
| Twist (<10% of field) | ✅ PASS | Backtested fee-vs-IL with per-bin DLMM simulation + worst-case IL curve shown before any profit number |
| Solana plan (skill-loaded) | ✅ PASS | solana-dev SKILL.md read in full; @solana/kit 8 + kit-plugin-wallet + @solana/react; tx v1; devnet memo |
| QC plan | ✅ PASS | entry-quality-control SKILL.md read in full; QC loop + evidence dir defined in §7 |
| Ivan-only steps listed | ✅ PASS | §6 — API key form (link, deadline, draft answers); repo creation (browser task); no key/secret handling by agent |
| **GATE VERDICT** | **✅ PASS — BUILD APPROVED** | 5 Dec 2026 ~22:45 WIB |
