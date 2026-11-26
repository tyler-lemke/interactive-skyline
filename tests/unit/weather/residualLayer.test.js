// The aerosol's layer is the residual layer (decision 35): the deepest the boundary layer has been over the last
// twelve hours, so the day's aerosol is not packed into the shallow layer that forms at sunset.
import { describe, it, expect } from 'vitest';
import { residualLayerM, RESIDUAL_HOURS, visibilityFromAerosol } from '../../../src/weather/derive.js';

const H = 3600000, t0 = Date.UTC(2026, 5, 21, 12);
// a clear June day in Las Vegas: mixing to 3.5 km in the afternoon, collapsing to 150 m after sunset (03 UTC)
const blh = [600, 900, 1500, 2400, 3100, 3500, 3500, 3300, 2600, 1400, 400, 150, 150, 150, 150];
const hours = blh.map((b, i) => ({ t: t0 + (i + 13) * H, blhM: b }));

describe('the residual layer', () => {
  it('keeps the afternoon\'s depth through the evening, and lets it go after twelve hours', () => {
    const sunsetPlus = hours[11].t + 40 * 60000; // 40 minutes after the layer collapsed
    expect(residualLayerM(hours, sunsetPlus, 150)).toBe(3500);
    expect(residualLayerM(hours, hours[6].t + (RESIDUAL_HOURS + 1) * H, 150)).toBeLessThan(3500); // both 3,500 m hours older than twelve
    expect(residualLayerM([], 0, 800)).toBe(800);
    expect(residualLayerM([], 0, null)).toBe(null);
  });
  it('a clear evening\'s column (0.08) over the residual layer keeps the visibility of the day, not a quarter of it', () => {
    const aerosol = (layerHeightM) => ({ aod550: 0.08, dustUgM3: 6, layerHeightM });
    const packed = visibilityFromAerosol(aerosol(Math.max(300, 150)), 665), kept = visibilityFromAerosol(aerosol(3500), 665);
    expect(kept / 1000).toBeGreaterThan(120);
    expect(packed / 1000).toBeLessThan(25);
  });
});
