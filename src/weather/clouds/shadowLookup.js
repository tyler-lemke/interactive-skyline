// The cloud shadow as every lit thing reads it (plan 01, sections 7.6 and 11.5; T6.2, T6.7): env.nodes.cloudShadow.
// In the boot bundle, small: a texture node (on a texture that already exists until the cloud system draws its map:
// nothing is allocated for it while the sky is clear, C1) and a few
// uniforms; with no cloud `on` is 0 and the lookup is skipped by a uniform branch, so a clear sky pays nothing for it
// but the branch. The cloud shadow map (shadowMap.js) writes the texture and the uniforms.
//
// The map holds, for each texel of a square of ground about the camera, each layer's optical depth along the key
// light from that ground point (one layer a channel). A position is carried back along the light to the ground, and
// only the share of each layer above it counts. Beyond the square each layer's mean takes over.
import { Vector2, Vector3, Vector4, DataTexture, RGBAFormat, HalfFloatType } from 'three';
import { uniform, renderGroup, float, vec3, vec4, dot, length, max, clamp, smoothstep, exp, texture, select, Fn, If } from 'three/tsl';

const rg = (v, name) => uniform(v).setGroup(renderGroup).setName(name);
/** light.js DIRECT_SCALE: the beam's optical depth is delta-scaled (1 - 0.85^2). */
export const BEAM_SCALE = 1 - 0.85 * 0.85;

/**
 * `placeholder`: a texture that already exists and nothing that reads this lookup samples (the atmosphere's sky-view
 * table), bound until the map is drawn:
 * its contents are never read before then (`drawn` is 0: the layers' means stand). Without one, a 1 x 1 texture is
 * made (a scene's budget counted it: one texture more in every scene, clear or not).
 */
export function createCloudShadowLookup({ placeholder = null } = {}) {
  let blank = placeholder;
  if (!blank) { blank = new DataTexture(new Uint16Array([0, 0, 0, 0]), 1, 1, RGBAFormat, HalfFloatType); blank.needsUpdate = true; }
  const map = texture(blank);
  const S = {
    on: rg(0, 'csOn'),
    centre: rg(new Vector2(), 'csCentre'),
    extent: rg(80000, 'csExtent'),
    light: rg(new Vector3(0, 1, 0), 'csLight'),
    groundR: rg(7433453, 'csGroundR'),
    seaR: rg(7432833, 'csSeaR'),
    mean: rg(new Vector4(), 'csMean'),
    drawn: rg(0, 'csDrawn'),
    /** each layer's base and top above sea level, one per channel (0, 0 for an empty one) */
    bases: rg(new Vector4(), 'csBases'),
    tops: rg(new Vector4(1, 1, 1, 1), 'csTops'),
    /** phase 7 (T7.6): 1 in the dust wall's channel: the means read the map there (the dust has no area mean) */
    dustMask: rg(new Vector4(), 'csDustMask'),
  };
  /** Each layer's optical depth along the light above `Q` (relative to the planet's centre), vec4; `mapped` false: the means. */
  function depthsAt(Q, mapped = true) {
    const r = length(Q);
    const up = Q.div(r);
    const alt = r.sub(S.seaR);
    const mu = max(dot(up, S.light), 0.02);
    const agl = max(r.sub(S.groundR), 0);
    const G = Q.xz.sub(S.light.xz.mul(agl.div(mu)));
    const p = G.sub(S.centre).div(S.extent).add(0.5);
    let d = S.mean;
    const inside = float(1).sub(smoothstep(0.4, 0.5, max(p.sub(0.5).abs().x, p.sub(0.5).abs().y))).mul(S.drawn);
    const m = map.sample(clamp(p, 0, 1)).level(0);
    // the layers' means, and the dust wall's channel from the map even then (T7.6: a wall has no area mean; the haze
    // volume carries the means while the light shafts run, and must still be shaded by the dust)
    d = S.mean.add(m.sub(S.mean).mul(inside).mul(mapped ? vec4(1) : S.dustMask));
    const w = clamp(S.tops.sub(alt).div(max(S.tops.sub(S.bases), vec4(1))), 0, 1);
    return d.mul(w);
  }
  const centred = (posWorld) => posWorld.add(vec3(0, S.groundR, 0));
  /** float 0..1: the key light through cloud at a world position (1 when there is no cloud). */
  const node = (posWorld) => Fn(() => {
    const t = float(1).toVar();
    If(S.on.greaterThan(0.5), () => { t.assign(exp(dot(depthsAt(centred(posWorld)), vec4(1)).mul(-BEAM_SCALE))); });
    return t;
  })();
  /**
   * phase 6 (T6.7): the key light through each layer's area mean at a world position (the map not read): what the haze
   * volume carries while the light shafts pass (shafts.js) adds the map's detail along each pixel's ray.
   */
  const meanNode = (posWorld) => Fn(() => {
    const t = float(1).toVar();
    If(S.on.greaterThan(0.5), () => { t.assign(exp(dot(depthsAt(centred(posWorld), false), vec4(1)).mul(-BEAM_SCALE))); });
    return t;
  })();
  /** The same with only the layers in `mask` (vec4 node), for one layer shading another. */
  const masked = (posWorld, mask) => exp(dot(depthsAt(centred(posWorld)), mask).mul(-BEAM_SCALE));
  return { uniforms: S, map, depthsAt, node, meanNode, masked, blank };
}
void select;
