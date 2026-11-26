// The ground's fine night-emission map (src/sky/groundMap.js; plan 01 phase 4's second pass): each 500 m cell keeps the
// grid's total, the street lamps' light lies on the lamps, the rest on paving rather than roofs or desert.
import { describe, it, expect } from 'vitest';
import { bakeGroundMap, detailPattern, mapBox } from '../../../src/sky/groundMap.js';

function grid(nx, ny, street, rest) {
  return { x0: 0, y0: 0, step: 500, nx, ny, street: { a: Float32Array.from(street) }, rest: { a: Float32Array.from(rest) } };
}
/** The map's mean per grid cell, per channel. */
function cellMeans(map, em, box, n) {
  const sums = new Float64Array(em.nx * em.ny * 2), cnt = new Float64Array(em.nx * em.ny);
  const texel = box[2] / n;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = box[0] + (i + 0.5) * texel, y = box[1] + (j + 0.5) * texel;
    const c = Math.floor(y / em.step) * em.nx + Math.floor(x / em.step);
    cnt[c]++; sums[c * 2] += map[(j * n + i) * 2]; sums[c * 2 + 1] += map[(j * n + i) * 2 + 1];
  }
  return Array.from({ length: em.nx * em.ny }, (_, c) => [sums[c * 2] / cnt[c], sums[c * 2 + 1] / cnt[c]]);
}
/** A photo (RGBA, row 0 north) of asphalt with a bright roof over the east half of the north-east cell. */
function photo(n) {
  const d = new Uint8ClampedArray(n * n * 4);
  for (let r = 0; r < n; r++) for (let i = 0; i < n; i++) {
    const roof = r < n / 2 && i >= (3 * n) / 4;
    const v = roof ? 235 : 70; // a white roof; grey asphalt
    d.set([v, v, v, 255], (r * n + i) * 4);
  }
  return { data: d };
}

describe('the ground map', () => {
  const em = grid(2, 2, [1, 2, 0.5, 0], [3, 1, 2, 0.2]);
  const box = [0, 0, 1000], n = 50;

  it('keeps each cell\'s total, with and without lamps and a photo', () => {
    const lamps = { x: Float32Array.from([100, 120, 700, 260]), y: Float32Array.from([100, 400, 300, 800]), lumens: Float32Array.from([5000, 5000, 9000, 4000]) };
    for (const opts of [{}, { photo: photo(n) }, { photo: photo(n), lamps }]) {
      const map = bakeGroundMap({ em, box, n, ...opts });
      cellMeans(map, em, box, n).forEach(([s, r], c) => {
        expect(s).toBeCloseTo(em.street.a[c], 5);
        expect(r).toBeCloseTo(em.rest.a[c], 5);
      });
    }
  });

  it('puts the street lamps\' light on the lamps', () => {
    const lamps = { x: Float32Array.from([250]), y: Float32Array.from([250]), lumens: Float32Array.from([10000]) };
    const map = bakeGroundMap({ em, box, n, lamps });
    const at = (x, y) => map[(Math.floor(y / 20) * n + Math.floor(x / 20)) * 2];
    expect(at(250, 250)).toBeGreaterThan(10 * at(60, 440));
  });

  it('lights paving more than a roof', () => {
    const map = bakeGroundMap({ em: grid(2, 2, [0, 0, 0, 0], [1, 1, 1, 1]), box, n, photo: photo(n) });
    const at = (x, y) => map[(Math.floor(y / 20) * n + Math.floor(x / 20)) * 2 + 1];
    expect(detailPattern(0.06, 0.06, 0.06)).toBeGreaterThan(5 * detailPattern(0.8, 0.8, 0.8));
    // in the north-east cell the west half is paved, the east half a roof: the light goes to the paving
    expect(at(600, 750)).toBeGreaterThan(3 * at(900, 750));
  });

  it('places its box on the city\'s light, aligned to the cells', () => {
    const big = grid(10, 10, new Array(100).fill(0).map((_, k) => (k === 77 ? 5 : 0)), new Array(100).fill(0));
    const b = mapBox(big, 2000);
    expect(b[2]).toBe(2000);
    expect(b[0] % 500).toBe(0);
    expect(b[0]).toBeLessThanOrEqual(7 * 500 + 250);
    expect(b[0] + 2000).toBeGreaterThanOrEqual(7 * 500 + 250);
  });
});
