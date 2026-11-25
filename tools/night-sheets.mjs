// Phase 4's pictures for review, on this machine's GPU (node tools/night-sheets.mjs <baseUrl> <outDir>):
//   strip-{100,50,0}     the Strat deck at the reference night, the lights-out slider at 100, 50 and 0 %
//   dark-{100,50,0}      the city from a dark site 25 km west (Red Rock), the same three
//   milkyway-{100,0}     the galactic centre in the south, 15 July 2026 near new Moon, lights on and out
//   luxor-{lit,hidden,moved}  the Strat deck toward the Luxor beam: as it stands, Luxor hidden, Luxor dragged 600 m east
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(process.cwd() + '/');
const { chromium } = require('@playwright/test');
const [base, out, extra = ''] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal'] });

async function open(city, query = '') {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', (e) => console.log('pageerror', String(e).slice(0, 300)));
  await page.goto(`${base}/?city=${city}&backend=webgl&nobench=1&q=high${query}${extra}`, { timeout: 180000 });
  await page.waitForFunction(() => window.__skyline && window.__skyline.attractions, null, { timeout: 180000 });
  await page.evaluate(() => window.__skyline.attractions.ready);
  await page.addStyleTag({ content: '#tip,#hint,#toast{visibility:hidden!important}' });
  return page;
}
const settle = (page) => page.evaluate(async () => {
  const s = window.__skyline;
  s.invalidate();
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  await s.night.ready();
  await new Promise((r) => setTimeout(r, 300));
  await s.loop.settle();
});
async function shot(page, name) {
  await settle(page);
  // a fresh frame captured by the app (headless page screenshots of a canvas came out blank at times)
  const b64 = await page.evaluate(async () => {
    const blob = await window.__skyline.capture();
    const buf = new Uint8Array(await blob.arrayBuffer());
    let s = ''; for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(s);
  });
  fs.writeFileSync(`${out}/${name}.png`, Buffer.from(b64, 'base64'));
  const r = await page.evaluate(() => { const x = window.__skyline.night.readout(); return x && { mag: +x.magArcsec2.toFixed(2), limit: +x.limitingMag.toFixed(2), stars: x.stars, bortle: x.bortle, milkyWay: x.milkyWay }; });
  console.log(name, JSON.stringify(r));
}
const pose = (page, pos, at) => page.evaluate(({ pos, at }) => {
  const s = window.__skyline, c = s.camera;
  s.cameraLimits.enabled = false; s.controls.enabled = false; s.controls.update = () => false;
  c.position.set(...pos); c.up.set(0, 1, 0); c.lookAt(...at); c.updateMatrixWorld(true); s.invalidate();
}, { pos, at });
const lights = (page, f) => page.evaluate((f) => window.__skyline.env.setCityFactor(f), f);

{
  const page = await open('lv');
  await page.evaluate(async () => { const s = window.__skyline; s.attractions.freeze(47); s.setSetting('night', true); s.setView('strat'); await new Promise((r) => setTimeout(r, 400)); while (s.flying()) await new Promise((r) => setTimeout(r, 100)); });
  for (const f of [1, 0.5, 0]) { await lights(page, f); await shot(page, `strip-${Math.round(f * 100)}`); }
  await lights(page, 1);
  // a dark site: above Red Rock Canyon, 25 km west and 2.3 km above sea level, looking east at the city
  await pose(page, [-25000, 1700, 2000], [0, 900, 0]);
  for (const f of [1, 0.5, 0]) { await lights(page, f); await shot(page, `dark-${Math.round(f * 100)}`); }
  await lights(page, 1);
  // the Luxor beam from the Strat deck's camera, turned toward it
  await page.evaluate(async () => { const s = window.__skyline; s.setView('strat'); await new Promise((r) => setTimeout(r, 400)); while (s.flying()) await new Promise((r) => setTimeout(r, 100)); });
  const apex = await page.evaluate(() => window.__skyline.night.beam.uniforms.apex.value.toArray());
  const cam = await page.evaluate(() => window.__skyline.camera.position.toArray());
  await pose(page, cam, [apex[0], apex[1] + 900, apex[2]]);
  await shot(page, 'luxor-lit');
  await page.evaluate(() => { const s = window.__skyline; const e = s.tall.find((t) => t.data.id === 'w27858544'); e.mesh.visible = false; s.night.registry.setBuildingState('w27858544', { visible: false, dx: 0, dz: 0 }); s.invalidate(); });
  await shot(page, 'luxor-hidden');
  await page.evaluate(() => { const s = window.__skyline; const e = s.tall.find((t) => t.data.id === 'w27858544'); e.mesh.visible = true; s.place(e, 600, 0); s.invalidate(); });
  await shot(page, 'luxor-moved');
  await page.close();
}
{
  const page = await open('lv');
  await page.evaluate(async () => { const s = window.__skyline; s.attractions.freeze(47); s.env.freeze({ time: Date.UTC(2026, 6, 15, 6, 0) }); });
  const gc = await page.evaluate(() => {
    const s = window.__skyline, m = s.env.ephemeris.eqjToScene(s.env.state.timeMs);
    const ra = (266.405 * Math.PI) / 180, dec = (-28.936 * Math.PI) / 180;
    return new s.three.Vector3(Math.cos(dec) * Math.cos(ra), Math.cos(dec) * Math.sin(ra), Math.sin(dec)).applyMatrix3(m).toArray();
  });
  await page.evaluate(() => { const c = window.__skyline.camera; c.fov = 60; c.updateProjectionMatrix(); });
  await pose(page, [-25000, 600, 2000], [-25000 + gc[0] * 1000, 600 + (gc[1] + 0.12) * 1000, 2000 + gc[2] * 1000]);
  for (const f of [1, 0]) { await lights(page, f); await page.evaluate(() => window.__skyline.night.milky.load('4k')); await shot(page, `milkyway-${f * 100}`); }
  await page.close();
}
await browser.close();
