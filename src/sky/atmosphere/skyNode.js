// The sky seen toward a direction (plan 01, section 7.4; task T3.3): the sky-view tables (the Sun's and the Moon's,
// with the virtual ground below the horizon), the Sun's disc with limb darkening, flattened by refraction at the
// horizon, the Moon as a lit sphere with its albedo map, libration, opposition surge and earthshine, and the five
// planets as point sources; everything attenuated by the transmittance table along the view ray, in cd/m2 times the
// exposure (pre-exposure, section 5.7).
//
// The tables are built for the main camera's altitude (index.js); their texels hold luminance times the exposure and
// the light's strength at build time, and `scale` carries any change since, so a scrub of the exposure or a dimming
// Sun needs no rebuild.
import { Vector3, Matrix3, Color } from 'three';
import {
  uniform as tslUniform, renderGroup, float, vec2, vec3, vec4, dot, normalize, max, min, sqrt, clamp, exp, pow, asin, tan,
  atan, acos, cross, length, select, texture, smoothstep, Fn, mix, screenSize, cameraProjectionMatrix,
  If,
} from 'three/tsl';
import { skyViewUvFromParams } from './luts.js';
import { UMBRA, UMBRA_TINT_CENTRE, UMBRA_TINT_EDGE } from '../eclipse.js';
import { exposure } from '../../render/materials/shared.js';
import { S10_CDM2, AIRGLOW_ZENITH_S10, AIRGLOW_SHELL_KM, STARLIGHT_S10, AIRGLOW_RGB, STARLIGHT_RGB } from '../naturalSky.js';

const u = (v, name) => tslUniform(v).setGroup(renderGroup).setName(name);
const SUN_RGB_NATURAL = [1.0926, 0.9766, 0.9589]; // SUN_LUX_RGB / its luminance (src/sky/atmosphere/index.js SUN_RGB)
const DEG = Math.PI / 180;
/** Hestroffer and Magnan's limb darkening, I(mu) = mu^alpha per channel (section 7.4, T3.3). */
export const LIMB_ALPHA = [0.43, 0.51, 0.63];
export const PLANETS = ['mercury', 'venus', 'mars', 'jupiter', 'saturn'];

/** Bennett's refraction for an apparent altitude (degrees), in degrees. */
export const refractionDeg = (apparentDeg) => {
  const a = Math.max(apparentDeg, -1.5);
  return 1 / Math.tan((a + 7.31 / (a + 4.4)) * DEG) / 60;
};

export function createSkyUniforms() {
  return {
    up: u(new Vector3(0, 1, 0), 'skyUp'),
    rc: u(6371, 'skyRc'),
    // the lights as the atmosphere sees them (section 7.4.1's correction applied), and each table's scale since built
    sunAtm: u(new Vector3(0, 1, 0), 'skySunAtm'),
    moonAtm: u(new Vector3(0, 1, 0), 'skyMoonAtm'),
    scaleSun: u(1, 'skyScaleSun'),
    scaleMoon: u(0, 'skyScaleMoon'),
    // the Sun's disc: true direction, angular radius, pre-exposed top-of-atmosphere radiance (rgb, cd/m2 x exposure)
    sunTrue: u(new Vector3(0, 1, 0), 'skySunTrue'),
    sunRadius: u(0.004675, 'skySunRadius'),
    sunRadiance: u(new Color(0, 0, 0), 'skySunRadiance'),
    // the Moon: true direction, angular radius, scene -> moon-fixed rotation, the Sun's direction from the Moon,
    // pre-exposed radiance scale (rgb) of its lit surface, earthshine relative to it
    moonTrue: u(new Vector3(0, 1, 0), 'skyMoonTrue'),
    moonRadius: u(0.0045, 'skyMoonRadius'),
    moonToFixed: u(new Matrix3(), 'skyMoonToFixed'),
    moonLight: u(new Vector3(0, 1, 0), 'skyMoonLight'),
    moonRadiance: u(new Color(0, 0, 0), 'skyMoonRadiance'),
    earthshine: u(0, 'skyEarthshine'),
    // eclipses (T8.1, src/sky/eclipse.js): 1 while the Moon's disc touches the Sun's (the bite) / while the Moon is in
    // the Earth's shadow (its umbra and penumbra per pixel); the shadow's centre seen from here, its angular radii and
    // the Earth's angular radius over the Sun's seen from the Moon
    sunEclipse: u(0, 'skySunEclipse'),
    moonEclipse: u(0, 'skyMoonEclipse'),
    shadowDir: u(new Vector3(0, -1, 0), 'skyShadowDir'),
    umbraRad: u(0.012, 'skyUmbraRad'),
    penumbraRad: u(0.021, 'skyPenumbraRad'),
    earthToSun: u(3.6, 'skyEarthToSun'),
    // planets: true directions and pre-exposed illuminance (lux x exposure) above the atmosphere
    planetDirs: PLANETS.map((p) => u(new Vector3(0, 1, 0), `skyPlanet_${p}`)),
    planetFlux: PLANETS.map((p) => u(0, `skyPlanetFlux_${p}`)),
    /** the albedo map's mean luminance (so the map changes the pattern, not the Moon's total light) */
    moonMapMean: u(1, 'skyMoonMapMean'),
    /** the ecliptic's north pole in world axes (the zodiacal light, T3.7) */
    eclipticPole: u(new Vector3(0, 1, 0), 'skyEclipticPole'),
    /**
     * Interim city sky glow (cd/m2 at the zenith, pre-exposed; x the street lights, the lights-out factor and the
     * camera's nearness to the city), until phase 4's sky-glow volume (section 7.8) replaces it.
     */
    cityGlow: u(0, 'skyCityGlow'),
  };
}

/**
 * The sky node for a world direction `dir` (unit vec3 node). `atm`: the atmosphere (index.js), `S`: createSkyUniforms(),
 * `moonMap`: the Moon's albedo map as a texture node (null: uniform grey).
 */
export function skyNode(atm, S, dir, { moonMap = null } = {}) {
  return Fn(() => skyBody(atm, S, dir, { moonMap }))();
}

function skyBody(atm, S, dir, { moonMap }) {
  const { A, luts } = atm;
  const size = luts.skyViewSize;
  const rc = S.rc;
  const viewZenithCos = dot(dir, S.up);

  // relative azimuth to a light, on the camera's horizontal plane
  const horiz = (v) => v.sub(S.up.mul(dot(v, S.up)));
  const lightViewCos = (light) => {
    const a = horiz(dir), b = horiz(light);
    return clamp(dot(a, b).div(max(length(a).mul(length(b)), 1e-6)), -1, 1);
  };
  const lut = (k, light) => texture(luts.views[k].texture, skyViewUvFromParams(A, rc, viewZenithCos, lightViewCos(light), size)).level(0).rgb;
  const L0 = lut(0, S.sunAtm).mul(S.scaleSun).add(lut(1, S.moonAtm).mul(S.scaleMoon));
  const L = L0.toVar();

  // transmittance from the camera along the view ray (zero where it meets the ground)
  const ground = A.intersectsGround(rc, viewZenithCos);
  const T = select(ground, vec3(0), texture(luts.transmittance.texture, A.transmittanceUv(rc, viewZenithCos)).level(0).rgb);

  // the view ray as it left the atmosphere: refraction lifts what is seen near the horizon (Bennett), so a body's
  // disc is tested against the pixel's true direction and flattens as it sets
  const apparent = asin(clamp(viewZenithCos, -1, 1)).mul(180 / Math.PI);
  const a = max(apparent, -1.5);
  const refr = float(1).div(tan(a.add(float(7.31).div(a.add(4.4))).mul(DEG))).div(60);
  const trueAlt = apparent.sub(refr).mul(DEG);
  const h = horiz(dir);
  const hn = h.div(max(length(h), 1e-6));
  const trueDir = hn.mul(trueAlt.cos()).add(S.up.mul(trueAlt.sin()));

  // the bodies' discs and the planets only near them (a branch per body, the same pixels): the joined phase 3's speed
  // phase 4: a pixel's angle from |P[1][1]|: three's CubeCamera draws with fov -90 (P[1][1] = -1), and the sky cube's
  // pixel came out at 2 rad, which spread the Sun's disc, 37 degrees under the horizon, over the western sky glass reflects
  const pixelR = float(2).div(cameraProjectionMatrix.element(1).y.abs().mul(screenSize.y).max(1));
  // Near a body, and the angles inside its disc, by chords between the vectors (the chord is the angle within 1e-9 at a
  // disc's size, and never more than it, so the test only widens): a dot product against cos(radius) needs both
  // vectors unit to 1e-6 and the cosine of a few thousandths of a radian to 1e-6, and on SwiftShader neither holds
  // (its trigonometry and normalisation are approximations): the Sun and the Moon were not drawn there at all once the
  // view was narrow, and the Sun a smeared dot at 30 degrees
  const near = (d, radius) => length(trueDir.sub(d)).lessThan(radius.add(pixelR.mul(4)).min(1.5));
  // the Sun: a limb-darkened disc of mean radiance sunRadiance
  If(near(S.sunTrue, S.sunRadius), () => {
    // the angle from the disc's centre: the chord (acos of the dot product put every pixel outside the disc on SwiftShader)
    const theta = length(trueDir.sub(S.sunTrue));
    const x = clamp(theta.div(S.sunRadius), 0, 1);
    const mu = sqrt(max(float(1).sub(x.mul(x)), 0));
    const limb = vec3(...LIMB_ALPHA.map(() => 0)).add(vec3(
      pow(max(mu, 1e-4), LIMB_ALPHA[0]).mul((LIMB_ALPHA[0] + 2) / 2),
      pow(max(mu, 1e-4), LIMB_ALPHA[1]).mul((LIMB_ALPHA[1] + 2) / 2),
      pow(max(mu, 1e-4), LIMB_ALPHA[2]).mul((LIMB_ALPHA[2] + 2) / 2)));
    // a pixel-wide soft edge so the disc does not alias
    const pixel = float(2).div(cameraProjectionMatrix.element(1).y.abs().mul(screenSize.y).max(1));
    const edge = float(1).sub(smoothstep(S.sunRadius.sub(pixel.mul(0.5)), S.sunRadius.add(pixel.mul(0.5)), theta));
    // a solar eclipse: the Moon's disc covers the Sun's (T8.1); tested only while the two discs touch
    const uncovered = float(1).toVar();
    If(S.sunEclipse.greaterThan(0.5), () => {
      const dm = length(trueDir.sub(S.moonTrue)); // the chord: the angle, precise at this scale
      uncovered.assign(smoothstep(S.moonRadius.sub(pixel.mul(0.5)), S.moonRadius.add(pixel.mul(0.5)), dm));
    });
    L.addAssign(vec3(S.sunRadiance).mul(limb).mul(edge).mul(uncovered).mul(T));
  });

  // the Moon: Lommel-Seeliger reflection of sunlight on its albedo map, earthshine on the dark side
  If(near(S.moonTrue, S.moonRadius), () => {
    const m = S.moonTrue;
    const c = dot(trueDir, m);
    // the offset across the line of sight (sin of the angle from the centre): its length, not sqrt(1 - c^2), which
    // needs c to 1e-7 (the disc's radius stands in for its sine: they differ by 4e-6 of it)
    const o = trueDir.sub(m.mul(c));
    const s = length(o);
    const x = s.div(max(S.moonRadius, 1e-6));
    const inside = c.greaterThan(0).and(x.lessThan(1));
    const oh = o.div(max(s, 1e-9));
    const n = normalize(m.negate().mul(sqrt(max(float(1).sub(x.mul(x)), 0))).add(oh.mul(min(x, 1))));
    const mu0 = max(dot(n, S.moonLight), 0);
    const muV = max(dot(n, m.negate()), 1e-3);
    const lommel = mu0.div(mu0.add(muV));
    let albedo = float(1);
    if (moonMap) {
      const f = S.moonToFixed.mul(n);
      const lon = atan(f.y, f.x), lat = asin(clamp(f.z, -1, 1));
      const uvm = vec2(lon.add(Math.PI).div(2 * Math.PI), lat.add(Math.PI / 2).div(Math.PI));
      albedo = dot(moonMap.sample(uvm).level(0).rgb, vec3(0.2126, 0.7152, 0.0722)).div(S.moonMapMean);
    }
    // a lunar eclipse: the light reaching this point of the Moon in the Earth's shadow (T8.1)
    const shade = vec3(1).toVar();
    If(S.moonEclipse.greaterThan(0.5), () => { shade.assign(lunarLightNode(S, trueDir)); });
    const lit = vec3(S.moonRadiance).mul(albedo).mul(shade).mul(lommel.add(S.earthshine.mul(muV)));
    const pixel = float(2).div(cameraProjectionMatrix.element(1).y.abs().mul(screenSize.y).max(1));
    const edge = float(1).sub(smoothstep(float(1).sub(pixel.div(max(S.moonRadius, 1e-6))), float(1), x));
    L.addAssign(select(inside, lit.mul(edge).mul(T), vec3(0)));
  });

  // the natural night sky (T3.7, src/sky/naturalSky.js): airglow from its shell, the zodiacal light, starlight
  {
    const mu = viewZenithCos;
    const sea = atm.U.seaRadius;
    const d = (R) => rc.mul(mu).negate().add(sqrt(max(rc.mul(rc).mul(mu.mul(mu).sub(1)).add(R.mul(R)), 0)));
    const path = d(sea.add(AIRGLOW_SHELL_KM[1])).sub(d(sea.add(AIRGLOW_SHELL_KM[0])));
    const airglow = path.mul((AIRGLOW_ZENITH_S10 * S10_CDM2) / (AIRGLOW_SHELL_KM[1] - AIRGLOW_SHELL_KM[0]));
    const elong = max(acos(clamp(dot(trueDir, S.sunTrue), -1, 1)).mul(180 / Math.PI), 15);
    const beta = asin(clamp(dot(trueDir, S.eclipticPole), -1, 1)).mul(180 / Math.PI).abs();
    const ecl = float(140).add(exp(elong.sub(15).div(-12)).mul(7000)).add(exp(elong.sub(30).div(-40)).mul(250))
      .add(exp(float(180).sub(elong).div(8).pow(2).negate()).mul(40));
    const zodiacal = float(60).add(ecl.sub(60).mul(exp(beta.div(-25)))).mul(S10_CDM2);
    const sunlight = vec3(...SUN_RGB_NATURAL); // the zodiacal light is sunlight, luminance 1
    const natural = vec3(...AIRGLOW_RGB).mul(airglow).add(sunlight.mul(zodiacal)).add(vec3(...STARLIGHT_RGB).mul(STARLIGHT_S10 * S10_CDM2));
    L.addAssign(natural.mul(T).mul(exposure));
  }

  // the interim city glow (phase 4 replaces it): brighter toward the horizon, warm
  L.addAssign(cityGlowNode(S, viewZenithCos));
  // phase 4: the artificial light's entry point (sky glow, the Milky Way; atm.setArtificialLight)
  if (atm.artificial && atm.artificial.sky) L.addAssign(atm.artificial.sky({ dir, trueDir, T, viewZenithCos }));

  // planets: point sources, a Gaussian about a pixel wide that delivers their flux (section 11.5's pointSource)
  {
    const pixel = float(2).div(cameraProjectionMatrix.element(1).y.abs().mul(screenSize.y).max(1));
    const sigma = pixel.mul(0.6);
    const norm = float(1).div(sigma.mul(sigma).mul(2 * Math.PI));
    for (let k = 0; k < PLANETS.length; k++) {
      // a Gaussian of sigma 0.6 pixel is nothing beyond 6 sigma
      const chord = trueDir.sub(S.planetDirs[k]);
      If(length(chord).lessThan(sigma.mul(6).min(1.5)), () => {
        const theta2 = dot(chord, chord); // theta^2 (the chord, as for the discs)
        L.addAssign(T.mul(S.planetFlux[k]).mul(norm).mul(exp(theta2.negate().div(sigma.mul(sigma).mul(2)))));
      });
    }
  }
  // under the scene target's half-float limit: the Sun's disc pre-exposed by day is above it (Metal saturates there, a
  // flat 1.75e9 cd/m2 over the disc; SwiftShader writes Inf, which the resolve and the bloom turn to NaN, a black
  // square over the Sun)
  return min(L, vec3(SKY_MAX));
}

/** The largest value the sky node returns: under half float's 65,504, with room for what blends over it. */
export const SKY_MAX = 60000;

/**
 * The light on the Moon toward `dir` in the Earth's shadow, relative to the uneclipsed Moon (rgb): src/sky/eclipse.js
 * lunarLight and sunVisible in TSL, with angles for kilometres (both radii and the distance are over the Moon's
 * distance). sunVisible's form has no cancelling terms: float32 keeps the umbra dark (t = 0 gives exactly 0).
 */
function lunarLightNode(S, dir) {
  const d = length(dir.sub(S.shadowDir));
  const t = clamp(d.sub(S.umbraRad).div(S.penumbraRad.sub(S.umbraRad)), 0, 1);
  const rho = S.earthToSun;
  const c = sqrt(max(t.mul(float(1).sub(t)).mul(rho.sub(1).add(t)).mul(rho.add(t)), 0)).mul(2);
  const alpha = atan(c, rho.sub(1).mul(float(1).sub(t.mul(2))).sub(t.mul(t).mul(2)));
  const beta = atan(c, rho.mul(rho.sub(1)).add(t.mul(2).mul(rho.sub(1))).add(t.mul(t).mul(2)));
  const direct = clamp(alpha.sub(rho.mul(rho).mul(beta)).add(c).div(Math.PI), 0, 1);
  const x = min(d.div(S.umbraRad), 1);
  const fade = float(1).sub(t).mul(float(1).sub(t));
  const bent = pow(float(10), x.mul(x).mul(UMBRA.log10Edge - UMBRA.log10Centre).add(UMBRA.log10Centre)).mul(fade);
  return vec3(direct).add(mix(vec3(...UMBRA_TINT_CENTRE), vec3(...UMBRA_TINT_EDGE), x).mul(bent));
}

/** The interim city sky glow's colour (luminance 1): sodium and warm LED light. */
export const CITY_GLOW_RGB = [1.3, 0.95, 0.62];
/** How much brighter the glow is at the horizon than at the zenith (Garstang's domes: ten to thirty times near a city). */
export const CITY_GLOW_HORIZON = 20;
/** The interim city glow toward a view of zenith cosine `mu` (pre-exposed rgb). */
export function cityGlowNode(S, mu) {
  const m = clamp(mu, 0, 1);
  const shape = float(1).add(pow(float(1).sub(m), 6).mul(CITY_GLOW_HORIZON - 1));
  return vec3(...CITY_GLOW_RGB.map((c) => c / (0.2126 * CITY_GLOW_RGB[0] + 0.7152 * CITY_GLOW_RGB[1] + 0.0722 * CITY_GLOW_RGB[2]))).mul(shape).mul(S.cityGlow);
}

/**
 * The integral over the Moon's visible disc of the Lommel-Seeliger law used above, per unit radiance scale, for a
 * phase angle (rad): the disc's mean of mu0 / (mu0 + mu), in units of the disc's solid angle. Numerically, 64 x 64.
 */
export function moonDiscIntegral(phaseAngleRad, n = 64) {
  // viewer along -z (looking at the Moon along +z), the Sun direction from the Moon at the phase angle
  const l = [Math.sin(phaseAngleRad), 0, -Math.cos(phaseAngleRad)];
  let sum = 0, count = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = ((i + 0.5) / n) * 2 - 1, y = ((j + 0.5) / n) * 2 - 1;
      const r2 = x * x + y * y;
      if (r2 > 1) continue;
      count++;
      const nz = -Math.sqrt(1 - r2);
      const mu0 = Math.max(0, x * l[0] + y * l[1] + nz * l[2]), mu = -nz;
      sum += mu0 / (mu0 + Math.max(mu, 1e-3));
    }
  }
  return sum / count; // the disc's mean
}

export const _test = { refractionDeg, moonDiscIntegral };
void Fn; void mix; void cross; void vec4;
