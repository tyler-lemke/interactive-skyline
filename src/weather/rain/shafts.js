// Rain seen against the sky (plan 01, section 7.10; task T7.1): grey shafts under a storm cell, virga ending in mid-air,
// a stratiform rain's veil toward the horizon. Geometry seen through rain gets it from the haze march (froxels.js's rain
// hook, the same field); the sky dome does not read the haze volume, so this pass draws the rain over the sky alone: a
// sphere about the camera at 0.95 of the far plane (the cloud shells' trick), so everything in the scene hides it.
//
// Per pixel: the view ray's span inside the rain's height band (from the fade height to the base), out to 60 km, in
// SAMPLES steps of the field's extinction; each step lit by the Sun through the clouds above it (the cloud shadow
// lookup) with the drops' forward-peaked phase, and by the sky's light under the clouds (isotropic, the light the look
// gives); the haze in front at the optical-depth-weighted point (the froxels' aerial perspective), as the clouds do.
import { Mesh, SphereGeometry, BackSide } from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  Fn, float, vec3, vec4, normalize, max, min, exp, dot, pow, select, positionWorld, positionLocal, cameraPosition, cameraFar,
  uniform, renderGroup, Loop, int, If, texture, modelWorldMatrixInverse,
} from 'three/tsl';
import { Color } from 'three';
import { exposure } from '../../render/materials/shared.js';
import { CORE_REACH } from '../precipitation.js';

export const SAMPLES = 16;
export const MAX_DISTANCE_M = 60000;
const rg = (v, name) => uniform(v).setGroup(renderGroup).setName(name);
const hg = (nu, g) => float((1 - g * g) / (4 * Math.PI)).div(pow(max(float(1 + g * g).sub(nu.mul(2 * g)), 1e-4), 1.5));

/**
 * `field` (field.js), `atm` (the atmosphere: luts, A, froxels), `cn` (the cloud nodes: the Sun's direction and its
 * light above the atmosphere), `cloudShadow(posWorld)` (the lookup's node) or null.
 */
export function createRainShafts(field, atm, cn, { cloudShadow = null } = {}) {
  const F = field.U, { A, luts } = atm, C = cn.U;
  /** the sky's light under the clouds (lux, not pre-exposed): the isotropic part of the drops' light */
  const ambientLux = rg(new Color(0, 0, 0), 'rnAmbient');
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: true, side: BackSide, fog: false });
  material.name = 'rain shafts';
  // (its own transform taken back out, as the dome's: Fly moves and scales what it draws, decision 29)
  material.positionNode = modelWorldMatrixInverse.mul(vec4(cameraPosition.add(positionLocal.mul(cameraFar.mul(0.95))), 1)).xyz;
  const shade = Fn(() => {
    const out = vec4(0).toVar();
    If(F.on.greaterThan(0.5), () => {
      const dir = normalize(positionWorld.sub(cameraPosition));
      const cam = cameraPosition;
      // the span of the ray with y in [fade, base] (a flat ground over 60 km: the Earth's fall there is 280 m, under
      // the band's edges' softening at the range where it matters)
      const dy = dir.y;
      const tA = select(dy.abs().lessThan(1e-5), float(-1e9), F.fadeAgl.sub(cam.y).div(dy));
      const tB = select(dy.abs().lessThan(1e-5), float(1e9), F.baseAgl.sub(cam.y).div(dy));
      const inBand = cam.y.greaterThanEqual(F.fadeAgl).and(cam.y.lessThanEqual(F.baseAgl));
      const t0 = max(select(inBand, float(0), min(tA, tB)), 0);
      const t1 = min(select(dy.abs().lessThan(1e-5), select(inBand, float(MAX_DISTANCE_M), float(0)), max(tA, tB)), MAX_DISTANCE_M);
      If(t1.greaterThan(t0.add(1)), () => {
        const T = float(1).toVar(), L = vec3(0).toVar(), wSum = float(0).toVar(), tW = float(0).toVar();
        const nuS = dot(dir, C.sunDir);
        const pS = hg(nuS, 0.85);
        const mu = C.sunDir.y;
        const Tsun = texture(luts.transmittance.texture, A.transmittanceUv(atm.U.bottomRadius, mu)).level(0).rgb;
        /** one segment [ta, tb] of the ray, in `n` samples of the field (the light at each) */
        const segment = (ta, tb, n) => {
          const dt = tb.sub(ta).div(n);
          for (let k = 0; k < n; k++) {
            const t = ta.add(dt.mul(k + 0.5));
            const P = cam.add(dir.mul(t));
            const sig = field.sigmaKm(P).mul(0.001); // per metre
            const a = float(1).sub(exp(sig.mul(dt).negate()));
            // the Sun through the clouds above the drop; the sky's light as far as the cloud above lets it through
            // (under a cell's thick base most of the sky is hidden: its shadow of the Sun, the measure of what is
            // overhead, takes the area mean down to 0.3), which is what makes a shaft darker than the open sky behind
            const shadow = cloudShadow ? cloudShadow(P) : float(1);
            const overhead = cloudShadow ? shadow.mul(0.7).add(0.3) : float(1);
            const J = vec3(C.sunToa).mul(Tsun).mul(shadow).mul(pS).add(vec3(ambientLux).mul(overhead).div(Math.PI));
            const w = T.mul(a);
            L.addAssign(w.mul(J));
            wSum.addAssign(w); tW.addAssign(w.mul(t));
            T.mulAssign(float(1).sub(a));
          }
        };
        // uniform rain (stratiform, or virga with no cores): the band's whole span, in a few samples (it varies only
        // through the streaks and the light)
        If(F.strat.greaterThan(0), () => { segment(t0, t1, 6); });
        // virga hangs from the clouds in patches a kilometre or two across: 24 samples over the band's nearest 30 km
        // (six over its whole span missed the curtains)
        If(F.aloft.greaterThan(0), () => { segment(t0, min(t1, t0.add(30000)), 24); });
        // the cores: each one's chord, exactly (the ray against the leaning cylinder: in the frame carried up the fall
        // vector to the base, q(t) = q0 + t dq, a circle of the core's reach), within the band's span: steps along the
        // whole span alias against a shaft two kilometres wide 15 km away (horizontal bands)
        const q0 = cam.xz.add(F.slant.mul(F.baseAgl.sub(cam.y)));
        const dq = dir.xz.sub(F.slant.mul(dir.y));
        const dxz = vec3(dq.x, 0, dq.y), a2 = dot(dxz, dxz);
        for (const k of F.cores) {
          If(k.z.greaterThan(0), () => {
            const reach = k.z.mul(CORE_REACH);
            const oc = vec3(q0.x.sub(k.x), 0, q0.y.sub(k.y));
            const bq = dot(oc, dxz), cq = dot(oc, oc).sub(reach.mul(reach));
            const disc = bq.mul(bq).sub(a2.mul(cq));
            If(disc.greaterThan(0).and(a2.greaterThan(1e-8)), () => {
              const sq = disc.sqrt();
              const ta = max(bq.negate().sub(sq).div(a2), t0), tb = min(bq.negate().add(sq).div(a2), t1);
              If(tb.greaterThan(ta.add(1)), () => { segment(ta, tb, 6); });
            });
          });
        }
        const alpha = float(1).sub(T);
        If(alpha.greaterThan(1e-4), () => {
          const tE = tW.div(max(wSum, 1e-6));
          const ap = atm.froxels.aerialPerspective(cameraPosition.add(dir.mul(tE)));
          // L is the in-scattered light already weighted by the opacity: normal blending wants it per unit opacity
          out.assign(vec4(L.div(alpha).mul(exposure).mul(ap.a).add(ap.rgb), alpha));
        });
      });
    });
    return out;
  })();
  material.colorNode = shade.rgb;
  material.opacityNode = shade.a;
  const mesh = new Mesh(new SphereGeometry(1, 48, 24), material);
  mesh.name = 'rain shafts';
  mesh.frustumCulled = false;
  mesh.renderOrder = 40; // after the clouds (10 to 23): the rain is below their bases, in front of them from below
  mesh.visible = false;
  return {
    mesh, material, ambientLux,
    /** Show it while there is rain; the sky's light under the clouds (lux). */
    update(any, skyLux) { mesh.visible = !!any; ambientLux.value.setScalar(skyLux || 0); },
    dispose() { mesh.geometry.dispose(); material.dispose(); },
  };
}
