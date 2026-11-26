// The cloud field (plan 01, section 7.9; task T6.1): one description of the clouds that every renderer, the cloud
// shadow, the light and env.at() read, so a cloud is the same whatever draws it. Pure JavaScript, no renderer.
//
//   layers      up to four, from the weather sample (section 6.4): each a spherical shell on the planet sphere
//               (base and top above sea level), with a genus, its extinction, a vertical profile, a cover and the
//               wind at its height
//   maps        two tileable 512 x 512 weather maps from the seed (src/weather/clouds/noise.js): A cumuliform, B
//               stratiform. A layer's cover is imposed by a threshold on its map's noise, read off the noise's own
//               distribution, so the share of the ground under cloud equals the requested cover
//   advection   each layer is carried by the wind at its height: the displacement is the integral of the weather's
//               wind over time from the last local midnight, tabulated by the hour, so any time reached any way
//               gives the same field (section 11.2's determinism)
//   cells       storm cells as a deterministic list from the seed and the time, drifting with the 700 hPa wind;
//               rain shafts, lightning and the dust front (phase 7) refer to the same cells
//
// The CPU queries (densityAt, opticalDepth, transmittanceToLight, coverAbove) are the oracle for every renderer.
//
// World: metres, x east, y up, z south; the planet's centre (0, -(base + R), 0), R = EFFECTIVE_RADIUS (section 7.4.1);
// a layer's horizontal coordinates are the world x and z (on the planet sphere the difference from arc length is
// 0.05 % at 400 km).
import { EFFECTIVE_RADIUS } from '../core/earth.js';
import { hash32 } from '../core/rng.js';
import { zonedParts } from '../core/time.js';
import { cumuliformMap, stratiformMap, sampleMap } from './clouds/noise.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const rnd = (seed, ...k) => hash32(seed, ...k) / 4294967296;
const H = 3600000;
const DEG = Math.PI / 180;
/** light.js DIRECT_SCALE (repeated: the field has no import of the light model). */
export const SUN_DIRECT_SCALE = 1 - 0.85 * 0.85;

/** Weather-map size, texels a side. */
export const MAP_SIZE = 512;
/** Tile sizes of the two maps, metres: cumulus cells of 0.5 to 3 km on A; stratiform lumps of several km on B. */
export const MAP_TILE_M = { A: 24000, B: 60000 };
/** The second sample of each map (scale and rotation) that breaks the tiling. */
export const SECOND = { scale: 2.71, weight: 0.28, angle: 37 * DEG, shift: 0.37 };
/**
 * The third, small-scale sample (the review of phase 6): a cloud's edge is where the combined noise crosses the
 * threshold, and with two large-scale samples it was a long smooth curve, a cut-out. A sample at 1 / 3.7 of the tile,
 * turned another way, puts lumps of a few hundred metres on every edge (and in the field the shadow map, the CPU
 * queries and all three renderers read, so they still agree; the cover still comes from the combined noise's own
 * quantiles).
 */
export const THIRD = { scale: 1 / 3.7, weight: 0.15, angle: 71 * DEG, shift: 0.61 };
/** The fourth, finest sample: lumps of tens to a few hundred metres on the edges seen from 2 km. */
export const FOURTH = { scale: 1 / 14.3, weight: 0.08, angle: 113 * DEG, shift: 0.23 };

/**
 * Each genus: extinction in the cloud's core (per metre, 550 nm; for water cloud 3 LWC / (2 rho r_eff): 0.2 to 1 g/m3
 * of liquid water in droplets of 8 to 10 um gives 0.04 to 0.15, a visibility of 25 to 100 m inside; cirrus a few
 * kilometres), the map it uses, its scale on the map, its vertical profile, the softness of its
 * edges (in map units), and how much it is stretched along the wind.
 */
export const GENERA = {
  cu: { sigma: 0.07, map: 'A', scale: 1, profile: 'cumulus', soft: 0.12, stretch: 1 },
  tcu: { sigma: 0.08, map: 'A', scale: 1.3, profile: 'cumulus', soft: 0.07, stretch: 1 },
  cb: { sigma: 0.1, map: 'A', scale: 1.8, profile: 'cumulus', soft: 0.06, stretch: 1 },
  sc: { sigma: 0.06, map: 'A', scale: 1.6, profile: 'stratus', soft: 0.14, stretch: 1.3 },
  st: { sigma: 0.04, map: 'B', scale: 0.6, profile: 'stratus', soft: 0.2, stretch: 1.2 },
  ac: { sigma: 0.03, map: 'A', scale: 0.45, profile: 'stratus', soft: 0.1, stretch: 1.2 },
  as: { sigma: 0.015, map: 'B', scale: 0.8, profile: 'stratus', soft: 0.22, stretch: 1.5 },
  ci: { sigma: 0.0006, map: 'B', scale: 0.5, profile: 'cirrus', soft: 0.12, stretch: 6 },
  cs: { sigma: 0.0005, map: 'B', scale: 1.2, profile: 'cirrus', soft: 0.25, stretch: 3 },
};
export const PROFILES = ['cumulus', 'stratus', 'cirrus'];
/**
 * A cumulus column's top (height fraction) where the coverage is c: c ** CUMULUS_TOP. With 1 the top rises across the
 * whole cloud, so the column (and its optical depth) keeps growing toward the middle and the sides slope (the review
 * of phase 6: 0.65 reached a third of the height within 50 m of the edge, pillars with an even grey base).
 */
export const CUMULUS_TOP = 0.85;
/** A cumulus' density at its very edge, as a share of its core's (rising to the core's by c = 0.35): its margin thins
 * out instead of standing as a translucent skirt with a sharp outer edge (the review of phase 6; 0.35 by c = 0.25). */
export const CU_EDGE = 0.08;
const CONVECTIVE = new Set(['cu', 'tcu', 'cb']);

/**
 * The vertical profile: density 0..1 at height fraction f (0 base, 1 top) where the map's coverage is c (0 at the
 * cloud's edge, 1 in its core). Cumulus: flat bases, tops that rise with c and round off, thin edges. Stratus: a sheet
 * that thins toward its edges about its middle. Cirrus: a thin sheet whose density follows c.
 */
export function profileDensity(kind, f, c) {
  if (c <= 0 || f < 0 || f > 1) return 0;
  if (kind === 'cumulus') {
    const top = c ** CUMULUS_TOP;
    return smoothstep(0, 0.06, f) * (1 - smoothstep(top * 0.7, top, f)) * (CU_EDGE + (1 - CU_EDGE) * smoothstep(0, 0.35, c));
  }
  if (kind === 'stratus') {
    const half = 0.5 * c ** 0.8;
    return (1 - smoothstep(half * 0.6, half, Math.abs(f - 0.5))) * (0.5 + 0.5 * c);
  }
  return c * (1 - smoothstep(0.35, 0.5, Math.abs(f - 0.5)));
}

/** The column integral of profileDensity over f in 0..1, numerically (256 steps). */
export function columnIntegral(kind, c, n = 256) {
  let s = 0;
  for (let i = 0; i < n; i++) s += profileDensity(kind, (i + 0.5) / n, c);
  return s / n;
}

/**
 * A quartic fit of columnIntegral(kind, c) in s = c ** FIT_POW (least squares over 129 points), with no constant term: the
 * Low renderer and the shadow map's coarse ring use it as each column's analytic thickness. { kind: [a1..a4] }.
 */
/** The fit's variable is c ** FIT_POW (0.5 until the cumulus profile's review: its column now starts as about c ** 2.85
 * and a quartic in sqrt(c) missed it by 0.026). */
export const FIT_POW = 0.7;
export const COLUMN_FIT = (() => {
  const out = {};
  const K = 4;
  for (const kind of PROFILES) {
    const M = Array.from({ length: K }, () => new Array(K).fill(0)), r = new Array(K).fill(0);
    for (let i = 0; i <= 128; i++) {
      const c = i / 128, y = columnIntegral(kind, c), q = c ** FIT_POW;
      const p = Array.from({ length: K }, (_, k) => q ** (k + 1));
      for (let a = 0; a < K; a++) { r[a] += p[a] * y; for (let b = 0; b < K; b++) M[a][b] += p[a] * p[b]; }
    }
    out[kind] = solve(M, r);
  }
  return out;
})();
export const columnFit = (kind, c) => {
  const a = COLUMN_FIT[kind], x = clamp(c, 0, 1) ** FIT_POW;
  return Math.max(0, x * (a[0] + x * (a[1] + x * (a[2] + x * a[3]))));
};

/** Gauss-Jordan with partial pivoting: M x = r. */
function solve(M, r) {
  const n = r.length, A = M.map((row, i) => [...row, r[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k;
    [A[i], A[p]] = [A[p], A[i]];
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      const f = A[k][i] / A[i][i];
      for (let j = i; j <= n; j++) A[k][j] -= f * A[i][j];
    }
  }
  return A.map((row, i) => row[n] / row[i]);
}

// ------------------------------------------------------------------ the maps and their distribution

const mapCache = new Map();
/**
 * The two weather maps for a seed (cached: about a tenth of a second to make), with each combined noise's quantiles:
 * { A, B: Float32Array(N * N), N, quantiles: { A, B: Float32Array(1025) }, ms }.
 */
export function weatherMaps(seed = 1, N = MAP_SIZE) {
  const key = `${seed}|${N}`;
  if (mapCache.has(key)) return mapCache.get(key);
  const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
  const maps = { N, A: cumuliformMap(N, seed), B: stratiformMap(N, seed), quantiles: {} };
  for (const m of ['A', 'B']) maps.quantiles[m] = quantilesOf(maps[m], N, seed, m);
  maps.ms = typeof performance !== 'undefined' ? performance.now() - t0 : 0;
  mapCache.set(key, maps);
  return maps;
}

/** The combined noise of a map at map coordinates (u, v) in tiles: three samples, the second larger and the third smaller, each turned. */
export function combinedNoise(map, N, u, v) {
  const c = Math.cos(SECOND.angle), s = Math.sin(SECOND.angle);
  const u2 = (c * u - s * v) / SECOND.scale + SECOND.shift, v2 = (s * u + c * v) / SECOND.scale + SECOND.shift;
  const c3 = Math.cos(THIRD.angle), s3 = Math.sin(THIRD.angle);
  const u3 = (c3 * u - s3 * v) / THIRD.scale + THIRD.shift, v3 = (s3 * u + c3 * v) / THIRD.scale + THIRD.shift;
  const c4 = Math.cos(FOURTH.angle), s4 = Math.sin(FOURTH.angle);
  const u4 = (c4 * u - s4 * v) / FOURTH.scale + FOURTH.shift, v4 = (s4 * u + c4 * v) / FOURTH.scale + FOURTH.shift;
  return (1 - SECOND.weight - THIRD.weight - FOURTH.weight) * sampleMap(map, N, u, v) + SECOND.weight * sampleMap(map, N, u2, v2)
    + THIRD.weight * sampleMap(map, N, u3, v3) + FOURTH.weight * sampleMap(map, N, u4, v4);
}

/** 1025 quantiles of the combined noise over 65,536 deterministic points spread across many tiles. */
function quantilesOf(map, N, seed, key) {
  const n = 65536, v = new Float32Array(n);
  for (let i = 0; i < n; i++) v[i] = combinedNoise(map, N, rnd(seed, 'q', key, i, 0) * 37, rnd(seed, 'q', key, i, 1) * 37);
  v.sort();
  const q = new Float32Array(1025);
  for (let k = 0; k <= 1024; k++) q[k] = v[Math.min(n - 1, Math.round((k / 1024) * (n - 1)))];
  return q;
}

/** The noise value below which a fraction `p` of the map lies. */
export function quantile(q, p) {
  const x = clamp(p, 0, 1) * 1024, i = Math.min(1023, Math.floor(x)), f = x - i;
  return q[i] + (q[i + 1] - q[i]) * f;
}

/**
 * The threshold that leaves `cover` of the map under cloud: coverage = clamp((noise - threshold) / soft, 0, 1) is
 * above zero on that share of the ground. At cover 1 the threshold drops below the noise's minimum so even the
 * thinnest part of an overcast keeps some depth (coverage at least 0.3).
 */
export function thresholdFor(q, cover, soft) {
  if (cover >= 1) return q[0] - 0.3 * soft;
  return quantile(q, 1 - cover) - 0.3 * soft * smoothstep(0.9, 1, cover);
}

// ------------------------------------------------------------------ winds and advection

/** Standard heights of the pressure levels, metres above sea level (src/weather/derive.js LEVEL_HEIGHT). */
const LEVELS = [[850, 1457], [700, 3012], [500, 5574], [300, 9164]];
/** Heights at which the displacement is tabulated: 10 m above the ground, then the four levels. */
const TABLE_HEIGHTS = (groundM) => [groundM + 10, ...LEVELS.map(([, h]) => Math.max(h, groundM + 100))];

/**
 * The wind (world x, z in m/s; the direction it blows toward) at height `altM` above sea level, from a weather
 * sample: its levels aloft where it has them, else the surface wind veered 20 degrees and scaled by a power law (the
 * fallback of src/weather/derive.js), linear in height between them.
 */
export function windAt(sample, altM, groundM) {
  const sfc = sample.wind;
  const level = (lv, h) => {
    const w = (sample.windAloft || []).find((x) => x.level === lv);
    if (w) return { dirDeg: w.dirDeg, speedMs: w.speedMs };
    return { dirDeg: (sfc.dirDeg + 20) % 360, speedMs: sfc.speedMs * (Math.max(h - groundM, 10) / 10) ** 0.143 };
  };
  const pts = [{ h: groundM + 10, ...sfc }, ...LEVELS.map(([lv, h]) => ({ h: Math.max(h, groundM + 100), ...level(lv, Math.max(h, groundM + 100)) }))];
  const vec = (p) => { const to = (p.dirDeg + 180) * DEG; return [Math.sin(to) * p.speedMs, -Math.cos(to) * p.speedMs]; };
  if (altM <= pts[0].h) return vec(pts[0]);
  for (let i = 1; i < pts.length; i++) {
    if (altM <= pts[i].h) {
      const a = vec(pts[i - 1]), b = vec(pts[i]), f = (altM - pts[i - 1].h) / Math.max(pts[i].h - pts[i - 1].h, 1);
      return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    }
  }
  return vec(pts[pts.length - 1]);
}

/**
 * Advection (section 7.9): the displacement of the air at a height since the anchor, the last local midnight in the
 * city's zone, as the integral of the weather's wind, which the weather interpolates linearly between hours: the
 * table holds the wind at each full hour, and the integral between two hours is exact for that interpolation. So the
 * same instant gives the same displacement whatever path reached it. At local midnight the anchor moves and the
 * field jumps once (the orchestrator's decision C3).
 * @param {{ sampleAt: (t: number) => object, groundM: number, zone: string }} o
 */
export function createAdvection({ sampleAt, groundM, zone = 'UTC' }) {
  const heights = TABLE_HEIGHTS(groundM);
  const tables = new Map(); // anchor -> { winds: [hourIndex] -> [[vx, vz] per height], cum: [hourIndex] -> [[dx, dz] per height] }
  const windsAt = (t) => { const s = sampleAt(t); return heights.map((h) => windAt(s, h, groundM)); };

  function anchorOf(t) {
    const p = zonedParts(t, zone);
    const midnight = t - ((p.hour * 60 + p.minute) * 60 + p.second) * 1000 - (((t % 1000) + 1000) % 1000);
    return midnight;
  }
  function table(anchor) {
    if (!tables.has(anchor)) {
      if (tables.size > 8) tables.delete(tables.keys().next().value);
      tables.set(anchor, { winds: [windsAt(anchor)], cum: [heights.map(() => [0, 0])] });
    }
    return tables.get(anchor);
  }
  /** Displacement [dx, dz] at each tabulated height at time t. */
  function displacements(t) {
    const anchor = anchorOf(t), tb = table(anchor);
    const s = (t - anchor) / 1000, hours = s / 3600, k = Math.floor(hours);
    while (tb.cum.length <= k + 1) {
      const i = tb.cum.length;
      tb.winds[i] = windsAt(anchor + i * H);
      tb.cum[i] = tb.cum[i - 1].map((d, j) => [d[0] + 1800 * (tb.winds[i - 1][j][0] + tb.winds[i][j][0]), d[1] + 1800 * (tb.winds[i - 1][j][1] + tb.winds[i][j][1])]);
    }
    const ds = (hours - k) * 3600; // seconds into hour k
    return tb.cum[k].map((d, j) => {
      const w0 = tb.winds[k][j], w1 = tb.winds[k + 1][j];
      return [d[0] + w0[0] * ds + ((w1[0] - w0[0]) * ds * ds) / 7200, d[1] + w0[1] * ds + ((w1[1] - w0[1]) * ds * ds) / 7200];
    });
  }
  return {
    heights,
    anchorOf,
    /** [dx, dz] metres at height altM (above sea level) and time t, linear in height between the tabulated heights. */
    at(altM, t) {
      const d = displacements(t);
      if (altM <= heights[0]) return d[0].slice();
      for (let i = 1; i < heights.length; i++) {
        if (altM <= heights[i]) {
          const f = (altM - heights[i - 1]) / Math.max(heights[i] - heights[i - 1], 1);
          return [d[i - 1][0] + (d[i][0] - d[i - 1][0]) * f, d[i - 1][1] + (d[i][1] - d[i - 1][1]) * f];
        }
      }
      return d[d.length - 1].slice();
    },
    /** The weather changed: forget the tables. */
    reset() { tables.clear(); },
  };
}

// ------------------------------------------------------------------ storm cells

/** A new cell can start in each bin of this many minutes. */
export const CELL_BIN_MIN = 20;
const CELL_LIFE_MIN = [50, 100];
/** Cells start within this distance of the city origin (in the 700 hPa air's frame). */
export const CELL_RANGE_M = 40000;

/**
 * The storm cells alive at time t (section 7.9): a deterministic list from the seed, born in 20-minute bins so the
 * number alive averages `count`, each living 50 to 100 minutes (growing for its first quarter, mature, dissipating for
 * its last third) and drifting with the 700 hPa air. `displaced(t)` gives that air's displacement [dx, dz] at t.
 * Each: { id, x, z (world, metres), radiusM, topM (above sea level), ageS, lifeS, stage, strength (0..1), rainCore }.
 */
export function stormCells({ seed, count, t, baseM, topM, displaced }) {
  if (!(count > 0)) return [];
  const bin = CELL_BIN_MIN * 60000, meanLife = ((CELL_LIFE_MIN[0] + CELL_LIFE_MIN[1]) / 2) * 60000;
  const perBin = (count * bin) / meanLife; // expected births per bin
  const k1 = Math.floor(t / bin), k0 = Math.floor((t - CELL_LIFE_MIN[1] * 60000) / bin);
  const dNow = displaced(t);
  const out = [];
  for (let k = k0; k <= k1; k++) {
    const n = Math.floor(perBin) + (rnd(seed, 'cellN', k) < perBin % 1 ? 1 : 0);
    for (let j = 0; j < n; j++) {
      const born = k * bin + rnd(seed, 'cellT', k, j) * bin;
      const life = (CELL_LIFE_MIN[0] + (CELL_LIFE_MIN[1] - CELL_LIFE_MIN[0]) * rnd(seed, 'cellL', k, j)) * 60000;
      const age = t - born;
      if (age < 0 || age >= life) continue;
      const a = rnd(seed, 'cellA', k, j) * Math.PI * 2, r = Math.sqrt(rnd(seed, 'cellR', k, j)) * CELL_RANGE_M;
      const dBorn = displaced(born);
      const f = age / life;
      const strength = f < 0.25 ? smoothstep(0, 0.25, f) : f > 2 / 3 ? 1 - smoothstep(2 / 3, 1, f) : 1;
      const radiusM = 2500 + 3000 * rnd(seed, 'cellS', k, j);
      out.push({
        id: `cell-${k}-${j}`,
        x: Math.cos(a) * r + dNow[0] - dBorn[0], z: Math.sin(a) * r + dNow[1] - dBorn[1],
        radiusM: radiusM * (0.6 + 0.4 * strength), topM: baseM + (topM - baseM) * (0.4 + 0.6 * strength),
        ageS: age / 1000, lifeS: life / 1000, stage: f < 0.25 ? 'growing' : f > 2 / 3 ? 'dissipating' : 'mature', strength,
        rainCore: { radiusM: radiusM * 0.35, rateMmH: f >= 0.2 && f < 0.85 ? 10 + 40 * strength * rnd(seed, 'cellRain', k, j) : 0 },
      });
    }
  }
  return out;
}

// ------------------------------------------------------------------ the field

/**
 * @param {{ groundM: number, seed?: number, maps?: object }} o  groundM: the scene's y = 0 above sea level (city.base)
 */
export function createCloudField({ groundM, seed = 1, maps = null }) {
  const R = EFFECTIVE_RADIUS;
  const centre = [0, -(groundM + R), 0];
  let M = maps || null;
  const field = {
    groundM, seed, centre,
    /** The layers in use (lowest first); each with what the renderers need. */
    layers: [],
    cells: [],
    timeMs: 0,
    get maps() { return (M ||= weatherMaps(seed)); },

    /**
     * Take the weather at time t: `weather` a WeatherSample, `advection` from createAdvection (null: no displacement).
     * Returns the field.
     */
    set(weather, t, advection = null) {
      const maps = field.maps;
      field.timeMs = t;
      const clouds = (weather && weather.clouds) || [];
      field.layers = clouds.slice(0, 4).filter((c) => c.cover > 0 && c.topM > c.baseM).map((c, i) => {
        const g = GENERA[c.genus] || GENERA.sc;
        const mid = (c.baseM + c.topM) / 2;
        const d = advection ? advection.at(mid, t) : [0, 0];
        const w = windAt(weather, mid, groundM);
        const speed = Math.hypot(w[0], w[1]);
        // a layer's own place on its map, so layers on one map do not line up
        const offset = [rnd(seed, 'layer', c.genus, i, 0), rnd(seed, 'layer', c.genus, i, 1)];
        return {
          index: i, genus: c.genus, baseM: c.baseM, topM: c.topM, cover: c.cover, sigma: g.sigma, map: g.map,
          profile: g.profile, kind: PROFILES.indexOf(g.profile), soft: g.soft,
          tileM: MAP_TILE_M[g.map] * g.scale, stretch: g.stretch,
          // the stretch runs along the wind (cirrus streaks); calm: east-west
          windDir: speed > 0.1 ? [w[0] / speed, w[1] / speed] : [1, 0], windMs: w, speedMs: speed,
          threshold: thresholdFor(maps.quantiles[g.map], c.cover, g.soft),
          offset, displacement: d, convective: CONVECTIVE.has(c.genus),
        };
      });
      const cb = field.layers.find((l) => l.genus === 'cb' || l.genus === 'tcu');
      const count = weather && weather.storm ? weather.storm.cells : 0;
      field.cells = cb && count > 0 ? stormCells({
        seed, count, t, baseM: cb.baseM, topM: cb.topM,
        displaced: (tt) => (advection ? advection.at(3012, tt) : [0, 0]),
      }) : [];
      return field;
    },

    /** Map coordinates (u, v), in tiles, of world (x, z) for a layer. */
    mapUv(L, x, z) {
      const fx = x - L.displacement[0], fz = z - L.displacement[1];
      const a = fx * L.windDir[0] + fz * L.windDir[1], b = -fx * L.windDir[1] + fz * L.windDir[0];
      return [b / L.tileM + L.offset[0], a / (L.tileM * L.stretch) + L.offset[1]];
    },
    /** The raw combined noise of a layer's map at world (x, z). */
    noise(L, x, z) {
      const maps = field.maps;
      const [u, v] = field.mapUv(L, x, z);
      return combinedNoise(maps[L.map], maps.N, u, v);
    },
    /** A layer's coverage at world (x, z): 0 outside the cloud, rising to 1 in its core (cells add theirs to cb). */
    coverage(L, x, z) {
      let c = clamp((field.noise(L, x, z) - L.threshold) / L.soft, 0, 1);
      if (L.convective && field.cells.length && (L.genus === 'cb' || L.genus === 'tcu')) c = Math.max(c, field.cellInfluence(x, z));
      return c;
    },
    /** 0..1: how much a storm cell stands at (x, z). */
    cellInfluence(x, z) {
      let v = 0;
      for (const cell of field.cells) {
        const d = Math.hypot(x - cell.x, z - cell.z) / cell.radiusM;
        v = Math.max(v, cell.strength * (1 - smoothstep(0.5, 1, d)));
      }
      return v;
    },
    /** Height above sea level of a world position. */
    altitudeOf(p) { return Math.hypot(p.x - centre[0], p.y - centre[1], p.z - centre[2]) - R; },

    /** Extinction per metre at a world position (all layers). */
    densityAt(p) {
      const alt = field.altitudeOf(p);
      let s = 0;
      for (const L of field.layers) {
        if (alt < L.baseM || alt > L.topM) continue;
        const c = field.coverage(L, p.x, p.z);
        if (c <= 0) continue;
        s += L.sigma * profileDensity(L.profile, (alt - L.baseM) / (L.topM - L.baseM), c);
      }
      return s;
    },
    /** Vertical optical depth of one layer's column at world (x, z) (the analytic thickness of the column model). */
    columnDepth(L, x, z) {
      return L.sigma * (L.topM - L.baseM) * columnIntegral(L.profile, field.coverage(L, x, z), 64);
    },

    /**
     * Optical depth along a ray from `o` (world {x, y, z}) in unit direction `d`, up to `maxDist` metres: each layer's
     * stretch of the ray between its shells, integrated with `steps` midpoint samples. Optionally only layers in
     * `only` (a set of indices).
     */
    opticalDepth(o, d, maxDist = Infinity, { steps = 48, only = null } = {}) {
      let tau = 0;
      for (const L of field.layers) {
        if (only && !only.has(L.index)) continue;
        for (const [t0, t1] of shellSegments(o, d, centre, R + L.baseM, R + L.topM)) {
          const a = t0, b = Math.min(t1, maxDist);
          if (b <= a) continue;
          const dt = (b - a) / steps;
          let s = 0;
          for (let i = 0; i < steps; i++) {
            const t = a + (i + 0.5) * dt;
            const p = { x: o.x + d.x * t, y: o.y + d.y * t, z: o.z + d.z * t };
            const alt = field.altitudeOf(p);
            const c = field.coverage(L, p.x, p.z);
            if (c > 0) s += profileDensity(L.profile, (alt - L.baseM) / (L.topM - L.baseM), c);
          }
          tau += L.sigma * s * dt;
        }
      }
      return tau;
    },
    /** Direct-beam transmittance from a world position toward a light (unit direction): extinction alone. */
    transmittanceToLight(p, dir, o = {}) { return Math.exp(-field.opticalDepth(p, dir, Infinity, o)); },
    /** The key light at a world position through cloud, as the renderers light the scene: the beam's depth delta-scaled (light.js DIRECT_SCALE, 1 - 0.85^2). */
    sunTransmittance(p, dir, o = {}) { return Math.exp(-SUN_DIRECT_SCALE * field.opticalDepth(p, dir, Infinity, o)); },
    /** 0..1: the opacity of the cloud overhead (1 - the product of each layer's vertical transmittance above p). */
    coverAbove(p) {
      const alt = field.altitudeOf(p);
      let t = 1;
      for (const L of field.layers) {
        if (L.topM <= alt) continue;
        const c = field.coverage(L, p.x, p.z);
        if (c <= 0) continue;
        const from = clamp((alt - L.baseM) / (L.topM - L.baseM), 0, 1);
        let s = 0;
        const n = 32;
        for (let i = 0; i < n; i++) s += profileDensity(L.profile, from + ((1 - from) * (i + 0.5)) / n, c);
        t *= Math.exp(-L.sigma * (L.topM - L.baseM) * (1 - from) * (s / n));
      }
      return 1 - t;
    },
    /** The share of the ground (a square of `extentM` about (cx, cz), n x n points) where a layer's coverage is above zero. */
    realizedCover(L, { n = 200, extentM = 200000, cx = 0, cz = 0 } = {}) {
      let k = 0;
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const x = cx + ((i + 0.5) / n - 0.5) * extentM, z = cz + ((j + 0.5) / n - 0.5) * extentM;
        if (field.coverage(L, x, z) > 0) k++;
      }
      return k / (n * n);
    },
    /** Whether any layer is present. */
    get cloudy() { return field.layers.length > 0; },
    /**
     * Each layer's cover and mean vertical optical depth over its footprint (from its map's distribution, not from
     * any one place): what the light under cloud (src/weather/clouds/light.js) and the exposure prior need. Depends on
     * the weather only. [{ index, genus, cover, tau, baseM, topM }]
     */
    summary() {
      const maps = field.maps;
      return field.layers.map((L) => ({ index: L.index, genus: L.genus, cover: L.cover, baseM: L.baseM, topM: L.topM, tau: meanColumnDepth(L, maps.quantiles[L.map]) }));
    },
  };
  return field;
}

/** A layer's mean vertical optical depth over its footprint, from its map's quantiles. */
export function meanColumnDepth(L, q) {
  let s = 0, n = 0;
  for (let k = 0; k <= 1024; k++) {
    const c = clamp((q[k] - L.threshold) / L.soft, 0, 1);
    if (c <= 0) continue;
    s += columnFit(L.profile, c); n++;
  }
  return n ? (L.sigma * (L.topM - L.baseM) * s) / n : 0;
}

/** The parts of a ray (origin o, unit direction d) inside the shell between radii r0 < r1 about centre c: [[t0, t1], ...], t >= 0. */
export function shellSegments(o, d, c, r0, r1) {
  const ox = o.x - c[0], oy = o.y - c[1], oz = o.z - c[2];
  const b = ox * d.x + oy * d.y + oz * d.z;
  const oo = ox * ox + oy * oy + oz * oz;
  const hit = (r) => { const disc = b * b - (oo - r * r); if (disc < 0) return null; const s = Math.sqrt(disc); return [-b - s, -b + s]; };
  const outer = hit(r1);
  if (!outer) return [];
  const inner = hit(r0);
  const segs = [];
  const add = (a, z) => { const t0 = Math.max(a, 0), t1 = z; if (t1 > t0) segs.push([t0, t1]); };
  if (!inner) add(outer[0], outer[1]);
  else { add(outer[0], inner[0]); add(inner[1], outer[1]); }
  return segs;
}

/** The orchestrator's decision C2: the pattern's seed is the explicit one (?seed=, freeze({ seed })) or 1. */
export const DEFAULT_CLOUD_SEED = 1;
