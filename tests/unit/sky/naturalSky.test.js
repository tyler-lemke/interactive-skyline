// T3.7: the natural night sky (plan 01, sections 7.7 and 8.2) on the CPU. The moonless zenith with no artificial
// light at the reference night lies in 21.6 to 22.0 mag/arcsec2; the airglow brightens toward the horizon; the
// zodiacal light follows Leinert's ordering; the full Moon of 25 November 2026 at 06:00 UTC (62 degrees up) brightens
// the zenith as Krisciunas and Schaefer's model says, within 0.5 mag/arcsec2.
import { describe, it, expect } from 'vitest';
import { Vector3 } from 'three';
import { naturalSkyCdM2, airglowCdM2, zodiacalS10, krisciunasSchaeferCdM2, ECLIPTIC_POLE_EQJ, S10_CDM2 } from '../../../src/sky/naturalSky.js';
import { createEphemeris } from '../../../src/sky/ephemeris.js';
import { atmosphereParams, defaultMedium, SUN_TOA_LUX, luminanceOf } from '../../../src/sky/atmosphere/params.js';
import { createAtmosphereCpu, transmittanceToLight } from '../../../src/sky/atmosphere/cpu.js';
import { magArcsec2FromCdM2, luxFromMagnitude } from '../../../src/core/units.js';
import { REFERENCE_NIGHT } from '../../../src/env/environment.js';
import { oppositionSurge, MOON_RGB } from '../../../src/sky/atmosphere/index.js';
import cities from '../../../data/cities.json' with { type: 'json' };

const lv = cities.lv;
const eph = createEphemeris({ lat: lv.origin.lat, lon: lv.origin.lon, elevationM: lv.base });
const p = atmosphereParams({ medium: defaultMedium('lv'), groundAltitudeM: lv.base });
const A = createAtmosphereCpu(p, { msDirections: 36, msSize: [32, 16] });
const up = new Vector3(0, 1, 0);
const rKm = p.bottomRadius + 0.002;

function zenithNatural(timeMs) {
  const c = eph.at(timeMs);
  const pole = ECLIPTIC_POLE_EQJ.clone().applyMatrix3(eph.eqjToScene(timeMs)).normalize();
  const n = naturalSkyCdM2(up, { sunDir: c.sun.dir, pole, up, rKm, seaKm: p.seaRadius });
  const T = transmittanceToLight(p, A.T, rKm, 1);
  return { cdM2: n.cdM2 * luminanceOf(T), parts: n.parts, T: luminanceOf(T) };
}

describe('T3.7: the moonless natural sky', () => {
  it('at the reference night the zenith is 21.6 to 22.0 mag/arcsec2 (no artificial light)', () => {
    const z = zenithNatural(REFERENCE_NIGHT);
    const mag = magArcsec2FromCdM2(z.cdM2);
    console.log(`T3.7 reference night zenith: ${mag.toFixed(2)} mag/arcsec2`, JSON.stringify(z.parts));
    expect(mag).toBeGreaterThan(21.6);
    expect(mag).toBeLessThan(22.0);
  });
  it('the same through a year of moonless midnights (between 21.4 and 22.1: the zodiacal light moves)', () => {
    for (let m = 0; m < 12; m++) {
      const mag = magArcsec2FromCdM2(zenithNatural(Date.UTC(2026, m, 10, 8)).cdM2);
      expect(mag).toBeGreaterThan(21.4);
      expect(mag).toBeLessThan(22.1);
    }
  });
  it('airglow brightens toward the horizon by a few times, from the path through its shell', () => {
    const z = airglowCdM2(rKm, 1, p.seaRadius), h = airglowCdM2(rKm, Math.sin(5 * Math.PI / 180), p.seaRadius);
    expect(h / z).toBeGreaterThan(3);
    expect(h / z).toBeLessThan(8);
  });
  it('zodiacal light: 60 S10 at the ecliptic pole, about 200 in the ecliptic at 90 degrees, rising toward the Sun', () => {
    expect(zodiacalS10(90, 90)).toBeCloseTo(60, -1);
    expect(zodiacalS10(90, 0)).toBeGreaterThan(150);
    expect(zodiacalS10(90, 0)).toBeLessThan(260);
    expect(zodiacalS10(30, 0)).toBeGreaterThan(zodiacalS10(60, 0));
    expect(zodiacalS10(180, 0)).toBeGreaterThan(zodiacalS10(150, 0)); // the gegenschein
    expect(S10_CDM2 * 205).toBeCloseTo(1.71e-4, 6);
  });
});

describe('T3.7: the moonlit sky against Krisciunas and Schaefer (1991)', () => {
  it('25 November 2026 06:00 UTC, the full Moon 62 degrees up: the zenith within 0.5 mag/arcsec2', () => {
    const t = Date.UTC(2026, 10, 25, 6);
    const c = eph.at(t);
    expect(c.moon.altDeg).toBeGreaterThan(55);
    expect(c.moon.phaseFraction).toBeGreaterThan(0.97);
    const moonLux = luxFromMagnitude(c.moon.magnitude) * oppositionSurge(c.moon.phaseAngleDeg);
    const tint = MOON_RGB.map((x) => x / luminanceOf(MOON_RGB));
    const moonSky = luminanceOf(A.skyLuminance(0.002, [0, 1, 0], [c.moon.dir.x, c.moon.dir.y, c.moon.dir.z], { scale: moonLux / SUN_TOA_LUX }).map((x, i) => x * tint[i]));
    const natural = zenithNatural(t).cdM2;
    const ours = magArcsec2FromCdM2(moonSky + natural);
    // their model, with our zenith extinction (mag per air mass at 550 nm)
    const k = -2.5 * Math.log10(zenithNatural(t).T);
    const ks = krisciunasSchaeferCdM2({ alphaDeg: c.moon.phaseAngleDeg, zMoonDeg: 90 - c.moon.altDeg, zDeg: 0, rhoDeg: 90 - c.moon.altDeg, k });
    const theirs = magArcsec2FromCdM2(ks + natural);
    console.log(`T3.7 full Moon zenith: ours ${ours.toFixed(2)}, Krisciunas and Schaefer ${theirs.toFixed(2)} mag/arcsec2`);
    expect(Math.abs(ours - theirs), `ours ${ours.toFixed(2)} theirs ${theirs.toFixed(2)}`).toBeLessThan(0.5);
  });
});
