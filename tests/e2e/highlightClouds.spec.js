// A highlighted tower under clouds on a fresh load (steady.js bumpSteady, decision 73). The cloud shadow map replaces its
// placeholder texture when the clouds load; a steady material (the buildings', the edges') drawn with the placeholder
// bound kept it, with the camera still, until a repaint or a camera move refreshed it: under the rain at 13:00 a
// highlighted roof read unshadowed, 8,727 cd/m2 where it reads 1,874, about three times the same roof unhighlighted (on a
// clear day 0.6 to 1). On a fresh load with the camera set once and never moved, nothing repainted before the highlighted
// roofs are read, the ratio of each highlighted roof to the same roof unhighlighted is within a quarter of the clear
// day's at that hour.
// Under the overcast preset (the deck and its shadow map; no rain, no wetness), not the rain preset it was first written
// with: on storms a rainy roof is wet (phase 7, T7.3), and the water's mirror of the sky is the same light whatever the
// paint, which pulls a highlighted roof's relation to itself unhighlighted toward 1 by an amount that depends on the roof
// (1.33 on the one whose dry relation is furthest from 1). The cloud shadow is what this test is for.
// A weak guard, kept for the visible result: since the towers are repainted when the light changes (the highlight's tint
// follows the light), the repaint usually refreshes them before the stale binding can show, so without bumpSteady this
// test fails only about one run in four (27 November 2026: the rain preset 1 of 4 backend runs on the sky branch,
// the overcast preset 0 of 4 on the sky branch and storms). The mechanism is guarded deterministically by
// tests/unit/render/steadyEpoch.test.js.
import { test, expect } from '@playwright/test';
import { boot } from '../helpers/app.js';

test.describe.configure({ timeout: 600_000 });
test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });

const measureFn = async ({ weather }) => {
  const s = window.__skyline, sleep = (t) => new Promise((r) => setTimeout(r, t));
  const frames = async (n) => { for (let i = 0; i < n; i++) { s.invalidate(); await new Promise((r) => requestAnimationFrame(r)); } };
  // the camera once, before the clouds come, above the towers south of the Strip looking north and down
  s.cameraLimits.enabled = false; s.controls.enabled = false; s.controls.update = () => false;
  const c = s.camera; c.position.set(-300, 400, 1500); c.up.set(0, 1, 0); c.lookAt(-300, 0, 600); c.updateMatrixWorld(true);
  s.attractions.freeze(47);
  for (let i = 0; i < 600 && !s.weather; i++) await sleep(50);
  s.env.freeze({ time: '2026-07-14T13:00:00-07:00', weather, seed: 1 });
  for (let i = 0; i < 600; i++) { await frames(1); const cl = s.clouds; if (weather === 'clear' || (cl && cl.stats.compiled && cl.fade >= 1)) break; await sleep(50); }
  await frames(4); await s.loop.settle(); await frames(2); await s.loop.settle();
  // the removable towers' roofs in view: rays over a grid that land on a tower's upward face
  const ray = new s.three.Raycaster(); ray.firstHitOnly = true;
  const meshes = s.tall.map((t) => t.mesh), pts = [], ids = [];
  for (let j = 0; j < 30; j++) for (let i = 0; i < 48; i++) {
    const p = [-0.98 + (i * 1.96) / 47, -0.98 + (j * 1.96) / 29];
    ray.setFromCamera({ x: p[0], y: p[1] }, c);
    const h = ray.intersectObjects(meshes, false).sort((a, b) => a.distance - b.distance)[0];
    if (h && h.face && h.face.normal.y > 0.9) { pts.push(p); ids.push(s.tall.find((t) => t.mesh === h.object).data.id); }
  }
  const read = async () => (await s.pipeline.probeMany(pts)).map((x) => x.luminanceCdM2);
  const on = await read(); // highlighted as loaded: nothing repainted, the camera not moved
  s.setSetting('highlight', false); await frames(3); await s.loop.settle();
  const off = await read();
  s.setSetting('highlight', true);
  const per = {};
  ids.forEach((id, k) => { (per[id] ||= { on: 0, off: 0, n: 0 }); per[id].on += on[k]; per[id].off += off[k]; per[id].n++; });
  return Object.fromEntries(Object.entries(per).filter(([, v]) => v.n >= 3).map(([id, v]) => [id, { ratio: v.on / v.off, on: v.on / v.n, off: v.off / v.n, n: v.n }]));
};

for (const backend of ['webgpu', 'webgl2']) {
  test(`${backend}: on a fresh load under an overcast, a highlighted roof keeps the clear day's relation to itself unhighlighted`, async ({ browser }) => {
    const run = async (weather) => {
      const page = await browser.newPage();
      await boot(page, 'lv', `backend=${backend === 'webgl2' ? 'webgl' : 'webgpu'}&nobench=1&q=high`);
      test.skip((await page.evaluate(() => window.__skyline.perf.gpu().backend)) !== backend, `the browser draws with another backend than ${backend}`);
      const r = await page.evaluate(measureFn, { weather });
      await page.close();
      return r;
    };
    const clear = await run('clear'), cloudy = await run('overcast');
    const ids = Object.keys(clear).filter((id) => cloudy[id]);
    const rows = ids.map((id) => ({ id, clear: +clear[id].ratio.toFixed(3), cloudy: +cloudy[id].ratio.toFixed(3), cloudyOn: Math.round(cloudy[id].on) }));
    test.info().annotations.push({ type: 'roofs', description: JSON.stringify(rows) });
    expect(ids.length, 'highlighted roofs seen in both').toBeGreaterThan(3);
    for (const r of rows) {
      expect(r.cloudy / r.clear, `${r.id}: overcast against clear`).toBeGreaterThan(0.75);
      expect(r.cloudy / r.clear, `${r.id}: overcast against clear`).toBeLessThan(1.25);
    }
  });
}
