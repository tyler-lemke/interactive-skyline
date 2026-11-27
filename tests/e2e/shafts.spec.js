// Light shafts (plan 01, T6.7; src/weather/clouds/shafts.js). With broken cumulus, a low Sun and aerosol optical depth
// 0.35, rays are visible and radiate from the Sun; with a clear sky at optical depth 0.05 nothing is visible (the pass is
// not even in the pipeline: clear means free, C1). The probe: the scene's luminance along an arc 3 degrees about the Sun,
// below it (the haze over the mountains), against the same arc drawn with the pass left out (?shafts=0), point by point:
// across a ray the ratio swings above and below 1 (measured 0.65 to 1.24 on the reference M4); with no pass it is 1.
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
    const t = s.env.ephemeris.timeOfSunAltitude(6, Date.UTC(2026, 6, 14, 12), 'setting');
    if (cloudy) {
      // the cumulus preset, its cover 0.4 and its optical depth 0.35
      s.env.freeze({ time: t, weather: 'cumulus', seed: 1 });
      for (let i = 0; i < 200 && !s.env.state.weather.clouds.length; i++) await frames(1);
      const base = s.env.state.weather;
      s.env.freeze({ time: t, weather: { ...base, aerosol: { ...base.aerosol, aod550: 0.35 }, clouds: base.clouds.map((c) => ({ ...c, cover: 0.4 })) }, seed: 1 });
    } else s.env.freeze({ time: t, weather: 'clear', seed: 1 }); // the clear preset: optical depth 0.05, no cloud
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
    const L = (await s.pipeline.probeMany(pts)).map((r) => r.luminanceCdM2);
    return { L, exposure: s.uniforms.exposure.value, loaded: !!s.clouds, shafts: s.atmosphere.froxels.uniforms.shafts.value, aod: s.env.state.medium && s.env.state.medium.aerosolOpticalDepth };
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
    const ratio = out.on.L.map((v, i) => v / out.off.L[i]);
    return { ...out, ratio, lo: Math.min(...ratio), hi: Math.max(...ratio) };
  };

  test(`${backend}: broken cumulus, the Sun at 6 degrees, optical depth 0.35: rays radiate from the Sun`, async ({ browser }) => {
    const r = await pair(browser, true);
    test.info().annotations.push({ type: 'across the rays', description: JSON.stringify({ lo: r.lo, hi: r.hi, ratio: r.ratio.map((x) => +x.toFixed(3)) }) });
    expect(r.on.shafts, 'the pass is on').toBe(1);
    expect(r.hi / r.lo, 'contrast across the rays (on against off)').toBeGreaterThan(1.3);
    expect(r.lo, 'a shaded ray').toBeLessThan(0.9);
    expect(r.hi, 'a lit ray').toBeGreaterThan(1.05);
    // the exposure is the light's, not the picture's
    expect(r.on.exposure).toBe(r.off.exposure);
  });

  test(`${backend}: a clear sky at optical depth 0.05: nothing, and no pass`, async ({ browser }) => {
    const r = await pair(browser, false);
    test.info().annotations.push({ type: 'clear', description: JSON.stringify({ lo: r.lo, hi: r.hi, loaded: r.on.loaded }) });
    expect(r.on.aod).toBeCloseTo(0.05, 3);
    expect(r.on.loaded, 'no cloud system on a clear sky').toBe(false);
    expect(r.on.shafts).toBe(0);
    expect(r.hi).toBeCloseTo(1, 6);
    expect(r.lo).toBeCloseTo(1, 6);
  });
}
