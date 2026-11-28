// T0.8, timing tier: frame time, time to ready and edit-to-frame latency, on this machine, against this
// machine's committed baseline (tests/reference/perf/timing/<machine id>.json). Run with `pnpm test:perf` (real
// GPU) or `pnpm test:perf:software` (SwiftShader). Fails if a scene's frame-time median is more than 15 % slower
// or its 95th percentile more than 25 % on three attempts in a row, or if all scenes together are more than 10 %
// slower (helpers/perf.js, GATES, says why both); on a software rasterizer only at 2x, to catch collapses
// without flaking. SKYLINE_PERF_UPDATE=1 rewrites the baseline; a machine with none records one and passes.
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { SCENES, CITIES, sceneName, boot, stage, frames } from '../helpers/app.js';
import { isolateFor } from '../helpers/isolation.js';
import { PERF_DIR, UPDATING, GATES, FRAME_SLACK_MS, readJson, writeJsonAt, machineId, quantile, median, round, EDIT_LATENCY } from '../helpers/perf.js';

// Phase 2: the timing tier runs the new renderer on its WebGL2 backend, the backend the ship gate is defined on (the
// A/B spec, perf.ab.spec.js, compares it with the classic renderer and times the WebGPU backend too).
// q=high: the quality held (the governor would change the render scale during a measurement)
const Q = 'backend=webgl&nobench=1&q=high';

let file, baseline, software, recording, busy = '';

// Cross-origin isolation (on the page only, by the test) raises performance.now() from 0.1 ms to 5 us resolution.
// The document and the dedicated workers' scripts (tests/helpers/isolation.js): isolated on the document alone, the page
// could not load a worker, and every test here measured the main thread's fallback (until the night's eighth pass).
test.beforeEach(async ({ page }, testInfo) => {
  // a software rasterizer: a frame takes seconds (fewer frames are measured there, and even so a scene takes minutes)
  if (software) test.setTimeout(900_000);
  await isolateFor(page, testInfo);
});

test.beforeAll(async ({ browser }) => {
  // a boot on a busy software rasterizer outlasts the default two minutes (a worker restarted after a failure runs this
  // again: at load 18 it timed out, and every later test was skipped)
  test.setTimeout(300_000);
  const page = await browser.newPage();
  await page.goto(`/?city=slc&${Q}`);
  await page.waitForFunction(() => window.__skyline && window.__skyline.perf, null, { timeout: 90_000 });
  const gpu = await page.evaluate(() => window.__skyline.perf.gpu());
  const cores = await page.evaluate(() => navigator.hardwareConcurrency);
  await page.close();
  software = gpu.software;
  // CPU-bound numbers (time to ready, a cutoff rebuild) stretch when other work has the cores; say so in a failure
  const load = os.loadavg()[0];
  busy = load > cores * 0.5 ? `; this machine is busy (load ${load.toFixed(1)} on ${cores} cores), so measure again when it is quiet` : '';
  file = path.join(PERF_DIR, 'timing', `${machineId(gpu, cores)}.json`);
  baseline = readJson(file, null);
  recording = UPDATING || !baseline;
  if (recording) {
    // start a fresh file once per day's recording: a retried test restarts the worker and runs this again, and must
    // not delete what the run has already written (it did in phase 1 and 2's first attempt)
    const today = new Date().toISOString().slice(0, 10);
    if (fs.existsSync(file) && readJson(file, {}).recorded !== today) fs.rmSync(file);
    writeJsonAt(file, ['machine'], { renderer: gpu.renderer, cores, software, os: `${os.platform()} ${os.arch()}` });
    writeJsonAt(file, ['recorded'], new Date().toISOString().slice(0, 10));
  }
});

const gate = (kind) => (software ? GATES.software : GATES[kind]);
/** This run's median-over-baseline ratio per scene; Playwright empties the output folder when a run starts. */
const runFile = (testInfo) => path.join(testInfo.project.outputDir, 'perf-frame-ratios.json');
function check(what, actual, base, kind, slack = 0) {
  if (recording) return;
  expect(base, `${what}: not in the baseline ${path.basename(file)}; rerun with SKYLINE_PERF_UPDATE=1`).toBeDefined();
  const limit = base * gate(kind) + slack;
  expect(actual, `${what}: ${round(actual)} ms against ${round(base)} ms (limit ${round(limit)})${busy}`).toBeLessThanOrEqual(limit);
}

for (const scene of SCENES) {
  test(`frame time ${sceneName(scene)}`, async ({ page }) => {
    await boot(page, scene.city, Q);
    await stage(page, scene);
    // Phase 2: throughput, 20 batches of 12 frames submitted back to back (perf.throughput()): GPU timer queries
    // around a frame timed alone follow the GPU's clock on ANGLE Metal, and on the new renderer they read about four
    // times its throughput (68 against 16 ms, measured 22 November 2026; docs/plans/notes/01-phase2-spike.md).
    // The median and the 95th percentile are over the batches' mean frame times.
    // On a software rasterizer, a 3-frame warm-up and 5 batches of 4 (23 frames): the GPU's 280 frames take 15 to 35
    // minutes a scene there (3 to 8 s a frame at 1280 x 800), against a two-minute test. Its method has its own name,
    // so a baseline measured the other way is not compared with it.
    const [warmN, warmSkip, batches, perBatch] = software ? [3, 1, 5, 4] : [30, 10, 20, 12];
    const { times, isolated } = await page.evaluate(async ([warmN, warmSkip, batches, perBatch]) => {
      const out = [];
      await window.__skyline.perf.throughput(warmN, warmSkip);
      for (let i = 0; i < batches; i++) out.push((await window.__skyline.perf.throughput(perBatch, 0)).msPerFrame);
      return { times: out, isolated: crossOriginIsolated };
    }, [warmN, warmSkip, batches, perBatch]);
    expect(isolated, 'the page is cross-origin isolated (fine timers)').toBe(true);
    const m = { median: round(median(times), 3), p95: round(quantile(times, 0.95), 3), method: software ? 'throughput-5x4' : 'throughput' };
    test.info().annotations.push({ type: 'frame', description: JSON.stringify(m) });
    if (recording) return writeJsonAt(file, ['frame', sceneName(scene)], m);
    const base = baseline.frame?.[sceneName(scene)] || {};
    expect(m.method, 'measured the same way as the baseline').toBe(base.method);
    // recorded before the gates, so a scene that fails still counts in the overall figure (a retry overwrites it)
    if (base.median) writeJsonAt(runFile(test.info()), [sceneName(scene)], round(m.median / base.median, 4));
    check('median', m.median, base.median, 'median');
    check('p95', m.p95, base.p95, 'p95');
  });
}

// after every scene (one worker runs them in this order)
test('frame time, all scenes together', async () => {
  test.skip(recording, 'recording a baseline');
  const ratios = readJson(runFile(test.info()), {});
  const missing = SCENES.map(sceneName).filter((name) => !(name in ratios));
  expect(missing, 'every scene was measured in this run (run the whole file, with one worker)').toEqual([]);
  const values = Object.values(ratios);
  const overall = Math.exp(values.reduce((sum, r) => sum + Math.log(r), 0) / values.length);
  test.info().annotations.push({ type: 'overall', description: JSON.stringify({ overall: round(overall, 4), ratios }) });
  expect(overall, `all scenes together: ${round(overall, 3)}x the baseline (limit ${gate('overall')}x)`).toBeLessThanOrEqual(gate('overall'));
});

for (const city of CITIES) {
  test(`time to ready and edit latency ${city}`, async ({ page }) => {
    const ready = [], first = [];
    for (let i = 0; i < 3; i++) {
      await boot(page, city, Q);
      const t = await page.evaluate(() => ({ ready: performance.getEntriesByName('skyline-ready')[0].startTime,
        first: (performance.getEntriesByName('skyline-frame')[0] || {}).startTime }));
      ready.push(t.ready); first.push(t.first);
    }
    await page.evaluate(() => window.__skyline.attractions.freeze(47));
    const edits = await page.evaluate(EDIT_LATENCY);
    const m = { readyMs: round(median(ready), 1), firstFrameMs: round(median(first), 1),
      edits: Object.fromEntries(Object.entries(edits).map(([k, v]) => [k, round(median(v), 2)])) };
    test.info().annotations.push({ type: 'city', description: JSON.stringify(m) });
    if (recording) return writeJsonAt(file, ['city', city], m);
    const base = baseline.city?.[city] || { edits: {} };
    check('time to ready', m.readyMs, base.readyMs, 'median', 100);
    for (const [k, v] of Object.entries(m.edits)) check(`${k} to frame`, v, base.edits[k], 'median', FRAME_SLACK_MS);
  });
}

// T1.5 (plan 01, phase 1): scrubbing the time of day. Every input event moves the clock, and each rendered frame
// then runs the clock, the ephemeris, env.update and the legacy sky. That CPU work must leave the 16.7 ms of a
// 60 Hz frame to the GPU: gated absolutely at 4 ms (median) per step. The frame rate during a scrub is recorded
// with the scene's own GPU frame time, so a report shows whether 60 fps is held (it cannot be faster than the
// scene itself renders: the phase 0 baseline puts every scene above 13 ms of GPU time on the reference M4).
for (const city of CITIES) {
  test(`scrubbing the time of day ${city}`, async ({ page }) => {
    await boot(page, city, Q);
    await page.evaluate(() => { window.__skyline.attractions.freeze(47); document.getElementById('sky-toggle').click(); });
    const r = await page.evaluate(async () => {
      const s = window.__skyline, scrub = document.getElementById('sky-scrub'), raf = () => new Promise((d) => requestAnimationFrame(d));
      s.env.enterClock();
      s.clock.setLocal({ year: 2026, month: 6, day: 21, hour: 6, minute: 0 });
      for (let i = 0; i < 5; i++) await raf();
      // CPU cost of one scrub step: input -> clock -> env.update -> legacy sky (no rendering)
      const cpu = [];
      for (let i = 0; i < 200; i++) {
        const t0 = performance.now();
        scrub.value = String(360 + i * 3);
        scrub.dispatchEvent(new Event('input', { bubbles: true }));
        s.env.update();
        cpu.push(performance.now() - t0);
      }
      // frames the app renders while the scrubber moves every animation frame for three seconds
      scrub.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
      const f0 = s.perf.frames(), t0 = performance.now();
      let i = 0;
      while (performance.now() - t0 < 3000) {
        scrub.value = String(360 + (i++ % 600));
        scrub.dispatchEvent(new Event('input', { bubbles: true }));
        await raf();
      }
      const fps = ((s.perf.frames() - f0) * 1000) / (performance.now() - t0);
      scrub.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
      const gpu = await s.perf.renderFrames(60, 10);
      cpu.sort((a, b) => a - b);
      return { cpuMedianMs: cpu[100], cpuP95Ms: cpu[190], fps, sceneMs: gpu.ms.sort((a, b) => a - b)[30] };
    });
    test.info().annotations.push({ type: 'scrub', description: JSON.stringify(r) });
    expect(r.cpuMedianMs, `a scrub step costs ${round(r.cpuMedianMs)} ms of CPU${busy}`).toBeLessThan(software ? 8 : 4);
    // the scrub renders as fast as the scene can: within 15 % of 1000 / (GPU frame time), capped at 60
    const ceiling = Math.min(60, 1000 / r.sceneMs);
    expect(r.fps, `${round(r.fps)} fps while scrubbing; the scene alone renders at most ${round(ceiling)}${busy}`).toBeGreaterThan(ceiling * (software ? 0.5 : 0.85));
  });
}

// T2.6 (plan 01, phase 2): in Camera mode (metered; decision 14 made Eye mode, which does not meter, the default),
// panning from the Strip to the dark west settles the exposure in under four seconds (within 0.5 EV of its target:
// the 3 s darkening time constant of section 7.2 then leaves no visible drift). Wall time, so on a real GPU only.
test('Camera mode: exposure settles after a pan from the Strip to the dark west', async ({ page }) => {
  await boot(page, 'lv', Q);
  await page.evaluate(() => { const s = window.__skyline; s.setSetting('exposureMode', 'camera'); s.attractions.freeze(47); s.setSetting('night', true); s.setView('strat'); });
  await page.waitForFunction(() => window.__skyline.look.exposure.state.settled, null, { timeout: 60_000 });
  const r = await page.evaluate(() => new Promise((done) => {
    const s = window.__skyline, c = s.controls, t0 = performance.now(), before = s.look.exposure.state.ev, f0 = s.perf.frames();
    // turn the view to the west, away from the lit towers, as one drag would
    const d = s.camera.position.clone().sub(c.target);
    c.target.set(s.camera.position.x - 3000, s.camera.position.y - 400, s.camera.position.z);
    c.update();
    s.invalidate();
    const check = () => {
      const st = s.look.exposure.state, el = performance.now() - t0;
      // the exposure has used a reading of a frame drawn after the pan and is within 0.5 EV of its target; or that
      // reading is within 0.15 EV of the exposure, which then does not move (and draws nothing more)
      const x = s.look.exposure, fresh = x.lastReadingAt > t0;
      const used = st.meteredAt > t0 && Math.abs(st.ev - st.target) < 0.5;
      const unmoved = fresh && st.settled && Math.abs(x.lastReadingEv - st.ev) <= 0.15;
      if (used || unmoved) done({ ms: el, before, ev: st.ev, target: st.target, metered: st.metered, reading: x.lastReadingEv, how: used ? 'adapted' : 'unmoved' });
      else if (el > 10000) done({ ms: el, before, ev: st.ev, target: st.target, timeout: true, frames: s.perf.frames() - f0, reading: s.look.exposure.lastReadingAt - t0, tier: s.loop.tier });
      else requestAnimationFrame(check);
    };
    void d;
    requestAnimationFrame(check);
  }));
  test.info().annotations.push({ type: 'exposure-pan', description: JSON.stringify(r) });
  console.log(JSON.stringify(r));
  expect(software || r.ms < 4000, `settled in ${Math.round(r.ms)} ms (${JSON.stringify(r)})`).toBeTruthy();
});

// The night's arrival (plan 01, the night's eighth pass, decision 76): playing at 60 times across sunset (+10 to -20
// degrees, Las Vegas), the longest main-thread task from +9 degrees on, where the night's systems start (the city's
// lights, the ground's map, the stars, the sky glow's first tables, the beam). Wall time: here, under a timing hold, not
// in the functional specs (a busy machine stretched a first-rain gate's 144 ms to 1,228). What is built and uploaded in
// those frames is counted in nightArrival.spec.js. On a real GPU only.
const NIGHT_ARRIVAL_TASK_MS = 100;
test('the night\'s arrival: playing at 60 times across sunset, no main-thread task over the limit', async ({ page }) => {
  test.skip(software, 'wall time on a software rasterizer measures the rasterizer');
  test.setTimeout(420_000); // three and a half minutes of the clock at 60 times, and the boot
  await boot(page, 'lv', Q);
  const r = await page.evaluate(async () => {
    const s = window.__skyline, sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const frames = async (n) => { for (let i = 0; i < n; i++) { s.invalidate(); await new Promise((res) => requestAnimationFrame(res)); } };
    s.attractions.freeze(47);
    s.env.freeze({ time: '2026-07-14T19:00:00-07:00', weather: 'clear', seed: 1 });
    await frames(5); await s.loop.settle(); await sleep(3000); await s.loop.settle();
    s.env.unfreeze(); s.clock.pause(); s.clock.set(Date.parse('2026-07-14T19:00:00-07:00'));
    await frames(5); await s.loop.settle(); await sleep(3000); await s.loop.settle();
    const tasks = [], gaps = [];
    let from = Infinity, last = null, going = true;
    const po = new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.startTime >= from) tasks.push({ ms: e.duration, alt: s.env.state.sun.trueAltDeg }); });
    po.observe({ type: 'longtask', buffered: false });
    const tick = () => { const now = performance.now(); if (last !== null && now >= from) gaps.push(now - last); last = now; if (going) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    s.clock.setRate(60); s.clock.play();
    while (s.env.state.sun.trueAltDeg > 9) await new Promise((res) => requestAnimationFrame(res));
    from = performance.now();
    while (s.env.state.sun.trueAltDeg > -20) await new Promise((res) => requestAnimationFrame(res));
    s.clock.pause(); going = false; await sleep(300); po.disconnect();
    tasks.sort((a, b) => b.ms - a.ms); gaps.sort((a, b) => b - a);
    return { frames: gaps.length, worstTasks: tasks.slice(0, 5).map((t) => ({ ms: Math.round(t.ms), alt: +t.alt.toFixed(1) })), worstGaps: gaps.slice(0, 5).map(Math.round) };
  });
  test.info().annotations.push({ type: 'night arrival at 60x', description: JSON.stringify(r) });
  const worst = r.worstTasks.length ? r.worstTasks[0].ms : 0;
  expect(worst, `the longest main-thread task across sunset: ${worst} ms${busy}`).toBeLessThanOrEqual(NIGHT_ARRIVAL_TASK_MS);
});

// The city-lights slider (T4.8): five steps from Real to none, each with its two frames, in the time a person drags:
// 2 s a step and 5 s over. It is a multiply: nothing is rebuilt (night.spec.js counts that). The budget stood in
// night.spec.js until 28 November 2026, where a shared machine's load and a software rasterizer's frames set the time.
test('the city-lights slider: five steps in the time a person drags', async ({ page }) => {
  test.skip(software, 'wall time on a software rasterizer measures the rasterizer');
  await boot(page, 'lv', Q);
  await page.evaluate(async () => {
    const s = window.__skyline;
    s.attractions.freeze(47); s.setSetting('night', true); s.setView('strat'); s.invalidate();
    await new Promise((d) => setTimeout(d, 200));
    while (s.flying()) await new Promise((d) => setTimeout(d, 100));
    await s.night.ready();
    await s.loop.settle();
  });
  await page.locator('#sky-toggle').click();
  const steps = [75, 50, 25, 10, 0], t0 = Date.now();
  for (const v of steps) { await page.locator('#sky-lights').fill(String(v)); await frames(page, 2); }
  await page.evaluate(() => window.__skyline.night.ready());
  const elapsed = Date.now() - t0, limit = 5000 + steps.length * 2000;
  test.info().annotations.push({ type: 'lights slider, five steps (ms)', description: String(elapsed) });
  expect(elapsed, `five steps of the city-lights slider (limit ${limit} ms)${busy}`).toBeLessThan(limit);
});

// The frame of a weather preset switch (clear to rain, with weather loaded, in the clock state): under 250 ms (phase 6's
// rule for a weather change). A single change of medium with the clock still takes the atmosphere's CPU reference in its
// frame (built there, or from the cache of four: rain to clear here), so that frame has the new light; changes with the
// clock playing or dragged go to the worker (src/sky/atmosphere/index.js setMedium). Gated here, on this machine's GPU
// under a timing hold, not in the functional projects, where a shared machine's load sets the time.
test('a weather preset switch\'s frame', async ({ page }) => {
  const { routeWeather } = await import('../helpers/weatherRoutes.js');
  const { loadFixture } = await import('../helpers/weatherFixtures.js');
  await routeWeather(page, { fixtures: loadFixture('slc', '2023-02-22') });
  await boot(page, 'slc', { query: Q, weather: false });
  await page.evaluate(() => window.__skyline.loadWeather());
  await page.waitForFunction(() => window.__skyline.weather);
  const ms = await page.evaluate(async () => {
    const s = window.__skyline, raf = () => new Promise((d) => requestAnimationFrame(d)), out = [];
    s.env.enterClock(); s.clock.set(Date.parse('2023-02-22T19:00:00Z'));
    for (const [a, b] of [['clear', 'rain'], ['rain', 'clear'], ['clear', 'overcast'], ['overcast', 'haboob']]) {
      s.env.freeze({ weather: a }); await s.loop.settle();
      await new Promise((d) => setTimeout(d, 600)); // a single change (further than MEDIUM_ALONE_MS from the last): in its frame
      const t0 = performance.now(); s.env.freeze({ weather: b }); await raf(); out.push(Math.round(performance.now() - t0));
      await s.loop.settle();
    }
    return out;
  });
  test.info().annotations.push({ type: 'preset switch frames (ms)', description: JSON.stringify(ms) });
  for (const m of ms) expect(m, `a preset switch's frame (limit 250 ms)${busy}`).toBeLessThan(250);
});
