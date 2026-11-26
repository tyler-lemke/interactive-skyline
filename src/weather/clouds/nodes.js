// The cloud field in TSL (plan 01, section 7.9; tasks T6.2 to T6.6): the same coverage, profiles and column model as
// src/weather/cloudField.js, as shader nodes the renderers, the cloud shadow map and the sky cube share. Every value
// is a uniform, so a new weather, a new time or a new light never compiles a shader.
//
// Two kinds of layer uniforms:
//   layerSets[i]   one set per layer (render group), for passes that read every layer at once (the shadow map)
//   activeLayer    one set whose values come from the drawn object (object group: object.userData.cloudLayer), for
//                  the renderers' meshes, so the four layers' meshes share one material and one program
import { Vector2, Vector3, Vector4, Color, DataTexture, RGFormat, HalfFloatType, RepeatWrapping, LinearFilter, LinearMipmapLinearFilter } from 'three';
import {
  uniform, renderGroup, float, vec2, vec3, vec4, dot, clamp, smoothstep, pow, abs, mix, select, max, min, sqrt, exp, length, texture, If,
} from 'three/tsl';
import { SECOND, THIRD, FOURTH, COLUMN_FIT, PROFILES, CUMULUS_TOP, CU_EDGE, FIT_POW } from '../cloudField.js';
import { packMaps } from './noise.js';

const rg = (v, name) => uniform(v).setGroup(renderGroup).setName(name);

/** The fields of a layer's uniforms, with their initial values (see layerState()). */
const LAYER_FIELDS = {
  on: 0, base: 0, top: 1, sigma: 0, thr: 1, soft: 0.1, tile: 24000, stretch: 1, channel: 0, kind: 0, convective: 0,
  rKm: 6371, shellR: 7434000, cap: 300000, mid: 0, tauMean: 0, cover: 0, windDir: new Vector2(1, 0), offset: new Vector2(), disp: new Vector2(), fit: new Vector4(),
  /** which of the cloud shadow map's four channels belong to layers above this one */
  above: new Vector4(),
  /** the light arriving at the layer: beam (horizontal lux, the share the layers above let through on average),
   * diffuse from above, and from below (the ground's return), each rgb lux */
  diffuseIn: new Color(), upIn: new Color(),
};

/** A plain object holding one layer's values (what the uniforms read). */
export function layerState() {
  const s = {};
  for (const [k, v] of Object.entries(LAYER_FIELDS)) s[k] = typeof v === 'object' ? v.clone() : v;
  return s;
}

/** Write a cloudField layer (and its light, if given) into a layer state. */
export function fillLayerState(s, L, { rKm, light = null, above = [0, 0, 0, 0] } = {}) {
  if (!L) { s.on = 0; return s; }
  s.on = 1; s.base = L.baseM; s.top = L.topM; s.sigma = L.sigma; s.thr = L.threshold; s.soft = L.soft; s.tile = L.tileM; s.stretch = L.stretch;
  s.channel = L.map === 'B' ? 1 : 0; s.kind = L.kind; s.convective = L.genus === 'cb' || L.genus === 'tcu' ? 1 : 0;
  s.rKm = rKm; s.mid = (L.baseM + L.topM) / 2; s.cover = L.cover;
  s.windDir.set(L.windDir[0], L.windDir[1]); s.offset.set(L.offset[0], L.offset[1]); s.disp.set(L.displacement[0], L.displacement[1]);
  const f = COLUMN_FIT[L.profile];
  s.fit.set(f[0], f[1], f[2], f[3]);
  s.above.set(...above);
  if (light) { s.diffuseIn.setRGB(...light.diffuseIn); s.upIn.setRGB(...light.upIn); }
  return s;
}

/** Uniforms over a layer state: render-group uniforms copied from `state` by sync(), named with `prefix`. */
function layerUniforms(prefix) {
  const u = {};
  for (const [k, v] of Object.entries(LAYER_FIELDS)) u[k] = rg(typeof v === 'object' ? v.clone() : v, `${prefix}${k}`);
  u.copy = (s) => { for (const k of Object.keys(LAYER_FIELDS)) { if (typeof s[k] === 'object') u[k].value.copy(s[k]); else u[k].value = s[k]; } };
  return u;
}

/** Uniforms read from the drawn object's `userData.cloudLayer` (a layer state). */
function objectLayerUniforms() {
  const u = {};
  for (const [k, v] of Object.entries(LAYER_FIELDS)) {
    const init = typeof v === 'object' ? v.clone() : v;
    u[k] = uniform(init).setName(`clObj${k}`).onObjectUpdate(({ object }) => {
      const s = object.userData.cloudLayer;
      return s ? s[k] : init;
    });
  }
  return u;
}

/** The weather maps as one RG half-float texture, repeating, with mipmaps made on the CPU (2 x 2 averages). */
export function mapTexture(maps) {
  const N = maps.N;
  const level = (a, b, n) => ({ data: packMaps(a, b), width: n, height: n });
  const mips = [level(maps.A, maps.B, N)];
  let a = maps.A, b = maps.B, n = N;
  while (n > 1) {
    const m = n >> 1, a2 = new Float32Array(m * m), b2 = new Float32Array(m * m);
    for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) {
      const i = 2 * y * n + 2 * x;
      a2[y * m + x] = (a[i] + a[i + 1] + a[i + n] + a[i + n + 1]) / 4;
      b2[y * m + x] = (b[i] + b[i + 1] + b[i + n] + b[i + n + 1]) / 4;
    }
    a = a2; b = b2; n = m;
    mips.push(level(a, b, n));
  }
  const tex = new DataTexture(mips[0].data, N, N, RGFormat, HalfFloatType);
  tex.mipmaps = mips;
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.magFilter = LinearFilter; tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/** How far the fine samples move (in their own tiles) from a layer's base to its top in a render's hit test. */
export const FINE_SHIFT = [0.11, -0.07, 0.13, 0.09];

/** The shared uniforms and nodes. */
export function createCloudNodes() {
  const blank = new DataTexture(new Uint16Array([0, 0]), 1, 1, RGFormat, HalfFloatType);
  blank.needsUpdate = true;
  const map = texture(blank);
  const U = {
    map,
    /** the planet's centre relative to the camera (world metres; set per frame in double precision) */
    centreRel: rg(new Vector3(), 'clCentreRel'),
    /** the camera's height above sea level, and the radius of sea level (metres) */
    camAlt: rg(0, 'clCamAlt'),
    seaR: rg(7432833, 'clSeaR'),
    /** storm cells for cb and tcu: (x, z, radius, strength) */
    cells: [0, 1, 2, 3].map((i) => rg(new Vector4(0, 0, 1, 0), `clCell${i}`)),
    /** the lights above the atmosphere, lux rgb (not pre-exposed), and their atmosphere directions */
    sunToa: rg(new Color(0, 0, 0), 'clSunToa'),
    moonToa: rg(new Color(0, 0, 0), 'clMoonToa'),
    sunDir: rg(new Vector3(0, 1, 0), 'clSunDir'),
    moonDir: rg(new Vector3(0, 1, 0), 'clMoonDir'),
    /** the city's light from below (the interim stand-in, cityLight.js): lux at the base near the centre, x the
     * street lights and the lights-out factor, and its falloff distance */
    cityLux: rg(0, 'clCityLux'),
    cityFalloff: rg(9200, 'clCityFalloff'),
    /** 1 while the Moon lights the sky (its terms are skipped otherwise, a uniform branch) */
    moonOn: rg(0, 'clMoonOn'),
    /** the two maps' means (A, B): the fine samples' value where they are skipped */
    mapMean: rg(new Vector2(0.5, 0.5), 'clMapMean'),
    /** phase 7: the brightest flash now: its place (world, y above the ground) and its intensity now (cd) */
    flash: rg(new Vector4(0, 0, 0, 0), 'clFlash'),
    /** High's search steps per slab at most (the stacked slabs share one budget: system.js) */
    hitCap: rg(8, 'clHitCap'),
    /** the fade in and out (0..1), so a newly compiled renderer never pops in */
    fade: rg(0, 'clFade'),
  };
  U.layerSets = [0, 1, 2, 3].map((i) => layerUniforms(`cl${i}`));
  U.active = objectLayerUniforms();

  /** The combined noise of a layer's map at world (x, z) (cloudField.combinedNoise of mapUv). `lod`: null for automatic mip selection. */
  function noise(L, xz, lod = 0, fineShift = null) {
    const f = xz.sub(L.disp);
    const a = dot(f, L.windDir);
    const b = f.y.mul(L.windDir.x).sub(f.x.mul(L.windDir.y));
    const u = b.div(L.tile).add(L.offset.x), v = a.div(L.tile.mul(L.stretch)).add(L.offset.y);
    const c = Math.cos(SECOND.angle), s = Math.sin(SECOND.angle);
    const u2 = u.mul(c).sub(v.mul(s)).div(SECOND.scale).add(SECOND.shift), v2 = u.mul(s).add(v.mul(c)).div(SECOND.scale).add(SECOND.shift);
    const c3 = Math.cos(THIRD.angle), s3 = Math.sin(THIRD.angle);
    let u3 = u.mul(c3).sub(v.mul(s3)).div(THIRD.scale).add(THIRD.shift), v3 = u.mul(s3).add(v.mul(c3)).div(THIRD.scale).add(THIRD.shift);
    const at = (uv, extra = 0) => { const t = map.sample(uv); return lod === null ? t : t.level(typeof lod === 'number' ? lod + extra : lod.add(extra)); };
    const s1 = at(vec2(u, v)), s2 = at(vec2(u2, v2));
    // the small-scale sample is 3.7 times finer: its level of detail is two levels higher (log2 3.7)
    // the two fine samples are skipped (their map's mean instead) once their level of detail is past what any pixel
    // resolves: far cloud costs two fetches, not four (a branch on a value smooth across the screen)
    const meanOf = mix(U.mapMean.x, U.mapMean.y, L.channel);
    const fine = (uvn, extra) => {
      if (lod === null || typeof lod === 'number') { const t = lod === null ? map.sample(uvn) : at(uvn, extra); return mix(t.r, t.g, L.channel); }
      const v0 = meanOf.toVar();
      If(lod.add(extra).lessThan(7), () => { const t = at(uvn, extra); v0.assign(mix(t.r, t.g, L.channel)); });
      return v0;
    };
    const c4 = Math.cos(FOURTH.angle), s4 = Math.sin(FOURTH.angle);
    let u4 = u.mul(c4).sub(v.mul(s4)).div(FOURTH.scale).add(FOURTH.shift), v4 = u.mul(s4).add(v.mul(c4)).div(FOURTH.scale).add(FOURTH.shift);
    // a render's hit test may move the fine lumps with height (fineShift: the height fraction, 0 at the base), so a
    // cumulus' side is not its outline drawn straight up (the vertical flutes of the review); the base, the cover, the
    // shadow map and the CPU field are the unshifted field
    if (fineShift) {
      u3 = u3.add(fineShift.mul(FINE_SHIFT[0])); v3 = v3.add(fineShift.mul(FINE_SHIFT[1]));
      u4 = u4.add(fineShift.mul(FINE_SHIFT[2])); v4 = v4.add(fineShift.mul(FINE_SHIFT[3]));
    }
    const n1 = mix(s1.r, s1.g, L.channel), n2 = mix(s2.r, s2.g, L.channel);
    const coarse = n1.mul(1 - SECOND.weight - THIRD.weight - FOURTH.weight).add(n2.mul(SECOND.weight));
    if (lod === null || typeof lod === 'number') {
      const n3 = fine(vec2(u3, v3), Math.log2(1 / THIRD.scale)), n4 = fine(vec2(u4, v4), Math.log2(1 / FOURTH.scale));
      return coarse.add(n3.mul(THIRD.weight)).add(n4.mul(FOURTH.weight));
    }
    // exact early out: the fine samples add at most their weights; where even that cannot reach the layer's threshold
    // the coverage is zero, and the two fetches are skipped (most of a broken field's sky)
    const n = coarse.toVar();
    If(coarse.add(THIRD.weight + FOURTH.weight).greaterThan(L.thr), () => {
      const n3 = fine(vec2(u3, v3), Math.log2(1 / THIRD.scale)), n4 = fine(vec2(u4, v4), Math.log2(1 / FOURTH.scale));
      n.addAssign(n3.mul(THIRD.weight).add(n4.mul(FOURTH.weight)));
    });
    return n;
  }
  /** 0..1 storm-cell influence at world (x, z). */
  function cellInfluence(xz) {
    let v = float(0);
    for (const c of U.cells) {
      const d = length(xz.sub(c.xy)).div(c.z);
      v = max(v, c.w.mul(float(1).sub(smoothstep(0.5, 1, d))));
    }
    return v;
  }
  /** A layer's coverage at world (x, z), 0..1 (cloudField.coverage). */
  function coverage(L, xz, lod = 0, fineShift = null) {
    const c = clamp(noise(L, xz, lod, fineShift).sub(L.thr).div(L.soft), 0, 1).toVar();
    // storm cells only for cb and tcu (a uniform branch)
    If(L.convective.greaterThan(0.5), () => { c.assign(max(c, cellInfluence(xz))); });
    return c;
  }
  /** The vertical profile (cloudField.profileDensity) at height fraction f and coverage c. */
  function profile(L, f, c) {
    const top = max(pow(c, CUMULUS_TOP), 1e-4);
    const cu = smoothstep(0, 0.06, f).mul(float(1).sub(smoothstep(top.mul(0.7), top, f))).mul(smoothstep(0, 0.35, c).mul(1 - CU_EDGE).add(CU_EDGE));
    const half = max(pow(c, 0.8).mul(0.5), 1e-4);
    const st = float(1).sub(smoothstep(half.mul(0.6), half, abs(f.sub(0.5)))).mul(c.mul(0.5).add(0.5));
    const ci = c.mul(float(1).sub(smoothstep(0.35, 0.5, abs(f.sub(0.5)))));
    const d = select(L.kind.lessThan(0.5), cu, select(L.kind.lessThan(1.5), st, ci));
    return select(c.greaterThan(0).and(f.greaterThanEqual(0)).and(f.lessThanEqual(1)), d, float(0));
  }
  /** The column integral of the profile (cloudField.columnFit): the layer's analytic thickness, 0..1. */
  function columnFit(L, c) {
    const x = pow(clamp(c, 0, 1), FIT_POW);
    return max(x.mul(L.fit.x.add(x.mul(L.fit.y.add(x.mul(L.fit.z.add(x.mul(L.fit.w))))))), 0);
  }

  /** Henyey-Greenstein. */
  const hg = (nu, g) => float((1 - g * g) / (4 * Math.PI)).div(pow(max(float(1 + g * g).sub(nu.mul(2 * g)), 1e-4), 1.5));
  /** The two-lobe phase function: forward 0.8, back -0.3, mixed 4 to 1. */
  const phase = (nu) => hg(nu, 0.8).mul(0.8).add(hg(nu, -0.3).mul(0.2));
  /** Two-stream total transmission of a beam (light.js totalTransmission), conservative, g 0.85. */
  const totalT = (tau, mu) => {
    const t = tau.mul(0.15), m = max(mu, 0.02);
    return min(m.mul(0.75).add(0.5).add(float(0.5).sub(m.mul(0.75)).mul(exp(t.negate().div(m)))).div(t.mul(0.75).add(1)), 1);
  };

  return { U, noise, coverage, profile, columnFit, cellInfluence, phase, hg, totalT, PROFILES };
}

export { LAYER_FIELDS };
void vec3; void vec4;
