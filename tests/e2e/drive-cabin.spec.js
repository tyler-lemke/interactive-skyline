// The cabin on real data (route i15n; plan 02, D4.2, D4.5, D4.6): no depth artefacts between cabin and world over a
// look sweep of +/-150 degrees, a constant eye offset with Reduce motion on, the instruments' drawn values, the
// cabin/clean toggle leaving the pose and the time alone, every input of section 4.4 by mouse, touch and keyboard,
// and the view in the address. Asserted on state and on pixel agreement within one frame, never on goldens.
import { test, expect } from '@playwright/test';
import { openCity, openAt, watchConsole, definePixels, DRIVE_TIMEOUT } from '../helpers/drive.js';

test.describe.configure({ timeout: DRIVE_TIMEOUT });

const run = (page, fn, arg) => page.evaluate(fn, arg);
const pose = (page) => run(page, () => window.__skyline.drive.pose());
const settled = (page) => run(page, async () => { await window.__skyline.drive.whenSettled(); return window.__skyline.drive.pose(); });
/** The address's parameters, without `renderer` (the specs' own, see helpers/drive.js openAt). */
const params = (page) => run(page, () => { const q = new URLSearchParams(location.search); q.delete('renderer'); return Object.fromEntries(q); });
/** Everything pose() reports that the view may not change (the view itself, its lens and the eye it puts the camera at may). */
const carOf = (p) => { const { view, lens, eye, ...rest } = p; return rest; };

/**
 * In the page: the share of cabin pixels that the world shows through. On plan 01's renderer the cabin is drawn in the
 * scene pass with the world, first, on the app's camera with a 0.1 m near plane (third stretch, decisions 3 and 7). The
 * frame is compared with the car drawn alone (everything but the car and the lights hidden), twice, over two clear
 * colours: the car's silhouette is where those two agree (shrunk by a pixel, so the antialiased rim does not count; the
 * glass, which lets the clear colour through, is left out by the same rule). Inside it the frame must agree with the car
 * alone. A depth artefact (the world poking through the dashboard, pillars or mirrors' housings) makes them differ. Bloom
 * is off for the measurement (the world's halo over the dashboard is light, not depth), and the mirror faces are hidden
 * (with the world hidden their stage draws an empty road).
 */
const cabinLeak = (page) => definePixels(page).then(() => run(page, async () => {
  const s = window.__skyline, d = s.drive, r = s.renderer, cabin = d.cabin(), car = cabin.car;
  await d.whenSettled();
  for (let i = 0; i < 2; i++) await new Promise((res) => requestAnimationFrame(res));
  const bloom = s.pipeline.settings.bloom;
  s.pipeline.configure({ bloom: 0 });
  const faces = Object.values(cabin.mirrors).map((m) => [m.mesh, m.mesh.visible]);
  for (const [m] of faces) m.visible = false;
  const frame = await window.__pixels();
  const chain = new Set();
  for (let o = car; o; o = o.parent) chain.add(o);
  const hidden = [];
  for (const o of chain) for (const c of o.parent ? o.parent.children : []) if (!chain.has(c) && !c.isLight && c.visible) { hidden.push(c); c.visible = false; }
  // a THREE.Color to keep the clear colour in, without importing three here: any light's colour is one
  const clear = r.getClearColor(s.scene.children.find((o) => o.isLight).color.clone());
  const clearAlpha = r.getClearAlpha();
  r.setClearColor(0xff00ff, 1);
  const alone = await window.__pixels();
  r.setClearColor(0x00ff00, 1);
  const other = await window.__pixels();
  r.setClearColor(clear, clearAlpha);
  for (const c of hidden) c.visible = true;
  for (const [m, v] of faces) m.visible = v;
  s.pipeline.configure({ bloom });
  s.invalidate();
  const W = s.renderer.domElement.width, H = s.renderer.domElement.height;
  const same = (i) => alone[i] === other[i] && alone[i + 1] === other[i + 1] && alone[i + 2] === other[i + 2];
  let inside = 0, leaks = 0;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = (y * W + x) * 4;
      if (!same(i) || !same(i - 4) || !same(i + 4) || !same(i - W * 4) || !same(i + W * 4)) continue;
      inside++;
      if (Math.abs(frame[i] - alone[i]) > 3 || Math.abs(frame[i + 1] - alone[i + 1]) > 3 || Math.abs(frame[i + 2] - alone[i + 2]) > 3) leaks++;
    }
  }
  return { inside: inside / ((W - 2) * (H - 2)), leaks: inside ? leaks / inside : 0, model: cabin.model };
}));

test('lv drive cabin: depth, motion, instruments, toggle, inputs', async ({ page }) => {
  const problems = watchConsole(page);
  await openCity(page, 'lv');
  await run(page, async () => {
    const d = window.__skyline.drive;
    await d.start('i15n', { s: 44200 });
    d.pause();
    await d.whenSettled();
  });

  await test.step('the cabin is the default view, in the address too', async () => {
    const p = await pose(page);
    expect(p.view).toBe('cabin');
    expect(p.lens).toBe(28);
    expect((await params(page)).view).toBe('cabin');
    const cabin = await run(page, () => {
      const c = window.__skyline.drive.cabin();
      const pt = (v) => [v.x, v.y, v.z];
      return {
        model: c.model, mirrors: Object.keys(c.mirrors), kinds: Object.values(c.mirrors).map((m) => m.kind),
        meshes: Object.values(c.mirrors).every((m) => m.mesh && m.mesh.isMesh), corner: pt(c.windshield.corners.topLeft),
        // one pass: the car is in the drive's scene group, drawn on the app's camera (no camera of its own)
        near: window.__skyline.camera.near, inScene: !!c.car && c.car.parent?.parent === window.__skyline.scene, ownCamera: c.cabinCamera,
      };
    });
    expect(['low', 'high']).toContain(cabin.model);
    expect(cabin.mirrors).toEqual(['left', 'right', 'center']);
    expect(cabin.kinds).toEqual(['flat', 'convex', 'flat']);
    expect(cabin.meshes).toBe(true);
    expect(cabin.corner).toEqual([-0.4025, 1.44, -0.68]);
    expect(cabin.near).toBe(0.1); // src/drive/session.js NEAR_M
    expect(cabin.inScene).toBe(true);
    expect(cabin.ownCamera).toBe(null);
  });

  await test.step('no depth artefacts between cabin and world over a look sweep of +/-150 degrees', async () => {
    for (const yaw of [0, -150, -100, -50, 50, 100, 150]) {
      await run(page, (y) => window.__skyline.drive.look({ yaw: y, pitch: y === 0 ? -10 : 0 }), yaw);
      const r = await cabinLeak(page);
      expect(r.inside, `cabin on screen at yaw ${yaw}`).toBeGreaterThan(0.02);
      expect(r.leaks, `world through the cabin at yaw ${yaw}`).toBeLessThan(0.001);
    }
    await run(page, () => window.__skyline.drive.look({ yaw: 0, pitch: 0 }));
  });

  await test.step('the instruments draw the pose\'s speed in the chosen units and the city\'s local time', async () => {
    const read = (units) => run(page, async (u) => {
      const s = window.__skyline, d = s.drive;
      s.setSetting('units', u);
      d.seek({ s: d.pose().s + 1 }); // a jump: the displays redraw at once
      await d.whenSettled();
      const p = d.pose();
      const clock = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: '2-digit' }).format(p.t);
      return { r: d.cabin().readout, mph: p.mph, kmh: p.speed * 3.6, clock };
    }, units);
    const ft = await read('ft');
    expect(ft.r.unit).toBe('mph');
    expect(Math.abs(+ft.r.speed - ft.mph)).toBeLessThanOrEqual(1);
    expect(ft.r.clock).toBe(ft.clock);
    // plan 01's weather gives the air temperature (the classic renderer's environment had none, and showed nothing)
    expect(ft.r.temp).toMatch(/^-?\d+°F$/);
    expect(ft.r.next).toMatch(/^Exit /);
    const m = await read('m');
    expect(m.r.unit).toBe('km/h');
    expect(Math.abs(+m.r.speed - m.kmh)).toBeLessThanOrEqual(1);
    expect(m.r.temp).toMatch(/^-?\d+°C$/);
    expect(Math.abs((parseInt(ft.r.temp, 10) - 32) / 1.8 - parseInt(m.r.temp, 10))).toBeLessThanOrEqual(1);
    await read('ft');
  });

  await test.step('cabin and clean change neither the pose nor the simulation time', async () => {
    const a = await pose(page);
    await run(page, () => window.__skyline.drive.setView('clean'));
    const b = await pose(page);
    expect(b.view).toBe('clean');
    expect(b.lens).toBe(50);
    expect(carOf(b)).toEqual(carOf(a));
    await page.keyboard.press('c');
    const c = await pose(page);
    expect(c.view).toBe('cabin');
    expect(carOf(c)).toEqual(carOf(a));
    expect((await params(page)).view).toBe('cabin');
  });

  await test.step('with Reduce motion on, the camera\'s offset from the path is constant', async () => {
    const offsets = (on) => run(page, async (flag) => {
      const d = window.__skyline.drive;
      d.setReduceMotion(flag);
      const out = [];
      for (const s of [20000, 30120, 44200, 52345, 60000]) { d.seek({ s }); out.push(d.eyeOffset()); }
      return out;
    }, on);
    const still = await offsets(true);
    for (const o of still) {
      expect(o.right).toBeCloseTo(still[0].right, 6);
      expect(o.up).toBeCloseTo(still[0].up, 6);
      expect(o.forward).toBeCloseTo(still[0].forward, 6);
    }
    expect((await pose(page)).reduceMotion).toBe(true);
    const moving = await offsets(false);
    expect(moving.some((o) => Math.abs(o.up - moving[0].up) > 1e-5 || Math.abs(o.right - moving[0].right) > 1e-5)).toBe(true);
    await run(page, async () => { window.__skyline.drive.seek({ s: 44200 }); await window.__skyline.drive.whenSettled(); });
  });

  // points in the sky above the road: a tap there picks no building
  const box = await page.locator('#scene').boundingBox();
  const sky = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.22 };

  await test.step('keyboard: look, zoom, look ahead, glances and the view', async () => {
    await run(page, () => { document.activeElement?.blur(); window.__skyline.drive.look({ yaw: 0, pitch: 0, lens: 28 }); });
    await page.keyboard.press('a');
    await page.keyboard.press('w');
    let p = await pose(page);
    expect([p.yaw, p.pitch]).toEqual([5, 5]);
    await page.keyboard.press('d');
    await page.keyboard.press('s');
    await page.keyboard.press('+');
    p = await pose(page);
    expect([p.yaw, p.pitch]).toEqual([0, 0]);
    expect(p.lens).toBeCloseTo(35, 6);
    await page.keyboard.press('-');
    await page.keyboard.press('a');
    await page.keyboard.press('r');
    p = await pose(page);
    expect([p.yaw, p.pitch, p.lens]).toEqual([0, 0, 28]);
    // the glance is read in the page as each key is handled (a listener added after Drive's own, so it runs after
    // it). A glance eases back by itself, and read from here after the key it had already gone back once on a busy
    // machine: key 3 read null for 'right' (26 Nov 2026; 3 of 3 alone)
    await page.evaluate(() => {
      globalThis.__glances = [];
      addEventListener('keydown', (ev) => { if ('1234'.includes(ev.key)) globalThis.__glances.push(window.__skyline.drive.pose().glance); });
    });
    for (const key of ['2', '3', '4', '1']) await page.keyboard.press(key);
    expect(await page.evaluate(() => globalThis.__glances), 'keys 2, 3, 4, 1').toEqual(['left', 'right', 'center', 'ahead']);
    // a glance eases back by itself, and the head is where it was
    await run(page, () => new Promise((res) => setTimeout(res, 2000)));
    p = await pose(page);
    expect(p.glance).toBe(null);
    expect([p.yaw, p.pitch]).toEqual([0, 0]);
    await page.keyboard.press('c');
    expect((await pose(page)).view).toBe('clean');
    await page.keyboard.press('c');
    expect((await pose(page)).view).toBe('cabin');
  });

  await test.step('mouse: drag to look, wheel to zoom, double-click to look ahead, the view popover', async () => {
    await page.mouse.move(sky.x, sky.y);
    await page.mouse.down();
    await page.mouse.move(sky.x + 60, sky.y + 30, { steps: 4 });
    await page.mouse.up();
    let p = await pose(page);
    expect(p.yaw).toBeGreaterThan(3);
    expect(p.pitch).toBeGreaterThan(1);
    // a drag whose pointer events arrive in one batch (a busy main thread delivers down, move and up together) turns
    // the head as far: each handler acts at once (src/drive/input.js), the move carrying the whole distance
    const batched = await page.evaluate(({ x, y }) => {
      const s = window.__skyline, c = s.renderer.domElement, before = s.drive.pose();
      const ev = (type, dx, dy) => new PointerEvent(type, { pointerId: 41, pointerType: 'mouse', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x + dx, clientY: y + dy, bubbles: true, cancelable: true });
      c.dispatchEvent(ev('pointerdown', 0, 0)); c.dispatchEvent(ev('pointermove', 60, 30)); c.dispatchEvent(ev('pointerup', 60, 30));
      const after = s.drive.pose();
      return { yaw: after.yaw - before.yaw, pitch: after.pitch - before.pitch };
    }, sky);
    expect(batched.yaw, 'yaw turned by a drag delivered in one batch').toBeGreaterThan(3);
    expect(batched.pitch, 'pitch turned by a drag delivered in one batch').toBeGreaterThan(1);
    await page.mouse.wheel(0, -300);
    expect((await pose(page)).lens).toBeGreaterThan(28);
    await page.mouse.dblclick(sky.x, sky.y);
    p = await pose(page);
    expect([p.yaw, p.pitch]).toEqual([0, 0]);
    await run(page, () => window.__skyline.drive.look({ lens: 28 }));

    const button = page.locator('#drivebar .view');
    await button.click();
    await expect(page.locator('#drive-view')).toBeVisible();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    // the glance read in the page at the click (a window listener, after the button's own): a glance lasts 1.65 s
    // (vehicle/rig.js GLANCE_TIMES) and read from here after the click it had already eased back once on a busy machine
    // (null for 'left': 1 run in 30 at load 22 to 45, two workers, 27 Nov 2026), as key 3's had (above)
    await page.evaluate(() => {
      globalThis.__clickGlance = null;
      addEventListener('click', (ev) => {
        if (ev.target.closest && ev.target.closest('#drive-view .glances [data-glance]')) globalThis.__clickGlance = { glance: window.__skyline.drive.pose().glance, at: performance.now() };
      }, { once: true });
    });
    await page.locator('#drive-view .glances [data-glance="left"]').click();
    const clicked = await page.evaluate(() => ({ ...globalThis.__clickGlance, readAfterMs: Math.round(performance.now() - globalThis.__clickGlance.at) }));
    test.info().annotations.push({ type: 'popover glance', description: JSON.stringify(clicked) });
    expect(clicked.glance, `the glance at the click (read ${clicked.readAfterMs} ms after it)`).toBe('left');
    await page.locator('#drive-view label', { hasText: 'Clean' }).click();
    expect((await pose(page)).view).toBe('clean');
    await expect(page.locator('#drive-view .glances')).toBeHidden(); // no mirrors without a car
    await page.locator('#drive-view label', { hasText: 'Cabin' }).click();
    expect((await pose(page)).view).toBe('cabin');
    await page.locator('#drive-view label', { hasText: 'Reduce motion' }).click();
    expect((await pose(page)).reduceMotion).toBe(true);
    await page.locator('#drive-view label', { hasText: 'Reduce motion' }).click();
    expect((await pose(page)).reduceMotion).toBe(false);
    await page.keyboard.press('Escape');
    await expect(page.locator('#drive-view')).toBeHidden();
  });

  await test.step('touch: one finger looks, two pinch the lens, a double-tap looks ahead', async () => {
    const touch = (events) => run(page, (list) => {
      const c = document.getElementById('scene');
      for (const [type, id, x, y] of list) {
        c.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 11, clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1, bubbles: true, cancelable: true }));
      }
    }, events);
    const { x, y } = sky;
    await touch([['pointerdown', 11, x, y], ['pointermove', 11, x + 20, y], ['pointermove', 11, x + 50, y + 10], ['pointerup', 11, x + 50, y + 10]]);
    let p = await pose(page);
    expect(p.yaw).toBeGreaterThan(2);
    const lens = p.lens;
    await touch([['pointerdown', 11, x - 40, y], ['pointerdown', 12, x + 40, y], ['pointermove', 11, x - 80, y], ['pointermove', 12, x + 80, y], ['pointerup', 11, x - 80, y], ['pointerup', 12, x + 80, y]]);
    p = await pose(page);
    expect(p.lens).toBeGreaterThan(lens * 1.5);
    await touch([['pointerdown', 11, x, y], ['pointerup', 11, x, y], ['pointerdown', 11, x + 3, y + 2], ['pointerup', 11, x + 3, y + 2]]);
    p = await pose(page);
    expect([p.yaw, p.pitch]).toEqual([0, 0]);
  });

  expect(problems).toEqual([]);
});

test('lv drive cabin: view=clean in a link opens the clean camera', async ({ page }) => {
  const problems = watchConsole(page);
  await openAt(page, 'city=lv&mode=drive&route=i15n&s=44200&t=2026-11-21T20:30:00Z&view=clean');
  await run(page, async () => {
    const d = window.__skyline.drive;
    while (!d.active() || !d.pose() || document.getElementById('drivebar').classList.contains('busy')) await new Promise((r) => requestAnimationFrame(r));
  });
  const p = await settled(page);
  expect(p.view).toBe('clean');
  expect(p.lens).toBe(50);
  expect((await params(page)).view).toBe('clean');
  await run(page, () => window.__skyline.drive.setView('cabin'));
  expect((await params(page)).view).toBe('cabin');
  expect(problems).toEqual([]);
});

// The mirrors and the windshield (plan 02, D4.3 and D4.4). A magenta box 30 m behind the car in the next lane must
// show in the correct mirror on the correct side, read back from the mirrors' own render targets; a settled frame's
// mirrors are all current; the windshield layer is drawn in the cabin pass only.
test('lv drive cabin: mirrors show the road behind on the correct side; settled mirrors are current', async ({ page }) => {
  const problems = watchConsole(page);
  await openCity(page, 'lv');
  await run(page, async () => {
    const d = window.__skyline.drive;
    await d.start('i15n', { s: 44200, t: Date.parse('2026-11-20T23:30:00Z') }); // a Friday afternoon, traffic behind
    d.pause();
    while (!d.cabin()) await new Promise((r) => setTimeout(r, 100));
    await d.whenSettled();
  });

  /** Put the marker `lateral` metres to the car's right, 30 m behind, and find it in each mirror. */
  const markerIn = (lateral) => run(page, async (lat) => {
    const s = window.__skyline, d = s.drive, g = d.cabin().glass.mirrors;
    const p = d.pose(), f = p.forward, u = p.up;
    const r = { x: f.y * u.z - f.z * u.y, y: f.z * u.x - f.x * u.z, z: f.x * u.y - f.y * u.x }; // forward x up = right
    const at = (k) => p.position[k] - f[k] * 30 + r[k] * lat + u[k] * 1.0;
    g.marker({ x: at('x'), y: at('y'), z: at('z') }, 1.6);
    s.invalidate();
    await d.whenSettled();
    const found = {};
    for (const name of ['left', 'right', 'center']) {
      const img = await g.read(name); // linear, scene-referred floats
      let n = 0, sx = 0;
      for (let i = 0; i < img.width * img.height; i++) {
        const R = img.data[4 * i], G = img.data[4 * i + 1], B = img.data[4 * i + 2];
        if (R > 0.5 && B > 0.5 && G < 0.2 * Math.min(R, B)) { n++; sx += i % img.width; }
      }
      // as the driver sees the face: u to the right (the image is flipped in u on the face)
      found[name] = { share: n / (img.width * img.height), u: n ? 1 - sx / n / img.width : null };
    }
    g.marker(null);
    return found;
  }, lateral);

  await test.step('a vehicle 30 m behind in the lane to the left: in the left mirror, left of the interior mirror\'s middle', async () => {
    const m = await markerIn(-3.7);
    expect(m.left.share, 'left mirror').toBeGreaterThan(0.01);
    expect(m.right.share, 'right mirror').toBe(0);
    expect(m.center.share, 'interior mirror').toBeGreaterThan(0.005);
    expect(m.center.u).toBeLessThan(0.5);
  });

  await test.step('a vehicle 30 m behind in the lane to the right: in the right mirror, right of the interior mirror\'s middle', async () => {
    const m = await markerIn(3.7);
    expect(m.right.share, 'right mirror').toBeGreaterThan(0.002);
    expect(m.left.share, 'left mirror').toBe(0);
    expect(m.center.share, 'interior mirror').toBeGreaterThan(0.005);
    expect(m.center.u).toBeGreaterThan(0.5);
  });

  await test.step('farther out in the left mirror is farther left on its face', async () => {
    const near = await markerIn(-3.0), far = await markerIn(-5.5);
    expect(near.left.share).toBeGreaterThan(0);
    expect(far.left.share).toBeGreaterThan(0);
    expect(far.left.u).toBeLessThan(near.left.u);
  });

  await test.step('a settled frame\'s mirrors are all current: drawn on the last frame, at its simulation time', async () => {
    for (const at of [{ s: 44800 }, { s: 60000, t: Date.parse('2026-11-21T01:30:00Z') }]) {
      const r = await run(page, async (a) => {
        const d = window.__skyline.drive, g = d.cabin().glass.mirrors;
        // played a little first, so the rotation has left the mirrors at different frames
        d.play();
        for (let i = 0; i < 5; i++) await new Promise((res) => requestAnimationFrame(res));
        d.pause();
        d.seek(a);
        await d.whenSettled();
        return { t: d.pose().t, frame: g.frame, stamps: g.stamps(), playing: d.pose().playing };
      }, at);
      expect(r.playing).toBe(false);
      for (const name of ['left', 'right', 'center']) {
        expect(r.stamps[name].simMs, name).toBe(r.t);
        expect(r.stamps[name].frame, name).toBe(r.frame);
      }
    }
  });

  await test.step('the windshield is a mesh of the car; the clean camera draws neither glass nor mirrors', async () => {
    const r = await run(page, async () => {
      const d = window.__skyline.drive, c = d.cabin(), g = c.glass;
      let inCabin = false;
      for (let o = g.windshield.mesh; o; o = o.parent) if (o === c.car) inCabin = true;
      const before = g.mirrors.frame;
      d.setView('clean');
      d.seek({ s: d.pose().s + 5 });
      await d.whenSettled();
      const after = g.mirrors.frame;
      d.setView('cabin');
      await d.whenSettled();
      return { inCabin, before, after, w: c.stats().windshield, model: c.model, presets: Object.keys(g.options) };
    });
    expect(r.inCabin).toBe(true);
    expect(r.after).toBe(r.before);
    expect(r.w.enabled).toBe(true);
    expect(r.presets).toEqual(['mirrors', 'windshield', 'rain']);
  });

  expect(problems).toEqual([]);
});

// Rain on the windshield (plan 02, D8.2): drops, film and wipers are a pure function of simulation time, so the same

/** In the page: a hash of every table the frame samples (the atmosphere's, the haze volume, the sky cube's faces, the cloud
 * shadow map, the sky glow's and the ground light's textures), the cascades' fits, every visible object's matrix (and an
 * instanced mesh's instances), the mirrors' and the rain layer's targets, the state's wetness and rain, the shared
 * uniforms, and the exposure and white balance. */
const tableHashes = (page) => page.evaluate(async () => {
  const sk = window.__skyline, R = sk.renderer, H = {};
  const fnv = (arr) => { const u = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength); let h = 2166136261; for (let i = 0; i < u.length; i++) { h ^= u[i]; h = Math.imul(h, 16777619); } return (h >>> 0).toString(16); };
  const rt = async (t, face = 0) => { try { return fnv(await R.readRenderTargetPixelsAsync(t, 0, 0, t.width, t.height, 0, face)); } catch (e) { return 'unreadable'; } };
  const dt = (tex) => (tex && tex.image && tex.image.data ? fnv(tex.image.data) : 'no data');
  const A = sk.atmosphere;
  if (A) {
    H.transmittance = await rt(A.luts.transmittance); H.multiScatter = await rt(A.luts.ms);
    for (let i = 0; i < A.luts.views.length; i++) H[`skyView${i}`] = await rt(A.luts.views[i]);
    H.haze = await rt(A.froxels.target);
  }
  if (sk.uniforms.skyCubeTarget) for (let f = 0; f < 6; f++) H[`cube${f}`] = await rt(sk.uniforms.skyCubeTarget, f);
  if (sk.clouds && sk.clouds.shadow) H.cloudShadowMap = await rt(sk.clouds.shadow.target);
  if (sk.shadows && sk.shadows.debug && sk.shadows.debug.cascades) for (const c of sk.shadows.debug.cascades()) H[`cascade${c.i}`] = JSON.stringify([c.win, c.half, c.texel, c.centre, c.renders]);
  // the scene as drawn: every visible object's world matrix, and an instanced mesh's count and instance matrices (a
  // caster placed or chosen differently after a re-seek shows here), keyed by its path of names
  const path = (o) => { const p = []; for (let q = o; q && q !== sk.scene; q = q.parent) p.push(`${q.name || q.type}#${q.parent ? q.parent.children.indexOf(q) : 0}`); return p.reverse().join('/'); };
  const shown = (o) => { for (let q = o; q; q = q.parent) if (!q.visible) return false; return true; };
  sk.scene.traverse((o) => {
    if (!(o.isMesh || o.isPoints || o.isLine || o.isSprite) || !shown(o)) return;
    const parts = [fnv(new Float32Array(o.matrixWorld.elements)), o.castShadow ? 'c' : '', o.receiveShadow ? 'r' : ''];
    if (o.isInstancedMesh) parts.push(o.count, fnv(o.instanceMatrix.array.subarray(0, o.count * 16)));
    if (o.geometry && o.geometry.drawRange) parts.push(o.geometry.drawRange.start, o.geometry.drawRange.count);
    if (o.geometry && o.geometry.isInstancedBufferGeometry) parts.push(o.geometry.instanceCount);
    // the material's program key: Drive's surface terms (lamp pools, the wet road, ...) in the order they are summed
    for (const m of [].concat(o.material || [])) if (typeof m.customProgramCacheKey === 'function') { try { parts.push(m.customProgramCacheKey()); } catch { parts.push('key?'); } }
    H[`obj:${path(o)}`] = parts.join(' ');
  });
  // Drive's weather part: its state and the wet road's uniforms (the term filters the surface terms' light)
  let wpart = null;
  sk.scene.traverse((o) => { if (o.userData?.weatherPart) wpart = o.userData.weatherPart; });
  if (wpart) {
    const ws = wpart.state();
    H['weather.state'] = JSON.stringify({ wetness: ws && ws.wetness, precip: ws && ws.precipMmPerHour });
    const wu = typeof wpart.wetUniforms === 'function' ? wpart.wetUniforms() : wpart.wetUniforms;
    if (wu) for (const [k, u] of Object.entries(wu)) H[`wet.${k}`] = u && u.value && u.value.toArray ? JSON.stringify(u.value.toArray()) : String(u && u.value);
  }
  // Drive's street lamps as the sprites draw them: the draw list (lamp index, weight: a thinned cell's lamp carries k),
  // raw (the order blended) and sorted by index (the set), and the cull count
  const lamps = sk.drive && sk.drive.part && sk.drive.part('lamps');
  if (lamps && lamps.drawnWeights) {
    const dw = [...lamps.drawnWeights()];
    H['lamps.drawList'] = fnv(new Float64Array(dw.flat()));
    H['lamps.drawSet'] = fnv(new Float64Array(dw.slice().sort((a, b) => a[0] - b[0]).flat()));
    H['lamps.count'] = String(dw.length);
    const st = lamps.stats();
    H['lamps.cells'] = JSON.stringify([st.cells, st.lampsInView, st.sprites]);
    // what the lamps draw from: the pool ring as the GPU holds it, the sprites' instance textures
    if (lamps.poolRingPixels) {
      await lamps.poolRingPixels(); // the first read after the readback's material is made can come back empty
      const px = await lamps.poolRingPixels();
      let nz = 0; for (let i = 0; i < px.length; i++) if (px[i] !== 0) nz++;
      H['lamps.poolRing'] = fnv(px); H['lamps.poolRingNonZero'] = String(nz);
    }
    if (lamps.instanceData) lamps.instanceData().forEach((d, i) => { H[`lamps.instances${i}`] = fnv(d); });
    // what the lamps read each frame: the sprite layer's uniforms (setFrame) and the pools' channel weights
    if (lamps.frameState) for (const [k, v] of Object.entries(lamps.frameState())) H[`lamps.frame.${k}`] = JSON.stringify(v);
  }
  // Drive's own targets: the mirrors' pictures and the glass's rain layer
  const cab = sk.drive && sk.drive.cabin && sk.drive.cabin();
  if (cab && cab.glass) {
    const ms = cab.glass.mirrors && cab.glass.mirrors.mirrors;
    if (ms) for (const [k, m] of Object.entries(ms)) if (m && m.target) H[`mirror.${k}`] = await rt(m.target);
    if (cab.glass.rain && cab.glass.rain.layer) H.rainLayer = await rt(cab.glass.rain.layer);
  }
  if (sk.night) {
    for (const [k, v] of Object.entries(sk.night.skyglow.textures || {})) H[`glow.${k}`] = Array.isArray(v) ? v.map(dt).join(',') : dt(v && v.value ? v.value : v);
    for (const [k, v] of Object.entries(sk.night.ground || {})) if (v && v.value && v.value.isTexture) H[`ground.${k}`] = dt(v.value);
  }
  H.exposure = String(sk.uniforms.exposure.value); H.whiteBalance = String(sk.pipeline.whiteBalance);
  // the state's weather at the camera (the road's wetness after rain, the rain), and every shared uniform the materials read
  const st = sk.env.state;
  H.wet = JSON.stringify({ wetness: st.wetness, rain: st.rain, flash: st.lightning && st.lightning.flash });
  for (const [k, u] of Object.entries(sk.uniforms)) {
    const v = u && 'value' in u ? u.value : undefined;
    if (v === undefined || (v && v.isTexture) || (v && v.isRenderTarget)) continue;
    H[`uniform.${k}`] = typeof v === 'number' || typeof v === 'boolean' ? String(v) : v && v.toArray ? JSON.stringify(v.toArray()) : JSON.stringify(v);
  }
  return H;
});

// time gives the same pixels over the glass after seeking away and back; dry, the rain layer draws nothing.
test('lv drive cabin: rain on the glass is the same at the same time; dry leaves the glass as it was', async ({ page }) => {
  const problems = watchConsole(page);
  await openCity(page, 'lv');
  const NIGHT = Date.parse('2026-11-22T02:30:00Z');
  await run(page, async (t) => {
    const d = window.__skyline.drive;
    await d.start('i15n', { s: 44200, t });
    d.pause();
    while (!d.cabin()) await new Promise((r) => setTimeout(r, 100));
    await d.whenSettled();
  }, NIGHT);

  /** In the page: set the rain, go to (s, t), settle, and read the canvas over the windshield opening. */
  const glassPixels = (at) => definePixels(page).then(() => run(page, async ({ s, t, rain, glass }) => {
    const sk = window.__skyline, d = sk.drive, c = d.cabin();
    let weather = null;
    sk.scene.traverse((o) => { if (o.userData?.weatherPart) weather = o.userData.weatherPart; });
    weather.setRain(rain);
    await weather.whenApplied(); // plan 01's weather takes the shorthand asynchronously
    c.glass.rain.setEnabled(glass !== false);
    d.seek({ s, t });
    await d.whenSettled();
    sk.invalidate();
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    const canvas = document.getElementById('scene');
    // the opening's box on the canvas: cabin coordinates through the car's matrix and the app's camera, which draws it
    const cam = sk.camera, xs = [], ys = [];
    for (const k of ['bottomLeft', 'bottomRight', 'topRight', 'topLeft']) {
      const q = c.windshield.corners[k].clone().applyMatrix4(c.car.matrixWorld).applyMatrix4(cam.matrixWorldInverse).applyMatrix4(cam.projectionMatrix);
      xs.push(((q.x + 1) / 2) * canvas.width); ys.push(((1 - q.y) / 2) * canvas.height);
    }
    const x0 = Math.max(0, Math.floor(Math.min(...xs))), y0 = Math.max(0, Math.floor(Math.min(...ys)));
    const x1 = Math.min(canvas.width, Math.ceil(Math.max(...xs))), y1 = Math.min(canvas.height, Math.ceil(Math.max(...ys)));
    const all = await window.__pixels();
    const data = [];
    for (let y = y0; y < y1; y++) for (let i = (y * canvas.width + x0) * 4; i < (y * canvas.width + x1) * 4; i++) data.push(all[i]);
    const st = c.glass.rain.state();
    return { data, box: [x0, y0, x1, y1], mode: st.mode, angle: st.angle, dropCount: st.dropCount, raining: c.glass.rain.raining };
  }, at));
  /** Share of pixels that differ by more than `tol` in any channel. */
  const differ = (a, b, tol = 2) => {
    expect(a.box).toEqual(b.box);
    let n = 0;
    for (let i = 0; i < a.data.length; i += 4) {
      if (Math.abs(a.data[i] - b.data[i]) > tol || Math.abs(a.data[i + 1] - b.data[i + 1]) > tol || Math.abs(a.data[i + 2] - b.data[i + 2]) > tol) n++;
    }
    return n / (a.data.length / 4);
  };

  const here = { s: 44200, t: NIGHT + 7300, rain: 12 };
  await test.step('in heavy rain the same time gives the same glass after seeking away and back, forward and backward', async () => {
    const a = await glassPixels(here);
    expect(a.mode).toBe('high');
    expect(a.dropCount).toBeGreaterThan(100);
    expect(a.raining).toBe(true);
    await glassPixels({ ...here, s: 47000, t: here.t + 600000 }); // away, forward
    const b = await glassPixels(here);
    expect(b.angle).toBe(a.angle);
    expect(b.dropCount).toBe(a.dropCount);
    expect(differ(a, b), 'after a seek forward and back').toBeLessThan(0.002);
    await glassPixels({ ...here, s: 41000, t: here.t - 900000 }); // away, backward
    const c = await glassPixels(here);
    expect(differ(a, c), 'after a seek backward and back').toBeLessThan(0.002);
    // and the glass does show something: without the rain layer the same frame differs over much of the opening
    const bare = await glassPixels({ ...here, glass: false });
    expect(differ(a, bare, 8)).toBeGreaterThan(0.02);
  });

  await test.step('dry: wipers off, no drops, and the rain layer leaves the glass\'s pixels as they were', async () => {
    // diagnostics: SKYLINE_DRYGLASS_OFF=cascades,lamps switches those off for both captures (with the lamps off the two
    // are identical, 27 Nov 2026; with the cascades' shadows off they still differ)
    const off = (process.env.SKYLINE_DRYGLASS_OFF || '').split(',');
    if (off.includes('cascades')) await page.evaluate(() => window.__skyline.shadows.debug.setIntensity(0, 1));
    if (off.includes('lamps')) await page.evaluate(() => window.__skyline.drive.part('lamps').setEnabled(false));
    const dry = await glassPixels({ ...here, rain: 0 });
    expect(dry.mode).toBe('off');
    expect(dry.dropCount).toBe(0);
    expect(dry.raining).toBe(false); // the layer draws nothing (on plan 01's renderer a uniform, not the meshes' visibility)
    const hashesDry = await tableHashes(page);
    const without = await glassPixels({ ...here, rain: 0, glass: false });
    const hashesWithout = await tableHashes(page);
    const share = differ(dry, without, 0);
    if (share > 0) { // where the differing pixels are, and the mirrors' boxes on the canvas
      const w = dry.box[2] - dry.box[0], where = [];
      for (let i = 0; i < dry.data.length; i += 4) if (dry.data[i] !== without.data[i] || dry.data[i + 1] !== without.data[i + 1] || dry.data[i + 2] !== without.data[i + 2]) where.push([dry.box[0] + (i / 4) % w, dry.box[1] + Math.floor(i / 4 / w), dry.data.slice(i, i + 3), without.data.slice(i, i + 3)]);
      const mirrorBox = await page.evaluate(() => { const sk = window.__skyline, c = sk.drive.cabin(), cam = sk.camera, cv = document.getElementById('scene'), out = {};
        for (const [k, m] of Object.entries(c.glass.mirrors.mirrors)) { const f = m.face; if (!f || !f.corners) { out[k] = Object.keys(f || {}); continue; } const xs = [], ys = []; for (const q0 of Object.values(f.corners)) { const q = q0.clone().applyMatrix4(c.car.matrixWorld).applyMatrix4(cam.matrixWorldInverse).applyMatrix4(cam.projectionMatrix); xs.push(((q.x + 1) / 2) * cv.width); ys.push(((1 - q.y) / 2) * cv.height); } out[k] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(Math.round); }
        return out; });
      console.log('dry glass: differing pixels', JSON.stringify({ box: dry.box, where: where.slice(0, 20), mirrorBox }));
    }
    // (on a failure, what the frame samples, hashed at both captures: the first that differs names the stage)
    if (share > 0) console.log('dry glass: tables that differ between the two captures', JSON.stringify(Object.keys({ ...hashesDry, ...hashesWithout }).filter((k) => hashesDry[k] !== hashesWithout[k]).map((k) => [k, hashesDry[k], hashesWithout[k]])));
    expect(share).toBe(0);
    await glassPixels({ ...here, rain: 0, glass: true });
  });

  expect(problems).toEqual([]);
});
