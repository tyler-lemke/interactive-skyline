// The atmosphere on the CPU (plan 01, section 7.4; task T3.1): the same formulas as the GPU tables, in plain
// JavaScript, for the key light's colour, the exposure prior, the ambient light and the tests. Pure: no three.js.
//
// Adapted from Sébastien Hillaire's reference implementation (github.com/sebh/UnrealEngineSkyAtmosphere, MIT,
// Copyright (c) 2020 Epic Games, Inc.) and @pmndrs/sky (MIT, Copyright (c) 2026 Dennis Smolek), which carry it into
// TSL; the transmittance and scattering texture layouts are Eric Bruneton's (github.com/ebruneton/
// precomputed_atmospheric_scattering, BSD-3-Clause, Copyright (c) 2017 Eric Bruneton). Their notices are in
// src/sky/atmosphere/LICENSES.md.
//
// Coordinates: kilometres from the planet's centre, y up. A ray is (r, mu): distance from the centre and the cosine of
// its zenith angle. Everything is per unit solar irradiance per channel; multiply by SKY_LUX_RGB for sky luminance
// (cd/m2, linear sRGB) and by SUN_LUX_RGB for the Sun's illuminance (lux).
import { SKY_LUX_RGB, SUN_LUX_RGB, luminanceOf } from './params.js';

export const TRANSMITTANCE_SIZE = [256, 64];
/** 40 in the paper; 64 keeps grazing rays (transmittance near 10^-3) within 0.3 % of the exact integral. */
export const TRANSMITTANCE_SAMPLES = 64;
/**
 * phase 4: 64 along the Sun's cosine (was 32), each texel the mean of 256 directions (was 64). Through twilight the sky
 * is 35 to 70 % multiply scattered light, and with linear interpolation it is piecewise linear in msX: its rate of fall
 * jumped at each texel centre (−11.0 % to −7.1 % per 0.07 degree of Sun from one step to the next, at texel 11), which
 * made the steepest frame of T1.4's dusk scrub 3.05 % against its 3 % (tests/e2e/skyLight.spec.js; the Sun at −5.4
 * degrees in Salt Lake City). At 64 texels the jumps are a third (tests/unit/sky/twilight.test.js) and the scrub's
 * steepest frame is 2.2 %. With the Sun below the horizon 64 directions undersample a texel (few of them see the sunlit
 * air above the Earth's shadow): finer texels then showed the noise, Bruneton's oracle at −9 degrees 79 % off (the 32
 * texels' 21.8 % was errors cancelling; 32 texels of 256 directions are 50.9 % off). At 256 it converges: 24.9 % at −9
 * degrees (324 directions 24.7, 400 25.8) and every row above closer than before (4.9 % at 60 degrees, was 5.6). The
 * table is built at boot and when the medium changes, in a loop on the GPU.
 */
export const MULTISCATTER_SIZE = [64, 32];
export const MULTISCATTER_DIRECTIONS = 256;
export const MULTISCATTER_SAMPLES = 20;
/**
 * The GPU's multiple-scattering table holds its values times this: they reach 10^-6 per unit irradiance in deep
 * twilight, where half floats keep only a few per cent of their precision.
 */
export const MS_STORAGE_SCALE = 1000;
/** The Sun's angular radius (rad), for the soft edge of the planet's shadow (Bruneton's GetTransmittanceToSun). */
export const SUN_ANGULAR_RADIUS = 0.004675;

const PI = Math.PI;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

// ------------------------------------------------------------------ the medium at a radius

/** The aerosol layer's density at height hG (km) above the ground: exponential, ending at its top (decision 34). */
export function mieDensity(p, hG) {
  const top = p.mieTop ?? 1000, fade = p.mieTopFade ?? 1;
  const s = 1 - smoothstep(top - fade, top, hG); // src/weather/medium.js aerosolFade
  return Math.exp(-Math.min(hG, top) / p.mieScaleHeight) * s * s;
}

/** Densities at radius r (km): [rayleigh, mie layer, mie background, ozone]. */
export function densities(p, r) {
  const hSea = r - p.seaRadius, hGround = r - p.bottomRadius;
  return [
    Math.exp(-hSea / p.rayleighScaleHeight),
    mieDensity(p, Math.max(hGround, 0)),
    Math.exp(-Math.max(hGround, 0) / p.bgScaleHeight),
    Math.max(0, 1 - Math.abs(hSea - p.ozoneCenter) / p.ozoneHalfWidth),
  ];
}

/** Extinction (per km, rgb) at radius r into `out`. */
export function extinctionAt(p, r, out = [0, 0, 0]) {
  const hSea = r - p.seaRadius, hG = Math.max(r - p.bottomRadius, 0);
  const dr = Math.exp(-hSea / p.rayleighScaleHeight), dm = mieDensity(p, hG), db = Math.exp(-hG / p.bgScaleHeight);
  const dz = Math.max(0, 1 - Math.abs(hSea - p.ozoneCenter) / p.ozoneHalfWidth);
  const R = p.rayleighScattering, M = p.mieExtinction, B = p.bgExtinction, Z = p.ozoneAbsorption;
  out[0] = R[0] * dr + M[0] * dm + B[0] * db + Z[0] * dz;
  out[1] = R[1] * dr + M[1] * dm + B[1] * db + Z[1] * dz;
  out[2] = R[2] * dr + M[2] * dm + B[2] * db + Z[2] * dz;
  return out;
}

/** Rayleigh and Mie scattering (per km, rgb) at radius r, into `ray` and `mie`. */
export function scatteringAt(p, r, ray = [0, 0, 0], mie = [0, 0, 0]) {
  const hSea = r - p.seaRadius, hG = Math.max(r - p.bottomRadius, 0);
  const dr = Math.exp(-hSea / p.rayleighScaleHeight), dm = mieDensity(p, hG), db = Math.exp(-hG / p.bgScaleHeight);
  for (let i = 0; i < 3; i++) { ray[i] = p.rayleighScattering[i] * dr; mie[i] = p.mieScattering[i] * dm + p.bgScattering[i] * db; }
  return { ray, mie };
}

// ------------------------------------------------------------------ geometry

export const distanceToTop = (p, r, mu) => Math.max(0, -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + p.topRadius * p.topRadius)));
export const distanceToBottom = (p, r, mu) => Math.max(0, -r * mu - Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + p.bottomRadius * p.bottomRadius)));
export const intersectsGround = (p, r, mu) => mu < 0 && r * r * (mu * mu - 1) + p.bottomRadius * p.bottomRadius >= 0;

/** Phase functions: Rayleigh, and Cornette-Shanks for aerosols (Bruneton's MiePhaseFunction). */
export const rayleighPhase = (nu) => (3 / (16 * PI)) * (1 + nu * nu);
export function miePhase(g, nu) {
  const k = (3 / (8 * PI)) * ((1 - g * g) / (2 + g * g));
  return (k * (1 + nu * nu)) / Math.pow(Math.max(1 + g * g - 2 * g * nu, 1e-6), 1.5);
}

/**
 * The fraction of the Sun above the horizon of the planet seen from radius r, for a Sun at cosine mu_s
 * (Bruneton's soft edge over the Sun's angular radius).
 */
export function sunVisibility(p, r, muS) {
  const sinH = p.bottomRadius / r, cosH = -Math.sqrt(Math.max(0, 1 - sinH * sinH));
  return smoothstep(-sinH * SUN_ANGULAR_RADIUS, sinH * SUN_ANGULAR_RADIUS, muS - cosH);
}

// ------------------------------------------------------------------ transmittance

/**
 * Transmittance along (r, mu) over distance d (to the top of the atmosphere, or the ground, by default), integrated
 * with `steps` midpoint samples on a quadratic spacing that crowds them where the ray starts (the dense end for a ray
 * going up). With steps large it is the reference; with TRANSMITTANCE_SAMPLES it is what the GPU table holds.
 */
export function transmittance(p, r, mu, { d = null, steps = 2000 } = {}) {
  const tMax = d ?? (intersectsGround(p, r, mu) ? distanceToBottom(p, r, mu) : distanceToTop(p, r, mu));
  const od = opticalDepth(p, r, mu, tMax, steps);
  return [Math.exp(-od[0]), Math.exp(-od[1]), Math.exp(-od[2])];
}

export function opticalDepth(p, r, mu, tMax, steps) {
  const od = [0, 0, 0], e = [0, 0, 0];
  for (let i = 0; i < steps; i++) {
    const a = i / steps, b = (i + 1) / steps;
    const t = tMax * (a * a + (b * b - a * a) * 0.5), dt = tMax * (b * b - a * a);
    const ri = Math.sqrt(r * r + t * t + 2 * r * mu * t);
    extinctionAt(p, ri, e);
    od[0] += e[0] * dt; od[1] += e[1] * dt; od[2] += e[2] * dt;
  }
  return od;
}

// Bruneton's layout of the transmittance table (GetTransmittanceTextureUvFromRMu), x = mu, y = r; texel centres hold
// the ends of each range.
const unitToCoord = (x, n) => 0.5 / n + x * (1 - 1 / n);
const coordToUnit = (u, n) => (u - 0.5 / n) / (1 - 1 / n);

/** (r, mu) -> texture coordinates of the transmittance table. */
export function transmittanceUv(p, r, mu, [w, h] = TRANSMITTANCE_SIZE) {
  const H = Math.sqrt(p.topRadius * p.topRadius - p.bottomRadius * p.bottomRadius);
  const rho = Math.sqrt(Math.max(0, r * r - p.bottomRadius * p.bottomRadius));
  const d = distanceToTop(p, r, mu), dMin = p.topRadius - r, dMax = rho + H;
  const xMu = clamp((d - dMin) / Math.max(dMax - dMin, 1e-9), 0, 1), xR = clamp(rho / H, 0, 1);
  return [unitToCoord(xMu, w), unitToCoord(xR, h)];
}

/** Texture coordinates -> (r, mu) of the transmittance table. */
export function transmittanceRMu(p, u, v, [w, h] = TRANSMITTANCE_SIZE) {
  const xMu = coordToUnit(u, w), xR = coordToUnit(v, h);
  const H = Math.sqrt(p.topRadius * p.topRadius - p.bottomRadius * p.bottomRadius);
  const rho = H * xR, r = Math.sqrt(rho * rho + p.bottomRadius * p.bottomRadius);
  const dMin = p.topRadius - r, dMax = rho + H, d = dMin + xMu * (dMax - dMin);
  const mu = d === 0 ? 1 : clamp((H * H - rho * rho - d * d) / (2 * r * d), -1, 1);
  return [r, mu];
}

/** A table of rgb values (Float32Array, row-major, 3 per texel) with bilinear lookup at texture coordinates. */
export function table(w, h, data = new Float32Array(w * h * 3)) {
  return {
    w, h, data,
    sample(u, v, out = [0, 0, 0]) {
      const x = clamp(u * w - 0.5, 0, w - 1), y = clamp(v * h - 0.5, 0, h - 1);
      const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1);
      const fx = x - x0, fy = y - y0;
      const i00 = (y0 * w + x0) * 3, i10 = (y0 * w + x1) * 3, i01 = (y1 * w + x0) * 3, i11 = (y1 * w + x1) * 3;
      for (let c = 0; c < 3; c++) {
        out[c] = (data[i00 + c] * (1 - fx) + data[i10 + c] * fx) * (1 - fy) + (data[i01 + c] * (1 - fx) + data[i11 + c] * fx) * fy;
      }
      return out;
    },
    texel(i, j) { const k = (j * w + i) * 3; return [data[k], data[k + 1], data[k + 2]]; },
  };
}

/** The transmittance table, as the GPU builds it (src/sky/atmosphere/luts.js): 256 x 64, 64 samples. */
export function transmittanceTable(p, { size = TRANSMITTANCE_SIZE, steps = TRANSMITTANCE_SAMPLES, data = null } = {}) {
  const [w, h] = size, t = table(w, h, data || undefined);
  // `data`: the texels computed elsewhere (a worker, src/sky/atmosphere/cpu.worker.js); only the lookup is built here
  if (!data) for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const [r, mu] = transmittanceRMu(p, (i + 0.5) / w, (j + 0.5) / h, size);
      const od = opticalDepth(p, r, mu, distanceToTop(p, r, mu), steps);
      const k = (j * w + i) * 3;
      t.data[k] = Math.exp(-od[0]); t.data[k + 1] = Math.exp(-od[1]); t.data[k + 2] = Math.exp(-od[2]);
    }
  }
  t.size = size;
  // transmittanceUv() without allocating: this runs for every sample of every ray
  const H = Math.sqrt(p.topRadius * p.topRadius - p.bottomRadius * p.bottomRadius), b2 = p.bottomRadius * p.bottomRadius, top2 = p.topRadius * p.topRadius;
  t.lookup = (r, mu, out = [0, 0, 0]) => {
    const rho = Math.sqrt(Math.max(0, r * r - b2));
    const d = Math.max(0, -r * mu + Math.sqrt(Math.max(0, r * r * (mu * mu - 1) + top2)));
    const dMin = p.topRadius - r, dMax = rho + H;
    const xMu = clamp((d - dMin) / Math.max(dMax - dMin, 1e-9), 0, 1), xR = clamp(rho / H, 0, 1);
    return t.sample(0.5 / w + xMu * (1 - 1 / w), 0.5 / h + xR * (1 - 1 / h), out);
  };
  return t;
}

/** Transmittance from radius r toward a light at cosine muS, the planet's shadow included. */
export function transmittanceToLight(p, T, r, muS, out = [0, 0, 0]) {
  T.lookup(Math.min(Math.max(r, p.bottomRadius), p.topRadius), muS, out);
  const v = sunVisibility(p, r, muS);
  out[0] *= v; out[1] *= v; out[2] *= v;
  return out;
}

// ------------------------------------------------------------------ scattering along a ray

/**
 * Multiple-scattering table coordinates: x from the sun cosine, y = altitude in the atmosphere (Hillaire). Hillaire's
 * x is linear in the cosine, 0.0625 (3.6 degrees) a texel at 32 texels; twilight lives within a few texels of the
 * horizon and its light falls by a factor of ten every three degrees there, so x is stretched around the horizon:
 * x = 0.5 + 0.5 sign(mu_s) sqrt(|mu_s|) (texels 0.4 degrees apart at the horizon, 0.1 in cosine at the zenith).
 */
export const msX = (muS) => 0.5 + 0.5 * Math.sign(muS) * Math.sqrt(Math.min(Math.abs(muS), 1));
export const msMuS = (x) => { const s = (x - 0.5) * 2; return Math.sign(s) * s * s; };
export function multiScatterUv(p, r, muS, [w, h] = MULTISCATTER_SIZE) {
  return [unitToCoord(msX(muS), w), unitToCoord(clamp((r - p.bottomRadius) / (p.topRadius - p.bottomRadius), 0, 1), h)];
}

/**
 * Integrate light scattered toward a viewer at `pos` (km, from the planet's centre) looking along `dir`, lit by a
 * light from `lightDir` of unit irradiance. Options: `ms` (the multiple-scattering table, or null), `phase` ('full':
 * Rayleigh and Cornette-Shanks; 'iso': isotropic, for the multiple-scattering table), `ground` (add the lit ground
 * where the ray meets it), `samples`, `tMax` (stop there, km). Returns { L: rgb radiance, T: rgb transmittance,
 * f: rgb, the integral of scattering x transmittance (the multiple-scattering transfer) }.
 */
export function integrate(p, T, pos, dir, lightDir, { ms = null, phase = 'full', ground = true, samples = 32, tMax: limit = Infinity } = {}) {
  const r0 = Math.hypot(pos[0], pos[1], pos[2]);
  const mu0 = (pos[0] * dir[0] + pos[1] * dir[1] + pos[2] * dir[2]) / r0;
  const hitsGround = intersectsGround(p, r0, mu0);
  const tEnd = hitsGround ? distanceToBottom(p, r0, mu0) : distanceToTop(p, r0, mu0);
  const tMax = Math.min(tEnd, limit);
  const nu = dir[0] * lightDir[0] + dir[1] * lightDir[1] + dir[2] * lightDir[2];
  const phaseR = phase === 'full' ? rayleighPhase(nu) : 1 / (4 * PI);
  const phaseM = phase === 'full' ? miePhase(p.miePhaseG, nu) : 1 / (4 * PI);
  const L = [0, 0, 0], thr = [1, 1, 1], f = [0, 0, 0], e = [0, 0, 0], tl = [0, 0, 0], m = [0, 0, 0], ray = [0, 0, 0], mie = [0, 0, 0];
  const quadratic = !hitsGround;
  // a ray leaving the atmosphere from below the aerosol layer's top: a third of the samples evenly up to that top, the
  // rest quadratically beyond (decision 34; as nodes.js integrateNode)
  const rLayer = p.bottomRadius + (p.mieTop ?? 1000);
  const split = quadratic && r0 < rLayer && rLayer < p.topRadius;
  const tSplit = split ? Math.min(Math.max(0, -r0 * mu0 + Math.sqrt(Math.max(0, r0 * r0 * (mu0 * mu0 - 1) + rLayer * rLayer))), tMax) : 0;
  const n1 = split ? Math.floor(samples / 3) : 0, n2 = samples - n1;
  for (let i = 0; i < samples; i++) {
    let t, dt;
    if (i < n1) { dt = tSplit / n1; t = (i + 0.5) * dt; }
    else if (quadratic) { const a = (i - n1) / n2, b = (i - n1 + 1) / n2, span = tMax - tSplit; t = tSplit + span * (a * a + (b * b - a * a) * 0.5); dt = span * (b * b - a * a); }
    else { dt = tMax / samples; t = (i + 0.5) * dt; }
    const px = pos[0] + dir[0] * t, py = pos[1] + dir[1] * t, pz = pos[2] + dir[2] * t;
    const r = Math.hypot(px, py, pz);
    const muS = (px * lightDir[0] + py * lightDir[1] + pz * lightDir[2]) / r;
    scatteringAt(p, r, ray, mie);
    extinctionAt(p, r, e);
    transmittanceToLight(p, T, r, muS, tl);
    if (ms) {
      const mw = ms.w, mh = ms.h;
      ms.sample(0.5 / mw + msX(muS) * (1 - 1 / mw), 0.5 / mh + clamp((r - p.bottomRadius) / (p.topRadius - p.bottomRadius), 0, 1) * (1 - 1 / mh), m);
    }
    for (let c = 0; c < 3; c++) {
      const scat = ray[c] + mie[c];
      const S = tl[c] * (ray[c] * phaseR + mie[c] * phaseM) + (ms ? m[c] * scat : 0);
      const ext = Math.max(e[c], 1e-9), st = Math.exp(-e[c] * dt);
      L[c] += thr[c] * ((S - S * st) / ext);
      f[c] += thr[c] * ((scat - scat * st) / ext);
      thr[c] *= st;
    }
  }
  if (ground && hitsGround && tMax >= tEnd) {
    const px = pos[0] + dir[0] * tEnd, py = pos[1] + dir[1] * tEnd, pz = pos[2] + dir[2] * tEnd;
    const r = Math.hypot(px, py, pz);
    const muS = (px * lightDir[0] + py * lightDir[1] + pz * lightDir[2]) / r;
    transmittanceToLight(p, T, r, muS, tl);
    for (let c = 0; c < 3; c++) L[c] += (tl[c] * thr[c] * Math.max(muS, 0) * p.groundAlbedo[c]) / PI;
  }
  return { L, T: thr, f };
}

/**
 * Hillaire's multiple-scattering table: for each altitude and sun cosine, the second-order light from 64 directions
 * with an isotropic phase, divided by (1 - f_ms) to sum all orders (EGSR 2020, section 5.5).
 */
export function multiScatterTable(p, T, { size = MULTISCATTER_SIZE, directions = MULTISCATTER_DIRECTIONS, samples = MULTISCATTER_SAMPLES, data = null } = {}) {
  const [w, h] = size, out = table(w, h, data || undefined);
  if (data) { out.size = size; return out; } // computed elsewhere (a worker)
  const n = Math.round(Math.sqrt(directions));
  const dirs = [];
  for (let a = 0; a < n; a++) {
    for (let b = 0; b < n; b++) {
      const theta = (2 * PI * (a + 0.5)) / n, phi = Math.acos(1 - (2 * (b + 0.5)) / n);
      dirs.push([Math.cos(theta) * Math.sin(phi), Math.cos(phi), Math.sin(theta) * Math.sin(phi)]);
    }
  }
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const muS = msMuS(coordToUnit((i + 0.5) / w, w));
      const r = p.bottomRadius + coordToUnit((j + 0.5) / h, h) * (p.topRadius - p.bottomRadius);
      const pos = [0, Math.max(r, p.bottomRadius + 0.001), 0], light = [Math.sqrt(Math.max(0, 1 - muS * muS)), muS, 0];
      const L = [0, 0, 0], f = [0, 0, 0];
      for (const d of dirs) {
        const s = integrate(p, T, pos, d, light, { phase: 'iso', ground: true, samples });
        for (let c = 0; c < 3; c++) { L[c] += s.L[c] / dirs.length; f[c] += s.f[c] / dirs.length; }
      }
      const k = (j * w + i) * 3;
      // the averages over the sphere: L (already with the isotropic phase) and the transfer f_ms; all orders sum to
      // L / (1 - f_ms) (Hillaire's NewMultiScattCS)
      for (let c = 0; c < 3; c++) out.data[k + c] = L[c] / (1 - Math.min(f[c], 0.999));
    }
  }
  out.size = size;
  return out;
}

// ------------------------------------------------------------------ the sky-view layout (Hillaire 2020, section 5.3)

export const SKY_VIEW_SIZE = [192, 108];

/** Sky-view texture coordinates -> { viewZenithCos, lightViewCos } for a viewer at radius rc. */
export function skyViewParams(p, rc, u, v, [w, h] = SKY_VIEW_SIZE) {
  const uc = clamp(coordToUnit(u, w), 0, 1), vc = clamp(coordToUnit(v, h), 0, 1);
  const beta = Math.acos(clamp(Math.sqrt(Math.max(0, (rc - p.bottomRadius) * (rc + p.bottomRadius))) / rc, -1, 1));
  const zh = PI - beta;
  let viewZenithCos;
  if (vc < 0.5) { const c = 1 - 2 * vc; viewZenithCos = Math.cos(zh * (1 - c * c)); }
  else { const c = 2 * vc - 1; viewZenithCos = Math.cos(zh + beta * c * c); }
  return { viewZenithCos, lightViewCos: -(uc * uc * 2 - 1) };
}

/** { viewZenithCos, lightViewCos } -> sky-view texture coordinates. */
export function skyViewUv(p, rc, viewZenithCos, lightViewCos, [w, h] = SKY_VIEW_SIZE) {
  const beta = Math.acos(clamp(Math.sqrt(Math.max(0, (rc - p.bottomRadius) * (rc + p.bottomRadius))) / rc, -1, 1));
  const zh = PI - beta, vz = Math.acos(clamp(viewZenithCos, -1, 1));
  const v = intersectsGround(p, rc, viewZenithCos) ? Math.sqrt(Math.max(0, (vz - zh) / Math.max(beta, 1e-6))) * 0.5 + 0.5 : (1 - Math.sqrt(Math.max(0, 1 - vz / Math.max(zh, 1e-6)))) * 0.5;
  const uu = Math.sqrt(clamp(-lightViewCos * 0.5 + 0.5, 0, 1));
  return [unitToCoord(uu, w), unitToCoord(v, h)];
}

/** The sky-view table as the GPU builds it, per unit irradiance (rgb radiance), for a viewer at rc and a light at muS. */
export function skyViewTable(p, T, ms, rc, muS, { size = SKY_VIEW_SIZE, samples = 30 } = {}) {
  const [w, h] = size, out = table(w, h);
  const light = [Math.sqrt(Math.max(0, 1 - muS * muS)), muS, 0];
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const { viewZenithCos: vz, lightViewCos: lv } = skyViewParams(p, rc, (i + 0.5) / w, (j + 0.5) / h, size);
      const s = Math.sqrt(Math.max(0, 1 - vz * vz));
      const d = [s * lv, vz, s * Math.sqrt(Math.max(0, 1 - lv * lv))];
      const L = integrate(p, T, [0, rc, 0], d, light, { ms, samples }).L;
      const k = (j * w + i) * 3;
      out.data[k] = L[0]; out.data[k + 1] = L[1]; out.data[k + 2] = L[2];
    }
  }
  out.size = size;
  return out;
}

// ------------------------------------------------------------------ what the app reads

/**
 * The CPU atmosphere for one set of parameters: the tables, built once, and the queries the app and the tests use.
 * `observerRadius` is where the camera usually stands (the ground, km from the centre).
 */
export function createAtmosphereCpu(p, { msDirections = MULTISCATTER_DIRECTIONS, msSize = MULTISCATTER_SIZE, tables = null } = {}) {
  // tables: { T, ms } texel arrays built off the main thread (cpu.worker.js); the same numbers, only the lookups made here
  const T = transmittanceTable(p, { data: tables ? tables.T : null });
  const ms = multiScatterTable(p, T, { directions: msDirections, size: msSize, data: tables ? tables.ms : null });
  const at = (altitudeM) => p.bottomRadius + Math.max(altitudeM, 0) / 1000;
  const api = {
    params: p, T, ms,
    /** Transmittance from `altitudeM` above the ground toward a light at altitude `altDeg` (rgb). */
    transmittanceToLight(altitudeM, lightAltDeg) {
      const r = at(altitudeM);
      return transmittanceToLight(p, T, r, Math.sin((lightAltDeg * PI) / 180));
    },
    /** Direct illuminance from the Sun on a surface facing it (lux, and rgb). */
    sunDirectLux(altitudeM, sunAltDeg, toaRgb = SUN_LUX_RGB) {
      const t = api.transmittanceToLight(altitudeM, sunAltDeg);
      const rgb = t.map((x, i) => x * toaRgb[i]);
      return { lux: luminanceOf(rgb), rgb, transmittance: t };
    },
    /**
     * Sky luminance (cd/m2, rgb) toward `dir` (unit, y up) from `altitudeM`, lit by a light from `lightDir` whose
     * top-of-atmosphere irradiance relative to the Sun's is `scale` (1 for the Sun).
     */
    skyLuminance(altitudeM, dir, lightDir, { scale = 1, samples = 32 } = {}) {
      const s = integrate(p, T, [0, at(altitudeM), 0], dir, lightDir, { ms, samples });
      return s.L.map((x, i) => x * SKY_LUX_RGB[i] * scale);
    },
    /**
     * Light arriving at a horizontal surface at `altitudeM` from the whole sky (no Sun disc), lux; with a sun at
     * `sunAltDeg` (azimuth irrelevant by symmetry). `n` x 2n directions over the upper hemisphere.
     */
    skyIlluminance(altitudeM, sunAltDeg, { n = 12, scale = 1 } = {}) {
      const a = (sunAltDeg * PI) / 180, light = [Math.cos(a), Math.sin(a), 0];
      const rgb = [0, 0, 0];
      const na = 2 * n;
      for (let j = 0; j < n; j++) {
        // equal steps in sin(altitude): cos-weighted area per band is then easy
        const s0 = j / n, s1 = (j + 1) / n, sm = (s0 + s1) / 2, cm = Math.sqrt(1 - sm * sm);
        const band = PI * (s1 * s1 - s0 * s0); // integral of cos(zenith) over the band's solid angle, all azimuths
        for (let k = 0; k < na; k++) {
          const az = (2 * PI * (k + 0.5)) / na;
          const d = [cm * Math.cos(az), sm, cm * Math.sin(az)];
          const L = api.skyLuminance(altitudeM, d, light, { scale, samples: 24 });
          for (let c = 0; c < 3; c++) rgb[c] += (L[c] * band) / na;
        }
      }
      return { lux: luminanceOf(rgb), rgb };
    },
  };
  return api;
}

/** Real spherical harmonics to order 2 at a unit direction, in three.js's order (SphericalHarmonics3). */
export function shBasis([x, y, z]) {
  return [0.282095, 0.488603 * y, 0.488603 * z, 0.488603 * x, 1.092548 * x * y, 1.092548 * y * z, 0.315392 * (3 * z * z - 1), 1.092548 * x * z, 0.546274 * (x * x - y * y)];
}

/**
 * The light of the whole sky on the scene as second-order spherical harmonics of radiance (cd/m2, rgb; three.js's
 * LightProbe takes them as they are and turns them into irradiance), for a light from `lightDir` (world axes, y up)
 * of strength `scale` relative to the Sun, seen from `altitudeM` above the ground. The lower hemisphere is the ground
 * lit by the Sun (`directLux`, on a horizontal surface) and the sky: albedo x illuminance / pi; `extra(dir)` adds
 * light of the sky's own (rgb cd/m2, attenuated: the natural night sky). Also returns the
 * sky's horizontal illuminance (lux, rgb). `tint` scales each channel (the Moon's colour).
 */
export function skySH(A, altitudeM, lightDir, { scale = 1, directLuxRgb = [0, 0, 0], tint = [1, 1, 1], nTheta = 8, nPhi = 16, samples = 16, extra = null } = {}) {
  const sh = new Array(27).fill(0), sky = [0, 0, 0];
  for (let j = 0; j < nTheta; j++) {
    // equal steps in sin(altitude) over the upper hemisphere: equal solid angle per band
    const s0 = j / nTheta, s1 = (j + 1) / nTheta, sm = (s0 + s1) / 2, cm = Math.sqrt(1 - sm * sm);
    const dOmega = (2 * PI * (s1 - s0)) / nPhi;
    for (let k = 0; k < nPhi; k++) {
      const az = (2 * PI * (k + 0.5)) / nPhi;
      const d = [cm * Math.cos(az), sm, cm * Math.sin(az)];
      const L = A.skyLuminance(altitudeM, d, lightDir, { scale, samples }).map((v, c) => v * tint[c]);
      // light of the sky's own that does not come from this light (the natural night sky), cd/m2 rgb
      if (extra) { const e = extra(d); L[0] += e[0]; L[1] += e[1]; L[2] += e[2]; }
      const Y = shBasis(d);
      for (let c = 0; c < 3; c++) {
        sky[c] += L[c] * sm * dOmega;
        for (let i = 0; i < 9; i++) sh[i * 3 + c] += L[c] * Y[i] * dOmega;
      }
    }
  }
  // the ground: a uniform radiance below the horizon (its integral against each basis function over the lower
  // hemisphere, done numerically the same way)
  const albedo = A.params.groundAlbedo;
  const groundL = [0, 1, 2].map((c) => (albedo[c] * (sky[c] + directLuxRgb[c])) / PI);
  for (let j = 0; j < nTheta; j++) {
    const s0 = j / nTheta, s1 = (j + 1) / nTheta, sm = -(s0 + s1) / 2, cm = Math.sqrt(1 - sm * sm);
    const dOmega = (2 * PI * (s1 - s0)) / nPhi;
    for (let k = 0; k < nPhi; k++) {
      const az = (2 * PI * (k + 0.5)) / nPhi;
      const Y = shBasis([cm * Math.cos(az), sm, cm * Math.sin(az)]);
      for (let c = 0; c < 3; c++) for (let i = 0; i < 9; i++) sh[i * 3 + c] += groundL[c] * Y[i] * dOmega;
    }
  }
  return { sh, skyRgb: sky, skyLux: luminanceOf(sky) };
}

export { SKY_LUX_RGB, SUN_LUX_RGB, luminanceOf };
