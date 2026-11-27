// A quality level changed while the map runs with the atmosphere (part 2 of the Fly merge, item 8): no console error,
// and the picture is the one a fresh load at that level draws. The haze volume's atlas was made again for the new
// resolution and put in its texture node; on WebGPU the materials built before kept the destroyed one ("Destroyed
// texture used in a submit" on every later frame; src/sky/atmosphere/froxels.js N_MAX). Fly's own case of a level
// change is tests/e2e/flight/blank.gpu.spec.js. Both directions, both backends.
import { test, expect } from '@playwright/test';
import { boot, stage } from '../helpers/app.js';

test.describe.configure({ timeout: 600_000 });
test.use({ viewport: { width: 640, height: 400 }, deviceScaleFactor: 1 });

/** Errors and warnings the page prints (not the network's: a test machine has no weather service). */
function watch(page) {
  const problems = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !/GL Driver Message|powerPreference|Failed to load resource|ERR_NAME_NOT_RESOLVED/.test(m.text())) problems.push(`[${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`[pageerror] ${e.message}`));
  return problems;
}

/** The canvas as drawn (the app's capture), after everything asked for has been drawn. */
async function picture(page) {
  await page.evaluate(async () => {
    const s = window.__skyline;
    s.invalidate();
    await s.loop.settle();
    await s.shadows.debug.terrainSettled?.();
    await s.loop.settle();
  });
  return page.evaluate(async () => {
    const blob = await window.__skyline.capture();
    const bmp = await createImageBitmap(blob), c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d');
    g.drawImage(bmp, 0, 0);
    return { w: bmp.width, h: bmp.height, px: Array.from(g.getImageData(0, 0, bmp.width, bmp.height).data) };
  });
}

function differ(a, b, tol = 8) {
  if (a.w !== b.w || a.h !== b.h) return 1;
  let off = 0;
  for (let i = 0; i < a.px.length; i += 4) {
    const d = Math.max(Math.abs(a.px[i] - b.px[i]), Math.abs(a.px[i + 1] - b.px[i + 1]), Math.abs(a.px[i + 2] - b.px[i + 2]));
    if (d > tol) off++;
  }
  return off / (a.px.length / 4);
}

for (const backend of ['webgpu', 'webgl2']) {
  const query = (q) => `backend=${backend === 'webgl2' ? 'webgl' : 'webgpu'}&nobench=1&q=${q}`;
  // High and Ultra differ in the haze's resolution (32 and 64) but not in the shadows' filter, whose change rebuilds
  // every material and so hid a texture left bound; Ultra is WebGPU's only
  const pairs = [['high', 'low'], ['low', 'high'], ...(backend === 'webgpu' ? [['high', 'ultra'], ['ultra', 'high']] : [])];
  for (const [from, to] of pairs) {
    test(`${backend}: ${from} to ${to} on the map with the atmosphere: no console error, the picture of a fresh load at ${to}`, async ({ browser }) => {
      const open = async (q) => {
        const page = await browser.newPage();
        const problems = watch(page);
        await boot(page, 'lv', query(q));
        // a WebGPU case where the browser has no WebGPU adapter (the software projects): the app falls back to WebGL2,
        // which refuses Ultra; there is nothing of WebGPU's to test
        const got = await page.evaluate(() => window.__skyline.perf.gpu().backend);
        test.skip(got !== backend, `the browser draws with ${got}, not ${backend}`);
        expect(await page.evaluate(() => !!window.__skyline.atmosphere)).toBe(true);
        await gpuErrors(page);
        await stage(page, { view: 'east', look: 'day' });
        return { page, problems };
      };
      const a = await open(from);
      await setLevel(a.page, to);
      const changed = await picture(a.page);
      const levels = await a.page.evaluate(() => ({ level: window.__skyline.quality.level, froxels: window.__skyline.atmosphere.froxels.n }));
      const b = await open(to);
      const fresh = await picture(b.page);
      const share = differ(changed, fresh);
      test.info().annotations.push({ type: 'changed against fresh', description: JSON.stringify({ share, levels }) });
      expect(levels.level).toBe(to);
      expect(a.problems, 'console after the change').toEqual([]);
      expect(await gpuErrors(a.page), 'WebGPU validation errors after the change').toEqual([]);
      expect(b.problems, 'console of the fresh load').toEqual([]);
      expect(share, 'share of pixels that differ from a fresh load at that level').toBeLessThan(0.005);
      await a.page.close(); await b.page.close();
    });
  }
}

// The fourth pass: the clouds pass found "froxels.setResolution() at runtime on the WebGPU backend leaves the old
// volume bound" ("Destroyed texture ... used in a submit" on every later frame). WebGPU's validation errors go to the
// device, not always to the console: listen there too, across High to Low to High, with the clouds loaded (their pass is
// rebuilt with the haze's). At 8ba7ba6 none (the haze atlas is made once at its largest size, decision 32).
test('webgpu: High to Low to High with cumulus loaded: no WebGPU validation error, no console error', async ({ browser }) => {
  const page = await browser.newPage();
  const problems = watch(page);
  await boot(page, 'lv', 'backend=webgpu&nobench=1&q=high');
  test.skip((await page.evaluate(() => window.__skyline.perf.gpu().backend)) !== 'webgpu', 'no WebGPU adapter');
  await gpuErrors(page);
  const log = await page.evaluate(async () => {
    const s = window.__skyline, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const frames = async (n) => { for (let i = 0; i < n; i++) { s.invalidate(); await new Promise((r) => requestAnimationFrame(r)); } };
    const cloudsIn = async () => { for (let i = 0; i < 400; i++) { await frames(1); const c = s.clouds; if (s.weather && c && c.stats.compiled && c.fade >= 1) return true; await sleep(50); } return false; };
    s.attractions.freeze(47); s.setView('east');
    s.env.freeze({ time: '2026-07-14T13:30:00-07:00', weather: 'cumulus', seed: 1 });
    const out = [{ level: s.quality.level, clouds: await cloudsIn(), n: s.atmosphere.froxels.n }];
    for (const level of ['low', 'high']) { s.quality.set(level); await cloudsIn(); await frames(10); out.push({ level: s.quality.level, n: s.atmosphere.froxels.n }); }
    return out;
  });
  test.info().annotations.push({ type: 'levels', description: JSON.stringify(log) });
  expect(log.map((l) => l.n)).toEqual([32, 16, 32]);
  expect(log[0].clouds, 'the clouds loaded').toBe(true);
  expect(await gpuErrors(page), 'WebGPU validation errors').toEqual([]);
  expect(problems, 'console').toEqual([]);
  await page.close();
});

/** The device's uncaptured (validation) errors since the first call, on WebGPU; [] on WebGL2. */
async function gpuErrors(page) {
  return page.evaluate(() => {
    const dev = window.__skyline.renderer.backend.device;
    if (!dev) return [];
    if (!window.__gpuErrors) {
      window.__gpuErrors = [];
      dev.addEventListener('uncapturederror', (e) => window.__gpuErrors.push(String((e.error && e.error.message) || e).slice(0, 300)));
    }
    return window.__gpuErrors.slice();
  });
}

async function setLevel(page, level) {
  await page.evaluate((level) => window.__skyline.quality.set(level), level);
}
