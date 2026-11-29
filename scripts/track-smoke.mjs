// Smoke test one track in the real game: load ?track=<id>&autostart headless, fail on page/console errors,
// print fps, save a screenshot to .shots/<id>.png.
// Usage: node scripts/track-smoke.mjs <id> [seconds=8] [query]   (dev server must run; query e.g. "q=low")
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const [id, secs = '8', extra = ''] = process.argv.slice(2);
if (!id) { console.error('usage: node scripts/track-smoke.mjs <id> [seconds] [query]'); process.exit(2); }
const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`[console.error] ${m.text()}`); });
await page.goto(`http://127.0.0.1:5173/?track=${id}&autostart${extra ? '&' + extra : ''}`);
await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
await page.waitForTimeout(+secs * 1000);
const info = await page.evaluate(() => ({ track: window.__game.game.trackDef.id, state: window.__game.state, fps: window.__game.fps }));
mkdirSync('.shots', { recursive: true });
await page.screenshot({ path: `.shots/${id}.png` });
await browser.close();
console.log(JSON.stringify(info));
for (const e of errors) console.log(e);
if (errors.length || info.track !== id) process.exit(1);
console.log(`[smoke] ok, screenshot .shots/${id}.png`);
