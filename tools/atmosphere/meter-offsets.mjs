// The exposure prior against what a view holds (plan 01, decisions 14 and 17; the phase 3 review): for each city, at
// Sun altitudes 60, 30, 10, 2, -3, -6, -9 degrees and at night, over the city's views each turned to eight azimuths,
// Camera mode's settled meter reading (the log-average scene luminance as EV100) minus the prior's EV100. Prints a table
// of the offsets (mean, min, max per altitude) and writes the rows as JSON. Each row also carries the level grey card's
// EV100 (the prior before the review, L = 0.2 (E_key sin alt + E_sky + E_city) / pi, from the look's own light), so one
// run gives the offsets against both: the meter's reading does not depend on the prior.
// usage: node tools/atmosphere/meter-offsets.mjs <baseUrl> <out.json> [query]   (this machine's GPU)
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(process.cwd() + '/');
const { chromium } = require('@playwright/test');
const [base, outFile, query = 'backend=webgl&nobench=1&q=high'] = process.argv.slice(2);
const NO_WEATHER = '--host-resolver-rules=MAP *.open-meteo.com ~NOTFOUND, MAP aviationweather.gov ~NOTFOUND, MAP api.weather.gov ~NOTFOUND, MAP mesonet.agron.iastate.edu ~NOTFOUND';
const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', NO_WEATHER] });
// phase 4: ALTS=night (comma-separated; 'night' or degrees) runs a subset
const ALTS = process.env.ALTS ? process.env.ALTS.split(',').map((a) => (a === 'night' ? a : +a)) : [60, 30, 10, 2, -3, -6, -9, 'night'];
const VIEWS = { lv: ['east', 'strat', 'aerial'], slc: ['ensign', 'aerial'] };
const rows = [];
for (const city of ['lv', 'slc']) {
  const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
  await page.goto(`${base}/?city=${city}&${query}`, { timeout: 300000 });
  await page.waitForFunction(() => window.__skyline && window.__skyline.attractions, null, { timeout: 300000 });
  await page.evaluate(() => window.__skyline.attractions.ready);
  for (const view of VIEWS[city]) {
    // the view's own camera, once the flight to it has ended
    const pose = await page.evaluate(async (view) => {
      const s = window.__skyline;
      s.attractions.freeze(47);
      s.setView(view);
      await new Promise((d) => setTimeout(d, 300));
      while (s.flying()) await new Promise((d) => setTimeout(d, 100));
      const c = s.camera, d = new s.three.Vector3();
      c.getWorldDirection(d);
      return { pos: c.position.toArray(), dir: d.toArray() };
    }, view);
    for (const alt of ALTS) {
      const r = await page.evaluate(async ({ alt, pose }) => {
        const s = window.__skyline, c = s.camera, ex = s.look.exposure;
        // the reference night (new Moon) for every altitude, so no moonlight; the Sun in the west-south-west
        // freeze() merges, so the night first drops the Sun's override (else the night keeps the last altitude)
        if (alt === 'night') s.env.unfreeze();
        s.env.freeze(alt === 'night' ? { time: Date.UTC(2026, 2, 19, 5) } : { time: Date.UTC(2026, 2, 19, 5), sunAzAlt: [245, alt] });
        ex.setMode('camera');
        if (s.night) await s.night.ready(); // phase 4: the sky glow arrives from a worker; meter the night with it
        s.cameraLimits.enabled = false; s.controls.enabled = false; s.controls.update = () => false;
        const out = [];
        const h = Math.hypot(pose.dir[0], pose.dir[2]);
        for (let k = 0; k < 8; k++) {
          const a = (k * Math.PI) / 4, cs = Math.cos(a), sn = Math.sin(a);
          const dx = (pose.dir[0] * cs - pose.dir[2] * sn), dz = (pose.dir[0] * sn + pose.dir[2] * cs);
          c.position.set(...pose.pos); c.up.set(0, 1, 0);
          c.lookAt(pose.pos[0] + dx, pose.pos[1] + pose.dir[1], pose.pos[2] + dz); c.updateMatrixWorld(true);
          const t0 = performance.now();
          s.look.seek(false); s.invalidate();
          // wait for a reading of this pose and the adaptation to settle on it
          for (let i = 0; i < 400; i++) {
            await new Promise((d) => requestAnimationFrame(d));
            s.invalidate();
            if (ex.lastReadingAt > t0 + 30 && ex.state.settled && i > 6) break;
          }
          const L = s.look.current, card = (0.2 * (L.keyLux * Math.max(Math.sin((L.keyAltDeg * Math.PI) / 180), 0) + L.ambientLux + L.cityLux + (L.emissionLux || 0))) / Math.PI;
          out.push({ k, metered: ex.lastReadingEv, prior: L.priorEv, card: Math.log2((Math.max(card, 1e-6) * 100) / 12.5), ev: ex.ev100 });
          void h;
        }
        ex.setMode('eye');
        return out;
      }, { alt, pose });
      for (const x of r) rows.push({ city, view, alt, ...x, offset: x.metered - x.prior, cardOffset: x.metered - x.card });
      const offs = r.map((x) => x.metered - x.prior), co = r.map((x) => x.metered - x.card);
      console.log(`${city} ${view.padEnd(7)} ${String(alt).padStart(5)}  prior ${r[0].prior.toFixed(2)}  offset mean ${(offs.reduce((a, b) => a + b, 0) / offs.length).toFixed(2)}  min ${Math.min(...offs).toFixed(2)}  max ${Math.max(...offs).toFixed(2)}  | card ${r[0].card.toFixed(2)} offset ${(co.reduce((a, b) => a + b, 0) / co.length).toFixed(2)}`);
    }
  }
  await page.close();
}
await browser.close();
fs.writeFileSync(outFile, JSON.stringify(rows));
console.log('\naltitude  against the prior: mean (all views, azimuths) min max  |  against the level card: mean min max');
const stat = (o) => `${(o.reduce((a, b) => a + b, 0) / o.length).toFixed(2)}   ${Math.min(...o).toFixed(2)}   ${Math.max(...o).toFixed(2)}`;
for (const alt of ALTS) {
  const q = rows.filter((x) => x.alt === alt);
  console.log(`${String(alt).padStart(6)}   ${stat(q.map((x) => x.offset))}   |   ${stat(q.map((x) => x.cardOffset))}`);
}
