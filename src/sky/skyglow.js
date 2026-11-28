// Sky glow in the app (plan 01, sections 5.4 and 7.8; task T4.6): the city's light scattered by the atmosphere, from
// the night-lights grid and the light registry, drawn in the sky (the dome) and the haze in front of everything.
//
// Where the work happens (phase 4, recorded in the plan): the fluence volume and the camera's two tables are built on
// the CPU, in a worker (src/sky/skyglow.worker.js, with the model in src/sky/skyglow.cpu.js), not in GPU passes. The
// same numbers then serve the GPU and the CPU twin exactly (the readout, the toast, the tests), both backends and
// software rendering get the same light, and no pass can run for seconds on SwiftShader. The GPU reads three small
// textures:
//   sky   64 x 48: the artificial luminance toward each direction from the camera (street lamps, the rest, the
//         registry's buildings in r, g, b), added to the sky's dome through the atmosphere's named entry point
//   haze  32 x 32 x 16 distances (an atlas): the same light gathered up to each distance, added in front of surfaces
//   fluence  three 3D textures (one per channel: flux xyz, scalar illuminance), for clouds lit from below (T6.5) and
//         anything else that wants the city's light at a point: fluenceNode(posWorld)
// Rebuilt when the sources change (an edit; at most once per 150 ms), the medium changes, or the camera moves more than
// a quarter of the volume's cells there; never per frame, and a drag of the lights-out slider is a multiply.
import { DataTexture, Data3DTexture, RGBAFormat, HalfFloatType, LinearFilter, RepeatWrapping, ClampToEdgeWrapping, Vector3 } from 'three';
import { uniform, renderGroup, texture, texture3D, vec2, vec3, vec4, float, atan, asin, clamp, sqrt, select, min, max, fract, floor, mix, sign, abs, Fn, If } from 'three/tsl';
import { exposure } from '../render/materials/shared.js';
import { colorTemperatureToLinearSrgb, magArcsec2FromCdM2 } from '../core/units.js';
import * as G from './skyglow.cpu.js';
import { createSkyglowEngine } from './skyglow.worker.js';
import { tableTargets } from './skyglowTargets.js';
import { LINEAR_CLAMP, LINEAR_REPEAT } from './nightPlaceholders.js';

const u = (v, name) => uniform(v).setGroup(renderGroup).setName(name);
/** Stored values are times this (mcd/m2, mlux) so faint light keeps its digits in half floats. */
export const STORE_SCALE = 1000;
/** A camera move worth new tables: a quarter of the volume's cell there, at least this (m). */
export const MIN_MOVE_M = 150;
/** Edits reach the volume at most this often (ms). */
export const EDIT_INTERVAL_MS = 150;

const lum1 = (rgb) => { const y = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]; return rgb.map((c) => c / y); };
/** Channel colours (luminance 1): street lamps from the lamp classes, the rest warm white, windows. */
export const REST_KELVIN = 3000, BUILDING_KELVIN = 3200;
export function streetColour(lumens) {
  const s = lumens ? lumens.sodium : 1, l = lumens ? lumens.led + lumens.other : 0;
  const a = colorTemperatureToLinearSrgb(2100), b = colorTemperatureToLinearSrgb(4000);
  return lum1(a.map((x, i) => (s * x + l * b[i]) / Math.max(s + l, 1e-9)));
}

// float -> half (IEEE 754 binary16), round to nearest; enough for these positive, finite values
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
export function toHalf(v) {
  f32[0] = v;
  const x = u32[0];
  const s = (x >>> 16) & 0x8000;
  let e = ((x >>> 23) & 0xff) - 127 + 15;
  let m = x & 0x7fffff;
  if (e >= 31) return s | 0x7bff; // clamp to the largest half
  if (e <= 0) {
    if (e < -10) return s;
    m = (m | 0x800000) >> (1 - e);
    return s | ((m + 0x1000) >> 13);
  }
  return s | (e << 10) | ((m + 0x1000) >> 13);
}
const halves = (src, scale = STORE_SCALE) => { const out = new Uint16Array(src.length); for (let i = 0; i < src.length; i++) out[i] = toHalf(src[i] * scale); return out; };

function dataTexture(w, h, { repeatU = false } = {}) {
  const t = new DataTexture(new Uint16Array(w * h * 4), w, h, RGBAFormat, HalfFloatType);
  t.minFilter = t.magFilter = LinearFilter;
  t.wrapS = repeatU ? RepeatWrapping : ClampToEdgeWrapping;
  t.wrapT = ClampToEdgeWrapping;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}
function volumeTexture(spec) {
  const t = new Data3DTexture(new Uint16Array(spec.n * spec.n * spec.levels * 4), spec.n, spec.n, spec.levels);
  t.format = RGBAFormat; t.type = HalfFloatType;
  t.minFilter = t.magFilter = LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = ClampToEdgeWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

/**
 * @param {{ invalidate: () => void, spec?: object, useWorker?: boolean }} o
 */
export function createSkyglow({ renderer = null, invalidate = () => {}, spec = G.volumeSpec(), useWorker = typeof Worker !== 'undefined', onTables = () => {}, mayAskForFrame = () => true } = {}) {
  const sky = dataTexture(G.SKY_TABLE.az, G.SKY_TABLE.el, { repeatU: true });
  const haze = dataTexture(G.HAZE_TABLE.az * G.HAZE_TABLE.slices, G.HAZE_TABLE.el);
  const vols = [volumeTexture(spec), volumeTexture(spec), volumeTexture(spec)];
  const U = {
    /** per channel: cityFactor x switch-on x (for the rest) the hour-of-night curve */
    weights: u(new Vector3(0, 0, 0), 'glowWeights'),
    colours: [u(new Vector3(...streetColour(null)), 'glowColStreet'), u(new Vector3(...lum1(colorTemperatureToLinearSrgb(REST_KELVIN))), 'glowColRest'),
      u(new Vector3(...lum1(colorTemperatureToLinearSrgb(BUILDING_KELVIN))), 'glowColBuildings')],
    halfM: u(spec.halfM, 'glowHalfM'), topM: u(spec.topM, 'glowTopM'),
    /** 1 while any city light is on: the lookups below are skipped by day (one branch on a uniform, the same for every pixel) */
    on: u(0, 'glowOn'),
  };

  // the camera's tables: marched on the GPU from the exact camera before each frame that moved it (skyglowTables.js),
  // so a moving frame holds the same tables as a settled one; without a renderer (unit tests) the worker's tables
  // the tables' targets and the passes' module come with the night (start()); until then the sky's nodes hold the
  // shared placeholders (src/sky/nightPlaceholders.js: daylight binds no texture of the night's own)
  const useGpu = !!renderer;
  let targets = null;
  let gpu = null, gpuLoading = null;
  const skyTex = texture(useGpu ? LINEAR_REPEAT : sky), hazeTex = texture(useGpu ? LINEAR_CLAMP : haze), volTex = vols.map((t) => texture3D(t));
  /** rgb from the three channels' values `t` (vec3) with the weights and colours, pre-exposed (cd/m2 x exposure). */
  const colour = (t) => U.colours[0].mul(t.x.mul(U.weights.x)).add(U.colours[1].mul(t.y.mul(U.weights.y))).add(U.colours[2].mul(t.z.mul(U.weights.z)))
    .mul(exposure).mul(1 / STORE_SCALE);
  // (atan(0, 0) is undefined in GLSL: a tiny offset keeps the zenith's pixel finite)
  const azimuth = (d) => fract(atan(d.x, d.z.negate().add(1e-7)).div(2 * Math.PI).add(1));

  const nodes = {
    /** The artificial sky toward world direction `dir` (unit vec3 node), pre-exposed rgb. */
    sky({ dir }) {
      return Fn(() => {
        const out = vec3(0).toVar();
        If(U.on.greaterThan(0), () => {
          const el = asin(clamp(dir.y, -1, 1)).mul(180 / Math.PI);
          const hv = G.SKY_TABLE.horizonV, minEl = -G.SKY_TABLE.minElDeg;
          const v = select(el.greaterThanEqual(0), sqrt(clamp(el.div(90), 0, 1)).mul(1 - hv).add(hv), float(1).sub(min(el.negate(), minEl).div(minEl)).mul(hv));
          out.assign(colour(skyTex.sample(vec2(azimuth(dir), v)).level(0).xyz));
        });
        return out;
      })();
    },
    /** The artificial light gathered by the haze between the camera and a surface `dist` metres along `view`. */
    haze({ view, dist }) {
      return Fn(() => {
        const out = vec3(0).toVar();
        If(U.on.greaterThan(0), () => {
          const { az, slices, maxM } = G.HAZE_TABLE;
          const uA = clamp(azimuth(view), 0.5 / az, 1 - 0.5 / az);
          const v = clamp(view.y, -1, 1).mul(0.5).add(0.5);
          const zf = sqrt(min(dist.div(maxM), 1)).mul(slices).sub(1);
          const k0 = clamp(floor(zf), 0, slices - 1), k1 = min(k0.add(1), slices - 1);
          const f = clamp(zf.sub(k0), 0, 1);
          const at = (k) => hazeTex.sample(vec2(k.add(uA).div(slices), v)).level(0).xyz;
          const a = at(k0), b = at(k1);
          const near = clamp(zf.add(1), 0, 1);
          out.assign(colour(select(zf.lessThan(0), a.mul(near), mix(a, b, f))));
        });
        return out;
      })();
    },
    /**
     * The city's light at a world position (section 11.7's fluence, for T6.5's cloud bases): vec4(net flux xyz, scalar
     * illuminance), lux, with the current lights-out factor and switch-on states; zero outside the volume. Not
     * pre-exposed (multiply by env.nodes.exposure for HDR units).
     */
    fluence(posWorld) {
      const w = (x) => sign(x).mul(sqrt(min(abs(x).div(U.halfM), 1))).mul(0.5).add(0.5);
      const uvw = vec3(w(posWorld.x), w(posWorld.z), sqrt(clamp(posWorld.y.div(U.topM), 0, 1)));
      const inside = max(abs(posWorld.x), abs(posWorld.z)).lessThan(U.halfM).and(posWorld.y.greaterThanEqual(0)).and(posWorld.y.lessThan(U.topM));
      const s = volTex[0].sample(uvw).level(0).mul(U.weights.x).add(volTex[1].sample(uvw).level(0).mul(U.weights.y)).add(volTex[2].sample(uvw).level(0).mul(U.weights.z));
      return select(inside, s.mul(1 / STORE_SCALE), vec4(0));
    },
  };

  // ---------------------------------------------------------------- the engine (worker, or in-thread)
  const st = {
    pending: false, started: false, volume: null, volumeVersion: 0, camera: null, sentCamera: null, zenith: [0, 0, 0],
    lastEdit: -Infinity, editTimer: null, medium: null, emission: null, stats: { results: 0, volumeBuilds: 0, tables: 0, ms: null, editsSent: 0 },
    waiters: [],
  };
  let worker = null, engine = null;
  const cache = new Map(); // lattice key -> tables (Map order: oldest first)
  const CACHE_SIZE = 32;
  // each request carries a sequence number; a result answers the last one the engine had taken when it ran, so the
  // sky glow is pending until the result for the latest request is in (the worker coalesces requests, and one sent
  // during a long build is answered by a second result: the first alone must not end the wait)
  let seq = 0;
  const post = (msg) => {
    st.pending = true;
    const m = { ...msg, seq: ++seq };
    if (worker) { worker.postMessage(m); return; }
    engine.take(m);
    const asked = seq;
    setTimeout(() => { const res = engine.run(); onResult({ ...(res || { idle: true }), seq: asked }); }, 0);
  };
  function start() {
    if (st.started) return;
    st.started = true;
    if (useGpu && !targets) { targets = tableTargets(); skyTex.value = targets.skyRT.texture; hazeTex.value = targets.hazeRT.texture; }
    if (useGpu && !gpuLoading) {
      gpuLoading = import('./skyglowTables.js').then((m) => {
        gpu = m.createGpuTables({ renderer, spec, volumes: vols, targets }); glow.gpuTables = gpu;
        // their programs started in a task of their own, before the first frame that draws them (skyglowTables.js prime)
        setTimeout(() => { if (gpu && gpu.prime) gpu.prime(); }, 0);
        if (glow.visible() && mayAskForFrame()) invalidate();
      })
        .catch((e) => console.warn('sky glow tables failed to load', e));
    }
    if (useWorker) {
      try {
        worker = new Worker(new URL('./skyglow.worker.js', import.meta.url), { type: 'module' });
        worker.onmessage = (ev) => onResult(ev.data);
        worker.onerror = (e) => { console.warn('sky glow worker failed; computing on the main thread', e.message); worker = null; engine = createSkyglowEngine(); resend(); };
      } catch { worker = null; }
    }
    if (!worker) engine = createSkyglowEngine();
    resend();
  }
  let lastSetup = null;
  function resend() { if (lastSetup) post({ ...lastSetup, emitters: lastSetup.emitters, camera: st.sentCamera || st.camera || [0, 2, 0] }); }

  function onResult(res) {
    st.pending = res && res.seq !== undefined ? res.seq < seq : false;
    if (!res || res.idle) { flushWaiters(); return; }
    st.stats.results++;
    st.stats.ms = res.ms;
    if (res.phase) G.seedPhaseTable(res.phase.g, res.phase); // made by the worker (the GPU's tables read it)
    if (res.volume) {
      st.volume = res.volume;
      st.volumeVersion = res.volumeVersion;
      st.stats.volumeBuilds++;
      const n = spec.n * spec.n * spec.levels;
      for (let c = 0; c < 3; c++) {
        const data = vols[c].image.data;
        for (let i = 0; i < n; i++) {
          const o = i * G.VOXEL_STRIDE + 4 * c;
          data[i * 4] = toHalf(res.volume[o + 1] * STORE_SCALE);
          data[i * 4 + 1] = toHalf(res.volume[o + 2] * STORE_SCALE);
          data[i * 4 + 2] = toHalf(res.volume[o + 3] * STORE_SCALE);
          data[i * 4 + 3] = toHalf(res.volume[o] * STORE_SCALE);
        }
        vols[c].needsUpdate = true;
      }
    }
    // (the twin's sky table is the shown entry's, set in applyTables below. Set here from every result, a result for a
    // place already left, a view card's viewpoint, became the table the stars take their draw bound from: 31 to 855
    // stars more or fewer in the main view, by which answer landed last; perf.budgets.spec.js lv-aerial-night read
    // three triangle counts in eight runs, 28 November 2026)
    if (res.volume) cache.clear(); // tables made with the old volume are void
    const entry = { sky: res.sky, skyHalf: halves(res.sky), hazeHalf: halves(res.haze), camera: res.camera, zenith: res.zenith, version: res.volumeVersion };
    const key = res.camera.join(','); // the lattice point it was asked for (prepare's key)
    cache.set(key, entry);
    if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
    st.stats.tables++;
    // shown if it is for where the camera now is (a result for a place already left is kept for a return)
    if (!st.wanted || st.wanted === key) applyTables(entry);
    // a result lands at any moment; a frame it asked for in the middle of another mode's settling (Drive's camera
    // easing into a pose) changed what that mode drew (mayAskForFrame says when not to; that mode's settle draws it)
    if ((!useGpu || res.volume) && glow.visible() && mayAskForFrame()) invalidate();
    flushWaiters();
  }
  /** Put a set of tables on the GPU (sky, haze) and in the CPU twin's place. */
  function applyTables(entry) {
    st.skyTable = entry.sky;
    if (useGpu) { st.camera = entry.camera; st.zenith = entry.zenith; st.twinShown = entry.camera.join(','); return; } // the CPU twin's (the GPU marches its own)
    sky.image.data.set(entry.skyHalf);
    sky.needsUpdate = true;
    haze.image.data.set(entry.hazeHalf);
    haze.needsUpdate = true;
    st.camera = entry.camera;
    st.zenith = entry.zenith;
    st.shown = entry.camera.join(',');
    onTables();
  }
  /**
   * The camera's place on a lattice (a quarter of the volume's cell there, at least MIN_MOVE_M): tables are made for
   * the lattice point and kept per point, so a camera that comes back to a place draws the same pixels (Drive's
   * seek-away-and-back checks; determinism, section 8.2) and no table is made twice.
   */
  function latticePoint(p) {
    const step = moveThreshold(p);
    const q = (v) => Math.round(v / step) * step;
    return [q(p[0]), Math.max(1, Math.round(p[1] / Math.max(step / 4, 25)) * Math.max(step / 4, 25)), q(p[2])];
  }

  function flushWaiters() { if (!st.pending) st.waiters.splice(0).forEach((fn) => fn()); }

  const weightsArr = [0, 0, 0];
  const glow = {
    nodes, uniforms: U, textures: { sky, haze, volumes: vols }, spec,
    /** the GPU's tables (skyglowTables.js; null without a renderer): tests read them back */
    gpuTables: null,
    get stats() { return { ...st.stats, pending: st.pending, started: st.started, volumeVersion: st.volumeVersion, camera: st.camera && st.camera.slice() }; },
    /** Whether a result has landed: until then the textures are black and the glow shows nothing. */
    get landed() { return st.stats.tables > 0; },
    /** Whether any city light is on (the textures matter). */
    visible: () => U.weights.value.x + U.weights.value.y + U.weights.value.z > 1e-6,
    /**
     * The sources and the medium: `emission` (skyglow.cpu.js buildEmission), `emitters` (the registry's facade
     * emitters), `medium` (glowMedium), `gamma`, `streetLumens` ({ sodium, led, other } totals, for the colour).
     * Starts the engine the first time the lights are on (setWeights).
     */
    setSources({ emission, emitters = [], medium, gamma = 0, streetLumens = null }) {
      if (streetLumens) U.colours[0].value.set(...streetColour(streetLumens));
      st.medium = medium; st.emission = emission;
      lastSetup = { spec, emission, emitters: emitters.map(pack), medium, gamma };
      if (st.started) post({ ...lastSetup, ...(st.wantedPoint ? { camera: st.wantedPoint } : {}) });
    },
    setMedium(medium, gamma) {
      if (!lastSetup) return;
      lastSetup.medium = medium; st.medium = medium;
      if (gamma !== undefined) lastSetup.gamma = gamma;
      if (st.started) post({ medium, gamma: lastSetup.gamma, ...(st.wantedPoint ? { camera: st.wantedPoint } : {}) });
    },
    /** The registry's emitters changed (hide, move, undo): at most one update per EDIT_INTERVAL_MS. */
    setEmitters(emitters) {
      if (!lastSetup) return;
      lastSetup.emitters = emitters.map(pack);
      if (!st.started) return;
      // (with the camera's lattice point: the tables made with the new volume are for where the camera is now)
      const send = () => { st.editTimer = null; st.lastEdit = performance.now(); st.stats.editsSent++; post({ emitters: lastSetup.emitters, ...(st.wantedPoint ? { camera: st.wantedPoint } : {}) }); };
      const wait = EDIT_INTERVAL_MS - (performance.now() - st.lastEdit);
      if (st.editTimer) return; // the pending send will carry the latest list
      if (wait <= 0) send(); else st.editTimer = setTimeout(send, wait);
      st.pending = true;
    },
    /** Per frame: the channel weights (street, rest, buildings). Starts the engine once any is on. */
    setWeights(street, rest, buildings) {
      weightsArr[0] = street; weightsArr[1] = rest; weightsArr[2] = buildings;
      U.weights.value.set(street, rest, buildings);
      U.on.value = street + rest + buildings > 1e-6 ? 1 : 0;
      if (!st.started && lastSetup && street + rest + buildings > 1e-6) start();
    },
    get weights() { return weightsArr.slice(); },
    /** Changes whenever the haze's light does: the tables shown, the weights (the exposure is in the froxels' own key). */
    // [atmosphere-2, shared edit] with every weight 0 (by day) the haze holds no artificial light and nothing about it can
    // change: the key stays put, so the volume arriving from its worker after the scene settled no longer rebuilt the
    // aerial-perspective volume once for nothing (the one-triangle pass in one plain frame of a still day scene)
    key: () => (weightsArr.every((w) => !(w > 0)) ? 'dark' : `${st.shown || ''}|${st.volumeVersion}|${weightsArr.map((w) => w.toPrecision(4)).join(',')}`),
    /** Before a camera draws: the tables of the lattice point it is at (cached, or asked of the worker). */
    prepare(camera) {
      // by day (no weight on any channel) neither the GPU's tables nor the twin's are made: nothing would show them
      if (!st.started || !lastSetup || !glow.visible()) return;
      const p = camera.getWorldPosition ? camera.getWorldPosition(tmpV) : camera;
      st.camPos = [p.x, Math.max(p.y, 1), p.z];
      if (gpu) {
        if (gpu.update(st.camPos, st.medium, st.volume ? st.volumeVersion : 0)) { st.shown = st.camPos.join(','); st.stats.gpuTables = gpu.passes; onTables(); }
        // skipped while their pipelines compiled: another frame draws them (demand stays up until it has)
        else if (gpu.skipped && mayAskForFrame()) invalidate();
      }
      const cam = latticePoint([p.x, Math.max(p.y, 1), p.z]);
      const key = cam.join(',');
      if (key === st.wanted) return;
      st.wanted = key; st.wantedPoint = cam;
      const hit = cache.get(key);
      if (hit) { if ((useGpu ? st.twinShown : st.shown) !== key) applyTables(hit); return; } // (prepare runs inside a frame: it draws them)
      st.sentCamera = cam;
      post({ camera: cam });
    },
    /** Wait until no rebuild is pending (tests, loop.settle). */
    settled() {
      const done = new Promise((resolve) => { if (!st.pending && !st.editTimer) resolve(); else st.waiters.push(resolve); });
      return gpuLoading ? Promise.all([done, gpuLoading]).then(() => {}) : done;
    },
    demand: () => ((st.pending || st.editTimer || (gpu && gpu.skipped)) && glow.visible() ? 'ambient' : 'idle'),
    get pending() { return st.pending || !!st.editTimer || !!(gpuLoading && !gpu) || !!(gpu && gpu.skipped); },
    start,

    // ---------------------------------------------------------------- the CPU twin (section 5.4)
    /** Artificial luminance (cd/m2, current weights) from `pos` toward `dir`: { cdM2, channels }. Null before the first volume. */
    luminance(pos, dir, w = weightsArr) {
      if (!st.volume) return null;
      const L = G.marchRay(st.volume, spec, st.medium, [pos.x ?? pos[0], Math.max(pos.y ?? pos[1], 1), pos.z ?? pos[2]], [dir.x ?? dir[0], dir.y ?? dir[1], dir.z ?? dir[2]], new Float64Array(3));
      return { cdM2: G.combine(L, w), channels: [L[0], L[1], L[2]] };
    },
    /** The artificial zenith at `pos` (default: the camera the tables were made for): { cdM2, magArcsec2, channels }. */
    zenith(pos = null, w = weightsArr) {
      const at = pos || (useGpu ? st.camPos : null);
      const ch = at ? glow.luminance(at, [0, 1, 0], [1, 1, 1])?.channels : st.zenith;
      if (!ch) return null;
      const cdM2 = G.combine(ch, w);
      return { cdM2, magArcsec2: cdM2 > 0 ? magArcsec2FromCdM2(cdM2) : Infinity, channels: ch.slice() };
    },
    /** The artificial luminance (cd/m2, current weights) toward world direction `d` from the tables' camera. */
    tableLuminance(d, w = weightsArr) {
      if (!st.skyTable) return 0;
      return G.combine(G.readSkyTable(st.skyTable, [d.x ?? d[0], d.y ?? d[1], d.z ?? d[2]]), w);
    },
    /**
     * The darkest artificial sky above the horizon (cd/m2, current weights) in the twin's table, or 0 before one: a bound
     * for the stars' draw range (the twin's table is for a lattice point near the camera; callers take a margin).
     */
    darkestSky(w = weightsArr) {
      if (!st.skyTable) return 0;
      const key = `${st.twinShown || st.shown}|${w.join(',')}`;
      if (key === st.darkKey) return st.darkVal;
      const { az, el } = G.SKY_TABLE, t = st.skyTable;
      let m = Infinity;
      for (let iv = 0; iv < el; iv++) {
        if (G.vToElevation((iv + 0.5) / el) < 0) continue;
        for (let iu = 0; iu < az; iu++) { const o = (iv * az + iu) * 4; m = Math.min(m, t[o] * w[0] + t[o + 1] * w[1] + t[o + 2] * w[2]); }
      }
      st.darkKey = key; st.darkVal = Number.isFinite(m) ? m : 0;
      return st.darkVal;
    },
    /** The city's light at a point: { E (lux), F [x, y, z] }, current weights. */
    fluence(pos, w = weightsArr) { return st.volume ? G.fluenceAt(st.volume, spec, pos.x ?? pos[0], pos.y ?? pos[1], pos.z ?? pos[2], w) : null; },
    /**
     * The zenith luminance (cd/m2, all channels at full) the given facade emitters alone put over `pos`: a direct
     * march over their light, for the toast's "sky glow overhead" (the model is linear in emission).
     */
    emittersZenith(emitters, pos) {
      if (!st.medium || !emitters.length) return 0;
      return emitterZenith(emitters, pos, st.medium, lastSetup ? lastSetup.gamma : 0);
    },
    dispose() { if (worker) worker.terminate(); if (gpu) gpu.dispose(); sky.dispose(); haze.dispose(); vols.forEach((t) => t.dispose()); },
  };
  const tmpV = new Vector3();
  /** A quarter of the volume's cell at that point, at least MIN_MOVE_M. */
  function moveThreshold(p) {
    const r = Math.max(Math.abs(p[0]), Math.abs(p[2]));
    const uu = Math.sqrt(Math.min(r / spec.halfM, 1));
    const cell = 2 * spec.halfM * Math.max(uu, 1 / spec.n) * (2 / spec.n);
    return Math.max(MIN_MOVE_M, cell / 4);
  }
  return glow;
}

const pack = (e) => ({ id: e.id, position: e.position.slice(), intensityCd: e.intensityCd, upCd: e.upCd || 0 });

/** The zenith luminance (cd/m2) a set of facade emitters puts over `pos` (direct single scattering, as the volume). */
export function emitterZenith(emitters, pos, medium, gamma = 0, samples = 96, topM = 20000) {
  const p = [pos.x ?? pos[0], Math.max(pos.y ?? pos[1], 1), pos.z ?? pos[2]];
  let L = 0, tauV = 0, prevH = p[1];
  const f = new Float64Array(12), out = new Float64Array(3);
  for (let s = 0; s < samples; s++) {
    const a = s / samples, b = (s + 1) / samples;
    const h0 = p[1] + (topM - p[1]) * a * a, h1 = p[1] + (topM - p[1]) * b * b;
    const h = 0.5 * (h0 + h1), dt = h1 - h0;
    tauV += G.slantDepth(medium, prevH, h, h - prevH);
    prevH = h;
    f.fill(0);
    // buildings channel only
    const acc = new Float64Array(4);
    for (const e of emitters) addEmitterAt(acc, e, p[0], h, p[2], medium, gamma);
    f[8] = acc[0]; f[9] = acc[1]; f[10] = acc[2]; f[11] = acc[3];
    G._inscatter(f, h, 0, 1, 0, medium, out);
    L += out[2] * Math.exp(-tauV) * dt;
  }
  return L;
}
function addEmitterAt(acc, e, px, h, pz, m, gamma) { G._addEmitter(acc, 0, e.intensityCd, e.upCd || 0, e.position[0], Math.max(e.position[1], 0), e.position[2], px, h, pz, m, gamma, 1); }
