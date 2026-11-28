// Aerial perspective (plan 01, section 7.4; task T3.4): a camera-frustum volume of in-scattered light and
// transmittance, N x N texels across the view by N depth slices spaced quadratically to min(camera.far, 400 km),
// stored as one 2D atlas (N*N x N; the slices side by side) so it is filled by a fragment pass on both backends. Each
// texel integrates from the camera to its slice's far end along its view ray; the Sun's term is multiplied by the far
// terrain shadow (env.nodes.terrainShadow, filled by the shadows of T3.6), so valleys in mountain shade scatter less.
//
// Materials read it through aerialPerspective(positionWorld) as the scene's fog node: colour x transmittance + light,
// with no depth reconstruction, so MSAA edges, the reversed and the logarithmic depth buffers are all the same to it.
// Values are pre-exposed (cd/m2 x exposure), like everything in the HDR buffer.
// Hillaire 2020, section 5.4 (MIT, Copyright (c) 2020 Epic Games, Inc.); see LICENSES.md.
import { Vector3, Matrix4 } from 'three';
import { QuadMesh, MeshBasicNodeMaterial } from 'three/webgpu';
import {
  Fn, uv, float, vec2, vec3, vec4, floor, clamp, max, min, sqrt, dot, normalize, texture, uniform, renderGroup, mix, select,
  positionWorld, cameraPosition, output, length,
} from 'three/tsl';
import { lutTarget } from './luts.js';
import { integrateNode } from './nodes.js';

const u = (v, name) => uniform(v).setGroup(renderGroup).setName(name);
export const MAX_DISTANCE_M = 400000;
/**
 * The largest resolution (Ultra's): the atlas is made once at this size, N_MAX^2 x N_MAX texels (2 MB at half float),
 * and a lower resolution n draws into and reads from its n^2 x n corner. A new atlas per resolution, put in the texture
 * node at a quality change, left the materials built before it holding the destroyed one on WebGPU ("Destroyed texture
 * used in a submit" on every frame after; part 2 of the Fly merge, item 8), as the Sun's shadow map once did
 * (src/render/setupQuality.js resizeShadowMap): what a built material samples is never replaced or disposed.
 */
export const N_MAX = 64;
export const FROXEL_SAMPLES = 12;

/**
 * The volume. `terrainShadow(posWorldNode) -> float node` (env.nodes.terrainShadow). `n`: texels per side.
 * Uniforms: the camera that the volume was built for (its position in km from the planet's centre, its view-projection
 * and inverse), the lights (atmosphere directions, pre-exposed weights), the planet's centre (world metres).
 */
export function createFroxels(atm, { n: n0 = 32, terrainShadow = null } = {}) {
  let cloudShadow = null, cloudMean = null; // phase 6: set when the clouds first load (setCloudShadow), so a clear sky compiles none of it
  let rainMedium = null; // phase 7: the rain's extinction (km^-1) at a world position (setRainMedium), with the clouds
  let rainLight = null; // phase 7: the light the rain scatters there besides the Sun's and the Moon's (the city's; pre-exposed rgb per km^-1)
  let dustMedium = null; // phase 7 (T7.6): the dust wall's (km^-1, at 550 nm) at a world position (setDustMedium)
  const { U, A, luts } = atm;
  let n = Math.min(n0, N_MAX);
  const target = lutTarget(N_MAX * N_MAX, N_MAX);
  /** The corner the volume uses at resolution n: drawn with the target's viewport and scissor, read through `fill`. */
  const fill = uniform(new Vector3(1, 1, 0)).setGroup(renderGroup).setName('apFill');
  function useCorner() {
    target.viewport.set(0, 0, n * n, n); target.scissor.set(0, 0, n * n, n); target.scissorTest = true;
    fill.value.set((n * n) / (N_MAX * N_MAX), n / N_MAX, 0);
  }
  useCorner();
  // one texture node for the atlas, sampled with .sample(): a new resolution swaps its value, no new shader
  const atlas = texture(target.texture);
  const U2 = {
    /** texels per side (the lookup reads it; the pass is rebuilt for a new one) */
    n: u(n, 'apN'),
    camKm: u(new Vector3(0, U.bottomRadius.value, 0), 'apCamKm'),
    camWorld: u(new Vector3(), 'apCamWorld'),
    /** the inverse projection and the camera's rotation (its world matrix without the translation): the rays */
    invProj: u(new Matrix4(), 'apInvProj'),
    camRot: u(new Matrix4(), 'apCamRot'),
    viewProj: u(new Matrix4(), 'apViewProj'),
    maxDistance: u(150000, 'apMaxDistance'),
    sunDir: u(new Vector3(0, 1, 0), 'apSunDir'),
    moonDir: u(new Vector3(0, 1, 0), 'apMoonDir'),
    sunWeight: u(new Vector3(0, 0, 0), 'apSunWeight'),
    moonWeight: u(new Vector3(0, 0, 0), 'apMoonWeight'),
    centre: u(atm.centre.clone(), 'apCentre'),
    /** the atmosphere planet's radius minus the world's (km): another planet (the oracle's) keeps altitudes */
    radiusShift: u(0, 'apRadiusShift'),
    on: u(1, 'apOn'),
    /** phase 6: the clouds' dimming of the sky's (multiply scattered) light in the haze; 1 with no cloud */
    cloudMs: u(1, 'apCloudMs'),
    /** phase 6 (T6.7): 1 while the light shafts pass runs: the volume carries the clouds' area mean, the pass the detail */
    shafts: u(0, 'apShafts'),
  };
  const makePass = (n) => {
  const material = new MeshBasicNodeMaterial();
  material.fragmentNode = Fn(() => {
    const p = uv().mul(vec2(n * n, n));
    const slice = floor(p.x.div(n));
    const sx = p.x.sub(slice.mul(n)).div(n), sy = p.y.div(n);
    // the view ray through this texel's centre, from the inverse projection (section 5.7: never fov and aspect), in the
    // camera's own frame and then turned by its rotation: no world position enters. Unprojected through the inverse
    // view-projection and less the camera's position, the point at NDC z = 1 (the near plane under reversed depth, 2 cm
    // from Fly's eye) was lost in float32 285 km from the origin at cruise (a 3 cm grid): the Fly merge, 25 November
    const ndc = vec4(sx.mul(2).sub(1), sy.mul(2).sub(1), 1, 1);
    const pv = U2.invProj.mul(ndc);
    const dir = normalize(U2.camRot.mul(vec4(pv.xyz.div(pv.w), 0)).xyz);
    const z = slice.add(1).div(n);
    const dKm = U2.maxDistance.mul(z).mul(z).div(1000);
    const shadow = terrainShadow || cloudShadow ? (t, P) => {
      // P is km from the planet's centre on the atmosphere's planet; back to world metres on the app's
      const r = length(P);
      const world = P.mul(r.sub(U2.radiusShift).div(r)).mul(1000).add(U2.centre);
      void t;
      // phase 6 (T6.7): the Sun through cloud at each sample, so broken cloud casts shafts in the haze
      const terrain = terrainShadow ? terrainShadow(world) : float(1);
      if (!cloudShadow) return terrain;
      return terrain.mul(cloudMean ? mix(cloudShadow(world), cloudMean(world), U2.shafts) : cloudShadow(world));
    } : null;
    // phase 7: the rain below cloud base (src/weather/rain/field.js), at each sample, back in world metres
    const medium = rainMedium ? (t, P) => {
      const r = length(P);
      return rainMedium(P.mul(r.sub(U2.radiusShift).div(r)).mul(1000).add(U2.centre));
    } : null;
    const mediumLight = rainMedium && rainLight ? (t, P) => {
      const r = length(P);
      return rainLight(P.mul(r.sub(U2.radiusShift).div(r)).mul(1000).add(U2.centre));
    } : null;
    // phase 7 (T7.6): the dust wall (src/weather/dust/field.js sample: vec2(km^-1, the depth overhead)), beside the
    // rain: its own optics (nodes.js DUST_SSA_RGB, DUST_DIFFUSE)
    const dust = dustMedium ? (t, P) => {
      const r = length(P);
      return dustMedium(P.mul(r.sub(U2.radiusShift).div(r)).mul(1000).add(U2.centre));
    } : null;
    const res = integrateNode(A, U, {
      pos: U2.camKm, dir,
      lights: [{ dir: U2.sunDir, weight: U2.sunWeight }, { dir: U2.moonDir, weight: U2.moonWeight }],
      transmittance: luts.transmittance.texture, ms: luts.ms.texture, samples: FROXEL_SAMPLES, tMax: dKm, ground: false, shadow, msScale: U2.cloudMs, medium, mediumLight, dust,
    });
    const T = dot(res.T, vec3(0.2126, 0.7152, 0.0722));
    // phase 4: the artificial light the haze gathers up to this slice (atm.setArtificialLight), added per texel when
    // the volume is built, not per pixel (the per-pixel lookup cost a fifth of a light scene's frame on WebGL2)
    const L = atm.artificial && atm.artificial.haze ? res.L.add(atm.artificial.haze({ view: dir, dist: dKm.mul(1000) })) : res.L;
    return vec4(L, T);
  })();
  return new QuadMesh(material);
  };
  let quad = makePass(n);
  // A rebuilt pass (the clouds' shadow, the rain or the dust in the march, a new resolution) draws nothing until its
  // program is built, and with another part's compile hook in place that takes frames. Drawn into the volume then, it
  // cleared the volume and left it empty, and everything behind the haze was black: the ground and the towers for two
  // frames when the first clouds came (28 November 2026, both backends; the view cards drawn in those frames kept it).
  // So a rebuilt pass is tried on a 1 x 1 target first, and the volume keeps what it holds, at the resolution it was
  // drawn at, until that try draws.
  const scratch = lutTarget(1, 1);
  let fresh = false; // the pass was rebuilt and has not drawn yet
  let shown = n; // the resolution the volume holds (and the lookup reads)
  function rebuild() {
    quad.material.dispose(); // the pass's own material, which nothing else holds
    quad = makePass(n);
    fresh = true;
    last.key = '';
  }

  /** The aerial-perspective node at a world position: vec4(rgb pre-exposed light, transmittance). */
  function aerialPerspective(pos) {
    const N = U2.n;
    const clip = U2.viewProj.mul(vec4(pos, 1));
    const half = float(0.5).div(N);
    const sxy = clamp(clip.xy.div(max(clip.w, 1e-6)).mul(0.5).add(0.5), half, float(1).sub(half));
    const d = length(pos.sub(U2.camWorld));
    // slice k holds the light up to maxDistance ((k + 1) / n)^2
    const zf = sqrt(min(d.div(U2.maxDistance), 1)).mul(N).sub(1);
    const k0 = clamp(floor(zf), 0, N.sub(1)), k1 = min(k0.add(1), N.sub(1));
    const f = clamp(zf.sub(k0), 0, 1);
    const at = (k) => atlas.sample(vec2(k.add(sxy.x).div(N), sxy.y).mul(fill.xy)).level(0);
    const a = at(k0), b = at(k1);
    const v = mix(a, b, f);
    // nearer than the first slice's end: from nothing at the camera to the first slice
    const near = clamp(zf.add(1), 0, 1);
    return select(zf.lessThan(0), mix(vec4(0, 0, 0, 1), a, near), v);
  }

  /** The scene's fog node: what lies behind every lit surface's colour (materials with fog: true). */
  const fogNode = Fn(() => {
    const ap = aerialPerspective(positionWorld);
    const on = U2.on;
    // the interim city glow as path radiance: what the haze in front of a surface adds (1 - T) of the glow toward it
    const view = normalize(positionWorld.sub(U2.camWorld));
    const glow = atm.sky && atm.cityGlowNode ? atm.cityGlowNode(atm.sky, dot(view, atm.sky.up)).mul(float(1).sub(ap.a)) : vec3(0);
    return vec4(output.rgb.mul(mix(float(1), ap.a, on)).add(ap.rgb.add(glow).mul(on)), output.a);
  })();

  const last = { view: new Matrix4(), proj: new Matrix4(), key: '' };
  const vp = new Matrix4(), pos = new Vector3();
  return {
    get target() { return target; }, uniforms: U2, aerialPerspective, fogNode,
    get n() { return n; },
    /** A rebuilt pass has not drawn yet (its program is being built): the volume holds what it held; build() tries again. */
    get pending() { return fresh; },
    /** phase 6: the cloud shadow in the march (a node function of a world position); rebuilds the pass, redraws next. */
    setCloudShadow(fn, mean = null) {
      if (fn === cloudShadow && mean === cloudMean) return;
      cloudShadow = fn; cloudMean = mean;
      rebuild();
    },
    /**
     * phase 7: the rain in the march (a node function of a world position, km^-1), and the light it scatters besides the
     * Sun's and the Moon's (`light(posWorld)`, pre-exposed rgb per km^-1 of rain: the city's); rebuilds the pass.
     */
    setRainMedium(fn, light = null) {
      if (fn === rainMedium && light === rainLight) return;
      rainMedium = fn; rainLight = fn ? light : null;
      rebuild();
    },
    /** phase 7 (T7.6): the dust wall in the march (a node function of a world position: vec2(km^-1, depth overhead)). */
    setDustMedium(fn) {
      if (fn === dustMedium) return;
      dustMedium = fn;
      rebuild();
    },
    /** A new resolution (the quality profile's `froxels`: Low 16, High 32, Ultra 64); the next build redraws. */
    setResolution(n2) {
      n2 = Math.min(n2 || 0, N_MAX);
      if (!n2 || n2 === n) return;
      n = n2;
      rebuild(); // (its corner of the target and the lookup's n follow when it first draws: build)
    },
    /**
     * Rebuild for `camera` if it, or anything else (`key`: the lights, the exposure, the tables), changed since the
     * last build. Returns whether it drew.
     */
    build(renderer, camera, { key, sun, moon, sunWeight, moonWeight, radiusShiftKm = 0 }) {
      if (fresh) {
        const previous = renderer.getRenderTarget(), before = renderer.info.render.drawCalls;
        renderer.setRenderTarget(scratch);
        quad.render(renderer);
        const after = renderer.info.render.drawCalls;
        renderer.setRenderTarget(previous);
        // (a draw call was made: the count went up, or was reset by this render and is above zero)
        if (!(after > before || (after < before && after > 0))) return false;
        fresh = false;
        if (shown !== n) { useCorner(); U2.n.value = n; shown = n; }
      }
      camera.updateMatrixWorld();
      if (last.key === key && last.view.equals(camera.matrixWorld) && last.proj.equals(camera.projectionMatrix)) return false;
      last.key = key; last.view.copy(camera.matrixWorld); last.proj.copy(camera.projectionMatrix);
      camera.getWorldPosition(pos);
      U2.camWorld.value.copy(pos);
      U2.camKm.value.copy(pos).sub(atm.centre).multiplyScalar(0.001);
      U2.camKm.value.setLength(U2.camKm.value.length() + radiusShiftKm);
      U2.radiusShift.value = radiusShiftKm;
      vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      U2.viewProj.value.copy(vp);
      U2.invProj.value.copy(camera.projectionMatrixInverse);
      U2.camRot.value.copy(camera.matrixWorld).setPosition(0, 0, 0);
      U2.maxDistance.value = Math.min(camera.far, MAX_DISTANCE_M);
      U2.sunDir.value.copy(sun); U2.moonDir.value.copy(moon);
      U2.sunWeight.value.set(...sunWeight); U2.moonWeight.value.set(...moonWeight);
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      quad.render(renderer);
      renderer.setRenderTarget(previous);
      return true;
    },
    dispose() { target.dispose(); scratch.dispose(); quad.material.dispose(); },
  };
}
