// The camera's sky-glow tables on the GPU (plan 01, T4.6; the second pass's fix for brightness lagging the camera).
//
// The sky table (64 x 48 directions) and the haze table (32 x 32 directions x 16 distances) are marched through the
// fluence volume from the camera's exact position, in two small fragment passes drawn before any frame whose camera
// moved, so a frame drawn while the camera moves holds the same tables as one drawn after it has stopped. Built in a
// worker and kept per lattice point they arrived late: frames in motion showed the last point's tables, 3 to 7 %
// darker. The march is skyglow.cpu.js's marchRay step for step (the same extent, the same 48 quadratically spaced
// samples, the same optical depth, the same lobe-convolved phase tables, the haze's partial last step); the volume is
// the half-float copy the GPU already holds, so GPU and CPU agree to its precision (tests/e2e/night.spec.js).
import { RenderTarget, QuadMesh, MeshBasicNodeMaterial } from 'three/webgpu';
import { DataTexture, RGBAFormat, HalfFloatType, LinearFilter, RepeatWrapping, ClampToEdgeWrapping, Vector3 } from 'three';
import {
  Fn, uniform, texture, texture3D, uv, vec2, vec3, vec4, float, int, sqrt, sin, cos, asin, exp, abs, max, min, clamp, select,
  length, dot, Loop, If, Break, floor,
} from 'three/tsl';
import * as G from './skyglow.cpu.js';
import { tableTargets } from './skyglowTargets.js';
import { EFFECTIVE_RADIUS } from '../core/earth.js';

const PT_G = 17, PT_MU = 33; // skyglow.cpu.js phaseTable's layout
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
/** float -> half bits (positive, finite values; as skyglow.js toHalf) */
function toHalfBits(v) {
  f32[0] = v;
  const x = u32[0], s = (x >>> 16) & 0x8000;
  let e = ((x >>> 23) & 0xff) - 127 + 15, m = x & 0x7fffff;
  if (e >= 31) return s | 0x7bff;
  if (e <= 0) { if (e < -10) return s; m = (m | 0x800000) >> (1 - e); return s | ((m + 0x1000) >> 13); }
  return s | (e << 10) | ((m + 0x1000) >> 13);
}

/**
 * @param {{ renderer: object, spec: object, volumes: object[] }} o  volumes: the three Data3DTextures (street, rest,
 *   buildings), rgba = net flux xyz, scalar illuminance, times STORE_SCALE
 */
export function createGpuTables({ renderer, spec, volumes, targets = tableTargets() }) {
  const { az: HA, el: HE, slices: HS, maxM: HMAX } = G.HAZE_TABLE;
  const { skyRT, hazeRT } = targets;
  void HE;

  const phaseTex = new DataTexture(new Uint16Array(PT_MU * PT_G * 4), PT_MU, PT_G, RGBAFormat, HalfFloatType);
  phaseTex.minFilter = phaseTex.magFilter = LinearFilter;
  phaseTex.wrapS = phaseTex.wrapT = ClampToEdgeWrapping;
  phaseTex.generateMipmaps = false;
  phaseTex.needsUpdate = true;

  const U = {
    cam: uniform(new Vector3()),
    ray: uniform(0), rayBase: uniform(1), rayH: uniform(8000),
    mieSca: uniform(0), mieExt: uniform(0), mieH: uniform(1200),
    // the aerosol layer's top and fade (m; a top far above anything when there is none) and where optical depths end it
    mieTop: uniform(1e9), mieFade: uniform(1000), mieEdge: uniform(1e9),
    bgSca: uniform(0), bgExt: uniform(0), bgH: uniform(1000),
  };
  const volTex = volumes.map((t) => texture3D(t));
  const phase = texture(phaseTex);
  const halfM = spec.halfM, topM = spec.topM, R = EFFECTIVE_RADIUS;

  // e^(-dh/H) averaged over a segment (skyglow.cpu.js layerMean)
  const layerMean = (dh, H) => {
    const x = dh.div(H);
    return select(abs(x).lessThan(1e-4), float(1).sub(x.mul(0.5)), float(1).sub(exp(x.negate())).div(x));
  };
  // optical depth of a straight segment from height h0 to h1 (slantDepth)
  const slant = (h0, h1, len) => {
    const lo = max(min(h0, h1), 0), dh = abs(h1.sub(h0));
    // the aerosol layer up to its edge only (skyglow.cpu.js slantDepth)
    const top = min(lo.add(dh), U.mieEdge), share = select(dh.greaterThan(0), top.sub(lo).div(max(dh, 1e-9)), float(1));
    const mie = select(lo.lessThan(U.mieEdge), U.mieExt.mul(exp(lo.negate().div(U.mieH))).mul(layerMean(max(top.sub(lo), 0), U.mieH)).mul(share), float(0));
    return len.mul(U.ray.mul(U.rayBase).mul(exp(lo.negate().div(U.rayH))).mul(layerMean(dh, U.rayH))
      .add(mie)
      .add(U.bgExt.mul(exp(lo.negate().div(U.bgH))).mul(layerMean(dh, U.bgH))));
  };
  // the aerosol layer's density (skyglow.cpu.js mieDensity)
  const mieDensity = (h) => {
    const t = clamp(h.sub(U.mieTop.sub(U.mieFade)).div(U.mieFade), 0, 1), f = float(1).sub(t.mul(t).mul(float(3).sub(t.mul(2))));
    return exp(min(h, U.mieTop).negate().div(U.mieH)).mul(f).mul(f);
  };
  // the volume at a point (sampleVolume: clamp-to-edge trilinear at the warped coordinates, zero outside the box)
  const warp = (x) => x.sign().mul(sqrt(min(abs(x).div(halfM), 1))).mul(0.5).add(0.5);
  const sampleAt = (x, h, z, c) => {
    const uvw = vec3(warp(x), warp(z), sqrt(clamp(h.div(topM), 0, 1)));
    const inside = max(abs(x), abs(z)).lessThanEqual(halfM).and(h.lessThanEqual(topM));
    return select(inside, volTex[c].sample(uvw).level(0), vec4(0));
  };
  // light scattered toward -v per metre at height h, per channel (inscatter, with phaseTable's bilinear lookup)
  const inscatter = (x, h, z, v) => {
    const ray = U.ray.mul(U.rayBase).mul(exp(h.negate().div(U.rayH)));
    const mie = U.mieSca.mul(mieDensity(h)).add(U.bgSca.mul(exp(h.negate().div(U.bgH))));
    const ch = [0, 1, 2].map((c) => {
      const f = sampleAt(x, h, z, c);
      const E = f.w, Fl = length(f.xyz);
      const mu = select(Fl.greaterThan(0), dot(f.xyz, v).negate().div(max(Fl, 1e-30)), float(0));
      const gIn = clamp(Fl.div(max(E, 1e-30)), 0, 1);
      const fa = gIn.mul(PT_G - 1), fb = clamp(mu, -1, 1).add(1).mul(0.5 * (PT_MU - 1));
      const p = phase.sample(vec2(fb.add(0.5).div(PT_MU), fa.add(0.5).div(PT_G))).level(0);
      return select(E.greaterThan(0), E.mul(ray.mul(p.x).add(mie.mul(p.y))), float(0));
    });
    return vec3(ch[0], ch[1], ch[2]);
  };

  /** March from the camera along unit `v` up to `maxM`: the luminance (x STORE_SCALE), or up to `stopM` if given. */
  const march = (v, maxM, stopM = null) => {
    const p = U.cam;
    const out = vec3(0).toVar(), result = vec3(0).toVar(), reached = float(0).toVar();
    // rayExtent: the box's sides, the curved top, the curved ground
    const t0 = float(0).toVar(), t1 = float(maxM).toVar(), ok = float(1).toVar();
    for (const a of ['x', 'z']) {
      const va = v[a], pa = p[a];
      If(abs(va).lessThan(1e-12), () => { If(pa.lessThan(-halfM).or(pa.greaterThan(halfM)), () => { ok.assign(0); }); }).Else(() => {
        const ta = float(-halfM).sub(pa).div(va), tb = float(halfM).sub(pa).div(va);
        t0.assign(max(t0, min(ta, tb))); t1.assign(min(t1, max(ta, tb)));
      });
    }
    const k = float(1).sub(v.y.mul(v.y)).div(2 * R);
    const hAt = (t) => p.y.add(t.mul(v.y)).sub(t.mul(t).mul(k));
    If(p.y.greaterThanEqual(topM).and(v.y.greaterThanEqual(0)).and(hAt(t0).greaterThanEqual(topM)), () => { ok.assign(0); });
    const disc = v.y.mul(v.y).sub(k.mul(4).mul(float(topM).sub(p.y)));
    If(disc.greaterThanEqual(0).and(k.greaterThan(0)), () => {
      const tTop = v.y.sub(sqrt(disc)).div(k.mul(2));
      If(tTop.greaterThan(t0).and(p.y.lessThan(topM)), () => { t1.assign(min(t1, tTop)); });
    }).ElseIf(k.equal(0).and(v.y.greaterThan(0)), () => { t1.assign(min(t1, float(topM).sub(p.y).div(v.y))); });
    const disc0 = v.y.mul(v.y).add(k.mul(4).mul(p.y));
    If(k.greaterThan(0), () => {
      const tg = v.y.add(sqrt(max(disc0, 0))).div(k.mul(2));
      If(tg.greaterThan(0), () => { t1.assign(min(t1, tg)); });
    }).ElseIf(v.y.lessThan(0), () => { t1.assign(min(t1, p.y.negate().div(v.y))); });
    If(t1.lessThanEqual(t0), () => { ok.assign(0); });

    If(ok.greaterThan(0), () => {
      const span = t1.sub(t0);
      const h0 = max(hAt(t0), 0);
      const tau = select(t0.greaterThan(0), slant(max(p.y, 0), h0, t0), float(0)).toVar();
      const prevT = t0.toVar(), prevH = h0.toVar();
      const N = G.MARCH_SAMPLES;
      Loop({ start: int(0), end: int(N) }, ({ i }) => {
        const a = float(i).div(N), b = float(i).add(1).div(N);
        const ta = t0.add(span.mul(a).mul(a)), tb = t0.add(span.mul(b).mul(b));
        const t = ta.add(tb).mul(0.5), dt = tb.sub(ta);
        const x = p.x.add(v.x.mul(t)), z = p.z.add(v.z.mul(t));
        const h = max(hAt(t), 0);
        tau.addAssign(slant(prevH, h, t.sub(prevT)));
        prevT.assign(t); prevH.assign(h);
        const S = inscatter(x, h, z, v).mul(exp(tau.negate())).mul(dt);
        if (stopM) {
          If(stopM.lessThan(tb), () => {
            const frac = clamp(stopM.sub(ta).div(dt), 0, 1);
            result.assign(out.add(S.mul(frac)));
            reached.assign(1);
            Break();
          });
        }
        out.addAssign(S);
      });
    });
    return stopM ? select(reached.greaterThan(0), result, out) : out;
  };

  const azDir = (u, elRad) => vec3(sin(u.mul(2 * Math.PI)).mul(cos(elRad)), sin(elRad), cos(u.mul(2 * Math.PI)).negate().mul(cos(elRad)));
  const skyMaterial = new MeshBasicNodeMaterial();
  skyMaterial.fragmentNode = Fn(() => {
    const q = uv();
    const hv = G.SKY_TABLE.horizonV, minEl = -G.SKY_TABLE.minElDeg;
    // vToElevation, in degrees
    const t = q.y;
    const elDeg = select(t.greaterThanEqual(hv), t.sub(hv).div(1 - hv).pow(2).mul(90), t.div(hv).sub(1).mul(minEl));
    return vec4(march(azDir(q.x, elDeg.mul(Math.PI / 180)), 400000), 1);
  })();
  const hazeMaterial = new MeshBasicNodeMaterial();
  hazeMaterial.fragmentNode = Fn(() => {
    const q = uv();
    const X = q.x.mul(HA * HS);
    const kSlice = floor(X.div(HA));
    const u = X.sub(kSlice.mul(HA)).div(HA);
    const sinE = q.y.mul(2).sub(1);
    const stop = kSlice.add(1).div(HS).pow(2).mul(HMAX);
    return vec4(march(azDir(u, asin(clamp(sinE, -1, 1))), HMAX, stop), 1);
  })();
  const skyQuad = new QuadMesh(skyMaterial), hazeQuad = new QuadMesh(hazeMaterial);

  let lastKey = '', phaseG = NaN;
  // the two passes' programs, started without blocking the first time the tables are drawn (the technique of
  // src/render/warmup.js and the stars'): built in that frame they took it 30 to 36 ms each on the WebGL2 backend (the
  // night's eighth pass). Not in a frame another part has hooked (the clouds', the stars'): the next one
  let built = false, building = null;
  function prime() {
    const P = renderer._pipelines;
    if (!P || !P.getForRender) { built = true; return true; }
    if (building) return false;
    const plain = Object.getPrototypeOf(P).updateForRender;
    if (P.updateForRender !== plain) return false;
    const promises = [], prev = renderer.getRenderTarget();
    P.updateForRender = (renderObject) => P.getForRender(renderObject, promises);
    try {
      renderer.setRenderTarget(skyRT); skyQuad.render(renderer);
      renderer.setRenderTarget(hazeRT); hazeQuad.render(renderer);
    } finally { P.updateForRender = plain; renderer.setRenderTarget(prev); }
    building = Promise.all(promises).then(() => { built = true; building = null; });
    return false;
  }
  const tables = {
    skyTexture: skyRT.texture,
    hazeTexture: hazeRT.texture,
    /** the targets (tests read them back) */
    skyRT, hazeRT,
    passes: 0,
    /** the last update's passes were skipped (their pipelines were compiling): drawn again at the next frame */
    skipped: false,
    /** Draw both tables for camera position `p` ([x, y, z]) if it, the volume or the medium changed. True if drawn. */
    update(p, medium, volumeVersion) {
      if (!medium || !volumeVersion) return false;
      const key = `${p[0]},${p[1]},${p[2]}|${volumeVersion}|${medium.ray},${medium.mieSca},${medium.mieExt},${medium.mieH},${medium.mieTop},${medium.bgSca},${medium.g}`;
      if (key === lastKey) return false;
      if (medium.g !== phaseG) {
        // the phase table comes from the sky glow's worker with its first result for this medium (G.seedPhaseTable):
        // made here it took the frame that first drew the tables 40 to 85 ms (the night's eighth pass). Until it is in,
        // a first table waits (skipped: drawn at a later frame); a new medium's waits with the last tables shown
        if (!G.hasPhaseTable(medium.g) && typeof Worker !== 'undefined') { tables.skipped = true; return false; }
        phaseG = medium.g;
        const pt = G.phaseTable(medium.g), d = phaseTex.image.data;
        for (let a = 0; a < PT_G; a++) for (let b = 0; b < PT_MU; b++) {
          const o = (a * PT_MU + b) * 4;
          d[o] = toHalfBits(pt.ray[a * PT_MU + b]); d[o + 1] = toHalfBits(pt.mie[a * PT_MU + b]); d[o + 3] = toHalfBits(1);
        }
        phaseTex.needsUpdate = true;
      }
      U.cam.value.set(p[0], Math.max(p[1], 1), p[2]);
      U.ray.value = medium.ray; U.rayBase.value = medium.rayBase; U.rayH.value = medium.rayH;
      U.mieSca.value = medium.mieSca; U.mieExt.value = medium.mieExt; U.mieH.value = medium.mieH;
      const finiteTop = Number.isFinite(medium.mieTop);
      U.mieTop.value = finiteTop ? medium.mieTop : 1e9; U.mieFade.value = medium.mieFade || 1000;
      U.mieEdge.value = finiteTop ? medium.mieTop - (medium.mieFade || 1000) / 2 : 1e9;
      U.bgSca.value = medium.bgSca; U.bgExt.value = medium.bgExt; U.bgH.value = medium.bgH;
      const prev = renderer.getRenderTarget();
      // a pass whose pipeline three is still creating is skipped, though render() returns as if drawn (plan 01's S15):
      // the key is kept only once both made a draw call, else the tables are drawn again at the next frame (an empty
      // table kept under its key left the dome and the haze without the city's glow until the camera moved: High in
      // the rain preset at night, 0.00006 against 0.78 cd/m2 three degrees up)
      if (!built && !prime()) { tables.skipped = true; return false; }
      const before = renderer.info.render.drawCalls;
      renderer.setRenderTarget(skyRT); skyQuad.render(renderer);
      renderer.setRenderTarget(hazeRT); hazeQuad.render(renderer);
      renderer.setRenderTarget(prev);
      tables.skipped = renderer.info.render.drawCalls - before < 2;
      if (tables.skipped) return false;
      lastKey = key;
      tables.passes++;
      return true;
    },
    /**
     * Start the passes' programs now, outside any frame (their node graphs are built here, synchronously: 50 to 60 ms
     * that the first night frame paid on top of its render; the night's eighth pass). False if they could not start.
     */
    prime: () => built || !!building || prime(),
    dispose() { skyRT.dispose(); hazeRT.dispose(); phaseTex.dispose(); skyMaterial.dispose(); hazeMaterial.dispose(); },
  };
  return tables;
}
