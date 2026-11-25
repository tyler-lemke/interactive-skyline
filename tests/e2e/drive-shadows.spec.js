// T3.6 with Drive (plan 01, section 11.6; plan 02): the cascades follow the drive camera while driving, keep up as the
// car moves (the road ahead always inside the first cascade, its texel grid fixed), and go back to the map camera when
// the drive ends. On the GPU (drive-gpu).
import { test, expect } from '@playwright/test';
import { openAt, watchConsole, DRIVE_TIMEOUT } from '../helpers/drive.js';

test.describe.configure({ timeout: DRIVE_TIMEOUT });
const run = (page, fn, arg) => page.evaluate(fn, arg);

test('lv drive shadows: the cascades follow the drive camera, keep up with the car, and return to the map', async ({ page }) => {
  const problems = watchConsole(page);
  await openAt(page, 'city=lv&mode=drive&route=i15n&view=clean&t=2026-06-21T17:30:00-07:00');
  await run(page, async () => {
    const d = window.__skyline.drive;
    while (!d.active() || !d.pose() || document.getElementById('drivebar').classList.contains('busy')) await new Promise((r) => requestAnimationFrame(r));
    d.pause();
    await d.whenSettled();
  });
  // a point on the road 30 m ahead of the eye, and whether the first cascade's map holds it, on every drawn frame
  const r = await run(page, async () => {
    const s = window.__skyline, sh = s.shadows, d = s.drive, raf = () => new Promise((x) => requestAnimationFrame(x));
    const ahead = () => {
      const cam = sh.debug.camera(), e = cam.matrixWorld.elements, p = d.pose();
      const f = [-e[8], 0, -e[10]], l = Math.hypot(f[0], f[2]) || 1;
      return [e[12] + (f[0] / l) * 30, p.position.y, e[14] + (f[2] / l) * 30];
    };
    const out = { driveCamera: sh.debug.camera() !== null, castsFrom: sh.castsFrom, held: [], misses: 0, frames: 0, grid: true };
    out.covered0 = sh.debug.covering(ahead()).includes(0);
    const r0 = sh.debug.cascades().map((c) => c.renders), f0 = s.perf.frames(), s0 = d.pose().s;
    d.play();
    const t0 = performance.now();
    while (performance.now() - t0 < 4000) {
      await raf();
      out.frames++;
      if (!sh.debug.covering(ahead()).includes(0)) out.misses++;
      for (const c of sh.debug.cascades()) if (c.centre && (Math.abs(c.centre[0] / c.texel - Math.round(c.centre[0] / c.texel)) > 1e-4 || Math.abs(c.centre[1] / c.texel - Math.round(c.centre[1] / c.texel)) > 1e-4)) out.grid = false;
    }
    d.pause();
    out.metres = d.pose().s - s0;
    out.drawn = s.perf.frames() - f0;
    out.renders = sh.debug.cascades().map((c, i) => c.renders - r0[i]);
    // the map again: the cascades follow its camera
    d.exit();
    for (let i = 0; i < 6; i++) await raf();
    await s.loop.settle();
    out.mapCamera = sh.debug.camera() === s.camera;
    // (the map's view may look at the Strip from 10 km: test the ground 150 m ahead of its camera)
    const e = s.camera.matrixWorld.elements, l = Math.hypot(e[8], e[10]) || 1;
    const gx = e[12] - (e[8] / l) * 150, gz = e[14] - (e[10] / l) * 150;
    out.mapCovered = sh.debug.covering([gx, s.cameraLimits ? s.cameraLimits.groundAt(gx, gz) : 0, gz]).length > 0;
    return out;
  });
  test.info().annotations.push({ type: 'drive shadows', description: JSON.stringify(r) });
  console.log(`drive shadows: ${JSON.stringify(r)}`);
  expect(r.castsFrom).toBe('sun');
  expect(r.covered0).toBe(true);
  expect(r.metres).toBeGreaterThan(40); // the car moved
  expect(r.drawn).toBeGreaterThan(20);
  expect(r.misses).toBe(0); // no frame left the road ahead outside the first cascade
  expect(r.grid).toBe(true); // centres on their own texel grid: no swimming as the maps move
  expect(r.renders[0]).toBeGreaterThan(0); // the first cascade was redrawn as the car moved
  expect(r.renders[0]).toBeLessThan(r.drawn); // but not on every frame
  expect(r.mapCamera).toBe(true);
  expect(r.mapCovered).toBe(true);
  expect(problems).toEqual([]);
});
