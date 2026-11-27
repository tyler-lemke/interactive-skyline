// Reflections on wet ground (plan 01, T7.4; src/render/reflections.js): at night on a wet Strip the lit buildings and
// the Sphere show on the road below them; with the wetness at 0 they are gone. High traces the screen; Low mirrors the
// bloom. Probes on the road under the Sphere, 1.7 m over Las Vegas Boulevard looking north, the rain preset's history
// at 22:00 (the ground soaked, the air dry: no streaks in the way).
//
// GPU project (`--project=gpu-functional`): probes and a timing.
import { test, expect } from '@playwright/test';
import { boot } from '../helpers/app.js';

const software = () => test.info().project.name.includes('software');

/** On the road in the Sphere's reflection (NDC): its brightest rows in the wet frame, and a row either side. */
const ROAD = [[-0.46, -0.15], [-0.46, -0.165], [-0.46, -0.18]];

async function wetStrip(page) {
  return page.evaluate(async () => {
    const s = window.__skyline, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const settle = async () => {
      for (let i = 0; i < 2400; i++) {
        s.invalidate();
        const c = s.clouds, cloudy = s.env.mode === 'clock' && s.env.state && s.env.state.weather.clouds.length > 0;
        if ((!cloudy || (c && c.settled())) && s.loop.tier === 'idle') break;
        await sleep(100);
      }
      if (s.clouds && s.clouds.rainSettled) await s.clouds.rainSettled();
      if (s.night) await s.night.ready();
      await s.loop.settle();
      for (let k = 0; k < 4; k++) { s.invalidate(); await new Promise((d) => requestAnimationFrame(d)); }
    };
    // the light after the stages (the reflections are one), before the tone mapping, the exposure divided out
    // (a new graph is drawn once its programs are built: until then the probe reads 0)
    const probe = async (pts) => {
      for (let k = 0; k < 100; k++) {
        const v = (await s.pipeline.probeMany(pts, { stages: true })).map((p) => p.luminanceCdM2);
        if (v.every((x) => x > 0)) return v;
        await sleep(100);
      }
      return [0, 0, 0];
    };
    window.__rt = { settle, probe };
    await s.loadWeather(); s.clock.pause(); s.attractions.freeze(47);
    s.env.freeze({ time: '2026-07-14T22:00:00-07:00', weather: 'rain', seed: 1 });
    s.cameraLimits.enabled = false; s.controls.update = () => false;
    const g = s.cameraLimits.groundAt(1500, 2500);
    s.camera.position.set(1500, g + 1.7, 2500); s.camera.lookAt(1500, g + 8, 1500); s.camera.updateMatrixWorld(true);
    await settle();
  });
}

/** Wet, wet with the pass held out, and dry (the wetness at 0: the wet layer and the pass both off). */
async function measure(page) {
  return page.evaluate(async (ROAD) => {
    const s = window.__skyline, { settle, probe } = window.__rt;
    const wetness = s.env.state.wetness;
    const mode = s.reflections.mode;
    const wet = await probe(ROAD);
    s.reflections.enabled = false; await settle();
    const wetNoPass = await probe(ROAD);
    s.reflections.enabled = true;
    s.wet.on.value = 0; await settle();
    const dryMode = s.reflections.mode;
    const dry = await probe(ROAD);
    return { wetness, mode, dryMode, wet, wetNoPass, dry };
  }, ROAD);
}

for (const backend of ['webgpu', 'webgl']) {
  test(`${backend}, High: the Sphere on the wet road below it, gone at wetness 0`, async ({ page }) => {
    test.skip(software(), 'probes on the GPU');
    await boot(page, 'lv', `backend=${backend}&q=high`);
    await wetStrip(page);
    const r = await measure(page);
    console.log(`${backend} high`, JSON.stringify(r));
    expect(r.wetness.puddles).toBeGreaterThan(0.5);
    expect(r.mode).toBe('trace');
    expect(r.dryMode, 'wetness 0: no pass').toBe(null);
    const best = Math.max(...r.wet.map((v, i) => v / r.dry[i]));
    expect(best, 'wet against dry, under the Sphere').toBeGreaterThan(5);
    expect(Math.max(...r.wet.map((v, i) => v / r.wetNoPass[i])), 'the reflection is the pass\'s').toBeGreaterThan(3);
  });
}

test('webgl, Low: the mirrored bloom streaks the wet road below the Sphere', async ({ page }) => {
  test.skip(software(), 'probes on the GPU');
  await boot(page, 'lv', 'backend=webgl&q=low');
  await wetStrip(page);
  const r = await measure(page);
  console.log('webgl low', JSON.stringify(r));
  expect(r.mode).toBe('bloom');
  expect(r.dryMode).toBe(null);
  expect(Math.max(...r.wet.map((v, i) => v / r.dry[i])), 'wet against dry, under the Sphere').toBeGreaterThan(3);
});

test('webgpu, High: the trace costs under 1.2 ms', async ({ page }) => {
  test.skip(software(), 'a timing on the GPU');
  await boot(page, 'lv', 'backend=webgpu&q=high');
  await wetStrip(page);
  const ms = await page.evaluate(async () => {
    const s = window.__skyline, f = { renderer: s.renderer }, run = () => s.reflections.surface.updateBefore(f);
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
