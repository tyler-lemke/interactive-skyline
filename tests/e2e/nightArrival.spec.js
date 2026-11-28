// The frames where the night's systems start (the night's eighth pass, decision 76; beside firstUse.spec.js, decision
// 71). Counted, not timed: what is built and uploaded in the frames across sunset, playing at 60 times from the Sun 10
// degrees up to 20 under (the night's preparation at +8 degrees: the city's lights, the ground's map, the stars, the sky
// glow and its first tables, the beam), and when the pinned night is switched on from a pinned day (everything at once).
// - every render or compute pipeline created is created with a promise list (asynchronously), none in the frame that
//   first draws it (before the pass: the sky glow's two table passes and the Luxor beam's mesh, 15 to 75 ms each on the
//   WebGL2 backend);
// - no texture over a million texels is uploaded from an <img> (decoded in the upload, inside a frame: the Milky Way's
//   4096 x 2048 map, 170 to 220 ms).
// The frame times are annotated, not gated: they move with the machine's load. The limit in milliseconds is in the
// timing project (perf.timing.spec.js, "the night's arrival").
import { test, expect } from '@playwright/test';
import { boot } from '../helpers/app.js';

test.describe.configure({ timeout: 420_000 });
test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });

/** Count what is built and uploaded from now on: window.__arrival.{ pipelines, images, tasks, gaps } (and stop()). */
async function watch(page) {
  await page.evaluate(() => {
    const s = window.__skyline, P = s.renderer._pipelines, T = s.renderer._textures;
    const out = { pipelines: [], images: [], tasks: [], gaps: [] };
    const oR = P._getRenderPipeline, oC = P._getComputePipeline, oT = T.updateTexture;
    P._getRenderPipeline = function (ro, sv, sf, key, promises) {
      const k = key || this._getRenderCacheKey(ro, sv, sf);
      if (!this.caches.has(k)) out.pipelines.push({ what: `${ro.object.name || ro.object.type}/${ro.material.type}`, async: Array.isArray(promises) });
      return oR.call(this, ro, sv, sf, key, promises);
    };
    P._getComputePipeline = function (cn, sc, key, b, promises) {
      const k = key || this._getComputeCacheKey(cn, sc);
      if (!this.caches.has(k)) out.pipelines.push({ what: cn.name || 'compute', async: Array.isArray(promises) });
      return oC.call(this, cn, sc, key, b, promises);
    };
    T.updateTexture = function (tex, opt) {
      const img = tex.image;
      if (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement && img.width * img.height > 1e6) out.images.push(`${tex.name || 'texture'} ${img.width}x${img.height}`);
      return oT.call(this, tex, opt);
    };
    const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) out.tasks.push(Math.round(e.duration)); });
    po.observe({ type: 'longtask', buffered: false });
    let last = null, going = true;
    const tick = () => { const now = performance.now(); if (last !== null) out.gaps.push(now - last); last = now; if (going) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    out.stop = () => { going = false; po.disconnect(); P._getRenderPipeline = oR; P._getComputePipeline = oC; T.updateTexture = oT; };
    window.__arrival = out;
  });
}
async function collect(page) {
  return page.evaluate(() => {
    const a = window.__arrival; a.stop();
    const top = (x) => x.slice().sort((p, q) => q - p).slice(0, 5).map((v) => Math.round(v));
    return { pipelines: a.pipelines, images: a.images, frames: a.gaps.length, worstGapsMs: top(a.gaps), worstTasksMs: top(a.tasks) };
  });
}

for (const backend of ['webgpu', 'webgl2']) {
  const query = `backend=${backend === 'webgl2' ? 'webgl' : 'webgpu'}&nobench=1&q=high`;

  test(`${backend}: playing at 60 times across sunset, the night's arrival builds nothing in a frame and decodes no image in an upload`, async ({ page }) => {
    await boot(page, 'lv', query);
    test.skip((await page.evaluate(() => window.__skyline.perf.gpu().backend)) !== backend, `the browser draws with another backend than ${backend}`);
    const alt0 = await page.evaluate(async () => {
      const s = window.__skyline, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
      const frames = async (n) => { for (let i = 0; i < n; i++) { s.invalidate(); await new Promise((res) => requestAnimationFrame(res)); } };
      s.attractions.freeze(47);
      s.env.freeze({ time: '2026-07-14T19:00:00-07:00', weather: 'clear', seed: 1 });
      await frames(5); await s.loop.settle(); await sleep(3000); await s.loop.settle();
      s.env.unfreeze(); s.clock.pause(); s.clock.set(Date.parse('2026-07-14T19:00:00-07:00'));
      await frames(5); await s.loop.settle(); await sleep(3000); await s.loop.settle();
      return s.env.state.sun.trueAltDeg;
    });
    await watch(page);
    const r = { alt0, ...(await page.evaluate(async () => {
      const s = window.__skyline;
      s.clock.setRate(60); s.clock.play();
      while (s.env.state.sun.trueAltDeg > -20) await new Promise((res) => requestAnimationFrame(res));
      s.clock.pause();
      await s.loop.settle();
      return { stars: !!s.night.stars.drawn, glow: s.night.skyglow.landed, beam: !!(s.night.beam && s.night.beam.mesh.visible) };
    })), ...(await collect(page)) };
    test.info().annotations.push({ type: 'night arrival at 60x (frame times ungated)', description: JSON.stringify(r) });
    expect(r.alt0, 'the run starts by day, above the night\'s preparation').toBeGreaterThan(9);
    expect(r.stars && r.glow, 'the night arrived: the stars drawn, the sky glow landed').toBe(true);
    expect(r.pipelines.filter((p) => !p.async), 'pipelines created in the frame that first drew them').toEqual([]);
    expect(r.images, 'textures over a million texels uploaded from an <img>').toEqual([]);
  });

  test(`${backend}: the pinned night switched on from a pinned day builds nothing in a frame and decodes no image in an upload`, async ({ page }) => {
    await boot(page, 'lv', query);
    test.skip((await page.evaluate(() => window.__skyline.perf.gpu().backend)) !== backend, `the browser draws with another backend than ${backend}`);
    await page.evaluate(async () => {
      const s = window.__skyline, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
      const frames = async (n) => { for (let i = 0; i < n; i++) { s.invalidate(); await new Promise((res) => requestAnimationFrame(res)); } };
      s.attractions.freeze(47);
      s.setSetting('night', false);
      s.env.freeze({ time: '2026-07-14T12:00:00-07:00', weather: 'clear', seed: 1 });
      await frames(5); await s.loop.settle(); await sleep(3000); await s.loop.settle();
    });
    await watch(page);
    const r = { ...(await page.evaluate(async () => {
      const s = window.__skyline, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
      s.setSetting('night', true);
      await s.night.ready(); await sleep(1500); await s.loop.settle();
      return { stars: !!s.night.stars.drawn, glow: s.night.skyglow.landed, milkyWay: !!s.night.milky.loaded };
    })), ...(await collect(page)) };
    test.info().annotations.push({ type: 'pinned night from a pinned day (frame times ungated)', description: JSON.stringify(r) });
    expect(r.stars && r.glow, 'the night arrived: the stars drawn, the sky glow landed').toBe(true);
    expect(r.pipelines.filter((p) => !p.async), 'pipelines created in the frame that first drew them').toEqual([]);
    expect(r.images, 'textures over a million texels uploaded from an <img>').toEqual([]);
  });
}
