// The renderer half of section 11.7's NightLights (plan 01, T4.4): the night-lights grid as a texture the ground's
// material reads, its UV transform, the drawn-lamp mask, and the ground's emission node (section 7.12, "Terrain").
//
// The ground emits upwardLuminance (cd/m2 toward the zenith, the 500 m cell's mean: baseRadiance / k), times the
// switch-on states and the lights-out factor. Within the city's box the emission comes from a baked map at a 20 m grain
// (src/sky/groundMap.js: street lamps' light on the lamps, the rest on paved ground told from roofs and desert by the
// aerial photo, each cell's total kept) with mipmaps, so from any distance a cell holds what the grid says; outside it
// the grid's value, even. Two channels, street lamps (r) and everything else (g).
// (Phase 4's first version shaped the cell from the photo's colour in the shader, through the photo's own mipmaps: far
// away the averaged colour's pattern fell short of the pattern's average, and the ground check read 0.81.)
import { DataTexture, RGBAFormat, RGFormat, HalfFloatType, FloatType, LinearFilter, LinearMipmapLinearFilter, ClampToEdgeWrapping, Vector2, Vector4 } from 'three';
import { uniform, renderGroup, texture, positionWorld, vec2, vec3, float, clamp, select, Fn, If } from 'three/tsl';
import { exposure } from '../render/materials/shared.js';
import { toHalf } from './skyglow.js';

const u = (v, name) => uniform(v).setGroup(renderGroup).setName(name);

export { detailPattern, PATTERN_POWER } from './groundMap.js';

// placeholders with the filters of the textures that replace them (a node's sampler keeps its first texture's filters)
const black = (() => { const t = new DataTexture(new Uint16Array(4), 1, 1, RGBAFormat, HalfFloatType); t.minFilter = t.magFilter = LinearFilter; t.needsUpdate = true; return t; })();
const blackMap = (() => { const t = new DataTexture(new Uint16Array(2), 1, 1, RGFormat, HalfFloatType); t.minFilter = LinearMipmapLinearFilter; t.magFilter = LinearFilter; t.generateMipmaps = true; t.needsUpdate = true; return t; })();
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
  /** the baked fine map (groundMap.js): street (r), rest (g), cd/m2; its box x0, y0, size (local metres); 1 while set */
  map: texture(blackMap),
  mapRect: u(new Vector4(0, 0, 1, 1), 'nlMapRect'),
  mapOn: u(0, 'nlMapOn'),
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
  void mapNode; // (the photo now shapes the baked map, not the shader)
  const uv = toUV();
  const inside = uv.x.greaterThanEqual(0).and(uv.x.lessThanEqual(1)).and(uv.y.greaterThanEqual(0)).and(uv.y.lessThanEqual(1));
  const mu = vec2(positionWorld.x.sub(ground.mapRect.x).div(ground.mapRect.z), positionWorld.z.negate().sub(ground.mapRect.y).div(ground.mapRect.z));
  const inMap = ground.mapOn.greaterThan(0).and(mu.x.greaterThan(0)).and(mu.x.lessThan(1)).and(mu.y.greaterThan(0)).and(mu.y.lessThan(1));
  // the fine map with its mipmaps (the level from the fragment's own derivatives: a cell's mean is kept at every level),
  // else the grid; both read, then chosen (a sample with implicit derivatives may not sit inside a per-fragment branch)
  const fine = ground.map.sample(clamp(mu, 0, 1)).rg, coarse = ground.emission.sample(clamp(uv, 0, 1)).level(0).rg;
  const e = select(inMap, fine, coarse);
  const mask = float(1).toVar();
  If(ground.maskOn.greaterThan(0), () => { mask.assign(ground.mask.sample(clamp(uv, 0, 1)).level(0).r); });
  const L = street.mul(e.x.mul(ground.weights.x)).add(rest.mul(e.y.mul(ground.weights.y)));
  return L.mul(mask).mul(exposure).mul(ground.on).mul(select(inside, float(1), float(0)));
}

/**
 * Fill the shared ground texture from the emission grid (skyglow.cpu.js buildEmission: street.a and rest.a are i(0)
 * in cd/m2). Returns the texture.
 */
export function setGroundEmission(em) {
  const n = em.nx * em.ny;
  const data = new Uint16Array(n * 4);
  for (let i = 0; i < n; i++) {
    data[i * 4] = toHalf(em.street.a[i]);
    data[i * 4 + 1] = toHalf(em.rest.a[i]);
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

/** Set the baked fine map (groundMap.worker.js's result: n x n half floats, street and rest; box [x0, y0, size]). */
export function setGroundMap({ data, n, box }) {
  let tex = ground.map.value;
  if (tex === blackMap || tex.image.width !== n) {
    if (tex !== blackMap) tex.dispose();
    tex = new DataTexture(data, n, n, RGFormat, HalfFloatType);
    tex.minFilter = LinearMipmapLinearFilter; tex.magFilter = LinearFilter;
    tex.wrapS = tex.wrapT = ClampToEdgeWrapping;
    tex.generateMipmaps = true;
    tex.anisotropy = 4;
    ground.map.value = tex;
  } else tex.image.data.set(data);
  tex.needsUpdate = true;
  ground.mapRect.value.set(box[0], box[1], box[2], box[2]);
  ground.mapOn.value = 1;
  return tex;
}

/** setDrawnMask (section 11.7): where a plan draws real lamps the ground's own emission is suppressed (r = 1 keep). */
export function setDrawnMask(mask) { ground.mask.value = mask || white; ground.maskOn.value = mask ? 1 : 0; }
