// Light shafts (plan 01, T6.7; src/weather/clouds/shafts.js). With broken cumulus, a low Sun and aerosol optical depth
// 0.35, rays are visible and radiate from the Sun; with a clear sky at optical depth 0.05 nothing is visible (the pass is
// not even in the pipeline: clear means free, C1). The probe: the scene's luminance along an arc 3 degrees about the Sun,
// below it (the haze over the mountains), in the frame as displayed (the app's capture: the pass is a pipeline stage,
// after the scene pass that probe() reads), in linear light, against the same arc drawn with the pass left out
// (?shafts=0), point by point: across a ray the ratio swings above and below 1 (measured 0.895 to 1.02 on the reference M4,
// both backends: the haze without the pass carries the coarse volume's shadow, the pass the rays); with no pass it is 1.
import { test, expect } from '@playwright/test';
import { boot } from '../helpers/app.js';

test.describe.configure({ timeout: 600_000 });
test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });

const ARC_DEG = 3;

/** Stage the scene in a page and read the arc: { L, exposure, stage, shafts }. */
async function arc(page, { cloudy }) {
  return page.evaluate(async ({ cloudy, R }) => {
    const s = window.__skyline, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const frames = async (n) => { for (let i = 0; i < n; i++) { s.invalidate(); await new Promise((r) => requestAnimationFrame(r)); } };
    s.attractions.freeze(47);
    // the weather provider first: before it a frozen preset is the fallback clear weather, and the state changes when it comes
    for (let i = 0; i < 600 && !s.weather; i++) await sleep(50);
    const t = s.env.ephemeris.timeOfSunAltitude(6, Date.UTC(2026, 6, 14, 12), 'setting');
    if (cloudy) {
      // the cumulus preset, its cover 0.4 and its optical depth 0.35
      s.env.freeze({ time: t, weather: 'cumulus', seed: 1 });
      for (let i = 0; i < 200 && !s.env.state.weather.clouds.length; i++) await frames(1);
      const base = s.env.state.weather;
      s.env.freeze({ time: t, weather: { ...base, aerosol: { ...base.aerosol, aod550: 0.35 }, clouds: base.clouds.map((c) => ({ ...c, cover: 0.4 })) }, seed: 1 });
    } else {
      // the clear preset (its optical depth 0.06 by the provider), at 0.05, no cloud
      s.env.freeze({ time: t, weather: 'clear', seed: 1 });
      await frames(3);
      const base = s.env.state.weather;
      s.env.freeze({ time: t, weather: { ...base, aerosol: { ...base.aerosol, aod550: 0.05 }, clouds: [] }, seed: 1 });
    }
    for (let i = 0; i < 600; i++) { await frames(1); const c = s.clouds; if (!cloudy || (c && c.stats.compiled && c.fade >= 1)) break; await sleep(50); }
    const sun = s.env.state.sun.dir, g = s.cameraLimits.groundAt(0, 0);
    s.cameraLimits.enabled = false; s.controls.enabled = false; s.controls.update = () => false;
    const c = s.camera, h = Math.hypot(sun.x, sun.z);
    c.position.set(0, g + 150, 0); c.up.set(0, 1, 0); c.lookAt((sun.x / h) * 1000, g + 270, (sun.z / h) * 1000); c.updateMatrixWorld(true);
    await frames(4); await s.loop.settle(); await frames(4); await s.loop.settle();
    const V = s.three.Vector3, sd = new V(sun.x, sun.y, sun.z).normalize();
    const right = new V().crossVectors(sd, new V(0, 1, 0)).normalize(), up = new V().crossVectors(right, sd).normalize();
    const pts = [];
    for (let k = 0; k < 64; k++) {
      const a = ((200 + (140 * k) / 63) * Math.PI) / 180, rr = (R * Math.PI) / 180;
      const d = sd.clone().multiplyScalar(Math.cos(rr)).add(right.clone().multiplyScalar(Math.sin(rr) * Math.cos(a))).add(up.clone().multiplyScalar(Math.sin(rr) * Math.sin(a)));
      const p = c.position.clone().add(d.multiplyScalar(1e5)).project(c);
      pts.push([p.x, p.y]);
    }
    // the recorder (a capture once came out empty on WebGL2: NaN along the arc, 27 November 2026): the loop's frames and
    // invalidations around the capture, and what the capture's own draw drew; reported when the arc reads 0 or NaN
    s.loop.record(true);
    const before = { frames: s.perf.frames(), compiling: s.renderer.info.programs ? s.renderer.info.programs.length : null };
    const blob = await s.capture();
    const drew = { drawCalls: s.renderer.info.render.drawCalls, calls: s.renderer.info.render.calls, triangles: s.renderer.info.render.triangles };
    const rec = s.loop.record(false);
    const bmp = await createImageBitmap(blob);
    const ctx = new OffscreenCanvas(bmp.width, bmp.height).getContext("2d");
    ctx.drawImage(bmp, 0, 0);
    const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const L = pts.map(([x, y]) => {
      const px = Math.round(((x + 1) / 2) * bmp.width), py = Math.round(((1 - y) / 2) * bmp.height);
      const d = ctx.getImageData(px - 2, py - 2, 5, 5).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4) sum += 0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2]);
      return sum / 25;
    });
    let recorder = null;
    if (!L.every((v) => v > 0)) {
      const all = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
      let black = 0;
      for (let i = 0; i < all.length; i += 4) if (all[i] + all[i + 1] + all[i + 2] === 0) black++;
      recorder = { black, pixels: all.length / 4, before, drew, loopFrames: s.perf.frames() - before.frames, rec };
    }
    return { L, recorder, exposure: s.uniforms.exposure.value, loaded: !!s.clouds, shafts: s.atmosphere.froxels.uniforms.shafts.value, aod: s.env.state.weather.aerosol.aod550 };
  }, { cloudy, R: ARC_DEG });
}

for (const backend of ['webgpu', 'webgl2']) {
  const q = (extra) => `backend=${backend === 'webgl2' ? 'webgl' : 'webgpu'}&nobench=1&q=high${extra}`;
  const pair = async (browser, cloudy) => {
    const out = {};
    for (const [name, extra] of [['on', ''], ['off', '&shafts=0']]) {
      const page = await browser.newPage();
      await boot(page, 'lv', q(extra));
      test.skip((await page.evaluate(() => window.__skyline.perf.gpu().backend)) !== backend, `the browser draws with another backend than ${backend}`);
      out[name] = await arc(page, { cloudy });
      await page.close();
    }
    for (const name of ['on', 'off']) {
      if (out[name].recorder) {
        const what = JSON.stringify(out[name].recorder, null, 1);
        console.log(`empty capture (${name}):\n${what}`);
        test.info().annotations.push({ type: `empty capture (${name})`, description: what });
      }
    }
    const ratio = out.on.L.map((v, i) => v / out.off.L[i]);
    return { ...out, ratio, lo: Math.min(...ratio), hi: Math.max(...ratio) };
  };

  test(`${backend}: broken cumulus, the Sun at 6 degrees, optical depth 0.35: rays radiate from the Sun`, async ({ browser }) => {
    const r = await pair(browser, true);
    test.info().annotations.push({ type: 'across the rays', description: JSON.stringify({ lo: r.lo, hi: r.hi, ratio: r.ratio.map((x) => +x.toFixed(3)) }) });
    expect(r.on.shafts, 'the pass is on').toBe(1);
    expect(r.hi / r.lo, 'contrast across the rays (on against off)').toBeGreaterThan(1.08);
    expect(r.lo, 'a shaded ray').toBeLessThan(0.95);
    // the exposure is the light's, not the picture's
    expect(r.on.exposure).toBe(r.off.exposure);
  });

  // nothing of the pass exists on a clear sky (C1): no cloud system (its chunk is not even loaded), the haze volume's own
  // shadow as ever. (Two page loads of the same clear frame differ by up to 3 % along the arc on their own, which says
  // nothing about the pass, so the frames are not compared across loads.)
  test(`${backend}: a clear sky at optical depth 0.05: nothing, and no pass`, async ({ page }) => {
    await boot(page, 'lv', q(''));
    test.skip((await page.evaluate(() => window.__skyline.perf.gpu().backend)) !== backend, `the browser draws with another backend than ${backend}`);
    const r = await arc(page, { cloudy: false });
    test.info().annotations.push({ type: 'clear', description: JSON.stringify({ aod: r.aod, loaded: r.loaded, shafts: r.shafts }) });
    expect(r.aod).toBeCloseTo(0.05, 3);
    expect(r.loaded, 'no cloud system on a clear sky').toBe(false);
    expect(r.shafts).toBe(0);
  });
}
