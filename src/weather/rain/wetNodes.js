// Wet surfaces on the GPU (plan 01, section 7.11; task T7.3): the wetness field as every material reads it, and
// wetLayer(), the one wet-surface model (decision 5 of the contract: roads, roofs, terrain, vehicles).
//
// In the boot bundle, small and allocation-free: uniforms and node builders only, so a material built at boot has its
// wet layer from the start (a node added later would miss every material already built). With nothing wet `on` is 0
// and a uniform branch skips the layer. The weather chunk fills the uniforms from the storms' CPU state
// (src/weather/wetness.js through src/weather/storms.js; src/weather/rain/wet.js).
//
// The field: film and puddles (0..1) on a grid of WET_GRID x WET_GRID points WET_SPAN_M across about the camera,
// bilinear between (the rain's own scale is kilometres; wetness.js answers per 500 m cell). No texture: the terrain's
// fragment stage is full on Drive (16 textures), so the field is a uniform array.
//
// The response (Lagarde, "Water drop 3b": a tweak of the dry surface, not a second layer):
//   albedo   times a factor falling from 1 toward 0.2 with porosity and the water;
//   gloss    toward smooth at half that strength (a film), smooth in puddles;
//   normal   toward the flat geometric normal as water stands (puddles are flat);
//   f0       toward water's 0.02.
// On the Lambert materials (terrain, buildings: no specular term) the water's mirror is added as light: Fresnel
// (Schlick, f0 0.02, about the flat normal) times the sky toward the horizon (a uniform from the look: no cube map in the
// terrain's full fragment stage), scaled by the surface's gloss. Reflections of the city's lights are T7.4's.
import { Vector2, Color } from 'three';
import {
  uniform, uniformArray, renderGroup, float, vec2, vec3, vec4, max, min, clamp, mix, dot, normalize, pow, floor, fract, int,
  smoothstep, positionWorld, cameraPosition, normalWorld, Fn, If, texture, uv, select,
} from 'three/tsl';
import { exposure, physical } from '../../render/materials/shared.js';

export const WET_GRID = 8;
export const WET_SPAN_M = 32000;
/** Water's reflectance at normal incidence. */
export const WATER_F0 = 0.02;
/** The darkest a fully porous, soaked surface gets (Lagarde). */
export const WET_ALBEDO_MIN = 0.2;
/** A film's gloss as a share of a puddle's mirror (a film follows the surface's texture). */
export const FILM_GLOSS = 0.9;
/** The largest share of a flat area under standing water (the lowest spots: a soaked road is not a lake). */
export const PUDDLE_MAX_COVER = 0.45;
/** The puddle mask's noise scale (metres). */
export const PUDDLE_SCALE_M = 7;

/**
 * Clear means free (the orchestrator's decision C1): the lit materials are built dry, without the wet layer, and their
 * wet variants (the same builders with the wet terms) are made when the weather first has rain or wetness, their
 * programs built off to the side and swapped in (src/weather/rain/wetVariants.js). Once swapped, materials made later
 * (a new tile, a rebuilt building) are made wet at once: `wetBuild.on`. The wet layer in every dry material cost the
 * clear scenes 2.5 % on WebGL2 (1.028 against 1.003 without it, the sky branch as the base).
 */
export const wetBuild = { on: false };

/** Measurement override: ?wet=0 builds no wet layer into any material (the clear scenes' A/B attributes its cost). */
export const WET_OFF = (() => { try { return new URLSearchParams(location.search).get('wet') === '0'; } catch { return false; } })();

const rg = (v, name) => uniform(v).setGroup(renderGroup).setName(name);

export const W = {
  /** 1 while anything on the grid is wet (the layer is skipped otherwise) */
  on: rg(0, 'wetOn'),
  /** world (x, z) of the grid's first point, and the spacing (m) */
  origin: rg(new Vector2(-WET_SPAN_M / 2, -WET_SPAN_M / 2), 'wetOrigin'),
  cell: rg(WET_SPAN_M / (WET_GRID - 1), 'wetCell'),
  /** film, puddles at each point (row-major, x fastest) */
  grid: uniformArray(Array.from({ length: WET_GRID * WET_GRID }, () => new Vector2()), 'vec2').setGroup(renderGroup).setName('wetGrid'), // (the render group: once a render, not per object)
  /** the sky's radiance toward the horizon, cd/m2 (not pre-exposed): what a wet surface mirrors */
  sky: rg(new Color(0, 0, 0), 'wetSky'),
};

/** vec2 (film, puddles) at a world position. */
export function wetnessAt(P) {
  return Fn(() => {
    const out = vec2(0).toVar();
    If(W.on.greaterThan(0.5), () => {
      const g = clamp(vec2(P.x.sub(W.origin.x), P.z.sub(W.origin.y)).div(W.cell), 0, WET_GRID - 1.001);
      const i = floor(g), f = fract(g);
      const at = (dx, dz) => W.grid.element(int(i.y.add(dz).mul(WET_GRID).add(i.x).add(dx)));
      out.assign(mix(mix(at(0, 0), at(1, 0), f.x), mix(at(0, 1), at(1, 1), f.x), f.y));
    });
    return out;
  })();
}

// a value noise (sine-free hash: S11) for the default puddle mask
const hash = (p) => { const p3 = fract(vec3(p.x, p.y, p.x).mul(0.1031)); const q = p3.add(dot(p3, vec3(p3.y, p3.z, p3.x).add(33.33))); return fract(q.x.add(q.y).mul(q.z)); };
const valueNoise = (p) => {
  const i = floor(p), f = fract(p), u = f.mul(f).mul(float(3).sub(f.mul(2)));
  return mix(mix(hash(i), hash(i.add(vec2(1, 0))), u.x), mix(hash(i.add(vec2(0, 1))), hash(i.add(vec2(1, 1))), u.x), u.y);
};
/** The default puddle mask (0..1): where the ground's low spots would hold water, from noise. */
export const defaultPuddleMask = (P) => valueNoise(P.xz.div(PUDDLE_SCALE_M)).mul(0.65).add(valueNoise(P.xz.div(PUDDLE_SCALE_M * 0.31)).mul(0.35));

/**
 * The wet surface: `s` { albedo, roughness, normal, f0 } (nodes), `o` { porosity (node or number, 0..1), puddleMask
 * (node, 0..1: higher holds water first), up (node, 0..1: how far the surface faces up; water stands on what does) }.
 * Returns the same fields, wet, and `water` (the share under standing water) and `wet` (the film or the puddle).
 */
export function wetLayer(s, { porosity = 0.3, puddleMask = null, up = null } = {}) {
  const w = wetnessAt(positionWorld);
  const facing = up ?? smoothstep(0.7, 0.95, normalWorld.y);
  const film = w.x.mul(mix(float(0.35), float(1), facing)); // a wall stays darker for a while, it does not hold a film
  const mask = puddleMask ?? defaultPuddleMask(positionWorld);
  // puddles fill the lowest spots first: the mask's top share of the area, up to PUDDLE_MAX_COVER when full, softly
  const cover = w.y.mul(PUDDLE_MAX_COVER);
  const water = smoothstep(float(1).sub(cover), float(1).sub(cover).add(0.08), mask).mul(facing).mul(select(w.y.greaterThan(1e-3), float(1), float(0)));
  const wet = max(film, water);
  const por = float(porosity);
  const albedo = s.albedo.mul(mix(float(1), mix(float(1), float(WET_ALBEDO_MIN), por), wet));
  const roughness = mix(mix(s.roughness, min(s.roughness, 0.15), film.mul(0.5)), float(0.02), water);
  const normal = normalize(mix(s.normal, normalWorld, water));
  const f0 = mix(s.f0, float(WATER_F0), wet);
  return { albedo, roughness, normal, f0, water, wet };
}

/** Schlick's Fresnel for water, at the cosine `c` between the view and the normal. */
const fresnel = (c) => float(WATER_F0).add(float(1 - WATER_F0).mul(pow(float(1).sub(clamp(c, 0, 1)), 5)));

/**
 * The wet layer on a Lambert node material: its diffuse colour darkened (through `diffuseFactorNode` when the material
 * has one, else `colorNode`), and the water's mirror of the sky added to its emissive. `o`: see wetTerms.
 */
export function applyWetSurface(material, o = {}) {
  if (WET_OFF) return material;
  const { dim, lit, base } = wetTerms(o);
  if ('diffuseFactorNode' in material) material.diffuseFactorNode = material.diffuseFactorNode ? material.diffuseFactorNode.mul(dim) : dim;
  else material.colorNode = (base ? base.rgb : (material.colorNode || vec3(material.color))).mul(dim);
  material.emissiveNode = material.emissiveNode ? material.emissiveNode.add(lit) : lit;
  material.userData.wet = true;
  return material;
}

/**
 * The wet layer's two terms for a Lambert surface: `dim` (the diffuse colour's factor) and `lit` (the water's mirror of
 * the sky, pre-exposed light), and `base` (the texture sample porosity was read from, if any). For graphs shared between
 * materials (the buildings'), the terms are made once. `o`: { porosity (number or node), porosityFrom (a texture:
 * porosity from its colour: grey and unsaturated = paving, glossy when wet; tan = soil, darkens and stays matt),
 * puddleMask }.
 */
export function wetTerms({ porosity = 0.3, porosityFrom = null, puddleMask = null } = {}) {
  if (WET_OFF) return null;
  const base = porosityFrom ? texture(porosityFrom, uv()) : null;
  // everything inside one uniform branch, both terms out of it at once (vec4: the mirror's light, the diffuse factor):
  // built outside the branch, the wet layer's nodes (porosity from the photo, the puddle noise, Fresnel) were emitted
  // ahead of it and ran on every dry frame (the clear scenes' A/B against the sky branch, WebGL2)
  const both = Fn(() => {
    const o = vec4(0, 0, 0, 1).toVar();
    If(W.on.greaterThan(0.5), () => {
      let por = float(porosity);
      if (base) {
        const c = base.rgb, mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
        const sat = mx.sub(mn).div(max(mx, 1e-3)); // 0 grey .. 1 saturated
        const tan = smoothstep(0.08, 0.3, sat).mul(smoothstep(0, 0.05, c.r.sub(c.b))); // warm and saturated: soil
        por = mix(float(0.15), float(0.8), tan);
      }
      const layer = wetLayer({ albedo: float(1), roughness: float(0.8), normal: normalWorld, f0: float(0.04) }, { porosity: por, puddleMask });
      // the gloss of the wet surface: a puddle a mirror, a film a little less, a porous soil hardly
      const gloss = mix(layer.wet.mul(FILM_GLOSS).mul(float(1).sub(por.mul(0.8))), float(1), layer.water);
      const v = normalize(cameraPosition.sub(positionWorld));
      const mirror = fresnel(dot(layer.normal, v)).mul(gloss);
      const factor = layer.albedo.mul(float(1).sub(mirror)); // what the water reflects does not reach the surface
      o.assign(vec4(vec3(W.sky).mul(mirror).mul(exposure).mul(physical), factor));
    });
    return o;
  })();
  return { dim: both.w, lit: both.xyz, base };
}

/**
 * CPU twin of the mirror on a Lambert surface (wetTerms): the share of the light from the mirrored direction a surface
 * returns, at the cosine `cosView` between the view and the normal, under a `film` (0..1) or in standing `water` (0..1),
 * for a `porosity` (0..1). Dry: 0 (a Lambert surface has no mirror).
 */
export function wetReflectance({ film = 0, water = 0, porosity = 0.3, cosView = 1 }) {
  const F = WATER_F0 + (1 - WATER_F0) * (1 - Math.min(Math.max(cosView, 0), 1)) ** 5;
  const wet = Math.max(film, water);
  const gloss = wet * FILM_GLOSS * (1 - porosity * 0.8) * (1 - water) + water;
  return F * gloss;
}

/**
 * The wet mirror's strength at a world position whose surface faces `up` (0..1, the normal's y), seen along `cosView`
 * (the cosine between the view and the normal): the gloss of the film or the puddle (asphalt's porosity) times water's
 * Fresnel. For the screen-space reflections (src/render/reflections.js), which reconstruct the position from depth.
 */
export function wetMirrorAt(P, up, cosView) {
  const w = wetnessAt(P);
  const film = w.x.mul(up);
  const cover = w.y.mul(PUDDLE_MAX_COVER);
  const water = smoothstep(float(1).sub(cover), float(1).sub(cover).add(0.08), defaultPuddleMask(P)).mul(up).mul(select(w.y.greaterThan(1e-3), float(1), float(0)));
  const gloss = mix(film.mul(FILM_GLOSS).mul(1 - 0.15 * 0.8), float(1), water);
  return fresnel(cosView).mul(gloss);
}
