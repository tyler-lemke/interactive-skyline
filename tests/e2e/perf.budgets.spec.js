// T0.8, deterministic tier: numbers that do not depend on the machine, enforced in CI and locally against
// tests/reference/perf/budgets.json. Counts (renderer.info, idle frames) must match exactly: a change that moves
// them updates the file in the same commit (SKYLINE_PERF_UPDATE=1, `pnpm test:perf:budgets:update`). Sizes
// (bundle, bytes downloaded) may grow 3 % before the suite fails.
import { test, expect } from '@playwright/test';
import { SCENES, CITIES, sceneName, boot, stage } from '../helpers/app.js';

// software frames under load from other sessions: each scene boots, stages, waits for the exposure and counts
test.describe.configure({ timeout: 600_000 });
import { BUDGETS, UPDATING, SIZE_GROWTH, readJson, writeJsonAt, bundleSizes } from '../helpers/perf.js';

const budgets = readJson(BUDGETS, {});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const IDLE_MS = 5000;

function checkSize(actual, budget, what) {
  expect(budget, `${what}: no budget yet; run pnpm test:perf:budgets:update`).toBeDefined();
  expect(actual, `${what}: ${actual} bytes against a budget of ${budget} (+3 %)`).toBeLessThanOrEqual(Math.floor(budget * SIZE_GROWTH));
}

test('bundle: gzipped JS and CSS from vite build', async () => {
  const size = bundleSizes();
  test.info().annotations.push({ type: 'bundle', description: JSON.stringify(size) });
  if (UPDATING) return writeJsonAt(BUDGETS, ['bundle'], { jsGzip: size.js, cssGzip: size.css, chunks: size.chunks });
  checkSize(size.js, budgets.bundle?.jsGzip, 'JS gzip');
  for (const [name, gz] of Object.entries(size.chunks)) checkSize(gz, budgets.bundle?.chunks?.[name], `${name} gzip`);
  checkSize(size.css, budgets.bundle?.cssGzip, 'CSS gzip');
});

for (const city of CITIES) {
  test(`bytes downloaded by ${city}`, async ({ page }) => {
    await page.addInitScript(() => performance.setResourceTimingBufferSize(5000));
    await boot(page, city);
    const bytes = await page.evaluate(() => {
      const ready = performance.getEntriesByName('skyline-ready')[0].startTime;
      const nav = performance.getEntriesByType('navigation')[0];
      const res = performance.getEntriesByType('resource');
      const sum = (list) => list.reduce((a, r) => a + r.encodedBodySize, 0);
      // everything requested before the app was ready (the city, its models, the code), then the extras
      return { beforeReady: nav.encodedBodySize + sum(res.filter((r) => r.startTime < ready)), total: nav.encodedBodySize + sum(res),
        requests: res.length + 1 };
    });
    test.info().annotations.push({ type: 'bytes', description: JSON.stringify(bytes) });
    if (UPDATING) return writeJsonAt(BUDGETS, ['bytes', city], bytes);
    checkSize(bytes.beforeReady, budgets.bytes?.[city]?.beforeReady, `${city} bytes before ready`);
    checkSize(bytes.total, budgets.bytes?.[city]?.total, `${city} bytes in all`);
  });
}

for (const scene of SCENES) {
  test(`scene ${sceneName(scene)}: draw counts and render on demand`, async ({ page }) => {
    test.setTimeout(300_000); // a Las Vegas night scene on SwiftShader passed the default two minutes under load
    // the level chosen in the address, not 'auto': on a busy machine the fill-rate benchmark settles on Low half a
    // second after the page is ready, and Low has other programs and textures than High (28 and 35 for 20 and 39 on
    // lv-strat-day): 8 to 14 of 30 runs differed from the record by that alone (26 Nov 2026). In the address and not
    // by quality.set() after the boot: a change of level leaves the programs of the level before (8 more), so a page
    // that had already gone to Low came back to High with 29 programs for 21
    await boot(page, scene.city, 'q=high'); // src/render/setupQuality.js: ?q= chooses the level for the visit
    const renderer = await page.evaluate(() => {
      const s = window.__skyline;
      return s.backend + (/swiftshader|llvmpipe|software/i.test(s.quality.gpu || '') ? '-software' : '');
    });
    expect(await page.evaluate(() => window.__skyline.quality.level)).toBe('high');
    await stage(page, scene);
    // anything the staging asked for (shadows, then the view tiles 400 ms later) is drawn first. Wait for the loop
    // itself to say so: on a loaded machine a software frame takes seconds, and a fixed sleep let the staged frame
    // land in the idle count
    await sleep(1000);
    await page.evaluate(() => window.__skyline.loop.settle());
    await sleep(600);
    await page.evaluate(() => window.__skyline.loop.settle());
    // the far terrain shadow finishes on its own time, and makes and frees programs and targets as it goes
    await page.evaluate(() => (window.__skyline.shadows ? window.__skyline.shadows.debug.terrainSettled() : null));
    await page.evaluate(() => window.__skyline.loop.settle());
    // the counts of one plain frame of the settled scene. Read straight after staging they were those of whichever
    // frame came last: one that redrew a cascade, or the view tiles' (1,542 calls for 286), or one from the middle of
    // the terrain shadow's march (26 programs and 35 textures for 20 and 39): 8 of 30 runs differed (26 Nov 2026)
    // The commonest of five such frames: about one plain frame in thirty carries one more one-triangle pass (143
    // calls for 142 on slc-aerial-day, in 3 pages of 4; not a cascade, not the terrain shadow, no new texture), which
    // made one read in thirty differ. Which pass that is, is with the atmosphere's open items.
    const info = await page.evaluate(async () => {
      const s = window.__skyline;
      const frame = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const seen = new Map();
      for (let i = 0; i < 5; i++) {
        s.invalidate();
        await frame();
        await s.loop.settle();
        const key = JSON.stringify(s.perf.info());
        seen.set(key, (seen.get(key) || 0) + 1);
      }
      return JSON.parse([...seen].sort((a, b) => b[1] - a[1])[0][0]);
    });
    // held still, nothing may render
    const f0 = await page.evaluate(() => window.__skyline.perf.frames());
    await sleep(IDLE_MS);
    const idleFrozen = (await page.evaluate(() => window.__skyline.perf.frames())) - f0;
    // with the show clocks running, frames are asked for only while something animates in view (at most 30 a second)
    await page.evaluate(() => window.__skyline.attractions.freeze(null));
    await sleep(500);
    // the frame that un-freezing asks for is drawn before counting (when nothing animates, the loop goes idle again)
    if (!(await page.evaluate(() => window.__skyline.attractions.animating()))) await page.evaluate(() => window.__skyline.loop.settle());
    // the five seconds timed in the page, not by a sleep here between two calls into it: on a busy machine those
    // calls took up to a second, and 30 frames a second over six seconds read as 167 to 182 frames against 152
    // (3 runs of 30 at a load of 31 to 37; a trace in the page showed 151 frames in 5 s every time, 26 Nov 2026)
    const { live, animating } = await page.evaluate((ms) => new Promise((done) => {
      const s = window.__skyline, f0 = s.perf.frames(), t0 = performance.now();
      const tick = () => (performance.now() - t0 < ms ? requestAnimationFrame(tick) : done({ live: s.perf.frames() - f0, animating: s.attractions.animating() }));
      requestAnimationFrame(tick);
    }), IDLE_MS);
    const measured = { info, idleFrozen, animatingInView: animating };
    test.info().annotations.push({ type: 'scene', description: JSON.stringify({ ...measured, live }) });
    // by renderer: a software rasterizer draws fewer shadow cascades and a coarser far terrain shadow than a GPU
    // (src/render/shadows.js), so its counts are its own. 'webgl2-software' is what CI runs
    if (UPDATING) return writeJsonAt(BUDGETS, ['scenes', renderer, sceneName(scene)], measured);
    const budget = budgets.scenes?.[renderer]?.[sceneName(scene)];
    expect(budget, `no budget yet for ${renderer}; run pnpm test:perf:budgets:update (software) or test:perf:budgets:update:gpu`).toBeDefined();
    // soft: a budget of an older build still fails the test, and the render-on-demand checks below still run
    expect.soft(info, 'the draw counts against the budget').toEqual(budget.info);
    expect(idleFrozen).toBe(0);
    expect(animating).toBe(budget.animatingInView);
    if (!animating) expect(live).toBe(0);
    else expect(live).toBeLessThanOrEqual(Math.ceil((IDLE_MS / 1000) * 30) + 2);
  });
}

// T1.9 (plan 01, phase 1): the frame loop's tiers, counted in the app. The clock state paused renders nothing;
// the clock at 1x renders twice a second (ambient), not every frame. A small window, so a software frame is quick.
test('frame loop tiers: clock paused renders nothing, the clock at 1x twice a second', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 200 });
  await boot(page, 'slc');
  await page.evaluate(() => {
    const s = window.__skyline;
    s.attractions.freeze(47);
    s.setView('aerial');
    s.env.enterClock();
    s.clock.setLocal({ year: 2026, month: 6, day: 21, hour: 12, minute: 0 });
  });
  // let the frames that entering the clock state asked for (the scene, the view tiles 400 ms later) be drawn
  await sleep(1000);
  await page.evaluate(() => window.__skyline.loop.settle());
  await sleep(600);
  await page.evaluate(() => window.__skyline.loop.settle());
  // frames rendered, and animation-frame ticks, over `ms` (on a loaded machine a software frame can take longer
  // than the 500 ms between ambient frames; then every tick renders, and the count says nothing about the tier)
  // (the animation frames' times are kept: on a software rasterizer they come irregularly, and the lower bound below
  // is counted from them)
  const count = (ms) => page.evaluate((ms) => new Promise((done) => {
    const s = window.__skyline, f0 = s.perf.frames(), t0 = performance.now();
    const times = [];
    const tick = (t) => { times.push(Math.round(t)); if (performance.now() - t0 < ms) requestAnimationFrame(tick); else done({ frames: s.perf.frames() - f0, ticks: times.length, times }); };
    requestAnimationFrame(tick);
  }), ms);
  const paused = await count(IDLE_MS);
  await page.evaluate(() => { window.__skyline.clock.setRate(1); window.__skyline.clock.play(); });
  await sleep(600);
  const playing = await count(IDLE_MS);
  const tier = await page.evaluate(() => window.__skyline.loop.tier);
  test.info().annotations.push({ type: 'tiers', description: JSON.stringify({ paused, playing, tier }) });
  expect(paused.frames).toBe(0);
  expect(tier).toBe('ambient');
  expect(playing.frames).toBeLessThanOrEqual(12); // at most 2 a second over 5 s, give or take one at each end
  // and it does render while the clock runs. The loop's next frame is due at most 500 ms after its last one
  // (src/render/frameLoop.js), so between any two animation frames more than 500 ms apart there is at least one
  // rendered frame. Picking such frames greedily from the first gives a lower bound that holds on a steady cadence
  // (about ten in 5 s) and when frames come slowly and irregularly (a software frame on a loaded machine: there an
  // animation frame soon after a slow one renders nothing, and counting every slow tick as a frame was wrong: 3
  // frames in 6 ticks, once, at load 13 to 29); give or take one at the start
  let last = playing.times[0], spaced = 0;
  for (const t of playing.times.slice(1)) if (t - last > 502) { spaced++; last = t; }
  test.info().annotations.push({ type: 'animation frames more than 500 ms apart', description: String(spaced) });
  expect(playing.frames).toBeGreaterThanOrEqual(Math.max(1, Math.min(8, spaced - 1)));
});
