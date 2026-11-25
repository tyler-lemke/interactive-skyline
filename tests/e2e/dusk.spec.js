// T3.9: dusk (plan 01, sections 7.12 and 10). Windows come on one by one: the lit windows in the Strat view grow from
// the Sun at -2 degrees to -5 to -9; the sky glass reflects is the atmosphere's: at sunset a west-facing mirror (the
// sky cube through env.nodes.skyReflection, what the buildings' glass reads) is at least three times as bright as an
// east-facing one. On the GPU (the gpu-functional project).
import { test, expect } from '@playwright/test';
import { boot, frames } from '../helpers/app.js';

test.setTimeout(600_000);

const atSun = (page, alt) => page.evaluate(async (alt) => {
  const s = window.__skyline;
  s.attractions.freeze(47);
  s.env.enterClock();
  s.clock.set(s.env.ephemeris.timeOfSunAltitude(alt, Date.UTC(2026, 5, 21, 12), 'setting'));
  s.invalidate();
  await new Promise((d) => setTimeout(d, 800));
  while (s.flying()) await new Promise((d) => setTimeout(d, 100));
}, alt);

test('the lit windows grow from -2 to -5 to -9 degrees', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 600 });
  await boot(page, 'lv');
  await page.evaluate(() => window.__skyline.setView('strat'));
  const counts = [];
  for (const alt of [-2, -5, -9]) {
    await atSun(page, alt);
    await frames(page, 3);
    counts.push(await page.evaluate(async () => {
      const s = window.__skyline;
      // the city's own light: the frame with its lights on less the frame with them off (lights: 0); the signs and the
      // street glow are fully on from -2 to -9 degrees, so what grows is the windows
      const grab = async () => {
        await new Promise((d) => requestAnimationFrame(() => requestAnimationFrame(d)));
        const blob = await s.capture();
        const bmp = await createImageBitmap(blob), c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d');
        g.drawImage(bmp, 0, 0);
        return g.getImageData(0, 0, bmp.width, bmp.height).data;
      };
      const on = await grab();
      s.env.freeze({ lights: 0 }); s.invalidate();
      const off = await grab();
      s.env.freeze({ lights: 1 }); s.invalidate();
      let n = 0;
      for (let i = 0; i < on.length; i += 4) {
        const d = 0.2126 * (on[i] - off[i]) + 0.7152 * (on[i + 1] - off[i + 1]) + 0.0722 * (on[i + 2] - off[i + 2]);
        if (d > 40) n++;
      }
      return { n, windows: s.env.state.lights.windows };
    }));
  }
  test.info().annotations.push({ type: 'lit windows at -2, -5, -9', description: JSON.stringify(counts) });
  expect(counts[1].n).toBeGreaterThan(counts[0].n);
  expect(counts[2].n).toBeGreaterThan(counts[1].n);
});

test('at sunset a west-facing mirror reflects at least three times the light of an east-facing one', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 200 });
  await boot(page, 'lv');
  await atSun(page, 1);
  const r = await page.evaluate(async () => {
    const s = window.__skyline, c = s.camera, { Mesh, PlaneGeometry, MeshBasicNodeMaterial } = s.webgpu;
    const { positionWorld, cameraPosition, normalize, reflect, normalWorld } = s.tsl;
    s.cameraLimits.enabled = false; s.controls.enabled = false; s.controls.update = () => false;
    const g = s.cameraLimits.groundAt(0, 0) + 600;
    const mirror = (facing) => {
      const m = new MeshBasicNodeMaterial({ fog: false });
      m.colorNode = s.env.nodes.skyReflection(normalize(reflect(normalize(positionWorld.sub(cameraPosition)), normalize(normalWorld))));
      const q = new Mesh(new PlaneGeometry(100, 100), m);
      q.position.set(0, g, 0);
      q.rotation.y = facing === 'west' ? -Math.PI / 2 : Math.PI / 2;
      return q;
    };
    const out = {};
    for (const facing of ['west', 'east']) {
      const q = mirror(facing);
      s.scene.add(q);
      const x = facing === 'west' ? -400 : 400;
      // a little below the mirror: the reflected ray rises a few degrees above the horizon
      c.position.set(x, g - 30, 0); c.up.set(0, 1, 0); c.lookAt(0, g, 0); c.fov = 20; c.updateProjectionMatrix(); c.updateMatrixWorld(true);
      const [v] = await s.pipeline.probeMany([[0, 0]]);
      out[facing] = v.luminanceCdM2;
      s.scene.remove(q);
    }
    return out;
  });
  test.info().annotations.push({ type: 'mirrors at sunset (cd/m2)', description: JSON.stringify(r) });
  expect(r.west).toBeGreaterThan(3 * r.east);
});
