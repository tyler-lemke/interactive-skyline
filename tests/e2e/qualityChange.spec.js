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
      expect(b.problems, 'console of the fresh load').toEqual([]);
      expect(share, 'share of pixels that differ from a fresh load at that level').toBeLessThan(0.005);
      await a.page.close(); await b.page.close();
    });
  }
}

async function setLevel(page, level) {
  await page.evaluate((level) => window.__skyline.quality.set(level), level);
}
