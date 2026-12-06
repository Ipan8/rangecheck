#!/usr/bin/env node
/**
 * UI/UX verification screenshots for the F7/F8/F9 build (Ivan palette pass,
 * all widths: 360 phone / 768 tablet / 1280 laptop / 1920 wide desktop).
 * Home + backtest states per width. Local prod server.
 * Usage: node verify-2026-12-06-gapbuild/shoot.mjs [baseUrl]
 * Writes PNGs + result JSON into verify-2026-12-06-gapbuild/.
 */
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire('/home/hatch/workspace/invertia/node_modules/playwright-core/package.json');
const { chromium } = require('playwright-core');

const BASE = process.argv[2] || 'http://localhost:3000';
const OUT = '/home/hatch/workspace/long-tail-coingecko/verify-2026-12-06-gapbuild';
fs.mkdirSync(OUT, { recursive: true });

const WIDTHS = [
  { name: '360-phone', width: 360, height: 800 },
  { name: '768-tablet', width: 768, height: 1024 },
  { name: '1280-laptop', width: 1280, height: 900 },
  { name: '1920-desktop', width: 1920, height: 1080 },
];

const errors = [];
const notes = [];

async function main() {
  const browser = await chromium.launch({
    executablePath: '/home/hatch/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome',
    args: ['--no-sandbox'],
  });
  for (const w of WIDTHS) {
    const page = await browser.newPage({ viewport: { width: w.width, height: w.height } });
    page.on('console', (m) => { if (m.type() === 'error') errors.push(`${w.name} console: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`${w.name} pageerror: ${e.message}`));
    await page.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 });
    await page.waitForTimeout(3000);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    notes.push(`${w.name} home horizontal overflow: ${overflow}px`);
    await page.screenshot({ path: `${OUT}/${w.name}-home.png`, fullPage: true });
    const rows = page.locator('section.card >> table tbody tr.clickable');
    const n = await rows.count();
    notes.push(`${w.name} pool rows visible: ${n}`);
    if (n > 0) {
      await rows.first().click();
      await page.waitForTimeout(800);
      await page.getByRole('button', { name: /Run backtest on real history/ }).click();
      try {
        await page.waitForSelector('text=Risk panel', { timeout: 120000 });
        await page.waitForTimeout(1500);
        const overflow2 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        notes.push(`${w.name} backtest horizontal overflow: ${overflow2}px`);
        await page.screenshot({ path: `${OUT}/${w.name}-backtest.png`, fullPage: true });
        const bodyText = await page.evaluate(() => document.body.innerText);
        for (const needle of ['Token security', 'Data as of', 'Top-10 holders', 'ohlcv ·']) {
          if (!bodyText.includes(needle)) notes.push(`${w.name} MISSING "${needle}"`);
        }
        // Chart + table readability: chart svg present and inside viewport width.
        const chart = await page.evaluate(() => {
          const svg = document.querySelector('svg[aria-label*="Net PnL"]');
          if (!svg) return 'no chart svg';
          const r = svg.getBoundingClientRect();
          return `chart w=${Math.round(r.width)} viewport=${window.innerWidth}`;
        });
        notes.push(`${w.name} ${chart}`);
      } catch (e) {
        errors.push(`${w.name} backtest did not render: ${e.message}`);
        await page.screenshot({ path: `${OUT}/${w.name}-backtest-FAILED.png`, fullPage: true });
      }
    }
    await page.close();
  }
  await browser.close();
  fs.writeFileSync(`${OUT}/shoot-result.json`, JSON.stringify({ at: new Date().toISOString(), base: BASE, notes, errors }, null, 2));
  console.log(notes.join('\n'));
  console.log(errors.length ? `ERRORS:\n${errors.join('\n')}` : '0 errors');
  process.exit(errors.length ? 1 : 0);
}
main().catch((e) => { console.error('SHOOT FATAL', e); process.exit(2); });
