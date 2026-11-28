// T7.3's acceptance for the wet layer's mirror (src/weather/rain/wetNodes.js wetReflectance, the CPU twin of the
// shader's): dry asphalt reflects under 10 % at 80 degrees' incidence, wet asphalt over 30 %.
import { describe, it, expect } from 'vitest';
import { wetReflectance, WATER_F0 } from '../../../src/weather/rain/wetNodes.js';

const cos80 = Math.cos((80 * Math.PI) / 180);
// asphalt: grey and unsaturated in the photo, porosity 0.15 (wetTerms)
const ASPHALT = 0.15, SOIL = 0.8;

describe('the wet layer\'s mirror', () => {
  it('dry asphalt reflects under 10 % at 80 degrees, wet asphalt (a film) over 30 %, a puddle more', () => {
    expect(wetReflectance({ film: 0, porosity: ASPHALT, cosView: cos80 })).toBeLessThan(0.1);
    expect(wetReflectance({ film: 1, porosity: ASPHALT, cosView: cos80 })).toBeGreaterThan(0.3);
    expect(wetReflectance({ water: 1, porosity: ASPHALT, cosView: cos80 })).toBeGreaterThan(wetReflectance({ film: 1, porosity: ASPHALT, cosView: cos80 }));
  });
  it('head-on, water\'s own reflectance; soaked soil stays matt', () => {
    expect(wetReflectance({ water: 1, cosView: 1 })).toBeCloseTo(WATER_F0, 6);
    expect(wetReflectance({ film: 1, porosity: SOIL, cosView: cos80 })).toBeLessThan(0.5 * wetReflectance({ film: 1, porosity: ASPHALT, cosView: cos80 }));
  });
});
