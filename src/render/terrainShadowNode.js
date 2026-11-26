// The far terrain shadow as a shader node (plan 01, sections 7.6 and 11.5; task T3.6): env.nodes.terrainShadow(posWorld).
//
// A fixed node graph over textures and uniforms that exist from the moment this module loads, so materials and passes
// can be built with it before any height field is registered and before the first shadow pass has run: until then
// every slot is empty and the node is 1 (no terrain shadow). src/render/shadows.js fills the slots: one per registered
// height field, coarsest first, each with the field's grid as a uv transform, its heights (for the march) and the
// march's result (for this node). A finer field that contains the point wins; outside every field the node is 1.
import { DataTexture, RGBAFormat, UnsignedByteType, Vector4 } from 'three';
import { texture, uniform, float, vec2, vec4, mix, max, smoothstep, renderGroup } from 'three/tsl';

/** Height fields the far terrain shadow can hold at once (today's two grids and one more: a drive corridor). */
export const TERRAIN_SLOTS = 3;
/** Each slot shows its field's march from a target this many texels a side (the grids are 650 to 1,050 a side). */
export const SLOT_TEXELS = 1024;

const white = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, RGBAFormat, UnsignedByteType);
white.needsUpdate = true;
const zero = new DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1, RGBAFormat, UnsignedByteType);
zero.needsUpdate = true;
export const EMPTY_SHADOW = white;
export const EMPTY_HEIGHTS = zero;

/**
 * Each slot: `xf` maps a world position to the shadow texture's coordinates, u = x * xf.x + xf.y and v = (-z) * xf.z +
 * xf.w (map y is north, world z is south; texel centres at (i + 0.5) / nx), set so an empty slot is never inside;
 * `xfH` the same for the heights (the shadow may be coarser than the heights on a software rasterizer); `heights` the
 * field's world heights less `offset` (half float); `shadow` the march's visibility.
 */
export const terrainSlots = Array.from({ length: TERRAIN_SLOTS }, () => ({
  xf: uniform(new Vector4(0, -1, 0, -1)).setGroup(renderGroup),
  xfH: uniform(new Vector4(0, -1, 0, -1)).setGroup(renderGroup),
  offset: uniform(0).setGroup(renderGroup),
  heights: texture(EMPTY_HEIGHTS),
  shadow: texture(EMPTY_SHADOW),
}));
/** 1: the terrain shadow as computed; 0: off (the tests compare a frame with and without it). */
export const terrainShadowStrength = uniform(1).setGroup(renderGroup);

/** The slot's texture coordinates of a world position, and whether it is inside the field. */
export function slotUv(slot, posWorld) {
  const uv = vec2(posWorld.x.mul(slot.xf.x).add(slot.xf.y), posWorld.z.negate().mul(slot.xf.z).add(slot.xf.w));
  const inside = uv.x.greaterThanEqual(0).and(uv.x.lessThanEqual(1)).and(uv.y.greaterThanEqual(0)).and(uv.y.lessThanEqual(1));
  return { uv, inside };
}

/**
 * How far below the march's surface a point still counts as on it (m): the drawn ground and the march's bilinear
 * surface differ by a few metres on a slope, and the march already raises its surface by 1 m plus 5 % of its step.
 */
export const ON_SURFACE_M = 4;

/**
 * float 0..1: 1 where the key light reaches that point over the terrain. The march gives, per texel, the surface's
 * visibility (r) and the heights where the light begins (g) and is full (b) above it; a point is lit by the larger of
 * the surface's value and its own height's, so the ground keeps the march's value exactly and what stands above it is
 * lit by its height: a tower's top and a summit at sunset over a valley already in shade, and the haze above it. (Read
 * by the ground's value alone, a panel 3 km over the Strip took the Strip's shade: the Fly merge, 25 November.)
 */
export function terrainShadowNode(posWorld) {
  let t = vec4(1, 1, 1.01, 1);
  for (const slot of terrainSlots) {
    const { uv, inside } = slotUv(slot, posWorld);
    t = inside.select(slot.shadow.sample(uv), t);
  }
  const above = smoothstep(t.g, max(t.b, t.g.add(0.01)), posWorld.y.sub(ON_SURFACE_M));
  return mix(float(1), max(t.r, above), terrainShadowStrength);
}
