// The exposure prior's inputs through a dusk, on the CPU (the same code the look runs): for finding steps in a scrub.
// usage: node tools/atmosphere/prior-scan.mjs <city> <ISO start> <minutes> <step minutes>
import { createEphemeris } from '../../src/sky/ephemeris.js';
import { createEnvironment } from '../../src/env/environment.js';
import { createSimClock } from '../../src/sim/clock.js';
import { atmosphereParams, defaultMedium } from '../../src/sky/atmosphere/params.js';
import { createAtmosphereCpu } from '../../src/sky/atmosphere/cpu.js';
import { CPU_TABLES } from '../../src/sky/atmosphere/index.js';
import { createSkyLight } from '../../src/sky/lighting.js';
import { physicalLights, priorEv100 } from '../../src/render/photometry.js';
import cities from '../../data/cities.json' with { type: 'json' };
const [cityId = 'slc', start = '2026-06-22T03:00:00Z', minutes = '80', step = '5'] = process.argv.slice(2);
const city = cities[cityId];
const clock = createSimClock({ zone: city.tz });
const eph = createEphemeris({ lat: city.origin.lat, lon: city.origin.lon, elevationM: city.base });
const env = createEnvironment({ city, clock, ephemeris: eph, settings: { night: false } });
env.enterClock();
const cpu = createAtmosphereCpu(atmosphereParams({ medium: defaultMedium(cityId), groundAltitudeM: city.base }), CPU_TABLES);
const atm = { cpu, stats: { cpu: 1 }, twilightFactor: 1 };
const light = createSkyLight(atm);
for (let m = 0; m <= +minutes; m += +step) {
  clock.set(Date.parse(start) + m * 60000);
  const s = env.update();
  const L = light.compute(s, eph.at(s.timeMs));
  const c = { ...physicalLights({ keyBody: 'none' }, { pinned: false, moonLux: 0, ambientLux: L.skyLux, street: s.lights.street }), keyLux: L.key.lux, keyAltDeg: L.key.altDeg };
  console.log(new Date(s.timeMs).toISOString().slice(11, 16), 'sun', s.sun.altDeg.toFixed(2), 'key', s.key.body, s.key.weight.toFixed(2), 'keyLux', L.key.lux.toPrecision(3),
    'sky', L.skyLux.toPrecision(3), 'street', s.lights.street.toFixed(2), 'prior EV', priorEv100(c).toFixed(2));
}
