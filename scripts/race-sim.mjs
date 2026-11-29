// Race simulation: N full races in the real game (weapons, pickups, AI), player car driven by the autopilot.
// Usage: node scripts/race-sim.mjs [races=10] [timescale=4] [baseUrl=http://127.0.0.1:5173/] [query, e.g. "track=neon"]   (dev server must run)
import { chromium } from 'playwright-core';

const N = +(process.argv[2] || 10), TS = +(process.argv[3] || 4), BASE = process.argv[4] || 'http://127.0.0.1:5173/', QUERY = process.argv[5] ? '&' + process.argv[5] : '';
const browser = await chromium.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const stats = {};
const results = [];

for (let i = 1; i <= N; i++) {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${BASE}?autostart&autopilot&timescale=${TS}&seed=sim${i}${QUERY}`);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 60000 });
  await page.evaluate(() => {
    const game = window.__game.game;
    window.__deaths = {};
    const orig = game.destroyCar.bind(game);
    game.destroyCar = (car, att, cause) => { window.__deaths[car.id] = (window.__deaths[car.id] || 0) + 1; return orig(car, att, cause); };
  });
  const t0 = Date.now();
  let done = false;
  while (!done && Date.now() - t0 < 600000 / TS) {
    await page.waitForTimeout(2000);
    done = await page.evaluate(() => window.__game.game.cars.every((c) => c.finished));
  }
  const cars = await page.evaluate(() => window.__game.game.cars.map((c) => ({
    id: c.id, place: c.place, finished: c.finished, time: c.finishTime, kills: c.kills, deaths: window.__deaths[c.id] || 0,
    laps: c.lapsDone, u: +c.u.toFixed(3), off: +c.offset.toFixed(1), alive: c.alive, speed: +c.speed.toFixed(1),
  })));
  await page.close();
  cars.sort((a, b) => a.place - b.place);
  results.push({ race: i, cars, errors: errors.length });
  for (const c of cars) {
    const s = (stats[c.id] ||= { wins: 0, places: [], kills: 0, deaths: 0, dnf: 0 });
    if (c.place === 1 && c.finished) s.wins++;
    if (!c.finished) s.dnf++;
    s.places.push(c.place); s.kills += c.kills; s.deaths += c.deaths;
  }
  const line = cars.map((c) => `${c.place}. ${c.id}${c.finished ? ' ' + c.time?.toFixed(1) + 's' : ` DNF(lap ${c.laps} u${c.u} off${c.off} v${c.speed}${c.alive ? '' : ' dead'})`} k${c.kills}/d${c.deaths}`).join('  ');
  console.log(`race ${String(i).padStart(2)}: ${line}${errors.length ? `  [${errors.length} page errors]` : ''}`);
}
await browser.close();

console.log(`\n${N} races, timescale ${TS}`);
console.table(Object.fromEntries(Object.entries(stats).map(([id, s]) => [id, {
  wins: s.wins, 'win %': Math.round((100 * s.wins) / N), 'avg place': +(s.places.reduce((a, b) => a + b, 0) / N).toFixed(2),
  kills: s.kills, deaths: s.deaths, dnf: s.dnf,
}])));
const pageErrors = results.reduce((a, r) => a + r.errors, 0);
if (pageErrors) console.log(`page errors: ${pageErrors}`);
