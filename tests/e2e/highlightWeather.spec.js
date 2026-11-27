// The removable towers' highlight under clouds (decision 72; src/render/look.js highlightScale, src/sky/sky.js
// setTintScale). The highlight's tint is display-referred (by the Sun's altitude alone); under the rain preset at 13:00 a
// highlighted roof read 17,160 cd/m2 against 2,943 with the highlight off, white against a grey city. It is now scaled by
// what a lit white surface displays under the clouds over under the clear sky at the same Sun: the ratio of a
// highlighted roof to the same roof unhighlighted, in the rain at 13:00 and under an overcast at dusk, is within a
// quarter of the same ratio on a clear day at the same moment; the clear day is unchanged to the digit (the scale is
// exactly 1 and the tint tintAt's own).
import { test, expect } from '@playwright/test';
import { boot } from '../helpers/app.js';
import { tintAt } from '../../src/sky/sky.js';

test.describe.configure({ timeout: 600_000 });
test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });

/** In the page: freeze `time` and `weather`, the camera of the repro, and the roofs' ratio highlighted to not. */
const measureFn = async ({ time, weather }) => {
  const s = window.__skyline, sleep = (t) => new Promise((r) => setTimeout(r, t));
  const frames = async (n) => { for (let i = 0; i < n; i++) { s.invalidate(); await new Promise((r) => requestAnimationFrame(r)); } };
  s.attractions.freeze(47);
  for (let i = 0; i < 600 && !s.weather; i++) await sleep(50);
  s.env.freeze({ time, weather, seed: 1 });
  s.cameraLimits.enabled = false; s.controls.enabled = false; s.controls.update = () => false;
  const c = s.camera; c.position.set(-300, 60, 1500); c.up.set(0, 1, 0); c.lookAt(-300, 60, 1300); c.updateMatrixWorld(true);
  const cloudy = weather !== 'clear';
  for (let i = 0; i < 600; i++) { await frames(1); const cl = s.clouds; if (!cloudy || (cl && cl.stats.compiled && cl.fade >= 1)) break; await sleep(50); }
  await frames(4); await s.loop.settle(); await frames(2); await s.loop.settle();
  // highlighted towers in view: a ray to the top of each that lands on that tower (from 60 m up, the removable towers'
  // roofs are above the camera: their faces near the top)
  const V = s.three.Vector3, ray = new s.three.Raycaster(); ray.firstHitOnly = true;
  const roofs = [];
  for (const e of s.tall) {
    if (!e.mesh.visible) continue;
    const g = e.mesh.geometry; if (!g.boundingBox) g.computeBoundingBox();
    const b = g.boundingBox, top = new V((b.min.x + b.max.x) / 2, b.min.y + (b.max.y - b.min.y) * 0.8, (b.min.z + b.max.z) / 2).add(e.mesh.position);
    const q = top.clone().project(c);
    if (Math.abs(q.x) > 0.95 || Math.abs(q.y) > 0.95 || q.z > 1) continue;
    ray.setFromCamera({ x: q.x, y: q.y }, c);
    const h = ray.intersectObjects(s.tall.map((t) => t.mesh), false).sort((a, b2) => a.distance - b2.distance)[0];
    if (!h || h.object !== e.mesh) continue;
    roofs.push({ id: e.data.id, at: [q.x, q.y] });
    if (roofs.length >= 6) break;
  }
  const read = async () => (await s.pipeline.probeMany(roofs.map((r) => r.at))).map((x) => x.luminanceCdM2);
  s.setSetting('highlight', true); await frames(3); await s.loop.settle();
  const on = await read(), tint = s.tall.find((t) => t.data.id === roofs[0]?.id)?.mesh.material.emissiveIntensity;
  s.setSetting('highlight', false); await frames(3); await s.loop.settle();
  const off = await read();
  s.setSetting('highlight', true); await frames(2);
  const ratios = on.map((v, i) => v / off[i]);
  return { roofs: roofs.map((r) => r.id), on, off, ratio: ratios.reduce((a, b) => a + b, 0) / Math.max(ratios.length, 1), tint, scale: s.look.current.highlightScale, alt: s.env.state.sun.altDeg };
};

for (const backend of ['webgpu', 'webgl2']) {
  test(`${backend}: a highlighted roof keeps its clear-day relation to itself unhighlighted, in the rain at 13:00 and under an overcast at dusk`, async ({ page }) => {
    await boot(page, 'lv', `backend=${backend === 'webgl2' ? 'webgl' : 'webgpu'}&nobench=1&q=high`);
    test.skip((await page.evaluate(() => window.__skyline.perf.gpu().backend)) !== backend, `the browser draws with another backend than ${backend}`);
    const dusk = await page.evaluate(() => new Date(window.__skyline.env.ephemeris.timeOfSunAltitude(1, Date.UTC(2026, 6, 14, 12), 'setting')).toISOString());
    const out = {};
    for (const [name, time, weather] of [['clear13', '2026-07-14T13:00:00-07:00', 'clear'], ['rain13', '2026-07-14T13:00:00-07:00', 'rain'],
      ['clearDusk', dusk, 'clear'], ['overcastDusk', dusk, 'overcast']]) out[name] = await page.evaluate(measureFn, { time, weather });
    test.info().annotations.push({ type: 'roofs', description: JSON.stringify(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { n: v.roofs.length, ratio: +v.ratio.toFixed(3), tint: v.tint, scale: v.scale }]))) });
    for (const k of Object.keys(out)) expect(out[k].roofs.length, `${k}: highlighted roofs in view`).toBeGreaterThan(1);
    expect(out.rain13.ratio / out.clear13.ratio, 'rain at 13:00 against clear').toBeGreaterThan(0.75);
    expect(out.rain13.ratio / out.clear13.ratio).toBeLessThan(1.25);
    expect(out.overcastDusk.ratio / out.clearDusk.ratio, 'overcast at dusk against clear').toBeGreaterThan(0.75);
    expect(out.overcastDusk.ratio / out.clearDusk.ratio).toBeLessThan(1.25);
    // the clear day as it was: the scale exactly 1, the tint tintAt's own
    for (const k of ['clear13', 'clearDusk']) {
      expect(out[k].scale, `${k}: the scale`).toBe(1);
      expect(out[k].tint, `${k}: the tint`).toBe(tintAt(out[k].alt));
    }
  });
}
