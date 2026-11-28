// T7.3: the wet-surface state as a function of the rain's history (plan 01, section 7.11), on synthetic histories.
import { describe, it, expect } from 'vitest';
import { createWetness, step, evaporationMmH, saturationHpa, FILM_CAPACITY_MM, PUDDLE_CAPACITY_MM } from '../../../src/weather/wetness.js';

const H = 3600000, MIN = 60000;
const T0 = Date.UTC(2026, 6, 14, 20, 0); // 13:00 in Las Vegas
// a July afternoon after a storm in Las Vegas: 30 C, dew point 15 C, 4 m/s, the Sun 60 degrees up, broken cloud
const JULY_AFTER = { tempC: 30, dewPointC: 15, windMs: 4, sunAltDeg: 60, cloudCover: 0.3 };
// while it rains: near saturation, overcast
const RAINING = { tempC: 24, dewPointC: 22, windMs: 6, sunAltDeg: 60, cloudCover: 1 };

/** rain of `rate` from `start` for `minutes`, then dry */
function history(rate, start, minutes, during = RAINING, after = JULY_AFTER) {
  const end = start + minutes * MIN;
  return createWetness({
    rateAt: (t) => (t >= start && t < end ? rate : 0),
    conditionsAt: (t) => (t >= start && t < end ? during : after),
  });
}

describe('evaporation', () => {
  it('follows the vapour deficit, the wind and the Sun, and is near zero in saturated still air at night', () => {
    expect(saturationHpa(20)).toBeCloseTo(23.4, 0);
    expect(evaporationMmH({ tempC: 20, dewPointC: 20, windMs: 0 })).toBe(0);
    const base = evaporationMmH({ tempC: 30, dewPointC: 15, windMs: 0 });
    expect(evaporationMmH({ tempC: 30, dewPointC: 15, windMs: 6 })).toBeGreaterThan(base * 3);
    expect(evaporationMmH({ ...JULY_AFTER })).toBeGreaterThan(evaporationMmH({ ...JULY_AFTER, sunAltDeg: -10 }));
    // a dry Las Vegas July afternoon dries an open surface at a few tenths of a millimetre to a few millimetres an hour
    const e = evaporationMmH(JULY_AFTER);
    expect(e).toBeGreaterThan(0.5);
    expect(e).toBeLessThan(2.5);
  });
});

describe('the water balance', () => {
  it('a step is exact: two half steps give the full step', () => {
    const s = { filmMm: 0.1, puddleMm: 1.5 };
    for (const [R, E] of [[5, 0.1], [0, 1.2], [0.5, 0.6], [30, 0]]) {
      const a = step(step(s, R, E, 0.05), R, E, 0.05), b = step(s, R, E, 0.1);
      expect(a.filmMm).toBeCloseTo(b.filmMm, 6);
      // the puddles take the film's run-off spread over each step, so the halves agree to the run-off's timing
      expect(Math.abs(a.puddleMm - b.puddleMm)).toBeLessThan(0.02);
    }
  });
  it('stays within its capacities', () => {
    let s = { filmMm: 0, puddleMm: 0 };
    for (let i = 0; i < 200; i++) s = step(s, 80, 0, 0.1);
    expect(s.filmMm).toBe(FILM_CAPACITY_MM);
    expect(s.puddleMm).toBe(PUDDLE_CAPACITY_MM);
  });
});

describe('wetness over a history (the plan\'s acceptance)', () => {
  it('ten minutes of 5 mm/h saturate the film', () => {
    const w = history(5, T0, 10);
    expect(w.at(T0).film).toBe(0);
    expect(w.at(T0 + 10 * MIN).film).toBeGreaterThan(0.999);
  });
  it('on a July afternoon the film is gone 15 to 30 minutes after the rain stops, and the puddles outlast it', () => {
    const w = history(5, T0, 60);
    const stop = T0 + 60 * MIN;
    expect(w.at(stop).film).toBeGreaterThan(0.99);
    expect(w.at(stop).puddles).toBeGreaterThan(0.5);
    let gone = null;
    for (let m = 0; m <= 120; m++) if (w.at(stop + m * MIN).film < 0.01) { gone = m; break; }
    expect(gone, 'minutes until the film is gone').toBeGreaterThanOrEqual(15);
    expect(gone).toBeLessThanOrEqual(30);
    expect(w.at(stop + gone * MIN).puddles, 'puddles when the film is gone').toBeGreaterThan(0.2);
    // and the puddles dry within hours
    expect(w.at(stop + 6 * H).puddles).toBe(0);
  });
  it('drizzle that evaporates as it falls on hot pavement leaves it dry', () => {
    const w = history(0.3, T0, 60, JULY_AFTER, JULY_AFTER);
    expect(w.at(T0 + 59 * MIN).film).toBe(0);
  });
  it('is exact after any scrub: the same instant gives the same state whatever was asked before', () => {
    const t = T0 + 75 * MIN;
    const a = history(8, T0, 40), b = history(8, T0, 40);
    const direct = a.at(t);
    // b is asked about other times first, out of order
    for (const u of [T0 + 5 * H, T0 - 3 * H, T0 + 20 * MIN, t + 1, T0 + 39 * MIN]) b.at(u);
    expect(b.at(t)).toEqual(direct);
  });
  it('is continuous in time within a bin and across bins', () => {
    const w = history(5, T0, 30);
    let prev = w.at(T0 + 25 * MIN);
    for (let s = 1; s <= 600; s++) {
      const cur = w.at(T0 + 25 * MIN + s * 1000);
      expect(Math.abs(cur.film - prev.film)).toBeLessThan(0.02);
      expect(Math.abs(cur.puddles - prev.puddles)).toBeLessThan(0.01);
      prev = cur;
    }
  });
  it('crosses UTC midnight (its starting point moves a day) with a jump under 1e-3', () => {
    // heavy rain ending three hours before midnight UTC: the state just before and just after midnight
    const midnight = Date.UTC(2026, 6, 15, 0, 0);
    const w = history(30, midnight - 5 * H, 120);
    const before = w.at(midnight - 1), after = w.at(midnight + 1);
    expect(Math.abs(after.puddles - before.puddles)).toBeLessThan(1e-3);
    expect(Math.abs(after.film - before.film)).toBeLessThan(1e-3);
  });
  it('is local: rain over one place leaves another dry', () => {
    const w = createWetness({ rateAt: (t, p) => (p.x < 1000 && t >= T0 && t < T0 + 30 * MIN ? 10 : 0), conditionsAt: () => RAINING });
    expect(w.at(T0 + 30 * MIN, { x: 0, z: 0 }).film).toBeGreaterThan(0.99);
    expect(w.at(T0 + 30 * MIN, { x: 5000, z: 0 }).film).toBe(0);
  });
});
