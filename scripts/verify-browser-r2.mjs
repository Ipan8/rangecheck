#!/usr/bin/env node
/**
 * Browser verification ROUND 2 for RangeCheck (Playwright, local server).
 * Usage: node scripts/verify-browser-r2.mjs [baseUrl] [outDir]
 * Covers the QC Round 1 fixes: F1 name search, F2 reconciliation, F3 legend,
 * F5 caption, F6 cached trace, F8 both-sided breakeven, F10 compare click,
 * F11 drawdown sign, plus 0 console/page/failed-request errors and 360px.
 * Writes browser-result-r2.json into outDir. Exit 0 = all checks pass.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pw = require('/home/hatch/workspace/qyro-dogfight-bot/node_modules/playwright-core');

const BASE = process.argv[2] || 'http://localhost:3003';
const OUTDIR = process.argv[3] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'verify-2026-12-06-gap');
fs.mkdirSync(OUTDIR, { recursive: true });

const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];
const checks = {};
function check(name, ok, detail = '') {
  checks[name] = { ok: !!ok, detail: String(detail).slice(0, 200) };
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + String(detail).slice(0, 160) : ''}`);
}

async function main() {
  const browser = await pw.chromium.launch({
    headless: true,
    executablePath: '/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome',
    args: ['--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('requestfailed', (r) => failedRequests.push(`${r.url()} :: ${r.failure()?.errorText}`));
  page.on('response', (r) => { if (r.status() >= 400) failedRequests.push(`${r.url()} :: HTTP ${r.status()}`); });

  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  try {
    await page.waitForSelector('table tbody tr', { timeout: 120000 });
    check('established table rendered', true);
  } catch {
    check('established table rendered', false);
  }
  await page.screenshot({ path: path.join(OUTDIR, 'r2-01-home.png'), fullPage: true });

  // F1: search by name "SOL" (the placeholder's own example) returns pools.
  await page.fill('.search-input', 'SOL');
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  {
    // Wait for the search to settle: either results rows in section 1 or an error.
    let settled = false;
    for (let i = 0; i < 60 && !settled; i++) {
      await page.waitForTimeout(1000);
      const rows = await page.locator('section.card').first().locator('tbody tr').count();
      const errs = await page.locator('section.card').first().locator('.error').count();
      if (rows > 0 || errs > 0) settled = true;
    }
    const rows = await page.locator('section.card').first().locator('tbody tr').count();
    const errs = await page.locator('section.card').first().locator('.error').count();
    check('F1 name search returns pools', rows > 0 && errs === 0, `${rows} rows, ${errs} errors`);
  }

  // Click the first established pool row -> planner appears.
  // (The search results table is first in the DOM; use the established
  // section's table — second table on the page when search results exist.)
  const tables = page.locator('table');
  const estTable = tables.nth(1);
  await estTable.locator('tbody tr').first().click();
  try {
    await page.waitForSelector('text=Plan a position', { timeout: 15000 });
    check('planner appeared', true);
  } catch {
    check('planner appeared', false);
  }

  // Run the backtest.
  await page.getByRole('button', { name: /Run backtest/i }).click();
  try {
    await page.waitForSelector('text=Backtest result', { timeout: 180000 });
    check('backtest rendered', true);
  } catch {
    check('backtest rendered', false);
  }
  await page.screenshot({ path: path.join(OUTDIR, 'r2-02-backtest.png'), fullPage: true });
  let bodyText = await page.locator('main').innerText();

  // F2: Net = Fees + IL + HODL return, read off the stat grid.
  {
    const stats = await page.locator('.stat').allInnerTexts();
    const num = (label) => {
      const s = stats.find((t) => t.includes(label));
      if (!s) return null;
      const m = s.match(/([+-]?[\d.]+)%/);
      return m ? parseFloat(m[1]) : null;
    };
    const net = num('Net vs entry capital');
    const fees = num('Fees earned');
    const il = num('Impermanent loss vs HODL');
    const hodl = num('HODL return');
    check('F2 HODL return stat present', hodl !== null, `hodl=${hodl}`);
    const sum = [fees, il, hodl].every((v) => v !== null) ? fees + il + hodl : null;
    check('F2 net = fees + IL + HODL', net !== null && sum !== null && Math.abs(net - sum) < 0.05, `net ${net} vs sum ${sum}`);
    // F11: Max drawdown has no "+" sign.
    const dd = stats.find((t) => t.includes('Max drawdown'));
    check('F11 max drawdown has no + sign', dd != null && /^\d+\.\d+%/.test(dd.trim()), dd?.trim().slice(0, 40));
  }

  // F3 legend + F5 caption.
  check('F3 legend says fees minus IL', bodyText.includes('fees minus impermanent loss'));
  check('F5 caption distinguishes dotted/dashed', bodyText.includes('Dotted grey line = breakeven') && bodyText.includes('Dashed grey line = HODL'));
  // F8: risk sentence states both sides.
  {
    const risk = await page.locator('section.card', { has: page.locator('h2', { hasText: 'Risk panel' }) }).innerText().catch(() => '');
    check('F8 breakeven states up AND down', /up or/i.test(risk) && /down/i.test(risk), risk.slice(0, 200));
  }
  // F7: assumptions bullet is timeframe-aware (daily for this pool).
  check('F7 assumptions bullet per-candle wording', bodyText.includes('once per daily candle') || bodyText.includes('once per hourly candle'));
  // F6: trace panel present with the cached wording.
  check('F6 trace panel copy mentions cached', bodyText.includes('cached'));

  // F6 (live): run the SAME backtest again — the trace must now say cached.
  await page.getByRole('button', { name: /Run backtest/i }).click();
  try {
    await page.waitForSelector('text=Data behind this result', { timeout: 180000 });
    await page.waitForTimeout(2000);
    bodyText = await page.locator('main').innerText();
    const traceSection = bodyText.split('Data behind this result')[1] ?? '';
    const cachedCount = (traceSection.match(/cached/g) || []).length;
    check('F6 repeat backtest trace shows cached rows', cachedCount >= 2, `${cachedCount} "cached" mentions`);
  } catch {
    check('F6 repeat backtest trace shows cached rows', false, 'trace did not render on rerun');
  }

  // F10: compare, then click a row and confirm the planner loads that pool.
  await page.getByRole('button', { name: /Compare this plan/i }).click();
  let clickedName = null;
  try {
    await page.waitForSelector('text=Same plan, every top pool', { timeout: 180000 });
    check('compare rendered', true);
    await page.screenshot({ path: path.join(OUTDIR, 'r2-03-compare.png'), fullPage: true });
    const cmpRows = page.locator('section.card', { hasText: 'Same plan, every top pool' }).locator('table tbody tr');
    const third = cmpRows.nth(2);
    clickedName = ((await third.locator('td').nth(1).innerText()) || '').replace(' (this pool)', '').trim();
    await third.click();
    try {
      await page.waitForSelector('text=Plan a position', { timeout: 15000 });
      const heading = await page.locator('h2', { hasText: 'Plan a position' }).innerText();
      check('F10 compare click loads pool into planner', heading.includes(clickedName.trim()), `heading: ${heading}`);
    } catch {
      check('F10 compare click loads pool into planner', false, 'planner did not update');
    }
  } catch {
    check('compare rendered', false);
  }

  // Mobile 360px: no horizontal overflow.
  await page.setViewportSize({ width: 360, height: 800 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  try {
    await page.waitForSelector('table tbody tr', { timeout: 120000 });
  } catch { /* ignore */ }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('mobile 360px zero horizontal overflow', overflow === 0, `${overflow}px`);
  await page.screenshot({ path: path.join(OUTDIR, 'r2-04-mobile.png'), fullPage: true });

  check('zero console errors', consoleErrors.length === 0, consoleErrors.join(' | ').slice(0, 200));
  check('zero page errors', pageErrors.length === 0, pageErrors.join(' | ').slice(0, 200));
  check('zero failed requests', failedRequests.length === 0, failedRequests.join(' | ').slice(0, 200));

  const result = { base: BASE, at: new Date().toISOString(), checks, consoleErrors, pageErrors, failedRequests };
  fs.writeFileSync(path.join(OUTDIR, 'browser-result-r2.json'), JSON.stringify(result, null, 2));
  const failed = Object.values(checks).filter((c) => !c.ok);
  console.log(`\n${Object.keys(checks).length - failed.length}/${Object.keys(checks).length} browser checks passed`);
  await browser.close();
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('BROWSER VERIFY FATAL', e);
  process.exit(2);
});
