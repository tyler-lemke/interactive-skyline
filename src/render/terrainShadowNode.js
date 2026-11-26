// The far terrain shadow as a shader node (plan 01, sections 7.6 and 11.5; task T3.6): env.nodes.terrainShadow(posWorld).
//
// A fixed node graph over textures and uniforms that exist from the moment this module loads, so materials and passes
// can be built with it before any height field is registered and before the first shadow pass has run: until then
// every slot is empty and the node is 1 (no terrain shadow). src/render/shadows.js fills the slots: one per registered
// height field, coarsest first, each with the field's grid as a uv transform, its heights (for the march) and the
// march's result (for this node). A finer field that contains the point wins; outside every field the node is 1.
import { DataTexture, RGBAFormat, UnsignedByteType, Vector4 } from 'three';
import { texture, uniform, float, vec2, mix, renderGroup } from 'three/tsl';

/** Height fields the far terrain shadow can hold at once (today's two grids and one more: a drive corridor). */
export const TERRAIN_SLOTS = 3;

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

/** float 0..1: 1 where the key light reaches that point over the terrain. */
export function terrainShadowNode(posWorld) {
  let v = float(1);
  for (const slot of terrainSlots) {
    const { uv, inside } = slotUv(slot, posWorld);
    v = inside.select(slot.shadow.sample(uv).r, v);
  }
  return mix(float(1), v, terrainShadowStrength);
}
