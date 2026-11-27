// The bloom's programs are built ahead of its first use (src/render/bloom.js compile, main.js): by day the bloom does
// not run (decision 33), and its nine passes' programs were built in the frame that first wanted it (the first dusk
// frame, the camera turned to the Sun): one frame of 25 to 38 ms on WebGPU. After the boot's first frame, in idle time,
// they are built without drawing; the frames that then turn the bloom on create no render pipeline of the bloom's.
// Counted, not timed: every render pipeline the renderer creates in those frames is listed.
import { test, expect } from '@playwright/test';
import { boot } from '../helpers/app.js';

test.describe.configure({ timeout: 300_000 });
test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });

for (const backend of ['webgpu', 'webgl2']) {
  test(`${backend}: by day, turning to the Sun turns the bloom on without building a pipeline`, async ({ page }) => {
    await boot(page, 'lv', `backend=${backend === 'webgl2' ? 'webgl' : 'webgpu'}&nobench=1&q=high`);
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
}
