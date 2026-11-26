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

  // the join of phase 3's halves: the far terrain shadow (T3.6) multiplies the key light once on a surface. The key light's
  // node (src/sky/atmosphere/lightNode.js) multiplies env.nodes.terrainShadow in; the cascades' node does not
  // (shadowOptions.terrainInKeyShadow, set by the look). At 19:40 on 21 June (the Sun 3 degrees up) the valley 3 km west
  // of the Strip is in the Spring Mountains' penumbra (about half); a white panel there facing the Sun, lit by the key
  // light alone: its luminance with the terrain shadow over the same without it is the terrain shadow's value at that
  // point, not its square.
  test('the far terrain shadow counts once on a surface: the key-light term in a penumbra at sunset is s, not s squared', async ({ page }) => {
    await boot(page, 'lv');
    await page.evaluate(() => { const s = window.__skyline; s.attractions.freeze(47); s.env.enterClock(); s.clock.setLocal({ year: 2026, month: 6, day: 21, hour: 19, minute: 40 }); s.invalidate(); });
    await frames(page, 4);
    await page.waitForFunction(() => !window.__skyline.flying(), null, { timeout: 120_000 });
    const r = await page.evaluate(async () => {
      const s = window.__skyline, c = s.camera, sh = s.shadows.debug;
      // the far terrain shadow for this light, computed now (it is otherwise scheduled between frames)
      sh.redrawTerrain();
      await sh.terrainSettled();
      const X = -3000, Z = 0, terrain = await sh.terrainAt(X, Z);
      const { Mesh, PlaneGeometry, MeshLambertNodeMaterial: Mat } = s.webgpu;
      const d = s.env.state.key.dir.clone();
      // the panels in the penumbra: the far terrain shadow lights what stands above the ground by its own height (the
      // Fly merge, 25 November), so they go where the shadow at their height is nearest a half, in the first 300 m
      const ground = s.cameraLimits.groundAt(X, Z);
      let g = ground + 150, best = Infinity;
      for (let dy = 5; dy <= 300; dy += 5) { const v = await sh.terrainAt(X, Z, ground + dy); if (Math.abs(v - 0.5) < best) { best = Math.abs(v - 0.5); g = ground + dy; } }
      // two white panels side by side facing the key light: one receives the cascades' shadow (as buildings and the
      // terrain grids do), one does not (as Drive's road, the wide terrain and the apron do)
      const side = new s.three.Vector3(-d.z, 0, d.x).normalize().multiplyScalar(60);
      const panels = [true, false].map((receives, i) => {
        const m = new Mesh(new PlaneGeometry(100, 100), new Mat({ color: 0xffffff, fog: false }));
        m.receiveShadow = receives;
        m.position.set(X + side.x * (i ? 1 : -1), g, Z + side.z * (i ? 1 : -1));
        m.lookAt(m.position.x + d.x, m.position.y + d.y, m.position.z + d.z);
        s.scene.add(m);
        return m;
      });
      const sAt = [];
      for (const m of panels) sAt.push(await sh.terrainAt(m.position.x, m.position.z, m.position.y));
      // from the Sun's side, above the panels: along the Sun's 3 degrees the valley rising west would hide them (a
      // Lambert panel's luminance does not depend on where it is seen from). Placed again before every read: an await
      // lets the app's frames run, and they put the camera back on its view
      s.cameraLimits.enabled = false; s.controls.enabled = false; s.controls.update = () => false;
      const h = Math.hypot(d.x, d.z);
      const place = () => {
        c.position.set(X + (d.x / h) * 700, g + 200, Z + (d.z / h) * 700); c.up.set(0, 1, 0);
        c.lookAt(X, g, Z); c.fov = 10; c.updateProjectionMatrix(); c.updateMatrixWorld(true);
      };
      const ndc = (m) => { const v = m.position.clone().project(c); return [v.x, v.y]; };
      const read = async () => { place(); return (await s.pipeline.probeMany(panels.map(ndc))).map((p) => p.luminanceCdM2); };
      // the key light alone: the sky's light off (the street lights are off at +3 degrees), and the cascades at strength
      // 0 (not what is measured; the far terrain term is outside them). Hiding the key light instead makes three build
      // its light node again, which the app never does
      const skyLight = s.scene.getObjectByName('sky light');
      skyLight.intensity = 0;
      sh.setIntensity(0, 1); await read(); // the panels' programs built
      const withT = await read();
      sh.setIntensity(0, 0); const withoutT = await read();
      sh.setIntensity(1, 1);
      skyLight.intensity = 1;
      panels.forEach((m) => s.scene.remove(m));
      const out = {};
      ['receives', 'not'].forEach((k, i) => { out[k] = { s: sAt[i], with: withT[i], without: withoutT[i], ratio: withT[i] / withoutT[i] }; });
      return { terrain, aboveGroundM: g - ground, ...out, alt: s.env.state.sun.altDeg, street: s.env.state.lights.street };
    });
    test.info().annotations.push({ type: 'key-light term in a penumbra', description: JSON.stringify(r) });
    // once: the ratio is s (within 0.05); twice it would be s squared (0.25 for s = 0.5)
    for (const k of ['receives', 'not']) {
      expect(r[k].without, k).toBeGreaterThan(0);
      expect(r[k].s, k).toBeGreaterThan(0.2);
      expect(r[k].s, k).toBeLessThan(0.8);
      expect(Math.abs(r[k].ratio - r[k].s), k).toBeLessThan(0.05);
    }
  });

  // the join of phase 3's halves: the cascades hang on the one key light (sun.shadow.shadowNode, a CascadeShadowNode),
  // and the key light's own node (lightNode.js, KeyLightNode) takes the light colour three gives it, which carries that
  // shadow, whichever body is the key: one light, one node, the cross-fade only scaling its strength. On 24 November
  // 2026 (the full Moon of the 25th): the Sun at noon, the Sun at about half weight as it sets, the Moon at about half
  // weight as the Sun sinks below -6 degrees, and the full Moon at 22:00. In each: the cascades' node is the key light
  // node's shadow; and, with the key light alone on the scene's light (no sky light, the city's lights off, no far
  // terrain shadow), the points of a grid the cascades darken by more than half, from the Strat looking west and looking
  // away from the light. At night the ground's street glow (emitted, not switched by `lights`) outshines the Moon, so
  // the Moon's counts are small: the half Moon's is recorded, not gated.
  test('the cascades shadow the key light for the Sun, the Moon and the cross-fade between them', async ({ page }) => {
    await boot(page, 'lv');
    const settle = async () => {
      await frames(page, 3);
      await page.evaluate(() => window.__skyline.loop.settle());
      await page.evaluate(() => window.__skyline.shadows.debug.terrainSettled());
      await page.waitForTimeout(1000); // the view tiles redraw about 400 ms after the camera stops
      await page.evaluate(() => window.__skyline.loop.settle());
    };
    // the minutes at which the key's weight is nearest one half, for the Sun and for the Moon, found by the state itself
    const times = await page.evaluate(() => {
      const s = window.__skyline;
      s.attractions.freeze(47);
      const half = (body) => {
        let best = null;
        for (let m = 0; m < 180; m++) {
          const t = Date.UTC(2026, 10, 24, 23, 30) + m * 60000; // 16:30 PST on
          s.env.freeze({ time: t, lights: 0 });
          const k = s.env.state.key;
          if (k.body === body && (!best || Math.abs(k.weight - 0.5) < Math.abs(best.w - 0.5))) best = { t, w: k.weight };
        }
        return best.t;
      };
      return { 'sun, noon': Date.UTC(2026, 10, 24, 19, 30), 'sun, half': half('sun'), 'moon, half': half('moon'), 'moon, full': Date.UTC(2026, 10, 25, 6) };
    });
    const rows = {};
    for (const [name, t] of Object.entries(times)) {
      const row = rows[name] = {};
      for (const look of ['west', 'away']) {
        await page.evaluate(({ t, look }) => {
          const s = window.__skyline, c = s.camera;
          s.setView('strat');
          s.env.freeze({ time: t, lights: 0 });
          if (look === 'away') {
            const d = s.env.state.key.dir, h = Math.hypot(d.x, d.z) || 1;
            s.controls.target.set(c.position.x - (d.x / h) * 600, c.position.y - 120, c.position.z - (d.z / h) * 600);
          }
          s.invalidate();
        }, { t, look });
        await page.waitForFunction(() => !window.__skyline.flying(), null, { timeout: 120_000 });
        await settle();
        Object.assign(row, await page.evaluate(async (look) => {
          const s = window.__skyline, sh = s.shadows.debug, k = s.env.state.key;
          const ln = sh.node.lightNode;
          const sky = s.scene.getObjectByName('sky light');
          sky.intensity = 0;
          const grid = [];
          for (let j = 0; j < 24; j++) for (let i = 0; i < 36; i++) grid.push([-0.97 + (1.94 * i) / 35, -0.97 + (1.94 * j) / 23]);
          const read = async () => (await s.pipeline.probeMany(grid)).map((p) => p.luminanceCdM2);
          sh.setIntensity(1, 0); const on = await read();
          sh.setIntensity(0, 0); const off = await read();
          sh.setIntensity(1, 1);
          sky.intensity = 1;
          return {
            body: k.body, weight: +k.weight.toFixed(3),
            held: s.sun.shadow.shadowNode === sh.node && !!ln && ln.light === s.sun && ln.shadowNode === sh.node && ln.constructor.type === 'KeyLightNode',
            [look]: on.filter((v, i) => off[i] > 1e-6 && v < 0.5 * off[i]).length,
          };
        }, look));
      }
    }
    await page.evaluate(() => window.__skyline.env.unfreeze());
    test.info().annotations.push({ type: 'the cascades held by the key light node; points of 864 they darken, by light and view', description: JSON.stringify(rows) });
    expect(rows['sun, noon']).toMatchObject({ body: 'sun', weight: 1 });
    expect(rows['moon, full']).toMatchObject({ body: 'moon', weight: 1 });
    for (const k of ['sun, half', 'moon, half']) {
      expect(rows[k].body).toBe(k.split(',')[0]);
      expect(rows[k].weight, k).toBeGreaterThan(0.25);
      expect(rows[k].weight, k).toBeLessThan(0.75);
    }
    for (const [name, r] of Object.entries(rows)) expect(r.held, `${name}: the key light node holds the cascades`).toBe(true);
    const best = (r) => Math.max(r.west, r.away);
    expect(best(rows['sun, noon']), 'sun, noon').toBeGreaterThan(10);
    expect(best(rows['sun, half']), 'sun, half').toBeGreaterThan(10);
    expect(best(rows['moon, full']), 'moon, full').toBeGreaterThan(3);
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
