// The eye's adaptation to the light's colour (decision 36): toward the illuminant on level ground by day, the
// luminance kept, none from a little below the horizon (a dusk and a night keep their colour).
import { describe, it, expect } from 'vitest';
import { adaptation, DAYLIGHT_ADAPTATION, ADAPT_SUN_DEG } from '../../../src/render/look.js';

const Y = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
// a warm Sun (red over green over blue) and a blue sky, as plan 01's sky light gives them by day
const L = (alt) => ({ key: { altDeg: alt }, sunDirect: { rgb: [110000, 100000, 85000] }, skyRgb: [12000, 15000, 22000] });

describe('adaptation', () => {
  it('by day: red down, blue up, the luminance unchanged', () => {
    const g = adaptation(L(32));
    expect(g[0]).toBeLessThan(1);
    expect(g[2]).toBeGreaterThan(1);
    expect(Y(g)).toBeCloseTo(1, 9);
  });
  it('the illuminant itself is moved toward white by the degree of adaptation', () => {
    const l = L(32), s = Math.sin((32 * Math.PI) / 180);
    const e = [0, 1, 2].map((c) => l.sunDirect.rgb[c] * s + l.skyRgb[c]), g = adaptation(l);
    const w = e.map((x, c) => x * g[c]), spread = (c) => (Math.max(...c) - Math.min(...c)) / Y(c);
    expect(spread(w)).toBeLessThan(spread(e) * (1 - DAYLIGHT_ADAPTATION) + 0.02);
  });
  it('none at night or below the fade; part of the way within it', () => {
    expect(adaptation(L(ADAPT_SUN_DEG[0] - 1))).toEqual([1, 1, 1]);
    // half way through the fade (smoothstep 0.5): half the degree, so each gain lies between 1 and the full degree's
    const mid = L((ADAPT_SUN_DEG[0] + ADAPT_SUN_DEG[1]) / 2), part = adaptation(mid), full = adaptation(mid, 2 * DAYLIGHT_ADAPTATION);
    for (let c = 0; c < 3; c++) {
      expect(Math.abs(part[c] - 1)).toBeLessThan(Math.abs(full[c] - 1));
      expect(Math.abs(part[c] - 1)).toBeGreaterThan(0);
    }
  });
});
