// Eclipses on the GPU (plan 01, T8.1, decision 64). Las Vegas, three events: the annular eclipse of 14 October 2023
// (82 % there), the total solar eclipse of 21 August 2017 (72 %) and the total lunar eclipse of 14 March 2025.
// Published values: tests/fixtures/eclipses.json (with their sources); the geometry's own tests are
// tests/unit/sky/eclipse.test.js.
//
//   - the obscuration as drawn within 0.02 of the published value at the published maximum;
//   - the light on the ground follows it: the horizontal illuminance, the key light and a probed sunlit ground at the
//     maximum against the same UT a day later (the Sun within 0.4 degrees of where it was), within 0.03 of 1 - obscuration;
//   - the bite on the side the Moon is on, its share of the disc about the obscuration (pixel probes before exposure);
//   - the Moon in the umbra dark and red, brighter on the side away from the shadow's centre; the umbra's bite on the
//     side toward it in the partial phase;
//   - scrubs through each event: no step in the numbers or the probed light;
//   - a day without an eclipse: the eclipse branches of the sky node stay off and nothing reads an eclipse.
// Each event writes a contact sheet (eclipse-<event>.png in the test's output folder).
import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { boot, frames } from '../helpers/app.js';

const fx = JSON.parse(fs.readFileSync(new URL('../fixtures/eclipses.json', import.meta.url), 'utf8'));
const SOLAR = fx.solar.filter((e) => e.city === 'lv');
const LUNAR = fx.lunar[0];
const DAY = 86400e3;

test.describe.configure({ timeout: 900_000 });
test.use({ viewport: { width: 640, height: 400 }, deviceScaleFactor: 1 });

/** The clock at `t`, everything redrawn and settled. */
async function at(page, t) {
  await page.evaluate((t) => { const s = window.__skyline; s.env.enterClock(); s.clock.set(t); s.renderer.shadowMap.needsUpdate = true; s.invalidate(); }, t);
  await frames(page, 3);
  await page.evaluate(() => window.__skyline.loop.settle());
}

/**
 * The environment at `t` without drawing a frame (the clock set, the state built: what the key light, the sky and the
 * prior read). For the WebGL2 runs' scrubs: their frames are the WebGPU run's to check (the same node), and on a
 * software rasterizer, where a frame takes seconds, a scrub that drew every step took 10 to 14 minutes a test.
 */
const stateAt = (page, t) => page.evaluate((t) => {
  const s = window.__skyline; s.env.enterClock(); s.clock.set(t); const st = s.env.update();
  return { f: st.sun.eclipsedFraction, h: st.sky.horizontalLux, light: st.moon.eclipseLight, umbra: s.env.ephemeris.at(st.timeMs).moon.umbra };
}, t);

/** The camera 3 km over the map looking along `dir` (apparent, scene axes), vertical field `fov` degrees. */
async function aim(page, dir, fov, { height = 3000 } = {}) {
  await page.evaluate(async ({ dir, fov, height }) => {
    const s = window.__skyline, c = s.camera;
    s.cameraLimits.enabled = false; s.controls.enabled = false; s.controls.update = () => false;
    const x = 0, z = 0, g = s.cameraLimits.groundAt(x, z);
    const pose = () => { c.position.set(x, g + height, z); c.up.set(0, 1, 0); c.lookAt(x + dir[0] * 1e4, g + height + dir[1] * 1e4, z + dir[2] * 1e4); c.fov = fov; c.updateProjectionMatrix(); c.updateMatrixWorld(true); };
    pose(); s.invalidate();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
    pose();
  }, { dir, fov, height });
}

/**
 * Probe an n x n grid over +-`extent` radians about the screen's centre (before exposure). Returns the samples with
 * their angular offsets (u right, v up, radians) and the offset of `toward` (an apparent direction) the same way.
 */
async function grid(page, extent, n, toward = null) {
  return page.evaluate(async ({ extent, n, toward }) => {
    const s = window.__skyline, c = s.camera, th = Math.tan((c.fov * Math.PI) / 360), asp = c.aspect;
    const pts = [], uv = [];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const u = ((i / (n - 1)) * 2 - 1) * extent, v = ((j / (n - 1)) * 2 - 1) * extent;
      uv.push([u, v]); pts.push([Math.tan(u) / (th * asp), Math.tan(v) / th]);
    }
    const r = await s.pipeline.probeMany(pts);
    let t = null;
    if (toward) {
      const p = c.position.clone().add({ x: toward[0] * 1e4, y: toward[1] * 1e4, z: toward[2] * 1e4 }).project(c);
      t = [Math.atan(p.x * th * asp), Math.atan(p.y * th)];
    }
    return { samples: r.map((x, k) => ({ u: uv[k][0], v: uv[k][1], L: x.luminanceCdM2, rgb: x.rgb })), toward: t };
  }, { extent, n, toward });
}

const v3 = (d) => [d.x, d.y, d.z];
const angleDeg = (a, b) => (Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1]) / (Math.hypot(...a) * Math.hypot(...b))))) * 180) / Math.PI;
/**
 * A series' steps, relative to a floor: a change that stands out from both neighbouring changes, or a spike (a change
 * and its reversal, both larger than the changes around them: a step test alone misses it, since each half has a
 * large neighbour; a smooth extremum's two changes are smaller than those around them).
 */
const steps = (series, floor) => {
  const s = series.slice(1).map((x, i) => x - series[i]), d = s.map(Math.abs);
  const jumps = d.map((x, i) => (i > 0 && i < d.length - 1 && x > 2 * Math.max(d[i - 1], d[i + 1]) + floor ? `step ${i}` : null));
  const spikes = d.map((x, i) => (i > 0 && i < d.length - 2 && Math.sign(s[i]) === -Math.sign(s[i + 1])
    && Math.min(x, d[i + 1]) > 2 * Math.max(d[i - 1], d[i + 2]) + floor ? `spike ${i + 1}` : null));
  return [...jumps, ...spikes].filter(Boolean);
};

/** The canvas as drawn, a data URL. */
const shot = (page) => page.evaluate(async () => {
  const blob = await window.__skyline.capture();
  return await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); });
});

/** The canvas as through a solar filter: the exposure held 31 EV down and no bloom, for the sheet (the map's own
 * exposure clips the disc, and its glare covers the bite as it covers it for an unfiltered eye). */
async function filtered(page) {
  await page.evaluate(() => { const s = window.__skyline; s.look.exposure.hold(4e-10); s.look.bloomMode = 'never'; s.invalidate(); });
  await frames(page, 3);
  const url = await shot(page);
  await page.evaluate(() => { const s = window.__skyline; s.look.exposure.hold(); s.look.bloomMode = 'auto'; s.invalidate(); });
  await frames(page, 2);
  return url;
}

/** A contact sheet of labelled frames, written as PNG. */
async function sheet(page, title, frames, file) {
  const png = await page.evaluate(async ({ title, frames }) => {
    const cols = 4, w = 320, h = 200, pad = 24, rows = Math.ceil(frames.length / cols);
    const c = new OffscreenCanvas(cols * w, rows * (h + pad) + pad), g = c.getContext('2d');
    g.fillStyle = '#111'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#eee'; g.font = '14px sans-serif'; g.fillText(title, 6, 17);
    for (let k = 0; k < frames.length; k++) {
      const img = await createImageBitmap(await (await fetch(frames[k].url)).blob());
      const x = (k % cols) * w, y = pad + Math.floor(k / cols) * (h + pad);
      g.drawImage(img, x, y, w, h);
      g.fillStyle = '#ddd'; g.font = '12px sans-serif'; g.fillText(frames[k].label, x + 4, y + h + 15);
    }
    const blob = await c.convertToBlob({ type: 'image/png' });
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(s);
  }, { title, frames });
  fs.writeFileSync(file, Buffer.from(png, 'base64'));
}
const hhmm = (t) => new Date(t).toISOString().slice(11, 16) + ' UT';

for (const backend of ['webgpu', 'webgl']) {
  for (const e of SOLAR) {
    const t = Date.parse(e.maxUt), key = e.event.slice(0, 10);
    test(`${backend}: ${key} at Las Vegas: ${e.obscuration} obscured, the ground follows, the bite on the Moon's side, no step`, async ({ page }, info) => {
      await boot(page, 'lv', `backend=${backend}&nobench=1&q=high`);
      const got = await page.evaluate(() => window.__skyline.perf.gpu().backend);
      test.skip(got !== (backend === 'webgl' ? 'webgl2' : backend), `the browser draws with ${got}`);
      const shots = [];

      // the obscuration, and the light on the ground, at the maximum and a day later
      const read = async (time) => {
        await at(page, time);
        await aim(page, [0.5, -0.8, -0.33], 50, { height: 1500 });
        const st = await page.evaluate(() => { const s = window.__skyline.env.state; return { f: s.sun.eclipsedFraction, h: s.sky.horizontalLux, key: s.key.illuminanceLux, sunAlt: s.sun.altDeg, sunAz: s.sun.azDeg, skyEcl: window.__skyline.atmosphere.sky.sunEclipse.value }; });
        const g = await page.evaluate(async () => (await window.__skyline.pipeline.probeMany([[-0.4, -0.5], [0, -0.6], [0.4, -0.5], [-0.2, -0.8], [0.2, -0.8]])).map((p) => p.luminanceCdM2));
        shots.push({ label: `${hhmm(time)}${time > t + DAY / 2 ? ' (next day)' : ''} ground`, url: await shot(page) });
        return { ...st, ground: g.reduce((a, b) => a + b, 0) / g.length };
      };
      const max = await read(t), ref = await read(t + DAY);
      const ratio = { h: max.h / ref.h, key: max.key / ref.key, ground: max.ground / ref.ground };
      info.annotations.push({ type: 'at the maximum against a day later', description: JSON.stringify({ max, ref, ratio, expect: 1 - e.obscuration }) });
      expect(Math.abs(max.f - e.obscuration)).toBeLessThan(0.02);
      expect(ref.f).toBe(0);
      expect(Math.abs(ref.sunAlt - max.sunAlt) + Math.abs(ref.sunAz - max.sunAz) * Math.cos((max.sunAlt * Math.PI) / 180)).toBeLessThan(0.8);
      for (const k of ['h', 'key', 'ground']) expect(Math.abs(ratio[k] - (1 - e.obscuration)), k).toBeLessThan(0.03);

      // the bite: the disc probed on a grid at the maximum, 3 degrees of view
      await at(page, t);
      const sun = await page.evaluate(() => { const s = window.__skyline.env.state; return { dir: [s.sun.dir.x, s.sun.dir.y, s.sun.dir.z], r: s.sun.angularRadiusRad, moon: [s.moon.dir.x, s.moon.dir.y, s.moon.dir.z] }; });
      await aim(page, sun.dir, 3);
      const gr = await grid(page, 1.25 * sun.r, 25, sun.moon);
      const disc = gr.samples.filter((p) => Math.hypot(p.u, p.v) < 0.92 * sun.r);
      const bright = disc.map((p) => p.L).sort((a, b) => b - a)[Math.floor(disc.length * 0.05)];
      const dark = disc.filter((p) => p.L < 0.1 * bright);
      const centroid = [dark.reduce((a, p) => a + p.u, 0) / dark.length, dark.reduce((a, p) => a + p.v, 0) / dark.length];
      const side = angleDeg(centroid, gr.toward);
      info.annotations.push({ type: 'the bite', description: JSON.stringify({ darkShare: dark.length / disc.length, centroid, moonOffset: gr.toward, angleDeg: side }) });
      expect(dark.length / disc.length).toBeGreaterThan(e.obscuration - 0.15);
      expect(dark.length / disc.length).toBeLessThan(e.obscuration + 0.1);
      expect(side).toBeLessThan(15);

      // a scrub through the eclipse, 5 minutes a step: the numbers, the ground and the disc's light
      // (drawn on WebGPU only: the WebGL2 runs read the numbers alone, stateAt says why)
      const series = { f: [], h: [], disc: [] };
      for (let k = -24; k <= 24; k++) {
        const time = t + k * 300e3;
        if (backend !== 'webgpu') { const st = await stateAt(page, time); series.f.push(st.f); series.h.push(st.h); continue; }
        await at(page, time);
        const st = await page.evaluate(() => { const s = window.__skyline.env.state; return { f: s.sun.eclipsedFraction, h: s.sky.horizontalLux, dir: [s.sun.dir.x, s.sun.dir.y, s.sun.dir.z], r: s.sun.angularRadiusRad }; });
        series.f.push(st.f); series.h.push(st.h);
        // the disc's light: a 21 x 21 grid over it (a coarser one aliases as the Moon's edge crosses its points)
        await aim(page, st.dir, 3);
        const d = (await grid(page, st.r, 21)).samples.filter((p) => Math.hypot(p.u, p.v) < 0.97 * st.r);
        series.disc.push(d.reduce((a, p) => a + p.L, 0) / d.length);
        if (k % 6 === 0) shots.push({ label: `${hhmm(time)} the Sun, ${(st.f * 100).toFixed(0)} % (as through a filter)`, url: await filtered(page) });
      }
      info.annotations.push({ type: 'scrub (5 min steps)', description: JSON.stringify({ f: series.f.map((x) => +x.toFixed(4)), h: series.h.map((x) => Math.round(x)), disc: series.disc.map((x) => +x.toPrecision(4)) }) });
      expect(Math.max(...series.f)).toBeGreaterThan(e.obscuration - 0.02);
      expect(steps(series.f, 0.01)).toEqual([]);
      expect(steps(series.h, 0.01 * Math.max(...series.h))).toEqual([]);
      if (backend === 'webgpu') expect(steps(series.disc, 0.01 * Math.max(...series.disc))).toEqual([]);
      if (backend === 'webgpu') await sheet(page, `${e.event}, Las Vegas: published obscuration ${e.obscuration}, drawn ${max.f.toFixed(3)}`, shots, info.outputPath(`eclipse-${key}.png`));
    });
  }

  test(`${backend}: the total lunar eclipse of 14 March 2025 from Las Vegas: dark and red in the umbra, the bite toward the shadow, no step`, async ({ page }, info) => {
    await boot(page, 'lv', `backend=${backend}&nobench=1&q=high`);
    const got = await page.evaluate(() => window.__skyline.perf.gpu().backend);
    test.skip(got !== (backend === 'webgl' ? 'webgl2' : backend), `the browser draws with ${got}`);
    const shots = [];
    const greatest = Date.parse(LUNAR.greatestUt1);
    const moonAt = async (time, n = 21) => {
      await at(page, time);
      const m = await page.evaluate(() => {
        const s = window.__skyline, st = s.env.state, ce = s.env.ephemeris.at(st.timeMs).moon;
        return { dir: [st.moon.dir.x, st.moon.dir.y, st.moon.dir.z], r: st.moon.angularRadiusRad, light: st.moon.eclipseLight, umbra: ce.umbra,
          shadow: ce.eclipse ? [ce.eclipse.shadowDir.x, ce.eclipse.shadowDir.y, ce.eclipse.shadowDir.z] : null, gate: s.atmosphere.sky.moonEclipse.value };
      });
      await aim(page, m.dir, 2);
      const g = await grid(page, 1.1 * m.r, n, m.shadow);
      const disc = g.samples.filter((p) => Math.hypot(p.u, p.v) < 0.9 * m.r);
      const mean = disc.reduce((a, p) => a + p.L, 0) / disc.length;
      const rgb = [0, 1, 2].map((k) => disc.reduce((a, p) => a + p.rgb[k], 0) / disc.length);
      return { ...m, disc, mean, rgb, toward: g.toward };
    };
    // before the penumbra: the uneclipsed Moon, for the ratio
    const before = await moonAt(Date.parse(LUNAR.p1Ut1) - 1800e3);
    shots.push({ label: `${hhmm(Date.parse(LUNAR.p1Ut1) - 1800e3)} before P1`, url: await shot(page) });
    const mid = await moonAt(greatest);
    shots.push({ label: `${hhmm(greatest)} greatest`, url: await shot(page) });
    // dark: the disc's light a few 1e-4 of the full Moon's (transmittance differs a little between the two altitudes)
    const ratio = mid.mean / before.mean;
    // brighter away from the shadow's centre: the disc's half farther from it against the nearer half
    const n = Math.hypot(...mid.toward), ux = mid.toward[0] / n, uy = mid.toward[1] / n;
    const far = mid.disc.filter((p) => p.u * ux + p.v * uy < -0.3 * mid.r);
    const near = mid.disc.filter((p) => p.u * ux + p.v * uy > 0.3 * mid.r);
    const farL = far.reduce((a, p) => a + p.L, 0) / far.length, nearL = near.reduce((a, p) => a + p.L, 0) / near.length;
    info.annotations.push({ type: 'greatest', description: JSON.stringify({ ratio, rgb: mid.rgb, light: mid.light, umbra: mid.umbra, gate: mid.gate, farOverNear: farL / nearL }) });
    expect(mid.umbra).toBe(1);
    expect(mid.gate).toBe(1);
    expect(ratio).toBeLessThan(3e-3);
    expect(ratio).toBeGreaterThan(1e-5);
    // red: the eclipsed Moon's red over green at least twice the uneclipsed Moon's (which is warm already, low in the air)
    expect(mid.rgb[0] / mid.rgb[1]).toBeGreaterThan(2 * (before.rgb[0] / before.rgb[1]));
    expect(farL / nearL).toBeGreaterThan(2);

    // the partial phase: the umbra's bite on the side toward the shadow's centre
    const partialT = Date.parse(LUNAR.u1Ut1) + 30 * 60e3;
    const part = await moonAt(partialT, 25);
    shots.push({ label: `${hhmm(partialT)} partial`, url: await shot(page) });
    const top = part.disc.map((p) => p.L).sort((a, b) => b - a)[Math.floor(part.disc.length * 0.05)];
    const dark = part.disc.filter((p) => p.L < 0.05 * top);
    const centroid = [dark.reduce((a, p) => a + p.u, 0) / dark.length, dark.reduce((a, p) => a + p.v, 0) / dark.length];
    const side = angleDeg(centroid, part.toward);
    info.annotations.push({ type: 'partial', description: JSON.stringify({ umbra: part.umbra, darkShare: dark.length / part.disc.length, angleDeg: side }) });
    expect(part.umbra).toBeGreaterThan(0.2);
    expect(Math.abs(dark.length / part.disc.length - part.umbra)).toBeLessThan(0.15);
    expect(side).toBeLessThan(20);

    // a scrub from before P1 to after P4, 6 minutes a step: the disc's light, in magnitudes, has no step
    // (drawn on WebGPU only: the WebGL2 runs read the Moon's light from the environment, stateAt says why)
    const mags = [], lights = [];
    for (let time = Date.parse(LUNAR.p1Ut1) - 1200e3; time <= Date.parse(LUNAR.p4Ut1) + 1200e3; time += 360e3) {
      if (backend !== 'webgpu') { lights.push((await stateAt(page, time)).light); continue; }
      const m = await moonAt(time, 7);
      mags.push(-2.5 * Math.log10(m.mean)); lights.push(m.light);
      if ([Date.parse(LUNAR.u2Ut1), Date.parse(LUNAR.u3Ut1), Date.parse(LUNAR.u4Ut1) - 1200e3].some((c) => Math.abs(time - c) < 180e3)) shots.push({ label: `${hhmm(time)} umbra ${(m.umbra * 100).toFixed(0)} %`, url: await shot(page) });
    }
    info.annotations.push({ type: 'scrub (6 min steps): the disc in magnitudes', description: JSON.stringify(mags.map((x) => +x.toFixed(2))) });
    expect(steps(mags, 0.15)).toEqual([]);
    expect(steps(lights.map((l) => -2.5 * Math.log10(l)), 0.15)).toEqual([]);
    // a wider view at greatest, as one would see it (for the sheet, the WebGPU run's)
    if (backend !== 'webgpu') return;
    await at(page, greatest);
    await aim(page, mid.dir, 20, { height: 300 });
    shots.push({ label: `${hhmm(greatest)} greatest, 20 deg view`, url: await shot(page) });
    await sheet(page, `Total lunar eclipse of 14 March 2025 from Las Vegas (umbral magnitude ${LUNAR.umbralMagnitude})`, shots, info.outputPath('eclipse-2025-03-14.png'));
  });
}

test('a day without an eclipse: nothing reads one and the sky node\'s eclipse branches stay off', async ({ page }) => {
  await boot(page, 'lv');
  for (const time of [Date.UTC(2023, 9, 15, 16, 27), Date.UTC(2025, 3, 13, 6), Date.UTC(2026, 6, 14, 18)]) {
    await at(page, time);
    const r = await page.evaluate(() => {
      const s = window.__skyline, st = s.env.state, ce = s.env.ephemeris.at(st.timeMs);
      return { f: st.sun.eclipsedFraction, light: st.moon.eclipseLight, eclipse: ce.moon.eclipse, umbra: ce.moon.umbra,
        sunGate: s.atmosphere.sky.sunEclipse.value, moonGate: s.atmosphere.sky.moonEclipse.value };
    });
    expect(r).toEqual({ f: 0, light: 1, eclipse: null, umbra: 0, sunGate: 0, moonGate: 0 });
  }
});
