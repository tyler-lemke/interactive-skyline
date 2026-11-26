// T8.1 (plan 01, decision 64): the eclipses' geometry against the published circumstances (tests/fixtures/eclipses.json,
// which records where each number was read). Solar: the obscuration from the two discs as drawn within 0.02 of the
// published value at the published maximum, and the maximum itself within the table's resolution or a minute. Lunar:
// the greatest eclipse, the umbral and penumbral magnitudes and totality's contacts from the shadow model. The light
// on the Moon: continuous across the umbra's and the penumbra's edges, and redder inside. Scrubs: no step.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { Vector3 } from 'three';
import { SearchLocalSolarEclipse, SearchLunarEclipse, MakeTime, Observer } from 'astronomy-engine';
import { createEphemeris, dirFromAzAlt } from '../../../src/sky/ephemeris.js';
import { discOverlap, solarEclipsedFraction, earthShadowAtMoon, umbralMagnitude, lunarLight, angleBetween, sunVisible } from '../../../src/sky/eclipse.js';
import { ROOT } from '../../helpers/staticServer.js';

const fx = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/eclipses.json'), 'utf8'));
const cities = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/cities.json'), 'utf8'));
const observerOf = (id) => {
  const c = cities[id];
  return { lat: c.origin.lat, lon: c.origin.lon, elevationM: c.base }; // as the app builds it (src/app/sim.js)
};
const drawn = (s) => solarEclipsedFraction(dirFromAzAlt(s.sun.azDeg, s.sun.trueAltDeg), s.sun.angularRadiusRad,
  dirFromAzAlt(s.moon.azDeg, s.moon.trueAltDeg), s.moon.angularRadiusRad);

describe('the discs\' overlap', () => {
  it('is 0 apart, 1 covered, and 0.5 at the separation that halves equal discs', () => {
    expect(discOverlap(1, 1, 2)).toBe(0);
    expect(discOverlap(1, 1, 0)).toBe(1);
    // equal discs half overlapping: d solves 2 acos(d/2) - (d/2) sqrt(4 - d^2) = pi/2, d = 0.80795
    expect(discOverlap(1, 1, 0.80795)).toBeCloseTo(0.5, 4);
    expect(discOverlap(1, 1.05, 0.04)).toBe(1);
  });
  it('the angle between two close directions is accurate where the dot product is not', () => {
    const a = new Vector3(0, 0, -1), b = new Vector3(Math.sin(1e-5), 0, -Math.cos(1e-5));
    expect(angleBetween(a, b)).toBeCloseTo(1e-5, 12);
  });
});

for (const e of fx.solar) {
  describe(`${e.event}, ${e.city}`, () => {
    const obs = observerOf(e.city);
    const eph = createEphemeris(obs);
    const t = Date.parse(e.maxUt);
    it(`the obscuration as drawn at the published maximum is ${e.obscuration} within 0.02`, () => {
      const s = eph.at(t);
      const f = drawn(s);
      expect(Math.abs(f - e.obscuration)).toBeLessThan(0.02);
      expect(s.sun.eclipsedFraction).toBeCloseTo(f, 6);
    });
    it('the maximum falls within the table\'s resolution (or a minute) of the published one', () => {
      const peak = SearchLocalSolarEclipse(MakeTime(new Date(t - 86400000)), new Observer(obs.lat, obs.lon, obs.elevationM)).peak.time.date.getTime();
      expect(Math.abs(peak - t) / 1000).toBeLessThanOrEqual(Math.max(60, e.timeResolutionS));
    });
    it('the Sun\'s altitude at the maximum is the table\'s, within a degree', () => {
      expect(Math.abs(eph.at(t).sun.altDeg - e.sunAltDeg)).toBeLessThan(1);
    });
    it('a scrub through the eclipse in 10 s steps has no step', () => {
      const f = [];
      for (let ms = t - 2 * 3600e3; ms <= t + 2 * 3600e3; ms += 10e3) f.push(eph.at(ms).sun.eclipsedFraction);
      const d = f.slice(1).map((x, i) => Math.abs(x - f[i]));
      expect(Math.max(...f)).toBeGreaterThan(e.obscuration - 0.02);
      // the fastest change of a 2.5-hour eclipse is about 0.0025 in 10 s; and no step stands out from its neighbours
      expect(Math.max(...d)).toBeLessThan(0.003);
      const standsOut = d.filter((x, i) => i > 0 && i < d.length - 1 && x > 2 * Math.max(d[i - 1], d[i + 1]) + 1e-4);
      expect(standsOut).toEqual([]);
    });
  });
}

describe('the total lunar eclipse of 14 March 2025', () => {
  const L = fx.lunar[0];
  const peak = SearchLunarEclipse(MakeTime(new Date(Date.UTC(2025, 2, 10)))).peak;
  const sh = earthShadowAtMoon(peak);
  it('greatest eclipse within a minute of the published', () => {
    expect(Math.abs(peak.date.getTime() - Date.parse(L.greatestUt1)) / 1000).toBeLessThan(60);
  });
  it('umbral and penumbral magnitudes within 0.01', () => {
    expect(Math.abs(umbralMagnitude(sh) - L.umbralMagnitude)).toBeLessThan(0.01);
    expect(Math.abs((sh.penumbraKm - sh.axisKm + 1737.4) / (2 * 1737.4) - L.penumbralMagnitude)).toBeLessThan(0.01);
  });
  it('totality begins and ends within a minute of the published contacts (the shadow model alone)', () => {
    const totalAt = (ms) => { const s = earthShadowAtMoon(MakeTime(new Date(ms))); return s.umbraKm - s.axisKm - 1737.4; };
    const cross = (a, b) => { // totalAt changes sign between a and b
      for (let i = 0; i < 40; i++) { const m = (a + b) / 2; if (Math.sign(totalAt(m)) === Math.sign(totalAt(a))) a = m; else b = m; }
      return (a + b) / 2;
    };
    const p = peak.date.getTime();
    expect(Math.abs(cross(p - 2 * 3600e3, p) - Date.parse(L.u2Ut1)) / 1000).toBeLessThan(60);
    expect(Math.abs(cross(p, p + 2 * 3600e3) - Date.parse(L.u3Ut1)) / 1000).toBeLessThan(60);
  });

  it('the light on the Moon: 1 outside, continuous at both edges, falling inward, redder inside', () => {
    const at = (d) => lunarLight(d, sh.umbraKm, sh.penumbraKm, sh.earthToSun);
    expect(at(sh.penumbraKm + 1)).toEqual([1, 1, 1]);
    for (const edge of [sh.umbraKm, sh.penumbraKm]) {
      const a = at(edge - 0.5), b = at(edge + 0.5);
      for (let k = 0; k < 3; k++) expect(Math.abs(a[k] - b[k])).toBeLessThan(1e-2 * Math.max(a[k], b[k]) + 1e-7); // 1 km of 4,600
    }
    let prev = 0;
    for (let d = 0; d <= sh.penumbraKm; d += 50) { const g = at(d)[1]; expect(g).toBeGreaterThanOrEqual(prev - 1e-12); prev = g; }
    const c = at(1000);
    expect(c[0] / c[1]).toBeGreaterThan(3);
    expect(c[0]).toBeLessThan(1e-3);
  });

  it('the visible share of the Sun across the penumbra is discOverlap\'s, and exactly 0 and 1 at the edges', () => {
    for (const rho of [3.3, 3.45, 3.7]) {
      expect(sunVisible(0, rho)).toBe(0);
      expect(sunVisible(1, rho)).toBe(1);
      for (let t = 0.01; t < 1; t += 0.01) expect(sunVisible(t, rho)).toBeCloseTo(1 - discOverlap(1, rho, rho - 1 + 2 * t), 9);
    }
    // and in float32, as the GPU computes it: no light at the umbra's edge, and within 1e-5 everywhere else
    const f = Math.fround;
    const visible32 = (t, rho) => {
      const c = f(2 * f(Math.sqrt(f(f(f(t * f(1 - t)) * f(rho - 1 + t)) * f(rho + t)))));
      const a = f(Math.atan2(c, f(f(f(rho - 1) * f(1 - 2 * t)) - f(2 * t * t))));
      const b = f(Math.atan2(c, f(f(rho * f(rho - 1)) + f(2 * t * f(rho - 1)) + f(2 * t * t))));
      return Math.min(1, Math.max(0, f(f(f(a - f(f(rho * rho) * b)) + c) / f(Math.PI))));
    };
    for (let rho = 3.3; rho < 3.7; rho += 0.00137) expect(visible32(0, f(rho))).toBe(0);
    for (let t = 0.001; t < 1; t += 0.007) expect(Math.abs(visible32(f(t), f(3.45)) - sunVisible(f(t), f(3.45)))).toBeLessThan(1e-5);
  });

  it('from Las Vegas at greatest: the whole disc in the umbra, about 9 to 11 magnitudes down, red', () => {
    const eph = createEphemeris(observerOf('lv'));
    const m = eph.at(peak.date.getTime()).moon;
    expect(m.eclipse).toBeTruthy();
    expect(m.umbra).toBe(1);
    const mag = -2.5 * Math.log10(m.eclipse.light);
    expect(mag).toBeGreaterThan(9);
    expect(mag).toBeLessThan(11);
    expect(m.eclipse.rgb[0] / m.eclipse.rgb[1]).toBeGreaterThan(2.5);
    // the shadow's centre is where the geometry says: the Moon's centre 2,222 km from the axis (gamma 0.348 by Espenak)
    expect(angleBetween(m.eclipse.shadowDir, dirFromAzAlt(m.azDeg, m.trueAltDeg)) * (m.distanceM / 1000)).toBeGreaterThan(1900);
  });

  it('a scrub through the whole eclipse in 10 s steps has no step in the Moon\'s light', () => {
    const eph = createEphemeris(observerOf('lv'));
    let prev = null, worst = 0;
    for (let ms = Date.parse(L.p1Ut1) - 600e3; ms <= Date.parse(L.p4Ut1) + 600e3; ms += 10e3) {
      const m = eph.at(ms).moon;
      const l = m.eclipse ? m.eclipse.light : 1;
      if (prev !== null) worst = Math.max(worst, Math.abs(Math.log(l / prev)));
      prev = l;
    }
    expect(worst).toBeLessThan(0.05); // under 5 % in 10 s anywhere, totality's deep end included
  });
});

describe('a day with no eclipse computes nothing new', () => {
  it('a full Moon outside the shadow and a new Moon off the Sun: no eclipse, fraction 0', () => {
    const eph = createEphemeris(observerOf('lv'));
    const full = eph.at(Date.UTC(2025, 3, 13, 6)); // the full Moon after the eclipse, 4.5 degrees off the shadow
    expect(full.moon.eclipse).toBeNull();
    expect(full.moon.umbra).toBe(0);
    const newMoon = eph.at(Date.UTC(2025, 3, 27, 19)); // the new Moon of April 2025, about 4 degrees from the Sun
    expect(newMoon.sun.eclipsedFraction).toBe(0);
  });
  it('the shadow is not even computed away from full Moon', () => {
    const eph = createEphemeris(observerOf('lv'));
    const s = eph.at(Date.UTC(2025, 2, 21, 6)); // last quarter
    expect(s.moon.phaseAngleDeg).toBeGreaterThan(30);
    expect(s.moon.eclipse).toBeNull();
  });
});
