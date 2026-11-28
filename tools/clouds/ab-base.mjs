// Clear means free (the orchestrator's decision C1): two builds of the app (a base and this branch, each served on its
// own address) on the ten clear reference scenes, interleaved in one browser, as perf.ab.spec.js does for two
// renderers. node tools/clouds/ab-base.mjs <baseUrl A> <baseUrl B> [rounds] [backend: webgl|webgpu] [--boot]
//   frame time  per scene the median of per-pair ratios B / A of perf.throughput (60 frames, 10 warm), and their
//               geometric mean
//   --boot      instead: the first frame (navigation start to the skyline-frame mark) of each build, alternating, Las
//               Vegas and Salt Lake City, `rounds` each
import { createRequire } from 'node:module';
import os from 'node:os';
const require = createRequire(process.cwd() + '/');
const { chromium } = require('@playwright/test');
const args = process.argv.slice(2);
const BOOT = args.includes('--boot');
const [A, B, roundsArg = '4', backend = 'webgl'] = args.filter((a) => !a.startsWith('--'));
// --queryB=k=v[&k=v]: extra query parameters for B only (a measurement override on one side, e.g. --queryB=wet=0)
const queryB = (args.find((a) => a.startsWith('--queryB=')) || '').slice('--queryB='.length);
const rounds = Number(roundsArg);
const NO_WEATHER = '--host-resolver-rules=MAP *.open-meteo.com ~NOTFOUND, MAP aviationweather.gov ~NOTFOUND, MAP api.weather.gov ~NOTFOUND, MAP mesonet.agron.iastate.edu ~NOTFOUND';
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const load = () => os.loadavg().map((x) => x.toFixed(1)).join(' ');
const CITIES = { lv: ['east', 'strat', 'aerial'], slc: ['ensign', 'aerial'] };
const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', '--enable-webgpu-developer-features', NO_WEATHER] });
console.log(`load ${load()} backend ${backend}`);
const query = `backend=${backend}&nobench=1&q=high`;
const queryFor = (base) => (base === B && queryB ? `${query}&${queryB}` : query);

async function open(base, city) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto(`${base}/?city=${city}&${queryFor(base)}`, { timeout: 180000 });
  await page.waitForFunction(() => window.__skyline && window.__skyline.attractions, null, { timeout: 180000 });
  await page.evaluate(() => window.__skyline.attractions.ready);
  return page;
}

if (BOOT) {
  for (const city of Object.keys(CITIES)) {
    const t = { A: [], B: [] };
    for (let r = 0; r < rounds; r++) {
      for (const [k, base] of r % 2 ? [['B', B], ['A', A]] : [['A', A], ['B', B]]) {
        const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
        await page.goto(`${base}/?city=${city}&${queryFor(base)}`, { timeout: 180000 });
        await page.waitForFunction(() => performance.getEntriesByName('skyline-frame').length > 0, null, { timeout: 180000 });
        t[k].push(await page.evaluate(() => performance.getEntriesByName('skyline-frame')[0].startTime));
        await page.close();
      }
    }
    console.log(`${city} first frame: A ${median(t.A).toFixed(0)} ms [${t.A.map((x) => x.toFixed(0)).join(' ')}], B ${median(t.B).toFixed(0)} ms [${t.B.map((x) => x.toFixed(0)).join(' ')}], B - A ${(median(t.B) - median(t.A)).toFixed(0)} ms`);
  }
} else {
  const ratios = [];
  for (const [city, views] of Object.entries(CITIES)) {
    const pa = await open(A, city), pb = await open(B, city);
    for (const view of views) for (const night of [false, true]) {
      const stage = async (page) => page.evaluate(async ({ view, night }) => {
        const s = window.__skyline;
        s.attractions.freeze(47); s.setSetting('night', night); s.setView(view);
        s.renderer.shadowMap.needsUpdate = true; s.invalidate();
        await new Promise((r) => setTimeout(r, 1500));
      }, { view, night });
      await stage(pa); await stage(pb);
      const rs = [];
      for (let r = 0; r < rounds; r++) {
        const order = r % 2 ? [pb, pa] : [pa, pb];
        const t = {};
        for (const p of order) t[p === pa ? 'A' : 'B'] = (await p.evaluate(() => window.__skyline.perf.throughput(60, 10))).msPerFrame;
        rs.push(t.B / t.A);
      }
      const m = median(rs);
      ratios.push(m);
      console.log(`${city}-${view}-${night ? 'night' : 'day'}: B/A ${m.toFixed(3)} [${rs.map((x) => x.toFixed(3)).join(' ')}]`);
    }
    await pa.close(); await pb.close();
  }
  console.log(`overall (geometric mean) B/A ${Math.exp(ratios.reduce((s, x) => s + Math.log(x), 0) / ratios.length).toFixed(3)}`);
}
console.log(`load ${load()}`);
await browser.close();
