// The weather's limits in milliseconds (plan 01, phase 7), in the timing project (`pnpm test:perf`: the `gpu` project,
// one worker), under a timing hold: each test skips, saying why, when the machine's load is 8 or more. A limit in
// milliseconds on a shared machine measures the machine; the functional specs assert what does not depend on it (what was
// built in which frame, where the work went) and record their frame times ungated.
//   the first rain's arrival   from clear to the rain preset, no animation frame after the switch over 250 ms (S25;
//                              rain.spec.js counts the pipelines and the parts built per frame). The switch itself
//                              (env.freeze: the atmosphere's CPU reference rebuilt for the new medium) is recorded, and
//                              gated at 250 ms once the reference is built in a worker (the sky branch's)
//   the wet reflections        the trace's target drawn under 1.2 ms (T7.4; reflections.spec.js checks its pictures)
import os from 'node:os';
import { test, expect } from '@playwright/test';
import { boot } from '../helpers/app.js';

test.describe.configure({ timeout: 300_000 });
const MAX_LOAD = 8;
/** The switch's own limit (on since the atmosphere's CPU reference is built in a worker: 4 to 5 ms at load 3.6, 32a912f). */
const SWITCH_GATED = true;

const hold = () => {
  const load = os.loadavg()[0];
  test.skip(load >= MAX_LOAD, `the machine is busy (load ${load.toFixed(1)}): a timing taken now measures the machine; run again when it is under ${MAX_LOAD}`);
  test.info().annotations.push({ type: 'load', description: load.toFixed(1) });
};

for (const backend of ['webgpu', 'webgl']) {
  test(`${backend}: from clear to rain, no frame over 250 ms after the switch`, async ({ page }) => {
    hold();
    await boot(page, 'lv', `backend=${backend}&q=high`);
    const r = await page.evaluate(async () => {
      const s = window.__skyline;
      await s.loadWeather(); s.attractions.freeze(47);
      s.env.freeze({ time: '2026-07-14T13:00:00-07:00', weather: 'clear', seed: 1 });
      for (let i = 0; i < 60; i++) { s.invalidate(); await new Promise((d) => requestAnimationFrame(d)); }
      await s.loop.settle();
      await new Promise((d) => requestAnimationFrame(d));
      const tf = performance.now();
      s.env.freeze({ time: '2026-07-14T13:00:00-07:00', weather: 'rain', seed: 1 });
      const freezeMs = performance.now() - tf;
      const frames = [];
      let last = performance.now();
      const t0 = last;
      while (performance.now() - t0 < 15000) {
        s.invalidate();
        await new Promise((d) => requestAnimationFrame(d));
        const now = performance.now(); frames.push(now - last); last = now;
      }
      const sorted = [...frames].sort((a, b) => b - a);
      return { freezeMs: Math.round(freezeMs), worst: sorted.slice(0, 5).map(Math.round), frames: frames.length, rain: s.env.state.rain.rateMmH };
    });
    console.log(`${backend} first rain`, JSON.stringify(r));
    test.info().annotations.push({ type: 'first rain', description: JSON.stringify(r) });
    expect(r.rain, 'raining').toBeGreaterThan(0);
    expect(r.worst[0], 'the worst frame after the switch (ms)').toBeLessThan(250);
    if (SWITCH_GATED) expect(r.freezeMs, 'the switch itself (ms)').toBeLessThan(250);
  });
}

test('webgpu, High: the wet reflections\' trace costs under 1.2 ms', async ({ page }) => {
  hold();
  await boot(page, 'lv', 'backend=webgpu&q=high');
  const ms = await page.evaluate(async () => {
    const s = window.__skyline, sleep = (t) => new Promise((r) => setTimeout(r, t));
    await s.loadWeather(); s.clock.pause(); s.attractions.freeze(47);
    s.env.freeze({ time: '2026-07-14T22:00:00-07:00', weather: 'rain', seed: 1 });
    s.cameraLimits.enabled = false; s.controls.update = () => false;
    const g = s.cameraLimits.groundAt(1500, 2500);
    s.camera.position.set(1500, g + 1.7, 2500); s.camera.lookAt(1500, g + 8, 1500); s.camera.updateMatrixWorld(true);
    for (let i = 0; i < 600 && !(s.reflections && s.reflections.surface); i++) { s.invalidate(); await sleep(50); }
    await s.loop.settle();
    const f = { renderer: s.renderer }, run = () => s.reflections.surface.updateBefore(f);
    const out = [];
    for (let rep = 0; rep < 5; rep++) {
      for (let k = 0; k < 5; k++) run();
      await s.perf.sync();
      const t0 = performance.now();
      for (let k = 0; k < 100; k++) run();
      await s.perf.sync();
      out.push((performance.now() - t0) / 100);
    }
    return out.sort((a, b) => a - b);
  });
  console.log('trace ms', ms.map((x) => x.toFixed(3)).join(' '));
  expect(ms[2], 'median of five batches of 100').toBeLessThan(1.2);
});
