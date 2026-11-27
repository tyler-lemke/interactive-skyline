// Wet surfaces on the GPU (plan 01, T7.3): the wet layer on the terrain and the buildings, from the storms' wetness
// state (src/weather/rain/wetNodes.js, wet.js). The water balance itself is tests/unit/weather/wetness.test.js's; the
// mirror's numbers (dry asphalt under 10 % at 80 degrees, wet over 30 %) are tests/unit/weather/wetLayer.test.js's.
//
// GPU project (`--project=gpu-functional`): probes.
import { test, expect } from '@playwright/test';
import { boot } from '../helpers/app.js';

const software = () => test.info().project.name.includes('software');

async function helpers(page) {
  await page.evaluate(() => {
    const s = window.__skyline, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    window.__wt = {
      async settle() {
        for (let i = 0; i < 2400; i++) {
          s.invalidate();
          const c = s.clouds, cloudy = s.env.mode === 'clock' && s.env.state && s.env.state.weather.clouds.length > 0;
          if ((!cloudy || (c && c.settled())) && s.loop.tier === 'idle') break;
          await sleep(100);
        }
        if (s.clouds && s.clouds.rainSettled) await s.clouds.rainSettled();
        await s.loop.settle();
        await new Promise((d) => { let k = 3; const st = () => (k-- <= 0 ? d() : (s.invalidate(), requestAnimationFrame(st))); requestAnimationFrame(st); });
      },
      look(pos, target) {
        s.cameraLimits.enabled = false; s.controls.update = () => false;
        const g = s.cameraLimits.groundAt(pos[0], pos[2]);
        s.camera.position.set(pos[0], g + pos[1], pos[2]); s.camera.lookAt(target[0], g + target[1], target[2]); s.camera.updateMatrixWorld(true);
        s.invalidate();
      },
      async probe(x, y) { for (let k = 0; k < 20; k++) { const v = (await s.probe(x, y)).luminanceCdM2; if (v > 0) return v; await sleep(50); } return 0; },
      /** the same frame with the wet layer off (its uniform branch): dry ground under the same light */
      async dryToo(fn) { const on = s.wet.on.value; s.wet.on.value = 0; s.invalidate(); await window.__wt.settle(); const v = await fn(); s.wet.on.value = on; s.invalidate(); await window.__wt.settle(); return v; },
    };
  });
}

test('nothing wet without rain: the layer is off', async ({ page }) => {
  await boot(page, 'lv', 'backend=webgl');
  await helpers(page);
  const r = await page.evaluate(async () => {
    const s = window.__skyline;
    await s.loadWeather(); s.clock.pause();
    s.env.freeze({ time: '2026-07-14T13:00:00-07:00', weather: 'clear', seed: 1 });
    await window.__wt.settle();
    return { on: s.wet.on.value, wetness: s.env.state.wetness };
  });
  expect(r.wetness).toEqual({ film: 0, puddles: 0 });
  expect(r.on).toBe(0);
});

test('after rain the ground is darker from above and brighter at a grazing angle (it mirrors the sky), the same after a scrub', async ({ page }) => {
  test.skip(software(), 'probes on the GPU');
  await boot(page, 'lv', 'backend=webgl&q=high');
  await helpers(page);
  const r = await page.evaluate(async () => {
    const s = window.__skyline, wt = window.__wt;
    await s.loadWeather(); s.clock.pause(); s.attractions.freeze(47);
    const T = '2026-07-14T13:00:00-07:00';
    s.env.freeze({ time: T, weather: 'rain', seed: 1 });
    await wt.settle();
    const wetness = s.env.state.wetness;
    // from above: 60 m over open ground south of the Strip, looking straight down
    wt.look([-300, 60, 2600], [-300.01, 0, 2600]);
    await wt.settle();
    const above = [await wt.probe(0, 0), await wt.probe(0.3, 0.3), await wt.probe(-0.3, -0.3)];
    const aboveDry = await wt.dryToo(async () => [await wt.probe(0, 0), await wt.probe(0.3, 0.3), await wt.probe(-0.3, -0.3)]);
    // at about 80 degrees' incidence: 3 m over the ground, the probe 17 m ahead
    wt.look([-300, 3, 2600], [-300, 0, 2583]);
    await wt.settle();
    const graze = await wt.probe(0, 0);
    const grazeDry = await wt.dryToo(() => wt.probe(0, 0));
    // a scrub away (dry, an afternoon later) and back to the same instant: the same light on the same ground
    s.env.freeze({ time: '2026-07-15T13:00:00-07:00', weather: 'clear' });
    await wt.settle();
    s.env.freeze({ time: T, weather: 'rain' });
    await wt.settle();
    const grazeBack = await wt.probe(0, 0);
    return { wetness, on: s.wet.on.value, above, aboveDry, graze, grazeDry, grazeBack, skyHorizon: s.look.current.light.skyHorizonCdM2 };
  });
  console.log('wet ground', JSON.stringify(r));
  expect(r.wetness.film).toBeGreaterThan(0.9);
  expect(r.on).toBe(1);
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  expect(mean(r.above), 'from above, wet against dry').toBeLessThan(mean(r.aboveDry) * 0.9);
  // brighter than dry, and not brighter than the sky just above the horizon that it mirrors (measured: 1.10 times dry,
  // 0.69 of that sky; with the sky's mean radiance mirrored instead, 1.58 times dry and level with the sky)
  expect(r.graze, 'at a grazing angle, wet against dry').toBeGreaterThan(r.grazeDry * 1.05);
  expect(r.graze, 'a mirror is not brighter than what it mirrors').toBeLessThan(r.skyHorizon);
  expect(Math.abs(r.grazeBack - r.graze) / r.graze, 'the same after a scrub').toBeLessThan(0.01);
});
