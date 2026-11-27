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
  const t = s.env.ephemeris.timeOfSunAltitude(alt, Date.UTC(2026, 5, 21, 12), 'setting');
  s.clock.set(t);
  s.invalidate();
  // the frame that draws the staged time: the light (the sky's tables, the sky cube glass reflects, the exposure) is set
  // in the loop's frame, and the probes render with whatever light the last frame set. A fixed 800 ms was not always a
  // frame on a loaded machine: the west mirror then read the boot's afternoon sky in the cube, 7,978 cd/m2 against the
  // sunset's 3,684 (2.17 times; the sky branch's run read 2.15), reproduced by probing before that frame (26 Nov 2026)
  while (s.flying()) await new Promise((d) => setTimeout(d, 100));
  await s.loop.settle();
  if (Math.abs(s.env.state.timeMs - t) > 60_000) throw new Error(`the staged time is not drawn: ${s.env.state.timeMs} for ${t}`);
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

test('at sunset a west-facing mirror reflects the sunset sky, brighter than an east-facing one reflects', async ({ page }) => {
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
      // the sky itself toward the reflected ray: due west or east, as far up as the camera looks up at the mirror
      const up = Math.atan2(30, 400), dx = facing === 'west' ? -1 : 1;
      c.position.set(0, g + 2000, 0); c.lookAt(dx * Math.cos(up) * 1e5, g + 2000 + Math.sin(up) * 1e5, 0); c.updateMatrixWorld(true);
      s.invalidate();
      await new Promise((d) => requestAnimationFrame(() => requestAnimationFrame(d)));
      const [w] = await s.pipeline.probeMany([[0, 0]]);
      out[`${facing}Sky`] = w.luminanceCdM2;
    }
    return out;
  });
  test.info().annotations.push({ type: 'mirrors at sunset (cd/m2)', description: JSON.stringify(r) });
  // the glass reflects the sky cube; each mirror reads the sky toward its reflected ray (measured: west 3,497 against
  // the sky's 3,684, east 1,356 against 1,820). The sky due west, 4 degrees up, is 2.0 times the sky due east at this
  // sunset; "three times" held only while the cube's pixel angle spread the Sun's disc over a radian (the west mirror
  // read 1,150,978 cd/m2, 26 Nov 2026)
  expect(r.west / r.westSky, 'the west mirror against the sky it reflects').toBeGreaterThan(0.7);
  expect(r.west / r.westSky, 'the west mirror against the sky it reflects').toBeLessThan(1.3);
  expect(r.east / r.eastSky, 'the east mirror against the sky it reflects').toBeGreaterThan(0.6);
  expect(r.east / r.eastSky, 'the east mirror against the sky it reflects').toBeLessThan(1.3);
  expect(r.west).toBeGreaterThan(1.5 * r.east);
});

// The phase 3 review: with the Sun low the level-card prior under-read the scene by about two stops, so Eye mode
// opened too far and the sky around the Sun clipped to white. With the view prior (src/render/photometry.js) the
// exposure follows what a level view holds. From 2,300 m and from 10,668 m over Las Vegas, looking 8 and 12 degrees
// down, 40 degrees aside of the setting Sun (the Sun just out of the frame, its glow in it) and straight at it: the
// share of pixels with every channel at 245 or more, on the page's screenshot (the canvas cannot be read back on
// WebGPU outside the task that drew it). Before the view prior: 6.3 % and 11.6 % beside, 22.7 % at it from 10,668 m.
test('the Sun at +2 degrees: near-white under 3 % beside the Sun, under 20 % with it in view', async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 600 });
  await boot(page, 'lv');
  await page.addStyleTag({ content: '#tip,#hint,#top,#bar,#tools,.views,#dock{visibility:hidden!important}' });
  await atSun(page, 2);
  const shares = {};
  for (const [name, height, pitch, aside] of [['beside, 2300 m', 2300, -8, 40], ['beside, 10668 m', 10668, -12, 40], ['at, 10668 m', 10668, -12, 0]]) {
    await page.evaluate(async ({ height, pitch, aside }) => {
      const s = window.__skyline, c = s.camera, D = Math.PI / 180;
      s.cameraLimits.enabled = false; s.controls.enabled = false; s.controls.update = () => false;
      const sun = s.env.state.sun.dir, az = Math.atan2(sun.x, -sun.z) - aside * D, el = pitch * D;
      c.position.set(9000, s.cameraLimits.groundAt(9000, -2000) + height, -2000); c.up.set(0, 1, 0);
      c.lookAt(c.position.x + Math.sin(az) * Math.cos(el), c.position.y + Math.sin(el), c.position.z - Math.cos(az) * Math.cos(el));
      c.fov = 50; c.updateProjectionMatrix(); c.updateMatrixWorld(true);
      s.invalidate();
      for (let i = 0; i < 6; i++) await new Promise((d) => requestAnimationFrame(d));
    }, { height, pitch, aside });
    const png = (await page.screenshot()).toString('base64');
    shares[name] = await page.evaluate(async (png) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const g = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
      g.drawImage(bmp, 0, 0);
      const px = g.getImageData(0, 0, bmp.width, bmp.height).data;
      let n = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i] >= 245 && px[i + 1] >= 245 && px[i + 2] >= 245) n++;
      return n / (px.length / 4);
    }, png);
  }
  test.info().annotations.push({ type: 'near-white share at +2', description: JSON.stringify(shares) });
  expect(shares['beside, 2300 m']).toBeLessThan(0.03);
  expect(shares['beside, 10668 m']).toBeLessThan(0.03);
  expect(shares['at, 10668 m']).toBeLessThan(0.2);
});
