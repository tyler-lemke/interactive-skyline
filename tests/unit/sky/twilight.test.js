// T3.8 (plan 01, sections 7.4.1 and 8.2): horizontal illuminance from the Sun at +5 degrees to -18, clear sky, against
// the Explanatory Supplement's table (tests/reference/twilight.json): within 0.3 in log10 down to -12 degrees, 0.5 at
// -18. Section 7.4.1's twilight correction is tested too: with it -6 and -9 degrees fall outside (0.38, 0.40), without
// it every row is inside, so the correction was deleted (the atmosphere's default factor is 1).
import { describe, it, expect } from 'vitest';
import { Vector3 } from 'three';
import ref from '../../reference/twilight.json' with { type: 'json' };
import { atmosphereParams, defaultMedium, atmosphereLightDir, TWILIGHT_FACTOR, luminanceOf } from '../../../src/sky/atmosphere/params.js';
import * as cpu from '../../../src/sky/atmosphere/cpu.js';
import { naturalSkyCdM2 } from '../../../src/sky/naturalSky.js';

const p = atmosphereParams({ medium: defaultMedium('lv'), groundAltitudeM: 620 });
const A = cpu.createAtmosphereCpu(p, { msDirections: 64, msSize: [32, 32] });
const D = Math.PI / 180;

// the natural sky's share (airglow, zodiacal light, starlight; T3.7): a fixed ecliptic and Sun direction suffice here
function naturalLux() {
  const up = new Vector3(0, 1, 0), pole = new Vector3(0, 0.9, 0.43).normalize(), sunDir = new Vector3(0, -0.5, -0.86).normalize();
  let e = 0;
  const n = 16;
  for (let j = 0; j < n; j++) {
    const s0 = j / n, s1 = (j + 1) / n, sm = (s0 + s1) / 2, cm = Math.sqrt(1 - sm * sm);
    const T = luminanceOf(cpu.transmittanceToLight(p, A.T, p.bottomRadius + 0.002, sm));
    for (let k = 0; k < 2 * n; k++) {
      const az = (2 * Math.PI * (k + 0.5)) / (2 * n);
      const d = new Vector3(cm * Math.cos(az), sm, cm * Math.sin(az));
      e += (naturalSkyCdM2(d, { sunDir, pole, up, rKm: p.bottomRadius + 0.002, seaKm: p.seaRadius }).cdM2 * T * Math.PI * (s1 * s1 - s0 * s0)) / (2 * n);
    }
  }
  return e;
}
const natural = naturalLux();

function horizontalLux(alt, factor) {
  const d = atmosphereLightDir([Math.cos(alt * D), Math.sin(alt * D), 0], factor);
  const direct = alt > 0 ? A.sunDirectLux(0, alt).lux * Math.sin(alt * D) : 0;
  return direct + A.skyIlluminance(0, Math.asin(d[1]) / D).lux + natural;
}
const tolerance = (alt) => (alt >= -12 ? ref.tolerance.log10ToMinus12 : ref.tolerance.log10ToMinus18);
const s = ref.sources.supplement;

describe('section 8.2: twilight illuminance against the Explanatory Supplement', () => {
  it('without the twilight correction every row is within tolerance (the atmosphere’s default)', () => {
    s.sunAltitudeDeg.forEach((alt, i) => {
      const err = Math.log10(horizontalLux(alt, 1) / s.lux[i]);
      expect(Math.abs(err), `Sun at ${alt}: ${err.toFixed(2)}`).toBeLessThan(tolerance(alt));
    });
  });
  it('with section 7.4.1’s correction -6 and -9 degrees fall outside: so it was deleted', () => {
    const bad = s.sunAltitudeDeg.filter((alt, i) => Math.abs(Math.log10(horizontalLux(alt, TWILIGHT_FACTOR) / s.lux[i])) >= tolerance(alt));
    expect(bad).toEqual([-6, -9]);
  });
  it('within Kishida’s measurements too, which run 1.3 to 1.7 times the table from 0 to -6 degrees', () => {
    const k = ref.sources.kishida;
    k.sunAltitudeDeg.forEach((alt, i) => expect(Math.abs(Math.log10(horizontalLux(alt, 1) / k.lux[i])), `Sun at ${alt}`).toBeLessThan(0.3));
  });
});
