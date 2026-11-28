// T5.3: the client weather service in the app (plan 01, sections 5.4 and 6.3), with every weather request intercepted.
// Nothing weather-related loads at boot; each link of the fallback chain (function, Open-Meteo direct, preset); with the
// network blocked the app starts and shows the preset within two seconds; scrubbing across midnight UTC and into the
// next month loads ahead and never jumps.
import { test, expect } from '@playwright/test';
import { boot, WEATHER_URLS } from '../helpers/app.js';
import { routeWeather, syntheticUpstream } from '../helpers/weatherRoutes.js';
import { loadFixture } from '../helpers/weatherFixtures.js';
import { MEDIUM_STEP_MS } from '../../src/weather/medium.js';

const CITY = 'slc'; // the lighter city
const AT = '2023-02-22T12:00:00Z'; // snow in freezing fog at KSLC (tests/fixtures/weather/slc-2023-02-22.*)

/** Enter the clock state at an instant without waiting for a frame, and rebuild the state. */
const setClock = (page, iso) => page.evaluate((t) => { const s = window.__skyline; s.env.enterClock(); s.clock.set(Date.parse(t)); s.env.update(); }, iso);
const chip = (page) => page.evaluate(() => ({ chip: document.getElementById('sky-weather').value, source: document.getElementById('sky-source').textContent,
  state: document.getElementById('sky').dataset.weather }));

test.describe('weather', () => {
  test.describe.configure({ timeout: 300_000 });

  test('the pinned app fetches no weather and loads no weather code at boot', async ({ page }) => {
    const requests = [];
    page.on('request', (r) => requests.push(r.url()));
    await boot(page, CITY);
    await page.waitForTimeout(1000);
    expect(requests.filter((u) => WEATHER_URLS.test(u))).toEqual([]);
    expect(requests.filter((u) => /aerosol\.json|\/client[-.]/.test(u))).toEqual([]);
    expect(await page.evaluate(() => ({ weather: 'weather' in window.__skyline, mode: window.__skyline.env.mode,
      source: window.__skyline.env.state.weather.source.surface }))).toEqual({ weather: false, mode: 'pinned', source: 'preset' });
  });

  test('network blocked: opening #sky shows the clear preset within two seconds, and the app runs on it', async ({ page }) => {
    await boot(page, CITY); // boot() blocks every weather request
    // timed in the page, from the click to the fallback on screen (Playwright's own click waits for stable frames,
    // which take seconds each on a software rasterizer)
    await page.evaluate(() => {
      const sky = document.getElementById('sky');
      window.__fallback = new Promise((done) => {
        document.getElementById('sky-toggle').addEventListener('click', () => {
          const t0 = performance.now();
          // the animation frames between the click and the fallback: the chain runs from the frame loop
          let frames = 0;
          const count = () => { frames++; if (sky.dataset.weather !== 'unavailable') requestAnimationFrame(count); };
          requestAnimationFrame(count);
          const check = () => (sky.dataset.weather === 'unavailable' ? done({ ms: performance.now() - t0, frames, software: window.__skyline.perf.gpu().software }) : setTimeout(check, 5));
          check();
        }, { once: true });
      });
    });
    await page.locator('#sky-toggle').click();
    const fb = await page.evaluate(() => window.__fallback);
    test.info().annotations.push({ type: 'fallback', description: JSON.stringify({ ms: Math.round(fb.ms), frames: fb.frames }) });
    // within two seconds; on a software rasterizer, where a frame takes seconds, within two seconds or three animation
    // frames (78 ms in one run, 11.6 s at load 15 to 17 in another: the frames, not the chain)
    if (fb.software && fb.ms >= 2000) expect(fb.frames, 'animation frames from the click to the fallback').toBeLessThanOrEqual(3);
    else expect(fb.ms).toBeLessThan(2000);
    const c = await chip(page);
    expect(c.chip).toMatch(/^Clear · /);
    expect(c.source).toBe('Weather unavailable · showing Clear');
    await setClock(page, AT);
    expect(await page.evaluate(() => window.__skyline.env.state.weather.source.surface)).toBe('preset');
  });

  test('network hanging: #sky says it is loading at once, and the state is the preset meanwhile', async ({ page }) => {
    await routeWeather(page, { api: 'hang', direct: 'hang' });
    const t0 = Date.now();
    await boot(page, CITY, { weather: false });
    test.info().annotations.push({ type: 'ready ms', description: String(Date.now() - t0) });
    // opened in the page, and read at once (the client gives up on a silent request after six seconds)
    const state = await page.evaluate(async () => {
      document.getElementById('sky-toggle').click();
      const sky = document.getElementById('sky');
      await new Promise((r) => { const w = () => (sky.dataset.weather ? r() : setTimeout(w, 5)); w(); });
      const s = window.__skyline;
      s.env.enterClock();
      s.env.update();
      return { weather: sky.dataset.weather, source: document.getElementById('sky-source').textContent, state: s.env.state.weather.source.surface };
    });
    expect(state).toEqual({ weather: 'loading', source: 'Loading the weather…', state: 'preset' });
  });

  test('the chain, link 1: the function answers with the archive and the reports', async ({ page }) => {
    const requested = await routeWeather(page, { fixtures: loadFixture(CITY, '2023-02-22') });
    await boot(page, CITY, { weather: false });
    await setClock(page, AT);
    await page.locator('#sky-toggle').click();
    await expect(page.locator('#sky')).toHaveAttribute('data-weather', 'live');
    const c = await chip(page);
    expect(c.chip).toMatch(/^(Snow|Heavy snow|Fog) · 0\.\d+ mi · \d+ °F · /);
    expect(c.source).toMatch(/^History · Wed 22 Feb 2023 · KSLC report \d+:\d\d (AM|PM) · reanalysis · Weather data by Open-Meteo\.com$/);
    expect(requested.filter((u) => u.includes('/api/weather'))[0]).toMatch(/\/api\/weather\?city=slc&month=2023-02$/);
    expect(requested.some((u) => /open-meteo\.com/.test(u))).toBe(false); // the browser asked only the function
    await page.evaluate(() => window.__skyline.env.update());
    expect(await page.evaluate(() => window.__skyline.env.state.weather.precip.kind)).toBe('snow');
  });

  test('the chain, link 2: no function (as under vite preview): Open-Meteo from the browser, no reports', async ({ page }) => {
    const requested = await routeWeather(page, { fixtures: loadFixture(CITY, '2023-02-22'), api: 404, direct: 'ok' });
    await boot(page, CITY, { weather: false });
    await setClock(page, AT);
    await page.locator('#sky-toggle').click();
    await expect(page.locator('#sky')).toHaveAttribute('data-weather', 'live');
    expect((await chip(page)).source).toMatch(/^History · Wed 22 Feb 2023 · reanalysis · reports unavailable · Weather data by Open-Meteo\.com$/);
    expect(requested.some((u) => u.startsWith('https://archive-api.open-meteo.com/v1/archive?'))).toBe(true);
    expect(await page.evaluate(() => window.__skyline.weather.status(window.__skyline.clock.timeMs).via)).toBe('open-meteo');
  });

  test('the chain, link 3: function and Open-Meteo both down: the preset', async ({ page }) => {
    await routeWeather(page, { api: 503, direct: 'abort' });
    await boot(page, CITY, { weather: false });
    await setClock(page, AT);
    await page.locator('#sky-toggle').click();
    await expect(page.locator('#sky')).toHaveAttribute('data-weather', 'unavailable');
    expect((await chip(page)).chip).toMatch(/^Clear · /);
  });

  // A change of medium rebuilt the atmosphere's CPU reference in the frame it happened (196 to 232 ms a preset switch,
  // and with the clock moving nearly every frame). Since then the medium follows the weather in 20 s steps
  // (src/weather/medium.js MEDIUM_STEP_MS); a change with the clock playing or the slider dragged is built in a worker
  // (src/sky/atmosphere/cpu.worker.js) and lit by the previous medium's reference until it lands; a single change with
  // the clock still, as a preset switch, takes its reference in its own frame, so that frame has the new light (its time
  // is gated in perf.timing.spec.js, not here).
  test('a preset switch: its first frame has the new medium\'s light; the worker\'s reference is a frame-built one to the bit; a run of switches queues no stale builds', async ({ page }) => {
    await routeWeather(page, { fixtures: loadFixture(CITY, '2023-02-22') });
    await boot(page, CITY, { weather: false });
    await page.evaluate(() => window.__skyline.loadWeather());
    await page.waitForFunction(() => window.__skyline.weather);
    const r = await page.evaluate(async () => {
      const s = window.__skyline, a = s.atmosphere, raf = () => new Promise((d) => requestAnimationFrame(d));
      const alone = () => new Promise((d) => setTimeout(d, 600)); // further than MEDIUM_ALONE_MS from the last change
      // the light the app reads, and the same queries on a reference built here from the current parameters
      const light = (c = a.cpu) => [c.sunDirectLux(0, 30).lux, c.sunDirectLux(0, 2).lux, ...c.skyLuminance(0, [0, 0.3, 0.95], [0.5, 0.2, 0.84]), ...c.skyLuminance(0, [0.9, 0.1, 0.4], [0.99, -0.05, 0])];
      const same = (c, f) => {
        const t = (x, y) => x.data.constructor === y.data.constructor && x.data.length === y.data.length && x.data.every((v, i) => Object.is(v, y.data[i]));
        return { T: t(c.T, f.T), ms: t(c.ms, f.ms), light: light(c).every((v, i) => Object.is(v, light(f)[i])) };
      };
      s.env.enterClock(); s.clock.pause(); s.clock.set(Date.parse('2023-02-22T19:00:00Z'));
      s.env.freeze({ weather: 'clear' });
      await a.whenCpuReady(); await s.loop.settle(); await alone();
      // a switch with the clock still: built in its frame
      const sync0 = a.stats.cpuSync, posted0 = a.stats.cpuPosted;
      s.env.freeze({ weather: 'rain' });
      await raf();
      const inFrame = { built: a.stats.cpuSync - sync0, posted: a.stats.cpuPosted - posted0, pending: a.cpuPending(), ...same(a.cpu, a.buildCpuReference()) };
      await s.loop.settle(); await alone();
      // the same kind of switch through the worker: once landed, the reference is a frame-built one to the bit
      a.inFrame = false;
      const posted1 = a.stats.cpuPosted;
      s.env.freeze({ weather: 'overcast' });
      await raf();
      const before = a.cpuPending();
      await a.whenCpuReady(); await s.loop.settle();
      const worker = { posted: a.stats.cpuPosted - posted1, pendingInFirstFrame: before, ...same(a.cpu, a.buildCpuReference()) };
      a.inFrame = true;
      await alone();
      // five switches a frame apart: the first in its frame, the rest to the worker, one build at a time and the newest
      // waiting, so three at most are posted
      const posted2 = a.stats.cpuPosted;
      for (const id of ['hazy', 'dusty', 'haboob', 'cirrus', 'monsoon']) { s.env.freeze({ weather: id }); await raf(); }
      await a.whenCpuReady(); await s.loop.settle();
      return { inFrame, worker, posted: a.stats.cpuPosted - posted2, settledPending: a.cpuPending(), settled: same(a.cpu, a.buildCpuReference()) };
    });
    test.info().annotations.push({ type: 'preset switch', description: JSON.stringify(r) });
    expect(r.inFrame).toEqual({ built: 1, posted: 0, pending: false, T: true, ms: true, light: true });
    expect(r.worker).toEqual({ posted: 1, pendingInFirstFrame: true, T: true, ms: true, light: true });
    expect(r.posted).toBeLessThanOrEqual(3);
    expect(r.settledPending).toBe(false);
    expect(r.settled).toEqual({ T: true, ms: true, light: true });
  });

  // The medium in steps (src/weather/medium.js MEDIUM_STEP_MS): an hour played at 60x is one change a step, each going to
  // the worker (the clock flowing into the next step), where unstepped it changed on every frame.
  test('an hour played at 60x: the medium changes once a step, and the worker builds no more than that', async ({ page }) => {
    await routeWeather(page, { fixtures: loadFixture(CITY, '2023-02-22') });
    await boot(page, CITY, { weather: false });
    await page.evaluate(() => window.__skyline.loadWeather());
    await page.waitForFunction(() => window.__skyline.weather);
    const r = await page.evaluate(async () => {
      const s = window.__skyline, a = s.atmosphere, st = a.stats, raf = () => new Promise((d) => requestAnimationFrame(d));
      s.env.enterClock(); s.clock.pause(); s.clock.set(Date.parse('2023-02-22T18:00:00Z'));
      await a.whenCpuReady(); await s.loop.settle();
      const b = { media: st.mediumChanges, posted: st.cpuPosted, sync: st.cpuSync, landed: st.cpu }, t0 = s.clock.timeMs;
      let frames = 0;
      s.clock.setRate(60); s.clock.play();
      while (s.clock.timeMs - t0 < 3600000) { await raf(); frames++; }
      s.clock.pause();
      await a.whenCpuReady(); await s.loop.settle();
      return { frames, simMinutes: (s.clock.timeMs - t0) / 60000, media: st.mediumChanges - b.media, posted: st.cpuPosted - b.posted, sync: st.cpuSync - b.sync, landed: st.cpu - b.landed };
    });
    test.info().annotations.push({ type: 'an hour at 60x', description: JSON.stringify(r) });
    const steps = 3600000 / MEDIUM_STEP_MS;
    expect(r.media).toBeGreaterThanOrEqual(steps - 2);
    expect(r.media).toBeLessThanOrEqual(steps + 2);
    expect(r.posted).toBeLessThanOrEqual(r.media);
    expect(r.sync).toBe(0);
  });

  test('scrubbing across midnight UTC, and across a month\'s end, loads ahead and never jumps', async ({ page }) => {
    const requested = await routeWeather(page, { upstream: syntheticUpstream() });
    await boot(page, CITY, { weather: false });
    await page.evaluate(() => window.__skyline.loadWeather());
    await page.waitForFunction(() => window.__skyline.weather);
    // a minute at a time from 22:00 UTC on 30 July 2025 to 02:00 on 1 August, through the state the app reads
    const run = await page.evaluate(async () => {
      const s = window.__skyline;
      s.env.enterClock();
      const out = [];
      const start = Date.UTC(2025, 6, 30, 22), end = Date.UTC(2025, 7, 1, 2);
      s.clock.set(start);
      s.env.update();
      await new Promise((r) => { const wait = () => (s.weather.status(s.clock.timeMs).loading ? setTimeout(wait, 20) : r()); wait(); });
      for (let t = start; t <= end; t += 60000) {
        s.clock.set(t);
        s.env.update();
        const w = s.env.state.weather;
        out.push([t, w.tempC, w.source.surface]);
        await new Promise((r) => setTimeout(r, 0)); // let a fetch ahead start and land, as frames would
      }
      return out;
    });
    expect(run.length).toBe(28 * 60 + 1);
    expect(run.filter(([, , src]) => src !== 'model')).toEqual([]); // never the preset: no wait at midnight or 1 August
    let worst = 0;
    for (let i = 1; i < run.length; i++) worst = Math.max(worst, Math.abs(run[i][1] - run[i - 1][1]));
    expect(worst).toBeLessThan(0.05); // an 8-degree daily swing changes under 0.04 degrees a minute
    // (entering the clock state first asked for the live window at the clock's own time)
    const months = requested.filter((u) => u.includes('/api/weather') && u.includes('month=')).map((u) => new URL(u).searchParams.get('month'));
    expect(months).toEqual(['2025-07', '2025-08']);
  });
});
