// The bloom runs when it has something to do (decision 33): the night, twilight, the Moon as the key, any of the city's
// lights on, or the Sun's disc within the view or within its halo's reach of the view's corner.
import { describe, it, expect } from 'vitest';
import { bloomWanted, BLOOM_GLARE_MARGIN_DEG } from '../../../src/render/look.js';

const DEG = Math.PI / 180;
const dirAt = (azDeg, altDeg) => ({ x: Math.sin(azDeg * DEG) * Math.cos(altDeg * DEG), y: Math.sin(altDeg * DEG), z: -Math.cos(azDeg * DEG) * Math.cos(altDeg * DEG) });
const day = { sunAltDeg: 40, sunDir: dirAt(180, 40), keyBody: 'sun', lights: { street: 0, windows: 0, signs: 0 }, halfDiagDeg: 30 };

describe('bloomWanted', () => {
  it('by day with the Sun behind the camera: nothing to do', () => {
    expect(bloomWanted({ ...day, camDir: dirAt(0, -10) })).toBe(false);
  });
  it('by day with the Sun in view, or just outside it within the halo\'s reach: the glare', () => {
    expect(bloomWanted({ ...day, camDir: dirAt(180, 30) })).toBe(true);
    expect(bloomWanted({ ...day, camDir: dirAt(180 - (30 + BLOOM_GLARE_MARGIN_DEG - 2) / Math.cos(40 * DEG), 40) })).toBe(true);
    expect(bloomWanted({ ...day, camDir: dirAt(180 - 70, 0) })).toBe(false);
  });
  it('twilight, the night, the Moon, and any of the city\'s lights on', () => {
    const away = dirAt(0, -10);
    expect(bloomWanted({ ...day, sunAltDeg: -1, camDir: away })).toBe(true);
    expect(bloomWanted({ ...day, keyBody: 'moon', camDir: away })).toBe(true);
    expect(bloomWanted({ ...day, keyBody: 'none', camDir: away })).toBe(true);
    expect(bloomWanted({ ...day, lights: { street: 0.2 }, camDir: away })).toBe(true);
    expect(bloomWanted({ ...day, lights: { windows: 0.1 }, camDir: away })).toBe(true);
    expect(bloomWanted({ ...day, lights: { signs: 1 }, camDir: away })).toBe(true);
  });
  it('without a light or a camera to judge by, it runs', () => {
    expect(bloomWanted({ ...day, sunDir: null, camDir: dirAt(0, 0) })).toBe(true);
    expect(bloomWanted({ ...day, camDir: null })).toBe(true);
    expect(bloomWanted({ ...day, sunAltDeg: NaN, camDir: dirAt(0, 0) })).toBe(true);
  });
});
