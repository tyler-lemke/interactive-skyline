// T2.6: exposure in the app (plan 01, section 7.2 and decision 14). Scrubbing noon -> midnight -> noon shows no frame
// brighter than 1.5x or darker than 0.67x the mean of its two neighbours (the default, Eye mode).
// Eye mode: the exposure is the prior's alone, so any seek lands on the settled exposure on its first frame (T2.6's
// 0.3 EV line holds by construction), a camera move never changes it, and after a move the frame loop draws one frame
// and goes idle; no meter pass is drawn and nothing is read back.
// Camera mode (metered): a seek lands within 0.3 EV of the settled exposure on its first frame at any light level
// the view has already been metered at (a first seek into a new light level lands on the prior plus the last offset;
// its error is recorded, not gated: up to about 1.2 EV going from day into a Las Vegas night, see the phase 2
// outcome); after settling, a scene held still renders nothing. (Panning from the Strip to the dark west settles in
// under four seconds in Camera mode: timed on a real GPU, perf.timing.spec.js.)
import { test, expect } from '@playwright/test';
import { boot, frames } from '../helpers/app.js';

test.describe.configure({ timeout: 1_800_000 });

const meanLuma = (page) => page.evaluate(async () => {
  const blob = await window.__skyline.capture();
  const bmp = await createImageBitmap(blob), c = new OffscreenCanvas(64, 40), g = c.getContext('2d');
  g.drawImage(bmp, 0, 0, 64, 40);
  const px = g.getImageData(0, 0, 64, 40).data;
  let s = 0;
  for (let i = 0; i < px.length; i += 4) s += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
  return s / (px.length / 4) / 255;
});

test('scrubbing noon to midnight to noon: no frame jumps in brightness', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 200 });
  // Salt Lake City, the lighter scene: every step moves the Sun and redraws the shadow map, slow on SwiftShader
  await boot(page, 'slc', 'backend=webgl');
  await page.evaluate(() => {
    const s = window.__skyline;
    s.attractions.freeze(47);
    s.setView('ensign');
    s.env.enterClock();
    s.clock.setLocal({ year: 2026, month: 6, day: 21, hour: 12, minute: 0 });
  });
  await frames(page, 6);
  // the view tiles held, as a hand on the scrubber holds them (window.__skyline.tiles): on a software rasterizer each
  // step's two frames take seconds and the tiles were drawn again after every step, three scenes more a step (19 minutes)
  const { start, software } = await page.evaluate(() => { const s = window.__skyline; s.tiles.hold(true); return { start: s.clock.timeMs, software: s.perf.gpu().software }; });
  // 20 minutes a step, 12 hours each way; 40 on a software rasterizer, where a step costs three or four renders that its
  // capture waits for (6 to 22 s each, 17 minutes for the test at 20 minutes a step)
  const STEP = (software ? 40 : 20) * 60e3, N = software ? 18 : 36;
  const luma = [];
  for (let i = 0; i <= 2 * N; i++) {
    const k = i <= N ? i : 2 * N - i;
    await page.evaluate((t) => { const s = window.__skyline; s.clock.set(t); s.invalidate(); }, start + k * STEP);
    // one frame brings the state and the exposure to the new time (Eye mode lands on the prior at once); the capture
    // draws the frame it reads (src/render/capture.js). Two frames and the capture's made three renders a step
    await frames(page, 1);
    luma.push(await meanLuma(page));
  }
  await page.evaluate(() => window.__skyline.tiles.hold(false));
  const bad = [];
  for (let i = 1; i < luma.length - 1; i++) {
    const m = (luma[i - 1] + luma[i + 1]) / 2, r = luma[i] / Math.max(m, 1e-4);
    if (r > 1.5 || r < 0.67) bad.push({ i, luma: luma[i], neighbours: m, ratio: +r.toFixed(3) });
  }
  console.log(JSON.stringify({ min: Math.min(...luma), max: Math.max(...luma), bad }));
  expect(bad).toEqual([]);
});

test('Camera mode: a seek lands within 0.3 EV of the settled exposure; settled, nothing renders', async ({ page }) => {
  await boot(page, 'lv', 'backend=webgl');
  await page.evaluate(() => window.__skyline.setSetting('exposureMode', 'camera'));
  expect(await page.evaluate(() => window.__skyline.look.exposure.metering)).toBe(true);
  // software frames take seconds; on a timeout, say where the exposure stood
  // phase 4: the night's own light (the city's lights and the sky glow's volume, from a worker, for each hour's air) is
  // in before the exposure counts as settled: the first round of seeks came 3 to 5 s after boot, before it, and the
  // revisit of 21 h then metered a sky with the glow (1.96 EV) against one without (0.97)
  const settle = () => page.evaluate(() => window.__skyline.night && window.__skyline.night.ready()).then(() => page.waitForFunction(() => window.__skyline.look.exposure.state.settled, null, { timeout: 600_000 })).catch(async (e) => {
    console.log('not settled', JSON.stringify(await page.evaluate(() => { const x = window.__skyline.look.exposure, st = x.state; return { ...st, biases: st.biases.length, reading: x.lastReadingEv, frames: window.__skyline.perf.frames(), tier: window.__skyline.loop.tier }; })));
    throw e;
  });
  await page.evaluate(() => {
    const s = window.__skyline;
    s.attractions.freeze(47);
    s.setView('east');
    s.env.enterClock();
    s.clock.setLocal({ year: 2026, month: 6, day: 21, hour: 10, minute: 0 });
  });
  await settle();
  const rows = [];
  // first visits to 15, 19.5 and 21 h, then a second round at the same hours
  for (const hour of [15, 19.5, 21, 10, 15, 19.5, 21]) {
    // seeks, not a scrub: Camera mode takes a seek within 500 ms of the last for a scrub and follows the light with the
    // old offset (src/render/exposure.js update(): scrubbing = nowMs - state.lastSnapMs < 500). A revisit settles on
    // its first frame, so without this pause the next seek came 0.4 s later and was a scrub (19.5 h: 0.8 to 1.2 EV off)
    await page.waitForTimeout(600);
    const first = await page.evaluate((hour) => new Promise((done) => {
      const s = window.__skyline, f0 = s.perf.frames();
      s.clock.setLocal({ year: 2026, month: 6, day: 21, hour: Math.floor(hour), minute: (hour % 1) * 60 });
      // the exposure of the first frame drawn after the seek
      const check = () => (s.perf.frames() > f0 ? done(s.look.exposure.state.ev) : requestAnimationFrame(check));
      requestAnimationFrame(check);
    }), hour);
    await settle();
    const settled = await page.evaluate(() => window.__skyline.look.exposure.state.ev);
    rows.push({ hour, first, settled, diff: Math.abs(first - settled), revisit: rows.some((r) => r.hour === hour) || hour === 10 });
  }
  // held still once settled: no frame for three seconds. The far terrain shadow for the last seek's light (the Moon's)
  // is marched in bands between frames and draws one frame when it is done (src/render/shadows.js startTerrain: "the
  // frame that shows it"), which came inside the three seconds (2 or 3 frames): wait for it first
  await page.evaluate(() => window.__skyline.shadows.debug.terrainSettled());
  await frames(page, 3);
  await page.evaluate(() => window.__skyline.loop.settle());
  const f0 = await page.evaluate(() => window.__skyline.perf.frames());
  await page.waitForTimeout(3000);
  const idle = (await page.evaluate(() => window.__skyline.perf.frames())) - f0;
  console.log(JSON.stringify({ rows, idle }));
  test.info().annotations.push({ type: 'seeks', description: JSON.stringify(rows) });
  for (const r of rows.filter((x) => x.revisit)) expect(r.diff, `seek back to ${r.hour} h`).toBeLessThanOrEqual(0.3);
  expect(idle).toBe(0);
});

// Eye mode, the default (decision 14): seeks land on the prior at once; a camera move changes nothing and draws one
// frame; no meter.
test('Eye mode: the exposure follows the light, not the view, and a move draws one frame', async ({ page }) => {
  await boot(page, 'lv', 'backend=webgl');
  const s0 = await page.evaluate(() => ({ mode: window.__skyline.look.exposure.state.mode, metering: window.__skyline.look.exposure.metering }));
  expect(s0).toEqual({ mode: 'eye', metering: false });
  await page.evaluate(() => {
    const s = window.__skyline;
    s.attractions.freeze(47);
    s.setView('east');
    s.env.enterClock();
    s.clock.setLocal({ year: 2026, month: 6, day: 21, hour: 10, minute: 0 });
  });
  await page.waitForFunction(() => window.__skyline.loop.tier === 'idle', null, { timeout: 600_000 });
  // The exposure is a function of the light (decisions 17 and 24), and the light is the current medium's once its
  // reference is in (src/sky/atmosphere/index.js setMedium): a seek, a preset or entering the clock state takes it in its
  // own frame; the clock flowing into the next 20 s step, or the slider dragged, gets it from the worker a few frames on,
  // lit by the previous medium's until then. Entering the clock state changes the medium here (the weather's clear air
  // for the city's): wait until every reference asked for is in before the seeks. The idle tier alone did not (it does
  // not count pending work): a reference from the worker landed inside a seek, 1.9 % in one run of a few.
  await page.evaluate(async () => { const s = window.__skyline; if (s.atmosphere?.whenCpuReady) await s.atmosphere.whenCpuReady(); await s.loop.settle(); });
  // seeks: the first frame after each has the exposure the scene keeps, and it does not creep once all is in
  const seeks = [];
  for (const hour of [15, 19.5, 21, 10]) {
    const first = await page.evaluate((hour) => new Promise((done) => {
      const s = window.__skyline, f0 = s.perf.frames();
      s.clock.setLocal({ year: 2026, month: 6, day: 21, hour: Math.floor(hour), minute: (hour % 1) * 60 });
      const check = () => (s.perf.frames() > f0 ? done(s.uniforms.exposure.value) : requestAnimationFrame(check));
      requestAnimationFrame(check);
    }), hour);
    await frames(page, 3);
    const later = await page.evaluate(() => window.__skyline.uniforms.exposure.value);
    const settled = await page.evaluate(async () => { const s = window.__skyline; if (s.atmosphere?.whenCpuReady) await s.atmosphere.whenCpuReady(); await s.loop.settle(); return s.uniforms.exposure.value; });
    seeks.push({ hour, first, later, settled });
  }
  for (const r of seeks) {
    expect(r.first, `seek to ${r.hour} h`).toBe(r.later);
    expect(r.later, `seek to ${r.hour} h, settled`).toBe(r.settled);
  }
  // camera moves by the hooks: the exposure stays, each move draws one frame, then the loop is idle.
  // settle() and not the idle tier alone: the view tiles are drawn again 400 ms after the last seek, with one frame
  // (src/app/sim.js), and that frame was counted with the first move when the seeks ran fast (4 frames for 3, once)
  await page.evaluate(() => window.__skyline.loop.settle());
  const moves = [];
  for (const [dx, dz] of [[-3000, 0], [0, 2500], [1500, -1500]]) {
    const before = await page.evaluate(() => ({ k: window.__skyline.uniforms.exposure.value, f: window.__skyline.perf.frames() }));
    await page.evaluate(([dx, dz]) => {
      const s = window.__skyline, c = s.controls;
      c.target.x += dx; c.target.z += dz;
      c.update();
      s.invalidate();
    }, [dx, dz]);
    // the camera's damping may take a few frames to come to rest; then nothing more is drawn
    await page.waitForFunction(() => window.__skyline.loop.tier === 'idle', null, { timeout: 600_000 });
    await frames(page, 30);
    const mid = await page.evaluate(() => window.__skyline.perf.frames());
    await page.waitForTimeout(2000);
    const after = await page.evaluate(() => ({ k: window.__skyline.uniforms.exposure.value, f: window.__skyline.perf.frames(), settled: window.__skyline.look.exposure.state.settled, demand: window.__skyline.look.demand() }));
    moves.push({ drawn: mid - before.f, idleFrames: after.f - mid, same: after.k === before.k, settled: after.settled, demand: after.demand });
  }
  console.log(JSON.stringify({ seeks, moves }));
  for (const m of moves) {
    expect(m.same).toBe(true);
    expect(m.idleFrames).toBe(0);
    expect(m.demand).toBe('idle');
    expect(m.drawn).toBeGreaterThanOrEqual(1);
    expect(m.drawn, "frames drawn for a move").toBeLessThanOrEqual(3);
  }
});
