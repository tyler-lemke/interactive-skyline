// Sky glow on the CPU (plan 01, section 7.8; task T4.6): the model the app runs, in plain JavaScript so it runs in a
// worker, in Node for the tests, and the same everywhere (scripts/calibrate_skyglow.py is its NumPy port; the two are
// held together by tests/fixtures/skyglow-twin.json). Pure: no three.js, no DOM.
//
//   1. Emission. The ground's upward light per 500 m cell from the night-lights grid (src/sky/nightlights.js), split
//      with the street-lamp cells (T4.0) into street lamps (Garstang F = 0.02) and everything else (F from the cell's
//      off-nadir ratio). Garstang (1986): intensity per unit ground area toward zenith angle psi is
//        i(psi) = GLE (2G(1 - F) cos psi + 0.554 F psi^4) / 2pi = a cos psi + b psi^4   (cd/m2)
//      and the satellite's near-nadir radiance fixes a = i(0) = R / k. Street LED lumens are raised by the LED
//      correction (the satellite's band under-reports white LED light). The registry's building emitters (T4.5) are
//      points with a facade distribution: I(psi) = Ipk (sin psi + G pi / 2 cos psi), the second term their light
//      reflected by the ground around them.
//   2. The fluence volume: at each voxel the light arriving from every source (a Barnes-Hut gather over a pyramid of
//      the emission grid, exact sums for the point emitters): scalar illuminance E and the net flux vector F (lux),
//      each source weighted by its emission toward the voxel, inverse square distance, extinction along the path in
//      the layered atmosphere times the multiple-scattering factor (1 + gamma tau), and nothing from sources the
//      Earth's curvature hides. Three channels, so the switch-on states multiply without a rebuild: street lamps,
//      everything else, the registry's buildings.
//   3. Views. Light scattered toward a viewer along a ray: per metre beta_s(h) [|F| P(theta) + (E - |F|) / 4pi]
//      summed over molecules and aerosol (the flux treated as a beam along F, the rest as isotropic), times the
//      transmittance back to the viewer. The sky table (the dome, every direction from the camera) and the haze table
//      (the same light cumulated to sixteen distances, for the haze in front of a surface) come from it.
//
// Units: metres, lux, cd/m2. Heights are above the city's base ground (world y = 0); the Earth curves away below a
// straight ray as s^2 / 2R with R the refraction sphere's radius (src/core/earth.js).
import { EFFECTIVE_RADIUS } from '../core/earth.js';

export const GARSTANG = Object.freeze({ G: 0.15, F_STREET: 0.02, PSI4: 0.554 });
/** Lamp lumens to luminaire lumens (scripts/lib/nightlights_standin.py uses the same). */
export const LUMINAIRE_EFFICIENCY = 0.85;
export const CHANNELS = ['street', 'rest', 'buildings'];
const NC = 3; // channels
const STRIDE = 4 * NC; // per voxel: E, Fx, Fy, Fz for each channel
const FOUR_PI = 4 * Math.PI;

/** Garstang's direct-upward fraction for everything but street lamps, from the off-nadir ratio (nightlights.js). */
export const upwardFraction = (ratio) => Math.min(0.2, Math.max(0.05, 0.05 + 0.15 * (ratio - 1)));
/** i(0) in cd/m2 for upward emission `gle` (lm/m2) and fraction F. */
export const garstangI0 = (gle, F, G = GARSTANG.G) => (gle * 2 * G * (1 - F)) / (2 * Math.PI);
/** The psi^4 coefficient b for a Lambert coefficient a = i(0). */
export const psi4Coefficient = (a, F, G = GARSTANG.G) => (a * GARSTANG.PSI4 * F) / (2 * G * (1 - F));
/** Upward emission (lm/m2) for i(0). */
export const gleFromI0 = (a, F, G = GARSTANG.G) => (Math.PI * a) / (G * (1 - F));

// ------------------------------------------------------------------ the medium at 550 nm
/**
 * The scalar (550 nm) medium of src/sky/atmosphere/params.js's parameters, per metre. `baseAboveSeaM`: the city's
 * ground above sea level (molecules are laid out from sea level, aerosols from the ground).
 */
export function glowMedium(p) {
  const i = 1;
  return {
    ray: p.rayleighScattering[i] / 1000, rayH: p.rayleighScaleHeight * 1000, rayBase: Math.exp(-((p.bottomRadius - p.seaRadius) * 1000) / (p.rayleighScaleHeight * 1000)),
    mieSca: p.mieScattering[i] / 1000, mieExt: p.mieExtinction[i] / 1000, mieH: p.mieScaleHeight * 1000,
    bgSca: p.bgScattering[i] / 1000, bgExt: p.bgExtinction[i] / 1000, bgH: p.bgScaleHeight * 1000,
    ozone: 0, g: p.miePhaseG,
    // the aerosol layer's top and fade (decision 34 of the sky branch; m): its scale height may be negative (a layer
    // that grows toward its top, the day's aerosol left aloft after sunset), so it must end there
    mieTop: Number.isFinite(p.mieTop) && p.mieTop < 900 ? p.mieTop * 1000 : Infinity, mieFade: (p.mieTopFade ?? 1) * 1000,
  };
}

/** The aerosol layer's density at height h (m) above the ground, relative to the ground's (src/sky/atmosphere/cpu.js mieDensity). */
export function mieDensity(m, h) {
  if (!Number.isFinite(m.mieTop)) return Math.exp(-h / m.mieH);
  const t = Math.min(1, Math.max(0, (h - (m.mieTop - m.mieFade)) / m.mieFade)), s = 1 - t * t * (3 - 2 * t);
  return Math.exp(-Math.min(h, m.mieTop) / m.mieH) * s * s;
}
/** Where an optical depth takes the layer to end: its top less half the fade (a sharp edge in place of the fade). */
const mieEdge = (m) => (Number.isFinite(m.mieTop) ? m.mieTop - m.mieFade / 2 : Infinity);

/** The vertical optical depth from the ground to space (550 nm). */
export const verticalDepth = (m) => m.ray * m.rayBase * m.rayH + m.mieExt * m.mieH * (1 - Math.exp(-mieEdge(m) / m.mieH)) + m.bgExt * m.bgH;

/** e^(-dh/H) average over a segment, H (1 - e^(-dh/H)) / dh, robust at dh -> 0 */
const layerMean = (dh, H) => {
  const x = dh / H;
  return Math.abs(x) < 1e-4 ? 1 - x / 2 : (1 - Math.exp(-x)) / x;
};
/** Optical depth of a straight segment of length `len` from height h0 to h1 (above the ground). */
export function slantDepth(m, h0, h1, len) {
  const lo = Math.max(0, Math.min(h0, h1)), dh = Math.abs(h1 - h0);
  // the aerosol layer up to its edge only (the share of the segment below it)
  const edge = mieEdge(m);
  let mie = 0;
  if (lo < edge) {
    const hi = lo + dh, top = Math.min(hi, edge), share = dh > 0 ? (top - lo) / dh : 1;
    mie = m.mieExt * Math.exp(-lo / m.mieH) * layerMean(top - lo, m.mieH) * share;
  }
  return len * (m.ray * m.rayBase * Math.exp(-lo / m.rayH) * layerMean(dh, m.rayH) + mie + m.bgExt * Math.exp(-lo / m.bgH) * layerMean(dh, m.bgH));
}

export const rayleighPhase = (c) => (3 / (16 * Math.PI)) * (1 + c * c);
export const miePhase = (c, g) => {
  const g2 = g * g;
  return ((3 / (8 * Math.PI)) * (1 - g2) * (1 + c * c)) / ((2 + g2) * Math.pow(Math.max(1 + g2 - 2 * g * c, 1e-6), 1.5));
};

// ------------------------------------------------------------------ 1. emission
/**
 * The emission grid. `grid`: { x0, y0, step, nx, ny } (local metres, row 0 = south; world z = -y). `radiance`: the
 * base radiance (nW cm-2 sr-1), `ratio`: the off-nadir ratio, `lamps`: { sodium, led, other } lamp lumens per cell
 * (Float32Arrays on the same grid) or null, `k`: nW cm-2 sr-1 per cd/m2, `ledFactor`: the LED correction.
 * Returns per cell the Lambert and psi^4 coefficients (cd/m2) of each channel, and the emitted lumens.
 */
export function buildEmission({ grid, radiance, ratio = null, lamps = null, k, ledFactor = 1 }) {
  const n = grid.nx * grid.ny, area = grid.step * grid.step;
  const out = { ...grid, street: { a: new Float32Array(n), b: new Float32Array(n) }, rest: { a: new Float32Array(n), b: new Float32Array(n) },
    streetLm: 0, restLm: 0, ledExtraLm: 0 };
  const { G, F_STREET } = GARSTANG;
  for (let i = 0; i < n; i++) {
    const seen = lamps ? (lamps.sodium[i] + lamps.led[i] + lamps.other[i]) * LUMINAIRE_EFFICIENCY : 0;
    const led = lamps ? lamps.led[i] * LUMINAIRE_EFFICIENCY : 0;
    const base = Math.max(0, radiance[i]) / k;
    // what the satellite saw of the street lamps, never more than the cell's whole light
    const streetSeen = Math.min(garstangI0(seen / area, F_STREET), base);
    const scale = seen > 0 ? streetSeen / garstangI0(seen / area, F_STREET) : 0;
    const streetA = streetSeen + garstangI0(((ledFactor - 1) * led * scale) / area, F_STREET);
    const F = upwardFraction(ratio ? ratio[i] : 1);
    const restA = base - streetSeen;
    out.street.a[i] = streetA; out.street.b[i] = psi4Coefficient(streetA, F_STREET);
    out.rest.a[i] = restA; out.rest.b[i] = psi4Coefficient(restA, F);
    out.streetLm += gleFromI0(streetA, F_STREET, G) * area;
    out.restLm += gleFromI0(restA, F, G) * area;
    out.ledExtraLm += gleFromI0(garstangI0(((ledFactor - 1) * led * scale) / area, F_STREET), F_STREET) * area;
  }
  return out;
}

/** Peak intensity (cd) of a facade emitter from the luminous flux of its lit facades (one side, Lambertian). */
export const facadePeakCd = (lumens) => lumens / (Math.PI * Math.PI);
/** A facade emitter's intensity toward zenith angle psi (rad, 0 up), including its light reflected by the ground. */
export function facadeIntensity(Ipk, cosPsi) {
  const s = Math.sqrt(Math.max(0, 1 - cosPsi * cosPsi));
  return Ipk * (s + (cosPsi > 0 ? ((GARSTANG.G * Math.PI) / 2) * cosPsi : 0));
}
/** Its near-nadir intensity per unit area spread over a Gaussian of `sigmaM` (the satellite's share, cd/m2 at r). */
export const facadeNadirShare = (Ipk, r, sigmaM = 350) => (facadeIntensity(Ipk, 1) * Math.exp(-(r * r) / (2 * sigmaM * sigmaM))) / (2 * Math.PI * sigmaM * sigmaM);

// ------------------------------------------------------------------ 2. the fluence volume
/** The volume's layout: a square of half-size `halfM` around the city's origin, warped so cells are small near it. */
export function volumeSpec({ n = 64, levels = 16, halfM = 100000, topM = 20000 } = {}) {
  return { n, levels, halfM, topM };
}
/** Texel coordinate (0..1) of a horizontal world coordinate, and back. x = half u|u|, u in -1..1. */
export const warpToU = (x, half) => 0.5 + 0.5 * Math.sign(x) * Math.sqrt(Math.min(Math.abs(x) / half, 1));
export const uToWarp = (t, half) => { const u = t * 2 - 1; return half * u * Math.abs(u); };
/** Height: h = top w^2. */
export const heightToW = (h, top) => Math.sqrt(Math.min(Math.max(h, 0) / top, 1));
export const wToHeight = (w, top) => top * w * w;

/** A pyramid over the emission grid for the Barnes-Hut gather: per level, sums of a and b x area per channel and the emission-weighted centroid. */
function buildPyramid(em) {
  const levels = [];
  const area = em.step * em.step;
  let nx = em.nx, ny = em.ny;
  const base = { nx, ny, size: em.step, sa: new Float64Array(nx * ny), sb: new Float64Array(nx * ny), ra: new Float64Array(nx * ny), rb: new Float64Array(nx * ny),
    cx: new Float64Array(nx * ny), cz: new Float64Array(nx * ny), w: new Float64Array(nx * ny) };
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const c = j * nx + i;
      base.sa[c] = em.street.a[c] * area; base.sb[c] = em.street.b[c] * area;
      base.ra[c] = em.rest.a[c] * area; base.rb[c] = em.rest.b[c] * area;
      base.cx[c] = em.x0 + (i + 0.5) * em.step;
      base.cz[c] = -(em.y0 + (j + 0.5) * em.step);
      base.w[c] = base.sa[c] + base.ra[c];
    }
  }
  levels.push(base);
  while (nx > 1 || ny > 1) {
    const px = levels[levels.length - 1];
    const qx = Math.ceil(nx / 2), qy = Math.ceil(ny / 2);
    const L = { nx: qx, ny: qy, size: px.size * 2, sa: new Float64Array(qx * qy), sb: new Float64Array(qx * qy), ra: new Float64Array(qx * qy), rb: new Float64Array(qx * qy),
      cx: new Float64Array(qx * qy), cz: new Float64Array(qx * qy), w: new Float64Array(qx * qy) };
    for (let j = 0; j < qy; j++) {
      for (let i = 0; i < qx; i++) {
        const c = j * qx + i;
        let w = 0, x = 0, z = 0;
        for (let dj = 0; dj < 2; dj++) {
          for (let di = 0; di < 2; di++) {
            const ci = 2 * i + di, cj = 2 * j + dj;
            if (ci >= nx || cj >= ny) continue;
            const p = cj * nx + ci;
            L.sa[c] += px.sa[p]; L.sb[c] += px.sb[p]; L.ra[c] += px.ra[p]; L.rb[c] += px.rb[p];
            const pw = px.w[p] + 1e-12; // a tiny weight keeps the centroid inside an empty node
            w += pw; x += px.cx[p] * pw; z += px.cz[p] * pw;
          }
        }
        L.w[c] = w; L.cx[c] = x / w; L.cz[c] = z / w;
      }
    }
    levels.push(L);
    nx = qx; ny = qy;
  }
  return levels;
}

/**
 * The light from one ground source of Lambert and psi^4 sums (cd) at (cx, 0, cz), arriving at (px, h, pz): adds E and
 * F to `acc` at `o` (channel offset). Returns nothing; skips sources below the horizon of the voxel.
 */
function addGround(acc, o, sa, sb, cx, cz, px, h, pz, m, gamma) {
  const dx = px - cx, dz = pz - cz;
  const s2 = dx * dx + dz * dz;
  const he = h - s2 / (2 * EFFECTIVE_RADIUS);
  if (he <= 0) return;
  const r2 = s2 + he * he, r = Math.sqrt(r2);
  const c = he / r;
  const psi = Math.acos(c), p2 = psi * psi;
  const I = sa * c + sb * p2 * p2;
  if (I <= 0) return;
  const tau = slantDepth(m, 0, he, r);
  const E = (I * Math.exp(-tau) * (1 + gamma * tau)) / r2;
  acc[o] += E; acc[o + 1] += (E * dx) / r; acc[o + 2] += (E * he) / r; acc[o + 3] += (E * dz) / r;
}

/** The softening length of a facade emitter (m). */
export const EMITTER_SOFT_M = 150;
/** One facade emitter's light at a voxel (its own height `ey` above the ground). */
function addEmitter(acc, o, Ipk, upCd, ex, ey, ez, px, h, pz, m, gamma, sign = 1) {
  const dx = px - ex, dz = pz - ez;
  const s2 = dx * dx + dz * dz;
  const dh = h - ey - s2 / (2 * EFFECTIVE_RADIUS);
  // a building's light leaves a facade some hundred metres across, not a point: softened over EMITTER_SOFT_M, so a
  // voxel beside a tower does not take a 1/r^2 spike (it put the zenith 1.6 km east of the Strip 2.5 times too bright)
  const r2 = s2 + dh * dh + EMITTER_SOFT_M * EMITTER_SOFT_M, r = Math.sqrt(r2);
  if (h - s2 / (2 * EFFECTIVE_RADIUS) <= 0) return;
  const c = dh / r;
  const I = facadeIntensity(Ipk, c) + (c > 0 ? upCd * c : 0);
  const tau = slantDepth(m, ey, ey + dh, r);
  const E = (sign * I * Math.exp(-tau) * (1 + gamma * tau)) / r2;
  acc[o] += E; acc[o + 1] += (E * dx) / r; acc[o + 2] += (E * dh) / r; acc[o + 3] += (E * dz) / r;
}

/** Barnes-Hut opening criterion: a node nearer than KAPPA times its size is opened. */
export const KAPPA = 3;

/** The ground's light at one point: { E, F } per channel (street, rest), into `acc` (8 numbers). */
function gatherGround(acc, pyr, px, h, pz, m, gamma) {
  const top = pyr.length - 1;
  const stack = [top, 0];
  while (stack.length) {
    const c = stack.pop(), lvl = stack.pop();
    const L = pyr[lvl];
    if (L.sa[c] + L.ra[c] <= 0 && L.sb[c] + L.rb[c] <= 0) continue;
    const dx = px - L.cx[c], dz = pz - L.cz[c];
    const d2 = dx * dx + dz * dz + h * h;
    if (lvl > 0 && d2 < (KAPPA * L.size) ** 2) {
      const F = pyr[lvl - 1], j = Math.floor(c / L.nx), i = c - j * L.nx;
      for (let dj = 0; dj < 2; dj++) {
        for (let di = 0; di < 2; di++) {
          const ci = 2 * i + di, cj = 2 * j + dj;
          if (ci < F.nx && cj < F.ny) stack.push(lvl - 1, cj * F.nx + ci);
        }
      }
      continue;
    }
    addGround(acc, 0, L.sa[c], L.sb[c], L.cx[c], L.cz[c], px, h, pz, m, gamma);
    addGround(acc, 4, L.ra[c], L.rb[c], L.cx[c], L.cz[c], px, h, pz, m, gamma);
  }
}

/** World position of voxel (i, j, l). */
export function voxelPosition(spec, i, j, l) {
  return [uToWarp((i + 0.5) / spec.n, spec.halfM), wToHeight((l + 0.5) / spec.levels, spec.topM), uToWarp((j + 0.5) / spec.n, spec.halfM)];
}

/**
 * The fluence volume of the ground channels (street, rest): Float64Array of n * n * levels * 12 (E, Fx, Fy, Fz per
 * channel; the buildings channel left at zero), voxel (i, j, l) at ((l * n + j) * n + i) * 12; i along x, j along z.
 */
export function buildVolume(em, spec, m, { gamma = 0, out = null } = {}) {
  const { n, levels } = spec;
  // doubles: emitters are added and removed many times over a session (hide, move, undo) and must leave no residue
  const vol = out || new Float64Array(n * n * levels * STRIDE);
  const pyr = buildPyramid(em);
  const acc = new Float64Array(8);
  for (let l = 0; l < levels; l++) {
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const [px, h, pz] = voxelPosition(spec, i, j, l);
        acc.fill(0);
        gatherGround(acc, pyr, px, h, pz, m, gamma);
        const o = ((l * n + j) * n + i) * STRIDE;
        for (let q = 0; q < 8; q++) vol[o + q] = acc[q];
      }
    }
  }
  return vol;
}

/**
 * Add (sign 1) or remove (sign -1) facade emitters' light in the buildings channel of `vol`. `emitters`:
 * [{ position: [x, y, z] (world), intensityCd (the facade peak), upCd (lit faces looking up, Lambertian) }].
 */
export function addEmittersToVolume(vol, spec, m, emitters, { gamma = 0, sign = 1 } = {}) {
  const { n, levels } = spec;
  const acc = new Float64Array(4);
  for (let l = 0; l < levels; l++) {
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const [px, h, pz] = voxelPosition(spec, i, j, l);
        acc.fill(0);
        for (const e of emitters) addEmitter(acc, 0, e.intensityCd, e.upCd || 0, e.position[0], Math.max(e.position[1], 0), e.position[2], px, h, pz, m, gamma, sign);
        const o = ((l * n + j) * n + i) * STRIDE + 8;
        for (let q = 0; q < 4; q++) vol[o + q] += acc[q];
      }
    }
  }
  return vol;
}

/** Trilinear sample of the volume at a world point: 12 numbers into `out` (zero outside). */
export function sampleVolume(vol, spec, x, y, z, out) {
  out.fill(0);
  if (y < 0 || y > spec.topM || Math.abs(x) > spec.halfM || Math.abs(z) > spec.halfM) return out;
  const { n, levels } = spec;
  const fi = warpToU(x, spec.halfM) * n - 0.5, fj = warpToU(z, spec.halfM) * n - 0.5, fl = heightToW(y, spec.topM) * levels - 0.5;
  const i0 = Math.max(0, Math.min(n - 2, Math.floor(fi))), j0 = Math.max(0, Math.min(n - 2, Math.floor(fj))), l0 = Math.max(0, Math.min(levels - 2, Math.floor(fl)));
  const ax = Math.min(1, Math.max(0, fi - i0)), az = Math.min(1, Math.max(0, fj - j0)), al = Math.min(1, Math.max(0, fl - l0));
  for (let c = 0; c < 8; c++) {
    const di = c & 1, dj = (c >> 1) & 1, dl = (c >> 2) & 1;
    const w = (di ? ax : 1 - ax) * (dj ? az : 1 - az) * (dl ? al : 1 - al);
    if (w === 0) continue;
    const o = (((l0 + dl) * n + (j0 + dj)) * n + (i0 + di)) * STRIDE;
    for (let q = 0; q < STRIDE; q++) out[q] += w * vol[o + q];
  }
  return out;
}

// ------------------------------------------------------------------ 3. views
/**
 * The phase functions convolved with the light arriving at a point (tables, per aerosol g). The light is taken as a
 * one-sided lobe about its net flux F with the flux's mean cosine gIn = |F| / E: a cosine-power lobe
 * f ~ max(cos, 0)^n with (n + 1) / (n + 2) = gIn (n from -1, light skimming in from the horizon all around, through
 * 0, the uniform hemisphere, upward). One-sided, because a city's light arrives from below and around, never from above: a two-sided
 * lobe (Henyey-Greenstein) leaked light upward that the aerosol's forward peak then threw down at the viewer, 3.8 times
 * the direct sums over the city. Each table holds, for gIn and the cosine between F and the direction toward the
 * viewer, the lobe-averaged phase (per steradian): molecules (Rayleigh) and aerosol (Cornette-Shanks).
 */
const PT = { g: 17, mu: 33, th: 96, ph: 24 };
const phaseTables = new Map();
function lobeWeights(gIn, cosT) {
  // a weight per incoming polar angle cosine (about F), before normalisation: cos^n on the hemisphere about F, with
  // n from -1 (light skimming in from all around the horizon, mean cosine 0) through 0 (uniform, 0.5) upward
  const n = (2 * Math.max(gIn, 0.01) - 1) / Math.max(1 - gIn, 1e-3);
  return cosT > 0 ? Math.pow(cosT, n) : 0;
}
/** Whether the phase table for `g` is made (on this thread). */
export function hasPhaseTable(g) { return phaseTables.has(g.toFixed(4)); }
/** A phase table made elsewhere (the sky glow's worker: the night's eighth pass), { ray, mie } in phaseTable's layout. */
export function seedPhaseTable(g, t) { if (t && t.ray && t.mie) phaseTables.set(g.toFixed(4), { ray: Float32Array.from(t.ray), mie: Float32Array.from(t.mie) }); }
export function phaseTable(g) {
  const key = g.toFixed(4);
  if (phaseTables.has(key)) return phaseTables.get(key);
  const ray = new Float32Array(PT.g * PT.mu), mie = new Float32Array(PT.g * PT.mu);
  for (let a = 0; a < PT.g; a++) {
    const gIn = Math.min(a / (PT.g - 1), 0.995);
    // the lobe's directions and weights, in F's frame (F = z)
    const dirs = [];
    let wsum = 0;
    for (let i = 0; i < PT.th; i++) {
      const ct = 1 - (2 * (i + 0.5)) / PT.th, st = Math.sqrt(1 - ct * ct);
      const w = lobeWeights(gIn, ct);
      if (w <= 0) continue;
      for (let j = 0; j < PT.ph; j++) { const p = (2 * Math.PI * (j + 0.5)) / PT.ph; dirs.push([st * Math.cos(p), st * Math.sin(p), ct, w]); wsum += w; }
    }
    for (let b = 0; b < PT.mu; b++) {
      const mu = -1 + (2 * b) / (PT.mu - 1), sv = Math.sqrt(Math.max(0, 1 - mu * mu));
      let r = 0, m = 0;
      for (const [x, , z, w] of dirs) { const c = x * sv + z * mu; r += w * rayleighPhase(c); m += w * miePhase(c, g); }
      ray[a * PT.mu + b] = r / wsum; mie[a * PT.mu + b] = m / wsum;
    }
  }
  const t = { ray, mie };
  phaseTables.set(key, t);
  return t;
}
function lookupPhase(t, gIn, mu) {
  const fa = Math.min(Math.max(gIn, 0), 1) * (PT.g - 1), fb = (Math.min(Math.max(mu, -1), 1) + 1) * 0.5 * (PT.mu - 1);
  const a0 = Math.min(Math.floor(fa), PT.g - 2), b0 = Math.min(Math.floor(fb), PT.mu - 2), ta = fa - a0, tb = fb - b0;
  const at = (arr, a, b) => arr[a * PT.mu + b];
  const bil = (arr) => (at(arr, a0, b0) * (1 - tb) + at(arr, a0, b0 + 1) * tb) * (1 - ta) + (at(arr, a0 + 1, b0) * (1 - tb) + at(arr, a0 + 1, b0 + 1) * tb) * ta;
  return [bil(t.ray), bil(t.mie)];
}

/** Light scattered toward -v per metre at height h from the 12 fluence numbers, per channel, into out[0..2]. */
function inscatter(f, h, vx, vy, vz, m, out) {
  const ray = m.ray * m.rayBase * Math.exp(-h / m.rayH);
  const mie = m.mieSca * mieDensity(m, h) + m.bgSca * Math.exp(-h / m.bgH);
  const t = m.phase || (m.phase = phaseTable(m.g));
  for (let c = 0; c < NC; c++) {
    const o = 4 * c, E = f[o];
    if (E <= 0) { out[c] = 0; continue; }
    const Fl = Math.hypot(f[o + 1], f[o + 2], f[o + 3]);
    const mu = Fl > 0 ? -(f[o + 1] * vx + f[o + 2] * vy + f[o + 3] * vz) / Fl : 0;
    const [pr, pm] = lookupPhase(t, Fl / E, mu);
    out[c] = E * (ray * pr + mie * pm);
  }
  return out;
}

/** Where a ray from `p` along `v` leaves the volume's box (or meets the ground, curving away): [t0, t1] or null. */
function rayExtent(spec, p, v, maxM) {
  let t0 = 0, t1 = maxM;
  const lo = [-spec.halfM, -1e9, -spec.halfM], hi = [spec.halfM, spec.topM, spec.halfM];
  for (let a = 0; a < 3; a += 2) {
    if (Math.abs(v[a]) < 1e-12) { if (p[a] < lo[a] || p[a] > hi[a]) return null; continue; }
    let ta = (lo[a] - p[a]) / v[a], tb = (hi[a] - p[a]) / v[a];
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
  }
  // the top, on the curved Earth: h(t) = py + t vy - t^2 (1 - vy^2) / 2R (the ground falls away)
  const k = (1 - v[1] * v[1]) / (2 * EFFECTIVE_RADIUS);
  const hAt = (t) => p[1] + t * v[1] - t * t * k;
  // leaving through the top: solve h(t) = top for the first t past t0 (only possible while rising)
  const disc = v[1] * v[1] - 4 * k * (spec.topM - p[1]);
  if (p[1] >= spec.topM) {
    if (v[1] >= 0 && hAt(t0) >= spec.topM) return null;
  }
  if (disc >= 0 && k > 0) {
    const tTop = (v[1] - Math.sqrt(disc)) / (2 * k);
    if (tTop > t0 && p[1] < spec.topM) t1 = Math.min(t1, tTop);
  } else if (k === 0 && v[1] > 0) t1 = Math.min(t1, (spec.topM - p[1]) / v[1]);
  // meeting the ground: h(t) = 0
  const disc0 = v[1] * v[1] + 4 * k * p[1];
  if (k > 0) {
    const tg = (v[1] + Math.sqrt(Math.max(disc0, 0))) / (2 * k);
    if (tg > 0) t1 = Math.min(t1, tg);
  } else if (v[1] < 0) t1 = Math.min(t1, -p[1] / v[1]);
  return t1 > t0 ? [t0, t1] : null;
}

export const MARCH_SAMPLES = 48;
const tmpF = new Float64Array(STRIDE), tmpS = new Float64Array(NC);

/**
 * March a ray from world point `p` along unit `v`: the artificial luminance per channel (cd/m2, at full emission and
 * switch-on), into `out` (3 numbers). `cumulate`: optional { distances: [m...], into: Float32Array(distances.length * 3) }
 * receives the luminance gathered up to each distance (the haze table).
 */
export function marchRay(vol, spec, m, p, v, out, { maxM = 400000, samples = MARCH_SAMPLES, cumulate = null } = {}) {
  out[0] = out[1] = out[2] = 0;
  const ext = rayExtent(spec, p, v, maxM);
  let k = 0;
  const dists = cumulate ? cumulate.distances : null;
  if (!ext) {
    if (cumulate) cumulate.into.fill(0);
    return out;
  }
  const [t0, t1] = ext;
  const kc = (1 - v[1] * v[1]) / (2 * EFFECTIVE_RADIUS);
  // optical depth from the viewer to t0 (outside the box the air still dims the light)
  let tau = t0 > 0 ? slantDepth(m, Math.max(p[1], 0), Math.max(p[1] + t0 * v[1] - t0 * t0 * kc, 0), t0) : 0;
  let prevT = t0, prevH = Math.max(p[1] + t0 * v[1] - t0 * t0 * kc, 0);
  // quadratic spacing from the near end: the light is densest near the ground and near the viewer
  for (let s = 0; s < samples; s++) {
    const a = s / samples, b = (s + 1) / samples;
    const ta = t0 + (t1 - t0) * a * a, tb = t0 + (t1 - t0) * b * b;
    const t = 0.5 * (ta + tb), dt = tb - ta;
    const x = p[0] + v[0] * t, z = p[2] + v[2] * t;
    const h = Math.max(p[1] + v[1] * t - t * t * kc, 0);
    tau += slantDepth(m, prevH, h, t - prevT);
    prevT = t; prevH = h;
    sampleVolume(vol, spec, x, h, z, tmpF);
    inscatter(tmpF, h, v[0], v[1], v[2], m, tmpS);
    const T = Math.exp(-tau);
    if (dists) {
      while (k < dists.length && dists[k] < tb) {
        // part of this step lies before the slice's distance
        const frac = Math.max(0, Math.min(1, (dists[k] - ta) / dt));
        for (let c = 0; c < NC; c++) cumulate.into[k * NC + c] = out[c] + tmpS[c] * T * dt * frac;
        k++;
      }
    }
    for (let c = 0; c < NC; c++) out[c] += tmpS[c] * T * dt;
  }
  if (dists) for (; k < dists.length; k++) for (let c = 0; c < NC; c++) cumulate.into[k * NC + c] = out[c];
  return out;
}

// ------------------------------------------------------------------ the tables the GPU reads
/** The sky table's layout: azimuth (from north, clockwise) by elevation, elevation stretched about the horizon. */
export const SKY_TABLE = Object.freeze({ az: 64, el: 48, minElDeg: -10, horizonV: 0.2 });
export const elevationToV = (elDeg) => (elDeg >= 0 ? SKY_TABLE.horizonV + (1 - SKY_TABLE.horizonV) * Math.sqrt(Math.min(elDeg, 90) / 90)
  : SKY_TABLE.horizonV * (1 - Math.min(-elDeg, -SKY_TABLE.minElDeg) / -SKY_TABLE.minElDeg));
export const vToElevation = (t) => (t >= SKY_TABLE.horizonV ? 90 * ((t - SKY_TABLE.horizonV) / (1 - SKY_TABLE.horizonV)) ** 2
  : -SKY_TABLE.minElDeg * (t / SKY_TABLE.horizonV - 1));
/** Azimuth of a world direction, 0..1 (0 north, 0.25 east). */
export const azimuthU = (v) => ((Math.atan2(v[0], -v[2]) / (2 * Math.PI)) % 1 + 1) % 1;
export const dirFromAzEl = (u, elDeg) => {
  const az = u * 2 * Math.PI, el = (elDeg * Math.PI) / 180;
  return [Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)];
};

/** The haze table: azimuth by elevation (uniform in sine) by distance slices (quadratic to maxM). */
export const HAZE_TABLE = Object.freeze({ az: 32, el: 32, slices: 16, maxM: 150000 });
export const hazeDistances = () => Array.from({ length: HAZE_TABLE.slices }, (_, k) => HAZE_TABLE.maxM * ((k + 1) / HAZE_TABLE.slices) ** 2);

/**
 * The sky table from camera point `p`: Float32Array(az * el * 4), rgba = street, rest, buildings luminance (cd/m2),
 * a = 1; texel (iu, iv) at (iv * az + iu) * 4, texel centres at u = (iu + 0.5) / az.
 */
export function skyTable(vol, spec, m, p, { out = null, samples = MARCH_SAMPLES } = {}) {
  const { az, el } = SKY_TABLE;
  const t = out || new Float32Array(az * el * 4);
  const L = new Float64Array(3);
  for (let iv = 0; iv < el; iv++) {
    const e = vToElevation((iv + 0.5) / el);
    for (let iu = 0; iu < az; iu++) {
      marchRay(vol, spec, m, p, dirFromAzEl((iu + 0.5) / az, e), L, { samples });
      const o = (iv * az + iu) * 4;
      t[o] = L[0]; t[o + 1] = L[1]; t[o + 2] = L[2]; t[o + 3] = 1;
    }
  }
  return t;
}

/** The haze table from `p`: Float32Array(az * slices * el * 4), texel (iu + k * az, iv): slice k side by side. */
export function hazeTable(vol, spec, m, p, { out = null, samples = MARCH_SAMPLES } = {}) {
  const { az, el, slices } = HAZE_TABLE;
  const W = az * slices;
  const t = out || new Float32Array(W * el * 4);
  const distances = hazeDistances();
  const into = new Float32Array(slices * 3);
  const L = new Float64Array(3);
  for (let iv = 0; iv < el; iv++) {
    const sinE = ((iv + 0.5) / el) * 2 - 1;
    const e = (Math.asin(sinE) * 180) / Math.PI;
    for (let iu = 0; iu < az; iu++) {
      marchRay(vol, spec, m, p, dirFromAzEl((iu + 0.5) / az, e), L, { samples, cumulate: { distances, into }, maxM: HAZE_TABLE.maxM });
      for (let k = 0; k < slices; k++) {
        const o = (iv * W + k * az + iu) * 4;
        t[o] = into[k * 3]; t[o + 1] = into[k * 3 + 1]; t[o + 2] = into[k * 3 + 2]; t[o + 3] = 1;
      }
    }
  }
  return t;
}

/** Bilinear read of the sky table toward world direction v (the shader's lookup, for tests): 3 numbers. */
export function readSkyTable(t, v) {
  const { az, el } = SKY_TABLE;
  const e = (Math.asin(Math.max(-1, Math.min(1, v[1]))) * 180) / Math.PI;
  const fu = azimuthU(v) * az - 0.5, fv = Math.min(Math.max(elevationToV(Math.max(e, SKY_TABLE.minElDeg)) * el - 0.5, 0), el - 1);
  const iu = Math.floor(fu), iv = Math.min(Math.floor(fv), el - 2), au = fu - iu, av = fv - iv;
  const at = (u, w, c) => t[(w * az + ((u % az) + az) % az) * 4 + c];
  return [0, 1, 2].map((c) => (at(iu, iv, c) * (1 - au) + at(iu + 1, iv, c) * au) * (1 - av) + (at(iu, iv + 1, c) * (1 - au) + at(iu + 1, iv + 1, c) * au) * av);
}

/** Combine channels with the multipliers (street, rest, buildings): a number. */
export const combine = (L, w) => L[0] * w[0] + L[1] * w[1] + L[2] * w[2];

/** The fluence (scalar E and flux vector, lux) at a world point with channel weights `w`. */
export function fluenceAt(vol, spec, x, y, z, w = [1, 1, 1]) {
  const f = sampleVolume(vol, spec, x, y, z, new Float64Array(STRIDE));
  let E = 0, Fx = 0, Fy = 0, Fz = 0;
  for (let c = 0; c < NC; c++) { E += w[c] * f[4 * c]; Fx += w[c] * f[4 * c + 1]; Fy += w[c] * f[4 * c + 2]; Fz += w[c] * f[4 * c + 3]; }
  return { E, F: [Fx, Fy, Fz] };
}

export const VOXEL_STRIDE = STRIDE;

/**
 * The artificial zenith luminance at `pos` by direct sums (no volume, no pyramid): every cell's light at each height
 * of a vertical march, scattered down. The calibration's model (scripts/calibrate_skyglow.py is its NumPy twin, held
 * to it by tests/fixtures/skyglow-twin.json) and the volume's check. Returns [street, rest] cd/m2. `tauMoment`: also
 * return the same with each source's light weighted by its path's optical depth (the multiple-scattering term).
 */
export function directZenith(em, m, pos, { gamma = 0, samples = MARCH_SAMPLES, topM = 20000, tauMoment = false } = {}) {
  const out = [0, 0], mom = [0, 0];
  const n = em.nx * em.ny, area = em.step * em.step;
  let tauV = 0, prevH = pos[1];
  for (let s = 0; s < samples; s++) {
    const a = s / samples, b = (s + 1) / samples;
    const h0 = pos[1] + (topM - pos[1]) * a * a, h1 = pos[1] + (topM - pos[1]) * b * b;
    const h = 0.5 * (h0 + h1), dt = h1 - h0;
    tauV += slantDepth(m, prevH, h, h - prevH);
    prevH = h;
    const ray = m.ray * m.rayBase * Math.exp(-h / m.rayH);
    const mie = m.mieSca * mieDensity(m, h) + m.bgSca * Math.exp(-h / m.bgH);
    const Tv = Math.exp(-tauV);
    for (let ch = 0; ch < 2; ch++) {
      const A = ch === 0 ? em.street.a : em.rest.a, B = ch === 0 ? em.street.b : em.rest.b;
      let acc = 0, accT = 0;
      for (let c = 0; c < n; c++) {
        if (A[c] <= 0 && B[c] <= 0) continue;
        const i = c % em.nx, j = (c - i) / em.nx;
        const dx = pos[0] - (em.x0 + (i + 0.5) * em.step), dz = pos[2] + (em.y0 + (j + 0.5) * em.step);
        const s2 = dx * dx + dz * dz, he = h - s2 / (2 * EFFECTIVE_RADIUS);
        if (he <= 0) continue;
        const r2 = s2 + he * he, r = Math.sqrt(r2), cos = he / r, psi = Math.acos(cos), p2 = psi * psi;
        const I = area * (A[c] * cos + B[c] * p2 * p2);
        const tau = slantDepth(m, 0, he, r);
        const E = (I * Math.exp(-tau)) / r2;
        // light arriving from the source's direction, scattered toward the ground (the viewer looks up: -v = down)
        const cosS = -cos; // the light travels along +(dx, he, dz)/r; toward the viewer is (0, -1, 0)
        const ph = ray * rayleighPhase(cosS) + mie * miePhase(cosS, m.g);
        acc += E * ph * (1 + gamma * tau);
        accT += E * ph * tau;
      }
      out[ch] += acc * Tv * dt;
      mom[ch] += accT * Tv * dt;
    }
  }
  return tauMoment ? { L: out, tauL: mom } : out;
}

/** Internals for src/sky/skyglow.js's direct sums (the toast) and the tests. */
export const _addEmitter = addEmitter;
export const _inscatter = inscatter;
