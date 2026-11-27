// The dust wall seen against the sky (plan 01, section 7.10; task T7.6). Geometry seen through the dust gets it from the
// haze march (froxels.js's dust hook, the same field); the sky dome does not read the haze volume, so this pass draws
// the dust over the sky alone, as the rain's (src/weather/rain/shafts.js): a sphere about the camera at 0.95 of the far
// plane, so everything in the scene hides it, after the clouds seen from outside (the dust is below their bases).
//
// Per pixel: where the view ray enters the dust's outer bound (the front's arc pushed out by its lobes and lead, below
// its ceiling), SAMPLES steps spaced quadratically over SPAN_M from there (the leading edge in steps of a few tens of
// metres, the long tail in kilometres; anchored to the wall, so a moving camera does not slide them across it). Each step
// is lit exactly as the haze march lights the dust (src/sky/atmosphere/nodes.js integrateNode's dust term, with the
// haze volume's own uniforms): the Sun and the Moon through the transmittance table and the cloud shadow lookup (the
// clouds and the dust's own shadow: the map holds both), the dust's forward-peaked phase and its albedo (tan: blue
// absorbed), and the sky's multiply scattered light from its table, dimmed by the clouds; so the dust over the sky and
// over the terrain behind it are the same colour at the horizon. The haze in front of the dust is the froxels' aerial
// perspective read before the dust begins (it holds the dust too).
import { Mesh, SphereGeometry, BackSide, Color } from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  Fn, float, vec3, vec4, normalize, max, min, exp, dot, pow, select, positionWorld, positionLocal, cameraPosition, cameraFar,
  uniform, renderGroup, If, texture, modelWorldMatrixInverse, sqrt, floor, Loop, int, Break,
} from 'three/tsl';
import { ARC_RADIUS_M, LOBE_PUSH_M, LEAD_M } from '../dust.js';
import { DUST_SSA_RGB, DUST_G, DUST_DIFFUSE } from '../../sky/atmosphere/nodes.js';
import { MS_STORAGE_SCALE } from '../../sky/atmosphere/cpu.js';

/**
 * Steps along a ray, by quality level (quadratically spaced from the wall's bound: the first few tens of metres long, at
 * its edge). Measured on WebGPU High, the reference M4, the dust's whole cost a frame with the clock paused: 24 steps
 * 4.3 ms, 12 steps 1.2 ms; 10 for the budget of 1 ms. Low's few, so SwiftShader draws it without a pass that runs for
 * seconds.
 */
export const SAMPLES = { low: 6, high: 10, ultra: 10 };
/** How far past its entry a ray is marched (metres): the head is opaque in a few kilometres, the tail thins over 12. */
export const SPAN_M = 16000;
const rg = (v, name) => uniform(v).setGroup(renderGroup).setName(name);
const hg = (nu, g) => float((1 - g * g) / (4 * Math.PI)).div(pow(max(float(1 + g * g).sub(nu.mul(2 * g)), 1e-4), 1.5));

/**
 * `field` (field.js), `atm` (the atmosphere: luts, A, froxels), `cn` (the cloud nodes: the Sun's direction and its light
 * above the atmosphere), `cloudShadow(posWorld)` (the lookup's node: the clouds and the dust's shadow) or null.
 */
// measurement overrides (?duSteps= ?duShadow=0 ?duMoon=0), for choosing the defaults within the budget
const q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
export function createDustSky(field, atm, cn, { cloudShadow: shadowIn = null, level = 'high' } = {}) {
  const N = q.has('duSteps') ? Number(q.get('duSteps')) : SAMPLES[level] || SAMPLES.high;
  const cloudShadow = q.get('duShadow') === '0' ? null : shadowIn;
  const withMoon = q.get('duMoon') !== '0';
  const D = field.U, { A, luts } = atm;
  const F = atm.froxels.uniforms;
  void cn; void rg; void Color;
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: true, side: BackSide, fog: false });
  material.name = 'dust wall sky';
  // (its own transform taken back out, as the dome's: Fly moves and scales what it draws, decision 29)
  material.positionNode = modelWorldMatrixInverse.mul(vec4(cameraPosition.add(positionLocal.mul(cameraFar.mul(0.95))), 1)).xyz;
  const ssa = vec3(...DUST_SSA_RGB);
  const shade = Fn(() => {
    const out = vec4(0).toVar();
    If(D.on.greaterThan(0.5), () => {
      const dir = normalize(positionWorld.sub(cameraPosition));
      const cam = cameraPosition;
      const ceil = field.ceiling();
      // the ray's span below the ceiling
      const dy = dir.y;
      const tCeil = select(dy.abs().lessThan(1e-5), float(1e9), ceil.sub(cam.y).div(dy));
      const below = cam.y.lessThanEqual(ceil);
      const tLo = select(below, float(0), select(dy.lessThan(0), tCeil, float(1e9)));
      const tHi = select(below, select(dy.greaterThan(0), tCeil, float(1e9)), select(dy.lessThan(0), float(1e9), float(0)));
      // and inside the dust's outer bound in (x, z): the arc's circle pushed out by the lobes and the lead
      const c = D.dir.mul(D.frontM.add(ARC_RADIUS_M));
      const rOut = float(ARC_RADIUS_M + LOBE_PUSH_M + 2 * LEAD_M);
      const oc = cam.xz.sub(c), dxz = dir.xz;
      const a2 = max(dot(dxz, dxz), 1e-8), bq = dot(oc, dxz), cq = dot(oc, oc).sub(rOut.mul(rOut));
      const disc = bq.mul(bq).sub(a2.mul(cq));
      If(disc.greaterThan(0), () => {
        const sq = sqrt(disc);
        const t0 = max(max(bq.negate().sub(sq).div(a2), tLo), 0);
        const t1 = min(min(bq.negate().add(sq).div(a2), tHi), t0.add(SPAN_M));
        If(t1.greaterThan(t0.add(1)), () => {
          const T = float(1).toVar(), L = vec3(0).toVar(), tIn = float(1e9).toVar();
          // the haze march's lights (atmosphere frame, pre-exposed weights): their phases for this view
          const lights = [{ dir: F.sunDir, weight: F.sunWeight, sun: true }, ...(withMoon ? [{ dir: F.moonDir, weight: F.moonWeight, sun: false }] : [])]
            .map((l) => ({ ...l, p: hg(dot(dir, l.dir), DUST_G) }));
          // the lights at the dust's height, once per pixel: on a flat ground their cosines are the same along the ray,
          // and the dust's 2 km of height move the tables' radius by nothing that shows. The key light's direct part
          // (shadowed per step) and the rest (the Moon's direct light, the sky's multiply scattered light)
          const r = F.camKm.length().add(max(float(600).sub(cam.y), 0).div(1000)); // the haze march's radius, 600 m up
          let direct = vec3(0), rest = vec3(0);
          for (const l of lights) {
            const muS = l.dir.y;
            const tl = texture(luts.transmittance.texture, A.transmittanceUv(r, muS)).level(0).rgb.mul(A.sunVisibility(r, muS));
            const msl = texture(luts.ms.texture, A.msUv(r, muS)).level(0).rgb.mul(1 / MS_STORAGE_SCALE).mul(F.cloudMs);
            if (l.sun) direct = tl.mul(l.p).mul(l.weight); else rest = rest.add(tl.mul(l.p).mul(l.weight));
            rest = rest.add(msl.mul(l.weight));
          }
          const directSsa = direct.mul(ssa).toVar(), restSsa = rest.mul(ssa).toVar();
          const span = t1.sub(t0);
          // a shader loop, its body compiled once (unrolled, 24 copies of the field, the lookup and the lights made a
          // shader that cost 85 ms a frame on the reference M4; 8 copies 3 ms)
          Loop({ start: int(0), end: int(N) }, ({ i }) => {
            // quadratic spacing from the entry: steps of span (2k + 1) / N^2
            const k = float(i);
            const ta = t0.add(span.mul(k.mul(k).div(N * N))), tb = t0.add(span.mul(k.add(1).mul(k.add(1)).div(N * N)));
            const t = ta.add(tb).mul(0.5), dt = tb.sub(ta);
            const P = cam.add(dir.mul(t));
            const ds = field.sample(P);
            const sig = ds.x.mul(0.001); // per metre
            // (no work where there is no dust: above the wall's top within its bound)
            If(sig.greaterThan(1e-9), () => {
              const a = float(1).sub(exp(sig.mul(dt).negate()));
              // integrateNode's dust term at this point: the key light through the clouds and the dust above it, the
              // rest as it is, reddened by the dust overhead
              const shadow = cloudShadow ? cloudShadow(P) : float(1);
              const J = directSsa.mul(shadow).add(restSsa).mul(exp(vec3(...DUST_DIFFUSE).mul(ds.y).negate()));
              tIn.assign(min(tIn, ta));
              L.addAssign(T.mul(a).mul(J));
              T.mulAssign(float(1).sub(a));
            });
            // the dust in front is opaque: nothing behind it shows
            If(T.lessThan(0.005), () => { Break(); });
          });
          const alpha = float(1).sub(T);
          If(alpha.greaterThan(1e-4), () => {
            // the haze in front of the dust, read at the end of the last froxel slice before the ray meets it (the
            // volume holds the dust too: read at the dust's own distance it would take its light out a second time)
            const F2 = atm.froxels.uniforms;
            const kIn = floor(sqrt(min(tIn.div(F2.maxDistance), 1)).mul(F2.n));
            const tAp = F2.maxDistance.mul(kIn.div(F2.n).mul(kIn.div(F2.n)));
            const ap = atm.froxels.aerialPerspective(cameraPosition.add(dir.mul(max(tAp, 1))));
            // (L is pre-exposed: the lights' weights are)
            out.assign(vec4(L.div(alpha).mul(ap.a).add(ap.rgb), alpha));
          });
        });
      });
    });
    return out;
  })();
  material.colorNode = shade.rgb;
  material.opacityNode = shade.a;
  const mesh = new Mesh(new SphereGeometry(1, 48, 24), material);
  mesh.name = 'dust wall sky';
  mesh.frustumCulled = false;
  mesh.renderOrder = -11; // after the clouds seen from outside (-40), before the rain's shafts (-10): the dust is lowest
  mesh.visible = false;
  return {
    mesh, material, level,
    /** Show it while there is a wall. */
    update(on) { mesh.visible = !!on; },
    dispose() { mesh.geometry.dispose(); material.dispose(); },
  };
}
