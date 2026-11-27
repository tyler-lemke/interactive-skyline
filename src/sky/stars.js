// The stars (plan 01, section 7.7; tasks T4.1, T4.2 and T4.10): the Bright Star Catalogue as one draw call of small
// sprites, each delivering its star's true flux, placed by the ephemeris' J2000 -> scene rotation, lifted by
// refraction, dimmed and reddened by the atmosphere's transmittance table, and faded out around the limiting magnitude
// of the sky behind it (src/sky/visibility.js), so the Strip shows a handful and a dark sky thousands.
//
// Each star is a quad of a fixed size in pixels (a Gaussian of 0.9 px, cut at 3 sigma) whose peak radiance is
// E / (2 pi sigma^2 x the pixel's solid angle): a sub-pixel move of the camera moves the Gaussian, never its flux, so
// stars neither swim nor pop as the view turns. E = 2.54e-6 x 10^(-0.4 m) lux (Allen) through the atmosphere.
// The visibility fade runs in the vertex stage from the sky behind each star: the sky-view tables (Sun, Moon), the
// natural night sky, the city's sky glow (src/sky/skyglow.js), and the eye's adaptation (the exposure prior's
// luminance), over 0.8 magnitude, so no star flips at the limit.
//
// Twinkle (T4.10, Dravins et al. 1997): the intensity's variance grows as (sec z)^(11/6) and its rate falls toward the
// horizon. It needs frames, so its clock runs only while the loop is already continuous (a scrub, a fast clock, a
// journey), on High and Ultra, and not under reduced motion or "Reduce flashes"; otherwise the twinkle stands still and
// an idle scene still draws nothing.
import { BufferGeometry, BufferAttribute, Mesh, Matrix3, AdditiveBlending, Vector3 } from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  attribute, varying, uniform, renderGroup, vec2, vec3, vec4, float, dot, clamp, max, min, exp, pow, sqrt, asin, tan, sin, cos, normalize,
  select, cameraProjectionMatrix, cameraViewMatrix, cameraPosition, cameraFar, screenSize, texture, length, log, Fn, fract, smoothstep, mix,
} from 'three/tsl';
import { decodeStars } from './starCatalog.js';
import { limitingMagnitude, limitingMagnitudeMu, starVisibility, FADE_MAG, magArcsec2FromCdM2 } from './visibility.js';
import { skyViewUvFromParams } from './atmosphere/luts.js';
import { exposure } from '../render/materials/shared.js';

const u = (v, name) => uniform(v).setGroup(renderGroup).setName(name);
/** The sprite's Gaussian in pixels, and its cut at 3 sigma (the quad's half size). */
export const STAR_SIGMA_PX = 0.9;
export const STAR_HALF_PX = 3 * STAR_SIGMA_PX;
/** Allen's zero point: magnitude 0 gives 2.54e-6 lux above the atmosphere. */
export const LUX_AT_MAG0 = 2.54e-6;
/** Twinkle: the scintillation's standard deviation at the zenith and its rate (Hz) there (T4.10). */
export const TWINKLE = Object.freeze({ zenithSigma: 0.06, zenithHz: 12, exponent: 11 / 12, rateExponent: 0.5 });
/** The natural night sky's zenith (cd/m2) for the background, until the atmosphere's own value is given. */
const NATURAL_ZENITH = 2.0e-4;
/** Stars this much fainter than the darkest sky's limit (and its fade) are still drawn: a margin for the bound. */
const DRAW_MARGIN_MAG = 0.3;

/** A star's illuminance above the atmosphere (lux). */
export const starLux = (m) => LUX_AT_MAG0 * 10 ** (-0.4 * m);
/** Twinkle's relative standard deviation and rate for a zenith distance (cosine). */
export function twinkleAt(cosZ) {
  const secz = 1 / Math.max(cosZ, 0.05);
  return { sigma: TWINKLE.zenithSigma * secz ** TWINKLE.exponent, hz: TWINKLE.zenithHz / secz ** TWINKLE.rateExponent };
}

/**
 * @param {{ atm: object, skyglow: object }} o  atm: the atmosphere (src/sky/atmosphere/index.js); skyglow: src/sky/skyglow.js
 */
export function createStars({ atm, skyglow }) {
  const U = {
    sceneFromEqj: u(new Matrix3(), 'starSceneFromEqj'),
    /** the eye's adaptation luminance (cd/m2), from the exposure prior */
    adaptation: u(0.001, 'starAdapt'),
    natural: u(NATURAL_ZENITH, 'starNatural'),
    time: u(0, 'starTime'),
    twinkle: u(0, 'starTwinkle'),
    on: u(0, 'starsOn'),
  };
  const S = atm.sky, A = atm.A, luts = atm.luts;
  let mesh = null, catalogue = null, loading = null, sortedMag = null, drawn = 0;

  function buildGeometry(cat) {
    const n = cat.count;
    const dir = new Float32Array(n * 4 * 3), mag = new Float32Array(n * 4), col = new Float32Array(n * 4 * 3), corner = new Float32Array(n * 4 * 2), seed = new Float32Array(n * 4);
    const idx = new Uint32Array(n * 6);
    const C = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    // brightest first, so a draw range holds exactly the stars that can be seen (the rest cost a vertex shader each,
    // 9,096 stars x 4 corners, and draw nothing); each star keeps its own twinkle phase (its catalogue index)
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => cat.vmag[a] - cat.vmag[b]);
    sortedMag = Float32Array.from(order, (i) => cat.vmag[i]);
    for (let q = 0; q < n; q++) {
      const i = order[q];
      const r = cat.color[i * 3], g = cat.color[i * 3 + 1], b = cat.color[i * 3 + 2];
      const y = Math.max(0.2126 * r + 0.7152 * g + 0.0722 * b, 1e-3);
      for (let k = 0; k < 4; k++) {
        const v = q * 4 + k;
        dir.set([cat.direction[i * 3], cat.direction[i * 3 + 1], cat.direction[i * 3 + 2]], v * 3);
        mag[v] = cat.vmag[i];
        col.set([r / y, g / y, b / y], v * 3);
        corner.set(C[k], v * 2);
        seed[v] = (i * 0.61803398875) % 1;
      }
      idx.set([q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3], q * 6);
    }
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(dir, 3)); // the J2000 direction (three wants a position)
    geo.setAttribute('starMag', new BufferAttribute(mag, 1));
    geo.setAttribute('starColor', new BufferAttribute(col, 3));
    geo.setAttribute('corner', new BufferAttribute(corner, 2));
    geo.setAttribute('starSeed', new BufferAttribute(seed, 1));
    geo.setIndex(new BufferAttribute(idx, 1));
    return geo;
  }

  function buildMaterial() {
    // depth-tested at the far plane after the opaque city, as the sky's dome now is (the joined phase 3 draws it after
    // everything opaque): the city hides the stars by depth, not by drawing over them
    const m = new MeshBasicNodeMaterial({ transparent: false, depthTest: true, depthWrite: false, fog: false, blending: AdditiveBlending });
    const jDir = attribute('position', 'vec3');
    const magA = attribute('starMag', 'float');
    const colA = attribute('starColor', 'vec3');
    const cornerA = attribute('corner', 'vec2');
    const seedA = attribute('starSeed', 'float');
    const vColor = varying(vec3(0), 'vStarColor');
    const vCorner = varying(vec2(0), 'vStarCorner');
    m.vertexNode = Fn(() => {
      const d0 = normalize(U.sceneFromEqj.mul(jDir));
      // refraction (Saemundsson): the star appears higher by R(alt) arcminutes
      const up = S.up;
      const mu = clamp(dot(d0, up), -1, 1);
      const altDeg = asin(mu).mul(180 / Math.PI);
      const a = max(altDeg, -1.5);
      const R = float(1.02).div(tan(a.add(float(10.3).div(a.add(5.11))).mul(Math.PI / 180))).div(60);
      const appAlt = altDeg.add(R).mul(Math.PI / 180);
      const h = d0.sub(up.mul(mu));
      const hn = h.div(max(length(h), 1e-6));
      const d = normalize(hn.mul(cos(appAlt)).add(up.mul(sin(appAlt))));
      const muA = dot(d, up);
      // extinction and reddening along the line of sight (0 where it meets the ground)
      const ground = A.intersectsGround(S.rc, muA);
      const T = select(ground, vec3(0), texture(luts.transmittance.texture, A.transmittanceUv(S.rc, muA)).level(0).rgb);
      // the sky behind the star (cd/m2): the Sun's and the Moon's tables, the natural sky, the city's glow
      const horiz = (v) => v.sub(up.mul(dot(v, up)));
      const lvc = (light) => { const x = horiz(d), y = horiz(light); return clamp(dot(x, y).div(max(length(x).mul(length(y)), 1e-6)), -1, 1); };
      const lut = (k, light) => texture(luts.views[k].texture, skyViewUvFromParams(A, S.rc, muA, lvc(light), luts.skyViewSize)).level(0).rgb;
      const skyPre = lut(0, S.sunAtm).mul(S.scaleSun).add(lut(1, S.moonAtm).mul(S.scaleMoon)).add(skyglow.nodes.sky({ dir: d }));
      const lumW = vec3(0.2126, 0.7152, 0.0722);
      const vanRhijn = float(1).div(sqrt(max(float(1).sub(float(0.972).mul(float(1).sub(muA.mul(muA)))), 0.05)));
      const bg = max(dot(skyPre, lumW).div(max(exposure, 1e-12)).add(U.natural.mul(vanRhijn)), 1e-7);
      // limiting magnitude (src/sky/visibility.js): Schaefer's fit, less the glare of an eye adapted brighter than the sky
      const muSky = log(bg.div(10.8e4)).mul(-2.5 / Math.LN10);
      const glare = (L) => clamp(log(max(L, 1e-9).div(0.01)).div(Math.log(1000)), 0, 1);
      const mLim = float(7.93).sub(log(pow(float(10), float(4.316).sub(muSky.div(5))).add(1)).mul(5 / Math.LN10))
        .sub(max(glare(U.adaptation).sub(glare(bg)), 0));
      // the fade over 0.8 magnitude (visibility.js starVisibility), written out: smoothstep with its edges reversed is
      // undefined in GLSL
      const tv = clamp(mLim.add(0.4).sub(magA).div(0.8), 0, 1);
      const vis = tv.mul(tv).mul(float(3).sub(tv.mul(2)));
      // twinkle (T4.10): a sum of three sines of unit variance at the star's own phases
      const secz = float(1).div(max(muA, 0.05));
      const sigma = pow(secz, TWINKLE.exponent).mul(TWINKLE.zenithSigma).mul(U.twinkle);
      const rate = float(TWINKLE.zenithHz).div(pow(secz, TWINKLE.rateExponent));
      const ph = U.time.mul(rate).mul(2 * Math.PI);
      const s1 = fract(seedA.mul(7.31)).mul(6.283), s2 = fract(seedA.mul(13.7)).mul(6.283), s3 = fract(seedA.mul(29.3)).mul(6.283);
      const noise = sin(ph.add(s1)).add(sin(ph.mul(1.73).add(s2))).add(sin(ph.mul(2.91).add(s3))).mul(Math.sqrt(2 / 3));
      const twinkle = max(float(1).add(sigma.mul(noise)), 0);
      // the sprite: peak radiance so the Gaussian delivers E (pre-exposed)
      const pixel = float(2).div(cameraProjectionMatrix.element(1).y.mul(screenSize.y).max(1));
      const E = pow(float(10), magA.mul(-0.4)).mul(LUX_AT_MAG0);
      const norm = float(1 / (2 * Math.PI * STAR_SIGMA_PX * STAR_SIGMA_PX * (1 - Math.exp(-4.5)))).div(pixel.mul(pixel));
      vColor.assign(colA.mul(T).mul(E).mul(norm).mul(vis).mul(twinkle).mul(exposure).mul(U.on).mul(select(muA.greaterThan(-0.02), float(1), float(0))));
      vCorner.assign(cornerA);
      // placed just inside the far plane (in front of the dome at 0.98 of it), then moved by its corner in pixels
      const clip = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(cameraPosition.add(d.mul(cameraFar.mul(0.97))), 1)));
      const off = cornerA.mul(STAR_HALF_PX).mul(2).div(screenSize).mul(clip.w);
      return vec4(clip.xy.add(off), clip.z, clip.w);
    })();
    m.colorNode = Fn(() => {
      const r2 = dot(vCorner, vCorner).mul(STAR_HALF_PX * STAR_HALF_PX);
      const g = exp(r2.negate().div(2 * STAR_SIGMA_PX * STAR_SIGMA_PX));
      return vec4(vColor.mul(g).mul(select(r2.lessThan(STAR_HALF_PX * STAR_HALF_PX), float(1), float(0))), 1);
    })();
    void mix; void min;
    return m;
  }

  const stars = {
    uniforms: U,
    get mesh() { return mesh; },
    get catalogue() { return catalogue; },
    get loaded() { return !!catalogue; },
    get loading() { return loading; },
    /**
     * Whether the mesh's program is built. Built in the frame that first drew it, it was 24 to 52 ms on the WebGL2
     * backend (the first dusk frame); src/sky/nightSky.js builds it in a frame of its own without blocking (the
     * technique of src/render/warmup.js) and the stars are drawn from the frame after.
     */
    compiled: false,
    /** How many stars the draw range holds now (the brightest first). */
    get drawn() { return drawn; },
    /** Fetch stars.bin once (the first night frame); adds the mesh to `scene`. */
    load(scene, url = '/data/sky/stars.bin') {
      if (!loading) loading = fetch(url).then((r) => r.arrayBuffer()).then((buf) => {
        catalogue = decodeStars(buf);
        mesh = new Mesh(buildGeometry(catalogue), buildMaterial());
        mesh.name = 'stars';
        mesh.frustumCulled = false;
        mesh.renderOrder = 1e9 + 2; // after the sky's dome (1e9, after the opaque city), depth-tested
        mesh.matrixAutoUpdate = false;
        mesh.raycast = () => {};
        mesh.visible = false; // until its program is built (compiled; src/sky/nightSky.js builds it without blocking)
        scene.add(mesh);
        return true;
      }, (e) => { console.warn('stars.bin failed to load', e); return false; });
      return loading;
    },
    /** Frame step 44: the rotation of the sky, the eye's adaptation, twinkle. */
    update({ eqjToScene, adaptationCdM2, naturalZenithCdM2 = null, on = 1, twinkle = 0, timeS = 0, darkestCdM2 = 0 }) {
      // the stars any part of the sky can show: fainter than the limit over the darkest background (Schaefer's term
      // alone; the glare term only lowers it) plus the fade, with a margin, draw nothing; they are not drawn
      if (mesh && sortedMag) {
        const bg = Math.max(darkestCdM2, naturalZenithCdM2 || NATURAL_ZENITH, 1e-9);
        const mMax = limitingMagnitudeMu(magArcsec2FromCdM2(bg)) + FADE_MAG / 2 + DRAW_MARGIN_MAG;
        let lo = 0, hi = sortedMag.length;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (sortedMag[mid] <= mMax) lo = mid + 1; else hi = mid; }
        drawn = on > 0 ? lo : 0;
        mesh.geometry.setDrawRange(0, drawn * 6);
      }
      if (eqjToScene) U.sceneFromEqj.value.copy(eqjToScene);
      U.adaptation.value = adaptationCdM2;
      if (naturalZenithCdM2) U.natural.value = naturalZenithCdM2;
      U.on.value = on;
      U.twinkle.value = twinkle;
      U.time.value = timeS;
      if (mesh) mesh.visible = on > 0 && stars.compiled;
    },
    /**
     * The CPU twin of the shader's visibility (T4.2): the stars above the horizon and brighter than the limit behind
     * each, with `background(dirWorld) -> cd/m2` and the adaptation luminance. Returns { count, limitZenith, list? }.
     */
    count({ eqjToScene, background, adaptationCdM2, up = new Vector3(0, 1, 0) }) {
      if (!catalogue) return { count: 0, limitZenith: limitingMagnitude(background(up), adaptationCdM2) };
      const d = new Vector3();
      let count = 0, visible = 0;
      for (let i = 0; i < catalogue.count; i++) {
        d.set(catalogue.direction[i * 3], catalogue.direction[i * 3 + 1], catalogue.direction[i * 3 + 2]).applyMatrix3(eqjToScene);
        if (d.dot(up) <= 0) continue;
        const v = starVisibility(catalogue.vmag[i], limitingMagnitude(background(d), adaptationCdM2));
        visible += v;
        if (v >= 0.5) count++;
      }
      return { count, weighted: visible, limitZenith: limitingMagnitude(background(up), adaptationCdM2) };
    },
  };
  return stars;
}
