// Photo boards (plan 01, section 8.4; task T3.8): for each sourced photograph in tests/reference/photos/photos.json,
// freeze the app at the photo's instant, stand the camera where the photographer stood, and save the rendered frame
// beside the photo in docs/validation/<id>.png, with the numbers section 8.4 asks for (the Sun's or the Moon's
// position in the frame) in docs/validation/<id>.json. Evidence, not a gate.
// usage: node tools/atmosphere/photoboard.mjs <baseUrl of a served build>   (this machine's GPU)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
const require = createRequire(process.cwd() + '/');
const { chromium } = require('@playwright/test');
const [base] = process.argv.slice(2);
const manifest = JSON.parse(fs.readFileSync('tests/reference/photos/photos.json', 'utf8'));
const ready = manifest.photos.filter((p) => p.file);
const missing = manifest.photos.filter((p) => !p.file).map((p) => p.id);
if (missing.length) console.log(`not yet sourced (${missing.length}): ${missing.join(', ')}`);
if (!ready.length) process.exit(0);
const NO_WEATHER = '--host-resolver-rules=MAP *.open-meteo.com ~NOTFOUND, MAP aviationweather.gov ~NOTFOUND, MAP api.weather.gov ~NOTFOUND, MAP mesonet.agron.iastate.edu ~NOTFOUND';
const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', NO_WEATHER] });
fs.mkdirSync('docs/validation', { recursive: true });
for (const p of ready) {
  const img = path.join('tests/reference/photos', p.file);
  const page = await browser.newPage({ viewport: { width: p.width || 1280, height: p.height || 800 } });
  await page.goto(`${base}/?city=${p.city || 'lv'}&t=${encodeURIComponent(p.timeUtc)}&rate=0`);
  await page.waitForFunction(() => window.__skyline && window.__skyline.attractions, null, { timeout: 300000 });
  const info = await page.evaluate(async (p) => {
    const s = window.__skyline, c = s.camera, D = Math.PI / 180;
    s.cameraLimits.enabled = false; s.controls.enabled = false; s.controls.update = () => false;
    const city = s.env.ephemeris; void city;
    // place: map metres from the city origin are worked out by the app's own projection when the photo gives lat/lon
    const pos = p.place.world || [0, 0, 0];
    const g = s.cameraLimits.groundAt(pos[0], pos[2]);
    c.position.set(pos[0], g + (p.place.heightM || 1.7), pos[2]);
    const az = p.view.azDeg * D, alt = p.view.altDeg * D;
    c.up.set(0, 1, 0); c.lookAt(c.position.x + Math.sin(az) * Math.cos(alt), c.position.y + Math.sin(alt), c.position.z - Math.cos(az) * Math.cos(alt));
    c.fov = p.view.fovDeg; c.updateProjectionMatrix(); c.updateMatrixWorld(true);
    s.invalidate();
    await new Promise((d) => setTimeout(d, 2000));
    const sun = s.env.state.sun.dir.clone().add(c.position).project(c), moon = s.env.state.moon.dir.clone().add(c.position).project(c);
    return { sunNdc: [sun.x, sun.y], moonNdc: [moon.x, moon.y], sunAltDeg: s.env.state.sun.altDeg };
  }, p);
  const out = `docs/validation/${p.id}`;
  await page.screenshot({ path: `${out}-render.png` });
  fs.copyFileSync(img, `${out}-photo${path.extname(img)}`);
  fs.writeFileSync(`${out}.json`, JSON.stringify({ photo: p, render: info }, null, 1));
  console.log(p.id, JSON.stringify(info));
  await page.close();
}
await browser.close();
