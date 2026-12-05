# PUSH MANIFEST — RangeCheck (Long Tail / CoinGecko Hackathon)

> The agent that built this app CANNOT create the GitHub repo (needs a browser
> task). This manifest is everything the parent/browser agent needs to publish it.

- **Proposed repo:** `Ipan8/rangecheck` (public). If that name is taken, `Ipan8/rangecheck-lp-planner`.
- **Source dir:** `~/workspace/long-tail-coingecko/`
- **Branch:** `main`. **Commit message:** `Initial commit: RangeCheck — LP Position Planner (CoinGecko API Hackathon, 5 Dec 2026)`
- **License:** MIT (add a LICENSE file at push time if wanted — none in the tree yet).

## What to push (everything in the source dir EXCEPT)

- `node_modules/` (gitignored)
- `.next/` (gitignored)
- `.env.local` (does not exist; `.env*` is gitignored — verify nothing with a real
  key is ever added; `.env.example` is safe to push, it contains no key)

## Pre-push checks (run in the source dir)

```bash
cd ~/workspace/long-tail-coingecko
git status --short          # expect: only intended source files, no node_modules/.next
grep -r "x-cg-pro-api-key" --include="*.ts" src/ | grep -v "process.env"  # expect: header NAME only, no key value
ls -a | grep -i "^\.env"    # expect: only .env.example
npm run build               # expect: Compiled successfully
```

## Push commands (for the agent with browser/git access)

```bash
cd ~/workspace/long-tail-coingecko
git init
git add -A
git commit -m "Initial commit: RangeCheck — LP Position Planner (CoinGecko API Hackathon, 5 Dec 2026)"
gh repo create Ipan8/rangecheck --public --source=. --remote=origin --push
# or: create the repo in the browser at github.com/new, then:
# git remote add origin https://github.com/Ipan8/rangecheck.git
# git push -u origin main
```

## After the repo exists

1. Vercel: import `Ipan8/rangecheck`, set env `COINGECKO_API_KEY` (only AFTER Ivan
   claims the Analyst key — the app works without it) and
   `NEXT_PUBLIC_SOLANA_RPC_URL=https://api.devnet.solana.com`, deploy.
2. Verify the deploy with `node scripts/smoke.mjs <vercel-url>` (32 checks).
3. Record the live URL + commit hash in `verify-2026-12-05/notes.md` (QC Round 2).
4. Demo video (≤3 min, English, VO Kore, CRF 18) — only after the deploy is verified.

## Verified state at manifest time (5 Dec 2026 ~23:45 WIB)

- Local prod build: OK (`npm run build`, Next.js 16.5.0). Local server: http://localhost:3002
- Math tests: 26/26 PASS. API smoke: 32/32 PASS (live CoinGecko data).
- Browser verify: 10/10, 0 console errors, 0 page errors, 0 failed requests.
- QC Round 1: CLEAN PASS (see verify-2026-12-05/notes.md). Shadow judge: ~78% SUBMIT (uncalibrated, see shadow-judge.md).
- Open item: live devnet memo SEND unproven (faucet 410) — needs 0.01 devnet SOL + one click; not a blocker for the repo push.
