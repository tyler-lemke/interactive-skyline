// One frame of the app on this machine's GPU, for looking at: node tools/atmosphere/shot.mjs <baseUrl> <out.png>
//   [query] [js to evaluate after boot, e.g. "s.setView('strat')"]. Prints console errors and a few numbers.
import { createRequire } from 'node:module';
const require = createRequire(process.cwd() + '/');
const { chromium } = require('@playwright/test');
const [base, out, query = 'city=lv', js = ''] = process.argv.slice(2);
// no weather service is reached (as playwright.config.js): the hosts do not resolve
const NO_WEATHER = '--host-resolver-rules=MAP *.open-meteo.com ~NOTFOUND, MAP aviationweather.gov ~NOTFOUND, MAP api.weather.gov ~NOTFOUND, MAP mesonet.agron.iastate.edu ~NOTFOUND';
const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', NO_WEATHER] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(m.type(), m.text().slice(0, 400)); });
page.on('pageerror', (e) => console.log('pageerror', String(e).slice(0, 600)));
await page.goto(`${base}/?${query}`, { timeout: 180000 });
await page.waitForFunction(() => window.__skyline && window.__skyline.attractions, null, { timeout: 180000 });
await page.evaluate(() => window.__skyline.attractions.ready);
await page.evaluate(() => window.__skyline.attractions.freeze(47));
if (js) await page.evaluate(`(async () => { const s = window.__skyline; ${js} })()`);
await page.waitForTimeout(1500);
await page.waitForFunction(() => { const s = window.__skyline; return s.loop.tier === 'idle' && getComputedStyle(document.getElementById('loading')).opacity === '0'; }, null, { timeout: 120000 });
await page.screenshot({ path: out });
const info = await page.evaluate(() => { const s = window.__skyline; return { exposure: s.uniforms.exposure.value, stats: s.atmosphere && s.atmosphere.stats, backend: s.backend }; });
console.log(JSON.stringify(info));
await browser.close();
