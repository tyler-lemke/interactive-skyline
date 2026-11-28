// Reflections on wet ground (plan 01, section 7.11; task T7.4). High and Ultra: a screen-space trace at half resolution
// on wet, near-horizontal pixels only. The normal is rebuilt from the scene's depth (its screen derivatives: no extra
// scene target) and the mirror's strength comes from the wetness field (src/weather/rain/wetNodes.js wetMirrorAt), so a
// dry pixel costs one branch. Standing water is flat, so the ray is the view's mirror about the horizontal (not about the rebuilt normal,
// whose noise would scatter it). Where the ray finds the scene, what the wet material mirrored of the sky there is
// taken out and the scene's colour at the hit is put in, drawn out downward into a streak. Where the ray leaves the
// screen, the material's sky stays (the plan's fallback). The pass is in the pipeline only while anything is wet; it
// is added and removed as the light shafts are, so a dry frame pays nothing.
//
// Not three's SSRNode, which the plan names (decision S21): its march spends steps in proportion to the ray's length on
// the screen with one thickness for every depth, and at a city's scale (rays kilometres long from a road 1.7 m below
// the eye) it found the skyline only in a band a few pixels high under the horizon at 1.7 ms, and nothing with its
// refinement on. This trace steps along the ray in world metres, geometrically from SSR_NEAR_M to SSR_FAR_M, with a
// thickness that grows with the step, then bisects the crossing.
//
// Low: no trace. The bloom's blurred frame, sampled in the direction mirrored about the horizontal (what a flat mirror
// shows of things far away) and drawn out downward, in place of the sky the wet material mirrored, after the bloom. A
// sign above the horizon then reads as a soft streak on the road below it. Only while the bloom runs (the look turns it
// off by day when nothing is bright: then there is nothing to streak).
import {
  Fn, vec2, vec3, vec4, uv, max, min, normalize, cross, abs, smoothstep, getViewPosition, getScreenPosition,
  uniform, If, float, int, screenSize, rtt, Loop, Break, isBackgroundDepth, pow, dFdx, dFdy,
} from 'three/tsl';
import { HalfFloatType, Matrix4, Vector3 } from 'three';
import { W, wetMirrorAt } from '../weather/rain/wetNodes.js';
import { exposure, physical } from './materials/shared.js';

/** The trace's resolution, as a share of the frame's. */
export const SSR_SCALE = 0.5;
/** Steps along the reflected ray, spaced geometrically from SSR_NEAR_M to SSR_FAR_M. */
export const SSR_STEPS = 24;
/** Bisections of the step that crossed the scene. */
export const SSR_REFINE = 4;
export const SSR_NEAR_M = 0.4;
export const SSR_FAR_M = 4000;
/** How far a reflection is drawn out downward on the screen (half-resolution texels at the most). */
export const STREAK_TEXELS = 10;
/** Low's streak: the bloom sampled this far down from the mirrored point (a share of the frame's height). */
export const LOW_STREAK = 0.04;
/** Beyond this distance (m) the passes fade out over as far again: there the wet material's own sky stays (the trace
 * reads every wet pixel as asphalt, and far terrain is soil and rock, matt when wet; a puddle there is under a pixel). */
export const REFLECT_FAR_M = 1200;

const GROWTH = (SSR_FAR_M / SSR_NEAR_M) ** (1 / (SSR_STEPS - 1));

export function createReflections(app) {
  const { pipeline } = app;
  if (!pipeline || !pipeline.addStage || pipeline.legacy) return null;
  // the drawing camera's matrices, copied each frame (the trace draws a quad: three's camera nodes are the quad's there)
  const proj = uniform(new Matrix4()), projInv = uniform(new Matrix4()), view = uniform(new Matrix4()), camWorld = uniform(new Matrix4());
  const camPos = uniform(new Vector3());
  let surface = null;
  const stage = {
    id: 'wet reflections',
    at: 'afterScene',
    // the multisampled depth is read (WebGPU has no depth resolve): kept, as the light shafts' is
    readsDepth: true,
    node: ({ color, depth }) => {
      const sceneColor = pipeline.sceneColor;
      // the view-space position at a pixel from the depth (sampled, as the light shafts do: a multisampled depth cannot
      // be loaded texel by texel); the normal from its screen derivatives
      const texel = vec2(1).div(screenSize);
      const posAt = (q) => getViewPosition(q, depth.sample(q).r, projInv);
      // the trace, at half resolution: rgb the scene's colour at the hit times the mirror, a the mirror where a hit
      // replaces the sky (0 for a miss or a dry pixel)
      surface = rtt(Fn(() => {
        const out = vec4(0).toVar();
        const q = uv();
        const d0 = depth.sample(q).r;
        If(isBackgroundDepth(d0).not(), () => {
          const vp = posAt(q).toVar();
          const vn = normalize(cross(dFdx(vp), dFdy(vp)));
          const P = camWorld.mul(vec4(vp, 1)).xyz;
          const N = camWorld.mul(vec4(vn, 0)).xyz;
          const up = smoothstep(0.85, 0.97, max(N.y, 0));
          const V = normalize(P.sub(camPos));
          const near = float(1).sub(smoothstep(REFLECT_FAR_M, REFLECT_FAR_M * 2, vp.length()));
          const m = wetMirrorAt(P, up, abs(V.y)).mul(near).toVar(); // the flat water's Fresnel: the view's angle to the horizontal
          If(m.greaterThan(1e-3), () => {
            const R = vec3(V.x, abs(V.y), V.z); // the view mirrored about the horizontal
            const P0 = P.add(vec3(0, 0.05, 0));
            const tPrev = float(0).toVar(), tHit = float(-1).toVar();
            // ray point t metres out: its view-space position, and whether it lies behind the scene (and by how much)
            Loop({ start: int(0), end: int(SSR_STEPS) }, ({ i }) => {
              const t = float(SSR_NEAR_M).mul(pow(float(GROWTH), float(i))).toVar();
              const qv = view.mul(vec4(P0.add(R.mul(t)), 1)).xyz.toVar();
              If(qv.z.greaterThan(-0.1), () => { Break(); });
              const sp = getScreenPosition(qv, proj).toVar();
              If(sp.x.lessThan(0).or(sp.x.greaterThan(1)).or(sp.y.lessThan(0)).or(sp.y.greaterThan(1)), () => { Break(); });
              const ds = depth.sample(sp).r;
              If(isBackgroundDepth(ds).not(), () => {
                const sz = getViewPosition(sp, ds, projInv).z;
                If(qv.z.lessThan(sz), () => {
                  // behind the scene: a hit if within the step's length (or 2 % of the distance), else an occluder
                  If(sz.sub(qv.z).lessThan(max(t.sub(tPrev), abs(qv.z).mul(0.02))), () => { tHit.assign(t); });
                  Break();
                });
              });
              tPrev.assign(t);
            });
            If(tHit.greaterThan(0), () => {
              // bisect the crossing between the last step in front and the hit
              const lo = tPrev.toVar(), hi = tHit.toVar();
              Loop({ start: int(0), end: int(SSR_REFINE) }, () => {
                const mid = lo.add(hi).mul(0.5);
                const qv = view.mul(vec4(P0.add(R.mul(mid)), 1)).xyz;
                const sp = getScreenPosition(qv, proj);
                const ds = depth.sample(sp).r;
                const behind = isBackgroundDepth(ds).not().and(qv.z.lessThan(getViewPosition(sp, ds, projInv).z));
                If(behind, () => { hi.assign(mid); }).Else(() => { lo.assign(mid); });
              });
              const sp = getScreenPosition(view.mul(vec4(P0.add(R.mul(hi)), 1)).xyz, proj).toVar();
              // faded toward the frame's top and bottom, where the scene the ray would find is not on the screen (not its
              // sides: the ray keeps nearly its pixel's column, so a side fade only darkened a band at each edge)
              const edge = smoothstep(0, 0.06, min(sp.y, float(1).sub(sp.y)));
              const k = m.mul(edge);
              out.assign(vec4(sceneColor.sample(sp).rgb.mul(k), k));
            });
          });
        });
        return out;
      })(), null, null, { type: HalfFloatType, resolutionScale: SSR_SCALE });
      return Fn(() => {
        const out = vec4(color).toVar();
        // a streak: the trace's texels above this pixel, weighted down with distance (wet asphalt draws a light out
        // toward the viewer, so a reflection runs downward on the screen)
        const st = texel.div(SSR_SCALE);
        const acc = vec4(0).toVar();
        let wsum = 0;
        for (let k = 0; k <= 4; k++) {
          const w = 1 / (1 + k);
          acc.addAssign(surface.sample(uv().sub(vec2(0, st.y.mul(STREAK_TEXELS * k / 4)))).mul(w));
          wsum += w;
        }
        const r = acc.div(wsum);
        If(r.a.greaterThan(0), () => {
          const sky = vec3(W.sky).mul(exposure).mul(physical).mul(r.a);
          out.rgb.assign(max(out.rgb.sub(sky), 0).add(r.rgb));
        });
        return out;
      })();
    },
  };
  // Low (no trace): after the bloom
  const lowOn = uniform(0);
  const low = {
    id: 'wet reflections (low)',
    at: 'afterBloom',
    readsDepth: true,
    node: ({ color, depth, bloomAt }) => {
      if (!bloomAt) return color;
      return Fn(() => {
        const out = vec4(color).toVar();
        If(lowOn.greaterThan(0.5), () => {
          const q = uv();
          const d = depth.sample(q).r;
          If(isBackgroundDepth(d).not(), () => {
            const vp = getViewPosition(q, d, projInv).toVar();
            // the normal from the position's screen derivatives (one depth sample a pixel)
            const vn = normalize(cross(dFdx(vp), dFdy(vp)));
            const N = camWorld.mul(vec4(vn, 0)).xyz;
            const P = camWorld.mul(vec4(vp, 1)).xyz;
            const V = normalize(P.sub(camPos));
            const near = float(1).sub(smoothstep(REFLECT_FAR_M, REFLECT_FAR_M * 2, vp.length()));
            const m = wetMirrorAt(P, smoothstep(0.85, 0.97, abs(N.y)), abs(V.y)).mul(near).toVar();
            If(m.greaterThan(1e-3), () => {
              const rv = view.mul(vec4(V.x, abs(V.y), V.z, 0)).xyz;
              const sp = getScreenPosition(rv.mul(1000), proj).toVar();
              If(rv.z.lessThan(0).and(sp.x.greaterThan(0)).and(sp.x.lessThan(1)).and(sp.y.greaterThan(0)).and(sp.y.lessThan(1)), () => {
                const acc = vec3(0).toVar();
                let wsum = 0;
                for (let k = 0; k <= 4; k++) {
                  const w = 1 / (1 + k);
                  acc.addAssign(bloomAt(sp.add(vec2(0, LOW_STREAK * k / 4))).rgb.mul(w));
                  wsum += w;
                }
                const edge = smoothstep(0, 0.06, min(sp.y, float(1).sub(sp.y)));
                const k = m.mul(edge);
                const sky = vec3(W.sky).mul(exposure).mul(physical).mul(k);
                out.rgb.assign(max(out.rgb.sub(sky), 0).add(acc.div(wsum).mul(k)));
              });
            });
          });
        });
        return out;
      })();
    },
  };
  let remove = null, removeLow = null;
  const api = {
    /** false keeps the pass out whatever the wetness (tests, measurement) */
    enabled: true,
    get on() { return !!(remove || removeLow); },
    /** which pass is in the pipeline: 'trace' (High, Ultra), 'bloom' (Low) or null */
    get mode() { return remove ? 'trace' : removeLow ? 'bloom' : null; },
    /** the half-resolution trace's target (rgb the reflection times the mirror, a the mirror where a hit replaces the sky) */
    get surface() { return surface; },
    /** Each frame: the pass in the pipeline while anything is wet, on High and Ultra. */
    update() {
      const level = app.quality ? app.quality.level : 'high';
      const wet = api.enabled && W.on.value > 0.5;
      const want = wet && level !== 'low', wantLow = wet && level === 'low';
      if (want && !remove) { remove = pipeline.addStage(stage); app.invalidate(); }
      else if (!want && remove) { remove(); remove = null; surface = null; app.invalidate(); }
      if (wantLow && !removeLow) { removeLow = pipeline.addStage(low); app.invalidate(); }
      else if (!wantLow && removeLow) { removeLow(); removeLow = null; app.invalidate(); }
      lowOn.value = pipeline.bloomActive ? 1 : 0;
      if (remove || removeLow) {
        const cam = pipeline.scenePass.camera;
        proj.value.copy(cam.projectionMatrix); projInv.value.copy(cam.projectionMatrixInverse);
        view.value.copy(cam.matrixWorldInverse); camWorld.value.copy(cam.matrixWorld);
        camPos.value.setFromMatrixPosition(cam.matrixWorld);
      }
    },
  };
  return api;
}
