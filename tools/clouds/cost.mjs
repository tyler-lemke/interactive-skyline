// The clouds' cost per frame (plan 01, section 9.1's weather row; T6.2, T6.3, T6.4): for each scene, the frame time
// clear and cloudy, interleaved (clear, cloudy, clear, ...) so the machine's load falls on both alike. One browser
// per backend and level. node tools/clouds/cost.mjs <baseUrl> [rounds] [levels: webgpu-high,webgl2-high,webgl2-low]
//   prints, per scene and weather, the median ms per frame (perf.throughput: frames drawn back to back) and the
//   median of the cloudy-minus-clear differences.
import { createRequire } from 'node:module';
import os from 'node:os';
const require = createRequire(process.cwd() + '/');
const { chromium } = require('@playwright/test');
const [base, roundsArg = '5', levelsArg = 'webgpu-high,webgl2-high,webgl2-low'] = process.argv.slice(2);
const rounds = Number(roundsArg);
const NO_WEATHER = '--host-resolver-rules=MAP *.open-meteo.com ~NOTFOUND, MAP aviationweather.gov ~NOTFOUND, MAP api.weather.gov ~NOTFOUND, MAP mesonet.agron.iastate.edu ~NOTFOUND';
const SCENES = [
  { city: 'lv', view: 'east', time: '2026-07-14T13:30:00-07:00' },
  { city: 'lv', view: 'strat', time: '2026-07-14T13:30:00-07:00' },
  { city: 'slc', view: 'ensign', time: '2026-07-14T13:30:00-06:00' },
];
const WEATHERS = ['cumulus', 'overcast', 'cirrus', 'monsoon'];
const median = (a) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : NaN; };
console.log(`load ${os.loadavg().map((x) => x.toFixed(1)).join(' ')}`);
for (const lv of levelsArg.split(',')) {
  const [backend, level] = lv.split('-');
  const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', NO_WEATHER] });
  for (const sc of SCENES) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(`${base}/?city=${sc.city}&q=${level}&backend=${backend === 'webgl2' ? 'webgl' : 'webgpu'}`, { timeout: 180000 });
    await page.waitForFunction(() => window.__skyline && window.__skyline.attractions, null, { timeout: 180000 });
    await page.evaluate(() => window.__skyline.attractions.ready);
    const out = await page.evaluate(async ({ sc, weathers, rounds }) => {
      const s = window.__skyline;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const settle = async () => { s.invalidate(); for (let i = 0; i < 600; i++) { const c = s.clouds; const cloudy = s.env.state.weather.clouds.length > 0; if (s.weather && (!cloudy || (c && c.stats.compiled && c.fade >= 1)) && s.loop.tier === 'idle') return; await sleep(100); } };
      s.attractions.freeze(47);
      s.setView(sc.view);
      s.env.freeze({ time: sc.time, weather: 'clear', seed: 1 });
      await settle(); await sleep(1500); await settle();
      const res = {};
      for (const w of weathers) {
        const clear = [], cloudy = [];
        for (let r = 0; r < rounds; r++) {
          s.env.freeze({ weather: 'clear' }); await settle();
          clear.push((await s.perf.throughput(40, 8)).msPerFrame);
          s.env.freeze({ weather: w }); await settle();
          cloudy.push((await s.perf.throughput(40, 8)).msPerFrame);
        }
        res[w] = { clear, cloudy, level: s.quality.level, backend: s.backend, renderer: s.clouds && s.clouds.stats.renderer };
      }
      return res;
    }, { sc, weathers: WEATHERS, rounds });
    for (const [w, r] of Object.entries(out)) {
      const diffs = r.clear.map((c, i) => r.cloudy[i] - c);
      console.log(`${lv} ${sc.city}-${sc.view} ${w} (${r.renderer}): clear ${median(r.clear).toFixed(2)} ms, cloudy ${median(r.cloudy).toFixed(2)} ms, difference ${median(diffs).toFixed(2)} ms [${diffs.map((d) => d.toFixed(2)).join(' ')}]`);
    }
    await page.close();
  }
  await browser.close();
}
console.log(`load ${os.loadavg().map((x) => x.toFixed(1)).join(' ')}`);
