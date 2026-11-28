// The sky a wet surface mirrors (src/weather/rain/wet.js mirroredSky): the sky just above the horizon, not the sky's
// mean radiance, never under the overcast horizon, greyer under cloud.
import { describe, it, expect } from 'vitest';
import { mirroredSky, OVERCAST_HORIZON } from '../../../src/weather/rain/wet.js';

const lum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

describe('mirroredSky', () => {
  it('is the sky above the horizon, in the sky\'s colour', () => {
    const L = { skyRgb: [8000, 10000, 15000], skyLux: 14700, skyHorizonCdM2: 2376 };
    const c = mirroredSky(L);
    expect(lum(c)).toBeCloseTo(2376, 3);
    expect(c[2] / c[0]).toBeCloseTo(15000 / 8000, 6);
  });
  it('is never under the overcast sky\'s horizon (the Moon\'s light, which the horizon term leaves out)', () => {
    const c = mirroredSky({ skyRgb: [0.1, 0.1, 0.12], skyLux: 0.05, skyHorizonCdM2: 0 });
    expect(lum(c)).toBeCloseTo((OVERCAST_HORIZON * 0.05) / Math.PI, 9);
  });
  it('turns grey as the clouds cover the sky, its luminance kept', () => {
    const L = { skyRgb: [8000, 10000, 15000], skyLux: 14700, skyHorizonCdM2: 2376, clouds: { cloudFraction: 1 } };
    const c = mirroredSky(L);
    expect(c[0]).toBeCloseTo(2376, 3);
    expect(c[2]).toBeCloseTo(2376, 3);
  });
  it('takes the colour of the light under the clouds where the light has it', () => {
    const c = mirroredSky({ skyRgb: [8000, 10000, 15000], diffuseRgb: [3000, 2900, 2800], skyLux: 2900, skyHorizonCdM2: 900, clouds: { cloudFraction: 1 } });
    expect(lum(c)).toBeCloseTo(900, 3);
    expect(c[0] / c[2]).toBeCloseTo(3000 / 2800, 6);
  });
});
