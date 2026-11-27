// The removable towers' tint in the clock state (src/sky/sky.js update, T1.4): it follows the Sun through dusk
// (tintAt), and the towers are repainted when it moves. setMode('clock') leaves paintedTint NaN, and the test was
// `|tint - paintedTint| > 0.004`, false against NaN: no repaint ever came, sky.current stayed null and every tower kept
// the tint of its last paint (the pinned day's 0.45 or night's 0.16, by settings.night), whatever the Sun did.
import { describe, it, expect } from 'vitest';
import { createSky, tintAt, CLASSIC } from '../../../src/sky/sky.js';

const state = (altDeg) => ({ sun: { altDeg }, lights: { street: 1 }, key: { body: 'none', weight: 0 } });

function clockSky() {
  const sky = createSky();
  sky.sun = { intensity: 0 }; // what init() makes (a light), not needed here
  let repaints = 0;
  sky.onTint = () => { repaints++; };
  sky.setMode('clock', state(10));
  return { sky, repaints: () => repaints };
}

describe('the towers\' tint in the clock state', () => {
  it('the first update after entering the clock repaints, at tintAt of the Sun', () => {
    const { sky, repaints } = clockSky();
    sky.update(state(-4));
    expect(repaints()).toBe(1);
    expect(sky.tint(false)).toBeCloseTo(tintAt(-4), 6);
    expect(tintAt(-4)).not.toBeCloseTo(CLASSIC.day.tint, 2); // the pinned day's tint is not dusk's
  });

  it('follows the Sun through dusk, a repaint each time it moves by more than 0.004', () => {
    const { sky, repaints } = clockSky();
    const seen = [];
    for (let alt = 2; alt >= -14; alt -= 2) { sky.update(state(alt)); seen.push(sky.tint(alt < -6)); }
    expect(repaints()).toBeGreaterThan(5);
    seen.forEach((t, i) => expect(t).toBeCloseTo(tintAt(2 - 2 * i), 2));
  });

  it('a still Sun repaints nothing more', () => {
    const { sky, repaints } = clockSky();
    sky.update(state(-3)); sky.update(state(-3)); sky.update(state(-3.001));
    expect(repaints()).toBe(1);
  });

  it('entering the clock again repaints at the next update', () => {
    const { sky, repaints } = clockSky();
    sky.update(state(-3));
    sky.setMode('clock', state(-3));
    sky.update(state(-3));
    expect(repaints()).toBe(2);
  });
});
