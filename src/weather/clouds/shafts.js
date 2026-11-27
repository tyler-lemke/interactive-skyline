// Light shafts (plan 01, T6.7): crepuscular rays through broken cloud, and mountain shadows in haze, where they are seen,
// against the sky as well as over the ground. In the cloud system's own chunk, so a clear sky imports, compiles and
// allocates none of it (C1); added to the pipeline only on High and Ultra, with broken cloud and the Sun up (system.js).
//
// At a quarter of the resolution each pixel's view ray is marched through the lit boundary layer (to the scene's depth, or to the
// layer's top: the aerosol's, or the lowest cloud base if lower), and at each step the Sun's single-scattered light is
// weighed with the cloud shadow and the far terrain shadow there, as the haze volume does (src/sky/atmosphere/froxels.js;
// the same scattering, phase functions and transmittance). The haze volume carries the clouds' area mean while this pass
// runs (its `shafts` uniform), and the pass adds the difference between the light through the clouds' own shadow and
// through that mean, step by step: lit shafts come out brighter than the mean, shadowed air darker, against the sky as
// over the ground, and the picture keeps its average.
//
// Still and stable: the steps are at fixed fractions of each ray (no per-frame or per-pixel noise), the quarter-resolution
// result is put back by the depth of the four nearest texels (no halo or crawl against towers), and it is drawn only in
// the frames the loop draws. The exposure is untouched: Eye mode reads no picture, Camera mode's meter reads the scene
// pass before this stage.
import {
  Fn, uv, float, vec2, vec3, vec4, max, min, sqrt, dot, normalize, exp, select, texture, uniform, Loop, int, length, abs,
  getViewPosition, screenSize, floor, fract, mix, rtt,
} from 'three/tsl';

// measurement overrides (?shSteps= ?shScale= ?shMaxKm= ?shTerrain=0), for choosing the defaults within the budget
const q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
const num = (k, d) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);
/** Steps along each ray: fixed fractions of it. */
export const SHAFT_STEPS = num('shSteps', 16);
/** The march stops here (km) whatever the layer: beyond it the volume's mean stands. */
export const SHAFT_MAX_KM = num('shMaxKm', 40);
/** The march's resolution, a share of the canvas's. */
export const SHAFT_SCALE = num('shScale', 0.25);
const TERRAIN = q.get('shTerrain') !== '0';

/**
 * `atm`: the atmosphere (its A, U, luts and froxels); `cloud`, `cloudMean`: node functions of a world position (the
 * cloud shadow lookup's node and meanNode); `terrain`: the far terrain shadow's (env.nodes.terrainShadow), or null.
 */
export function createShafts({ atm, cloud, cloudMean, terrain: terrainIn = null }) {
  const terrain = TERRAIN ? terrainIn : null;
  const { A, U, luts } = atm;
  const F = atm.froxels.uniforms;
  const S = {
    /** the layer's top, km from the planet's centre (the aerosol's, or the lowest cloud base if lower) */
    topR: uniform(U.bottomRadius.value + 2).setName('shTopR'),
    strength: uniform(1).setName('shStrength'),
  };

  /** The march for one pixel: rgb, the pre-exposed light to add (negative where the air is shaded); a, the depth. */
  const march = (depthTex) => Fn(() => {
    const st = uv();
    const depth = depthTex.sample(st).r;
    const sky = depth.lessThanEqual(1e-7); // reversed depth: the far plane, nothing drawn
    const view = getViewPosition(st, depth, F.invProj);
    const dir = normalize(F.camRot.mul(vec4(view, 0)).xyz);
    const distKm = select(sky, float(1e9), length(view).div(1000));
    // to the layer's top along the ray (from inside the layer; from above, nothing)
    const P0 = F.camKm, r0 = length(P0), mu0 = dot(P0, dir).div(r0);
    const disc = S.topR.mul(S.topR).sub(r0.mul(r0).mul(float(1).sub(mu0.mul(mu0))));
    const tTop = select(r0.lessThan(S.topR), r0.mul(mu0).negate().add(sqrt(max(disc, 0))), float(0));
    const tEnd = min(min(distKm, tTop), float(SHAFT_MAX_KM));
    const nu = dot(dir, F.sunDir);
    const pr = A.rayleighPhase(nu), pm = A.miePhase(nu);
    const dt = tEnd.div(SHAFT_STEPS);
    const delta = vec3(0).toVar(), thr = vec3(1).toVar();
    Loop({ start: int(0), end: int(SHAFT_STEPS) }, ({ i }) => {
      const t = float(i).add(0.5).mul(dt);
      const P = P0.add(dir.mul(t));
      const r = length(P), up = P.div(r);
      const { ray, mie } = A.scatteringAt(r);
      const ext = A.extinctionAt(r);
      const muS = dot(up, F.sunDir);
      const tl = texture(luts.transmittance.texture, A.transmittanceUv(r, muS)).level(0).rgb.mul(A.sunVisibility(r, muS));
      const direct = tl.mul(ray.mul(pr).add(mie.mul(pm))).mul(F.sunWeight);
      // back to world metres on the app's planet (as the haze volume)
      const world = P.mul(r.sub(F.radiusShift).div(r)).mul(1000).add(F.centre);
      const ter = terrain ? terrain(world) : float(1);
      const lit = ter.mul(cloud(world));
      // what the pixel holds already: the clouds' area mean (the haze volume's while this pass runs). Against the sky as
      // well: the clouds draw no depth, and taken as sky they lost the boundary layer's warm light in front of them
      // (purple clouds); with the mean everywhere the picture keeps its average and gains the shafts' detail
      const held = ter.mul(cloudMean(world));
      const stx = exp(ext.mul(dt).negate());
      const e = max(ext, vec3(1e-9));
      delta.addAssign(thr.mul(direct.sub(direct.mul(stx)).div(e)).mul(lit.sub(held)));
      thr.mulAssign(stx);
    });
    return vec4(delta.mul(S.strength), depth);
  })();

  let half = null;
  /** The pipeline stage (src/render/pipeline.js): the quarter-resolution march put back by depth into the scene's colour. */
  const stage = {
    at: 'afterScene',
    readsDepth: true, // on WebGPU the multisampled depth is then kept (src/render/pipeline.js bufferPolicy)
    node: ({ color, depth }) => {
      half = rtt(march(depth), null, null, { resolutionScale: SHAFT_SCALE });
      return Fn(() => {
        const st = uv();
        const d = depth.sample(st).r;
        // the four quarter-resolution texels around this pixel, each weighed by how near its depth is to this pixel's
        const size = floor(screenSize.mul(SHAFT_SCALE)); // the march's target's (rtt's resolutionScale)
        const p = st.mul(size).sub(0.5), base = floor(p), f = fract(p);
        const acc = vec4(0).toVar();
        for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          const q = base.add(vec2(ox, oy)).add(0.5).div(size);
          const s = half.sample(q);
          const bil = mix(float(1).sub(f.x), f.x, float(ox)).mul(mix(float(1).sub(f.y), f.y, float(oy)));
          const w = bil.mul(float(1).div(abs(s.a.sub(d)).div(max(d, 1e-6)).mul(50).add(0.02)));
          acc.addAssign(vec4(s.rgb.mul(w), w));
        }
        const add = acc.rgb.div(max(acc.a, 1e-6));
        return vec4(max(color.rgb.add(add), vec3(0)), color.a);
      })();
    },
  };
  return {
    uniforms: S, stage,
    get target() { return half; },
    /** The layer's top for this frame: the aerosol's, or the lowest cloud base if lower (metres above sea level, or null). */
    setTop(lowestBaseM, effectiveRadiusM) {
      const aerosol = U.bottomRadius.value + U.mieTop.value;
      S.topR.value = lowestBaseM === null ? aerosol : Math.min(aerosol, (effectiveRadiusM + lowestBaseM) / 1000 + F.radiusShift.value);
    },
  };
}
