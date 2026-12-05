# Shadow Judge — RangeCheck (vision, from real screenshots + live runs)

Date: 5 Dec 2026 ~23:45 WIB. Judge type: vision (screenshots 01-loaded.png,
02-backtest.png viewed directly) + live API/browser verification. NOT a text mock.
Competition rubric: the listing's own — Usefulness · CoinGecko data at work ·
Execution · Solana integration · Design & demo — plus the track lens
("are the numbers right, and is the risk handled?").

## Scores

| Criterion | Score | Why |
|---|---|---|
| Usefulness | 75/100 | Real problem for a specific user (Solana LP deciding where to put money this week). Would be used next week. Docked: trending defaults to 1-day-old memecoins; a serious LP wants established pools (SOL/USDC etc.) — search covers them, but the default view reads casino-like. |
| CoinGecko data at work | 85/100 | Data drives everything: trending, top pools, pool detail, OHLCV backtest (5 endpoints). Attribution present. Keyless/pro switch documented and honest about the 401 finding. Docked: keyless history depth forces the hourly fallback (disclosed, but a real Analyst key would be stronger). |
| Execution | 85/100 | Full flow verified live end to end (search → select → backtest → risk panel), 0 console/page errors, 0 failed requests. README complete: setup, .env.example, both required sections, 2 screenshots. Docked: no public deploy / repo / video yet (out of scope for this phase — scheduled before 16 Dec). |
| Solana integration | 65/100 | Wallet connect (Wallet Standard, kit 8, tx v1) + SPL holdings read implemented in UI; memo instruction + v1 message structure/signature verified against live devnet RPC. Docked hard: the LIVE memo send is NOT proven (public devnet faucet 410 Gone; faucet.solana.com needs browser interaction) and the wallet click path was never exercised (no wallet in headless Chromium). |
| Design & demo | 75/100 | Clean, readable, risk-first, all-English. Stats, chart, risk table, assumptions all render well at desktop width. Docked: plain styling (no design system), simple SVG polyline chart, no video yet. |
| Track lens: numbers right, risk handled | 85/100 | Math unit-tested (26 checks incl. CPMM IL identities + DLMM bin model vs Meridian); assumptions disclosed next to the numbers they feed; risk panel renders BEFORE any profit claim; worst-case IL curve + breakeven move shown. Docked: daily-step backtest, intraday range exits unmodelled (disclosed). |

**Overall: ~78%. Verdict: SUBMIT** (≥60% threshold) — on build quality.

## Calibration overlay (mandatory per shadow-judge-calibration)

- This shadow is **uncalibrated for this competition family**: the real judges are
  HUMAN (Superteam/CoinGecko), not GLM. The ledger is 0-for-2 at predicting top-50
  (INVERTIA text-mock 92 → real 314th/441; FROSTFALL #662/871). Serpent GP vision
  86/100 still awaits its real result (18 Dec).
- Field size is UNKNOWN (listing states no entry count) — "78/100" in a 20-entry
  track is a different claim from 78/100 in a 500-entry field.
- Therefore: this is a **submission signal, not a win prediction**. Do not cite it
  to Ivan as a probability of winning.

## Defects the shadow found (fed back into QC)

1. Wallet/memo flow unverified end to end — recorded as the 1 open item in
   verify-2026-12-05/notes.md; must close before submit (funded devnet wallet via
   faucet.solana.com from a browser, then click the button).
2. Trending defaults to memecoin casino — consider defaulting the comparison to a
   curated established-pool list (SOL/USDC, JitoSOL/SOL) before submit.

## Ledger line

- SHADOW LEDGER — RangeCheck — CoinGecko API Hackathon (Superteam, Trading track) — 5 Dec 2026
- Shadow judge: vision (screenshots + live runs), human-rubric scoring
- Shadow scores: Usefulness 75 / CoinGecko 85 / Execution 85 / Solana 65 / Design 75 / Track lens 85 — overall ~78%, SUBMIT
- Real result: PENDING, due 22 Dec 2026
- Gap / Lesson: (to fill when the result lands)
