// The aerosol's top (plan 01, decision 34): the weather's aerosol ends at the boundary layer or a broken or overcast
// deck's top. lv-wx's sample (4 SM in mist, optical depth 0.93, overcast stratocumulus 817 to 1,517 m above sea level)
// on the map's valley: a climb from 100 m to 2.5 km above the ground, every 100 m, has no step in the light at fixed
// directions; above the top the sky's colour is the clear air's. (The visibility at the ground is the report's:
// tests/unit/weather/aerosolTop.test.js.) A small viewport (decision 23).
import { test, expect } from '@playwright/test';
import { boot } from '../helpers/app.js';
import { atmosphereMedium } from '../../src/weather/medium.js';
import { atmosphereParams, defaultMedium } from '../../src/sky/atmosphere/params.js';

test.use({ viewport: { width: 320, height: 200 } });
test.setTimeout(900_000);

const GROUND = 620;
const wx = { aerosol: { aod550: 0.93, angstrom: 1.3, dustUgM3: 0, layerHeightM: 1500 }, visibilityM: 10440, rh: 0.93,
  clouds: [{ genus: 'sc', baseM: 817, topM: 1517, cover: 1 }] };

test('a climb through the aerosol\'s top has no step, and above it the sky is the clear air\'s', async ({ page }) => {
  await boot(page, 'lv');
  const weather = atmosphereParams({ medium: atmosphereMedium(wx, { elevationM: GROUND }), groundAltitudeM: GROUND });
  const clear = atmosphereParams({ medium: defaultMedium('lv'), groundAltitudeM: GROUND });
  await page.evaluate(() => { const s = window.__skyline; s.env.freeze({ sunAzAlt: [200, 35] }); s.invalidate(); });
  await page.waitForFunction(() => !window.__skyline.flying(), null, { timeout: 120_000 });
  // the camera over the valley east of the Strip, looking north-east, level; the light read at the zenith side of the
  // view, just above the horizon, and below it, before exposure (pipeline.probeMany)
  const read = (params, h) => page.evaluate(async ({ params, h }) => {
    const s = window.__skyline, c = s.camera, a = s.atmosphere;
    a.setParamsOverride(params);
    s.cameraLimits.enabled = false; s.controls.enabled = false; s.controls.update = () => false;
    const x = 6000, z = -6000, g = s.cameraLimits.groundAt(x, z);
    const pose = () => { c.position.set(x, g + h, z); c.up.set(0, 1, 0); c.lookAt(x + 1000, g + h, z - 1000); c.fov = 50; c.updateProjectionMatrix(); c.updateMatrixWorld(true); };
    pose(); s.invalidate();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
    pose();
    const r = await s.pipeline.probeMany([[0, 0.9], [0, 0.15], [0, -0.6]]);
    return r.map((p) => ({ L: p.luminanceCdM2, rgb: p.rgb }));
  }, { params, h });
  const climb = [];
  for (let h = 100; h <= 2500; h += 100) climb.push({ h, v: await read(weather, h) });
  const top = (atmosphereMedium(wx, { elevationM: GROUND }).aerosolTopM);
  test.info().annotations.push({ type: 'climb (cd/m2: up, horizon, down)', description: JSON.stringify({ top, climb: climb.map((c) => [c.h, ...c.v.map((x) => Math.round(x.L))]) }) });
  // no step (the view down is left out: the ground it lands on moves with the height). Leaving a haze's top, a level
  // view goes from the haze to the clear horizon: a real change, fast because a level ray grazes the top for tens of
  // kilometres. What is required is that it is spread: across the top (500 m below it to 300 m above), no 100 m of
  // the climb carries more than 60 % of the whole change, so it takes at least two samples, and no 100 m changes the
  // light by 40 % or more anywhere
  const rel = (a, b) => Math.abs(b - a) / Math.max(a, b);
  let worst = 0, at = null;
  for (let i = 1; i < climb.length; i++) for (const k of [0, 1]) {
    const d = rel(climb[i - 1].v[k].L, climb[i].v[k].L);
    if (d > worst) { worst = d; at = [climb[i - 1].h, climb[i].h, k ? 'horizon' : 'up']; }
  }
  const across = climb.filter((c) => c.h >= top - 500 && c.h <= top + 300);
  const share = [0, 1].map((k) => {
    const L = across.map((c) => c.v[k].L), total = Math.abs(L[L.length - 1] - L[0]);
    const largest = Math.max(...L.slice(1).map((v, i) => Math.abs(v - L[i])));
    return total > 0.05 * L[0] ? largest / total : 0; // a change under 5 % in all is no step to speak of
  });
  test.info().annotations.push({ type: 'steps', description: JSON.stringify({ worst, at, shareOfTheChangeInOne100m: { up: share[0], horizon: share[1] } }) });
  expect(worst).toBeLessThan(0.4);
  for (const s of share) expect(s).toBeLessThan(0.6);
  // above the top: the sky's chromaticity, up and at the horizon, within 0.03 of the clear air's at the same height
  const chroma = (rgb) => { const t = rgb[0] + rgb[1] + rgb[2]; return [rgb[0] / t, rgb[1] / t]; };
  const above = await read(weather, 2500), clearAbove = await read(clear, 2500);
  for (const k of [0, 1]) {
    const [a, b] = [chroma(above[k].rgb), chroma(clearAbove[k].rgb)];
    test.info().annotations.push({ type: `chromaticity ${k ? 'horizon' : 'up'} (weather, clear)`, description: JSON.stringify([a, b]) });
    expect(Math.abs(a[0] - b[0])).toBeLessThan(0.03);
    expect(Math.abs(a[1] - b[1])).toBeLessThan(0.03);
  }
  await page.evaluate(() => window.__skyline.atmosphere.setParamsOverride(null));
});
