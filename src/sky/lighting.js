// The key light follows the environment (plan 01, section 7.6; task T1.3). Interim, on today's one directional
// light and its one shadow map: the shadow square stays where the city put it (cities.json `shadow`) and is
// re-aimed at the Sun or the Moon. The shadow map is redrawn only when the light has moved more than 0.1 degree,
// not on every frame of a scrub; phase 3 replaces this with cascades that follow the camera.
import * as THREE from 'three';

/** Redraw the shadow map once the key light has turned this far since the last redraw. */
export const SHADOW_STEP_DEG = 0.1;
const STEP_COS = Math.cos(THREE.MathUtils.degToRad(SHADOW_STEP_DEG));

/** @param {{ sun: THREE.DirectionalLight, renderer: THREE.WebGLRenderer, shade: { half: number } }} o */
export function createKeyLight({ sun, renderer, shade }) {
  const distance = shade.half * 2.5;
  let drawn = null; // the direction the shadow map was last drawn from
  return {
    /** Point the light along `dir` (unit, toward the body); redraw the shadow map if it moved enough. */
    aim(dir) {
      sun.position.copy(dir).multiplyScalar(distance).add(sun.target.position);
      if (!drawn || drawn.dot(dir) < STEP_COS) {
        renderer.shadowMap.needsUpdate = true;
        drawn = (drawn || new THREE.Vector3()).copy(dir);
      }
    },
    /** Forget the last drawn direction (the pinned light was restored, or the scene changed). */
    reset() { drawn = null; },
  };
}

// ------------------------------------------------------------------ the atmosphere's light (phase 3, T3.4 and T3.5)
import { SUN_LUX_RGB, SUN_TOA_LUX, luminanceOf, atmosphereLightDir } from './atmosphere/params.js';
import { skySH, transmittanceToLight, shBasis } from './atmosphere/cpu.js';
import { cloudLight } from '../weather/clouds/light.js'; // phase 6
import { naturalSkyCdM2, ECLIPTIC_POLE_EQJ, AIRGLOW_RGB } from './naturalSky.js';
import { MOON_RGB, oppositionSurge } from './atmosphere/index.js';
import { luxFromMagnitude } from '../core/units.js';
import { eclipsedFractionOf } from './eclipse.js';

const DEG = Math.PI / 180;
const MOON_TINT = MOON_RGB.map((x, i) => x / (SUN_LUX_RGB[i] / SUN_TOA_LUX));
/** Quantize a direction for the cache: the ambient light is recomputed when a light has moved about 0.1 degree. */
const q = (v) => `${Math.round(v.x * 600)},${Math.round(v.y * 600)},${Math.round(v.z * 600)}`;

/**
 * The light the atmosphere's CPU reference gives at the ground, for the key light, the ambient light probe and the
 * exposure prior (decision 17: the prior follows the light the atmosphere predicts, not the view). Not pre-exposed.
 *   key        { lux, rgb (luminance 1), altDeg, toaLux, toaRgb, dir }: the key body at the ground through the
 *              atmosphere, and above it, x env.state.key.weight
 *   sh         27 numbers: the sky's radiance (and the lit ground's) as second-order harmonics, cd/m2
 *   skyLux     the sky's horizontal illuminance (the Sun's or the Moon's scattered light), lux
 *   directLux  the Sun's and the Moon's direct light on a horizontal surface, lux
 *   zenithCdM2 the sky's luminance at the zenith
 *   skyHorizonCdM2  the sky 2, 5 and 9 degrees above the horizon, averaged over eight azimuths (the Sun's light only):
 *              what a level view holds of the sky, for the exposure prior (src/render/photometry.js, viewPriorLuminance)
 * Cached: recomputed when a light moves about 0.1 degree, the Moon's strength changes or the medium changes.
 */
const HORIZON_ELEVATIONS = [2, 5, 9];
export function createSkyLight(atm) {
  let cacheKey = '', cached = null, clouds = null;
  const v = new THREE.Vector3();
  return {
    /**
     * Phase 6: the clouds over the scene ({ key, layers: [{ cover, tau, baseM }] } from the cloud field's summary, each
     * cover already times the clouds' fade), or null. Area-averaged: a function of the weather, not of the view
     * (decision 24 and the orchestrator's decision C5).
     */
    setClouds(c) { clouds = c && c.layers && c.layers.length ? c : null; },
    get clouds() { return clouds; },
    compute(state, celestial) {
      const sun = state.sun, moon = state.moon, cm = celestial && celestial.moon ? celestial.moon : moon;
      const ecl = 1 - eclipsedFractionOf(state, celestial);
      // a lunar eclipse (T8.1): the disc's mean light in the Earth's shadow, and its colour
      const lunar = cm.eclipse || null;
      const moonLux = luxFromMagnitude(cm.magnitude ?? -10) * oppositionSurge(cm.phaseAngleDeg ?? 90) * (lunar ? lunar.light : 1);
      const moonRgb = lunar ? MOON_RGB.map((x, i) => (x * lunar.rgb[i]) / lunar.light) : MOON_RGB;
      const moonUp = moon.altDeg > -3;
      const key = `${atm.stats.cpu}|${q(sun.dir)}|${q(moon.dir)}|${moonLux.toPrecision(3)}|${ecl.toFixed(4)}|${atm.twilightFactor}${lunar ? `|${moonRgb.map((x) => x.toPrecision(3))}` : ''}`;
      if (key !== cacheKey) {
        cacheKey = key;
        const A = atm.cpu;
        const sunDirect = A.sunDirectLux(0, sun.altDeg, SUN_LUX_RGB.map((x) => x * ecl));
        const moonDirect = moonUp ? A.sunDirectLux(0, moon.altDeg, moonRgb.map((x) => x * moonLux)) : { lux: 0, rgb: [0, 0, 0] };
        const horiz = (d, altDeg) => d.rgb.map((x) => x * Math.max(Math.sin(altDeg * DEG), 0));
        const sa = atmosphereLightDir([sun.dir.x, sun.dir.y, sun.dir.z], atm.twilightFactor);
        // the natural night sky (T3.7) through the atmosphere, as the sky node draws it: a floor under every night
        const pole = celestial && celestial.eqjToScene ? ECLIPTIC_POLE_EQJ.clone().applyMatrix3(celestial.eqjToScene).normalize() : new THREE.Vector3(0, 0.9, 0.43).normalize();
        const p = A.params, rKm = p.bottomRadius + 0.002, up = new THREE.Vector3(0, 1, 0), dv = new THREE.Vector3();
        const sunTrue = new THREE.Vector3().copy(sun.dir);
        const natural = (d) => {
          const n = naturalSkyCdM2(dv.set(d[0], d[1], d[2]), { sunDir: sunTrue, pole, up, rKm, seaKm: p.seaRadius }).cdM2;
          const t = transmittanceToLight(p, A.T, rKm, d[1]);
          const g = luminanceOf(AIRGLOW_RGB);
          return [0, 1, 2].map((c) => n * t[c] * (0.5 + 0.5 * AIRGLOW_RGB[c] / g));
        };
        const s = skySH(A, 0, sa, { scale: ecl, directLuxRgb: horiz(sunDirect, sun.altDeg), extra: natural });
        const sh = s.sh.slice(), sky = s.skyRgb.slice();
        if (moonUp) {
          const ma = atmosphereLightDir([moon.dir.x, moon.dir.y, moon.dir.z], atm.twilightFactor);
          const m = skySH(A, 0, ma, { scale: moonLux / SUN_TOA_LUX, tint: MOON_TINT, directLuxRgb: horiz(moonDirect, moon.altDeg) });
          for (let i = 0; i < 27; i++) sh[i] += m.sh[i];
          for (let c = 0; c < 3; c++) sky[c] += m.skyRgb[c];
        }
        const zenith = luminanceOf(A.skyLuminance(0, [0, 1, 0], sa, { scale: ecl }));
        // the sky near the horizon, averaged over azimuth, in a frame where the Sun lies along +x
        const sunFlat = [Math.cos(Math.asin(Math.max(-1, Math.min(1, sa[1])))), sa[1], 0];
        let horizon = 0;
        for (const e of HORIZON_ELEVATIONS) {
          for (let i = 0; i < 8; i++) {
            const az = ((i + 0.5) * Math.PI) / 4, ce = Math.cos(e * DEG);
            horizon += luminanceOf(A.skyLuminance(0, [ce * Math.cos(az), Math.sin(e * DEG), ce * Math.sin(az)], sunFlat, { scale: ecl })) / (8 * HORIZON_ELEVATIONS.length);
          }
        }
        cached = {
          sh, skyLux: luminanceOf(sky), zenithCdM2: zenith, skyHorizonCdM2: horizon,
          // phase 6: what the cloud terms need (the clear sky's horizontal light, rgb; the ground's albedo); skyRgb also the
          // sky branch's own (a copy: the cloud terms must not change the cached sky)
          skyRgb: sky.slice(), albedo: A.params.groundAlbedo.slice(),
          directLux: sunDirect.lux * Math.max(Math.sin(sun.altDeg * DEG), 0) + moonDirect.lux * Math.max(Math.sin(moon.altDeg * DEG), 0),
          sunDirect, moonDirect,
          // above the atmosphere, for the key light's node (src/sky/atmosphere/lightNode.js multiplies by the
          // transmittance at each fragment)
          sunToa: { lux: SUN_TOA_LUX * ecl, rgb: SUN_LUX_RGB.map((x) => x / SUN_TOA_LUX) },
          moonToa: { lux: moonLux, rgb: moonRgb.slice() },
        };
      }
      // phase 6: the clouds' terms on the clear sky's light (src/weather/clouds/light.js), when there are clouds
      const lit = clouds && clouds.layers.length ? withClouds(cached, clouds, sun, moon) : cached;
      // the key light: whichever body env.state.key names, at its weight (the cross-fade of section 7.6)
      const k = state.key;
      const body = k.body === 'sun' ? lit.sunDirect : k.body === 'moon' ? lit.moonDirect : null;
      const lux = body ? body.lux * k.weight : 0;
      const rgb = body && body.lux > 0 ? body.rgb.map((x) => x / body.lux) : [1, 1, 1];
      const toa = k.body === 'sun' ? cached.sunToa : k.body === 'moon' ? cached.moonToa : { lux: 0, rgb: [1, 1, 1] };
      v.copy(k.dir);
      // the clear sky's light at this Sun, behind the clouds (null without clouds): what the highlight's tint is relative to
      // (src/render/look.js highlightScale, decision 72)
      const cb = k.body === 'sun' ? cached.sunDirect : k.body === 'moon' ? cached.moonDirect : null;
      const clear = lit === cached ? null
        : { keyLux: cb ? cb.lux * k.weight : 0, skyLux: cached.skyLux, directLux: cached.directLux, skyHorizonCdM2: cached.skyHorizonCdM2 };
      return { ...lit, clear, key: { lux, rgb, altDeg: Math.asin(Math.max(-1, Math.min(1, v.y))) / DEG, toaLux: toa.lux * (k.weight || 0), toaRgb: toa.rgb, dir: v.clone() } };
    },
  };
}

// ------------------------------------------------------------------ phase 6: the clouds' terms

/** The CIE overcast sky (radiance 1 at the zenith) and a uniform lower hemisphere (radiance 1), as harmonics, by the
 * same quadrature as skySH. */
const SH_UNITS = (() => {
  const cie = new Array(9).fill(0), ground = new Array(9).fill(0);
  const nTheta = 8, nPhi = 16;
  for (let j = 0; j < nTheta; j++) {
    const s0 = j / nTheta, s1 = (j + 1) / nTheta, sm = (s0 + s1) / 2, cm = Math.sqrt(1 - sm * sm);
    const dOmega = (2 * Math.PI * (s1 - s0)) / nPhi;
    for (let k = 0; k < nPhi; k++) {
      const az = (2 * Math.PI * (k + 0.5)) / nPhi;
      const up = shBasis([cm * Math.cos(az), sm, cm * Math.sin(az)]), down = shBasis([cm * Math.cos(az), -sm, cm * Math.sin(az)]);
      for (let i = 0; i < 9; i++) { cie[i] += ((1 + 2 * sm) / 3) * up[i] * dOmega; ground[i] += down[i] * dOmega; }
    }
  }
  return { cie, ground };
})();
const lumRgb = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/**
 * The clear sky's light (createSkyLight's cache) under clouds: the direct beams by the clouds' mean transmission, the
 * sky's light as the clear sky through the gaps plus the CIE overcast sky of the light the clouds pass on, the ground's
 * return from what reaches it. Also { clouds: { sun, moon, perLayer } } for the cloud renderers' uniforms.
 */
function withClouds(c, clouds, sun, moon) {
  const muS = Math.sin(sun.altDeg * DEG), muM = Math.sin(moon.altDeg * DEG);
  const horiz = (d, mu) => d.rgb.map((x) => x * Math.max(mu, 0));
  const S = cloudLight({ layers: clouds.layers, muS, beamRgb: horiz(c.sunDirect, muS), skyRgb: c.skyRgb, albedo: lumRgb(c.albedo) });
  const M = cloudLight({ layers: clouds.layers, muS: muM, beamRgb: horiz(c.moonDirect, muM), skyRgb: [0, 0, 0], albedo: lumRgb(c.albedo) });
  const sum = (a, b) => a.map((x, i) => x + b[i]);
  const diffuse = sum(S.diffuseRgb, M.diffuseRgb), ground = sum(S.groundRgb, M.groundRgb), lz = sum(S.overcastZenithRgb, M.overcastZenithRgb);
  const gap = S.gap;
  // the harmonics: the clear sky's own (its ground term taken out) through the gaps, the overcast sky, the new ground
  const groundClear = c.albedo.map((a, i) => (a * (c.skyRgb[i] + horiz(c.sunDirect, muS)[i] + horiz(c.moonDirect, muM)[i])) / Math.PI);
  const groundNew = c.albedo.map((a, i) => (a * ground[i]) / Math.PI);
  const sh = c.sh.map((v, n) => {
    const i = Math.floor(n / 3), ch = n % 3;
    return (v - SH_UNITS.ground[i] * groundClear[ch]) * gap + SH_UNITS.cie[i] * lz[ch] + SH_UNITS.ground[i] * groundNew[ch];
  });
  const lzLum = lumRgb(lz);
  const gapLow = gap ** 3; // near the horizon a view passes under more cloud
  const cloudyPart = gap < 1 ? lzLum / Math.max(1 - gap, 1e-3) : 0; // the radiance of the cloud-covered part at the zenith
  const scaleBeam = (d, T) => ({ lux: d.lux * T, rgb: d.rgb.map((x) => x * T) });
  return {
    ...c, sh,
    skyLux: lumRgb(diffuse),
    // the sky's light under the clouds, rgb lux on level ground (skyRgb stays the clear sky's: the cloud terms need it);
    // what the eye adapts to under an overcast (src/render/look.js adaptation), the light the deck passes on
    diffuseRgb: diffuse.slice(),
    zenithCdM2: c.zenithCdM2 * gap + lzLum,
    skyHorizonCdM2: c.skyHorizonCdM2 * gapLow + (1 - gapLow) * 0.395 * cloudyPart,
    directLux: lumRgb(S.beamRgb) + lumRgb(M.beamRgb),
    sunDirect: scaleBeam(c.sunDirect, S.beamT), moonDirect: scaleBeam(c.moonDirect, M.beamT),
    clouds: {
      key: clouds.key, beamT: { sun: S.beamT, moon: M.beamT }, gap, cloudFraction: S.cloudFraction,
      /** the ground's light under the clouds over the clear sky's (the interim scale of the haze's light, phase 6) */
      lightRatio: (lumRgb(ground)) / Math.max(lumRgb(c.skyRgb) + lumRgb(horiz(c.sunDirect, muS)) + lumRgb(horiz(c.moonDirect, muM)), 1e-9),
      perLayer: S.perLayer.map((p, i) => ({ diffuseIn: sum(p.diffuseIn, M.perLayer[i].diffuseIn), upIn: sum(p.upIn, M.perLayer[i].upIn) })),
    },
  };
}
export const _cloudTest = { withClouds, SH_UNITS };
