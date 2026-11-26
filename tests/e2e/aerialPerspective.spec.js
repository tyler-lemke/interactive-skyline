// T3.4: aerial perspective (plan 01, sections 7.4 and 8.2). A black target at the Koschmieder distance has a
// contrast of 0.02 +- 0.01 against the horizon sky beside it; from 10,668 m the sky's horizon (the virtual ground's
// edge) lies 3.07 +- 0.03 degrees below the horizontal, where the effective sphere puts the terrain's; the volume is
// redrawn when the camera moves and never while it stands still. A small viewport (decision 23).
import { test, expect } from '@playwright/test';
import { boot, frames } from '../helpers/app.js';
import * as cpu from '../../src/sky/atmosphere/cpu.js';
import { EFFECTIVE_RADIUS } from '../../src/core/earth.js';
import { atmosphereParams, defaultMedium } from '../../src/sky/atmosphere/params.js';

test.use({ viewport: { width: 320, height: 200 } });
test.setTimeout(900_000);

const DEG = Math.PI / 180;
const hold = async (page, { pos, dir, fov }) => {
  // a change of state (entering the clock state, a pinned look) may start a camera flight: let it end first
  await page.waitForFunction(() => !window.__skyline.flying(), null, { timeout: 120_000 });
  return page.evaluate(({ pos, dir, fov }) => {
  const s = window.__skyline, c = s.camera;
  // the frame loop calls controls.update() on every frame, which would aim the camera back at the orbit target
  s.cameraLimits.enabled = false; s.controls.enabled = false; s.controls.update = () => false;
  c.position.set(...pos); c.up.set(0, 1, 0);
  c.lookAt(pos[0] + dir[0], pos[1] + dir[1], pos[2] + dir[2]);
  c.fov = fov; c.updateProjectionMatrix(); c.updateMatrixWorld(true);
  // re-applied right before each probe, in the same task: nothing (a flight, a view change) can move it in between
  window.__pose = () => { c.position.set(...pos); c.up.set(0, 1, 0); c.lookAt(pos[0] + dir[0], pos[1] + dir[1], pos[2] + dir[2]); c.fov = fov; c.updateProjectionMatrix(); c.updateMatrixWorld(true); };
  s.invalidate();
}, { pos, dir, fov });
};

test.describe('T3.4: aerial perspective', () => {
  test('a black target at the Koschmieder distance: contrast 0.02 +- 0.01 against the horizon sky', async ({ page }) => {
    await boot(page, 'lv');
    // a hazy medium, so the distance is well inside the view (visual range about 15 km)
    // as parameters, not a medium: entering the clock state loads the weather, whose medium would replace a medium
    const hazy = atmosphereParams({ medium: { ...defaultMedium('lv'), aerosolExtinctionPerM: 2.4e-4, aerosolScaleHeightM: 3000, aerosolOpticalDepth: 0.74 }, groundAltitudeM: 620 });
    const r0 = await page.evaluate((hazy) => {
      const s = window.__skyline, a = s.atmosphere;
      s.env.freeze({ sunAzAlt: [180, 45] });
      a.setParamsOverride(hazy);
      s.invalidate();
      return { params: a.params, ground: s.cameraLimits.groundAt(0, 0) };
    }, hazy);
    const ALT = 300; // above the valley floor, looking south down the valley
    const r = r0.params.bottomRadius + ALT / 1000;
    const beta = cpu.extinctionAt(r0.params, r)[1]; // per km at 550 nm
    const V = (3.912 / beta) * 1000; // metres
    const pos = [0, r0.ground + ALT, 0], dir = [0, 0, 1]; // +z is south
    // a black square 4 % of the distance across, facing the camera, lit by nothing, fogged like any surface
    await page.evaluate(({ pos, V }) => {
      const s = window.__skyline, { MeshBasicNodeMaterial, Mesh, PlaneGeometry } = s.webgpu;
      const m = new MeshBasicNodeMaterial({ color: 0x000000 });
      const q = new Mesh(new PlaneGeometry(0.04 * V, 0.04 * V), m);
      // the target follows the curve of the Earth down to where it stands: at the camera's height above the sphere
      const drop = (V * V) / (2 * 7433170);
      q.position.set(pos[0], pos[1] - drop, pos[2] + V);
      q.rotation.y = Math.PI; q.name = 'koschmieder target';
      s.scene.add(q);
      s.invalidate();
    }, { pos, V });
    await hold(page, { pos, dir, fov: 6 });
    await frames(page, 3);
    const p = await page.evaluate(async () => {
      window.__pose(); const s = window.__skyline, c = s.camera;
      const t = s.scene.getObjectByName('koschmieder target');
      const at = (v) => { const q = v.clone().project(c); return [q.x, q.y]; };
      const centre = at(t.position);
      // beside it at the same elevation, past its edge
      const side = [centre[0] + 0.5, centre[1]];
      const [target, sky, ...more] = await s.pipeline.probeMany([centre, side, [centre[0] - 0.5, centre[1]], [centre[0], centre[1] + 0.3]]);
      return { target: target.luminanceCdM2, sky: sky.luminanceCdM2, centre, more: more.map((x) => x.luminanceCdM2) };
    });
    const contrast = 1 - p.target / p.sky;
    test.info().annotations.push({ type: 'Koschmieder', description: JSON.stringify({ V, beta, ...p, contrast }) });
    expect(contrast).toBeGreaterThan(0.01);
    expect(contrast).toBeLessThan(0.03);
  });

  test('from 10,668 m the sky’s horizon is 3.07 +- 0.03 degrees down, where the effective sphere’s is', async ({ page }) => {
    await boot(page, 'lv');
    const H = 10668;
    const ground = await page.evaluate(() => window.__skyline.cameraLimits.groundAt(0, 0));
    const expected = Math.acos((EFFECTIVE_RADIUS + 620) / (EFFECTIVE_RADIUS + 620 + H)) / DEG; // the city's base is 620 m
    expect(Math.abs(expected - 3.07)).toBeLessThan(0.01);
    // look east, level, over the ground beyond the terrain's grid: a narrow view, one row about 0.01 degree
    // the city's clear air, which has no top: the weather's aerosol ends at the boundary layer (decision 34), and from
    // 10,668 m the top of a 1.5 km haze lies 2.85 degrees down, above the ground's horizon, the brighter edge of the two
    const clear = atmosphereParams({ medium: defaultMedium('lv'), groundAltitudeM: 620 });
    await page.evaluate((clear) => { const s = window.__skyline; s.env.freeze({ sunAzAlt: [270, 25] }); s.atmosphere.setParamsOverride(clear); }, clear);
    await hold(page, { pos: [0, ground + H - 0, 0], dir: [1, -Math.tan(3.07 * DEG), 0], fov: 2 });
    await frames(page, 3);
    const rows = await page.evaluate(async () => {
      window.__pose(); const s = window.__skyline, c = s.camera, out = [];
      const pts = [];
      for (let i = 0; i <= 80; i++) pts.push([0.6, -1 + (2 * i) / 80]);
      const p = await s.pipeline.probeMany(pts);
      p.forEach((x, i) => {
        const v = new s.three.Vector3(pts[i][0], pts[i][1], 0.5).unproject(c).sub(c.position).normalize();
        out.push({ elev: (Math.asin(v.y) * 180) / Math.PI, L: x.luminanceCdM2 });
      });
      return out;
    });
    // the horizon: the largest step in luminance between neighbouring rows
    let best = null;
    for (let i = 1; i < rows.length; i++) {
      const d = Math.abs(rows[i].L - rows[i - 1].L);
      if (!best || d > best.d) best = { d, elev: (rows[i].elev + rows[i - 1].elev) / 2 };
    }
    test.info().annotations.push({ type: 'horizon', description: JSON.stringify({ expected: -expected, found: best }) });
    expect(Math.abs(best.elev + expected)).toBeLessThan(0.03);
  });

  test('the volume is redrawn when the camera moves, never while it stands still', async ({ page }) => {
    await boot(page, 'lv');
    await frames(page, 2);
    const r = await page.evaluate(async () => {
      const s = window.__skyline, a = s.atmosphere;
      const raf = () => new Promise((d) => requestAnimationFrame(() => requestAnimationFrame(d)));
      const n0 = { ...a.stats, skyView: [...a.stats.skyView] };
      s.invalidate(); await raf(); s.invalidate(); await raf();
      const still = a.stats.froxels - n0.froxels;
      const tables = a.stats.transmittance - n0.transmittance + a.stats.multiScatter - n0.multiScatter;
      s.controls.target.x += 50; s.controls.update(); s.invalidate();
      while (a.stats.froxels === n0.froxels + still) await raf();
      return { still, tables, moved: a.stats.froxels - n0.froxels - still, frames: s.perf.frames() };
    });
    expect(r.still).toBe(0);
    expect(r.tables).toBe(0);
    expect(r.moved).toBeGreaterThan(0);
  });
});
