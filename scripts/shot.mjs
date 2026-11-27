// Screenshot a page with the locally installed Chrome (playwright-core, no browser download).
// Usage: node scripts/shot.mjs <url> <out.png> [waitMs=1500] [width=1920] [height=1080]
//   Waits for window.__ready === true (max 60 s), then waitMs more, then captures.
//   Prints browser console errors/warnings to stdout.
//   Env SHOT_EVAL="js code" — evaluated in the page right before the capture.
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';

const [url, out, waitMs = '1500', width = '1920', height = '1080'] = process.argv.slice(2);
if (!url || !out) {
  console.error('usage: node scripts/shot.mjs <url> <out.png> [waitMs] [width] [height]');
  process.exit(2);
}
const candidates = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);
const executablePath = candidates.find((p) => existsSync(p));

const browser = await chromium.launch({
  executablePath,
  headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl', '--disable-gpu-sandbox'],
});
const page = await browser.newPage({ viewport: { width: +width, height: +height } });
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') console.log(`[console.${m.type()}] ${m.text()}`);
});
page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
await page.goto(url, { waitUntil: 'load', timeout: 60000 });
try {
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
} catch {
  console.log('[shot] window.__ready not set within 60 s, capturing anyway');
}
await page.waitForTimeout(+waitMs);
if (process.env.SHOT_EVAL) {
  const res = await page.evaluate(process.env.SHOT_EVAL);
  if (res !== undefined) console.log('[eval]', typeof res === 'string' ? res : JSON.stringify(res));
  await page.waitForTimeout(300);
}
await page.screenshot({ path: out });
console.log(`[shot] saved ${out}`);
await browser.close();
