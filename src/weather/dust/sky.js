// The dust wall drawn (plan 01, section 7.10; task T7.6): one pipeline stage after the scene pass, at half resolution,
// put back by depth (as the light shafts are, src/weather/clouds/shafts.js). For each pixel the view ray is marched
// through the wall up to what the scene drew there (or on, over the sky), and the dust composited over the pixel:
// what is behind it dimmed by its transmittance, its own light added. The same pass draws it against the sky and in
// front of the terrain and the city, so the two meet without a seam; the haze volume does not carry it.
//
// Per pixel: where the ray enters the dust's outer bound (the front's arc pushed out by its lobes, billows and lead,
// below its ceiling), a search in SEARCH_M steps for where the dust begins (the face, often a few hundred metres past
// the bound), then STEPS steps spaced quadratically from there over SPAN_M (the face in steps of tens of metres, the
// long tail in kilometres), each lit exactly as the haze march lights a medium (src/sky/atmosphere/nodes.js
// integrateNode's dust term, with the haze volume's uniforms): the key light through the cloud shadow lookup (the
// clouds and the dust's own shadow: the map holds both, so the billows facing the Sun are lit and the others in their
// own shade, and the dust RELIEF_M toward the Sun: a bulge lit, the fold behind it in its shade), its albedo and
// forward-peaked phase, the sky's multiply scattered light, reddened by the dust overhead.
// The haze in front of the dust is the froxels' aerial perspective read where the dust begins.
import {
  Fn, uv, float, vec2, vec3, vec4, normalize, max, min, exp, dot, pow, select, sqrt, floor, fract, abs, mix, length,
  texture, Loop, int, Break, If, getViewPosition, screenSize, rtt,
} from 'three/tsl';
import { ARC_RADIUS_M, LOBE_PUSH_M, LEAD_M, FACE_PUSH_M } from '../dust.js';
import { DUST_SSA_RGB, DUST_G, DUST_DIFFUSE } from '../../sky/atmosphere/nodes.js';
import { MS_STORAGE_SCALE } from '../../sky/atmosphere/cpu.js';

// measurement overrides (?duSteps= ?duScale=), for choosing the defaults within the budget
const q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
const num = (k, d) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);
/** Lit steps along a ray, by quality level (Low's few, so SwiftShader draws it without a pass that runs for seconds). */
export const STEPS = { low: 6, high: 10, ultra: 10 };
/** The search for the face: steps of SEARCH_M over SEARCH_N of them, from the dust's outer bound. */
export const SEARCH_M = 140, SEARCH_N = 7;
/** How far past the face a ray is marched (metres): the head is opaque in a few kilometres, the tail thins over 12. */
export const SPAN_M = 14000;
/** How far toward the Sun each step looks for the dust that shades it (the billows' relief; metres). */
export const RELIEF_M = 250;
/** How much of the folds' shade the multiply scattered light takes. */
export const RELIEF_AMBIENT = 0.6;
/**
 * A thick dust wall is not a single-scattering medium: like a cloud it returns much of the sunlight entering its face after
 * many scatterings, in every direction, and blue less than red. The diffuse reflectance of a semi-infinite slab by the
 * two-stream approximation, R = (1 - s) / (1 + s) with s = sqrt((1 - omega) / (1 - omega g)), per channel from the dust's
 * single-scattering albedo (src/sky/atmosphere/nodes.js DUST_SSA_RGB: section 7.5's 0.93 at 550 nm and 0.88 at 440,
 * src/weather/medium.js SSA and SSA_440_DUST; 0.97 in the red, nearly conservative, an assumption) and G_DUST 0.70:
 * 0.53, 0.38, 0.28. A sunlit face is about as bright as the sky beside it and plainly tan; one the Sun is behind is dark.
 */
export const DUST_SLAB_R = DUST_SSA_RGB.map((w) => { const sq = Math.sqrt((1 - w) / (1 - w * DUST_G)); return (1 - sq) / (1 + sq); });
const RELIEF = q.get('duRelief') !== '0'; // ?duRelief=0: without the billows' relief (comparisons)
// ?duConst=1: the march returns at once (the put-back's cost alone); ?duUp=0: a single tap put back (the march's alone)
const CONST = q.get('duConst') === '1', UPSAMPLE = q.get('duUp') !== '0';
/** The pass's resolution, a share of the canvas's. */
export const DUST_SCALE = num('duScale', 0.5);
const hg = (nu, g) => float((1 - g * g) / (4 * Math.PI)).div(pow(max(float(1 + g * g).sub(nu.mul(2 * g)), 1e-4), 1.5));

/**
 * `field` (field.js), `atm` (the atmosphere: luts, A, froxels), `cloudShadow(posWorld)` (the lookup's node: the clouds
 * and the dust's shadow) or null. Returns { stage, level }: the stage for src/render/pipeline.js addStage.
 */
export function createDustStage(field, atm, { cloudShadow = null, lookup = null, level = 'high' } = {}) {
  // the clouds' shadow without the dust's channel (the map's dust is right for the ground, not for a point on the
  // face: carried back along the light to the ground it lands inside the wall and took the whole wall's shadow, though
  // the Sun shines on the face from open air); the dust's own toward the Sun is sampled instead (the relief taps)
  const cloudsOnly = lookup ? (P) => Fn(() => {
    const t = float(1).toVar();
    If(lookup.uniforms.on.greaterThan(0.5), () => { t.assign(lookup.masked(P.add(vec3(0, lookup.uniforms.groundR, 0)), vec4(1).sub(lookup.uniforms.dustMask))); });
    return t;
  })() : cloudShadow;
  const N = num('duSteps', STEPS[level] || STEPS.high);
  const D = field.U, { A, luts } = atm;
  const F = atm.froxels.uniforms;
  const ssa = vec3(...DUST_SSA_RGB);

  /** The march for one pixel: vec4(the dust's light composited with the haze in front, premultiplied; its opacity). */
  const march = (depthTex) => Fn(() => {
    const out = vec4(0).toVar();
    If(D.on.greaterThan(CONST ? 2 : 0.5), () => {
      const st = uv();
      const depth = depthTex.sample(st).r;
      const sky = depth.lessThanEqual(1e-7); // reversed depth: the far plane, nothing drawn
      const view = getViewPosition(st, depth, F.invProj);
      const dir = normalize(F.camRot.mul(vec4(view, 0)).xyz);
      const cam = F.camWorld;
      const tGeo = select(sky, float(1e9), length(view));
      const ceil = field.ceiling();
      // the ray's span below the ceiling
      const dy = dir.y;
      const tCeil = select(abs(dy).lessThan(1e-5), float(1e9), ceil.sub(cam.y).div(dy));
      const below = cam.y.lessThanEqual(ceil);
      const tLo = select(below, float(0), select(dy.lessThan(0), tCeil, float(1e9)));
      const tHi = select(below, select(dy.greaterThan(0), tCeil, float(1e9)), select(dy.lessThan(0), float(1e9), float(0)));
      // and inside the dust's outer bound in (x, z): the arc's circle pushed out by the lobes, the billows and the lead
      const c = D.dir.mul(D.frontM.add(ARC_RADIUS_M));
      const rOut = float(ARC_RADIUS_M + LOBE_PUSH_M + FACE_PUSH_M + 2 * LEAD_M);
      const oc = cam.xz.sub(c), dxz = dir.xz;
      const a2 = max(dot(dxz, dxz), 1e-8), bq = dot(oc, dxz), cq = dot(oc, oc).sub(rOut.mul(rOut));
      const disc = bq.mul(bq).sub(a2.mul(cq));
      If(disc.greaterThan(0), () => {
        const sq = sqrt(disc);
        const tBound = max(max(bq.negate().sub(sq).div(a2), tLo), 0);
        const tFar = min(min(bq.negate().add(sq).div(a2), tHi), tGeo);
        // the face: the first step of the search with dust (the lit march starts a step before it)
        const tFace = tFar.toVar();
        Loop({ start: int(0), end: int(SEARCH_N) }, ({ i }) => {
          const t = tBound.add(float(i).mul(SEARCH_M));
          If(t.greaterThan(tFar), () => { Break(); });
          If(field.sample(dir.mul(t).add(cam)).x.greaterThan(1e-6), () => { tFace.assign(max(t.sub(SEARCH_M), tBound)); Break(); });
        });
        // nothing found in the search: the tail beyond it (thin dust, seen through) from the search's end
        If(tFace.greaterThanEqual(tFar), () => { tFace.assign(min(tBound.add(SEARCH_M * SEARCH_N), tFar)); });
        const t0 = tFace, t1 = min(tFar, t0.add(SPAN_M));
        If(t1.greaterThan(t0.add(1)), () => {
          const T = float(1).toVar(), L = vec3(0).toVar(), tIn = float(1e9).toVar();
          // the lights once per pixel, at the dust's height (on a flat ground their cosines are the same along the ray)
          const r = F.camKm.length().add(max(float(600).sub(cam.y), 0).div(1000));
          const lights = [{ dir: F.sunDir, weight: F.sunWeight, sun: true }, { dir: F.moonDir, weight: F.moonWeight, sun: false }];
          let direct = vec3(0), rest = vec3(0), slab = vec3(0);
          for (const l of lights) {
            const muS = l.dir.y;
            const tl = texture(luts.transmittance.texture, A.transmittanceUv(r, muS)).level(0).rgb.mul(A.sunVisibility(r, muS));
            const msl = texture(luts.ms.texture, A.msUv(r, muS)).level(0).rgb.mul(1 / MS_STORAGE_SCALE).mul(F.cloudMs);
            const d = tl.mul(hg(dot(dir, l.dir), DUST_G)).mul(l.weight);
            if (l.sun) direct = d; else rest = rest.add(d);
            rest = rest.add(msl.mul(l.weight));
            // the key light's many-times-scattered return (the slab's reflectance, evenly in direction)
            if (l.sun) slab = tl.mul(l.weight).mul(vec3(...DUST_SLAB_R)).div(Math.PI);
          }
          const directSsa = direct.mul(ssa).toVar(), restSsa = rest.mul(ssa).toVar(), slabSun = slab.toVar();
          const sunWorld = normalize(F.sunDir); // (the atmosphere's frame is the world's axes)
          const span = t1.sub(t0);
          Loop({ start: int(0), end: int(N) }, ({ i }) => {
            const k = float(i);
            const ta = t0.add(span.mul(k.mul(k).div(N * N))), tb = t0.add(span.mul(k.add(1).mul(k.add(1)).div(N * N)));
            const P = cam.add(dir.mul(ta.add(tb).mul(0.5)));
            const ds = field.sample(P);
            const sig = ds.x.mul(0.001);
            If(sig.greaterThan(1e-9), () => {
              const a = float(1).sub(exp(sig.mul(tb.sub(ta)).negate()));
              // the clouds' shadow and the dust's over the ground (the map), and the billows' own: the dust a short way
              // toward the Sun (the map holds the depth over each ground point, so one bulge cannot shade another in it)
              // the dust toward the Sun: two taps, at RELIEF_M and three times it (the face's billows and the head behind)
              const local = RELIEF ? exp(field.sample(P.add(sunWorld.mul(RELIEF_M))).x.add(field.sample(P.add(sunWorld.mul(RELIEF_M * 3))).x.mul(2))
                .mul(-0.001 * RELIEF_M * 0.51)) : float(1);
              const shadow = (cloudsOnly ? cloudsOnly(P) : float(1)).mul(local);
              // (the multiply scattered light is weaker in the folds too: with the Sun behind the viewer the dust's
              // forward-peaked phase sends little direct light back, and this is the face's relief)
              // the single scattering (its forward phase) and the sky's light, reddened by the dust overhead; and the
              // sunlight that reaches this step (the shadow map's dust and clouds, the dust toward the Sun) returned by
              // the thick dust after many scatterings: billows facing the Sun lit, the folds between them in its shade
              const J = directSsa.mul(shadow).add(restSsa.mul(mix(float(1), local, RELIEF_AMBIENT)))
                .mul(exp(vec3(...DUST_DIFFUSE).mul(ds.y).negate()))
                .add(slabSun.mul(shadow));
              tIn.assign(min(tIn, ta));
              L.addAssign(T.mul(a).mul(J));
              T.mulAssign(float(1).sub(a));
            });
            If(T.lessThan(0.005), () => { Break(); });
          });
          const alpha = float(1).sub(T);
          If(alpha.greaterThan(1e-4), () => {
            // the haze in front of the dust: the froxels' aerial perspective where the dust begins (L is pre-exposed)
            const ap = atm.froxels.aerialPerspective(cam.add(dir.mul(max(tIn, 1))));
            out.assign(vec4(L.mul(ap.a).add(ap.rgb.mul(alpha)), alpha));
          });
        });
      });
    });
    return out;
  })();

  let half = null;
  const stage = {
    at: 'afterScene',
    readsDepth: true, // on WebGPU the multisampled depth is then kept (src/render/pipeline.js bufferPolicy)
    node: ({ color, depth }) => {
      half = rtt(march(depth), null, null, { resolutionScale: DUST_SCALE });
      if (!UPSAMPLE) return Fn(() => { const dust = half.sample(uv()); return vec4(color.rgb.mul(float(1).sub(dust.a)).add(dust.rgb), color.a); })();
      return Fn(() => {
        const st = uv();
        const d = depth.sample(st).r;
        // the four half-resolution texels around this pixel, each weighed by how near its depth is to this pixel's
        // (the shafts' upsampling: no halo of dust round a tower against the wall)
        const size = floor(screenSize.mul(DUST_SCALE));
        const p = st.mul(size).sub(0.5), base = floor(p), f = fract(p);
        const acc = vec4(0).toVar(), wsum = float(0).toVar();
        for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
          const qq = base.add(vec2(ox, oy)).add(0.5).div(size);
          const s = half.sample(qq);
          const dq = depth.sample(qq).r;
          const bil = mix(float(1).sub(f.x), f.x, float(ox)).mul(mix(float(1).sub(f.y), f.y, float(oy)));
          const w = bil.mul(float(1).div(abs(dq.sub(d)).div(max(d, 1e-6)).mul(50).add(0.02)));
          acc.addAssign(s.mul(w));
          wsum.addAssign(w);
        }
        const dust = acc.div(max(wsum, 1e-6));
        return vec4(color.rgb.mul(float(1).sub(dust.a)).add(dust.rgb), color.a);
      })();
    },
  };
  return { stage, level, get target() { return half; } };
}
