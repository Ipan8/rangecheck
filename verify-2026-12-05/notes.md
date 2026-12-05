# QC Round 1 — RangeCheck (entry-quality-control)

Date: 5 Dec 2026 (~23:35 WIB). Reviewer: builder-as-reviewer (separate pass over the
LIVE local build + source; no second agent available in this subagent session).
Scope for this phase: local build + code + docs. NOT yet covered (submit is 16 Dec,
outside this task): Vercel deploy URL, public GitHub repo, demo video, Superteam form.

## Review findings (fresh-eyes pass over the live app)

1. [FIXED] React hydration error #418 (1 page error in browser verify) — wallet panel
   rendered server-side from Wallet Standard browser state. Fix: `dynamic(..., {ssr:false})`
   in page.tsx.
2. [FIXED] Backtest 422 on brand-new trending pools (only 1 daily candle). Fix: hourly
   OHLCV fallback in /api/backtest + `timeframeUsed` surfaced in UI + assumptions.
3. [FIXED] Undici headers timeout on slow egress (smoke FATAL on /api/trending). Fix:
   server fetch 60s timeout + 1 retry; smoke fetch 150s timeout.
4. [FIXED] Scaffold `cp -a` overwrote the project README.md with the create-next-app
   default. Fix: README rewritten (this file's parent), screenshots added.
5. [FIXED] Dead code: unused `find('token')` in coingecko.ts; unnecessary `address`/
   `Address` re-export in WalletPanel.tsx. Both removed.
6. [CHECKED, no fix] Fee APR +9,984% on the trending P=NIS/SOL pool is real data
   ($7.5M vol / $69k TVL), not a bug. Footnoted as a snapshot; risk panel shows the
   other side. Left as-is deliberately.
7. [CHECKED, no fix] No API key anywhere in the repo (grep); `.gitignore` covers
   `.env*`; no `.env.local` exists. CoinGecko API link verified live via browser fetch
   (curl to coingecko.com timed out on egress — flaky proxy, not a dead link).
8. [OPEN, not this phase] Vercel deploy, public repo Ipan8, demo video ≤3 min, Superteam
   submit form — all scheduled before 16 Dec 06:59 WIB. API key claim form is Ivan-only.

## Re-verification (FULL, after fixes — this round)

- `npx tsx scripts/test-math.ts` — see scripts/verify-result.json notes / console output
- `npm run build` — production build
- `node scripts/smoke.mjs http://localhost:3002` — 32 checks, live CoinGecko data
- `node scripts/verify-browser.mjs http://localhost:3002 verify-2026-12-05` — Playwright
  full flow + screenshots 01-loaded.png / 02-backtest.png + browser-result.json

## Verdict

**CLEAN PASS for the local-build scope (Round 1 re-verification, 5 Dec ~23:37 WIB):**
- `npx tsc --noEmit` — 0 errors
- `npx tsx scripts/test-math.ts` — 26/26 PASS (all math checks)
- `npm run build` — production build OK
- `node scripts/smoke.mjs` — **32/32 PASS** (live CoinGecko data)
- `node scripts/verify-browser.mjs` — **10/10 checks, 0 console errors, 0 page errors,
  0 failed requests** (screenshots 01-loaded.png / 02-backtest.png, browser-result.json)
- `node scripts/verify-memo.mjs` — memo v1 message structure + signature verified
  against live devnet RPC (see memo-verify.txt)
- **0 new findings** in this full re-verification round.

**1 known open item (NOT a new finding — known before the round, tracked for the
pre-submit round, does not void this pass):**
- Live devnet memo SEND unproven: public devnet RPC disabled `requestAirdrop`
  (HTTP 410 Gone); `faucet.solana.com` needs browser interaction. The memo
  instruction + v1 message + signature are verified; execution needs a funded
  devnet wallet (0.01 SOL from the faucet, Ivan's phone or a parent browser task)
  and one click on "Record this plan on-chain" in the app. Must close before submit.
