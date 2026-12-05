#!/usr/bin/env node
/**
 * Browser verification for RangeCheck (Playwright, local server).
 * Usage: node scripts/verify-browser.mjs [baseUrl] [outDir]
 * - loads the home page, captures console errors / failed requests
 * - waits for the trending table, screenshots 01-loaded
 * - clicks the first trending pool, runs the backtest, screenshots 02-result
 * - writes browser-result.json into outDir. Exit 0 = 0 console errors,
 *   0 failed requests, backtest result rendered.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
// Reuse the installed playwright-core (see AGENTS.md — do not npm i again).
const pw = require('/home/hatch/workspace/qyro-dogfight-bot/node_modules/playwright-core');

const BASE = process.argv[2] || 'http://localhost:3002';
const OUTDIR = process.argv[3] || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'verify-2026-12-05');
fs.mkdirSync(OUTDIR, { recursive: true });

const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];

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

  const result = { base: BASE, at: new Date().toISOString(), checks: {}, consoleErrors, pageErrors, failedRequests };

  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  // Trending table loads from /api/trending (server fetch can take ~30s via egress).
  try {
    await page.waitForSelector('table tbody tr', { timeout: 120000 });
    result.checks.trendingTableRendered = true;
  } catch {
    result.checks.trendingTableRendered = false;
  }
  await page.screenshot({ path: path.join(OUTDIR, '01-loaded.png'), fullPage: true });

  // Click first trending pool row -> planner section appears.
  const row = page.locator('table tbody tr').first();
  await row.click();
  try {
    await page.waitForSelector('text=Plan a position', { timeout: 15000 });
    result.checks.plannerAppeared = true;
  } catch {
    result.checks.plannerAppeared = false;
  }

  // Run the backtest (may take ~60s: pool + daily + hourly OHLCV through egress).
  await page.getByRole('button', { name: /Run backtest/i }).click();
  try {
    await page.waitForSelector('text=Backtest result', { timeout: 180000 });
    result.checks.backtestRendered = true;
  } catch {
    result.checks.backtestRendered = false;
  }
  await page.screenshot({ path: path.join(OUTDIR, '02-backtest.png'), fullPage: true });
  const bodyText = await page.locator('main').innerText();
  result.checks.riskPanelRendered = bodyText.includes('Risk panel');
  result.checks.assumptionsRendered = bodyText.includes('Assumptions behind these numbers');
  result.checks.walletPanelRendered = bodyText.includes('Solana wallet');
  result.checks.attributionRendered = bodyText.includes('CoinGecko API');

  result.checks.zeroConsoleErrors = consoleErrors.length === 0;
  result.checks.zeroPageErrors = pageErrors.length === 0;
  result.checks.zeroFailedRequests = failedRequests.length === 0;

  fs.writeFileSync(path.join(OUTDIR, 'browser-result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  await browser.close();
  const ok = Object.values(result.checks).every(Boolean);
  process.exit(ok ? 0 : 1);
}

main().catch((e) => {
  console.error('BROWSER VERIFY FATAL', e);
  process.exit(2);
});
