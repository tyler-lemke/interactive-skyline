// The sky's light through the dust wall at the viewer (plan 01, T7.6; src/sky/lighting.js withDust): the beam dims and
// goes orange (the red kept more than the blue), the diffuse light gains what the beam scattered forward less what the
// dust absorbs and reflects (orange too), and the eye adapts to the daylight the dust dims, not to its colour.
import { describe, it, expect } from 'vitest';
import { _dustTest, DUST_BEAM, DUST_DIFFUSE } from '../../../src/sky/lighting.js';

const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const clear = {
  sh: new Array(27).fill(1), skyLux: 20000, skyRgb: [18000, 20000, 26000], zenithCdM2: 6000, skyHorizonCdM2: 8000,
  sunDirect: { lux: 80000, rgb: [82000, 80000, 76000] }, moonDirect: { lux: 0, rgb: [0, 0, 0] }, directLux: 44000,
};
const sun = { altDeg: 33, dir: { x: 0.6, y: Math.sin(33 * Math.PI / 180), z: 0.5 } }, moon = { altDeg: -20, dir: { x: 0, y: -0.3, z: 1 } };
const dustOf = (tauSun, tauUp) => ({ wall: {}, depthToward: (dx, dy) => (dy > 0.99 ? tauUp : tauSun) });

describe('the sky\'s light through the dust wall', () => {
  it('dims the beam and makes it orange', () => {
    const L = _dustTest.withDust(clear, dustOf(5, 3), sun, moon);
    expect(L.sunDirect.lux / clear.sunDirect.lux).toBeLessThan(0.08);
    const r = L.sunDirect.rgb[0] / clear.sunDirect.rgb[0], b = L.sunDirect.rgb[2] / clear.sunDirect.rgb[2];
    expect(r / b).toBeGreaterThan(1.4);
    expect(DUST_BEAM[2]).toBeGreaterThan(DUST_BEAM[0]);
  });
  it('the diffuse light: what the beam lost comes down, less what the dust takes, orange', () => {
    const L = _dustTest.withDust(clear, dustOf(5, 3), sun, moon);
    const before = lum(clear.skyRgb) / lum(clear.skyRgb) * clear.skyLux + clear.sunDirect.lux * Math.sin(33 * Math.PI / 180);
    const after = L.skyLux + L.directLux;
    expect(after / before).toBeLessThan(0.6);
    expect(DUST_DIFFUSE[0]).toBeLessThan(DUST_DIFFUSE[2]);
    expect(L.sh[0] / L.sh[2]).toBeGreaterThan(1.3); // red over blue in the harmonics
    expect(L.adaptSunRgb).toEqual(clear.sunDirect.rgb);
  });
  it('no dust overhead or toward the Sun: the light as it was', () => {
    expect(_dustTest.withDust(clear, dustOf(0, 0), sun, moon)).toBe(clear);
  });
});
