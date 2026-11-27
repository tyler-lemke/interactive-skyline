// Phase 7, rain (plan 01, section 7.10; tasks T7.1 and T7.2): the rain medium below cloud base and the rain at the camera.
//   nothing without rain       no rain object made or drawn while it does not rain (cloudy or clear)
//   a shaft against the sky    through a cell's shaft the sky is darker than beside it; a virga shaft ends in mid-air
//   visibility in rain         env.at() gives the rain's visibility, 3.912 / (0.11 R^0.88 km^-1)
//   fall speed                 6 to 9 m/s, measured: one drop's streak on screen, its length over the 1/60 s exposure
//   density                    the drops drawn rise with the rate
//   shelter                    no streak inside the shelter box a mode supplies
//   street light               a drop under the city's street light at night is brighter than with the lights out
//                              (the stand-in for phase 4's artificialLight)
//   still                      paused, the rain is a function of its instant: the same picture twice and after a reload
// Probes read pixels through the WebGL2 backend (pipeline.probe on the WebGPU backend reads zero here).
import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { boot } from '../helpers/app.js';

test.describe.configure({ timeout: 300_000 });
const software = () => /software/.test(test.info().project.name);

async function helpers(page) {
  await page.evaluate(() => {
    const s = window.__skyline;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    window.__rn = {
      sleep,
      async settle(timeoutMs = 240000) {
        const t0 = performance.now();
        s.invalidate();
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        while (performance.now() - t0 < timeoutMs) {
          const c = s.clouds, cloudy = s.env.mode === 'clock' && s.env.state.weather.clouds.length > 0;
          // the rain's own programs compile in the background after the clouds' (their state, not their objects, says
          // whether they are due: the objects are made on the first frame that rains)
          const rain = c && c.rain;
          const shafts = s.storms && s.env.mode === 'clock' ? s.storms.precipitation.shafts(s.env.state.timeMs) : null;
          const wantShafts = !!shafts && shafts.kind !== 'none', wantStreaks = s.env.mode === 'clock' && s.env.state.rain && s.env.state.rain.rateMmH > 0;
          const shaftMesh = s.scene.getObjectByName('rain shafts');
          const rainReady = (!wantShafts || (rain && rain.ready && shaftMesh && shaftMesh.visible)) && (!wantStreaks || (rain && rain.streaks && rain.streaks.compile.ready));
          if ((s.env.mode !== 'clock' || s.weather) && (!cloudy || (c && c.stats.compiled && c.fade >= 1)) && rainReady && s.loop.tier === 'idle') {
            // the rain that should show has been drawn (its compile's promise can resolve before the renderer draws it)
            if (c && c.rainSettled) await c.rainSettled();
            await s.loop.settle();
            // a few drawn frames, so the picture on the canvas is the settled one
            await new Promise((done) => { let k = 3; const step = () => (k-- <= 0 ? done() : (s.invalidate(), requestAnimationFrame(step))); requestAnimationFrame(step); });
            return true;
          }
          await sleep(100);
        }
        return false;
      },
      look(pos, target) {
        s.cameraLimits.enabled = false;
        s.controls.update = () => false;
        s.camera.position.set(...pos);
        s.camera.lookAt(...target);
        s.camera.updateMatrixWorld(true);
        s.invalidate();
      },
      /** a weather sample: the rain preset at `rate` mm/h, still air */
      rainAt(rate, t) {
        // the rain preset's sample (its deck: the clouds, and with them the rain's renderers, need cloud)
        const w = JSON.parse(JSON.stringify(s.weather && s.weather.sample ? s.env.weatherAt(t) : s.env.weatherAt(t)));
        if (!w.clouds || !w.clouds.length) w.clouds = [{ genus: 'st', baseM: 620 + 450, topM: 620 + 850, cover: 1 }, { genus: 'as', baseM: 620 + 2500, topM: 620 + 5000, cover: 1 }];
        w.precip = { ...w.precip, rateMmH: rate, kind: rate > 0 ? 'rain' : 'none' };
        w.wind = { dirDeg: 0, speedMs: 0, gustMs: 0 };
        return w;
      },
      /** a black backdrop `d` metres ahead of the camera (for measuring streaks against it) */
      backdrop(d) {
        const { MeshBasicNodeMaterial, Mesh, PlaneGeometry } = s.webgpu;
        const m = new MeshBasicNodeMaterial({ color: 0x000000, fog: false }); // (no haze in front of it: black)
        m.colorNode = s.tsl.vec3(0, 0, 0);
        const mesh = new Mesh(new PlaneGeometry(400, 400), m);
        mesh.name = 'test backdrop';
        const dir = s.camera.getWorldDirection(s.camera.position.clone());
        mesh.position.copy(s.camera.position).addScaledVector(dir, d);
        mesh.lookAt(s.camera.position);
        s.scene.add(mesh);
        s.invalidate();
        return mesh;
      },
    };
  });
}
const settle = (page) => page.evaluate(() => window.__rn.settle());
const T13 = '2026-07-14T13:00:00-07:00';

test('nothing of the rain without rain: no rain object made or drawn, clear or cloudy', async ({ page }) => {
  await boot(page, 'lv', 'backend=webgl');
  await helpers(page);
  const r = await page.evaluate(async () => {
    const s = window.__skyline;
    await s.loadWeather();
    const names = () => { const n = []; s.scene.traverse((o) => { if (/^rain /.test(o.name)) n.push(o.name); }); return n; };
    s.env.freeze({ time: '2026-07-14T13:00:00-07:00', weather: 'clear' }); await window.__rn.settle();
    const clear = { names: names(), rain: s.clouds ? s.clouds.rain : null };
    s.env.freeze({ weather: 'cumulus' }); await window.__rn.settle();
    const cumulus = { names: names(), rain: s.clouds ? s.clouds.rain : null };
    return { clear, cumulus };
  });
  expect(r.clear.names).toEqual([]);
  expect(r.clear.rain).toBeNull();
  expect(r.cumulus.names).toEqual([]);
  expect(r.cumulus.rain).toBeNull();
});

test('a shaft against the sky: darker through a cell\'s rain than beside it; a virga shaft ends in mid-air (T7.1)', async ({ page }) => {
  test.skip(software(), 'probes on the GPU');
  await boot(page, 'lv', 'backend=webgl&q=high');
  await helpers(page);
  const r = await page.evaluate(async () => {
    const s = window.__skyline, rn = window.__rn;
    await s.loadWeather(); s.clock.pause();
    s.env.freeze({ time: '2026-07-14T16:00:00-07:00', weather: 'monsoon', seed: 1 });
    await rn.settle();

    const sh = s.storms.precipitation.shafts(s.env.state.timeMs);
    const c = sh.cores.filter((k) => !k.station).sort((a, b) => b.rateMmH - a.rateMmH)[0];
    const d = Math.hypot(c.x, c.z);
    // 15 km from the cell, looking at it a little above the horizon
    rn.look([c.x - (c.x / d) * 15000, 150, c.z - (c.z / d) * 15000], [c.x, 1500, c.z]);
    await rn.settle();
    // (the probe's own copy pass is compiled on its first use and reads 0 until it is ready: under load it has taken
    // longer than five quick tries; probed again until a value comes back, for up to 5 s)
    const probe = async (x, y) => { const t0 = performance.now(); for (;;) { const v = (await s.probe(x, y)).luminanceCdM2; if (v > 0 || performance.now() - t0 > 5000) return v; await rn.sleep(50); } };
    const row = async () => { const v = []; for (let x = -0.5; x <= 0.51; x += 0.05) v.push(await probe(x, 0.05)); return v; };
    const withRain = await row();
    const drawn = s.clouds.stats.rain ? s.clouds.stats.rain.drawn.shafts : 0;
    // the same view with the shafts' rain off (the sky pass and the haze's rain both): the same terrain and sky behind
    s.clouds.rainOff = true;
    await rn.settle();
    const without = await row();
    s.clouds.rainOff = false;
    await rn.settle();
    // virga: the rate above the fade height and none below it, at the station
    s.env.freeze({ time: '2026-07-14T19:40:00-07:00', weather: 'virga' });
    await rn.settle();
    const vs = s.storms.precipitation.shafts(s.env.state.timeMs);
    const above = s.storms.precipitation.rateAt(s.env.state.timeMs, { x: 0, y: vs.fadeAglM + 100, z: 0 });
    const below = s.storms.precipitation.rateAt(s.env.state.timeMs, { x: 0, y: vs.fadeAglM - 100, z: 0 });
    return { drawn, withRain: withRain.map(Math.round), without: without.map(Math.round), ratios: withRain.map((v, i) => v / Math.max(without[i], 1e-6)), fade: vs.fadeAglM, baseAgl: vs.baseM - 620, above, below };
  });
  console.log('shaft', JSON.stringify({ ...r, ratios: r.ratios.map((x) => +x.toFixed(2)) }));
  // through the shaft (the middle third of the row, where the cell is) the rain takes light away; beside it (the row's
  // two ends, 13 degrees either side) it changes little: each against the same pixel with the rain off
  const n = r.ratios.length;
  const through = Math.min(...r.ratios.slice(Math.floor(n / 3), Math.ceil((2 * n) / 3)));
  const beside = Math.min(r.ratios[0], r.ratios[n - 1]);
  expect(r.withRain.every((x) => x > 0), 'every probe read').toBe(true);
  expect(r.drawn, 'the shafts were drawn').toBeGreaterThanOrEqual(2);
  expect(through, 'through the shaft, against the same pixel without the rain').toBeLessThan(0.8);
  expect(beside, 'beside the shaft, against the same pixel without the rain').toBeGreaterThan(0.9);
  expect(r.fade).toBeGreaterThan(300);
  expect(r.fade).toBeLessThan(r.baseAgl);
  expect(r.above).toBeGreaterThan(0);
  expect(r.below).toBe(0);
});

test('visibility in rain follows the rate (T7.1)', async ({ page }) => {
  await boot(page, 'lv', 'backend=webgl');
  await helpers(page);
  const r = await page.evaluate(async () => {
    const s = window.__skyline, rn = window.__rn;
    await s.loadWeather();
    const out = [];
    for (const R of [2, 10, 40]) {
      const t = Date.parse('2026-07-14T13:00:00-07:00');
      const w = rn.rainAt(R, t);
      w.visibilityM = 160000; // the sample's own visibility out of the way: the rain's alone
      s.env.freeze({ time: '2026-07-14T13:00:00-07:00', weather: w });
      out.push({ R, vis: s.env.at({ x: 0, y: 0, z: 0 }).visibilityM });
    }
    return out;
  });
  console.log('visibility in rain', JSON.stringify(r));
  for (const { R, vis } of r) expect(vis / (3912 / (0.11 * R ** 0.88))).toBeCloseTo(1, 2);
});

test('rain at the camera: fall speed 6 to 9 m/s measured on screen, density rising with the rate, nothing in the shelter (T7.2)', async ({ page }) => {
  test.skip(software(), 'streak pixels on the GPU');
  await boot(page, 'lv', 'backend=webgpu&q=high');
  await helpers(page);
  await page.evaluate(async () => {
    const s = window.__skyline, rn = window.__rn;
    await s.loadWeather(); s.clock.pause();
    const t = Date.parse('2026-07-14T13:00:00-07:00');
    s.env.freeze({ time: '2026-07-14T13:00:00-07:00', weather: rn.rainAt(5, t) });
    // a level view (a vertical streak seen side-on: its full length) in open air 300 m up, under the deck, so nothing
    // stands between the drops and the backdrop
    rn.look([-300, 300, 1500], [-300, 300, 1300]);
    await rn.settle();
  });
  // one drop 6 m ahead (past the 5 m near plane, inside the box's edge fade) against a black backdrop 30 m ahead: its
  // streak's vertical extent in pixels
  const shot = async () => page.screenshot({ clip: { x: 540, y: 300, width: 200, height: 200 } });
  const measure = await page.evaluate(async () => {
    const s = window.__skyline, rn = window.__rn;
    window.__bd = rn.backdrop(30);
    const S = s.clouds.rain.streaks.r.uniforms;
    const dir = s.camera.getWorldDirection(s.camera.position.clone());
    const p = s.camera.position.clone().addScaledVector(dir, 6);
    S.probe.value.set(p.x, p.y, p.z, 1);
    s.invalidate(); await rn.settle();
    // metres per pixel at 10 m (from the projection, never fov: section 5.7), and the drop's own fall speed
    await new Promise((done) => { let k = 4; const step = () => (k-- <= 0 ? done() : (s.invalidate(), requestAnimationFrame(step))); requestAnimationFrame(step); });
    const H = s.renderer.domElement.height / s.renderer.getPixelRatio();
    const bd = s.scene.getObjectByName('test backdrop');
    return { mPerPx: (2 * 6) / (s.camera.projectionMatrix.elements[5] * H), fall: S.fall.value, dpr: s.renderer.getPixelRatio(), bd: !!bd, bdVisible: bd && bd.visible, cam: s.camera.position.toArray(), frames: s.loop.frames };
  });
  const png = await shot();
  fs.writeFileSync(test.info().outputPath('streak.png'), png);
  fs.writeFileSync(test.info().outputPath('streak-full.png'), await page.screenshot());
  const px = await page.evaluate(async (b64) => {
    const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let top = Infinity, bottom = -Infinity, n = 0;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
      const k = (y * c.width + x) * 4;
      if (d[k] + d[k + 1] + d[k + 2] > 30) { n++; top = Math.min(top, y); bottom = Math.max(bottom, y); }
    }
    return { n, extent: bottom - top + 1 };
  }, png.toString('base64'));
  const speed = (px.extent * measure.mPerPx) * 60;
  console.log('streak', JSON.stringify({ ...px, ...measure, speed }));
  expect(px.n, 'the probe drop drew').toBeGreaterThan(3);
  expect(speed).toBeGreaterThan(6);
  expect(speed).toBeLessThan(9);

  // density: the drops drawn at 1, 4 and 16 mm/h
  const counts = await page.evaluate(async () => {
    const s = window.__skyline, rn = window.__rn;
    s.clouds.rain.streaks.r.uniforms.probe.value.w = 0;
    const out = [];
    for (const R of [1, 4, 16]) {
      s.env.freeze({ weather: rn.rainAt(R, s.env.state.timeMs) });
      await rn.settle();
      out.push(s.clouds.rain.streaks.r.count);
    }
    return out;
  });
  console.log('drops drawn at 1, 4, 16 mm/h', counts);
  expect(counts[0]).toBeGreaterThan(0);
  expect(counts[1]).toBeGreaterThan(counts[0] * 1.5);
  expect(counts[2]).toBeGreaterThan(counts[1] * 1.5);

  // the shelter: a box 8 to 16 m ahead across the middle of the view, against the backdrop: streak pixels inside and out
  const shelter = await page.evaluate(async () => {
    const s = window.__skyline, rn = window.__rn;
    const dir = s.camera.getWorldDirection(s.camera.position.clone());
    // a box from the near plane (5 m) to beyond the drops' box (14 m), a metre each side of the view's centre line
    const c = s.camera.position.clone().addScaledVector(dir, 9.5);
    const M = s.camera.matrixWorld.clone().setPosition(c);
    s.env.precipitation.setShelter({ matrixWorld: M, halfSize: new (s.camera.position.constructor)(1, 1, 4.5) });
    s.invalidate(); await rn.settle();
    // the box's screen rectangle: its back face's corners projected (the smallest: inside it, every drop is in the box)
    const corners = [[-1, -1], [1, 1]].map(([x, y]) => new (s.camera.position.constructor)(x, y, -4.5).applyMatrix4(M).project(s.camera));
    return corners.map((v) => [(v.x * 0.5 + 0.5) * 1280, (0.5 - v.y * 0.5) * 800]);
  });
  const full = await page.screenshot();
  const counted = await page.evaluate(async ({ b64, rect }) => {
    const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const [x0, x1] = [Math.min(rect[0][0], rect[1][0]), Math.max(rect[0][0], rect[1][0])];
    const [y0, y1] = [Math.min(rect[0][1], rect[1][1]), Math.max(rect[0][1], rect[1][1])];
    const w = c.width / 1280;
    let inside = 0, outside = 0, inArea = 0, outArea = 0;
    // the backdrop's middle band only (a quarter of the view each side of the box), so the backgrounds match
    for (let y = Math.floor(y0 * w) + 4; y < y1 * w - 4; y++) for (let x = Math.floor((x0 - (x1 - x0)) * w); x < (x1 + (x1 - x0)) * w; x++) {
      if (x < 0 || x >= c.width) continue;
      const k = (y * c.width + x) * 4, lit = d[k] + d[k + 1] + d[k + 2] > 30;
      const inBox = x > x0 * w + 4 && x < x1 * w - 4;
      if (inBox) { inArea++; if (lit) inside++; } else { outArea++; if (lit) outside++; }
    }
    return { inside: inside / inArea, outside: outside / outArea };
  }, { b64: full.toString('base64'), rect: shelter });
  console.log('shelter', JSON.stringify(counted));
  expect(counted.outside, 'streaks outside the shelter').toBeGreaterThan(0.001);
  expect(counted.inside, 'streak pixels inside the shelter').toBeLessThan(counted.outside * 0.1);
});

test('a drop in the city at night against one in the dark: lit by phase 4\'s city light (T7.2)', async ({ page }) => {
  test.skip(software(), 'probes on the GPU');
  await boot(page, 'lv', 'backend=webgl&q=high');
  await helpers(page);
  const r = await page.evaluate(async () => {
    const s = window.__skyline, rn = window.__rn;
    await s.loadWeather(); s.clock.pause();
    const t = Date.parse('2026-07-14T23:00:00-07:00');
    s.env.freeze({ time: '2026-07-14T23:00:00-07:00', weather: rn.rainAt(5, t) });
    // the city's light is the sky glow's volume, built in a worker
    await s.night.ready();
    const S = () => s.clouds.rain.streaks.r.uniforms;
    // one drop 8 m ahead against a black backdrop 30 m ahead, the brightest probe over its few pixels
    const dropAt = async (x, z) => {
      const g = s.cameraLimits.groundAt ? s.cameraLimits.groundAt(x, z) : 0;
      const y = (Number.isFinite(g) ? g : 0) + 20;
      rn.look([x, y, z], [x, y, z - 200]);
      await rn.settle();
      const back = rn.backdrop(30);
      const dir = s.camera.getWorldDirection(s.camera.position.clone());
      const p = s.camera.position.clone().addScaledVector(dir, 8);
      S().probe.value.set(p.x, p.y, p.z, 1);
      s.invalidate(); await rn.settle();
      let m = 0; for (let yy = -0.02; yy <= 0.06; yy += 0.005) m = Math.max(m, (await s.probe(0, yy)).luminanceCdM2);
      const city = S().city.value;
      s.scene.remove(back);
      return { cdM2: m, cityLux: city, cam: s.camera.position.toArray().map(Math.round), ground: g };
    };
    const strip = await dropAt(-300, 1500);
    const desert = await dropAt(-20000, 1500); // 20 km west, toward Red Rock (40 km east, 300 m under the city, no rain falls at the camera)
    s.env.freeze({ lights: 0 }); s.invalidate(); await rn.settle();
    const lightsOut = await dropAt(-300, 1500);
    return { strip, desert, lightsOut };
  });
  console.log('a drop at night', JSON.stringify(r));
  // the city's light reaches the drop on the Strip, and hardly in the desert or with the lights out
  expect(r.strip.cityLux).toBeGreaterThan(0.5);
  expect(r.strip.cityLux).toBeGreaterThan(r.desert.cityLux * 5);
  expect(r.strip.cityLux).toBeGreaterThan(r.lightsOut.cityLux * 5);
  expect(r.strip.cdM2).toBeGreaterThan(r.desert.cdM2 * 1.5);
  expect(r.strip.cdM2).toBeGreaterThan(r.lightsOut.cdM2 * 1.5);
});

test('still: paused, the rain is a function of its instant (the same picture twice, and after a reload)', async ({ page, browser }) => {
  test.skip(software(), 'frame comparison on the GPU');
  const one = async (p) => {
    await boot(p, 'lv', 'backend=webgpu&q=high');
    await helpers(p);
    await p.evaluate(async () => {
      const s = window.__skyline, rn = window.__rn;
      await s.loadWeather(); s.clock.pause(); s.attractions.freeze(47);
      // the buildings' own colours, not the edit highlight: a removable tower 27 m away is drawn with the highlight's
      // emissive tint as it stood when the colours were last painted (sky.tint at that moment), 2,942 cd/m2 in some
      // loads and 24,060 in others; with the highlight off it is the same in every load
      s.setSetting('highlight', false);
      s.env.freeze({ time: '2026-07-14T13:00:00-07:00', weather: 'rain', seed: 1 });
      rn.look([-300, 60, 1500], [-300, 60, 1300]);
      await rn.settle();
      rn.backdrop(30);
      // the key light's shadow map is drawn on demand only (helpers/app.js stage()): drawn during loading it differs
      // between two loads (a building's face lit in one, shadowed in the other); redrawn now, with the clocks held
      s.renderer.shadowMap.needsUpdate = true;
      await rn.settle();
      for (let k = 0; k < 100 && s.renderer.shadowMap.needsUpdate; k++) { s.invalidate(); await rn.sleep(50); }
      await rn.settle();
      // the canvas alone: the page's own overlays (a hint fading in, its state kept across the reload) are not the rain
      const canvas = s.renderer.domElement;
      for (const el of document.querySelectorAll('body *')) if (el !== canvas && !el.contains(canvas)) el.style.visibility = 'hidden';
    });
    const a = await p.screenshot({ clip: { x: 340, y: 200, width: 600, height: 400 } });
    await p.evaluate(async () => { window.__skyline.invalidate(); await window.__rn.settle(); });
    const b = await p.screenshot({ clip: { x: 340, y: 200, width: 600, height: 400 } });
    // what the picture was made from (logged: a difference is then read, not guessed)
    const state = await p.evaluate(() => {
      const s = window.__skyline, k = s.clouds.rain && s.clouds.rain.streaks, S = k && k.r.uniforms;
      return { t: S && S.t.value, vel: S && S.camVel.value.toArray(), cam: s.camera.position.toArray(), ev: s.look.exposure.lastReadingEv, frames: s.loop.frames, drawn: s.clouds.stats.rain && s.clouds.stats.rain.drawn, shadowSkips: s.clouds.shadow.skips, shadowDraws: s.clouds.stats.shadowDraws };
    });
    console.log('still state', JSON.stringify(state));
    return [a, b];
  };
  const [a, b] = await one(page);
  // while paused nothing draws (the rain asks for no frames with the clock still)
  const idle = await page.evaluate(async () => { const s = window.__skyline; const f0 = s.loop.frames; await window.__rn.sleep(2000); return s.loop.frames - f0; });
  expect(idle, 'frames drawn in two seconds while paused').toBe(0);
  const other = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const [c] = await one(other);
  // pictures compared to the level: the streaks are a function of the instant; the exposure's last fraction of a step
  // between two loads is not the rain's
  const diff = async (x, y) => page.evaluate(async ([p, q]) => {
    const load = async (b64) => { const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode(); const cv = document.createElement('canvas'); cv.width = img.width; cv.height = img.height; const g = cv.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, cv.width, cv.height).data; };
    const A = await load(p), B = await load(q);
    let off = 0, worst = 0;
    for (let k = 0; k < A.length; k += 4) { const d = Math.max(Math.abs(A[k] - B[k]), Math.abs(A[k + 1] - B[k + 1]), Math.abs(A[k + 2] - B[k + 2])); worst = Math.max(worst, d); if (d > 8) off++; }
    return { share: off / (A.length / 4), worst };
  }, [x.toString('base64'), y.toString('base64')]);
  const twice = await diff(a, b), reload = await diff(a, c);
  await other.close();
  console.log('still', JSON.stringify({ twice, reload }));
  // (a difference is kept to be looked at: the pictures and where the rain stood)
  if (twice.share >= 0.001 || reload.share >= 0.001) {
    for (const [name, body] of [['first', a], ['again', b], ['reload', c]]) await test.info().attach(name, { body, contentType: 'image/png' });
  }
  expect(twice.share, 'the same picture twice while paused').toBeLessThan(0.001);
  expect(reload.share, 'the same picture after a reload').toBeLessThan(0.001);
});

// The first rain's arrival (S25), as counts: from clear to the rain preset, every render pipeline created after the switch
// is created with the renderer's promise list (asynchronously: none blocks a frame), and no frame builds more than one
// of the large parts (the rain's sky pass, its drops, the clouds' slabs and inside slab: one large program a frame,
// S15). The frame times and the switch's own are recorded, ungated: a limit in milliseconds on a shared machine measures
// the machine (this gate read 233 to 1,228 ms at loads 15 to 53 for code that reads 144 and 214 at rest); the limits are
// in tests/e2e/weather.perf.timing.spec.js, under the timing project's hold.
for (const backend of ['webgpu', 'webgl']) {
  test(`${backend}: from clear to rain, the pipelines built off the frame, one large part a frame`, async ({ page }) => {
    test.skip(software(), 'the GPU backends\' pipelines');
    await boot(page, 'lv', `backend=${backend}&q=high`);
    const r = await page.evaluate(async () => {
      const s = window.__skyline;
      await s.loadWeather(); s.attractions.freeze(47);
      s.env.freeze({ time: '2026-07-14T13:00:00-07:00', weather: 'clear', seed: 1 });
      for (let i = 0; i < 60; i++) { s.invalidate(); await new Promise((d) => requestAnimationFrame(d)); }
      await s.loop.settle();
      const P = s.renderer._pipelines, original = P._getRenderPipeline, made = [];
      P._getRenderPipeline = function (ro, ...rest) {
        made.push({ f: s.loop.frames, what: ro.material.name || ro.material.type, async: rest.some((x) => Array.isArray(x)) });
        return original.call(this, ro, ...rest);
      };
      const f0 = s.loop.frames;
      const tf = performance.now();
      s.env.freeze({ time: '2026-07-14T13:00:00-07:00', weather: 'rain', seed: 1 });
      const freezeMs = performance.now() - tf;
      const frames = [];
      let last = performance.now();
      const t0 = last;
      // until the rain's sky pass and the wet variants are in (at least 15 s, at most 90: a busy machine builds slower)
      const done = () => !!(s.clouds && s.clouds.stats.rain && s.clouds.stats.rain.ready) && !!(s.wetVariants && s.wetVariants.stats.state === 'swapped');
      while (performance.now() - t0 < 15000 || (!done() && performance.now() - t0 < 90000)) {
        s.invalidate();
        await new Promise((d) => requestAnimationFrame(d));
        const now = performance.now(); frames.push(now - last); last = now;
      }
      P._getRenderPipeline = original;
      const sorted = [...frames].sort((a, b) => b - a);
      return { made: made.map((m) => ({ ...m, f: m.f - f0 })), freezeMs: Math.round(freezeMs), worst: sorted.slice(0, 5).map(Math.round),
        rain: s.env.state.rain.rateMmH, shafts: !!(s.clouds && s.clouds.stats.rain && s.clouds.stats.rain.ready), variants: s.wetVariants && s.wetVariants.stats.state, ms: Math.round(performance.now() - t0) };
    });
    const sync = r.made.filter((m) => !m.async);
    const perFrame = new Map();
    for (const m of r.made) if (/^(rain shafts|rain streaks|cloud slabs)/.test(m.what)) { const k = perFrame.get(m.f) || new Set(); k.add(m.what); perFrame.set(m.f, k); }
    const crowded = [...perFrame.entries()].filter(([, k]) => k.size > 1).map(([f, k]) => `${f}: ${[...k].join(', ')}`);
    const summary = { recordedMs: r.ms, pipelines: r.made.length, sync: sync.map((m) => m.what), crowded, freezeMs: r.freezeMs, worstFramesMs: r.worst, rain: r.rain, shafts: r.shafts, variants: r.variants };
    console.log(`${backend} first rain`, JSON.stringify(summary));
    test.info().annotations.push({ type: 'first rain (frame times ungated)', description: JSON.stringify(summary) });
    expect(r.rain, 'raining').toBeGreaterThan(0);
    expect(r.shafts, 'the rain\'s sky pass built').toBe(true);
    expect(r.variants, 'the wet variants swapped in').toBe('swapped');
    expect(r.made.length, 'pipelines created after the switch').toBeGreaterThan(0);
    expect(sync.map((m) => m.what), 'pipelines created without the promise list (blocking a frame)').toEqual([]);
    expect(crowded, 'frames that built two large parts').toEqual([]);
  });
}
