// T3.9: the city's lights switch on through dusk (plan 01, sections 7.12 and 11.4): street lights at -1 degree, signs
// at +2, windows ramping from 0 to -8 degrees with a threshold per window (the shader compares each window's hash
// with the share), then the hour-of-night occupancy curve.
import { describe, it, expect } from 'vitest';
import { switchOnAt, occupancy } from '../../../src/env/switchOn.js';
import { createEphemeris } from '../../../src/sky/ephemeris.js';
import { zonedParts } from '../../../src/core/time.js';
import cities from '../../../data/cities.json' with { type: 'json' };

describe('T3.9: switch-on', () => {
  it('street lights come on at -1 degree, signs at +2, windows from 0 to -8', () => {
    expect(switchOnAt(0, 20).street).toBe(0);
    expect(switchOnAt(-1, 20).street).toBeCloseTo(0.5, 1);
    expect(switchOnAt(-2, 20).street).toBe(1);
    expect(switchOnAt(3, 20).signs).toBe(0);
    expect(switchOnAt(2, 20).signs).toBeCloseTo(0.5, 1);
    expect(switchOnAt(1, 20).signs).toBe(1);
    expect(switchOnAt(0.5, 20).windows).toBe(0);
    expect(switchOnAt(-8.5, 20).windows).toBe(1);
  });
  it('more windows at -2 than at the horizon, more at -5, more at -9 (monotonic through dusk)', () => {
    let last = -1;
    for (const alt of [0, -2, -5, -9]) {
      const w = switchOnAt(alt, 20).windows;
      expect(w).toBeGreaterThan(last);
      last = w;
    }
  });
  it('in a real dusk the windows come on over about 40 minutes, not at once (Las Vegas, 21 June 2026)', () => {
    const lv = cities.lv;
    const eph = createEphemeris({ lat: lv.origin.lat, lon: lv.origin.lon, elevationM: lv.base });
    let start = null, end = null;
    for (let t = Date.UTC(2026, 5, 22, 2); t < Date.UTC(2026, 5, 22, 5); t += 60000) {
      const h = zonedParts(t, lv.tz).hour;
      const w = switchOnAt(eph.at(t).sun.altDeg, h).windows;
      if (start === null && w > 0.05) start = t;
      if (end === null && w > 0.95) end = t;
    }
    const minutes = (end - start) / 60000;
    expect(minutes).toBeGreaterThan(25);
    expect(minutes).toBeLessThan(60);
  });
  it('fewer windows lit late at night, all of them again before dawn has a say', () => {
    expect(occupancy(21)).toBe(1);
    expect(occupancy(22)).toBe(1); // the reference night (10 pm) keeps every window it had
    expect(occupancy(3)).toBeLessThan(0.6);
    expect(occupancy(3)).toBeGreaterThan(0.3);
    expect(occupancy(7)).toBe(1);
    expect(switchOnAt(-30, 3).windows).toBeCloseTo(occupancy(3), 6);
  });
});
