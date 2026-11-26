// Lightning (plan 01, section 7.10; task T7.5): when and where flashes happen, their flicker, the safety cap and the
// bolt's shape, as pure functions of the seed and the time, so strikesBetween() is exact and identical after any scrub
// and a paused frame is a function of its moment. No renderer here: the flash light and the ribbons (phase 7's GPU part)
// read these.
//
//   schedule   a Poisson process at the weather sample's flash rate, drawn per ten-second bin from the counter-based
//              RNG (the count from the bin's own uniform, each flash's time, cell, kind and strokes from its own keys)
//   place      in a storm cell (cloudField.stormCells), chosen by strength; with thunder but no cell (a report of TS
//              with no towering cloud in the field), a point 8 to 30 km out
//   kind       IN_CLOUD_SHARE of flashes stay in the cloud
//   strokes    cloud-to-ground: a geometric count with mean STROKES_MEAN (at most 26), the intervals lognormal about
//              INTERSTROKE_MS; in-cloud: two to five dimmer pulses (assumed)
//   safety     at most MAX_FLASHES_PER_S: a flash is dropped when another (dropped or not) began less than MIN_GAP_MS
//              before it, which keeps every kept pair at least MIN_GAP_MS apart and depends on nothing but the flashes
//              of the preceding third of a second, so it is scrub-safe too; the envelope rises over RISE_MS at least,
//              which bounds the step between two frames (MAX_STEP_PER_FRAME at 60 frames a second)
//
// Sources, and where they were read (25 November 2026):
//   IN_CLOUD_SHARE 0.75  Rakov, "Fundamentals of Lightning" (Cambridge University Press), excerpt read: cloud
//                        discharges "constitute 75 percent" of global lightning. Boccippio et al. 2001, Mon. Wea. Rev.
//                        129, 108-122 (abstract read): intracloud to ground ratio 2.64 to 2.94 over the continental US,
//                        1 or less over the Rockies.
//   STROKES_MEAN 4       Thomson et al. 1984, JGR 89(D3), doi:10.1029/JD089iD03p04910 (abstract read): a mean of 4.0
//                        strokes in 105 Florida flashes; Rakov's excerpt: "typically three to five, the observed range
//                        being one to 26".
//   INTERSTROKE_MS 69    Thomson et al. 1984 (abstract read): intervals lognormal, geometric mean 69 ms (310 intervals).
//                        (The plan said 20 to 60 ms; the source's spread is wider and its middle higher.)
//   PEAK_CANDELA         not found in a primary source: a tuned constant, as the plan says, until sourced.

import { hash32 } from '../core/rng.js';

const rnd = (seed, ...k) => hash32(seed, ...k) / 4294967296;
export const BIN_MS = 10000;
export const IN_CLOUD_SHARE = 0.75;
export const STROKES_MEAN = 4;
export const STROKES_MAX = 26;
export const INTERSTROKE_MS = 69;
/** the spread of ln(interval) (assumed: gives most intervals 30 to 160 ms) */
export const INTERSTROKE_SIGMA = 0.45;
export const PEAK_CANDELA = 2e9;
export const MAX_FLASHES_PER_S = 3;
export const MIN_GAP_MS = 1000 / MAX_FLASHES_PER_S;
/** The envelope's rise from dark to a stroke's peak, at least (ms): the bounded frame-to-frame step. */
export const RISE_MS = 33.4;
export const MAX_STEP_PER_FRAME = (1000 / 60) / RISE_MS;
/** A stroke's light after its peak: a fast decay and a dimmer continuing glow (assumed, tuned on screen). */
export const DECAY_MS = 25, GLOW = 0.15, GLOW_MS = 90; // (a decay faster than 19 ms would step the light by more than the bound as it falls)
/** In-cloud flashes are dimmer as seen from outside (assumed). */
export const IN_CLOUD_PEAK = 0.45;
/** "Reduce flashes" and prefers-reduced-motion: a slow glow instead (rise and fall, ms). */
export const GLOW_RISE_MS = 400, GLOW_FALL_MS = 900;

/** Poisson-distributed count with mean `lambda` from one uniform u (inverse CDF). */
export function poisson(u, lambda) {
  if (!(lambda > 0)) return 0;
  let k = 0, p = Math.exp(-lambda), c = p;
  while (u > c && k < 1000) { k++; p *= lambda / k; c += p; }
  return k;
}

/** A standard normal from two uniforms (Box-Muller). */
const normal = (u1, u2) => Math.sqrt(-2 * Math.log(Math.max(u1, 1e-12))) * Math.cos(2 * Math.PI * u2);

/**
 * The raw flashes of one ten-second bin (before the cap): [{ id, timeMs, kind, position {x, y, z}, cellId,
 * strokeOffsetsMs, peakCandela }]. Positions: x, z metres from the city's origin, y metres above sea level.
 */
export function binFlashes(seed, k, sample, cells, groundM = 0) {
  const storm = sample && sample.storm;
  if (!storm || !storm.thunder || !(storm.flashRatePerMin > 0)) return [];
  const n = poisson(rnd(seed, 'ltgN', k), (storm.flashRatePerMin * BIN_MS) / 60000);
  const out = [];
  const live = (cells || []).filter((c) => (c.strength ?? 1) > 0.05);
  const total = live.reduce((s, c) => s + (c.strength ?? 1), 0);
  for (let j = 0; j < n; j++) {
    const timeMs = k * BIN_MS + rnd(seed, 'ltgT', k, j) * BIN_MS;
    const kind = rnd(seed, 'ltgK', k, j) < IN_CLOUD_SHARE ? 'in-cloud' : 'cloud-ground';
    // the cell, by strength
    let cell = null;
    if (live.length) {
      let u = rnd(seed, 'ltgC', k, j) * total;
      for (const c of live) { u -= c.strength ?? 1; if (u <= 0) { cell = c; break; } }
      cell ||= live[live.length - 1];
    }
    const a = rnd(seed, 'ltgA', k, j) * Math.PI * 2;
    let x, z, y, rCell;
    if (cell) {
      const r = Math.sqrt(rnd(seed, 'ltgR', k, j)) * (kind === 'cloud-ground' ? cell.rainCore?.radiusM ?? cell.radiusM * 0.35 : cell.radiusM * 0.7);
      x = cell.x + Math.cos(a) * r; z = cell.z + Math.sin(a) * r; rCell = cell;
    } else {
      const r = 8000 + 22000 * rnd(seed, 'ltgR', k, j);
      x = Math.cos(a) * r; z = Math.sin(a) * r;
    }
    const base = cell ? (sample.clouds || []).reduce((m, c) => Math.min(m, c.baseM), Infinity) : groundM + 2500;
    const top = cell ? cell.topM : base + 6000;
    const b = Number.isFinite(base) ? base : groundM + 2500;
    if (kind === 'cloud-ground') y = groundM; // the ground point; the channel runs up to the cloud
    else y = b + 1000 + (Math.max(top - 1000, b + 1500) - b - 1000) * rnd(seed, 'ltgY', k, j);
    out.push({
      id: `ltg-${k}-${j}`, timeMs, kind, position: { x, y, z }, cellId: rCell ? rCell.id : null,
      cloudBaseM: b, strokeOffsetsMs: strokes(seed, k, j, kind),
      peakCandela: PEAK_CANDELA * (kind === 'in-cloud' ? IN_CLOUD_PEAK : 1) * (0.5 + rnd(seed, 'ltgP', k, j)),
    });
  }
  return out.sort((p, q) => p.timeMs - q.timeMs);
}

/** A flash's stroke times after its first (ms). */
function strokes(seed, k, j, kind) {
  let n;
  if (kind === 'cloud-ground') {
    // geometric with mean STROKES_MEAN: P(n) = p (1 - p)^(n - 1), p = 1 / mean
    const p = 1 / STROKES_MEAN, u = rnd(seed, 'ltgS', k, j);
    n = Math.min(STROKES_MAX, 1 + Math.floor(Math.log(1 - u) / Math.log(1 - p)));
  } else n = 2 + Math.floor(rnd(seed, 'ltgS', k, j) * 4);
  const out = [0];
  let t = 0;
  for (let i = 1; i < n; i++) {
    t += INTERSTROKE_MS * Math.exp(INTERSTROKE_SIGMA * normal(rnd(seed, 'ltgI', k, j, i, 0), rnd(seed, 'ltgI', k, j, i, 1)));
    out.push(t);
  }
  return out;
}

/**
 * The schedule. `weatherAt(tMs)` gives the sample (env.weatherAt), `cellsAt(tMs)` the storm cells then.
 */
export function createLightning({ seed = 1, weatherAt, cellsAt = () => [], groundM = 0 }) {
  const cache = new Map();
  const bin = (k) => {
    let v = cache.get(k);
    if (!v) {
      const tMid = (k + 0.5) * BIN_MS;
      v = binFlashes(seed, k, weatherAt(tMid), cellsAt(tMid), groundM);
      if (cache.size > 4096) cache.clear();
      cache.set(k, v);
    }
    return v;
  };
  /** Raw flashes beginning in [t0, t1). */
  const raw = (t0, t1) => {
    const out = [];
    for (let k = Math.floor(t0 / BIN_MS); k * BIN_MS < t1; k++) for (const f of bin(k)) if (f.timeMs >= t0 && f.timeMs < t1) out.push(f);
    return out;
  };
  /** The flashes beginning in [t0, t1), after the cap: exact, the same whatever was asked before. */
  function strikesBetween(t0, t1) {
    if (!(t1 > t0)) return [];
    const all = raw(t0 - MIN_GAP_MS, t1);
    return all.filter((f, i) => f.timeMs >= t0 && !(i > 0 && f.timeMs - all[i - 1].timeMs < MIN_GAP_MS));
  }
  /** The flash light's envelope (0..1) at tMs: the brightest flash then (those begun within the last 2 s). */
  function flashAt(tMs, { reduced = false } = {}) {
    let v = 0, last = null;
    for (const f of strikesBetween(tMs - 2000, tMs + 1)) {
      const e = (reduced ? glowEnvelope : envelope)(f, tMs);
      if (e > v) { v = e; last = f; }
    }
    return { flash: v, last };
  }
  return { strikesBetween, flashAt, raw };
}

/** A flash's light at tMs (0..1): each stroke rises over RISE_MS, then decays fast with a dimmer glow after it. */
export function envelope(flash, tMs) {
  const amp = flash.kind === 'in-cloud' ? IN_CLOUD_PEAK : 1;
  let v = 0;
  for (const o of flash.strokeOffsetsMs) {
    const dt = tMs - (flash.timeMs + o);
    if (dt < 0) continue;
    const s = dt < RISE_MS ? dt / RISE_MS : (1 - GLOW) * Math.exp(-(dt - RISE_MS) / DECAY_MS) + GLOW * Math.exp(-(dt - RISE_MS) / GLOW_MS);
    if (s > v) v = s;
  }
  return amp * v;
}

/** "Reduce flashes": the whole flash as one slow glow. */
export function glowEnvelope(flash, tMs) {
  const amp = (flash.kind === 'in-cloud' ? IN_CLOUD_PEAK : 1) * 0.35;
  const dt = tMs - flash.timeMs;
  if (dt < 0) return 0;
  return amp * (dt < GLOW_RISE_MS ? dt / GLOW_RISE_MS : Math.exp(-(dt - GLOW_RISE_MS) / GLOW_FALL_MS));
}

/**
 * A cloud-to-ground bolt's channel and branches, grown from the seed by random midpoint displacement: an array of
 * polylines ([{x, y, z}]), the main channel first. `top` and `ground` in world metres.
 */
export function growBolt(seed, id, top, ground, { generations = 6, jitter = 0.16, branchChance = 0.3, branchGenerations = 4 } = {}) {
  const lines = [];
  const grow = (a, b, gens, key) => {
    let pts = [a, b];
    for (let g = 0; g < gens; g++) {
      const next = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const p = pts[i], q = pts[i + 1];
        const len = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
        const d = jitter * len;
        next.push({
          x: (p.x + q.x) / 2 + (rnd(seed, 'bolt', id, key, g, i, 0) - 0.5) * 2 * d,
          y: (p.y + q.y) / 2 + (rnd(seed, 'bolt', id, key, g, i, 1) - 0.5) * d,
          z: (p.z + q.z) / 2 + (rnd(seed, 'bolt', id, key, g, i, 2) - 0.5) * 2 * d,
        }, q);
      }
      pts = next;
    }
    return pts;
  };
  const main = grow(top, ground, generations, 'main');
  lines.push(main);
  // branches leave the upper two thirds of the channel, downward and outward, a third to a half of the way down
  for (let i = 1; i < main.length * 0.66; i++) {
    if (rnd(seed, 'branch', id, i) >= branchChance / 4) continue;
    const p = main[i], drop = (p.y - ground.y) * (0.3 + 0.2 * rnd(seed, 'branch', id, i, 'len'));
    const a = rnd(seed, 'branch', id, i, 'dir') * Math.PI * 2;
    const end = { x: p.x + Math.cos(a) * drop * 0.6, y: p.y - drop, z: p.z + Math.sin(a) * drop * 0.6 };
    lines.push(grow(p, end, branchGenerations, `b${i}`));
  }
  return lines;
}
