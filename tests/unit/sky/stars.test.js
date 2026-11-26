// T4.1, data half: the committed star catalogue decodes to the sky it came from.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { decodeStars, raDecToVector } from '../../../src/sky/starCatalog.js';

const DIR = path.resolve(import.meta.dirname, '../../../public/data/sky');
const meta = JSON.parse(fs.readFileSync(path.join(DIR, 'stars.json'), 'utf8'));
const stars = decodeStars(fs.readFileSync(path.join(DIR, 'stars.bin')));

const dir = (i) => [stars.direction[i * 3], stars.direction[i * 3 + 1], stars.direction[i * 3 + 2]];
const angleDeg = (a, b) => (Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * 180) / Math.PI;
const hms = (h, m, s) => (h + m / 60 + s / 3600) * 15;
const dms = (d, m, s) => Math.sign(d || 1) * (Math.abs(d) + m / 60 + s / 3600);
const star = (name) => meta.names[name];

describe('stars.bin', () => {
  it('holds every star of the Bright Star Catalogue', () => {
    expect(stars.count).toBe(9096);
    expect(meta.count).toBe(9096);
    expect(meta.source.records).toBe(9110);
    expect(meta.dropped.count).toBe(14);
  });

  it('is sorted brightest first and starts with Sirius', () => {
    expect(star('Sirius')).toBe(0);
    for (let i = 1; i < stars.count; i++) expect(stars.vmag[i]).toBeGreaterThanOrEqual(stars.vmag[i - 1]);
  });

  it('puts Polaris within 0.8° of the north celestial pole, where its J2000 position says', () => {
    const p = dir(star('Polaris'));
    expect(angleDeg(p, [0, 0, 1])).toBeLessThan(0.8);
    // catalogue: 02h 31m 48.7s +89° 15′ 51″
    expect(angleDeg(p, raDecToVector(hms(2, 31, 48.7), dms(89, 15, 51)))).toBeLessThan(0.02);
  });

  // J2000 positions from SIMBAD (ICRS, epoch 2000), independent of the catalogue's own fields
  it.each([
    ['Sirius', hms(6, 45, 8.917), dms(-16, 42, 58.02)],
    ['Vega', hms(18, 36, 56.336), dms(38, 47, 1.28)],
    ['Betelgeuse', hms(5, 55, 10.305), dms(7, 24, 25.43)],
  ])('%s decodes to its J2000 direction within 0.02°', (name, ra, dec) => {
    expect(angleDeg(dir(star(name)), raDecToVector(ra, dec))).toBeLessThan(0.02);
  });

  it('round-trips V magnitudes to the millimagnitude', () => {
    for (const [name, v] of [['Sirius', -1.46], ['Canopus', -0.72], ['Vega', 0.03], ['Rigel', 0.12], ['Betelgeuse', 0.5], ['Polaris', 2.02]]) {
      expect(Math.abs(stars.vmag[star(name)] - v), name).toBeLessThan(0.0005);
    }
    expect(stars.vmag[stars.count - 1]).toBeLessThan(8.5);
  });

  it('makes Betelgeuse redder than Rigel', () => {
    const c = (i) => [stars.color[i * 3], stars.color[i * 3 + 1], stars.color[i * 3 + 2]];
    const b = c(star('Betelgeuse')), r = c(star('Rigel'));
    expect(b[0] / b[2]).toBeGreaterThan(2 * (r[0] / r[2]));
    expect(b[0]).toBe(1); // red is Betelgeuse's largest channel
    expect(r[2]).toBe(1); // blue is Rigel's
  });

  it('has unit directions and colours whose largest channel is full', () => {
    for (let i = 0; i < stars.count; i += 97) {
      expect(Math.hypot(...dir(i))).toBeCloseTo(1, 5);
      expect(Math.max(stars.color[i * 3], stars.color[i * 3 + 1], stars.color[i * 3 + 2])).toBeCloseTo(1, 2);
    }
  });
});

// ------------------------------------------------------------------ T4.1 and T4.10: the renderer's arithmetic
import { Body, Observer, DefineStar, Equator, Horizon, MakeTime } from 'astronomy-engine';
import { createEphemeris, dirFromAzAlt } from '../../../src/sky/ephemeris.js';
import { Vector3 } from 'three';
import { starLux, twinkleAt, STAR_SIGMA_PX, STAR_HALF_PX, LUX_AT_MAG0 } from '../../../src/sky/stars.js';

describe('the star field on the sky (T4.1)', () => {
  const lv = { lat: 36.1147, lon: -115.1728, elevationM: 620 };
  const eph = createEphemeris(lv);
  const observer = new Observer(lv.lat, lv.lon, lv.elevationM);
  const deg = (a, b) => (Math.acos(Math.min(1, a.dot(b))) * 180) / Math.PI;
  it.each(['Sirius', 'Vega', 'Betelgeuse'])('puts %s within 0.02° of astronomy-engine\'s DefineStar at three dates', (name) => {
    const i = star(name);
    const d = dir(i);
    const ra = ((Math.atan2(d[1], d[0]) * 180) / Math.PI / 15 + 24) % 24, dec = (Math.asin(d[2]) * 180) / Math.PI;
    DefineStar(Body.Star1, ra, dec, 1000);
    for (const t of [Date.UTC(1955, 5, 1, 6), Date.UTC(2025, 0, 15, 4), Date.UTC(2026, 9, 3, 9)]) {
      const ours = new Vector3(...d).applyMatrix3(eph.eqjToScene(t));
      const eq = Equator(Body.Star1, MakeTime(new Date(t)), observer, true, false);
      const h = Horizon(MakeTime(new Date(t)), observer, eq.ra, eq.dec);
      expect(deg(ours, dirFromAzAlt(h.azimuth, h.altitude))).toBeLessThan(0.02);
    }
  });

  it('keeps Polaris within 0.8° of the pole in the sky (its altitude is the latitude)', () => {
    const p = new Vector3(...dir(star('Polaris'))).applyMatrix3(eph.eqjToScene(Date.UTC(2026, 2, 19, 5)));
    expect(Math.abs((Math.asin(p.y) * 180) / Math.PI - lv.lat)).toBeLessThan(0.8);
  });

  it('delivers each star\'s flux within 2 %: the sprite\'s pixels sum to E whatever its sub-pixel position', () => {
    // the shader: peak = E / (2 pi sigma^2 (1 - e^-4.5) pixel^2), a Gaussian cut at 3 sigma; summed over whole pixels
    const norm = 1 / (2 * Math.PI * STAR_SIGMA_PX ** 2 * (1 - Math.exp(-4.5)));
    for (const [ox, oy] of [[0, 0], [0.5, 0.5], [0.25, 0.8], [0.9, 0.1]]) {
      let sum = 0;
      for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) {
        // the pixel's centre relative to the star
        const dx = x + 0.5 - ox, dy = y + 0.5 - oy, r2 = dx * dx + dy * dy;
        if (Math.abs(dx) > STAR_HALF_PX || Math.abs(dy) > STAR_HALF_PX || r2 >= STAR_HALF_PX ** 2) continue;
        sum += norm * Math.exp(-r2 / (2 * STAR_SIGMA_PX ** 2));
      }
      expect(Math.abs(sum - 1)).toBeLessThan(0.02);
    }
    expect(starLux(0)).toBe(LUX_AT_MAG0);
    expect(starLux(5) / starLux(0)).toBeCloseTo(0.01, 6);
  });
});

describe('twinkle (T4.10)', () => {
  it('varies a star near the horizon more than five times as much as one at the zenith, and more slowly', () => {
    // 120 frames of the shader's noise for a star at 85 degrees and one at 12 degrees altitude
    const series = (altDeg, seed) => {
      const { sigma, hz } = twinkleAt(Math.sin((altDeg * Math.PI) / 180));
      const s1 = ((seed * 7.31) % 1) * 6.283, s2 = ((seed * 13.7) % 1) * 6.283, s3 = ((seed * 29.3) % 1) * 6.283;
      return Array.from({ length: 120 }, (_, f) => {
        const ph = (f / 60) * hz * 2 * Math.PI;
        const noise = (Math.sin(ph + s1) + Math.sin(ph * 1.73 + s2) + Math.sin(ph * 2.91 + s3)) * Math.sqrt(2 / 3);
        return Math.max(1 + sigma * noise, 0);
      });
    };
    const variance = (a) => { const m = a.reduce((x, y) => x + y) / a.length; return a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length; };
    const low = series(12, 0.37), high = series(85, 0.37);
    expect(variance(low) / variance(high)).toBeGreaterThan(5);
    expect(twinkleAt(Math.sin((12 * Math.PI) / 180)).hz).toBeLessThan(twinkleAt(1).hz);
    // the zenith's twinkle is not worth noticing
    expect(twinkleAt(1).sigma).toBeLessThan(0.1);
  });
});
