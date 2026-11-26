// T4.8: the toast's sky-glow wording (decision 8): one significant figure with "about", or one of two fixed phrases.
import { describe, it, expect } from 'vitest';
import { glowToastText } from '../../../src/sky/glowToast.js';

describe('the sky-glow toast', () => {
  it('rounds to one significant figure, with "about"', () => {
    expect(glowToastText(-0.024)).toBe('Sky glow overhead about −2 %');
    expect(glowToastText(0.024)).toBe('Sky glow overhead about +2 %');
    expect(glowToastText(-0.14)).toBe('Sky glow overhead about −10 %');
    expect(glowToastText(-0.96)).toBe('Sky glow overhead about −100 %');
  });
  it('says "less than 1 %" under 1 % and "no measurable change" under 0.1 %', () => {
    expect(glowToastText(-0.006)).toBe('Sky glow overhead: less than 1 %');
    expect(glowToastText(-0.0004)).toBe('Sky glow overhead: no measurable change');
    expect(glowToastText(0)).toBe('Sky glow overhead: no measurable change');
  });
  it('never shows two significant figures', () => {
    for (let f = 0.001; f < 1; f *= 1.07) {
      const m = glowToastText(-f).match(/([\d.]+) %/);
      if (!m) continue;
      expect(m[1].replace(/^0\.?0*/, '').replace(/0+$/, '').replace('.', '').length).toBeLessThanOrEqual(1);
    }
  });
});
