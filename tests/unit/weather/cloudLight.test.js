// T6.2's light under cloud (plan 01, section 8.2: overcast at noon gives 5 to 25 klx on the ground and no Sun; broken
// cumulus lets the mean beam through in proportion to the clear sky).
import { describe, it, expect } from 'vitest';
import { cloudLight, totalTransmission, diffuseTransmission, cieOvercast } from '../../../src/weather/clouds/light.js';
import { createCloudField } from '../../../src/weather/cloudField.js';
import { presetSample } from '../../../src/weather/presets.js';

const GROUND = 620, T = Date.UTC(2026, 5, 21, 19, 30);
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
// a clear noon: 95 klx of direct-normal light at a 75 degree Sun, 15 klx of sky
const muS = Math.sin((75 * Math.PI) / 180);
const beam = [95000 * muS, 95000 * muS, 95000 * muS], sky = [14000, 15000, 17000];
const lightOf = (preset) => {
  const f = createCloudField({ groundM: GROUND }).set(presetSample(preset, T, GROUND), T);
  return { f, L: cloudLight({ layers: f.summary(), muS, beamRgb: beam, skyRgb: sky }) };
};

describe('transmission', () => {
  it('a thin layer lets everything through, a thick one little, and never more than all', () => {
    expect(totalTransmission(0, 0.7)).toBeCloseTo(1, 6);
    expect(diffuseTransmission(0)).toBeCloseTo(1, 6);
    expect(totalTransmission(50, 0.7)).toBeLessThan(0.2);
    for (let t = 0; t < 100; t += 7) for (const m of [0.05, 0.3, 1]) expect(totalTransmission(t, m)).toBeLessThanOrEqual(1);
  });
  it('the CIE overcast sky is three times as bright at the zenith as at the horizon', () => {
    expect(cieOvercast(3, 90) / cieOvercast(3, 0)).toBeCloseTo(3, 6);
  });
});

describe('the presets at noon', () => {
  it('overcast: 5 to 25 klx on the ground, no direct Sun', () => {
    const { f, L } = lightOf('overcast');
    const ground = lum(L.groundRgb);
    console.log('overcast taus', f.summary().map((l) => `${l.genus} ${l.tau.toFixed(1)}`).join(', '), 'ground lux', ground.toFixed(0));
    expect(ground).toBeGreaterThan(5000);
    expect(ground).toBeLessThan(25000);
    expect(L.beamT).toBeLessThan(0.001);
    expect(L.cloudFraction).toBeGreaterThan(0.99);
  });
  it('fair-weather cumulus: about three quarters of the beam, and more diffuse light than a clear sky', () => {
    const { L } = lightOf('cumulus');
    expect(L.beamT).toBeGreaterThan(0.7);
    expect(L.beamT).toBeLessThan(0.8);
    expect(lum(L.diffuseRgb)).toBeGreaterThan(lum(sky));
  });
  it('high cirrus: most of the beam, a little more diffuse light', () => {
    const { L } = lightOf('cirrus');
    expect(L.beamT).toBeGreaterThan(0.75);
    expect(lum(L.diffuseRgb)).toBeGreaterThan(lum(sky));
  });
  it('clear: what came in', () => {
    const L = cloudLight({ layers: [], muS, beamRgb: beam, skyRgb: sky });
    expect(L.beamT).toBe(1);
    expect(lum(L.diffuseRgb)).toBeCloseTo(lum(sky), 6);
    expect(L.gap).toBe(1);
  });
  it('each layer sees the light the layers above it let through', () => {
    const { L } = lightOf('overcast'); // sc below as
    const [sc, as] = L.perLayer;
    expect(lum(as.beamIn)).toBeCloseTo(lum(beam), 3);
    expect(lum(sc.beamIn)).toBeLessThan(lum(beam) * 0.35); // the gaps of a 0.75 cover alone pass 0.25
    expect(lum(sc.upIn)).toBeGreaterThan(0);
  });
});
