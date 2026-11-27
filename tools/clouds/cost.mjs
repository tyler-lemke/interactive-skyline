// The clouds' cost per frame (plan 01, section 9.1's weather row; T6.2, T6.3, T6.4): for each scene, GPU time per
// frame clear and under each cloud preset, alternating (clear, cumulus, overcast, cirrus, monsoon; five rounds), on
// one backend and level per browser. The machine is shared: medians swing by half again between batches, so the
// figure is the lower envelope, the 10th percentile of all frames of a weather (200 per weather), which contention
// raises least; the cost is that minus clear's.
//   node tools/clouds/cost.mjs <baseUrl> [configs, default 'webgpu:high,webgl:high,webgl:low'] [views 'lv:east,lv:strat,slc:ensign']
// A config may add a query: 'webgpu:ultra:clouds=volumetric'. GPU time: WebGPU timestamp queries, the WebGL2 timer
// query misreads this renderer (the phase 2 outcome), so on the WebGL2 backend eight short throughput batches per
// round, each a sample (src/render/perf.js).
import { createRequire } from 'node:module';
import os from 'node:os';
const require = createRequire(process.cwd() + '/');
const { chromium } = require('@playwright/test');
const [base, configsArg = 'webgpu:high,webgl:high,webgl:low', viewsArg = 'lv:east,lv:strat,slc:ensign'] = process.argv.slice(2);
const NO_WEATHER = '--host-resolver-rules=MAP *.open-meteo.com ~NOTFOUND, MAP aviationweather.gov ~NOTFOUND, MAP api.weather.gov ~NOTFOUND, MAP mesonet.agron.iastate.edu ~NOTFOUND';
const WEATHERS = ['clear', 'cumulus', 'overcast', 'cirrus', 'monsoon'];
const load = () => os.loadavg().map((x) => x.toFixed(1)).join(' ');
console.log(`load ${load()}`);
for (const cfg of configsArg.split(',')) {
  const [backend, level, extra = ''] = cfg.split(':');
  const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', '--enable-webgpu-developer-features', NO_WEATHER] });
  for (const v of viewsArg.split(',')) {
    const [city, view] = v.split(':');
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`${base}/?city=${city}&q=${level}&backend=${backend}&nobench=1${extra ? `&${extra}` : ''}`, { timeout: 180000 });
    await page.waitForFunction(() => window.__skyline && window.__skyline.attractions, null, { timeout: 180000 });
    await page.evaluate(() => window.__skyline.attractions.ready);
    const out = await page.evaluate(async ({ view, city, weathers }) => {
      const s = window.__skyline;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const settle = async (fade) => {
        for (let i = 0; i < 1200; i++) {
          s.invalidate(); await frame();
          const c = s.clouds, cloudy = s.env.state.weather.clouds.length > 0;
          if (s.weather && s.loop.tier === 'idle' && (cloudy ? c && c.stats.compiled && c.fade >= 1 : !c || c.fade === 0)) return;
          await sleep(50);
        }
      };
      s.attractions.freeze(47); s.setView(view);
      s.env.freeze({ time: city === 'slc' ? '2026-07-14T13:30:00-06:00' : '2026-07-14T13:30:00-07:00', weather: 'clear', seed: 1 });
      await settle(); await sleep(1500); await settle();
      const all = Object.fromEntries(weathers.map((w) => [w, []]));
      let method = '';
      for (let r = 0; r < 5; r++) for (const w of weathers) {
        s.env.freeze({ weather: w }); await settle();
        if (s.backend === 'webgpu') { const res = await s.perf.renderFrames(40, 8); all[w].push(...res.ms); method = res.method; }
        else {
          // the WebGL2 timer query misreads this renderer (phase 2): short throughput batches instead, each a sample
          for (let k = 0; k < 8; k++) all[w].push((await s.perf.throughput(12, 3)).msPerFrame);
          method = 'throughput x8';
        }
      }
      const p10 = (a) => { const m = [...a].sort((x, y) => x - y); return m[Math.floor(m.length * 0.1)]; };
      const o = { method, level: s.quality.level, backend: s.backend, renderer: s.clouds && s.clouds.stats.renderer };
      for (const w of weathers) o[w] = p10(all[w]);
      return o;
    }, { view, city, weathers: WEATHERS });
    const parts = WEATHERS.slice(1).map((w) => `${w} +${(out[w] - out.clear).toFixed(2)}`);
    console.log(`${backend} ${out.level}${extra ? ` ${extra}` : ''} ${city}-${view} (${out.renderer}, ${out.method}): clear ${out.clear.toFixed(2)} ms; ${parts.join(', ')} ms`);
    await page.close();
  }
  await browser.close();
}
console.log(`load ${load()}`);
