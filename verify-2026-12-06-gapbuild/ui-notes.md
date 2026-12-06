# UI/UX pass — F7/F8/F9 build (Ivan palette rule, 6 Dec 2026 ~08:38 + 08:45)

## What was checked (headless Chromium, local prod build, real render)

Script: `verify-2026-12-06-gapbuild/shoot.mjs` — home + backtest at each width.
Result: **0 console errors, 0 page errors, 0 px horizontal overflow at all four widths.**

| Width | Home overflow | Backtest overflow | Chart | Notes |
|---|---|---|---|---|
| 360px phone | 0px | 0px | 294px wide, fits | Stats stack 1/col; tables scroll inside cards (pre-existing U2 design); search input fits; provenance lines quiet |
| 768px tablet | 0px | 0px | 702px, fits | Stats 4/col; pool table fits without scroll; planner fields wrap cleanly |
| 1280px laptop | 0px | 0px | 954px, fits | Stats 5+3; full table visible; hierarchy clear |
| 1920px desktop | 0px | 0px | 954px, fits | Content stays in the centred 1020px column (incumbent max-width); comfortable, no stretched lines |

Screenshots: `360-phone-{home,backtest}.png`, `768-tablet-{home,backtest}.png`,
`1280-laptop-{home,backtest}.png`, `1920-desktop-{home,backtest}.png` in this dir.
Machine output: `shoot-result.json`.

## Palette decisions (incumbent look, no redesign)

- Light theme as rendered (headless Chromium default). Dark mode exists via
  `prefers-color-scheme` in `globals.css` but was NOT re-verified in this pass —
  left for QC Round 3.
- No new colours: primary action stays blue `#1d4ed8`; secondary is the existing
  ghost button; signals reuse the existing green `#15803d` / red `#b91c1c` /
  amber `#a16207`. Token-security "active mint" is amber (signal, not verdict),
  never red; stablecoin mint authority is plain text, not flagged.
- New provenance lines (`.prov`, `globals.css`) reuse the existing muted grey
  `#666` at 0.78rem — quieter than the stat label, full endpoint + fetch time
  in the `title` attribute, not on the page.
- "Data as of" uses the existing `.muted` style. No new component style, no
  new colour system, no layout change.

## Flow (first-time user)

Find a pool (search or established table) → plan a position → run backtest →
risk panel first, then stats. No step added, nothing decorative added; the new
lines sit inside the existing risk panel and stat grid.

## Deliberately left alone

- N1 (breakeven ±5% floor), N2 (realised-vol zero/blank states), N3 (chart
  min/max label overlap) — Round 3 reviewer's job, per the build brief.
- The 1020px max-width column (wide desktop whitespace is the incumbent
  design, not a defect).
- Chart min/max labels: the "+4.58% max" label still sits tight to the top
  edge and the min label can touch the line on a flat series — pre-existing,
  N3.
- The search input placeholder truncates on 360px (normal placeholder
  behaviour; the input itself fits).
