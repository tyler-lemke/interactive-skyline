// The atmosphere's medium through recorded days of weather, and the light each medium gives, as the app computes them:
// for the step of the medium (src/weather/medium.js MEDIUM_STEP_MS), tools/atmosphere/medium-steps.mjs and
// tests/unit/weather/mediumStep.test.js.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './staticServer.js';
import { loadFixture, fixtureFetch, fixtureLabels } from './weatherFixtures.js';
import { createWeatherHandler } from '../../api/_lib/handler.js';
import { createWeatherService } from '../../src/weather/service.js';
import { atmosphereMedium } from '../../src/weather/derive.js';
import { atmosphereParams, atmosphereLightDir, SUN_LUX_RGB, luminanceOf } from '../../src/sky/atmosphere/params.js';
import { createAtmosphereCpu, skySH } from '../../src/sky/atmosphere/cpu.js';
import { CPU_TABLES } from '../../src/sky/atmosphere/index.js';
import { viewPriorEv100 } from '../../src/render/photometry.js';

const cities = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/cities.json'), 'utf8'));
const H = 3600000, DEG = Math.PI / 180;
/** The Sun elevations the light is taken at: day, low Sun, twilight. */
export const ELEVATIONS = [60, 30, 10, 2, -3, -6];
/** Every recorded day of weather (tests/fixtures/weather), as `<city>-<day>`. */
export const recordedDays = () => ['lv', 'slc'].flatMap((c) => fixtureLabels(c).filter((l) => l !== 'live').map((l) => `${c}-${l}`));
export const groundOf = (day) => cities[day.split('-')[0]].base;

/** The media of a recorded day at `minutes` (from 00:00 UTC), as the clock state derives them. */
export async function mediaOfDay(day, minutes) {
  const city = day.split('-')[0], label = day.slice(city.length + 1);
  const up = fixtureFetch(loadFixture(city, label));
  const clock = { t: Date.parse('2026-11-22T12:00:00Z') };
  const handle = createWeatherHandler({ cities, fetch: up, now: () => clock.t, timeoutMs: 100 });
  const fetch = async (url, init) => {
    if (url.startsWith('/api/weather')) return handle(new Request(`https://skyline.test${url}`));
    if (url.startsWith('data/')) { const f = path.join(ROOT, 'public', url); return fs.existsSync(f) ? new Response(fs.readFileSync(f)) : new Response('', { status: 404 }); }
    return up(url, init);
  };
  const service = createWeatherService({ cityId: city, city: cities[city], fetch, now: () => clock.t, timers: { setInterval: () => 1, clearInterval() {} }, visible: () => true, timeoutMs: 2000 });
  const day0 = Date.parse(`${label}T00:00:00Z`);
  service.sample(day0 + 12 * H);
  for (let i = 0; i < 400 && !service.chunks.some((c) => c.status === 'ok'); i++) await new Promise((r) => setTimeout(r, 5));
  for (let h = 0; h <= 24; h += 6) service.sample(day0 + h * H);
  await new Promise((r) => setTimeout(r, 300)); // the aerosol climatology, where the day's feed did not exist
  return minutes.map((m) => {
    const s = service.sample(day0 + m * 60000);
    if (!s || !s.source || s.source.surface === 'preset') throw new Error(`${day}: no recorded weather at minute ${m}`);
    return atmosphereMedium(s, { elevationM: cities[city].base });
  });
}

/** The light a medium gives at each of ELEVATIONS: the horizontal illuminance (key + sky, lux) and the view prior's EV. */
export function lightOf(medium, groundM) {
  const A = createAtmosphereCpu(atmosphereParams({ medium, groundAltitudeM: groundM }), CPU_TABLES);
  return ELEVATIONS.map((e) => {
    const sa = atmosphereLightDir([Math.cos(e * DEG), Math.sin(e * DEG), 0]);
    const up = Math.max(Math.sin(e * DEG), 0);
    const d = A.sunDirectLux(0, e, SUN_LUX_RGB);
    const skyLux = luminanceOf(skySH(A, 0, sa, { scale: 1, directLuxRgb: d.rgb.map((x) => x * up) }).skyRgb);
    // the sky near the horizon, averaged over azimuth (src/sky/lighting.js)
    const flat = [Math.cos(Math.asin(Math.max(-1, Math.min(1, sa[1])))), sa[1], 0];
    let horizon = 0;
    for (const el of [2, 5, 9]) for (let i = 0; i < 8; i++) {
      const az = ((i + 0.5) * Math.PI) / 4, ce = Math.cos(el * DEG);
      horizon += luminanceOf(A.skyLuminance(0, [ce * Math.cos(az), Math.sin(el * DEG), ce * Math.sin(az)], flat)) / 24;
    }
    const ev = viewPriorEv100({ keyLux: d.lux, keyAltDeg: e, ambientLux: skyLux, cityLux: 0, emissionLux: 0, skyHorizonCdM2: horizon });
    return { e, lux: d.lux * up + skyLux, ev };
  });
}

/** The step between two lights: the largest change in EV and in lux (relative) over ELEVATIONS. */
export const stepOf = (a, b) => ({
  ev: Math.max(...a.map((x, i) => Math.abs(b[i].ev - x.ev))),
  lux: Math.max(...a.map((x, i) => Math.abs(b[i].lux / x.lux - 1))),
});
