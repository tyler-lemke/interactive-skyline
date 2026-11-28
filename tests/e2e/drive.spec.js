// Drive mode on real data: I-15 north from Primm (route i15n). Each test shares one page, because a
// SwiftShader load takes over half a minute and a drive frame several seconds; see tests/helpers/drive.js
// for how frames are made deterministic. Goldens are the canvas only. The default moment (moment.js) changes its
// clock time from day to day, but the canvas depends only on the look it picks, which it keeps. These tests judge
// the road and the sight lines, so they ask for the clean camera (no car); the cabin has drive-cabin.spec.js.
import { test, expect } from '@playwright/test';
import { openCity, openAt, captureCanvas, expectGolden, watchConsole, keepPixels, pixelsDiffer, DRIVE_TIMEOUT } from '../helpers/drive.js';
import { SHOW_TIME } from '../helpers/app.js';

const ROUTE = 'i15n';
const STRAT = 'w135457469';
const SPHERE = 'w976405284';
const MPH70 = 70 * 0.44704; // 31.29 m/s

test.describe.configure({ timeout: DRIVE_TIMEOUT });

// The goldens' moments, fixed: the default moment (src/drive/moment.js, the reveal with the Sun 3 degrees down) on
// 21 November 2026, as it gives them at each place. The default itself follows the day the test runs on (Date.now()), so
// a golden left to it changed with the date.
const AT = {
  km5: Date.parse('2026-11-22T00:24:17Z'), // the Sun 0.56 degrees up: day
  km33: Date.parse('2026-11-22T00:39:12Z'), // 2.03 down
  km35: Date.parse('2026-11-22T00:40:16Z'), // 2.23 down: night
  reveal: Date.parse('2026-11-22T00:45:16Z'), // 3.16 down: the Strat at its sunset
  km62: Date.parse('2026-11-22T00:55:29Z'), // 5.1 down
};
const drive = (page, fn, arg) => page.evaluate(fn, arg);
/** Seek, wait until the frame is settled and drawn, and return the pose. */
const seekSettled = (page, at) => drive(page, async (a) => {
  const d = window.__skyline.drive;
  d.seek(a);
  await d.whenSettled();
  return d.pose();
}, at);

test('lv drive: motion, seeking and the reveal', async ({ page }) => {
  const problems = watchConsole(page);
  await openCity(page, 'lv');
  const route = await drive(page, async (id) => {
    const d = window.__skyline.drive;
    await d.start(id, { s: 5000, view: 'clean' });
    d.pause();
    return d.route();
  }, ROUTE);
  expect(route.id).toBe(ROUTE);

  await test.step('at 70 mph the car covers 31.29 m/s', async () => {
    const { a, b } = await drive(page, () => {
      const d = window.__skyline.drive;
      d.seek({ s: 10000 });
      const a = d.pose();
      d.seek({ t: a.t + 10_000 });
      return { a, b: d.pose() };
    });
    expect(a.mph).toBeCloseTo(70, 6);
    expect((b.s - a.s) / 10).toBeGreaterThan(MPH70 * 0.99);
    expect((b.s - a.s) / 10).toBeLessThan(MPH70 * 1.01);
  });

  await test.step('seeking away and back gives the same pose', async () => {
    const [a, b] = await drive(page, () => {
      const d = window.__skyline.drive;
      d.seek({ s: 30000 });
      const a = d.pose();
      d.seek({ s: 50000 });
      d.seek({ s: 66000 });
      d.seek({ s: 30000 });
      return [a, d.pose()];
    });
    expect(b).toEqual(a);
  });

  await test.step('the same { s, t } reached two ways draws the same frame', async () => {
    const at = await seekSettled(page, { s: 2000 }).then(() => seekSettled(page, { s: 33000, t: AT.km33 }));
    const first = await captureCanvas(page);
    expectGolden(first, 'drive-km33.png');
    await seekSettled(page, { s: 60000 });
    const again = await seekSettled(page, { s: 33000, t: at.t });
    expect(again.s).toBeCloseTo(at.s, 6);
    expect((await captureCanvas(page)).equals(first)).toBe(true);
  });

  await test.step('the Strat comes into view at the reveal', async () => {
    const r = await drive(page, (id) => window.__skyline.drive.route().reveal, ROUTE);
    expect(r.target).toBe(STRAT);
    const seen = async (s) => { await seekSettled(page, { s }); return drive(page, (id) => window.__skyline.drive.visible(id), STRAT); };
    expect(await seen(r.s - 1500)).toBe(false);
    expect(await seen(r.s + 1500)).toBe(true);
  });

  expect(problems).toEqual([]);
});

test('lv drive: opened from an address, goldens, and hiding the Sphere', async ({ page }) => {
  const problems = watchConsole(page);
  await openAt(page, `city=lv&mode=drive&route=${ROUTE}&s=5000&view=clean`);
  await drive(page, async () => {
    const d = window.__skyline.drive;
    // entering ends by starting the clock once the first frame is in; pause after that
    while (!d.active() || !d.pose() || !d.pose().playing) await new Promise((r) => requestAnimationFrame(r));
    d.pause();
  });
  expect(await page.evaluate(() => new URLSearchParams(location.search).get('mode'))).toBe('drive');

  // the look the default moment gives: day at km 5, night by km 35. Not at km 33: there the Sun is 2.03 degrees down
  // and the twilight's light on the ground (272 to 282 lux, by how much haze the medium leaves aloft) is within
  // 0.14 % of Drive's night switch at 281.8 lux, so any honest change to the twilight flipped the step either way
  // (the mist capped at its layer, plan 01 decision 34, made it 282.2). Two kilometres on it is some 14 % under
  for (const [name, s, night] of [['km5', 5000, false], ['km35', 35000, true], ['reveal', 44200, true], ['km62', 62000, true]]) {
    await test.step(`golden ${name}`, async () => {
      const p = await seekSettled(page, { s, t: AT[name] });
      expect(p.night).toBe(night);
      expectGolden(await captureCanvas(page), `drive-${name}.png`);
    });
  }
  await test.step('golden km62 in the other look', async () => {
    const p = await seekSettled(page, { s: 62000, t: Date.parse('2026-11-21T21:00:00Z') });
    expect(p.night).toBe(false);
    expectGolden(await captureCanvas(page), 'drive-km62-day.png');
  });

  await test.step('a Sphere hidden on the map is gone from the drive, and back once restored', async () => {
    await drive(page, (id) => {
      const s = window.__skyline;
      s.drive.exit();
      s.select(id);
      document.querySelector('#card [data-act="hide"]').click();
    }, SPHERE);
    expect(await page.evaluate(() => window.__skyline.hiddenIds())).toEqual([SPHERE]);
    const look = await drive(page, async (id) => {
      const s = window.__skyline;
      await s.drive.start('i15n', { s: 63000, view: 'clean' });
      s.drive.pause();
      // "Zoom to" turns the head towards the building while driving: east of the road, to the right
      s.focusOn(s.tall.find((e) => e.data.id === id));
      await s.drive.whenSettled();
      return { pose: s.drive.pose(), visible: s.drive.visible(id), flying: s.flying() };
    }, SPHERE);
    expect(look.flying).toBe(false);
    expect(look.pose.yaw).toBeLessThan(-60);
    expect(look.visible).toBe(false);
    const hidden = await captureCanvas(page);
    await page.evaluate(() => document.activeElement && document.activeElement.blur());
    await page.keyboard.press('ControlOrMeta+z');
    expect(await page.evaluate(() => window.__skyline.hiddenIds())).toEqual([]);
    expect(await drive(page, async (id) => { await window.__skyline.drive.whenSettled(); return window.__skyline.drive.visible(id); }, SPHERE)).toBe(true);
    expect((await captureCanvas(page)).equals(hidden)).toBe(false);
  });

  expect(problems).toEqual([]);
});

test('lv drive: the mode switch, and leaving restores the map exactly', async ({ page }) => {
  const problems = watchConsole(page);
  await openCity(page, 'lv');
  // the level chosen, not 'auto', as in Fly's enter-exit.spec.js: on a busy machine the governor lowered the render scale
  // to 0.9 during the drive, and the map came back at 0.9 against 1 before it (every pixel: a smaller drawing buffer;
  // 6 of 8 runs at a load of 19, 27 Nov 2026). Leaving Drive now hands the map back its scale (quality.hold), and this
  // test compares the map with itself, so the governor is out of it
  await page.evaluate(() => { const q = window.__skyline.quality; q.set(q.level); });
  const scaleOf = () => page.evaluate(() => { const s = window.__skyline, c = s.renderer.domElement; return { level: s.quality.level, renderScale: s.quality.renderScale, buffer: [c.width, c.height] }; });
  // Plan 01's pinned look carries no atmospheric medium until its weather code has loaded, and the clear weather's medium
  // after (src/env/environment.js build()), which hazes the distance. Drive loads that code (it enters the clock state),
  // so load it first, as any visit to the clock state would, and compare the map with itself.
  await page.evaluate(async () => {
    const { env } = window.__skyline;
    env.enterClock();
    for (let i = 0; i < 600 && !env.state?.medium; i++) { window.__skyline.invalidate(); await new Promise((r) => setTimeout(r, 50)); }
    env.pin(false);
    window.__skyline.invalidate();
  });
  expect(await page.evaluate(() => !!window.__skyline.env.state?.medium), 'plan 01\'s weather loaded').toBe(true);
  const before = await page.evaluate(() => ({ stored: localStorage.getItem('slc-skyline-settings'), settings: { ...window.__skyline.settings } }));
  await keepPixels(page, 'map');
  const scaleBefore = await scaleOf();
  await page.getByRole('button', { name: 'Drive', exact: true }).click();
  await drive(page, async () => {
    const d = window.__skyline.drive;
    while (!d.active() || !d.pose() || !d.pose().playing) await new Promise((r) => requestAnimationFrame(r));
  });
  const inDrive = await page.evaluate(() => ({
    mode: new URLSearchParams(location.search).get('mode'), night: window.__skyline.drive.pose().night,
    theme: document.documentElement.dataset.theme, appNight: window.__skyline.env.night, nightBtn: document.getElementById('night').hidden,
    views: document.querySelector('.views').hidden, transport: !document.getElementById('drivebar').hidden,
  }));
  // The default moment starts 70 s before the reveal, in civil twilight (the sun about 3 degrees down): the drive's
  // night look. The interface's theme is plan 01's in its clock state, which Drive enters: dark once the sun is 6
  // degrees down (src/env/environment.js NIGHT_BELOW_DEG), so still light here.
  expect(inDrive).toEqual({ mode: 'drive', night: true, theme: 'light', appNight: false, nightBtn: true, views: true, transport: true });
  await page.keyboard.press(' ');
  expect(await page.evaluate(() => window.__skyline.drive.pose().playing)).toBe(false);

  await page.getByRole('button', { name: 'Map', exact: true }).click();
  const after = await page.evaluate(() => ({
    stored: localStorage.getItem('slc-skyline-settings'), settings: { ...window.__skyline.settings },
    mode: new URLSearchParams(location.search).get('mode'), active: window.__skyline.drive.active(),
    theme: document.documentElement.dataset.theme,
  }));
  expect(after).toEqual({ ...before, mode: null, active: false, theme: 'light' });
  // the map's own frame, as it was before Drive (a few pixels of SwiftShader noise allowed). Leaving Drive gives the map
  // its show clocks back running (src/drive/screens/index.js release(): attractions.freeze(null), on the first animation
  // frame after leaving), which also lets go of the hold openAt() put on them; hold them again at the same second once
  // that has happened (a visitor's map simply runs them).
  await page.evaluate(async (at) => {
    for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r));
    window.__skyline.attractions.freeze(at);
  }, SHOW_TIME);
  await keepPixels(page, 'back');
  const scaleAfter = await scaleOf();
  test.info().annotations.push({ type: 'scale (map, back)', description: JSON.stringify([scaleBefore, scaleAfter]) });
  expect(scaleAfter).toEqual(scaleBefore);
  expect(await pixelsDiffer(page, 'map', 'back')).toBeLessThan(0.002);
  expect(problems).toEqual([]);
});
