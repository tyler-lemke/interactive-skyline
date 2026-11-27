// Tileable 2D noise for the cloud field's weather maps (plan 01, section 7.9; task T6.1). Pure JavaScript, no
// renderer: the CPU queries and every renderer read the same two maps, so the field is the same whatever draws it.
//
//   map A  cumuliform: Perlin fbm under inverted Worley octaves (billows: cumulus, altocumulus, stratocumulus cells)
//   map B  stratiform: smooth Perlin fbm (stratus, altostratus; stretched along the wind for cirrus)
//
// Both are N x N (512 by default), periodic in x and y, and normalised to 0..1. Each value is rounded through half
// precision here, so the CPU reads exactly the texel values the GPU's half-float texture holds.
import { hash32 } from '../../core/rng.js';

const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
/** float -> IEEE half bits (round to nearest) */
export function toHalf(v) {
  f32[0] = v;
  const x = u32[0];
  const sign = (x >>> 16) & 0x8000;
  let e = ((x >>> 23) & 0xff) - 127 + 15;
  let m = x & 0x7fffff;
  if (e <= 0) {
    if (e < -10) return sign;
    m = (m | 0x800000) >>> (1 - e);
    return sign | ((m + 0x1000) >>> 13);
  }
  if (e >= 31) return sign | 0x7c00;
  const h = sign | (e << 10) | (m >>> 13);
  return h + ((m >>> 12) & 1); // round half up on the dropped bit (carries into the exponent correctly)
}
/** IEEE half bits -> float */
export function fromHalf(h) {
  const s = h & 0x8000 ? -1 : 1, e = (h >>> 10) & 0x1f, m = h & 0x3ff;
  if (e === 0) return s * m * 2 ** -24;
  if (e === 31) return m ? NaN : s * Infinity;
  return s * (1 + m / 1024) * 2 ** (e - 15);
}

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

/** Periodic gradient noise, period `p` lattice cells across the unit square; returns -1..1 roughly. */
function perlinOctave(out, N, p, seed, key, amp) {
  // gradients on the p x p lattice
  const gx = new Float32Array(p * p), gy = new Float32Array(p * p);
  for (let j = 0; j < p; j++) for (let i = 0; i < p; i++) {
    const a = (hash32(seed, key, i, j) / 4294967296) * Math.PI * 2;
    gx[j * p + i] = Math.cos(a); gy[j * p + i] = Math.sin(a);
  }
  const k = p / N;
  for (let y = 0; y < N; y++) {
    const fy = (y + 0.5) * k, j0 = Math.floor(fy), ty = fy - j0, j1 = (j0 + 1) % p, uy = fade(ty);
    const r0 = (j0 % p) * p, r1 = j1 * p;
    for (let x = 0; x < N; x++) {
      const fx = (x + 0.5) * k, i0 = Math.floor(fx), tx = fx - i0, i1 = (i0 + 1) % p, ux = fade(tx);
      const a = i0 % p;
      const n00 = gx[r0 + a] * tx + gy[r0 + a] * ty;
      const n10 = gx[r0 + i1] * (tx - 1) + gy[r0 + i1] * ty;
      const n01 = gx[r1 + a] * tx + gy[r1 + a] * (ty - 1);
      const n11 = gx[r1 + i1] * (tx - 1) + gy[r1 + i1] * (ty - 1);
      const nx0 = n00 + (n10 - n00) * ux, nx1 = n01 + (n11 - n01) * ux;
      out[y * N + x] += (nx0 + (nx1 - nx0) * uy) * amp * 1.4142;
    }
  }
}

/** Periodic Worley F1 (distance to the nearest feature point, in cell units, 0..~1), added as (1 - F1) * amp. */
function worleyOctave(out, N, p, seed, key, amp) {
  const px = new Float32Array(p * p), py = new Float32Array(p * p);
  for (let j = 0; j < p; j++) for (let i = 0; i < p; i++) {
    px[j * p + i] = hash32(seed, key, i, j, 0) / 4294967296;
    py[j * p + i] = hash32(seed, key, i, j, 1) / 4294967296;
  }
  const k = p / N;
  for (let y = 0; y < N; y++) {
    const fy = (y + 0.5) * k, j0 = Math.floor(fy), ty = fy - j0;
    for (let x = 0; x < N; x++) {
      const fx = (x + 0.5) * k, i0 = Math.floor(fx), tx = fx - i0;
      let d2 = 9;
      for (let dj = -1; dj <= 1; dj++) {
        const jj = (((j0 + dj) % p) + p) % p;
        for (let di = -1; di <= 1; di++) {
          const ii = (((i0 + di) % p) + p) % p, c = jj * p + ii;
          const ex = di + px[c] - tx, ey = dj + py[c] - ty;
          const e = ex * ex + ey * ey;
          if (e < d2) d2 = e;
        }
      }
      out[y * N + x] += (1 - Math.min(Math.sqrt(d2), 1)) * amp;
    }
  }
}

function normalise(a) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < a.length; i++) { const v = a[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
  const s = hi > lo ? 1 / (hi - lo) : 0;
  for (let i = 0; i < a.length; i++) a[i] = fromHalf(toHalf((a[i] - lo) * s));
  return a;
}

/** Map A, cumuliform: Perlin fbm (periods 4..32) and inverted Worley octaves (6, 12, 24), 0..1. */
export function cumuliformMap(N, seed) {
  const perlin = new Float32Array(N * N), worley = new Float32Array(N * N);
  [[4, 1], [8, 0.5], [16, 0.25], [32, 0.125]].forEach(([p, a], o) => perlinOctave(perlin, N, p, seed, `pa${o}`, a));
  [[6, 0.625], [12, 0.25], [24, 0.125]].forEach(([p, a], o) => worleyOctave(worley, N, p, seed, `wa${o}`, a));
  const out = new Float32Array(N * N);
  // Perlin-Worley (Schneider and Vos): the Perlin field remapped into the Worley billows' range
  for (let i = 0; i < out.length; i++) {
    const pn = perlin[i] * 0.5 + 0.5, w = worley[i];
    out[i] = 0.55 * pn + 0.45 * w * (0.6 + 0.4 * pn);
  }
  return normalise(out);
}

/** Map B, stratiform: smooth Perlin fbm (periods 3..96), 0..1. */
export function stratiformMap(N, seed) {
  const out = new Float32Array(N * N);
  [[3, 1], [6, 0.55], [12, 0.3], [24, 0.17], [48, 0.09], [96, 0.05]].forEach(([p, a], o) => perlinOctave(out, N, p, seed, `pb${o}`, a));
  return normalise(out);
}

/** Bilinear sample of a periodic N x N map at map coordinates (u, v) in tiles (1 = one tile), texel centres at (i + 0.5) / N. */
export function sampleMap(map, N, u, v) {
  const x = u * N - 0.5, y = v * N - 0.5;
  const x0 = Math.floor(x), y0 = Math.floor(y), tx = x - x0, ty = y - y0;
  const i0 = ((x0 % N) + N) % N, i1 = (i0 + 1) % N, j0 = ((y0 % N) + N) % N, j1 = (j0 + 1) % N;
  const a = map[j0 * N + i0], b = map[j0 * N + i1], c = map[j1 * N + i0], d = map[j1 * N + i1];
  return (a + (b - a) * tx) + ((c + (d - c) * tx) - (a + (b - a) * tx)) * ty;
}

/** The two maps interleaved as half floats (RG, row 0 first), for a HalfFloatType DataTexture. */
export function packMaps(a, b) {
  const out = new Uint16Array(a.length * 2);
  for (let i = 0; i < a.length; i++) { out[i * 2] = toHalf(a[i]); out[i * 2 + 1] = toHalf(b[i]); }
  return out;
}

/**
 * Tileable 3D detail noise for the Ultra renderer (T6.4): inverted Worley F1 in three octaves (4, 8 and 16 cells
 * across), N x N x N, 0..255. Made on the CPU (in the worker), so it is the same on both backends.
 */
export function detailNoise3D(N, seed) {
  const out = new Float32Array(N * N * N);
  for (const [p, amp, key] of [[4, 0.55, 'w3a'], [8, 0.3, 'w3b'], [16, 0.15, 'w3c']]) {
    const fx = new Float32Array(p * p * p), fy = new Float32Array(p * p * p), fz = new Float32Array(p * p * p);
    for (let i = 0; i < p * p * p; i++) { fx[i] = hash32(seed, key, i, 0) / 4294967296; fy[i] = hash32(seed, key, i, 1) / 4294967296; fz[i] = hash32(seed, key, i, 2) / 4294967296; }
    const k = p / N;
    for (let z = 0; z < N; z++) {
      const pz = (z + 0.5) * k, kz = Math.floor(pz), tz = pz - kz;
      for (let y = 0; y < N; y++) {
        const py = (y + 0.5) * k, ky = Math.floor(py), ty = py - ky;
        for (let x = 0; x < N; x++) {
          const px = (x + 0.5) * k, kx = Math.floor(px), tx = px - kx;
          let d2 = 9;
          for (let dz = -1; dz <= 1; dz++) {
            const cz = (((kz + dz) % p) + p) % p;
            for (let dy = -1; dy <= 1; dy++) {
              const cy = (((ky + dy) % p) + p) % p;
              for (let dx = -1; dx <= 1; dx++) {
                const c = (cz * p + cy) * p + ((((kx + dx) % p) + p) % p);
                const ex = dx + fx[c] - tx, ey = dy + fy[c] - ty, ez = dz + fz[c] - tz;
                const e = ex * ex + ey * ey + ez * ez;
                if (e < d2) d2 = e;
              }
            }
          }
          out[(z * N + y) * N + x] += (1 - Math.min(Math.sqrt(d2), 1)) * amp;
        }
      }
    }
  }
  let lo = Infinity, hi = -Infinity;
  for (const v of out) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = Math.round(((out[i] - lo) / (hi - lo)) * 255);
  return bytes;
}
