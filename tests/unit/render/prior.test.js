// The exposure prior predicts what a level view holds (plan 01, decisions 14 and 17; the phase 3 review). The level grey
// card alone under-read the scene with a low Sun by up to 2.5 EV (Camera mode's meter against it, tools/atmosphere/
// meter-offsets.mjs), so Eye mode opened too far and dusk washed out. The prior now mixes the level card, an upright card
// averaged over azimuth, the sky just above the horizon averaged over azimuth and the city's own light, weights fitted to
// the meter's table. It still depends on the light only, never on the view.
import { describe, it, expect } from 'vitest';
import { createEphemeris } from '../../../src/sky/ephemeris.js';
import { createEnvironment } from '../../../src/env/environment.js';
import { createSimClock } from '../../../src/sim/clock.js';
import { atmosphereParams, defaultMedium } from '../../../src/sky/atmosphere/params.js';
import { createAtmosphereCpu } from '../../../src/sky/atmosphere/cpu.js';
import { CPU_TABLES } from '../../../src/sky/atmosphere/index.js';
import { createSkyLight } from '../../../src/sky/lighting.js';
import { physicalLights, priorEv100, viewPriorEv100, VIEW_PRIOR } from '../../../src/render/photometry.js';
import { exposureFor, LEGACY_EYE } from '../../../src/render/exposure.js';
import cities from '../../../data/cities.json' with { type: 'json' };

const ev = (k) => Math.log2(k);
function setup(cityId) {
  const city = cities[cityId], clock = createSimClock({ zone: city.tz });
  const eph = createEphemeris({ lat: city.origin.lat, lon: city.origin.lon, elevationM: city.base });
  const env = createEnvironment({ city, clock, ephemeris: eph, settings: { night: false } });
  const cpu = createAtmosphereCpu(atmosphereParams({ medium: defaultMedium(cityId), groundAltitudeM: city.base }), CPU_TABLES);
  const light = createSkyLight({ cpu, stats: { cpu: 1 }, twilightFactor: 1 });
  return (alt) => {
    if (alt === 'night') env.unfreeze(); // freeze() merges: the Sun override would stay
    env.freeze(alt === 'night' ? { time: Date.UTC(2026, 2, 19, 5) } : { time: Date.UTC(2026, 2, 19, 5), sunAzAlt: [245, alt] });
    const s = env.state, L = light.compute(s, eph.at(s.timeMs));
    const c = { ...physicalLights({ keyBody: 'none' }, { pinned: false, moonLux: 0, ambientLux: L.skyLux, street: s.lights.street }), keyLux: L.key.lux, keyAltDeg: L.key.altDeg };
    return { L, c, old: priorEv100(c), now: viewPriorEv100({ ...c, skyHorizonCdM2: L.skyHorizonCdM2 }) };
  };
}

describe('the view prior (phase 3 review)', () => {
  const at = { lv: setup('lv'), slc: setup('slc') };
  it('the sky light reports the sky just above the horizon, averaged over azimuth', () => {
    const day = at.lv(30).L, dusk = at.lv(-3).L;
    expect(day.skyHorizonCdM2).toBeGreaterThan(3000);
    expect(day.skyHorizonCdM2).toBeLessThan(20000);
    expect(dusk.skyHorizonCdM2).toBeGreaterThan(30);
    expect(dusk.skyHorizonCdM2).toBeLessThan(400);
  });
  it('the terms and their weights: the sky near the horizon dominates at a low Sun, the level card at a high one', () => {
    expect(VIEW_PRIOR.card).toBeGreaterThan(1);
    const hi = at.lv(60), lo = at.lv(2);
    expect(VIEW_PRIOR.sky * hi.L.skyHorizonCdM2).toBeLessThan(0.5 * VIEW_PRIOR.card * 6000);
    expect(lo.now - lo.old).toBeGreaterThan(1.5); // the low Sun: the card under-read by two stops
  });
  for (const city of ['lv', 'slc']) {
    it(`${city}: the day does not move (30 to 90 degrees, 0.15 EV) and neither does the night (0.07 EV)`, () => {
      for (const alt of [90, 75, 60, 45, 30, 'night']) {
        const p = at[city](alt);
        const before = ev(exposureFor(p.old, 'eye', 0.5, LEGACY_EYE)), after = ev(exposureFor(p.now, 'eye', 0.5));
        expect(Math.abs(after - before), `${city} ${alt}`).toBeLessThan(alt === 'night' ? 0.07 : 0.15);
      }
    });
    it(`${city}: the low Sun exposes darker than the card alone did (half a stop at 10 degrees, a stop and a half at 2), and the dusk falls monotonically`, () => {
      for (const [alt, min] of [[10, 0.5], [2, 1.5]]) {
        const p = at[city](alt);
        expect(ev(exposureFor(p.old, 'eye', 0.5, LEGACY_EYE)) - ev(exposureFor(p.now, 'eye', 0.5)), `${city} ${alt}`).toBeGreaterThan(min);
      }
      let last = Infinity;
      for (const alt of [10, 2, -3, -6, -9]) { const v = at[city](alt).now; expect(v).toBeLessThan(last); last = v; }
      // the end of twilight: the eye holds its exposure, so the lit city is not darker at -9 than at -18 or at night
      const e = (alt) => exposureFor(at[city](alt).now, 'eye', 0.5);
      expect(e(-9)).toBeGreaterThanOrEqual(e(-18) * 0.999);
      expect(e(-18)).toBeGreaterThanOrEqual(e('night') * 0.999);
    });
  }
});
