// T1.3, T1.4 and T1.6: the legacy sky driven by the clock (plan 01, phase 1).
import { test, expect } from '@playwright/test';
import { CITIES, boot, frames, views, stage, SHOW_TIME } from '../helpers/app.js';

/** The instant each city's Sun stands where its pinned day puts it (data/cities.json pinnedSun, decision 37). */
const CLASSIC = {
  lv: Date.UTC(2026, 2, 31, 16, 12, 20), // 110.09, 31.90 (until decision 37 the afternoon at 245, 32)
  slc: Date.UTC(2026, 3, 26, 15, 28), // 99.83, 32.00
};

/** Put the app into the clock state at `timeMs` on `view`, with the show clocks held, everything redrawn. */
async function stageClock(page, { view, timeMs }) {
  await page.evaluate(({ view, timeMs, show }) => {
    const s = window.__skyline;
    s.attractions.freeze(show);
    s.setView(view);
    s.env.enterClock();
    s.clock.set(timeMs);
    s.renderer.shadowMap.needsUpdate = true;
    s.invalidate();
  }, { view, timeMs, show: SHOW_TIME });
  await frames(page, 4);
  await page.waitForFunction(() => getComputedStyle(document.getElementById('loading')).opacity === '0');
  await page.evaluate(() => { window.__skyline.renderer.shadowMap.needsUpdate = true; window.__skyline.invalidate(); });
  await frames(page, 3);
  // phase 2: the automatic exposure has metered the scene and stopped adapting
  await page.waitForFunction(() => { const l = window.__skyline.look; return !l || l.exposure.state.settled; }, null, { timeout: 600_000 });
  // and the view tiles have been drawn again for this moment: 400 ms after the seek (src/app/sim.js). A page
  // screenshot taken before that had the tiles of the moment before (3 % of the picture against a 1 % limit, once)
  await page.evaluate(() => window.__skyline.loop.settle());
  await frames(page, 2);
}

for (const city of CITIES) {
  test.describe(`sky light ${city}`, () => {
    // software rendering redraws the 4096-pixel shadow map slowly, and these tests draw many frames
    test.describe.configure({ timeout: 900_000 });
    test.beforeEach(async ({ page }) => { await boot(page, city); });

    test('T1.3: the key light points at the Sun of the ephemeris, within 0.01 deg, at two times', async ({ page }) => {
      for (const hour of [9.5, 15.25]) {
        const t = await page.evaluate((hour) => {
          const s = window.__skyline;
          s.env.enterClock();
          s.clock.setLocal({ year: 2026, month: 7, day: 14, hour: Math.floor(hour), minute: (hour % 1) * 60 });
          return s.clock.timeMs;
        }, hour);
        await frames(page, 3);
        const err = await page.evaluate((t) => {
          const s = window.__skyline, d = s.sun.position.clone().sub(s.sun.target.position).normalize();
          const angle = (Math.acos(Math.min(1, d.dot(s.env.ephemeris.at(t).sun.dir))) * 180) / Math.PI;
          return { angle, body: s.env.state.key.body, intensity: s.sun.intensity };
        }, t);
        expect(err.body).toBe('sun');
        expect(err.angle).toBeLessThan(0.01);
        expect(err.intensity).toBeGreaterThan(0);
      }
    });

    test('T1.3: no key light between sunset and the Sun 6 deg down; the Moon after that when it is up', async ({ page }) => {
      await page.evaluate(() => {
        const s = window.__skyline;
        s.env.enterClock();
        s.clock.set(s.env.ephemeris.timeOfSunAltitude(-3, Date.UTC(2026, 6, 14, 12), 'setting'));
      });
      await frames(page, 3);
      const r = await page.evaluate(() => ({ body: window.__skyline.env.state.key.body, intensity: window.__skyline.sun.intensity }));
      expect(r).toEqual({ body: 'none', intensity: 0 });
      // 29 July 2026 is a full Moon: at 11:30 pm the Sun is far down and the Moon well up
      await page.evaluate(() => window.__skyline.clock.setLocal({ year: 2026, month: 7, day: 29, hour: 23, minute: 30 }));
      await frames(page, 3);
      const m = await page.evaluate(() => {
        const s = window.__skyline, d = s.sun.position.clone().sub(s.sun.target.position).normalize();
        return { body: s.env.state.key.body, moonUp: s.env.state.moon.altDeg > 2, angle: (Math.acos(Math.min(1, d.dot(s.env.state.moon.dir))) * 180) / Math.PI,
          intensity: s.sun.intensity };
      });
      expect(m.moonUp).toBe(true);
      expect(m.body).toBe('moon');
      expect(m.angle).toBeLessThan(0.01);
      expect(m.intensity).toBeGreaterThan(0);
    });

    test('T1.3: a scrub re-renders the shadow map at most once per 0.1 deg of solar motion', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 200 });
      const r = await page.evaluate(async () => {
        const s = window.__skyline, raf = () => new Promise((done) => requestAnimationFrame(done));
        s.env.enterClock();
        s.clock.setLocal({ year: 2026, month: 7, day: 14, hour: 10, minute: 0 });
        for (let i = 0; i < 5; i++) await raf();
        const t0 = s.clock.timeMs, n = 48, step = 12000; // 9.6 minutes in 48 frames: about 0.05 deg a frame
        // the view tiles held, as a hand on the scrubber holds them (window.__skyline.tiles): on a software rasterizer
        // the page idles seconds between frames and their redraw after every step drew the shadows again (48 for 24)
        s.tiles.hold(true);
        const shadows0 = s.perf.shadowRenders(), frames0 = s.perf.frames();
        let motion = 0, prev = s.env.ephemeris.at(t0).sun.dir;
        for (let i = 1; i <= n; i++) {
          s.clock.set(t0 + i * step);
          await raf();
          const d = s.env.ephemeris.at(t0 + i * step).sun.dir;
          motion += (Math.acos(Math.min(1, d.dot(prev))) * 180) / Math.PI;
          prev = d;
        }
        await raf(); await raf();
        const out = { shadows: s.perf.shadowRenders() - shadows0, frames: s.perf.frames() - frames0, motion };
        s.tiles.hold(false);
        return out;
      });
      test.info().annotations.push({ type: 'scrub', description: JSON.stringify(r) });
      expect(r.frames).toBeGreaterThanOrEqual(44); // the scrub did render (about one frame per step)
      expect(r.shadows).toBeGreaterThan(0);
      expect(r.shadows).toBeLessThanOrEqual(Math.ceil(r.motion / 0.1) + 1);
      expect(r.shadows).toBeLessThan(r.frames * 0.75);
    });

    test('T1.4: a 400-frame dusk scrub has no step: mean luminance moves less than 3 % a frame', async ({ page }) => {
      // one city is enough for the look (it is the same code); a software frame of Las Vegas takes seconds
      test.skip(city !== 'slc', 'run in Salt Lake City');
      test.setTimeout(2_400_000);
      await page.setViewportSize({ width: 320, height: 200 }); // the same scene, read back faster
      await page.evaluate((view) => { window.__skyline.attractions.freeze(47); window.__skyline.setView(view); }, views(city)[0]);
      await frames(page, 3);
      const r = await page.evaluate(async () => {
        const s = window.__skyline, raf = () => new Promise((done) => requestAnimationFrame(done));
        const day = Date.UTC(2026, 6, 14, 12);
        const from = s.env.ephemeris.timeOfSunAltitude(10, day, 'setting'), to = s.env.ephemeris.timeOfSunAltitude(-18, day, 'setting');
        s.env.enterClock();
        // the night's data first (the city's lights, the ground's fine map, the sky glow): they land from workers at any
        // moment and then come in over more than a frame, and on a busy machine the map landed in the middle of the
        // scrub (7.7 % at frame 245, 26 November 2026). This test is about the light as the Sun goes down; the
        // arrivals have their own (night.spec.js, "what lands at night comes in, it does not step")
        s.clock.set(to);
        if (s.night) await s.night.ready();
        s.clock.set(from);
        await s.loop.settle();
        // the frame as drawn, through the app's capture (both backends: WebGPU has no gl.readPixels, and neither backend
        // keeps its drawing buffer)
        const mean = async () => {
          const bmp = await createImageBitmap(await s.capture());
          const g = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
          g.drawImage(bmp, 0, 0);
          const px = g.getImageData(0, 0, bmp.width, bmp.height).data;
          let sum = 0;
          for (let i = 0; i < px.length; i += 4) sum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
          return sum / (px.length / 4);
        };
        const lum = [], missed = [];
        // a 400-frame scrub, as T1.4 asks; on a software rasterizer frames 150 to 250 of it, at the same spacing (the Sun
        // from about -2 to -9 degrees, where the steps were: the multiple-scattering table's texels and the key light's
        // node; the plan's phase 4 fourth pass): the whole scrub, a frame and a capture each, ran past 40 minutes
        const [i0, i1] = s.perf.gpu().software ? [150, 250] : [0, 400];
        for (let i = i0; i <= i1; i++) {
          const f0 = s.perf.frames();
          s.clock.set(from + ((to - from) * i) / 400);
          await raf();
          if (s.perf.frames() === f0) await raf();
          if (s.perf.frames() === f0) missed.push(i);
          lum.push(await mean());
        }
        let worst = 0, at = 0;
        for (let i = 1; i < lum.length; i++) {
          const step = Math.abs(lum[i] - lum[i - 1]) / Math.max(lum[i - 1], 1);
          if (step > worst) { worst = step; at = i; }
        }
        return { worst, at: at + i0, first: lum[0], last: lum[lum.length - 1], missed: missed.length, frames: [i0, i1] };
      });
      test.info().annotations.push({ type: 'dusk', description: JSON.stringify(r) });
      expect(r.missed).toBe(0);
      expect(r.last).toBeLessThan(r.first * 0.6); // it did get dark
      expect(r.worst, `largest step at frame ${r.at}`).toBeLessThan(0.03);
    });

    test('T1.6: the Moon\'s lit fraction on screen matches phaseFraction within 0.05 at four phases', async ({ page }) => {
      // the disc measured without the bloom's glare round it (plan 01, section 7.3: the halo of an over-exposed Moon,
      // drawn since the bloom's level changes were fixed in Fly's merge; it counted as lit sky)
      await page.evaluate(() => { const s = window.__skyline; s.setView('aerial'); if (s.pipeline && !s.pipeline.legacy) s.pipeline.configure({ bloom: 0 }); });
      const results = [];
      for (const date of [[2026, 7, 18], [2026, 7, 21], [2026, 7, 25], [2026, 7, 29]]) {
        await page.evaluate(([y, m, d]) => {
          const s = window.__skyline;
          s.env.enterClock();
          // the moment that day the Moon stands highest with the Sun down (or simply highest)
          s.clock.setLocal({ year: y, month: m, day: d, hour: 0, minute: 0 });
          const start = s.clock.timeMs;
          let best = null;
          for (let k = 0; k < 24 * 4; k++) {
            const t = start + k * 900000, c = s.env.ephemeris.at(t);
            const score = c.moon.altDeg + (c.sun.altDeg < -6 ? 90 : 0);
            if (!best || score > best.score) best = { t, score };
          }
          s.clock.set(best.t);
        }, date);
        await frames(page, 3);
        const r = await page.evaluate(async () => {
          const s = window.__skyline, cam = s.camera, st = s.env.state, saved = { fov: cam.fov, q: cam.quaternion.clone() };
          // aimed again before every read: an await lets the app's frames run, and the controls put the camera back
          const aim = () => {
            cam.fov = 1.6;
            cam.updateProjectionMatrix();
            cam.lookAt(cam.position.clone().add(st.moon.dir));
            cam.updateMatrixWorld(true);
          };
          // the frame as drawn, through the app's capture (both backends: WebGPU has no gl.readPixels)
          const read = async () => {
            aim();
            const bmp = await createImageBitmap(await s.capture());
            const g = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
            g.drawImage(bmp, 0, 0);
            return g.getImageData(0, 0, bmp.width, bmp.height).data;
          };
          // the Moon lit as it is, lit from the eye (the whole disc), and gone. The classic renderer draws it as a mesh
          // ('moon disc'); the atmosphere draws it in the sky (src/sky/atmosphere/skyNode.js: lit by the Sun's direction
          // seen from the Moon, moonLight, at moonRadiance), whose uniforms the look sets at frame step 44, not in a draw
          const atm = s.atmosphere, S = atm ? atm.sky : null, moon = S ? null : s.scene.getObjectByName('moon disc');
          const light = S ? S.moonLight.value.clone() : moon.material.uniforms.lightDir.value.clone();
          const lit = await read();
          if (S) S.moonLight.value.copy(S.moonTrue.value).negate();
          else moon.material.uniforms.lightDir.value.copy(st.moon.dir).negate();
          const full = await read();
          let radiance = null;
          if (S) { S.moonLight.value.copy(light); radiance = S.moonRadiance.value.clone(); S.moonRadiance.value.setRGB(0, 0, 0); }
          else { moon.material.uniforms.lightDir.value.copy(light); moon.visible = false; }
          const none = await read();
          if (S) S.moonRadiance.value.copy(radiance); else moon.visible = true;
          let nLit = 0, nFull = 0;
          for (let i = 0; i < none.length; i += 4) {
            const d = (a) => Math.max(a[i] - none[i], a[i + 1] - none[i + 1], a[i + 2] - none[i + 2]);
            if (d(lit) > 20) nLit++;
            if (d(full) > 20) nFull++;
          }
          cam.fov = saved.fov;
          cam.quaternion.copy(saved.q);
          cam.updateProjectionMatrix();
          s.invalidate();
          return { measured: nLit / nFull, expected: st.moon.phaseFraction, discPx: nFull, alt: st.moon.altDeg };
        });
        results.push(r);
      }
      test.info().annotations.push({ type: 'moon', description: JSON.stringify(results) });
      for (const r of results) {
        expect(r.alt).toBeGreaterThan(5);
        expect(r.discPx).toBeGreaterThan(5000);
        expect(Math.abs(r.measured - r.expected)).toBeLessThan(0.05);
      }
      // the four cover a crescent to a full Moon
      expect(results[0].expected).toBeLessThan(0.4);
      expect(results[3].expected).toBeGreaterThan(0.95);
    });

    // The clock state at the pinned look's own moment draws the pinned look. On the software rasterizer, where the
    // goldens are recorded, that is a comparison with the golden. On a GPU the golden is another renderer's picture:
    // SwiftShader draws fewer shadow cascades and a coarser far terrain shadow (src/render/shadows.js), which alone is
    // 1 to 2 % of the pixels (slc-aerial-day 1.09 % against 1 %, lv-aerial-night 2.06 % against 2 %, 26 Nov 2026). So
    // there the two states are drawn in the same page and compared with each other, the canvas only.
    async function matchesPinned(page, { view, look, timeMs, limit }) {
      if (test.info().project.name === 'webgl2-software') {
        await stageClock(page, { view, timeMs });
        await expect(page).toHaveScreenshot(`${city}-${view}-${look}.png`, { maxDiffPixelRatio: limit });
        return;
      }
      await stage(page, { view, look });
      await page.evaluate(() => { globalThis.__pinned = null; });
      const keep = () => page.evaluate(async () => {
        const s = window.__skyline;
        await s.loop.settle();
        const bmp = await createImageBitmap(await s.capture());
        const c = Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height });
        const g = c.getContext('2d');
        g.drawImage(bmp, 0, 0);
        const now = g.getImageData(0, 0, c.width, c.height).data;
        const was = globalThis.__pinned;
        globalThis.__pinned = now;
        if (!was) return null;
        // share of pixels that differ, by the measure the golden comparison uses (pixelmatch's YIQ distance at its
        // threshold of 0.2), so the limits mean what they meant against the goldens
        const LIMIT = 35215 * 0.2 * 0.2;
        let off = 0;
        for (let i = 0; i < now.length; i += 4) {
          const r = now[i] - was[i], g2 = now[i + 1] - was[i + 1], b = now[i + 2] - was[i + 2];
          const y = r * 0.29889531 + g2 * 0.58662247 + b * 0.11448223;
          const ii = r * 0.59597799 - g2 * 0.2741761 - b * 0.32180189;
          const q = r * 0.21147017 - g2 * 0.52261711 + b * 0.31114694;
          if (0.5053 * y * y + 0.299 * ii * ii + 0.1957 * q * q > LIMIT) off++;
        }
        return off / (now.length / 4);
      });
      expect(await keep()).toBe(null);
      await stageClock(page, { view, timeMs });
      const share = await keep();
      test.info().annotations.push({ type: 'pinned against clock', description: JSON.stringify({ view, look, share }) });
      expect(share, `${view} ${look}: the clock state against the pinned look, share of pixels that differ`).toBeLessThan(limit);
    }

    for (const view of views(city)) {
      test(`T1.4: the reference night in the clock state matches the ${view} night golden within 2 %`, async ({ page }) => {
        await matchesPinned(page, { view, look: 'night', timeMs: Date.UTC(2026, 2, 19, 5, 0), limit: 0.02 });
      });
    }

    for (const view of views(city)) {
      test(`T1.3: the classic afternoon in the clock state matches the ${view} day golden within 1 %`, async ({ page }) => {
        await matchesPinned(page, { view, look: 'day', timeMs: CLASSIC[city], limit: 0.01 });
      });
    }
  });
}
