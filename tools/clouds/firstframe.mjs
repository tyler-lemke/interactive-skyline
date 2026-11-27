// When cloud first arrives (the orchestrator's decision C1): from a clear clock state, the weather turns cloudy and
// the cloud system loads, makes its maps, compiles and fades in. Records every animation frame's interval from the
// change until the clouds are fully in, with the camera turning slowly so the app draws every frame, and reports the
// longest. node tools/clouds/firstframe.mjs <baseUrl> [rounds] [backends: webgpu,webgl] [weather]
import { createRequire } from 'node:module';
import os from 'node:os';
const require = createRequire(process.cwd() + '/');
const { chromium } = require('@playwright/test');
const [base, roundsArg = '4', backendsArg = 'webgpu,webgl', weather = 'overcast'] = process.argv.slice(2);
const NO_WEATHER = '--host-resolver-rules=MAP *.open-meteo.com ~NOTFOUND, MAP aviationweather.gov ~NOTFOUND, MAP api.weather.gov ~NOTFOUND, MAP mesonet.agron.iastate.edu ~NOTFOUND';
console.log(`load ${os.loadavg().map((x) => x.toFixed(1)).join(' ')}`);
for (const backend of backendsArg.split(',')) {
  for (let r = 0; r < Number(roundsArg); r++) {
    const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', NO_WEATHER] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`${base}/?city=lv&backend=${backend}`, { timeout: 180000 });
    await page.waitForFunction(() => window.__skyline && window.__skyline.attractions, null, { timeout: 180000 });
    await page.evaluate(() => window.__skyline.attractions.ready);
    const res = await page.evaluate(async (w) => {
      const s = window.__skyline;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      s.env.freeze({ time: '2026-07-14T13:30:00-07:00', weather: 'clear' });
      for (let i = 0; i < 100 && !s.weather; i++) await sleep(100);
      await sleep(1500);
      // turn the camera a little every animation frame, so every frame is drawn
      const gaps = [];
      let last = performance.now(), running = true;
      const az = s.controls.getAzimuthalAngle();
      let k = 0;
      const tick = (now) => {
        gaps.push(now - last); last = now;
        s.controls.minAzimuthAngle = s.controls.maxAzimuthAngle = az + Math.sin(k++ / 60) * 0.01;
        s.controls.update(); s.invalidate();
        s.controls.minAzimuthAngle = -Infinity; s.controls.maxAzimuthAngle = Infinity;
        if (running) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      await sleep(1000);
      const before = gaps.length;
      const t0 = performance.now();
      s.env.freeze({ weather: w });
      for (let i = 0; i < 300; i++) { const c = s.clouds; if (c && c.stats.compiled && c.fade >= 1) break; await sleep(50); }
      const inMs = performance.now() - t0;
      await sleep(500);
      running = false;
      const after = gaps.slice(before);
      const c = s.clouds.stats;
      return { worstBefore: Math.max(...gaps.slice(5, before)), worstAfter: Math.max(...after), framesAfter: after.length, over100: after.filter((g) => g > 100).length,
        inMs, mapsMs: c.mapsMs, compileMs: c.compileMs, backend: s.backend, level: s.quality.level };
    }, weather);
    console.log(`${backend} round ${r + 1}: ${JSON.stringify(res, (k, v) => (typeof v === 'number' ? +v.toFixed(1) : v))}`);
    await browser.close();
  }
}
console.log(`load ${os.loadavg().map((x) => x.toFixed(1)).join(' ')}`);
