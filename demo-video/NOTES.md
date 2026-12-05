# RangeCheck demo video — status 6 Dec 2026 ~07:00 WIB

## 1. Default-view fix (shadow-judge suggestion) — DONE + LIVE
- `isEstablishedPool`: BOTH sides major tokens (SOL/WSOL/USDC/USDT/USDE/JUP/
  JITOSOL/MSOL/WBTC/ETH/RAY/ORCA/PYTH/JTO), TVL ≥ $100k, age ≥ 30 days.
  First attempt (one-side rule) let old memecoins through (Fartcoin, TRUMP…);
  tightened to both-sides after local smoke caught it.
- Full trending list stays reachable via "Show all trending pools" toggle.
- Also fixed: `/api/trending` fetched the same URL twice per request
  (Promise.all race vs the in-memory cache) — now sequential; trending +
  top-pools cache TTL 60s → 5 min (keyless rate-limit pressure).
- Local smoke 34/34 PASS; live smoke 34/34 PASS (paced, SMOKE_DELAY_MS=4000).
- Live: https://rangecheck-ipan12.vercel.app/ — deployment
  dpl_ENdfuesL8vqDkk97ZxbbaVPWj8Y1, alias rangecheck-ipan12.vercel.app.
  Home HTML serves "Established Solana pools"; live /api/trending returns
  5 established (SOL/USDC: orca, raydium, raydium-clmm, meteora ×2).
- GitHub push: commit 821f530d55f6b44c356beecbda082e6175de49ab (main) —
  verified via raw.githubusercontent (ESTABLISHED_TOKEN + "Established Solana
  pools" present). 4 files: src/lib/coingecko.ts, src/app/api/trending/route.ts,
  src/app/page.tsx, scripts/smoke.mjs.

## 2. Demo video — FRAMES RECORDED, VO WAITING ON TTS QUOTA
- Narration (English, 4 segments, ~1,157 chars, est. ~90s): demo-video/narration.txt
- TTS: Gemini 2.5-flash-preview-tts, voice Kore, PCM 24kHz. gen-tts.py is
  FAIL-FAST on quota (exit 3, no retry loop, resumable — skips existing segs).
- **6 Dec ~06:36 WIB: QUOTA_EXHAUSTED on seg01 (0/4 recorded).**
  Google: "limit: 10, model: gemini-2.5-flash-tts … Please retry in 8h54m"
  → reset ~15:30 WIB. No segments on disk yet (audio/ empty).
- Frames: record.mjs drove the LIVE app (Playwright, viewport 1920×1080,
  deviceScaleFactor=2 → 3840×2160 PNGs, 2 fps). 110 frames, 92.7s, 0 JS errors.
  Steps: title 0.0s → home (established) 8.4s → planner SOL/USDC 17.4s →
  backtest result 27.3s → risk panel 52.6s → assumptions 66.6s → end 76.5s.
  (raw/ = 34 MB.) Two issues hit during recording, both diagnosed + fixed:
  (a) :18082 forwarder briefly failed to tunnel to *.vercel.app (~06:40,
  transient egress flap — recovered by itself); (b) Chromium cannot use the
  env hatch-egress-proxy:3128 hostname (async DNS does not resolve the
  /etc/hosts entry — tunnel fails for every host). :18082 + fresh SPKI is
  the working path. Fresh SPKI (6 Dec): oHr/diA3XjCTb7UKhCzeXgQKnkH+WgfZLbEtOUZreVA=
- Build: build-video.py — concat demuxer → fps=30, scale → 1920×1080,
  libx264 CRF 18 preset slow, yuv420p; audio atempo to video length
  (must stay 0.85–1.15). With VO missing it builds video-only.mp4 and
  exits 3 with resume instructions.
- Resume (after ~15:00 WIB reset): `bash resume.sh` in demo-video/
  (gen-tts.py → build-video.py → 3 frame grabs). Then frame-verify the
  3 grabs (title / live demo / end card) before reporting. Do NOT upload
  to YouTube — Ivan reviews every garapan video before submit.
- Video specs: ≤3 min, 1920×1080, English, Kore VO, CRF 18 slow.
  End card shows live demo URL + repo link.

## 3. Gap-closing upgrade (6 Dec 2026 ~06:30–07:30 WIB) — FRAMES MUST BE RE-RECORDED
- Competitor research (competitors-20261206.md, x-search-20261206.md): 9 entries mapped;
  direct threats in our track: Arcanum LP Desk (highest), Holyfake, SlippageLens.
- What changed: same-pair plan comparison (`/api/compare` + ranked table), APR quality flags (`spike`/`high turnover`) in
  every pool table + result stat, realised 24h volatility in the risk panel,
  "Data behind this result" API trace panel, position-size-vs-TVL warning,
  HODL line on the NetChart, risk panel moved BEFORE the result stats, mobile
  360px fixes (search input + table scroll). Unit tests 35/35, local smoke 43/43.
- **The frames in raw/ are now TWO upgrades stale (pre-established-view AND
  pre-gap-upgrade). Re-record everything with record.mjs after the upgrade is
  live + QC-clean.** Narration (narration.txt) is still accurate in structure
  but should gain one line on the compare table + one line on the APR flag
  (the two most judge-visible new features) — keep total ≤3 min.
- VO still 0/4 — Gemini TTS quota reset ~15:30 WIB. Resume: `bash resume.sh`.
