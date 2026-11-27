// The atmosphere's shader nodes (plan 01, section 7.4; tasks T3.2 to T3.5): the medium, the transmittance and
// multiple-scattering lookups and the integrator, in TSL, with the same formulas as src/sky/atmosphere/cpu.js.
// Adapted from Hillaire's reference implementation (sebh/UnrealEngineSkyAtmosphere, MIT, Copyright (c) 2020 Epic
// Games, Inc.) by way of @pmndrs/sky (MIT, Copyright (c) 2026 Dennis Smolek); the table layouts are Bruneton's
// (BSD-3-Clause, Copyright (c) 2017 Eric Bruneton). See LICENSES.md beside this file.
//
// Every medium parameter is a uniform in the render group (one buffer shared by every object, refreshed once per
// render call), so a new medium never compiles a shader, and materials that skip the per-object refresh
// (src/render/materials/steady.js) still see new values. Lengths in km.
import { Vector3 } from 'three';
import {
  uniform as tslUniform, renderGroup, float, vec2, vec3, exp, max, min, abs, clamp, sqrt, smoothstep, dot, pow, sign,
  texture, Loop, int, select, If,
} from 'three/tsl';
import { TRANSMITTANCE_SIZE, MULTISCATTER_SIZE, SUN_ANGULAR_RADIUS, MS_STORAGE_SCALE } from './cpu.js';

const u = (v, name) => tslUniform(v).setGroup(renderGroup).setName(name);
const v3 = (a) => new Vector3(a[0], a[1], a[2]);

/** The medium's uniforms, from atmosphere parameters (src/sky/atmosphere/params.js). */
export function createMediumUniforms(p) {
  const U = {
    seaRadius: u(p.seaRadius, 'atmSeaRadius'),
    bottomRadius: u(p.bottomRadius, 'atmBottomRadius'),
    topRadius: u(p.topRadius, 'atmTopRadius'),
    /** sqrt(top^2 - bottom^2), the transmittance layout's H */
    horizonH: u(0, 'atmHorizonH'),
    rayleighScattering: u(v3(p.rayleighScattering), 'atmRayleigh'),
    rayleighScaleHeight: u(p.rayleighScaleHeight, 'atmRayleighH'),
    ozoneAbsorption: u(v3(p.ozoneAbsorption), 'atmOzone'),
    ozoneCenter: u(p.ozoneCenter, 'atmOzoneCenter'),
    ozoneHalfWidth: u(p.ozoneHalfWidth, 'atmOzoneHalfWidth'),
    mieExtinction: u(v3(p.mieExtinction), 'atmMieExt'),
    mieScattering: u(v3(p.mieScattering), 'atmMieSca'),
    mieScaleHeight: u(p.mieScaleHeight, 'atmMieH'),
    mieTop: u(p.mieTop ?? 1000, 'atmMieTop'),
    mieTopFade: u(p.mieTopFade ?? 1, 'atmMieTopFade'),
    bgExtinction: u(v3(p.bgExtinction), 'atmBgExt'),
    bgScattering: u(v3(p.bgScattering), 'atmBgSca'),
    bgScaleHeight: u(p.bgScaleHeight, 'atmBgH'),
    miePhaseG: u(p.miePhaseG, 'atmMieG'),
    groundAlbedo: u(v3(p.groundAlbedo), 'atmGroundAlbedo'),
  };
  U.set = (q) => {
    for (const k of ['seaRadius', 'bottomRadius', 'topRadius', 'rayleighScaleHeight', 'ozoneCenter', 'ozoneHalfWidth', 'mieScaleHeight', 'bgScaleHeight', 'miePhaseG']) U[k].value = q[k];
    U.mieTop.value = q.mieTop ?? 1000; U.mieTopFade.value = q.mieTopFade ?? 1;
    for (const k of ['rayleighScattering', 'ozoneAbsorption', 'mieExtinction', 'mieScattering', 'bgExtinction', 'bgScattering', 'groundAlbedo']) U[k].value.set(q[k][0], q[k][1], q[k][2]);
    U.horizonH.value = Math.sqrt(q.topRadius * q.topRadius - q.bottomRadius * q.bottomRadius);
  };
  U.set(p);
  return U;
}

/** The medium, geometry and lookups as node functions over the uniforms `U`. */
export function atmosphereNodes(U) {
  const altitudeTerms = (r) => {
    const hSea = r.sub(U.seaRadius), hG = max(r.sub(U.bottomRadius), 0);
    return {
      dr: exp(hSea.negate().div(U.rayleighScaleHeight)),
      // the aerosol layer ends at its top (decision 34), faded out over mieTopFade below it (the exponent's height held
      // at the top: a layer growing toward its top would overflow far above it, and infinity times 0 is not 0)
      // (the fade is src/weather/medium.js aerosolFade: the square of a smoothstep's complement)
      dm: exp(min(hG, U.mieTop).negate().div(U.mieScaleHeight)).mul(pow(float(1).sub(smoothstep(U.mieTop.sub(U.mieTopFade), U.mieTop, hG)), 2)),
      db: exp(hG.negate().div(U.bgScaleHeight)),
      dz: max(float(1).sub(abs(hSea.sub(U.ozoneCenter)).div(U.ozoneHalfWidth)), 0),
    };
  };
  const extinctionAt = (r) => {
    const { dr, dm, db, dz } = altitudeTerms(r);
    return U.rayleighScattering.mul(dr).add(U.mieExtinction.mul(dm)).add(U.bgExtinction.mul(db)).add(U.ozoneAbsorption.mul(dz));
  };
  const scatteringAt = (r) => {
    const { dr, dm, db } = altitudeTerms(r);
    return { ray: U.rayleighScattering.mul(dr), mie: U.mieScattering.mul(dm).add(U.bgScattering.mul(db)) };
  };
  // rho = sqrt(r^2 - b^2) as sqrt((r - b)(r + b)): near the ground r^2 - b^2 loses most of its digits in float32
  const rhoOf = (r) => sqrt(max(r.sub(U.bottomRadius).mul(r.add(U.bottomRadius)), 0));
  const distanceToTop = (r, mu) => max(r.mul(mu).negate().add(sqrt(max(U.topRadius.sub(r).mul(U.topRadius.add(r)).add(r.mul(r).mul(mu).mul(mu)), 0))), 0);
  const groundDiscriminant = (r, mu) => r.mul(r).mul(mu).mul(mu).sub(r.sub(U.bottomRadius).mul(r.add(U.bottomRadius)));
  const distanceToBottom = (r, mu) => max(r.mul(mu).negate().sub(sqrt(max(groundDiscriminant(r, mu), 0))), 0);
  const intersectsGround = (r, mu) => mu.lessThan(0).and(groundDiscriminant(r, mu).greaterThanEqual(0));

  const [TW, TH] = TRANSMITTANCE_SIZE;
  const transmittanceUv = (r, mu) => {
    const rho = rhoOf(r), d = distanceToTop(r, mu);
    const dMin = U.topRadius.sub(r), dMax = rho.add(U.horizonH);
    const xMu = clamp(d.sub(dMin).div(max(dMax.sub(dMin), 1e-6)), 0, 1), xR = clamp(rho.div(U.horizonH), 0, 1);
    return vec2(xMu.mul(1 - 1 / TW).add(0.5 / TW), xR.mul(1 - 1 / TH).add(0.5 / TH));
  };
  /** Bruneton's soft edge of the planet's shadow over the Sun's disc. */
  const sunVisibility = (r, muS) => {
    const sinH = U.bottomRadius.div(r);
    const cosH = sqrt(max(r.sub(U.bottomRadius).mul(r.add(U.bottomRadius)), 0)).div(r).negate();
    const w = sinH.mul(SUN_ANGULAR_RADIUS);
    return smoothstep(w.negate(), w, muS.sub(cosH));
  };
  const [MW, MH] = MULTISCATTER_SIZE;
  const msUv = (r, muS) => {
    const x = float(0.5).add(sign(muS).mul(0.5).mul(sqrt(min(abs(muS), 1))));
    const y = clamp(r.sub(U.bottomRadius).div(U.topRadius.sub(U.bottomRadius)), 0, 1);
    return vec2(x.mul(1 - 1 / MW).add(0.5 / MW), y.mul(1 - 1 / MH).add(0.5 / MH));
  };

  /** Rayleigh and Cornette-Shanks phase functions. */
  const rayleighPhase = (nu) => nu.mul(nu).add(1).mul(3 / (16 * Math.PI));
  const miePhase = (nu) => {
    const g = U.miePhaseG, g2 = g.mul(g);
    const k = float(3 / (8 * Math.PI)).mul(float(1).sub(g2)).div(g2.add(2));
    return k.mul(nu.mul(nu).add(1)).div(pow(max(g2.add(1).sub(g.mul(2).mul(nu)), 1e-6), 1.5));
  };

  return { extinctionAt, scatteringAt, rhoOf, distanceToTop, distanceToBottom, intersectsGround, transmittanceUv, sunVisibility, msUv, rayleighPhase, miePhase };
}

/**
 * Integrate scattered light toward a viewer at radius r0 (km) looking along a ray of zenith cosine mu0, lit by lights
 * of unit irradiance. The ray is described in the plane-free form the tables need: each sample's radius and its
 * cosines to each light are found from the ray's start and direction. `lights`: [{ dir (vec3, unit), weight (rgb or
 * float node) }] expressed in the same frame as `pos` and `dir` (pos: the viewer's position from the planet's centre,
 * km). Options: `transmittance` and `ms` (texture nodes), `samples`, `tMax` (node, km; the ray stops there),
 * `iso` (an isotropic phase, for the multiple-scattering table), `ground` (add the lit ground where the ray ends on
 * it), `shadow` (fn(sampleIndexT: node, positionKm: node) -> float node, the light's visibility at a sample, e.g. the
 * far terrain shadow; key light only), `msScale` (float node: the multiple-scattering term's scale; phase 6's clouds). Returns { L, T, f } nodes (vec3).
 */
/**
 * Phase 7 (T7.6): the dust wall's optics. Its extinction is grey (coarse particles: an Angstrom exponent near 0); its
 * single-scattering albedo falls toward the blue (src/weather/medium.js SSA_440_DUST 0.88 at 440 nm, about 0.93 at 550,
 * near 0.97 in the red: the tan of a dust storm, blue absorbed), its phase forward-peaked (G_DUST 0.70).
 */
// (0.93 and 0.88 are section 7.5's, src/weather/medium.js SSA and SSA_440_DUST; the red's 0.97 is an assumption:
// section 7.5 gives none, and desert dust is nearly conservative there)
export const DUST_SSA_RGB = [0.97, 0.93, 0.88], DUST_G = 0.70;
/**
 * What reaches a point inside the dust of the light falling on it, per unit of the depth overhead: the two-stream
 * diffusion exponent sqrt(3 (1 - omega) (1 - omega g)), per channel (0.17, 0.27, 0.37): what the dust absorbs on the
 * many paths in, more in the blue. src/sky/lighting.js uses the same for the sky's light at the viewer.
 */
export const DUST_DIFFUSE = DUST_SSA_RGB.map((w) => Math.sqrt(3 * (1 - w) * (1 - w * DUST_G)));
export function integrateNode(A, U, { pos, dir, lights, transmittance, ms = null, samples = 30, tMax = null, iso = false, ground = true, shadow = null, msScale = null, medium = null, mediumLight = null, dust = null }) {
  const r0 = pos.length();
  const mu0 = dot(pos, dir).div(r0);
  const hitsGround = A.intersectsGround(r0, mu0);
  const tEnd = select(hitsGround, A.distanceToBottom(r0, mu0), A.distanceToTop(r0, mu0)).toVar();
  const tLimit = (tMax ? min(tEnd, tMax) : tEnd).toVar();
  const L = vec3(0).toVar(), thr = vec3(1).toVar(), f = vec3(0).toVar();
  const N = float(samples);
  // a ray leaving the atmosphere from below the aerosol layer's top (decision 34) gives a third of its samples, evenly,
  // to the stretch up to that top, and the rest, quadratically, to the stretch beyond: spread quadratically over the
  // whole ray, a layer under a kilometre held two or three samples, and where they fell moved as the camera climbed
  // (the light up 22 degrees wobbled 10 % per 100 m inside lv-wx's mist)
  const rLayer = U.bottomRadius.add(U.mieTop);
  const split = hitsGround.not().and(r0.lessThan(rLayer)).and(rLayer.lessThan(U.topRadius));
  const tSplit = select(split, min(max(r0.mul(mu0).negate().add(sqrt(max(rLayer.sub(r0).mul(rLayer.add(r0)).add(r0.mul(r0).mul(mu0).mul(mu0)), 0))), 0), tLimit), float(0));
  const n1 = select(split, float(Math.floor(samples / 3)), float(0)), n2 = N.sub(n1);
  const phases = lights.map((l) => {
    const nu = dot(dir, l.dir);
    const hg = (g) => float((1 - g * g) / (4 * Math.PI)).div(pow(max(float(1 + g * g).sub(nu.mul(2 * g)), 1e-4), 1.5)); // phase 7
    return iso ? { pr: float(1 / (4 * Math.PI)), pm: float(1 / (4 * Math.PI)), pRain: float(1 / (4 * Math.PI)), pDust: float(1 / (4 * Math.PI)) }
      : { pr: A.rayleighPhase(nu), pm: A.miePhase(nu), pRain: medium ? hg(0.85) : null, pDust: dust ? hg(DUST_G) : null };
  });
  Loop({ start: int(0), end: int(samples) }, ({ i }) => {
    // quadratic spacing for rays that leave the atmosphere (the dense air is where they start), even spacing for rays
    // that end on the ground (as src/sky/atmosphere/cpu.js integrate()); the layer's own stretch first (above)
    const fi = float(i), inLayer = fi.lessThan(n1);
    const j = fi.sub(n1), a = j.div(n2), b = j.add(1).div(n2), span = tLimit.sub(tSplit);
    const tLay = tSplit.mul(fi.add(0.5)).div(max(n1, 1)), dtLay = tSplit.div(max(n1, 1));
    const tq = select(inLayer, tLay, tSplit.add(span.mul(a.mul(a).add(b.mul(b).sub(a.mul(a)).mul(0.5))))), dtq = select(inLayer, dtLay, span.mul(b.mul(b).sub(a.mul(a))));
    const tu = tLimit.mul(float(i).add(0.5)).div(N), dtu = tLimit.div(N);
    const t = select(hitsGround, tu, tq), dt = select(hitsGround, dtu, dtq);
    const P = pos.add(dir.mul(t));
    const r = P.length();
    const up = P.div(r);
    const { ray, mie } = A.scatteringAt(r);
    // phase 7: rain (medium(t, P) -> km^-1, grey, conservative): its extinction joins the air's, its scattering the
    // haze's, forward-peaked (Henyey-Greenstein g 0.85: large drops diffract most of their light forward)
    const rain = medium ? medium(t, P) : null;
    // phase 7 (T7.6): the dust wall (dust(t, P) -> vec2(km^-1 at 550 nm, the depth overhead)): grey extinction,
    // scattering by its albedo, the light reaching it reddened by the dust above (DUST_DIFFUSE)
    const dustS = dust ? dust(t, P) : null;
    const dustK = dustS ? dustS.x : null;
    const dustScat = dustK ? vec3(...DUST_SSA_RGB).mul(dustK).mul(exp(vec3(...DUST_DIFFUSE).mul(dustS.y).negate())) : null;
    let ext = rain ? A.extinctionAt(r).add(vec3(rain)) : A.extinctionAt(r);
    let scat = rain ? ray.add(mie).add(vec3(rain)) : ray.add(mie);
    if (dustK) { ext = ext.add(vec3(dustK)); scat = scat.add(dustScat); }
    let S = vec3(0);
    lights.forEach((l, k) => {
      const muS = dot(up, l.dir);
      const tl = texture(transmittance, A.transmittanceUv(r, muS)).level(0).rgb.mul(A.sunVisibility(r, muS));
      let direct = tl.mul(ray.mul(phases[k].pr).add(mie.mul(phases[k].pm)));
      if (rain) direct = direct.add(tl.mul(rain).mul(phases[k].pRain)); // phase 7
      if (dustK) direct = direct.add(tl.mul(dustScat).mul(phases[k].pDust)); // phase 7 (T7.6)
      if (shadow && k === 0) direct = direct.mul(shadow(t, P));
      let term = direct;
      if (ms) term = term.add(texture(ms, A.msUv(r, muS)).level(0).rgb.mul(scat).mul(1 / MS_STORAGE_SCALE).mul(msScale || 1)); // phase 6: msScale, the clouds' dimming of the sky's light
      S = S.add(term.mul(l.weight));
    });
    // phase 7: the light the rain scatters besides the Sun's and the Moon's (mediumLight(t, P): pre-exposed rgb per km^-1,
    // isotropic; the city's at night), only where there is rain (a scene without rain compiles none of this: medium is
    // null; with rain, a dry stretch skips the lookup)
    if (rain && mediumLight) {
      const own = vec3(0).toVar();
      If(rain.greaterThan(1e-6), () => { own.assign(mediumLight(t, P).mul(rain)); });
      S = S.add(own);
    }
    const st = exp(ext.mul(dt).negate());
    const e = max(ext, vec3(1e-9));
    L.addAssign(thr.mul(S.sub(S.mul(st)).div(e)));
    f.addAssign(thr.mul(scat.sub(scat.mul(st)).div(e)));
    thr.mulAssign(st);
  });
  if (ground) {
    const atGround = hitsGround.and(tLimit.greaterThanEqual(tEnd.sub(1e-4)));
    const P = pos.add(dir.mul(tEnd));
    const r = P.length(), up = P.div(r);
    let G = vec3(0);
    for (const l of lights) {
      const muS = dot(up, l.dir);
      const tl = texture(transmittance, A.transmittanceUv(r, muS)).level(0).rgb.mul(A.sunVisibility(r, muS));
      G = G.add(tl.mul(max(muS, 0)).mul(l.weight));
    }
    L.addAssign(select(atGround, G.mul(thr).mul(U.groundAlbedo).div(Math.PI), vec3(0)));
  }
  return { L, T: thr, f };
}
