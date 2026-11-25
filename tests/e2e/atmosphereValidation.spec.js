// T3.8: the atmosphere rows of plan 01, section 8.2, in the running app. Each row's own test lives beside its task:
//   vertical Rayleigh optical depth, zenith extinction, air mass at the horizon, the Sun above the atmosphere
//                                       tests/unit/sky/atmosphere.test.js (T3.1)
//   twilight illuminance, +5 to -18     tests/unit/sky/twilight.test.js (CPU) and below (the app's env.state)
//   sky luminance against the oracle    tests/e2e/sky.spec.js (T3.3) and tests/unit/sky/atmosphere.test.js (CPU)
//   Koschmieder contrast, horizon dip   tests/e2e/aerialPerspective.spec.js (T3.4)
//   direct-normal illuminance           below (T3.5)
//   moonless and moonlit zenith         tests/unit/sky/naturalSky.test.js (T3.7)
// Here: what the app itself reports and draws. A small viewport (decision 23).
import { test, expect } from '@playwright/test';
import { boot, frames } from '../helpers/app.js';
import ref from '../reference/twilight.json' with { type: 'json' };
import { atmosphereParams, clearAirMedium, CLEAR_AIR } from '../../src/sky/atmosphere/params.js';

test.use({ viewport: { width: 320, height: 200 } });
test.setTimeout(900_000);

const freezeAndRead = (page, o) => page.evaluate(async (o) => {
  const s = window.__skyline;
  s.env.freeze(o); s.invalidate();
  await new Promise((d) => requestAnimationFrame(() => requestAnimationFrame(d)));
  const st = s.env.state;
  return { horizontalLux: st.sky.horizontalLux, ambientLux: st.sky.ambientLux, keyLux: s.look.current.keyLux, keyBody: st.key.body };
}, o);

test.describe('T3.8: section 8.2 in the app', () => {
  test('twilight: env.state.sky.horizontalLux against the Explanatory Supplement (0.3 in log10 to -12, 0.5 at -18)', async ({ page }) => {
    await boot(page, 'lv');
    const rows = [];
    const s = ref.sources.supplement;
    for (const [i, alt] of s.sunAltitudeDeg.entries()) {
      // at the reference night's new Moon: the table is a moonless sky
      const r = await freezeAndRead(page, { time: Date.UTC(2026, 2, 19, 5), sunAzAlt: [270, alt] });
      const err = Math.log10(r.horizontalLux / s.lux[i]);
      rows.push({ alt, lux: r.horizontalLux, table: s.lux[i], err });
    }
    test.info().annotations.push({ type: 'twilight', description: JSON.stringify(rows) });
    for (const r of rows) expect(Math.abs(r.err), `Sun at ${r.alt}`).toBeLessThan(r.alt >= -12 ? 0.3 : 0.5);
  });

  test('direct-normal illuminance, clear sky (optical depth 0.05), Sun at 60 degrees: 95 to 115 klx', async ({ page }) => {
    await boot(page, 'lv');
    const p = atmosphereParams({ medium: clearAirMedium({ ...CLEAR_AIR.lv, aod550: 0.05 }), groundAltitudeM: 620 });
    await page.evaluate((p) => window.__skyline.atmosphere.setParamsOverride(p), p);
    const r = await freezeAndRead(page, { sunAzAlt: [180, 60] });
    test.info().annotations.push({ type: 'direct normal', description: JSON.stringify(r) });
    expect(r.keyBody).toBe('sun');
    expect(r.keyLux).toBeGreaterThan(95000);
    expect(r.keyLux).toBeLessThan(115000);
    // diffuse on a horizontal surface, T3.5: 8 to 20 klx
    expect(r.ambientLux).toBeGreaterThan(8000);
    expect(r.ambientLux).toBeLessThan(20000);
  });

  test('alpenglow: with the Sun at 0.5 degrees a summit 3 km up is lit at least twice as brightly as the valley floor', async ({ page }) => {
    await boot(page, 'lv');
    await page.evaluate(() => window.__skyline.env.freeze({ sunAzAlt: [270, 0.5] }));
    await frames(page, 2);
    await page.waitForFunction(() => !window.__skyline.flying(), null, { timeout: 120_000 });
    // two white panels facing the Sun, one at the valley floor and one 3 km above it, no shadows, no haze on them
    const r = await page.evaluate(async () => {
      const s = window.__skyline, c = s.camera;
      const { Mesh, PlaneGeometry, MeshLambertNodeMaterial: Mat } = s.webgpu;
      const g = s.cameraLimits.groundAt(0, 0);
      const panels = [0, 3000].map((h, i) => {
        const m = new Mesh(new PlaneGeometry(200, 200), new Mat({ color: 0xffffff, fog: false }));
        m.position.set(i * 400, g + 50 + h, 0);
        m.rotation.y = -Math.PI / 2; // facing -x, the Sun in the west
        s.scene.add(m);
        return m;
      });
      s.cameraLimits.enabled = false; s.controls.enabled = false; s.controls.update = () => false;
      const out = [];
      for (const p of panels) {
        c.position.set(p.position.x - 2000, p.position.y, p.position.z); c.up.set(0, 1, 0);
        c.lookAt(p.position); c.fov = 10; c.updateProjectionMatrix(); c.updateMatrixWorld(true);
        const [v] = await s.pipeline.probeMany([[0, 0]]);
        out.push(v.luminanceCdM2);
      }
      panels.forEach((p) => s.scene.remove(p));
      return out;
    });
    test.info().annotations.push({ type: 'valley, summit (cd/m2)', description: JSON.stringify(r) });
    expect(r[1] / r[0]).toBeGreaterThan(2);
  });
});
