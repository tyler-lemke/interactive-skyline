// T7.8: the storm rows of plan 01, section 8.2, in the running app. Each row's own test lives beside its task:
//   thunderstorm begin and end on the archive days (10 minutes)
//                                  tests/unit/weather/caseDays.test.js (T7.7: the model from the days' own reports,
//                                  to the minute on all five storms; normalize.test.js for the remarks' minutes)
//   rain fall speed from streak length (6 to 9 m/s)
//                                  tests/e2e/rain.spec.js (T7.2, on screen) and tests/unit/weather/precipitation.test.js
//   reflectance at 80 degrees, dry and wet asphalt (under 0.10; over 0.30)
//                                  tests/unit/weather/wetLayer.test.js (T7.3) and tests/e2e/wet.spec.js (the app)
//   film saturation and drying times
//                                  tests/unit/weather/wetness.test.js (T7.3)
//   lightning: flash rate over ten minutes (10 %), flashes in any one second (at most 3)
//                                  tests/unit/weather/lightning.test.js (T7.5) and below (the app's own schedule);
//                                  tests/e2e/lightning.spec.js (the cap on screen)
//   determinism: two runs of a pinned scene under 0.5 % after settle()
//                                  below, for a storm at night (rain, wet ground and its reflections, the storm's cloud)
// The photo board's wanted photographs: tests/reference/photos/storms/storms.json (none sourced).
//
// GPU project (`--project=gpu-functional`).
import { test, expect } from '@playwright/test';
import { boot } from '../helpers/app.js';

test.describe.configure({ timeout: 600_000 });
const software = () => test.info().project.name.includes('software');

test('lightning in the app: the monsoon\'s flash rate over ten minutes within 10 % of its request, no second over three', async ({ page }) => {
  await boot(page, 'lv', 'backend=webgl&q=low');
  const r = await page.evaluate(async () => {
    const s = window.__skyline;
    await s.loadWeather(); s.clock.pause();
    const T = Date.parse('2026-07-14T21:00:00-07:00');
    s.env.freeze({ time: new Date(T).toISOString(), weather: 'monsoon', seed: 1 });
    for (let i = 0; i < 100 && !s.storms; i++) await new Promise((d) => setTimeout(d, 50));
    const want = s.env.state.weather.storm.flashRatePerMin;
    const out = [];
    // three ten-minute stretches: the schedule is a function of the moment, the same window asked twice the same
    for (const start of [T, T + 3_600_000, T + 7_200_000]) {
      const f = s.env.lightning.strikesBetween(start, start + 600_000);
      const again = s.env.lightning.strikesBetween(start, start + 600_000);
      const perSecond = new Map();
      for (const k of f) { const sec = Math.floor(k.timeMs / 1000); perSecond.set(sec, (perSecond.get(sec) || 0) + 1); }
      out.push({ n: f.length, same: JSON.stringify(f.map((k) => k.timeMs)) === JSON.stringify(again.map((k) => k.timeMs)), maxPerSecond: Math.max(0, ...perSecond.values()) });
    }
    return { want, out };
  });
  console.log('lightning', JSON.stringify(r));
  expect(r.want).toBeGreaterThan(0);
  for (const w of r.out) {
    expect(Math.abs(w.n / (r.want * 10) - 1), 'the rate over ten minutes').toBeLessThan(0.1);
    expect(w.maxPerSecond, 'flashes in one second').toBeLessThanOrEqual(3);
    expect(w.same, 'the same window, the same flashes').toBe(true);
  }
});

test('determinism: a storm at night, paused, is the same picture twice and after a reload (under 0.5 % of pixels)', async ({ page, browser }) => {
  test.skip(software(), 'frame comparison on the GPU');
  const one = async (p) => {
    await boot(p, 'lv', 'backend=webgpu&q=high');
    await p.evaluate(async () => {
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
      window.__st = { settle };
      await s.loadWeather(); s.clock.pause(); s.attractions.freeze(47);
      s.setSetting('highlight', false); // (the edit highlight's tint is painted at a moment of its own: rain.spec.js "still")
      s.env.freeze({ time: '2026-07-14T21:30:00-07:00', weather: 'monsoon', seed: 1 });
      s.cameraLimits.enabled = false; s.controls.update = () => false;
      const g = s.cameraLimits.groundAt(1500, 2500);
      s.camera.position.set(1500, g + 1.7, 2500); s.camera.lookAt(1500, g + 8, 1500); s.camera.updateMatrixWorld(true);
      await settle();
      // the key light's shadow map is drawn on demand: redrawn now, with the clocks held (rain.spec.js "still")
      s.renderer.shadowMap.needsUpdate = true;
      await settle();
      for (let k = 0; k < 100 && s.renderer.shadowMap.needsUpdate; k++) { s.invalidate(); await sleep(50); }
      await settle();
      const canvas = s.renderer.domElement;
      for (const el of document.querySelectorAll('body *')) if (el !== canvas && !el.contains(canvas)) el.style.visibility = 'hidden';
    });
    const a = await p.screenshot();
    await p.evaluate(async () => { window.__skyline.invalidate(); await window.__st.settle(); });
    const b = await p.screenshot();
    const state = await p.evaluate(() => {
      const s = window.__skyline, st = s.env.state;
      return { rain: st.rain, wetness: st.wetness, flash: st.lightning.flash, reflections: s.reflections && s.reflections.mode, clouds: st.weather.clouds.length };
    });
    return [a, b, state];
  };
  const [a, b, state] = await one(page);
  const other = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const [c] = await one(other);
  await other.close();
  const diff = async (x, y) => page.evaluate(async ([p, q]) => {
    const load = async (b64) => { const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode(); const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height; const g = cv.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, cv.width, cv.height).data; };
    const A = await load(p), B = await load(q);
    let off = 0, worst = 0;
    for (let k = 0; k < A.length; k += 4) { const d = Math.max(Math.abs(A[k] - B[k]), Math.abs(A[k + 1] - B[k + 1]), Math.abs(A[k + 2] - B[k + 2])); worst = Math.max(worst, d); if (d > 8) off++; }
    return { share: off / (A.length / 4), worst };
  }, [x.toString('base64'), y.toString('base64')]);
  const twice = await diff(a, b), reload = await diff(a, c);
  console.log('storm determinism', JSON.stringify({ state, twice, reload }));
  expect(state.clouds, 'the storm\'s cloud').toBeGreaterThan(0);
  expect(state.wetness.film, 'wet ground').toBeGreaterThan(0.5);
  expect(state.reflections, 'its reflections').toBe('trace');
  expect(twice.share, 'settled twice').toBeLessThan(0.005);
  expect(reload.share, 'after a reload').toBeLessThan(0.005);
});
