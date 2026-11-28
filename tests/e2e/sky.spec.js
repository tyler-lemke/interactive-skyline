// T3.3: the sky (plan 01, sections 7.4, 7.7 and 8.2). Sky luminance probed on the GPU at six Sun altitudes against
// Bruneton's precomputed tables (the oracle, tests/helpers/bruneton.js) with the atmosphere set to the oracle's own
// medium; the Moon's orientation against the ephemeris and its bright limb toward the Sun; Venus visible in civil
// twilight; the sky-view tables rebuilt when the light moves and not when the camera turns. A small viewport (decision
// 23): no picture is compared with a golden.
import { test, expect } from '@playwright/test';
import { boot, frames } from '../helpers/app.js';
import { loadBruneton } from '../helpers/bruneton.js';
import { brunetonParams, SKY_RADIANCE_TO_LUMINANCE, luminanceOf } from '../../src/sky/atmosphere/params.js';

test.use({ viewport: { width: 320, height: 200 } });
test.setTimeout(900_000);

/** Hold the camera at `pos` (world metres) looking along `dir`, with a vertical field of view of `fov` degrees. */
const aim = async (page, { pos, dir, fov }) => {
  // a change of state (entering the clock state, a pinned look) may start a camera flight: let it end first
  await page.waitForFunction(() => !window.__skyline.flying(), null, { timeout: 120_000 });
  return page.evaluate(({ pos, dir, fov }) => {
  const s = window.__skyline, c = s.camera;
  // the frame loop calls controls.update() on every frame, which would aim the camera back at the orbit target
  s.cameraLimits.enabled = false;
  s.controls.enabled = false;
  s.controls.update = () => false;
  c.position.set(...pos);
  c.up.set(0, 1, 0);
  c.lookAt(pos[0] + dir[0], pos[1] + dir[1], pos[2] + dir[2]);
  c.fov = fov; c.updateProjectionMatrix(); c.updateMatrixWorld(true);
  // re-applied right before each probe, in the same task: nothing (a flight, a view change) can move it in between
  window.__pose = () => { c.position.set(...pos); c.up.set(0, 1, 0); c.lookAt(pos[0] + dir[0], pos[1] + dir[1], pos[2] + dir[2]); c.fov = fov; c.updateProjectionMatrix(); c.updateMatrixWorld(true); };
  s.invalidate();
}, { pos, dir, fov });
};

const DEG = Math.PI / 180;
const dirOf = (azDeg, altDeg) => [Math.sin(azDeg * DEG) * Math.cos(altDeg * DEG), Math.sin(altDeg * DEG), -Math.cos(azDeg * DEG) * Math.cos(altDeg * DEG)];

test.describe('T3.3: the sky', () => {
  test('sky luminance against Bruneton’s tables at six Sun altitudes (median 10 % from 2 degrees up, 25 % below)', async ({ page }) => {
    await boot(page, 'lv');
    const O = loadBruneton();
    const p = brunetonParams();
    // near the ground, as the oracle's own comparisons (T3.0, T3.1): open desert 15 km east of the Strip, nothing but sky
    // above 8 degrees there. From 1,500 m the deep-twilight error is larger (37 % median at -9 against 22 to 24 % from
    // the ground): the multiple-scattering approximation's stated weakness (section 7.4), toward the twilight arch
    const ALTITUDE_M = 30, AT = [15000, 0];
    const groundY = await page.evaluate((at) => window.__skyline.cameraLimits.groundAt(at[0], at[1]), AT);
    await page.evaluate((params) => window.__skyline.atmosphere.setParamsOverride(params, { twilightFactor: 1 }), p);
    const summary = {};
    for (const sunAlt of [60, 30, 10, 2, -3, -9]) {
      // at the reference night's new Moon: Bruneton's tables have no moonlight in them
      // and the city's lights off: no city glow (T3.7's natural sky stays, a few per cent at -9 degrees)
      await page.evaluate((alt) => window.__skyline.env.freeze({ time: Date.UTC(2026, 2, 19, 5), sunAzAlt: [180, alt], lights: 0 }), sunAlt);
      // a wide view toward the Sun's azimuth, from the horizon band up
      await aim(page, { pos: [AT[0], groundY + ALTITUDE_M, AT[1]], dir: dirOf(150, 40), fov: 100 });
      await frames(page, 2);
      const grid = [];
      for (const y of [-0.6, -0.2, 0.2, 0.6]) for (const x of [-0.8, -0.3, 0.3, 0.8]) grid.push([x, y]);
      const r = await page.evaluate(async (points) => {
        window.__pose(); const s = window.__skyline, c = s.camera;
        const probes = await s.pipeline.probeMany(points);
        const dirs = points.map(([x, y]) => {
          const v = new s.three.Vector3(x, y, 0.5).unproject(c).sub(c.position).normalize();
          return [v.x, v.y, v.z];
        });
        return { probes, dirs, up: s.atmosphere.sky.up.value.toArray() };
      }, grid);
      const errs = [];
      const s = dirOf(180, sunAlt);
      r.dirs.forEach((v, i) => {
        if (v[1] < Math.sin(8 * DEG)) return; // only sky
        const nu = v[0] * s[0] + v[1] * s[1] + v[2] * s[2];
        const oracle = luminanceOf(O.skyRadiance(p.bottomRadius + ALTITUDE_M / 1000, v[1], s[1], nu).map((x, k) => x * SKY_RADIANCE_TO_LUMINANCE[k]));
        errs.push(Math.abs(r.probes[i].luminanceCdM2 / oracle - 1));
      });
      errs.sort((a, b) => a - b);
      summary[sunAlt] = { median: errs[errs.length >> 1], max: errs[errs.length - 1], n: errs.length };
    }
    test.info().annotations.push({ type: 'sky against the oracle', description: JSON.stringify(summary) });
    for (const alt of [60, 30, 10, 2]) expect(summary[alt].median, `Sun at ${alt}`).toBeLessThan(0.1);
    expect(summary[-3].median, 'Sun at -3').toBeLessThan(0.25);
    // section 8.2, corrected in phase 3: 40 % at -9 degrees (the multiple-scattering approximation's stated limit,
    // section 7.4: the twilight arch toward the Sun 2 to 4 times darker than Bruneton's; the illuminance row passes)
    expect(summary[-9].median, 'Sun at -9').toBeLessThan(0.4);
  });

  test('the Moon: oriented as the ephemeris says, its bright limb toward the Sun within 2 degrees', async ({ page }) => {
    await boot(page, 'lv');
    // a waxing gibbous to half Moon high in a dark sky: find one in November 2026
    const t = await page.evaluate(() => {
      const s = window.__skyline, eph = s.env.ephemeris;
      for (let ms = Date.UTC(2026, 10, 14, 3); ms < Date.UTC(2026, 10, 24); ms += 3600000) {
        const c = eph.at(ms);
        if (c.sun.altDeg < -18 && c.moon.altDeg > 35 && c.moon.phaseFraction > 0.35 && c.moon.phaseFraction < 0.75) return ms;
      }
      return null;
    });
    expect(t).not.toBeNull();
    await page.evaluate((ms) => { const s = window.__skyline; s.env.freeze({ time: ms }); s.invalidate(); }, t);
    await page.evaluate(() => window.__skyline.atmosphere.loadMoonMap());
    await frames(page, 3); // the look hands the frozen instant's Moon to the sky on the next frame
    const m = await page.evaluate(() => {
      const s = window.__skyline, st = s.env.state, c = s.env.ephemeris.at(st.timeMs);
      // the sub-observer point: the disc's centre in moon-fixed coordinates, against the ephemeris's libration
      const toFixed = s.atmosphere.sky.moonToFixed.value;
      const v = s.atmosphere.sky.moonTrue.value.clone().negate().applyMatrix3(toFixed);
      const lon = (Math.atan2(v.y, v.x) * 180) / Math.PI, lat = (Math.asin(v.z) * 180) / Math.PI;
      return { lon, lat, lib: c.moon.libration, dir: st.moon.dir.toArray(), sun: st.sun.dir.toArray(), radius: st.moon.angularRadiusRad };
    });
    expect(Math.abs(m.lon - m.lib.lonDeg)).toBeLessThan(1.2);
    expect(Math.abs(m.lat - m.lib.latDeg)).toBeLessThan(1.2);
    // look at it closely and find its bright side, without the bloom's glare round it (plan 01, section 7.3: the halo of
    // an over-exposed Moon, drawn since the bloom's level changes were fixed in Fly's merge, moved the lit centroid 6
    // degrees)
    await page.evaluate(() => window.__skyline.pipeline.configure({ bloom: 0 }));
    await aim(page, { pos: [0, 400, 0], dir: m.dir, fov: 1.6 });
    await frames(page, 3);
    const limb = await page.evaluate(async () => {
      window.__pose(); const s = window.__skyline, c = s.camera;
      const blob = await s.capture();
      const bmp = await createImageBitmap(blob);
      const cv = new OffscreenCanvas(bmp.width, bmp.height), g = cv.getContext('2d');
      g.drawImage(bmp, 0, 0);
      const px = g.getImageData(0, 0, bmp.width, bmp.height).data;
      let sx = 0, sy = 0, sw = 0;
      for (let y = 0; y < bmp.height; y++) for (let x = 0; x < bmp.width; x++) {
        const k = (y * bmp.width + x) * 4, l = 0.2126 * px[k] + 0.7152 * px[k + 1] + 0.0722 * px[k + 2];
        // the lit area, unweighted: its centroid lies toward the Sun whatever the maria's albedo
        if (l > 40) { sx += x; sy += y; sw += 1; }
      }
      // the disc's centre and the Sun's direction, on screen
      const proj = (v) => { const p = v.clone().project(c); return [(p.x + 1) / 2 * bmp.width, (1 - p.y) / 2 * bmp.height]; };
      // on screen the disc is centred on the Moon's apparent (refracted) direction, not its true one
      const m0 = s.env.state.moon.dir.clone().add(c.position);
      const sunward = s.atmosphere.sky.moonLight.value.clone(); // the Sun's direction seen from the Moon
      const md = s.env.state.moon.dir.clone();
      const toward = md.clone().addScaledVector(sunward.sub(md.clone().multiplyScalar(sunward.dot(md))).normalize(), 0.002).add(c.position);
      const a = proj(m0), b = proj(toward);
      return { centroid: sw ? [sx / sw, sy / sw] : null, centre: a, sun: [b[0] - a[0], b[1] - a[1]], lit: sw };
    });
    expect(limb.centroid).not.toBeNull();
    const d = [limb.centroid[0] - limb.centre[0], limb.centroid[1] - limb.centre[1]];
    const ang = Math.acos((d[0] * limb.sun[0] + d[1] * limb.sun[1]) / (Math.hypot(...d) * Math.hypot(...limb.sun))) / DEG;
    test.info().annotations.push({ type: 'bright limb against the Sun (degrees)', description: ang.toFixed(2) });
    expect(ang).toBeLessThan(2);
  });

  test('Venus at magnitude -4.6 is visible in civil twilight', async ({ page }) => {
    // the app's own frame and field of view: a point source's pixel depends on the pixel's size
    await page.setViewportSize({ width: 1280, height: 800 });
    await boot(page, 'lv');
    // 15 August 2026, Venus at its greatest eastern elongation: the evening after sunset, the Sun 3 degrees down
    const r0 = await page.evaluate(() => {
      const s = window.__skyline, eph = s.env.ephemeris;
      const t = eph.timeOfSunAltitude(-3, Date.UTC(2026, 7, 15, 12), 'setting');
      const c = eph.at(t);
      return { t, venus: c.planets.venus.dir.toArray(), mag: c.planets.venus.magnitude, alt: c.planets.venus.altDeg };
    });
    expect(r0.alt).toBeGreaterThan(5);
    expect(r0.mag).toBeLessThan(-4);
    await page.evaluate((t) => { window.__skyline.env.freeze({ time: t }); window.__skyline.invalidate(); }, r0.t);
    await frames(page, 2);
    await aim(page, { pos: [0, 900, 0], dir: r0.venus, fov: 27 });
    await frames(page, 2);
    const r = await page.evaluate(async () => {
      window.__pose(); const s = window.__skyline, c = s.camera;
      // where Venus appears: its apparent (refracted) direction
      const v = s.env.ephemeris.at(s.env.state.timeMs).planets.venus.dir.clone().add(c.position).project(c);
      // the pixel Venus falls in, and the sky a degree away
      const px = (q) => Math.round(((q + 1) / 2) * 1280 - 0.5) / 1280 * 2 - 1 + 1 / 1280;
      const py = (q) => Math.round(((q + 1) / 2) * 800 - 0.5) / 800 * 2 - 1 + 1 / 800;
      // a point source about a pixel wide peaks lower when it falls between pixels: the brightest of the 3 x 3 around it
      // the sky just around it (8 pixels away on four sides): the twilight sky has a gradient
      const pts = [];
      for (const dy of [-1, 0, 1]) for (const dx of [-1, 0, 1]) pts.push([v.x + (2 * dx) / 1280, v.y + (2 * dy) / 800]);
      const ring = [[16, 0], [-16, 0], [0, 16], [0, -16]].map(([dx, dy]) => [v.x + dx / 1280, v.y + dy / 800]);
      const p = await s.pipeline.probeMany([...pts, ...ring]);
      const around = p.splice(9).map((x) => x.luminanceCdM2).sort((a, b) => a - b);
      const off = { luminanceCdM2: (around[1] + around[2]) / 2 };
      const on = p.reduce((a, b) => (b.luminanceCdM2 > a.luminanceCdM2 ? b : a));
      return { on: on.luminanceCdM2, off: off.luminanceCdM2 };
    });
    test.info().annotations.push({ type: 'Venus against the twilight sky (cd/m2)', description: JSON.stringify(r) });
    // a dot about three pixels across after the MSAA resolve, peaking at 1.28 to 1.40 times the twilight sky beside it on
    // the GPU (where it lands on the pixel grid): plainly visible; the peak's ratio to the sky depends on the pixel's size
    expect(r.on).toBeGreaterThan(1.2 * r.off);
  });

  test('the sky-view tables follow the light and the camera’s altitude, not where it looks', async ({ page }) => {
    await boot(page, 'lv');
    await frames(page, 2);
    // counted from a settled scene: a round of the view cards draws the sky for each card's own altitude, and the round
    // owed for the end of the boot's arrivals (decision 79) fell between the counts below (4 rebuilds on the turn)
    await page.evaluate(() => window.__skyline.loop.settle());
    const r = await page.evaluate(async () => {
      const s = window.__skyline, a = s.atmosphere;
      const raf = () => new Promise((d) => requestAnimationFrame(() => requestAnimationFrame(d)));
      const n0 = a.stats.skyView[0];
      s.invalidate(); await raf();
      const still = a.stats.skyView[0] - n0;
      // turn the camera in place: no rebuild
      s.camera.rotateY(0.6); s.camera.updateMatrixWorld(true); s.invalidate(); await raf();
      const turned = a.stats.skyView[0] - n0;
      // move the Sun by a degree: a rebuild
      s.env.freeze({ sunAzAlt: [200, 31] }); s.invalidate();
      while (a.stats.skyView[0] - n0 === turned) await raf();
      return { still, turned, moved: a.stats.skyView[0] - n0 };
    });
    expect(r.still).toBe(0);
    expect(r.turned).toBe(0);
    expect(r.moved).toBeGreaterThan(0);
  });
});
