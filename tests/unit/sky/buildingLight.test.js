// buildingLight (src/sky/lightRegistry.js) reads the attributes' arrays where they are plain, and goes through the
// accessors where they are interleaved: both give the same light (the night's eighth pass).
import { describe, it, expect } from 'vitest';
import { BufferGeometry, Float32BufferAttribute, InterleavedBuffer, InterleavedBufferAttribute, BufferAttribute } from 'three';
import { buildingLight } from '../../../src/sky/lightRegistry.js';

const photometry = { glowCdM2PerUnit: 30, ledCdM2: 1200, ledNightDim: 0.06 };

/** A box tower 20 x 60 x 20 m, its faces as triangles, with glow, windows and led attributes that vary per vertex. */
function tower() {
  const p = [], n = (x, y, z) => p.push(x, y, z);
  const q = (a, b, c, d) => { n(...a); n(...b); n(...c); n(...a); n(...c); n(...d); };
  const v = [[0, 0, 0], [20, 0, 0], [20, 0, 20], [0, 0, 20], [0, 60, 0], [20, 60, 0], [20, 60, 20], [0, 60, 20]];
  q(v[0], v[1], v[5], v[4]); q(v[1], v[2], v[6], v[5]); q(v[2], v[3], v[7], v[6]); q(v[3], v[0], v[4], v[7]); q(v[4], v[5], v[6], v[7]);
  const count = p.length / 3, glow = [], win = [], led = [];
  for (let i = 0; i < count; i++) { glow.push((i % 5) / 5, (i % 3) / 3, 0.1); win.push(i % 2); led.push((i % 4) / 4); }
  return { p, glow, win, led, count };
}

function plain(t, indexed) {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(t.p, 3));
  g.setAttribute('glow', new Float32BufferAttribute(t.glow, 3));
  g.setAttribute('windows', new Float32BufferAttribute(t.win, 1));
  g.setAttribute('led', new Float32BufferAttribute(t.led, 1));
  if (indexed) g.setIndex(new BufferAttribute(Uint32Array.from({ length: t.count }, (_, i) => i), 1));
  return g;
}

function interleaved(t) {
  const g = new BufferGeometry(), stride = 8, a = new Float32Array(t.count * stride);
  for (let i = 0; i < t.count; i++) {
    a.set([t.p[3 * i], t.p[3 * i + 1], t.p[3 * i + 2], t.glow[3 * i], t.glow[3 * i + 1], t.glow[3 * i + 2], t.win[i], t.led[i]], i * stride);
  }
  const ib = new InterleavedBuffer(a, stride);
  g.setAttribute('position', new InterleavedBufferAttribute(ib, 3, 0));
  g.setAttribute('glow', new InterleavedBufferAttribute(ib, 3, 3));
  g.setAttribute('windows', new InterleavedBufferAttribute(ib, 1, 6));
  g.setAttribute('led', new InterleavedBufferAttribute(ib, 1, 7));
  return g;
}

describe('buildingLight', () => {
  const t = tower();
  for (const landmark of [false, true]) {
    it(`gives the same light from plain arrays, an index and interleaved attributes (${landmark ? 'a model' : 'extruded'})`, () => {
      const ref = buildingLight(interleaved(t), { landmark, photometry });
      for (const g of [plain(t, false), plain(t, true)]) {
        const L = buildingLight(g, { landmark, photometry });
        expect(L.lumens).toBeGreaterThan(0);
        expect(L.lumens).toBeCloseTo(ref.lumens, 6);
        expect(L.intensityCd).toBeCloseTo(ref.intensityCd, 6);
        expect(L.upCd).toBeCloseTo(ref.upCd, 6);
        expect(L.facadeArea).toBeCloseTo(ref.facadeArea, 6);
        for (let k = 0; k < 3; k++) expect(L.position[k]).toBeCloseTo(ref.position[k], 6);
        for (const part of ['windows', 'glow', 'led']) expect(L.parts[part]).toBeCloseTo(ref.parts[part], 6);
      }
    });
  }
});
