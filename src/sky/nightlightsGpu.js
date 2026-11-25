// The renderer half of section 11.7's NightLights (plan 01, T4.4): the night-lights grid as a texture the ground's
// material reads, its UV transform, the drawn-lamp mask, and the ground's emission node (section 7.12, "Terrain").
//
// The ground emits upwardLuminance(x, z) (cd/m2 toward the zenith, area-averaged over the 500 m cell: baseRadiance / k)
// times a unit-mean detail pattern from the aerial photo (paved, bright, unsaturated pixels glow more), times the
// switch-on states and the lights-out factor. Seen from above, each cell then has the luminance the satellite measured.
// Two channels, street lamps (r) and everything else (g), each divided by the cell's mean of the pattern, so the
// cell's mean emission is what the grid says whatever the photo looks like.
import { DataTexture, RGBAFormat, HalfFloatType, FloatType, LinearFilter, ClampToEdgeWrapping, Vector2, Vector4 } from 'three';
import { uniform, renderGroup, texture, positionWorld, vec2, vec3, float, dot, max, min, smoothstep, clamp, select, Fn, If, diffuseColor } from 'three/tsl';
import { exposure } from '../render/materials/shared.js';
import { toHalf } from './skyglow.js';

const u = (v, name) => uniform(v).setGroup(renderGroup).setName(name);

/**
 * The detail pattern of a photo colour (linear rgb): paved surfaces glow, the rest less. By day pavement is mid to dark
 * grey and unsaturated (asphalt, concrete); roofs are the brightest pixels, desert and vegetation the most saturated:
 * so unsaturated pixels of low to middle brightness weigh most, bright and saturated ones least; a floor keeps no pixel
 * black. Unit mean per cell comes from dividing by the cell's mean (patternMeans).
 */
export function detailPattern(r, g, b) {
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b, mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const sat = mx > 1e-4 ? (mx - mn) / mx : 0;
  const ss = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  return (0.08 + ss(0.01, 0.06, y) * (1 - 0.6 * ss(0.25, 0.55, y)) * (1 - 0.85 * ss(0.12, 0.35, sat))) ** PATTERN_POWER;
}
/**
 * The pattern is raised to this power (then divided by its cell mean): a city's light from above is concentrated in its
 * lit streets and lots, dark between them; an even wash of the same mean read as a brown fog. Higher contrast at the
 * same mean also keeps the tone-mapped picture as dark as the night was (phase 4's night-look check).
 */
export const PATTERN_POWER = 3;
/** Until the photo's per-cell means are measured: the pattern's mean over a typical city cell. */
export const DEFAULT_PATTERN_MEAN = 0.15;

const black = (() => { const t = new DataTexture(new Uint16Array(4), 1, 1, RGBAFormat, HalfFloatType); t.needsUpdate = true; return t; })();
const white = (() => { const t = new DataTexture(new Float32Array([1, 1, 1, 1]), 1, 1, RGBAFormat, FloatType); t.needsUpdate = true; return t; })();

/** Shared by every ground material: one texture node each, values swapped without a new shader. */
export const ground = {
  emission: texture(black),
  mask: texture(white),
  /** x0, y0 (local metres, south-west corner), width, height of the grid */
  rect: u(new Vector4(0, 0, 1, 1), 'nlRect'),
  /** street lamps' and the rest's weights: cityFactor x switch-on (x the hour curve for the rest) */
  weights: u(new Vector2(0, 0), 'nlWeights'),
  /** 1 while a grid is loaded */
  on: u(0, 'nlOn'),
  /** 1 while a drawn-lamp mask is set (else its lookup is skipped) */
  maskOn: u(0, 'nlMaskOn'),
};

/** World position -> the grid's UV (row 0 south; world z = -north). */
export const toUV = (pos = positionWorld) => vec2(pos.x.sub(ground.rect.x).div(ground.rect.z), pos.z.negate().sub(ground.rect.y).div(ground.rect.w));

/**
 * The ground's emission node for a material whose albedo is `mapNode` (the photo's texture node, or null: no
 * pattern), pre-exposed rgb. `colour`: street and rest tints (vec3 nodes, luminance 1).
 */
export function groundEmissionNode(mapNode, colours = {}) {
  // by day (no city light on) skipped with one branch on a uniform, the same for every fragment
  return Fn(() => {
    const out = vec3(0).toVar();
    If(ground.on.mul(ground.weights.x.add(ground.weights.y)).greaterThan(0), () => { out.assign(groundEmissionLit(mapNode, colours)); });
    return out;
  })();
}

function groundEmissionLit(mapNode, { street = vec3(1.3, 0.95, 0.62), rest = vec3(1.15, 0.98, 0.78) } = {}) {
  const uv = toUV();
  const inside = uv.x.greaterThanEqual(0).and(uv.x.lessThanEqual(1)).and(uv.y.greaterThanEqual(0)).and(uv.y.lessThanEqual(1));
  const e = ground.emission.sample(clamp(uv, 0, 1)).level(0);
  let pattern = float(1);
  if (mapNode) {
    // the albedo the material has already sampled (the photo, times its colour): no second lookup of a large texture
    const c = mapNode === true ? diffuseColor.rgb : mapNode.rgb;
    const y = dot(c, vec3(0.2126, 0.7152, 0.0722));
    const mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
    const sat = mx.sub(mn).div(max(mx, 1e-4));
    // the same as detailPattern() on the CPU
    const p1 = smoothstep(0.01, 0.06, y).mul(float(1).sub(smoothstep(0.25, 0.55, y).mul(0.6))).mul(float(1).sub(smoothstep(0.12, 0.35, sat).mul(0.85))).add(0.08);
    pattern = p1.mul(p1).mul(p1); // PATTERN_POWER = 3
  }
  const mask = float(1).toVar();
  If(ground.maskOn.greaterThan(0), () => { mask.assign(ground.mask.sample(clamp(uv, 0, 1)).level(0).r); });
  const L = street.mul(e.r.mul(ground.weights.x)).add(rest.mul(e.g.mul(ground.weights.y)));
  return L.mul(pattern).mul(mask).mul(exposure).mul(ground.on).mul(select(inside, float(1), float(0)));
}

/**
 * Fill the shared ground texture from the emission grid (skyglow.cpu.js buildEmission: street.a and rest.a are i(0)
 * in cd/m2) and the per-cell pattern means (null: DEFAULT_PATTERN_MEAN everywhere). Returns the texture.
 */
export function setGroundEmission(em, patternMean = null) {
  const n = em.nx * em.ny;
  const data = new Uint16Array(n * 4);
  for (let i = 0; i < n; i++) {
    const m = Math.max(patternMean ? patternMean[i] : DEFAULT_PATTERN_MEAN, 0.08 ** PATTERN_POWER);
    data[i * 4] = toHalf(em.street.a[i] / m);
    data[i * 4 + 1] = toHalf(em.rest.a[i] / m);
    data[i * 4 + 3] = toHalf(1);
  }
  let tex = ground.emission.value;
  if (tex === black || tex.image.width !== em.nx || tex.image.height !== em.ny) {
    tex = new DataTexture(data, em.nx, em.ny, RGBAFormat, HalfFloatType);
    tex.minFilter = tex.magFilter = LinearFilter;
    tex.wrapS = tex.wrapT = ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    ground.emission.value = tex;
  } else tex.image.data.set(data);
  tex.needsUpdate = true;
  ground.rect.value.set(em.x0, em.y0, em.nx * em.step, em.ny * em.step);
  ground.on.value = 1;
  return tex;
}

/**
 * The photo's pattern mean per grid cell, from photos drawn small (`photos`: [{ image (ImageBitmap or canvas), rect:
 * [x0, y0, width, height] local metres, the image's top row north }], finest first). Null where no photo covers a cell.
 */
export function patternMeans(em, photos, size = 512) {
  const n = em.nx * em.ny, sum = new Float64Array(n), cnt = new Float64Array(n);
  for (const ph of photos) {
    let px;
    try {
      const c = new OffscreenCanvas(size, size), g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(ph.image, 0, 0, size, size);
      px = g.getImageData(0, 0, size, size).data;
    } catch { continue; }
    const lin = new Float32Array(256);
    for (let i = 0; i < 256; i++) { const x = i / 255; lin[i] = x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }
    const [rx, ry, rw, rh] = ph.rect;
    for (let j = 0; j < size; j++) {
      const y = ry + rh * (1 - (j + 0.5) / size);
      const row = Math.floor((y - em.y0) / em.step);
      if (row < 0 || row >= em.ny) continue;
      for (let i = 0; i < size; i++) {
        const x = rx + rw * ((i + 0.5) / size);
        const col = Math.floor((x - em.x0) / em.step);
        if (col < 0 || col >= em.nx) continue;
        const c = row * em.nx + col;
        if (cnt[c] < 0) continue; // a finer photo already covered it
        const o = (j * size + i) * 4;
        sum[c] += detailPattern(lin[px[o]], lin[px[o + 1]], lin[px[o + 2]]);
        cnt[c] += 1;
      }
    }
    for (let c = 0; c < n; c++) if (cnt[c] > 0) { sum[c] /= cnt[c]; cnt[c] = -1; } // freeze: the finer photo wins
  }
  const out = new Float32Array(n);
  for (let c = 0; c < n; c++) out[c] = cnt[c] < 0 ? sum[c] : DEFAULT_PATTERN_MEAN;
  return out;
}

/** setDrawnMask (section 11.7): where a plan draws real lamps the ground's own emission is suppressed (r = 1 keep). */
export function setDrawnMask(mask) { ground.mask.value = mask || white; ground.maskOn.value = mask ? 1 : 0; }
