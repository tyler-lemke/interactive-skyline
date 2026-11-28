// The Milky Way and the faint stars (plan 01, section 7.7; task T4.3): NASA's Deep Star Maps composed into one faint-sky
// texture (scripts/build_sky_textures.py: the Milky Way layer plus the bright-star layer with the catalogue's stars
// masked out, so nothing between magnitude 6.5 and 11.5 is lost or drawn twice), scaled to cd/m2 by integrated
// starlight near the north galactic pole (39 S10, Leinert et al. 1998). Drawn in the sky's dome through the
// atmosphere's named entry point, extinguished by the transmittance along the view, so it disappears into a bright sky
// exactly as it does in reality: nothing hides it but the sky's own light.
//
// It replaces the uniform 39 S10 of starlight the natural sky carried until now (src/sky/naturalSky.js): once the
// texture is in, that term is taken back out here. Loaded lazily, the first time the zenith is darker than
// 19 mag/arcsec2 (2k on Low, 4k on High and Ultra).
//
// The texture: equirectangular J2000, u = 0.5 - RA/360 (RA increases to the left), v = (90 - Dec)/180 from the top row;
// sRGB-free square-root encoding, linear = texel^2. The level of detail is chosen from the pixel's angle, not from
// screen derivatives, so the seam at RA 0 h draws no line and the texture never shimmers as the view turns.
import { MIP_REPEAT } from './nightPlaceholders.js';
import { Matrix3, Texture, NoColorSpace, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, ClampToEdgeWrapping } from 'three';
import { uniform, renderGroup, texture, vec2, vec3, float, atan, asin, clamp, fract, dot, max, log2, cameraProjectionMatrix, screenSize, Fn, If } from 'three/tsl';
import { exposure } from '../render/materials/shared.js';
import { S10_CDM2, STARLIGHT_S10, STARLIGHT_RGB } from './naturalSky.js';

const u = (v, name) => uniform(v).setGroup(renderGroup).setName(name);
/** Lazy load threshold (section 9.3): the zenith darker than this (mag/arcsec2). */
export const LOAD_BELOW_MAG = 19;

export function createMilkyWay({ sky }) {
  const black = MIP_REPEAT; // the loaded map's sampler (mipmapped, repeating in u); shared (src/sky/nightPlaceholders.js)
  const map = texture(black);
  const U = {
    eqjFromScene: u(new Matrix3(), 'mwEqjFromScene'),
    scale: u(0, 'mwScale'), // cd/m2 per unit of decoded luminance (sky.json scaleCdM2); 0 until loaded
    loaded: u(0, 'mwLoaded'),
    width: u(2048, 'mwWidth'),
    on: u(0, 'mwOn'),
  };
  let loading = null, loadedSize = null;
  const mw = {
    uniforms: U,
    get loaded() { return loadedSize; },
    /** The load in flight or done (null before it starts). */
    get loading() { return loading; },
    /** The faint sky toward the true (unrefracted) direction `trueDir`, through transmittance `T`, pre-exposed. */
    node({ trueDir, T }) {
      // skipped (one branch on a uniform) until the texture is in and the night is dark enough to show it
      return Fn(() => {
        const out = vec3(0).toVar();
        If(U.on.greaterThan(0), () => { out.assign(mw.sample({ trueDir, T })); });
        return out;
      })();
    },
    sample({ trueDir, T }) {
      const e = U.eqjFromScene.mul(trueDir);
      const ra = atan(e.y, e.x.add(1e-7)); // finite at the celestial poles
      const dec = asin(clamp(e.z, -1, 1));
      const uvx = fract(float(0.5).sub(ra.div(2 * Math.PI)).add(1));
      const uvy = dec.div(Math.PI).add(0.5); // three flips images: v = 0 is the bottom row (south)
      // phase 4: |P[1][1]|: the sky cube's CubeCamera has fov -90 (src/sky/atmosphere/skyNode.js)
      const pixel = float(2).div(cameraProjectionMatrix.element(1).y.abs().mul(screenSize.y).max(1));
      const lod = max(log2(pixel.mul(U.width).div(2 * Math.PI)), 0);
      const t = map.sample(vec2(uvx, uvy)).level(lod).rgb;
      const lin = t.mul(t).mul(U.scale);
      const starlight = vec3(...STARLIGHT_RGB).mul(STARLIGHT_S10 * S10_CDM2).mul(U.loaded);
      return lin.sub(starlight).mul(T).mul(exposure);
    },
    /** Load the texture once ('2k' or '4k'); sky.json's scale comes with it. */
    load(size = '4k', base = '/data/sky/') {
      if (loading) return loading;
      // decoded off the main thread (createImageBitmap from the file's bytes), flipped there as three would flip an image
      // on upload: an <img> from TextureLoader was decoded in the frame that first uploaded it, inside the sky cube's
      // draw, 170 to 195 ms on WebGPU (the night's eighth pass)
      loading = fetch(`${base}sky.json`).then((r) => r.json()).then((meta) => fetch(`${base}${meta.milkyWay.files[size]}`).then((r) => {
        if (!r.ok) throw new Error(`${r.status}`);
        return r.blob();
      }).then((blob) => createImageBitmap(blob, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' })).then((bitmap) => {
        const tex = new Texture(bitmap);
        tex.flipY = false; // flipped by the decode
        tex.needsUpdate = true;
        mw.texture = tex;
        tex.colorSpace = NoColorSpace;
        tex.wrapS = RepeatWrapping; tex.wrapT = ClampToEdgeWrapping;
        tex.minFilter = LinearMipmapLinearFilter; tex.magFilter = LinearFilter;
        tex.generateMipmaps = true;
        map.value = tex;
        U.width.value = tex.image.width;
        U.scale.value = meta.milkyWay.scaleCdM2 * (meta.milkyWay.encoding.white || 1);
        U.loaded.value = 1;
        loadedSize = size;
        return true;
      })).catch((e) => { console.warn('the Milky Way failed to load', e); return false; });
      return loading;
    },
    update(eqjToScene, night = true) {
      if (eqjToScene) U.eqjFromScene.value.copy(eqjToScene).transpose();
      U.on.value = night && U.loaded.value > 0 ? 1 : 0;
    },
  };
  void sky; void dot;
  return mw;
}
