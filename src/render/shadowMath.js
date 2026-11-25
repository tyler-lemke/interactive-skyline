// The arithmetic of the shadows (plan 01, section 7.6; task T3.6), kept apart from three.js so it can be unit-tested
// (tests/unit/render/shadowMath.test.js): how far the cascades reach, where they split, how each one is fitted
// around its slice of the view and snapped to its own texel grid, when a cascade must be drawn again, and the far
// terrain shadow's march over a height field (the CPU twin of the GPU pass in src/render/shadows.js).
//
// Vectors are plain [x, y, z] arrays in world metres (x east, y up, z south). Light space is the frame a
// directional light's shadow camera uses: +z toward the light, x = up x z, y = z x x (three's Matrix4.lookAt and
// Object3D.lookAt for a camera give the same axes).

const DEG = Math.PI / 180;
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

/** Angle between two unit vectors, degrees. */
export const angleDeg = (a, b) => Math.acos(clamp(dot(a, b), -1, 1)) / DEG;

/** The cascades stop above this height above the ground: no building shadow is resolvable from there (7.6). */
export const CASCADES_OFF_ABOVE_M = 6000;
/** The first split (7.6): street-level and car-interior shadows stay sharp. */
export const FIRST_SPLIT_M = 250;

/**
 * How far the cascades reach: clamp(4 h + 2 km, 3 km, the preset's limit), quantized up to 250 m so a smooth climb
 * redraws the cascades at steps, not every frame; null above 6 km (cascades off).
 */
export function maxFarM(heightAboveGroundM, presetMaxM) {
  const h = Math.max(0, heightAboveGroundM);
  if (h > CASCADES_OFF_ABOVE_M) return null;
  const want = clamp(4 * h + 2000, 3000, presetMaxM);
  return Math.min(presetMaxM, Math.ceil(want / 250) * 250);
}

/**
 * Where the view's depth range starts to matter: nothing that casts or receives a shadow (between yMin and yMax)
 * is nearer than its vertical distance below the camera, and a point's view depth is at least 0.9 times its
 * distance inside the field of view. Quantized down to 100 m.
 */
export function startDepthM(cameraY, yMax, cameraNear) {
  const d = 0.9 * (cameraY - yMax);
  return Math.max(cameraNear, Math.floor(Math.max(0, d) / 100) * 100);
}

/**
 * The n cascades' view-depth boundaries: [start, b1, ..., b(n-1), far]. Each inner boundary is the larger of the
 * plan's split (geometric from 250 m to far) and a logarithmic split from `start` (so that, seen from high above, the
 * first cascade is not spent on empty air between the camera and the roofs).
 */
export function cascadeSplits(n, start, far, first = FIRST_SPLIT_M) {
  const out = [start];
  for (let i = 1; i < n; i++) {
    const plan = n > 1 ? first * (far / first) ** ((i - 1) / (n - 1)) : far;
    const log = start * (far / Math.max(start, 1e-3)) ** (i / n);
    out.push(Math.min(far, Math.max(plan, log, out[i - 1] + 1)));
  }
  out.push(far);
  return out;
}

/** The fade between cascade i and i+1 spans 10 % of the boundary's depth (half on either side). */
export const fadeMarginM = (boundaryM) => 0.1 * boundaryM;

/**
 * Per-cascade depth windows for the shader and for fitting: { lo, loFull, hiFull, hi } in metres of view depth.
 * Inside [loFull, hiFull] the cascade has full weight; it ramps linearly to 0 at lo and hi, and neighbours overlap
 * exactly over each ramp, so their weights sum to 1. The last cascade fades out over its margin before `far`.
 */
export function cascadeWindows(splits) {
  const n = splits.length - 1, out = [];
  for (let i = 0; i < n; i++) {
    const a = splits[i], b = splits[i + 1];
    const mLo = i === 0 ? 0 : fadeMarginM(a), mHi = fadeMarginM(b);
    const lo = i === 0 ? 0 : a - mLo / 2, loFull = i === 0 ? 0 : a + mLo / 2;
    const hi = i === n - 1 ? b : b + mHi / 2, hiFull = i === n - 1 ? b - mHi : b - mHi / 2;
    out.push({ lo, loFull, hiFull, hi, fitNear: i === 0 ? a : lo, fitFar: hi });
  }
  return out;
}

/** The weight of one cascade at view depth d (the shader's formula). */
export function cascadeWeight(w, d) {
  if (d < w.lo || d > w.hi) return 0;
  const up = w.loFull > w.lo ? clamp((d - w.lo) / (w.loFull - w.lo), 0, 1) : 1;
  const down = w.hi > w.hiFull ? clamp((w.hi - d) / (w.hi - w.hiFull), 0, 1) : 1;
  return up * down;
}

/** The light-space axes for a unit direction toward the light. */
export function lightBasis(dir) {
  const z = norm(dir);
  const up = Math.abs(z[1]) > 0.9999 ? [0, 0, -1] : [0, 1, 0];
  const x = norm(cross(up, z));
  return { x, y: cross(z, x), z };
}
export const toLight = (b, p) => [dot(p, b.x), dot(p, b.y), dot(p, b.z)];
export const fromLight = (b, l) => [0, 1, 2].map((k) => b.x[k] * l[0] + b.y[k] * l[1] + b.z[k] * l[2]);

/**
 * The 8 world corners of the view frustum between view depths dNear and dFar. `cam`: { position, right, up,
 * forward } (unit world vectors) and the half-angle tangents tanH, tanV. Order: near (+x+y, +x-y, -x-y, -x+y), far
 * in the same order.
 */
export function sliceCorners(cam, dNear, dFar) {
  const out = [];
  for (const d of [dNear, dFar]) {
    for (const [sx, sy] of [[1, 1], [1, -1], [-1, -1], [-1, 1]]) {
      const a = sx * d * cam.tanH, b = sy * d * cam.tanV;
      out.push([0, 1, 2].map((k) => cam.position[k] + cam.right[k] * a + cam.up[k] * b + cam.forward[k] * d));
    }
  }
  return out;
}

const EDGES = [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]];

/**
 * The vertices of the part of a frustum slice that lies between the heights yMin and yMax (where shadows are cast
 * and received): the corners inside that slab and the edges' crossings of its two planes. Empty when the slice
 * misses the slab (all sky, or all below the ground).
 */
export function clipToSlab(corners, yMin, yMax) {
  const out = corners.filter((p) => p[1] >= yMin && p[1] <= yMax);
  for (const [i, j] of EDGES) {
    const a = corners[i], b = corners[j];
    for (const y of [yMin, yMax]) {
      if ((a[1] - y) * (b[1] - y) < 0) {
        const t = (y - a[1]) / (b[1] - a[1]);
        out.push([a[0] + (b[0] - a[0]) * t, y, a[2] + (b[2] - a[2]) * t]);
      }
    }
  }
  return out;
}

/** The largest distance between two of the points: no projection of them is wider than this. */
export function diameter(points) {
  let d = 0;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const p = points[i], q = points[j];
      d = Math.max(d, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
    }
  }
  return d;
}

/**
 * What a cascade must cover: the light-space box of the slab-clipped slice, and the depth range toward the light
 * that holds every caster able to shade it (a caster between the slab's planes lies at most (yMax - y) / Ly further
 * toward the light than the point it shades). null when the slice misses the slab.
 * @returns {{ minX, maxX, minY, maxY, zTop, zBottom } | null}
 */
export function requiredRegion(points, basis, yMin, yMax) {
  if (!points.length) return null;
  const ly = Math.max(basis.z[1], 0.03); // below about 1.7 degrees the reach is capped (21 km over a 640 m slab)
  const r = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, zTop: -Infinity, zBottom: Infinity };
  for (const p of points) {
    const l = toLight(basis, p);
    r.minX = Math.min(r.minX, l[0]); r.maxX = Math.max(r.maxX, l[0]);
    r.minY = Math.min(r.minY, l[1]); r.maxY = Math.max(r.maxY, l[1]);
    r.zBottom = Math.min(r.zBottom, l[2]);
    r.zTop = Math.max(r.zTop, l[2] + (yMax - Math.min(yMax, Math.max(yMin, p[1]))) / ly);
  }
  return r;
}

/** Texels by which a cascade's centre is snapped: it re-centres only when the view leaves this margin. */
export const SNAP_TEXELS = 32;
/** The depth range toward the light is kept in steps of this many metres, with one step to spare at each end. */
export const Z_STEP_M = 200;

/**
 * Fit a cascade: a square of `width` metres of the slice (its diameter) on a map of `mapSize` texels, padded by
 * SNAP_TEXELS on each side; its centre on a grid of SNAP_TEXELS texels, so the texel grid itself never moves in light
 * space (no shimmer) and a re-centring is needed only when the region leaves the padding.
 * @returns {{ cx, cy, half, texel, zTop, zBottom }}  half: half the map's side, metres
 */
export function fitCascade(region, width, mapSize, snapTexels = SNAP_TEXELS) {
  const texel = width / (mapSize - 2 * snapTexels);
  const step = snapTexels * texel;
  const mx = (region.minX + region.maxX) / 2, my = (region.minY + region.maxY) / 2;
  return {
    cx: Math.round(mx / step) * step, cy: Math.round(my / step) * step,
    half: (mapSize / 2) * texel, texel,
    zTop: (Math.ceil(region.zTop / Z_STEP_M) + 1) * Z_STEP_M,
    zBottom: (Math.floor(region.zBottom / Z_STEP_M) - 1) * Z_STEP_M,
  };
}

/** Does a drawn fit still hold the region (same texel size, region inside the map and the depth range)? */
export function fitHolds(drawn, region, texel) {
  if (!drawn || !region) return !region;
  if (Math.abs(drawn.texel - texel) > texel * 1e-9) return false;
  return region.minX >= drawn.cx - drawn.half && region.maxX <= drawn.cx + drawn.half
    && region.minY >= drawn.cy - drawn.half && region.maxY <= drawn.cy + drawn.half
    && region.zTop <= drawn.zTop && region.zBottom >= drawn.zBottom;
}

/** Light-space rectangle of a set of world points. */
export function lightRect(points, basis) {
  const r = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  for (const p of points) {
    const x = dot(p, basis.x), y = dot(p, basis.y);
    r.minX = Math.min(r.minX, x); r.maxX = Math.max(r.maxX, x);
    r.minY = Math.min(r.minY, y); r.maxY = Math.max(r.maxY, y);
  }
  return r;
}

/** Does a drawn cascade's map contain any of the rectangle (a building's light-space footprint)? */
export const fitContains = (fit, rect) => !!fit && rect.maxX >= fit.cx - fit.half && rect.minX <= fit.cx + fit.half
  && rect.maxY >= fit.cy - fit.half && rect.minY <= fit.cy + fit.half;

/** The 8 corners of an axis-aligned box { min: [x,y,z], max: [x,y,z] }. */
export const boxCorners = ({ min, max }) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]]);

/** The key light turned this far since a cascade was drawn: redraw it (first cascade, the others), degrees. */
export const LIGHT_STEP_DEG = [0.1, 0.4];
/** Below this the light counts as unchanged (a pinned or paused light recomputed to the same direction). */
export const LIGHT_SAME_DEG = 1e-3;

/**
 * Which cascades to draw this frame (pure; the policy of section 7.6 as built).
 *   cascades: [{ refit: boolean, angle: number (deg since drawn), forced: boolean }]
 *   o.moving: the light changed on this frame and on the frame before it, within a second (a scrub or a running
 *             clock); otherwise a change is a jump (a seek), and everything it leaves stale is drawn at once.
 * Rules: a refit (the view left a cascade's map) or a forced redraw (an edit inside it, renderer.shadowMap.needsUpdate)
 * is always drawn. While the light moves, the first cascade is drawn when it has turned 0.1 degree, and at most one
 * other cascade, the most stale past 0.4 degree, only on a frame that draws the first (so at most one shadow pass
 * frame per 0.1 degree). When the light is not moving, any cascade it left behind is drawn.
 * @returns {number[]} indices
 */
export function planRedraws(cascades, { moving }) {
  const draw = new Set();
  cascades.forEach((c, i) => { if (c.refit || c.forced) draw.add(i); });
  if (!moving) {
    cascades.forEach((c, i) => { if (c.angle > LIGHT_SAME_DEG) draw.add(i); });
    return [...draw].sort((a, b) => a - b);
  }
  if (cascades.length && cascades[0].angle >= LIGHT_STEP_DEG[0]) draw.add(0);
  if (draw.size) {
    let best = -1;
    cascades.forEach((c, i) => { if (i > 0 && !draw.has(i) && c.angle >= LIGHT_STEP_DEG[1] && (best < 0 || c.angle > cascades[best].angle)) best = i; });
    if (best >= 0) draw.add(best);
  }
  return [...draw].sort((a, b) => a - b);
}

// ------------------------------------------------------------------ far terrain shadow

/** The Sun's (and the Moon's) angular radius: the penumbra's half-width as a slope. */
export const PENUMBRA_TAN = Math.tan(0.267 * DEG);

/**
 * The march's distances along the ray (horizontal metres from the start): `steps` distances growing geometrically
 * from t0 to tMax.
 */
export function marchSteps(t0, tMax, steps) {
  const g = (Math.max(tMax, t0 * 1.0001) / t0) ** (1 / Math.max(1, steps - 1));
  const out = [];
  for (let k = 0, t = t0; k < steps; k++, t *= g) out.push(t);
  return out;
}

/**
 * Soft visibility of the key light (0..1) at a point of the terrain, marching toward the light over `heightAt(x, z)`
 * (world metres, curvature already applied). dir: unit, toward the light. The penumbra spans the light's disc: at
 * each step the margin of the ray over the ground, divided by the disc's width at that distance, is in [-1, 1]
 * across it; the visibility is a smoothstep of the smallest margin.
 */
export function terrainVisibilityCpu(heightAt, x, z, dir, { maxDistM = 80000, steps = 96, t0 = 20, maxHeightM = 4000, biasM = 1 } = {}) {
  const h0 = heightAt(x, z) + biasM;
  const lh = Math.hypot(dir[0], dir[2]);
  if (dir[1] <= 0) return 0; // the light is below the horizon
  if (lh < 1e-6) return 1;
  const slope = dir[1] / lh; // metres up per metre along the ground
  const tMax = Math.min(maxDistM, Math.max(t0 * 2, (maxHeightM - h0) / slope));
  const ux = dir[0] / lh, uz = dir[2] / lh;
  let worst = Infinity;
  for (const t of marchSteps(t0, tMax, steps)) {
    const margin = (h0 + t * slope - heightAt(x + ux * t, z + uz * t)) / (t * PENUMBRA_TAN);
    worst = Math.min(worst, margin);
  }
  const s = clamp((worst + 1) / 2, 0, 1);
  return s * s * (3 - 2 * s);
}

/** When to recompute the far terrain shadow: the light turned 0.2 degree below 25 degrees of altitude, 1 degree above. */
export const terrainStepDeg = (altDeg) => (altDeg < 25 ? 0.2 : 1);
