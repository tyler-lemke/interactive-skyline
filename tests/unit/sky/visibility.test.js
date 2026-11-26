// T4.2: the limiting magnitude, its fade, the Bortle class and the Milky Way criterion (section 8.2's rows).
import { describe, it, expect } from 'vitest';
import { limitingMagnitude, limitingMagnitudeMu, crumeyLimit, glareMag, starVisibility, bortleClass, milkyWayVisible, FADE_MAG } from '../../../src/sky/visibility.js';
import { cdM2FromMagArcsec2 } from '../../../src/core/units.js';

describe('limiting magnitude (Schaefer-based fit)', () => {
  it.each([[22, 6.62], [20, 5.49], [18, 3.97], [16.7, 2.83]])('at %f mag/arcsec2 is %f within 0.02', (mu, m) => {
    expect(Math.abs(limitingMagnitudeMu(mu) - m)).toBeLessThan(0.02);
    expect(Math.abs(limitingMagnitude(cdM2FromMagArcsec2(mu)) - m)).toBeLessThan(0.02);
  });
  it('is within 0.3 of Crumey at 20 and 21 (and 0.4 more generous at 22, as section 7.7 says)', () => {
    expect(Math.abs(limitingMagnitudeMu(20) - crumeyLimit(20))).toBeLessThan(0.3);
    expect(Math.abs(limitingMagnitudeMu(21) - crumeyLimit(21))).toBeLessThan(0.3);
    expect(limitingMagnitudeMu(22) - crumeyLimit(22)).toBeGreaterThan(0.2);
  });
  it('loses up to one magnitude to glare between 0.01 and 10 cd/m2', () => {
    expect(glareMag(0.001)).toBe(0);
    expect(glareMag(0.01)).toBe(0);
    expect(glareMag(0.316)).toBeCloseTo(0.5, 2);
    expect(glareMag(10)).toBeCloseTo(1, 6);
    expect(glareMag(1000)).toBe(1);
    // only adaptation brighter than the sky itself costs magnitudes
    const bg = cdM2FromMagArcsec2(22);
    expect(limitingMagnitude(bg, 10)).toBeCloseTo(limitingMagnitude(bg) - 1, 6);
    const city = cdM2FromMagArcsec2(16.7);
    expect(limitingMagnitude(city, 10)).toBeCloseTo(limitingMagnitude(city) - (1 - glareMag(city)), 6);
    expect(limitingMagnitude(city, 0.001)).toBeCloseTo(limitingMagnitude(city), 9);
  });
});

describe('the fade', () => {
  it('runs over 0.8 magnitude around the limit, smoothly', () => {
    expect(starVisibility(4.0 - FADE_MAG / 2 - 0.01, 4)).toBe(1);
    expect(starVisibility(4.0 + FADE_MAG / 2 + 0.01, 4)).toBe(0);
    expect(starVisibility(4, 4)).toBeCloseTo(0.5, 6);
    // no step anywhere: neighbouring magnitudes differ little
    for (let m = 2; m < 6; m += 0.01) expect(Math.abs(starVisibility(m + 0.01, 4) - starVisibility(m, 4))).toBeLessThan(0.025);
  });
});

describe('Bortle and the Milky Way', () => {
  it('follows Bortle\'s table', () => {
    expect(bortleClass(3.5)).toBe(9);
    expect(bortleClass(4.3)).toBe(8);
    expect(bortleClass(4.8)).toBe(7);
    expect(bortleClass(5.3)).toBe(6);
    expect(bortleClass(5.8)).toBe(5);
    expect(bortleClass(6.3)).toBe(4);
    expect(bortleClass(6.8)).toBe(3);
  });
  it('shows the Milky Way under a natural sky and not under a city or a full Moon', () => {
    expect(milkyWayVisible(cdM2FromMagArcsec2(21.8))).toBe(true);
    expect(milkyWayVisible(cdM2FromMagArcsec2(20.5))).toBe(false);
    expect(milkyWayVisible(cdM2FromMagArcsec2(17.8))).toBe(false);
  });
});
