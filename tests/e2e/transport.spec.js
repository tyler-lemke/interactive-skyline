// T1.8: the transport bar and the built-in test journey (plan 01, sections 4.3 and 11.3).
import { test, expect } from '@playwright/test';
import { frames } from '../helpers/app.js';

const CITY = 'slc';
async function bootJourney(page, extra = '') {
  await page.goto(`/?city=${CITY}&journey=test${extra}`);
  await page.waitForFunction(() => window.__skyline && window.__skyline.attractions, null, { timeout: 90_000 });
  await page.evaluate(() => window.__skyline.attractions.ready);
}
const read = (page) => page.evaluate(() => {
  const s = window.__skyline, h = s.timeline.active;
  return { t: s.clock.timeMs, progress: h && h.progressS, start: h && h.startMs, sunAz: s.env.state.sun.azDeg, sunAlt: s.env.state.sun.altDeg,
    cam: s.camera.position.toArray(), mode: s.env.mode };
});

test.describe('transport and the test journey', () => {
  test.describe.configure({ timeout: 300_000 });

  test('hidden outside journeys; shown, last in the dock, during one', async ({ page }) => {
    await page.goto(`/?city=${CITY}`);
    await page.waitForFunction(() => window.__skyline && window.__skyline.attractions);
    await expect(page.locator('#transport')).toBeHidden();
    await bootJourney(page);
    await expect(page.locator('#transport')).toBeVisible();
    await expect(page.locator('#transport .label')).toHaveText('Test journey');
    expect(await page.evaluate(() => document.getElementById('dock').lastElementChild.id)).toBe('transport');
    await expect(page.locator('#transport-slot')).toBeHidden();
    await page.evaluate(() => window.__skyline.transport.slotAbove.append(document.createElement('div')));
    await expect(page.locator('#transport-slot')).toBeAttached();
    expect(await page.evaluate(() => document.getElementById('transport-slot').hidden)).toBe(false);
  });

  test('scrubbing the journey moves the clock and the Sun (and the camera)', async ({ page }) => {
    await bootJourney(page);
    await page.evaluate(() => window.__skyline.timeline.active.setTimeOfDay(10, 0));
    await frames(page, 3);
    const a = await read(page);
    const box = await page.locator('#transport .scrub').boundingBox();
    await page.mouse.click(box.x + box.width * 0.9, box.y + box.height / 2);
    await frames(page, 3);
    const b = await read(page);
    expect(b.mode).toBe('clock');
    expect(b.progress - a.progress).toBeGreaterThan(60);
    expect(b.t - a.t).toBeCloseTo((b.progress - a.progress) * 1000, -1);
    expect(b.start).toBe(a.start);
    expect(b.sunAz).not.toBe(a.sunAz);
    expect(Math.hypot(b.cam[0] - a.cam[0], b.cam[2] - a.cam[2])).toBeGreaterThan(1000);
  });

  test('"Depart at" moves the Sun and not the camera', async ({ page }) => {
    await bootJourney(page);
    await page.evaluate(() => window.__skyline.timeline.active.seek(40));
    await frames(page, 3);
    const a = await read(page);
    const local = await page.evaluate(() => window.__skyline.clock.local());
    const pad = (n) => String(n).padStart(2, '0');
    await page.locator('#transport .depart input').fill(`${local.year}-${pad(local.month)}-${pad(local.day)}T06:30`);
    await page.locator('#transport .depart input').dispatchEvent('change');
    await frames(page, 3);
    const b = await read(page);
    expect(b.progress).toBeCloseTo(a.progress, 6);
    expect(b.start).not.toBe(a.start);
    expect(Math.abs(b.sunAlt - a.sunAlt) + Math.abs(b.sunAz - a.sunAz)).toBeGreaterThan(1);
    expect(b.cam.map((v, i) => Math.abs(v - a.cam[i])).every((d) => d < 0.01)).toBe(true);
  });

  test('frozen-sky holds the clock while the journey runs', async ({ page }) => {
    await bootJourney(page);
    const r = await page.evaluate(async () => {
      const s = window.__skyline, raf = () => new Promise((d) => requestAnimationFrame(d));
      const j = s.timeline.active.journey;
      s.clock.play();
      const h = s.timeline.begin(j, { coupling: 'frozen-sky' });
      // wait for rendered frames, not wall time: a software frame under load can take more than a second
      await raf(); await raf();
      const t0 = s.clock.timeMs, p0 = h.progressS, f0 = s.perf.frames(), w0 = performance.now();
      // the interval before each rendered frame, capped at the second a frame's step is capped at: what the progress
      // should add up to. On a software rasterizer the frames come in bursts (three animation frames within 50 ms, then
      // seconds while the rasterizer catches up), so "the time six frames took" is not six steps: two capped seconds
      // and four of a few hundredths (2.07 s of progress in 20 s of wall time, 28 November 2026)
      let last = w0, seen = f0, steps = 0;
      while (s.perf.frames() - f0 < 6) {
        await raf();
        const f = s.perf.frames();
        if (f !== seen) { const now = performance.now(); steps += Math.min((now - last) / 1000, 1); last = now; seen = f; }
      }
      return { dt: s.clock.timeMs - t0, dp: h.progressS - p0, wall: (performance.now() - w0) / 1000, steps, playing: s.clock.playing };
    });
    expect(r.dt).toBe(0);
    expect(r.playing).toBe(false);
    // progress runs on wall time, each frame's step capped at a second: at least half the capped intervals between the
    // frames rendered (they are measured a little apart from the loop's own), and never more than the wall time
    expect(r.dp).toBeGreaterThan(r.steps * 0.5);
    expect(r.dp).toBeGreaterThan(0.05);
    expect(r.dp).toBeLessThanOrEqual(r.wall + 0.1);
  });

  test('play, speed and Now', async ({ page }) => {
    await bootJourney(page);
    await page.locator('#transport .speed').selectOption('4');
    await page.locator('#transport .play').click();
    let r = await page.evaluate(() => ({ playing: window.__skyline.clock.playing, rate: window.__skyline.clock.rate }));
    expect(r).toEqual({ playing: true, rate: 4 });
    // Space pauses and resumes at the journey's speed, not at 1x
    await page.evaluate(() => document.activeElement && document.activeElement.blur());
    await page.keyboard.press('Space');
    expect(await page.evaluate(() => window.__skyline.clock.playing)).toBe(false);
    await page.keyboard.press('Space');
    r = await page.evaluate(() => ({ playing: window.__skyline.clock.playing, rate: window.__skyline.clock.rate }));
    expect(r).toEqual({ playing: true, rate: 4 });
    await page.locator('#transport .play').click();
    await page.evaluate(() => window.__skyline.timeline.active.seek(30));
    await page.locator('#transport .now').click();
    r = await page.evaluate(() => {
      const s = window.__skyline, h = s.timeline.active;
      return { live: s.clock.live, drift: Math.abs(h.startMs + h.progressS * 1000 - Date.now()), progress: h.progressS };
    });
    expect(r.live).toBe(true);
    expect(r.progress).toBeGreaterThanOrEqual(30);
    expect(r.drift).toBeLessThan(30000);
  });
});
