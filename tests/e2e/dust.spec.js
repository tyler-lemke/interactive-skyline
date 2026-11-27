// The dust wall (plan 01, T7.6; src/weather/dust.js, src/weather/dust/). The haboob preset: a front 6 km out at each
// half hour, from the south-south-east (150 degrees) at 15 m/s, 1.5 km at its head; inside, 1.2 km visibility. Both
// backends:
// - clear means free: with no wall nothing of the dust is loaded (C1), clouds or not;
// - the front approaches at the configured speed (env.at() along the bearing, the field the GPU draws from), and it is
//   drawn: the band over the horizon toward it changes (the frame as displayed);
// - inside, the visibility is the configured one within 30 % (the state at the camera, env.at()), and in the picture the
//   ground 3.5 km away is gone while 300 m away it is seen;
// - it casts a shadow: the ground just ahead of the wall, on the side away from a morning Sun, is darker with the wall
//   than without it (the same moment and place: clouds.dustAllowed);
// - still and deterministic: a paused clock draws the same frame twice; a scrub away and back draws the same frame;
//   the exposure is the light's, not the view's (turning away from the wall at the same place keeps it).
import { test, expect } from '@playwright/test';
import { boot } from '../helpers/app.js';

test.describe.configure({ timeout: 600_000 });
test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });

const DAY = Date.UTC(2026, 6, 15, 0, 0), MORNING2 = Date.UTC(2026, 6, 14, 15, 30); // 17:00 and 08:30 PDT, cycle starts
const B = { x: Math.sin((150 * Math.PI) / 180), z: -Math.cos((150 * Math.PI) / 180) }; // toward the bearing

/** In the page: freeze the haboob at `ms`, wait for the clouds and the dust to be drawn, return a few things. */
const stageFn = async ({ ms, weather = 'haboob', cam, look }) => {
  const s = window.__skyline, sleep = (t) => new Promise((r) => setTimeout(r, t));
  const frames = async (n) => { for (let i = 0; i < n; i++) { s.invalidate(); await new Promise((r) => requestAnimationFrame(r)); } };
  s.attractions.freeze(47);
  if (s.setSetting) s.setSetting('highlight', false);
  for (let i = 0; i < 600 && !s.weather; i++) await sleep(50);
  s.env.freeze({ time: ms, weather, seed: 1 });
  s.cameraLimits.enabled = false; s.controls.enabled = false; s.controls.update = () => false;
  if (cam) {
    const g = s.cameraLimits.groundAt(cam[0], cam[2]);
    s.camera.position.set(cam[0], g + cam[1], cam[2]); s.camera.up.set(0, 1, 0);
    s.camera.lookAt(look[0], g + look[1], look[2]); s.camera.updateMatrixWorld(true);
  }
  const wantDust = weather === 'haboob';
  for (let i = 0; i < 600; i++) {
    await frames(1);
    const c = s.clouds;
    if (c && c.stats.compiled && c.fade >= 1 && (!wantDust || (c.stats.dust && (c.stats.dust.ready || !c.stats.dust.on)))) break;
    await sleep(50);
  }
  await frames(4); await s.loop.settle(); await frames(2); await s.loop.settle();
  return { dust: s.clouds && s.clouds.stats.dust ? { ...s.clouds.stats.dust } : null, exposure: s.uniforms.exposure.value, vis: s.env.state.visibilityM };
};

/** The frame as displayed (the app's capture), as linear rgb means over rectangles in NDC [x0, y0, x1, y1]. */
const meansFn = async (rects) => {
  const s = window.__skyline;
  const bmp = await createImageBitmap(await s.capture());
  const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
  ctx.drawImage(bmp, 0, 0);
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return rects.map(([x0, y0, x1, y1]) => {
    const px = (x) => Math.round(((x + 1) / 2) * bmp.width), py = (y) => Math.round(((1 - y) / 2) * bmp.height);
    const X0 = px(x0), X1 = px(x1), Y0 = py(y1), Y1 = py(y0);
    const d = ctx.getImageData(X0, Y0, Math.max(1, X1 - X0), Math.max(1, Y1 - Y0)).data;
    const m = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) m[c] += lin(d[i + c]);
    return m.map((v) => v / (d.length / 4));
  });
};

const pictureFn = async () => {
  const s = window.__skyline;
  const bmp = await createImageBitmap(await s.capture());
  const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
  ctx.drawImage(bmp, 0, 0);
  return Array.from(ctx.getImageData(0, 0, bmp.width, bmp.height).data);
};
const differ = (a, b, tol = 2) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2])) > tol) n++; return n / (a.length / 4); };

for (const backend of ['webgpu', 'webgl2']) {
  const query = `backend=${backend === 'webgl2' ? 'webgl' : 'webgpu'}&nobench=1&q=high`;
  const open = async (page) => {
    await boot(page, 'lv', query);
    test.skip((await page.evaluate(() => window.__skyline.perf.gpu().backend)) !== backend, `the browser draws with another backend than ${backend}`);
  };
  // from 5 km north-west of the city, 250 m up, looking south-east across the Strip toward the bearing
  const VIEW = { cam: [-3000, 250, -4000], look: [-3000 + 8000 * B.x, 150, -4000 + 8000 * B.z] };

  test(`${backend}: clear means free: no wall, nothing of the dust (with clouds too)`, async ({ page }) => {
    await open(page);
    const r = await page.evaluate(stageFn, { ms: DAY + 100000, weather: 'cumulus', ...VIEW });
    const sky = await page.evaluate(() => !!(window.__skyline.clouds && window.__skyline.clouds.stats.dust));
    test.info().annotations.push({ type: 'cumulus', description: JSON.stringify({ dust: r.dust, sky }) });
    expect(r.dust, 'the dust chunk never loaded').toBe(null);
    expect(sky).toBe(false);
  });

  test(`${backend}: the haboob approaches at 15 m/s and is drawn: the band over the horizon toward it changes`, async ({ page }) => {
    await open(page);
    // the band just over the horizon toward the bearing, in the frame as displayed
    const band = [[-0.6, -0.02, 0.6, 0.25]];
    const early = await page.evaluate(stageFn, { ms: DAY + 1000, ...VIEW }); // the wall not yet built (its first second)
    const [e] = await page.evaluate(meansFn, band);
    const near = await page.evaluate(stageFn, { ms: DAY + 300000, ...VIEW }); // the front 1.5 km out (6.5 km from the camera)
    const [n] = await page.evaluate(meansFn, band);
    // the front along the bearing, by env.at() (the CPU twin of what the GPU draws), a minute apart
    const edges = await page.evaluate(({ B, DAY }) => {
      const s = window.__skyline, out = [];
      for (const sec of [100, 160]) {
        s.env.freeze({ time: DAY + sec * 1000 });
        let edge = NaN;
        for (let d = -2000; d < 12000; d += 10) if (s.env.at({ x: B.x * d, y: 10, z: B.z * d }).dustExtinctionPerM > 1e-3) { edge = d; break; }
        out.push({ sec, edge, front: s.clouds.stats.dust ? s.clouds.stats.dust.frontM : null });
      }
      return out;
    }, { B, DAY });
    test.info().annotations.push({ type: 'approach', description: JSON.stringify({ early: early.dust, near: near.dust, e, n, edges }) });
    expect(near.dust.frontM).toBeCloseTo(1500, 6);
    expect(edges[0].edge - edges[1].edge, 'the edge moves 900 m a minute (within the lobes\' churn)').toBeGreaterThan(650);
    expect(edges[0].edge - edges[1].edge).toBeLessThan(1150);
    expect(Math.abs(edges[0].edge - 4500), 'where the front is, within the lobes').toBeLessThan(500);
    // drawn: the wall changes the band over the horizon (lit by the Sun behind the camera, a thick dust face returns
    // much of it: measured 1.26 times the horizon without it; with the Sun behind it, darker)
    const lum = (m) => 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2];
    expect(Math.abs(lum(n) / lum(e) - 1), 'the band toward the wall against before it was built').toBeGreaterThan(0.1);
  });

  test(`${backend}: inside, the visibility is 1.2 km within 30 %: the ground 300 m away is seen, 3.5 km away it is gone`, async ({ page }) => {
    await open(page);
    // the front 6 km past the city, the camera inside, 30 m up and looking level (near houses and far ground in view)
    const r = await page.evaluate(stageFn, { ms: DAY + 800000, cam: [-3000, 30, -4000], look: [-3000 + 8000 * B.x, 30, -4000 + 8000 * B.z] });
    const at = await page.evaluate(({ B }) => {
      const s = window.__skyline, p = s.camera.position;
      return { here: s.env.at({ x: p.x, y: 2, z: p.z }), state: s.env.state.visibilityM, dust: s.env.state.dust && s.env.state.dust.extinctionPerM };
    }, { B });
    test.info().annotations.push({ type: 'inside', description: JSON.stringify({ r, at }) });
    expect(at.state).toBeGreaterThan(1200 * 0.7);
    expect(at.state).toBeLessThan(1200 * 1.3);
    expect(at.here.visibilityM).toBeGreaterThan(1200 * 0.7);
    expect(at.here.visibilityM).toBeLessThan(1200 * 1.3);
    // in the picture: Koschmieder's contrast e^(-3.912 d / V) is 0.38 at 300 m and 6e-5 at 3.5 km. The ground at each
    // distance (nine points across the view, placed on the terrain and projected), against the dust's own light just
    // over the horizon
    const c = await page.evaluate(async () => {
      const s = window.__skyline, V = s.three.Vector3, cam = s.camera, dir = new V();
      cam.getWorldDirection(dir); dir.y = 0; dir.normalize();
      const side = new V(-dir.z, 0, dir.x), pts = [], tags = [];
      for (const [tag, d] of [['near', 300], ['far', 3500]]) for (let k = -4; k <= 4; k++) {
        const P = cam.position.clone().add(dir.clone().multiplyScalar(d)).add(side.clone().multiplyScalar(d * 0.06 * k));
        P.y = s.cameraLimits.groundAt(P.x, P.z) + 1;
        const q = P.clone().project(cam);
        if (Math.abs(q.x) < 0.98 && Math.abs(q.y) < 0.98 && q.z < 1) { pts.push([q.x, q.y]); tags.push(tag); }
      }
      // in the frame as displayed (the dust is a stage after the scene pass, which probe() reads before)
      const bmp = await createImageBitmap(await s.capture());
      const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d'); ctx.drawImage(bmp, 0, 0);
      const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      const L = [...pts, [0, 0.3], [-0.5, 0.3], [0.5, 0.3]].map(([x, y]) => {
        const d = ctx.getImageData(Math.round(((x + 1) / 2) * bmp.width) - 2, Math.round(((1 - y) / 2) * bmp.height) - 2, 5, 5).data;
        let sum = 0; for (let i = 0; i < d.length; i += 4) sum += 0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2]);
        return sum / 25;
      });
      const sky = (L[pts.length] + L[pts.length + 1] + L[pts.length + 2]) / 3;
      const group = (tag) => { const k = tags.map((t, i) => (t === tag ? i : -1)).filter((i) => i >= 0); return { n: k.length, contrast: k.reduce((a, i) => a + Math.abs(L[i] / sky - 1), 0) / Math.max(k.length, 1) }; };
      return { near: group('near'), far: group('far'), sky };
    });
    test.info().annotations.push({ type: 'contrast', description: JSON.stringify(c) });
    expect(c.near.n, 'ground 300 m away in view').toBeGreaterThan(3);
    expect(c.far.n, 'ground 3.5 km away in view').toBeGreaterThan(3);
    expect(c.near.contrast, 'seen at 300 m').toBeGreaterThan(0.08);
    expect(c.far.contrast, 'gone at 3.5 km').toBeLessThan(0.03);
  });

  test(`${backend}: it casts a shadow: the ground ahead of it, away from a morning Sun, is darker`, async ({ page }) => {
    await open(page);
    // 08:30 PDT, the Sun in the east about 34 degrees up: the wall (coming from 150 degrees) throws its shadow toward the
    // west, partly ahead of its face. A point 900 m from the front's centre along the shadow's direction (about 380 m
    // ahead of the face: clear of its lobes), seen from 300 m straight above it (no dust between)
    const t = MORNING2 + 260000, front = 6000 - 15 * 260;
    await page.evaluate(stageFn, { ms: t });
    const P = await page.evaluate(({ B, front }) => {
      const d = window.__skyline.env.state.sun.dir, h = Math.hypot(d.x, d.z);
      return [B.x * front - (d.x / h) * 900, B.z * front - (d.z / h) * 900, window.__skyline.env.state.sun.altDeg];
    }, { B, front });
    const cam = { cam: [P[0] + 1, 300, P[1]], look: [P[0], 0, P[1]] };
    // scene-referred light (cd/m2: the exposure divided out; the camera is in the shadow too, and the eye opens up
    // there, as it should: the displayed frame is brighter), over a small grid at the centre
    const ground = () => page.evaluate(async () => {
      const pts = []; for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) pts.push([i * 0.03, j * 0.03]);
      const L = (await window.__skyline.pipeline.probeMany(pts)).map((x) => x.luminanceCdM2);
      return L.reduce((a, b) => a + b, 0) / L.length;
    });
    // the same moment (the same Sun, the same clouds: they drift) with the dust on and left out (clouds.dustAllowed)
    const r = await page.evaluate(stageFn, { ms: t, ...cam });
    const withWall = await ground();
    await page.evaluate(async () => { const s = window.__skyline; s.clouds.dustAllowed = false; for (let i = 0; i < 4; i++) { s.invalidate(); await new Promise((q) => requestAnimationFrame(q)); } await s.loop.settle(); });
    const without = await ground();
    await page.evaluate(() => { window.__skyline.clouds.dustAllowed = true; });
    const lum = (x) => x;
    const here = await page.evaluate(([x, z]) => window.__skyline.env.at({ x, y: 2, z }).dustExtinctionPerM, P);
    test.info().annotations.push({ type: 'shadow', description: JSON.stringify({ P, without: lum(without), withWall: lum(withWall), dustHere: here, dust: r.dust }) });
    expect(here, 'no dust at the point itself').toBe(0);
    expect(lum(withWall) / lum(without), 'the ground in the wall\'s shadow').toBeLessThan(0.7);
  });

  test(`${backend}: the face, 1.5 km away: lit tan with the Sun behind the camera, darker with the Sun behind the wall`, async ({ page }) => {
    await open(page);
    // from the city's origin, 60 m up, the front 1.5 km out on the bearing: the face (looking toward it) against the
    // horizon sky at the same elevation looking away, both in the frame as displayed; a thick dust face returns much of
    // the sunlight entering it, tan (src/weather/dust/sky.js DUST_SLAB_R)
    const look = async (ms, sign) => page.evaluate(async ({ ms, sign, B }) => {
      const s = window.__skyline, sleep = (t) => new Promise((r) => setTimeout(r, t));
      const frames = async (n) => { for (let i = 0; i < n; i++) { s.invalidate(); await new Promise((r) => requestAnimationFrame(r)); } };
      s.attractions.freeze(47); if (s.setSetting) s.setSetting('highlight', false);
      for (let i = 0; i < 600 && !s.weather; i++) await sleep(50);
      s.env.freeze({ time: ms, weather: 'haboob', seed: 1 });
      s.cameraLimits.enabled = false; s.controls.enabled = false; s.controls.update = () => false;
      const g = s.cameraLimits.groundAt(0, 0), c = s.camera;
      c.position.set(0, g + 60, 0); c.up.set(0, 1, 0); c.lookAt(sign * 1000 * B.x, g + 150, sign * 1000 * B.z); c.updateMatrixWorld(true);
      for (let i = 0; i < 400; i++) { await frames(1); const cl = s.clouds; if (cl && cl.stats.compiled && cl.fade >= 1 && cl.stats.dust && cl.stats.dust.ready) break; await sleep(50); }
      await frames(4); await s.loop.settle(); await frames(2); await s.loop.settle();
      const bmp = await createImageBitmap(await s.capture()); const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d'); ctx.drawImage(bmp, 0, 0);
      const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
      const W = bmp.width, H = bmp.height, d = ctx.getImageData(0, Math.round(H * 0.3), W, Math.round(H * 0.25)).data, rows = Math.round(H * 0.25);
      const m = [0, 0, 0]; let spread = 0;
      for (let y = 0; y < rows; y++) {
        const row = []; for (let x = Math.round(W * 0.1); x < Math.round(W * 0.9); x++) { const i = (y * W + x) * 4; const r = lin(d[i]), gg = lin(d[i + 1]), b = lin(d[i + 2]); m[0] += r; m[1] += gg; m[2] += b; row.push(0.2126 * r + 0.7152 * gg + 0.0722 * b); }
        const mean = row.reduce((a, v) => a + v, 0) / row.length; spread += Math.sqrt(row.reduce((a, v) => a + (v / mean - 1) ** 2, 0) / row.length);
      }
      return { rgb: m, spread: spread / rows };
    }, { ms, sign, B });
    const L = (m) => 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2];
    const out = {};
    for (const [k, ms] of [['behindCamera', DAY + 300000], ['behindWall', MORNING2 + 300000]]) {
      const face = await look(ms, 1), sky = await look(ms, -1);
      out[k] = { faceOverSky: L(face.rgb) / L(sky.rgb), rb: face.rgb[0] / face.rgb[2], spread: face.spread };
    }
    test.info().annotations.push({ type: 'face', description: JSON.stringify(out) });
    // (measured 0.61 and 1.49 on the reference M4; the first thresholds, 0.7 to 1.4 and 1.5 to 2.5, came from a slab's
    // reflectance with no air in front of the wall and the Sun square on its face, good to a third at best)
    expect(out.behindCamera.faceOverSky, 'the Sun behind the camera: the face against the horizon sky').toBeGreaterThan(0.5);
    expect(out.behindCamera.faceOverSky).toBeLessThan(1.4);
    expect(out.behindCamera.rb, 'the Sun behind the camera: tan').toBeGreaterThan(1.4);
    expect(out.behindCamera.rb).toBeLessThan(2.5);
    expect(out.behindCamera.spread, 'the face\'s relief across a row (3.6 % before the slab\'s return)').toBeGreaterThan(0.2);
    expect(out.behindWall.faceOverSky, 'the Sun behind the wall: darker than the horizon').toBeLessThan(1);
  });

  test(`${backend}: still when paused, the same after a scrub away and back, the exposure the light's`, async ({ page }) => {
    await open(page);
    const t = DAY + 300000;
    await page.evaluate(stageFn, { ms: t, ...VIEW });
    const a = await page.evaluate(pictureFn);
    await page.evaluate(async () => { const s = window.__skyline; for (let i = 0; i < 3; i++) { s.invalidate(); await new Promise((r) => requestAnimationFrame(r)); } await s.loop.settle(); });
    const b = await page.evaluate(pictureFn);
    await page.evaluate(stageFn, { ms: t + 600000, ...VIEW });
    const back = await page.evaluate(stageFn, { ms: t, ...VIEW });
    const c = await page.evaluate(pictureFn);
    // the exposure at the same place looking away from the wall
    const away = await page.evaluate(stageFn, { ms: t, cam: VIEW.cam, look: [-3000 - 8000 * B.x, 150, -4000 - 8000 * B.z] });
    const still = differ(a, b), scrub = differ(a, c);
    test.info().annotations.push({ type: 'stable', description: JSON.stringify({ still, scrub, exposure: back.exposure, away: away.exposure }) });
    expect(still, 'a paused frame drawn again').toBe(0);
    expect(scrub, 'a scrub away and back').toBeLessThan(0.001);
    expect(away.exposure, 'the exposure is the light\'s, not the view\'s').toBe(back.exposure);
  });
}
