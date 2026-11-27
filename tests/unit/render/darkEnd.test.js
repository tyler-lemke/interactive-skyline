// Phase 4: the night's dark end (src/render/darkEnd.js): the lift's strength by light level, the eye's scotopic
// ceiling, and what stays as it was.
import { describe, it, expect } from 'vitest';
import { DARK_END, SCOTOPIC, nightWeight, scotopic, nightEvOffset } from '../../../src/render/darkEnd.js';
import { exposureFor } from '../../../src/render/exposure.js';

describe('the dark end', () => {
  it('is on by default with the owner\'s choice (M2) and no night boost', () => {
    expect(DARK_END.on).toBe(true);
    expect([DARK_END.D, DARK_END.sa, DARK_END.sb, DARK_END.floor]).toEqual([1.5, 2.5, 6, true]);
    expect(nightEvOffset(1.2)).toBe(0);
    expect(nightEvOffset(-10)).toBe(0);
  });
  it('lifts at night only: full at EV 3 and under, none from EV 6 up', () => {
    expect(nightWeight(1.2)).toBe(1);
    expect(nightWeight(3)).toBe(1);
    expect(nightWeight(6)).toBe(0);
    expect(nightWeight(15)).toBe(0);
    expect(nightWeight(4.5)).toBeCloseTo(0.5, 9);
  });
});

describe('the eye\'s scotopic ceiling', () => {
  const ceiling = 0.18 / SCOTOPIC.floorCdM2;
  it('leaves the lit city and the day as they were', () => {
    for (const ev of [15, 9, 3, 1.21]) {
      const e = exposureFor(ev, 'eye');
      expect(scotopic(e).exposure / e).toBeGreaterThan(0.997);
      expect(scotopic(e).rods).toBeLessThan(0.003);
    }
  });
  it('holds the starlit night\'s exposure under the ceiling, the rods taking over', () => {
    const e = exposureFor(-10.77, 'eye'); // the prior with the city's lights out (the app adds its 0.5 EV offset: 123)
    const s = scotopic(e);
    expect(e).toBeGreaterThan(80);
    expect(s.exposure).toBeLessThan(ceiling);
    expect(s.exposure).toBeGreaterThan(0.8 * ceiling);
    expect(s.rods).toBeGreaterThan(0.8);
  });
  it('never lowers a brighter light\'s exposure below a darker one\'s (monotonic in the light)', () => {
    let last = 0;
    for (let ev = 16; ev >= -14; ev -= 0.25) {
      const s = scotopic(exposureFor(ev, 'eye')).exposure;
      expect(s).toBeGreaterThanOrEqual(last * (1 - 1e-12));
      last = s;
    }
  });
});
