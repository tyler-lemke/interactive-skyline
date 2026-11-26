// The oracle of plan 01, sections 7.4 and 8.2 (tasks T3.0 and T3.8): Eric Bruneton's precomputed atmospheric
// scattering, as @takram/three-atmosphere 0.19.1 ships its tables (assets/*.bin, half floats, his demo atmosphere:
// src/sky/atmosphere/params.js brunetonParams()), sampled on the CPU with a port of his runtime lookups
// (GetTransmittanceTextureUvFromRMu, GetScatteringTextureUvwzFromRMuMuSNu, GetSkyRadiance; functions.glsl in
// github.com/ebruneton/precomputed_atmospheric_scattering, BSD-3-Clause, Copyright (c) 2017 Eric Bruneton; takram's
// copy in node_modules/@takram/three-atmosphere/src/shaders/bruneton/). Node only (reads files).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ASSETS = join(dirname(fileURLToPath(import.meta.url)), '../../node_modules/@takram/three-atmosphere/assets');
const T_W = 256, T_H = 64;
const NU = 8, MU_S = 32, MU = 128, R = 32;
const SCAT_W = NU * MU_S;

function half(x) {
  const s = x >> 15 ? -1 : 1, e = (x >> 10) & 31, f = x & 1023;
  if (e === 0) return s * 2 ** -14 * (f / 1024);
  if (e === 31) return f ? NaN : s * Infinity;
  return s * 2 ** (e - 15) * (1 + f / 1024);
}
function readHalf(name) {
  const b = readFileSync(join(ASSETS, name));
  const u = new Uint16Array(b.buffer, b.byteOffset, b.length / 2);
  const out = new Float32Array(u.length);
  for (let i = 0; i < u.length; i++) out[i] = half(u[i]);
  return out;
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const coord = (x, n) => 0.5 / n + x * (1 - 1 / n);
const safeSqrt = (a) => Math.sqrt(Math.max(a, 0));

/** The oracle for Bruneton's demo atmosphere: { transmittance(r, mu), skyRadiance(r, mu, muS, nu), params }. */
export function loadBruneton() {
  const T = readHalf('transmittance.bin');
  const S = readHalf('scattering.bin');
  const M = readHalf('single_mie_scattering.bin');
  const atm = { bottom: 6360, top: 6420, muSMin: Math.cos((120 * Math.PI) / 180), g: 0.8 };
  const H = Math.sqrt(atm.top ** 2 - atm.bottom ** 2);
  const distTop = (r, mu) => Math.max(0, -r * mu + safeSqrt(r * r * (mu * mu - 1) + atm.top ** 2));
  const hitsGround = (r, mu) => mu < 0 && r * r * (mu * mu - 1) + atm.bottom ** 2 >= 0;

  function sample2d(data, w, h, u, v) {
    const x = clamp(u * w - 0.5, 0, w - 1), y = clamp(v * h - 0.5, 0, h - 1);
    const x0 = Math.floor(x), y0 = Math.floor(y), x1 = Math.min(x0 + 1, w - 1), y1 = Math.min(y0 + 1, h - 1), fx = x - x0, fy = y - y0;
    const out = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
      const a = data[(y0 * w + x0) * 4 + c], b = data[(y0 * w + x1) * 4 + c], d = data[(y1 * w + x0) * 4 + c], e = data[(y1 * w + x1) * 4 + c];
      out[c] = (a * (1 - fx) + b * fx) * (1 - fy) + (d * (1 - fx) + e * fx) * fy;
    }
    return out;
  }
  // trilinear in a 3D texture of SCAT_W x MU x R, texture coordinates (u, v, w)
  function sample3d(data, u, v, w) {
    const x = clamp(u * SCAT_W - 0.5, 0, SCAT_W - 1), y = clamp(v * MU - 0.5, 0, MU - 1), z = clamp(w * R - 0.5, 0, R - 1);
    const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
    const x1 = Math.min(x0 + 1, SCAT_W - 1), y1 = Math.min(y0 + 1, MU - 1), z1 = Math.min(z0 + 1, R - 1);
    const fx = x - x0, fy = y - y0, fz = z - z0;
    const out = [0, 0, 0];
    const at = (i, j, k, c) => data[((k * MU + j) * SCAT_W + i) * 4 + c];
    for (let c = 0; c < 3; c++) {
      const c00 = at(x0, y0, z0, c) * (1 - fx) + at(x1, y0, z0, c) * fx, c10 = at(x0, y1, z0, c) * (1 - fx) + at(x1, y1, z0, c) * fx;
      const c01 = at(x0, y0, z1, c) * (1 - fx) + at(x1, y0, z1, c) * fx, c11 = at(x0, y1, z1, c) * (1 - fx) + at(x1, y1, z1, c) * fx;
      out[c] = (c00 * (1 - fy) + c10 * fy) * (1 - fz) + (c01 * (1 - fy) + c11 * fy) * fz;
    }
    return out;
  }

  function transmittance(r, mu) {
    const rho = safeSqrt(r * r - atm.bottom ** 2);
    const d = distTop(r, mu), dMin = atm.top - r, dMax = rho + H;
    return sample2d(T, T_W, T_H, coord((d - dMin) / (dMax - dMin), T_W), coord(rho / H, T_H));
  }

  function uvwz(r, mu, muS, nu, ground) {
    const rho = safeSqrt(r * r - atm.bottom ** 2);
    const uR = coord(rho / H, R);
    const rmu = r * mu, disc = rmu * rmu - r * r + atm.bottom ** 2;
    let uMu;
    if (ground) {
      const d = -rmu - safeSqrt(disc), dMin = r - atm.bottom, dMax = rho;
      uMu = 0.5 - 0.5 * coord(dMax === dMin ? 0 : (d - dMin) / (dMax - dMin), MU / 2);
    } else {
      const d = -rmu + safeSqrt(disc + H * H), dMin = atm.top - r, dMax = rho + H;
      uMu = 0.5 + 0.5 * coord((d - dMin) / (dMax - dMin), MU / 2);
    }
    const d = distTop(atm.bottom, muS), dMin = atm.top - atm.bottom, dMax = H;
    const a = (d - dMin) / (dMax - dMin);
    const D = distTop(atm.bottom, atm.muSMin), A = (D - dMin) / (dMax - dMin);
    const uMuS = coord(Math.max(1 - a / A, 0) / (1 + a), MU_S);
    return [(nu + 1) / 2, uMuS, uMu, uR];
  }

  const rayleighPhase = (nu) => (3 / (16 * Math.PI)) * (1 + nu * nu);
  const miePhase = (g, nu) => ((3 / (8 * Math.PI)) * ((1 - g * g) / (2 + g * g)) * (1 + nu * nu)) / (1 + g * g - 2 * g * nu) ** 1.5;

  /**
   * Sky radiance (W m^-2 sr^-1 nm^-1 at 680, 550, 440 nm, the solar irradiance included) seen from radius r (km)
   * looking along a ray of zenith cosine mu, with the Sun at zenith cosine muS and cos(view, Sun) = nu. The view ray
   * must not meet the ground (the oracle's demo has no ground radiance in its tables).
   */
  function skyRadiance(r, mu, muS, nu) {
    const ground = hitsGround(r, mu);
    const [x, y, z, w] = uvwz(r, mu, muS, nu, ground);
    const tx = x * (NU - 1), t0 = Math.floor(tx), f = tx - t0;
    const u0 = (t0 + y) / NU, u1 = (t0 + 1 + y) / NU;
    const s0 = sample3d(S, u0, z, w), s1 = sample3d(S, u1, z, w);
    const m0 = sample3d(M, u0, z, w), m1 = sample3d(M, u1, z, w);
    const pr = rayleighPhase(nu), pm = miePhase(atm.g, nu);
    return [0, 1, 2].map((c) => (s0[c] * (1 - f) + s1[c] * f) * pr + (m0[c] * (1 - f) + m1[c] * f) * pm);
  }
  return { transmittance, skyRadiance, atm };
}
