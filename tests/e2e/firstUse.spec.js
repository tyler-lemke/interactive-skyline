// Programs built ahead of their first use, so the frame that first shows something does not build it.
// - The bloom (src/render/bloom.js compile, main.js; decision 71): by day it does not run (decision 33), and its passes'
//   pipelines were created in the frame that first wanted it (the first dusk frame, the camera turned to the Sun): one
//   frame of 24 to 38 ms on WebGPU. After the boot's first frame, in idle time, they are built without drawing; the frames
//   that then turn the bloom on create no pipeline.
// - The stars (src/sky/nightSky.js, src/sky/stars.js): fetched with the night's preparation, their pipeline is created
//   asynchronously in a frame of its own (the renderer handed a list for the promises) and the stars are drawn from the
//   frame after; built in the frame that first drew them it took that frame to 24 to 52 ms on the WebGL2 backend.
// Counted, not timed: the pipelines the renderer creates, and whether each was created with a promise list.
import { test, expect } from '@playwright/test';
import { boot } from '../helpers/app.js';

test.describe.configure({ timeout: 300_000 });
test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });

for (const backend of ['webgpu', 'webgl2']) {
  const query = `backend=${backend === 'webgl2' ? 'webgl' : 'webgpu'}&nobench=1&q=high`;

  test(`${backend}: by day, turning to the Sun turns the bloom on without building a pipeline`, async ({ page }) => {
    await boot(page, 'lv', query);
    test.skip((await page.evaluate(() => window.__skyline.perf.gpu().backend)) !== backend, `the browser draws with another backend than ${backend}`);
    const r = await page.evaluate(async () => {
      const s = window.__skyline, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
      const frames = async (n) => { for (let i = 0; i < n; i++) { s.invalidate(); await new Promise((res) => requestAnimationFrame(res)); } };
      s.attractions.freeze(47);
      s.env.freeze({ time: '2026-07-14T13:00:00-07:00', weather: 'clear', seed: 1 });
      await frames(5); await s.loop.settle();
      // the precompile runs in idle time after the first frame (requestIdleCallback, at most 2 s)
      await sleep(3000); await frames(3); await s.loop.settle();
      const day = s.pipeline.bloomActive;
      const made = [];
      const P = s.renderer._pipelines, original = P._getRenderPipeline;
      P._getRenderPipeline = function (ro, ...rest) { made.push(`${ro.material.type}/${ro.object.name || ro.object.type}`); return original.call(this, ro, ...rest); };
      const sun = s.env.state.sun.dir, c = s.camera;
      s.cameraLimits.enabled = false; s.controls.enabled = false; s.controls.update = () => false;
      c.lookAt(c.position.x + sun.x * 1000, c.position.y + sun.y * 1000, c.position.z + sun.z * 1000); c.updateMatrixWorld(true);
      await frames(4);
      P._getRenderPipeline = original;
      return { day, on: s.pipeline.bloomActive, made };
    });
    test.info().annotations.push({ type: 'pipelines made when the bloom came on', description: JSON.stringify(r) });
    expect(r.day, 'the bloom is off by day, the Sun out of view').toBe(false);
    expect(r.on, 'the Sun in view turns it on').toBe(true);
    expect(r.made, 'render pipelines created in the frames that turned the bloom on').toEqual([]);
  });

  test(`${backend}: from noon to dusk, the stars' pipeline is built without blocking, and the stars are drawn`, async ({ page }) => {
    await boot(page, 'lv', query);
    test.skip((await page.evaluate(() => window.__skyline.perf.gpu().backend)) !== backend, `the browser draws with another backend than ${backend}`);
    const r = await page.evaluate(async () => {
      const s = window.__skyline, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
      const frames = async (n) => { for (let i = 0; i < n; i++) { s.invalidate(); await new Promise((res) => requestAnimationFrame(res)); } };
      s.attractions.freeze(47);
      s.env.freeze({ time: '2026-07-14T13:00:00-07:00', weather: 'clear', seed: 1 });
      await frames(5); await s.loop.settle(); await sleep(3000); await s.loop.settle();
      const stars = s.night.stars;
      const atNoon = { loaded: stars.loaded };
      const created = [];
      const P = s.renderer._pipelines, original = P._getRenderPipeline;
      P._getRenderPipeline = function (ro, sv, sf, key, promises) {
        const k = key || this._getRenderCacheKey(ro, sv, sf);
        if (!this.caches.has(k)) created.push({ what: ro.object.name || ro.material.type, async: Array.isArray(promises) });
        return original.call(this, ro, sv, sf, key, promises);
      };
      // the Sun 4 degrees under the horizon (the stars come in under -1)
      s.env.freeze({ time: '2026-07-14T20:20:00-07:00' });
      await frames(4); await s.loop.settle(); await s.night.ready(); await s.loop.settle();
      P._getRenderPipeline = original;
      return { atNoon, created, alt: s.env.state.sun.trueAltDeg, compiled: stars.compiled, visible: !!stars.mesh && stars.mesh.visible, drawn: stars.drawn };
    });
    test.info().annotations.push({ type: 'stars', description: JSON.stringify(r) });
    expect(r.atNoon.loaded, 'nothing of the stars by day').toBe(false);
    const starsMade = r.created.filter((c) => c.what === 'stars');
    expect(starsMade.length, 'the stars\' pipeline created once').toBe(1);
    expect(starsMade[0].async, 'and asynchronously (with a promise list): not in a frame that waits for it').toBe(true);
    expect(r.compiled).toBe(true);
    expect(r.visible, 'the stars are drawn at -4 degrees').toBe(true);
    expect(r.drawn).toBeGreaterThan(0);
  });
}
