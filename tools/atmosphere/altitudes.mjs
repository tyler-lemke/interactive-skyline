// Contact sheets for phase 3 (plan 01): noon, the dusk sequence (the Sun at +10, +2, -3, -9, -18 degrees) and full night,
// from the ground (2 m), from 2,300 m and from 10,668 m, in both cities, the shipped look beside the classic renderer.
// On this machine's GPU, against a served build. usage:
//   node tools/atmosphere/altitudes.mjs <out dir> <baseUrl>
//   uv run --python 3.12 --with pillow python tools/atmosphere/altsheet.py <out dir>
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(process.cwd() + '/');
const { chromium } = require('@playwright/test');
const [out, base] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const NO_WEATHER = '--host-resolver-rules=MAP *.open-meteo.com ~NOTFOUND, MAP aviationweather.gov ~NOTFOUND, MAP api.weather.gov ~NOTFOUND, MAP mesonet.agron.iastate.edu ~NOTFOUND';
const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', NO_WEATHER] });
const SUNS = [['noon', null], ['sun+10', 10], ['sun+2', 2], ['sun-3', -3], ['sun-9', -9], ['sun-18', -18], ['night', -40]];
// where each city's camera stands and looks: [x east, z south] from the origin, height above ground, aim (azimuth, altitude)
const POSES = {
  lv: { at: [9000, -2000], az: 260, heights: { ground: [2, 0.5], mid: [2300, -8], high: [10668, -12] } },
  slc: { at: [0, 6000], az: 180, heights: { ground: [2, 0.5], mid: [2300, -8], high: [10668, -12] } },
};
for (const [label, query] of [['shipped', 'backend=webgl'], ['classic', 'renderer=legacy']]) {
  for (const city of ['lv', 'slc']) {
    const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
    await page.goto(`${base}/?city=${city}&${query}`, { timeout: 300000 });
    await page.waitForFunction(() => window.__skyline && window.__skyline.attractions, null, { timeout: 300000 });
    await page.evaluate(() => window.__skyline.attractions.ready);
    await page.addStyleTag({ content: '#tip,#hint,#top,#bar,#tools,.views,#dock{visibility:hidden!important}' });
    const P = POSES[city];
    for (const [sun, alt] of SUNS) {
      for (const [h, [height, pitch]] of Object.entries(P.heights)) {
        await page.evaluate(async ({ alt, height, pitch, P }) => {
          const s = window.__skyline, c = s.camera, D = Math.PI / 180;
          s.attractions.freeze(47);
          s.env.enterClock();
          const day = Date.UTC(2026, 5, 21, 12);
          if (alt === null) s.clock.set(Date.UTC(2026, 5, 21, 19, 30)); // local noon-ish (both cities are UTC-7 in June)
          else if (alt <= -20) s.clock.set(Date.UTC(2026, 5, 22, 7)); // midnight
          else s.clock.set(s.env.ephemeris.timeOfSunAltitude(alt, day, 'setting'));
          await new Promise((d) => setTimeout(d, 600));
          while (s.flying()) await new Promise((d) => setTimeout(d, 100));
          s.cameraLimits.enabled = false; s.controls.enabled = false; s.controls.update = () => false;
          const g = s.cameraLimits.groundAt(P.at[0], P.at[1]);
          c.position.set(P.at[0], g + height, P.at[1]); c.up.set(0, 1, 0);
          const az = P.az * D, el = pitch * D;
          c.lookAt(c.position.x + Math.sin(az) * Math.cos(el), c.position.y + Math.sin(el), c.position.z - Math.cos(az) * Math.cos(el));
          c.fov = 50; c.updateProjectionMatrix(); c.updateMatrixWorld(true);
          s.renderer.shadowMap.needsUpdate = true;
          s.invalidate();
          await new Promise((d) => setTimeout(d, 700));
        }, { alt, height, pitch, P });
        await page.waitForFunction(() => window.__skyline.loop.tier === 'idle', null, { timeout: 120000 }).catch(() => {});
        await page.screenshot({ path: `${out}/${label}-${city}-${sun}-${h}.png` });
      }
    }
    await page.close();
  }
}
await browser.close();
console.log('saved in', out);
