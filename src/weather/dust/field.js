// The dust wall on the GPU (plan 01, section 7.10; task T7.6): the CPU's wall (src/weather/dust.js) as uniforms filled
// each frame, and one node, the dust's added extinction (km^-1) at a world position, operation for operation the CPU
// twin's (the same hash, noise, frame, profile), so the haze it puts in front of the camera and env.at() agree. The
// haze march (froxels.js, its dust hook), the dust's sky pass (sky.js) and the cloud shadow map read it.
//
// In its own chunk, loaded by the cloud system the first frame whose weather has a dust wall: a clear sky, or clouds
// without one, fetch, compile and allocate none of it (C1).
import { Vector2 } from 'three';
import { uniform, renderGroup, float, vec2, vec3, max, min, smoothstep, length, exp, atan, floor, fract, dot, mix, Fn, If } from 'three/tsl';
import {
  ARC_RADIUS_M, LEAD_M, HEAD_M, TAIL_M, LOBE_M, LOBE_PUSH_M, HEIGHT_LOBE, BILLOW_M, BILLOW_RANGE, evolveOf,
  FACE_PUSH_M, FACE_M, TOP_M, TOP_BILLOW, FOOT_REST, FOOT_SCALE, TOP_EDGE,
} from '../dust.js';

const rg = (v, name) => uniform(v).setGroup(renderGroup).setName(name);

/** Dave Hoskins' hash12 without sin() (dust.js hash12; the rain's). */
const hash = (p) => {
  const p3 = fract(vec3(p.x, p.y, p.x).mul(0.1031));
  const q = p3.add(dot(p3, vec3(p3.y, p3.z, p3.x).add(33.33)));
  return fract(q.x.add(q.y).mul(q.z));
};
/** Value noise in 2D, 0..1 (dust.js noise2). */
function noise2(p) {
  const i = floor(p), f = fract(p);
  const u = f.mul(f).mul(float(3).sub(f.mul(2)));
  const a = hash(i), b = hash(i.add(vec2(1, 0))), c = hash(i.add(vec2(0, 1))), d = hash(i.add(vec2(1, 1)));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

export function createDustField() {
  const U = {
    /** 1 while there is a wall (the nodes skip everything with 0: a uniform branch) */
    on: rg(0, 'duOn'),
    /** unit (x, z) toward where the front comes from */
    dir: rg(new Vector2(0, -1), 'duDir'),
    frontM: rg(0, 'duFront'),
    heightM: rg(1500, 'duHeight'),
    /** the dust's added extinction inside, km^-1, times the wall's build-up */
    betaKm: rg(0, 'duBeta'),
    seed: rg(7.31, 'duSeed'),
    /** the evolution's noise coordinate (dust.js evolveOf, modulo 1000 on the CPU) */
    ev: rg(0, 'duEv'),
  };
  /** The front's frame at a world (x, z): { behind, along, top } (metres), as dust.js frontFrame. */
  const frame = (xz, y = float(0)) => {
    const c = U.dir.mul(U.frontM.add(ARC_RADIUS_M));
    const q = xz.sub(c);
    const behind0 = float(ARC_RADIUS_M).sub(length(q));
    const along = atan(q.x.mul(U.dir.y).sub(q.y.mul(U.dir.x)), dot(q, U.dir).negate()).mul(ARC_RADIUS_M);
    const lobe = noise2(vec2(along.div(LOBE_M).add(U.seed), U.ev)).mul(2).sub(1);
    const lift = noise2(vec2(along.div(LOBE_M * 0.6).add(U.seed).add(17.3), U.ev.mul(0.7))).mul(2).sub(1);
    const face = noise2(vec2(along.div(FACE_M).add(U.seed).add(5.1), max(y, 0).div(FACE_M).add(U.ev))).mul(2).sub(1);
    const behind = behind0.add(lobe.mul(LOBE_PUSH_M)).add(face.mul(FACE_PUSH_M));
    const head = exp(max(behind, 0).div(-HEAD_M)).mul(0.4).add(0.6);
    const billow = noise2(vec2(along.div(TOP_M).add(U.seed).add(9.7), behind.div(TOP_M).add(U.ev))).mul(2).sub(1);
    return { behind, along, top: U.heightM.mul(head).mul(lift.mul(HEIGHT_LOBE).add(1)).mul(billow.mul(TOP_BILLOW).add(1)) };
  };
  /**
   * The dust at a world position (x, z from the city's origin, y above its ground): vec2(its added extinction, km^-1;
   * the dust's optical depth overhead, an estimate: the column's mean density up to the head's top, about 0.65 of the
   * foot's under the height profile, times the height left). The depth overhead reddens the light that reaches a point inside
   * (src/sky/atmosphere/nodes.js DUST_DIFFUSE): deep in the wall it is orange.
   */
  const sample = (P) => Fn(() => {
    const out = vec2(0).toVar();
    If(U.on.greaterThan(0.5), () => {
      const y = max(P.y, 0);
      const f = frame(P.xz, y);
      const edge = smoothstep(-LEAD_M, LEAD_M, f.behind);
      const tail = exp(max(f.behind.sub(HEAD_M), 0).div(-TAIL_M));
      const top = max(f.top, 1);
      // densest at the foot, a sharp top (dust.js heightProfile)
      const vert = exp(y.div(top.mul(-FOOT_SCALE))).mul(1 - FOOT_REST).add(FOOT_REST).mul(float(1).sub(smoothstep(top.mul(1 - TOP_EDGE), top, y)));
      const billow = noise2(vec2(f.along.div(BILLOW_M).add(U.seed.mul(0.5)), f.behind.add(P.y.mul(1.4)).div(BILLOW_M).add(U.ev)))
        .mul(BILLOW_RANGE).add(1 - BILLOW_RANGE / 2);
      const column = U.betaKm.mul(edge).mul(tail);
      out.assign(vec2(column.mul(vert).mul(billow), column.mul(0.65).mul(max(top.sub(y), 0)).div(1000)));
    });
    return out;
  })();
  /** The dust's added extinction (km^-1) at a world position. */
  const sigmaKm = (P) => sample(P).x;
  /** The highest a lobed head reaches (metres above the ground): the passes stop there. */
  const ceiling = () => U.heightM.mul((1 + HEIGHT_LOBE) * (1 + TOP_BILLOW));
  return {
    U, sigmaKm, sample, frame, ceiling,
    /** This frame's wall (dust.js wallOf, or null) at simulation time `tSec`. */
    update(wall, tSec) {
      U.on.value = wall && wall.betaPerM > 0 && wall.strength > 0 ? 1 : 0;
      if (!wall) return;
      U.dir.value.set(wall.dirX, wall.dirZ);
      U.frontM.value = wall.frontM;
      U.heightM.value = wall.heightM;
      U.betaKm.value = wall.betaPerM * 1000 * wall.strength;
      U.seed.value = wall.seed;
      U.ev.value = evolveOf(tSec);
    },
  };
}
void min;
