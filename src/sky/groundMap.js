// The ground's night emission at a fine grain (plan 01, T4.4; phase 4's second pass, "the look from the air").
//
// The night-lights grid gives each 500 m cell its upward emission; this puts that emission where the light falls inside
// the cell. Street lamps' light goes to the lamps themselves (Drive's lamp product, every street lamp of the city, where
// a city has one) and the rest to paved ground, told from roofs, desert and vegetation by the aerial photo
// (detailPattern: paving is mid to dark grey and unsaturated, roofs are the brightest pixels, desert and plants the most
// saturated). Each cell's total is kept: the map's mean over a cell is the grid's value there, so seen from far away
// (the map's mipmaps average it) the ground has the luminance the satellite measured, and close up the light lies on
// the streets and lots, roofs and desert dark. Pure: no three.js, no DOM (the bake runs in src/sky/groundMap.worker.js).

/** The pattern of a photo colour (linear rgb), before the per-cell normalisation: paved surfaces high, the rest low. */
export function detailPattern(r, g, b) {
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b, mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const sat = mx > 1e-4 ? (mx - mn) / mx : 0;
  const ss = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  return (0.08 + ss(0.01, 0.06, y) * (1 - 0.6 * ss(0.25, 0.55, y)) * (1 - 0.85 * ss(0.12, 0.35, sat))) ** PATTERN_POWER;
}
/** Contrast of the pattern: a city's light from above lies in its lit streets and lots, dark between them. */
export const PATTERN_POWER = 3;
/** Street lamps' light is spread over this radius about each lamp (a pool under a 10 m mount), metres (Gaussian sigma). */
export const LAMP_POOL_SIGMA_M = 18;
/** Share of a cell's street-lamp light kept as an even floor (lamps the product misses, light the pools spill). */
export const STREET_FLOOR = 0.02;
/** The rest of the light lies on paved ground near lit streets: the lamps' light smoothed over this (m, sigma)... */
export const REST_NEAR_M = 30;
/** ...plus this floor, relative to the city's mean lamp light (lots and yards away from the street lamps). */
export const REST_LIT_FLOOR = 0.05;

const SRGB = new Float32Array(256);
for (let i = 0; i < 256; i++) { const x = i / 255; SRGB[i] = x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }

/**
 * Bake the map. `em`: the emission grid ({ x0, y0, step, nx, ny, street: { a }, rest: { a } }, local metres, row 0
 * south). `box`: [x0, y0, size] of the map (local metres, south-west corner), `n` texels a side, row 0 south.
 * `photo`: { data (RGBA bytes, n x n, row 0 NORTH as a canvas holds it) } covering the box, or null. `lamps`: { x, y,
 * lumens } typed arrays (local metres) or null. Returns Float32Array(n * n * 2): street, rest (cd/m2 at full emission,
 * the grid's i(0) units).
 */
export function bakeGroundMap({ em, box, n, photo = null, lamps = null }) {
  const [bx, by, size] = box, texel = size / n, N = n * n;
  // the photo's pattern per texel (1 where there is no photo)
  const P = new Float32Array(N).fill(1);
  if (photo) {
    const d = photo.data;
    for (let j = 0; j < n; j++) {
      const src = (n - 1 - j) * n; // canvas rows run north to south
      for (let i = 0; i < n; i++) {
        const o = (src + i) * 4;
        if (d[o + 3] < 8) continue; // outside the photo
        P[j * n + i] = detailPattern(SRGB[d[o]], SRGB[d[o + 1]], SRGB[d[o + 2]]);
      }
    }
  }
  // the street lamps' light: each lamp's lumens splatted bilinearly, then a Gaussian of LAMP_POOL_SIGMA_M
  let S = P;
  if (lamps) {
    const A = new Float32Array(N);
    for (let k = 0; k < lamps.x.length; k++) {
      const fx = (lamps.x[k] - bx) / texel - 0.5, fy = (lamps.y[k] - by) / texel - 0.5;
      const i0 = Math.floor(fx), j0 = Math.floor(fy);
      if (i0 < 0 || j0 < 0 || i0 >= n - 1 || j0 >= n - 1) continue;
      const ax = fx - i0, ay = fy - j0, lm = lamps.lumens[k];
      A[j0 * n + i0] += lm * (1 - ax) * (1 - ay); A[j0 * n + i0 + 1] += lm * ax * (1 - ay);
      A[(j0 + 1) * n + i0] += lm * (1 - ax) * ay; A[(j0 + 1) * n + i0 + 1] += lm * ax * ay;
    }
    S = blur(A, n, LAMP_POOL_SIGMA_M / texel);
  }
  // per texel: the grid's value interpolated (no 500 m steps), times the share, normalised so each cell keeps its total
  const out = new Float32Array(N * 2);
  const lin = (a, x, y) => {
    const fx = (x - em.x0) / em.step - 0.5, fy = (y - em.y0) / em.step - 0.5;
    const i0 = Math.max(0, Math.min(em.nx - 2, Math.floor(fx))), j0 = Math.max(0, Math.min(em.ny - 2, Math.floor(fy)));
    const ax = Math.min(1, Math.max(0, fx - i0)), ay = Math.min(1, Math.max(0, fy - j0));
    const at = (i, j) => a[j * em.nx + i];
    return (at(i0, j0) * (1 - ax) + at(i0 + 1, j0) * ax) * (1 - ay) + (at(i0, j0 + 1) * (1 - ax) + at(i0 + 1, j0 + 1) * ax) * ay;
  };
  const cellOf = new Int32Array(N);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = bx + (i + 0.5) * texel, y = by + (j + 0.5) * texel;
    const ci = Math.floor((x - em.x0) / em.step), cj = Math.floor((y - em.y0) / em.step);
    cellOf[j * n + i] = ci < 0 || cj < 0 || ci >= em.nx || cj >= em.ny ? -1 : cj * em.nx + ci;
  }
  // the rest: paved ground (the photo) where the city is lit, its lamps' light smoothed over a block (REST_NEAR_M); with
  // no lamp product, the photo alone
  let R = P;
  if (lamps) {
    const near = blur(S, n, REST_NEAR_M / texel);
    let m = 0; for (let t = 0; t < N; t++) m += near[t];
    m = m / N || 1;
    R = new Float32Array(N);
    for (let t = 0; t < N; t++) R[t] = P[t] * (REST_LIT_FLOOR + near[t] / m);
  }
  for (const [c, a, W, floor] of [[0, em.street.a, S, lamps ? STREET_FLOOR : 0], [1, em.rest.a, R, 0]]) {
    const raw = new Float32Array(N), cnt = new Float64Array(em.nx * em.ny), sumW = new Float64Array(em.nx * em.ny), sumR = new Float64Array(em.nx * em.ny);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const t = j * n + i, cell = cellOf[t];
      if (cell < 0) continue;
      const base = lin(a, bx + (i + 0.5) * texel, by + (j + 0.5) * texel);
      raw[t] = base;
      cnt[cell]++; sumW[cell] += base * W[t]; sumR[cell] += base;
    }
    for (let t = 0; t < N; t++) {
      const cell = cellOf[t];
      if (cell < 0) continue;
      const total = a[cell] * cnt[cell]; // what the cell must hold, in texels x cd/m2
      let v;
      if (sumW[cell] > 0 && total > 0) {
        // the share, with an even floor: (1 - floor) x total along W, floor x total along the interpolated base
        v = (1 - floor) * total * (raw[t] * W[t]) / sumW[cell] + (sumR[cell] > 0 ? floor * total * raw[t] / sumR[cell] : 0);
      } else v = sumR[cell] > 0 ? total * raw[t] / sumR[cell] : a[cell];
      out[t * 2 + c] = v;
    }
  }
  return out;
}

/** A separable Gaussian blur of an n x n field (sigma in texels; at least a little, so a lamp covers its texel). */
function blur(A, n, sigma) {
  const s = Math.max(sigma, 0.5), r = Math.ceil(3 * s), k = [];
  let ks = 0;
  for (let i = -r; i <= r; i++) { const w = Math.exp(-(i * i) / (2 * s * s)); k.push(w); ks += w; }
  for (let i = 0; i < k.length; i++) k[i] /= ks;
  const T = new Float32Array(n * n), B = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    let v = 0;
    for (let q = -r; q <= r; q++) { const ii = i + q; if (ii >= 0 && ii < n) v += A[j * n + ii] * k[q + r]; }
    T[j * n + i] = v;
  }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    let v = 0;
    for (let q = -r; q <= r; q++) { const jj = j + q; if (jj >= 0 && jj < n) v += T[jj * n + i] * k[q + r]; }
    B[j * n + i] = v;
  }
  return B;
}

/**
 * The map's box: a square of `size` metres about the emission-weighted centre of the grid's brightest cells (those
 * above 2 % of the brightest), so the city's lit area gets the texels.
 */
export function mapBox(em, size) {
  let sx = 0, sy = 0, sw = 0, mx = 0;
  const tot = (k) => em.street.a[k] + em.rest.a[k];
  for (let k = 0; k < em.nx * em.ny; k++) mx = Math.max(mx, tot(k));
  for (let j = 0; j < em.ny; j++) for (let i = 0; i < em.nx; i++) {
    const w = tot(j * em.nx + i);
    if (w < 0.02 * mx) continue;
    sx += w * (em.x0 + (i + 0.5) * em.step); sy += w * (em.y0 + (j + 0.5) * em.step); sw += w;
  }
  const cx = sw ? sx / sw : 0, cy = sw ? sy / sw : 0;
  // aligned to the grid's cells, so the map's cells are whole
  const x0 = Math.round((cx - size / 2 - em.x0) / em.step) * em.step + em.x0, y0 = Math.round((cy - size / 2 - em.y0) / em.step) * em.step + em.y0;
  return [x0, y0, size];
}
