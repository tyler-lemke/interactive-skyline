// Phase 4: boot one city on this machine's GPU, run some code, print what it returns as JSON.
// node tools/night-probe.mjs <baseUrl> <query> "<js returning a value; s = window.__skyline>"
import { createRequire } from 'node:module';
const require = createRequire(process.cwd() + '/');
const { chromium } = require('@playwright/test');
const [base, query = 'city=lv', js = 'return 1'] = process.argv.slice(2);
const NO_WEATHER = '--host-resolver-rules=MAP *.open-meteo.com ~NOTFOUND, MAP aviationweather.gov ~NOTFOUND, MAP api.weather.gov ~NOTFOUND, MAP mesonet.agron.iastate.edu ~NOTFOUND';
const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', NO_WEATHER] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
await page.addInitScript({ path: new URL('./night-mean.js', import.meta.url).pathname });
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(m.type(), m.text().slice(0, 400)); });
page.on('pageerror', (e) => console.log('pageerror', String(e).slice(0, 600)));
await page.goto(`${base}/?${query}`, { timeout: 180000 });
await page.waitForFunction(() => window.__skyline && window.__skyline.attractions, null, { timeout: 180000 });
await page.evaluate(() => window.__skyline.attractions.ready);
const out = await page.evaluate(`(async () => { const s = window.__skyline; ${js} })()`);
console.log(JSON.stringify(out, null, 1));
await browser.close();
