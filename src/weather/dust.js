// The dust wall on the CPU (plan 01, section 7.10; task T7.6): an outflow front from a storm cell, as a pure function
// of the weather sample, the moment and the place. The GPU field (src/weather/dust/field.js) draws the same wall from
// the same numbers (wallOf() packs them), so the haze it puts in front of the camera and what env.at() answers agree.
//
// The front is an arc of radius ARC_RADIUS_M, convex toward the city, coming from the sample's bearing; its leading
// edge is `frontM` metres from the city's origin along that bearing (negative once it has passed). Behind the edge the
// dust rises steeply (LEAD_M) to a head of the sample's height, then thins over a long tail; the edge and the head's
// height are lobed by a value noise along the front, and the dust inside billows, both in the front's own frame (the
// lobes travel with it) and evolving slowly with time. Everything depends on the moment and the place alone, so a
// paused clock holds the wall still and a scrub away and back draws the same wall.
//
// Its extinction is what the dust adds to the air the sample describes at the station: inside the wall the total
// reaches the wall's visibility (`dustWall.visibilityM`, else the sample's own: a reported dust storm is the air at the
// station). Where the station's own air is already that dusty (the monsoon evening after the front passed) it adds
// nothing there.
//
// World positions: x, z metres from the city's origin (east, south), y metres above the city's ground.
import { KOSCHMIEDER } from './medium.js';

/** The front's radius of curvature (metres): an outflow a few tens of kilometres across. */
export const ARC_RADIUS_M = 25000;
/** The leading edge's half-width (metres): the dust goes from nothing to the head's density over twice this. */
export const LEAD_M = 120;
/** How far the head's full height reaches behind the edge (metres), and the tail's e-folding length behind it. */
export const HEAD_M = 2500, TAIL_M = 12000;
/** The lobes: their size along the front and how far they push the edge (metres); the head's height varies by this share. */
export const LOBE_M = 1800, LOBE_PUSH_M = 260, HEIGHT_LOBE = 0.25;
/** The billows inside: their size (metres) and the density's range about its mean. */
export const BILLOW_M = 500, BILLOW_RANGE = 0.8;
/**
 * The face's relief: it bulges by up to FACE_PUSH_M in billows FACE_M across that change with height, and the head's
 * top is broken into billows TOP_M across by TOP_BILLOW of its height (a haboob's cauliflower face, seen from a few
 * kilometres; the shadow map's 78 m texels carry their shading).
 */
export const FACE_PUSH_M = 260, FACE_M = 320, TOP_M = 350, TOP_BILLOW = 0.25;
/** The density's height profile: densest at the foot, FOOT_REST of it high in the head, the top's edge over TOP_EDGE of the height. */
export const FOOT_REST = 0.55, FOOT_SCALE = 0.35, TOP_EDGE = 0.12;
/** How fast the lobes and billows change in the front's own frame (noise units a second). */
export const EVOLVE_PER_S = 0.004;
/**
 * The evolution's noise coordinate at a moment: taken modulo 1000 in double precision (the GPU field gets it as a
 * uniform: tSec x 0.004 is about 7e6 today, beyond a float's fraction), a seam every 69 hours.
 */
export const evolveOf = (tSec) => (((tSec * EVOLVE_PER_S) % 1000) + 1000) % 1000;

// Dave Hoskins' hash12 without sin() (the rain's, src/weather/rain/field.js: sin of large arguments is unreliable on
// GPUs); the GPU field repeats it to the bit pattern of the operations
const fract = (x) => x - Math.floor(x);
export function hash12(x, y) {
  let p3x = fract(x * 0.1031), p3y = fract(y * 0.1031), p3z = fract(x * 0.1031);
  const d = p3x * (p3y + 33.33) + p3y * (p3z + 33.33) + p3z * (p3x + 33.33);
  p3x += d; p3y += d; p3z += d;
  return fract((p3x + p3y) * p3z);
}
const smooth = (t) => t * t * (3 - 2 * t);
/** Value noise in 2D, 0..1 (the GPU field's valueNoise). */
export function noise2(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
  const ux = smooth(fx), uy = smooth(fy);
  const a = hash12(ix, iy), b = hash12(ix + 1, iy), c = hash12(ix, iy + 1), d = hash12(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
const smoothstep = (e0, e1, x) => smooth(Math.min(1, Math.max(0, (x - e0) / (e1 - e0))));

/**
 * The wall for this sample, or null: { dirX, dirZ (unit, toward where it comes from), frontM, heightM, speedMs,
 * betaPerM (the dust's added extinction inside, per metre), strength (0..1, a scripted wall building up), seed }.
 */
export function wallOf(sample, seed = 1) {
  const d = sample && sample.dustWall;
  if (!d || !d.active) return null;
  const b = (d.bearingDeg * Math.PI) / 180;
  const inside = d.visibilityM ?? sample.visibilityM;
  const station = KOSCHMIEDER / Math.max(sample.visibilityM, 1);
  const betaPerM = Math.max(0, KOSCHMIEDER / Math.max(inside, 1) - station);
  const frontM = d.frontM ?? (d.distanceM > 0 ? d.distanceM : -1500);
  return { dirX: Math.sin(b), dirZ: -Math.cos(b), frontM, heightM: d.heightM, speedMs: d.speedMs, betaPerM, strength: d.strength ?? 1, seed: (seed % 997) * 7.31 };
}

/** The front's frame at a place: { behindM (metres behind the leading edge, lobes and the face's billows included), alongM, heightM (the head's top there) }. */
export function frontFrame(w, x, z, tSec, y = 0) {
  const cx = w.dirX * (w.frontM + ARC_RADIUS_M), cz = w.dirZ * (w.frontM + ARC_RADIUS_M);
  const qx = x - cx, qz = z - cz;
  const rho = Math.hypot(qx, qz);
  const behind = ARC_RADIUS_M - rho;
  // along the front: the arc length from the line through the centre and the city (the lobes ride with the front)
  const along = Math.atan2(qx * w.dirZ - qz * w.dirX, -(qx * w.dirX + qz * w.dirZ)) * ARC_RADIUS_M;
  const ev = evolveOf(tSec);
  const lobe = noise2(along / LOBE_M + w.seed, ev) * 2 - 1;
  const lift = noise2(along / (LOBE_M * 0.6) + w.seed + 17.3, ev * 0.7) * 2 - 1;
  const face = noise2(along / FACE_M + w.seed + 5.1, Math.max(y, 0) / FACE_M + ev) * 2 - 1;
  const behindM = behind + LOBE_PUSH_M * lobe + FACE_PUSH_M * face;
  const head = 0.6 + 0.4 * Math.exp(-Math.max(behindM, 0) / HEAD_M);
  const billow = noise2(along / TOP_M + w.seed + 9.7, behindM / TOP_M + ev) * 2 - 1;
  return { behindM, alongM: along, heightM: w.heightM * head * (1 + HEIGHT_LOBE * lift) * (1 + TOP_BILLOW * billow) };
}
/** The density's height profile at height y under a top (0..1): densest at the foot, a sharp top. */
export const heightProfile = (y, top) => (FOOT_REST + (1 - FOOT_REST) * Math.exp(-y / (FOOT_SCALE * top))) * (1 - smoothstep((1 - TOP_EDGE) * top, top, y));

/** The dust's added extinction (per metre) at a place and moment; 0 outside the wall. */
export function dustExtinctionAt(w, x, y, z, tSec) {
  if (!w || !(w.betaPerM > 0) || !(w.strength > 0)) return 0;
  const f = frontFrame(w, x, z, tSec, y);
  const edge = smoothstep(-LEAD_M, LEAD_M, f.behindM);
  if (edge <= 0) return 0;
  const tail = Math.exp(-Math.max(f.behindM - HEAD_M, 0) / TAIL_M);
  const top = Math.max(f.heightM, 1);
  const vert = heightProfile(Math.max(y, 0), top);
  if (vert <= 0) return 0;
  const ev = evolveOf(tSec);
  const billow = 1 - BILLOW_RANGE / 2 + BILLOW_RANGE * noise2(f.alongM / BILLOW_M + w.seed * 0.5, (f.behindM + y * 1.4) / BILLOW_M + ev);
  return w.betaPerM * w.strength * edge * tail * vert * billow;
}

/** The optical depth of the dust from a place toward a direction (unit), to the wall's top: `steps` midpoints. */
export function dustDepthToward(w, x, y, z, dx, dy, dz, tSec, steps = 16) {
  if (!w || !(w.betaPerM > 0)) return 0;
  const top = w.heightM * (1 + HEIGHT_LOBE) * (1 + TOP_BILLOW); // the highest a lobed, billowed head reaches
  if (y >= top) return 0;
  const len = dy > 0.02 ? (top - y) / dy : 30000; // a ray near the horizontal: the nearest 30 km
  const dt = Math.min(len, 30000) / steps;
  let tau = 0;
  for (let i = 0; i < steps; i++) {
    const s = (i + 0.5) * dt;
    tau += dustExtinctionAt(w, x + dx * s, y + dy * s, z + dz * s, tSec) * dt;
  }
  return tau;
}

/** env.at()'s dust at a place: { dustExtinctionPerM, visibilityM (the dust's and the station's air together) }. */
export function dustQuery(sample, seed, pos, tMs) {
  const w = wallOf(sample, seed);
  const beta = dustExtinctionAt(w, pos.x, pos.y, pos.z, tMs / 1000);
  const station = KOSCHMIEDER / Math.max(sample.visibilityM, 1);
  return { dustExtinctionPerM: beta, visibilityM: beta > 0 ? KOSCHMIEDER / (station + beta) : sample.visibilityM };
}
