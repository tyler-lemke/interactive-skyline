// The clouds in the app (plan 01, phase 6): loaded the first time the weather has cloud (src/weather/clouds/index.js),
// so a clear sky never loads, compiles or allocates any of it (the orchestrator's decision C1).
//
// Each frame (step 43, before the look): the cloud field at the clock's time (cloudField.js), its summary to the sky's
// light (the key light's mean transmission, the overcast sky's ambient light and the exposure prior: src/sky/lighting.js),
// the layers' uniforms, the fade. Before each draw (pipeline.prepare, for the camera that draws): the camera-relative
// uniforms, the cloud shadow map if anything it depends on moved, which meshes show.
//
// The first cloudy frame does not wait: the renderer's programs are compiled asynchronously for the scene pass's
// target (renderer.compileAsync, the WebGL2 backend's parallel linking), the weather maps are made in a worker, and the
// clouds then fade in over a second and a half. With the clock paused nothing moves and nothing asks for a frame;
// while it plays, drifting cloud asks for frames at the slowest tier that keeps its motion continuous (demand()).
import { Vector3, Data3DTexture, RedFormat, UnsignedByteType, RepeatWrapping, LinearFilter } from 'three';
import { texture3D } from 'three/tsl';
import { detailNoise3D } from './noise.js';
import { EFFECTIVE_RADIUS } from '../../core/earth.js';
import { createCloudField, createAdvection, weatherMaps, MAP_SIZE, DEFAULT_CLOUD_SEED } from '../cloudField.js';
import { createCloudNodes, layerState, fillLayerState, mapTexture } from './nodes.js';
import { createCloudShadowMap } from './shadowMap.js';
import { createShells, capDistance } from './shells.js';
/** Low's in-cloud fog at a layer's base, as a share of the overcast zenith's luminance (the light under the deck). */
const FOG_BASE_SHARE = 0.3;
import { createSlabs, SLAB_HIT_STEPS } from './slabs.js';
import { createRainField } from '../rain/field.js'; // phase 7
import { createRainShafts } from '../rain/shafts.js'; // phase 7
import { rainFallSpeedMs } from '../precipitation.js'; // phase 7
import { createStreaks, createStreakLayers, densityFor, flashLux } from '../rain/streaks.js'; // phase 7
import { envelope, glowEnvelope } from '../lightning.js'; // phase 7
import { createBolts } from '../rain/bolt.js'; // phase 7
import { cityLightNode, cityLuxCpu, cityRadianceNode } from './cityLight.js';
import { exposure } from '../../render/materials/shared.js'; // phase 7
import { createShafts } from './shafts.js';

/** Fade in and out over this long (wall time). */
export const FADE_MS = 1500;
/** Optical depth per metre above which a point counts as inside cloud (env.at().inCloud): visibility under 1.3 km. */
export const IN_CLOUD_PER_M = 0.003;

const seedFromSearch = () => {
  try { const v = new URLSearchParams(location.search).get('seed'); return v !== null && Number.isFinite(Number(v)) ? Number(v) : null; } catch { return null; }
};

/** Weather maps from the worker (or made here where workers cannot be). Resolves with the maps object. */
function mapsFor(seed, detail = 0) {
  return new Promise((resolve) => {
    let worker;
    const here = () => (detail ? { data: detailNoise3D(detail, seed) } : weatherMaps(seed));
    try { worker = new Worker(new URL('./mapWorker.js', import.meta.url), { type: 'module' }); } catch { resolve(here()); return; }
    worker.onmessage = (e) => { worker.terminate(); resolve(e.data); };
    worker.onerror = () => { worker.terminate(); resolve(here()); };
    worker.postMessage({ seed, N: MAP_SIZE, detail });
  });
}
/** The Ultra renderer's 3D detail noise texture (64 cubed, repeating). */
async function detailTexture(seed) {
  const N = 64;
  const { data } = await mapsFor(seed, N);
  const t = new Data3DTexture(data, N, N, N);
  t.format = RedFormat; t.type = UnsignedByteType;
  t.wrapS = t.wrapT = t.wrapR = RepeatWrapping;
  t.minFilter = t.magFilter = LinearFilter;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

export function createCloudSystem(app) {
  const { env, renderer, scene, pipeline, city, cityId } = app;
  const atm = app.atmosphere;
  // phase 4's sky glow (src/sky/skyglow.js): the city's light at a point, for the night cloud and the drops
  const skyglow = app.nightSky ? app.nightSky.skyglow : null;
  const groundM = city.base;
  const groundR = EFFECTIVE_RADIUS + groundM;
  const centre = new Vector3(0, -groundR, 0);
  const cn = createCloudNodes();
  const U = cn.U;
  U.seaR.value = EFFECTIVE_RADIUS;
  const states = [0, 1, 2, 3].map(() => layerState());
  const stats = { shadowDraws: 0, frames: 0, compiled: false, mapsMs: 0, compileMs: 0, firstShownAt: null, renderer: null };
  let field = null, seed = null, mapsPromise = null, ready = null, fade = 0, want = false, summaryKey = '', weatherKey = '', summary = [];
  let lastWall = null, shadow = null, shells = null, cirrus = null, attached = false;
  // (what is loaded only: the integration from local midnight asks for hours in another month at a month's start, and a
  // fetch for them is a request the page did not make before, a 404 where no archive is served)
  const advection = createAdvection({ sampleAt: (t) => env.weatherAt(t, { load: false }), groundM, zone: city.tz });
  env.on('weather', () => { advection.reset(); weatherKey = ''; });

  const seedNow = () => env.frozen.seed ?? seedFromSearch() ?? DEFAULT_CLOUD_SEED;

  /** Make the maps, the renderers and their programs. Resolves when the clouds can be shown. */
  function prepare() {
    if (ready) return ready;
    seed = seedNow();
    mapsPromise = mapsFor(seed);
    ready = mapsPromise.then(async (maps) => {
      stats.mapsMs = maps.ms;
      const t0 = performance.now();
      const f = createCloudField({ groundM, seed, maps });
      U.map.value = mapTexture(maps);
      const mean = (a) => { let t = 0; for (let i = 0; i < a.length; i += 7) t += a[i]; return t / Math.ceil(a.length / 7); };
      U.mapMean.value.set(mean(maps.A), mean(maps.B));
      stats.steps = { texture: performance.now() - t0 };
      const level = app.quality ? app.quality.level : 'high';
      if (forced === 'volumetric') detailNode = texture3D(await detailTexture(seed));
      void level;
      const t1 = performance.now();
      build(app.quality ? app.quality.level : 'high');
      field = f; // only now: the frame's update needs the renderer once the field exists
      stats.steps.build = performance.now() - t1;
      env.setCloudQuery((pos) => {
        if (!field || fade <= 0) return null;
        const d = field.densityAt(pos) * fade;
        return { cloudDensity: d, inCloud: d > IN_CLOUD_PER_M, visibilityM: d > 0 ? 3.912 / d : undefined };
      });
      app.invalidate();
      return true;
    });
    return ready;
  }

  /**
   * The renderer for a quality level: Low shells, High slabs, Ultra volumes (slabs with 3D detail, T6.4) on the WebGPU
   * backend once their noise is made; `?clouds=shells|slabs|volumetric` chooses one for tests and measurements.
   */
  const forced = (() => { try { return new URLSearchParams(location.search).get('clouds'); } catch { return null; } })();
  // Ultra draws slabs too: its volumes cost 3.3 to 8.5 ms at 1280 x 800 on the reference M4 against Ultra's 3.5 at
  // 2560 x 1440, so they are opt-in (?clouds=volumetric) until a GPU that holds them is measured (decision C12)
  const kindFor = (level) => forced || (level === 'low' ? 'shells' : 'slabs');
  const renderers = {};
  let detailNode = null;
  function rendererFor(kind) {
    if (kind === 'volumetric' && !detailNode) kind = 'slabs';
    if (!renderers[kind]) {
      const o = { shadow, city: (Q) => cityLightNode(skyglow, Q, groundR) };
      renderers[kind] = kind === 'shells' ? createShells(cn, atm, o) : createSlabs(cn, atm, { ...o, detail: kind === 'volumetric' ? detailNode : null });
      for (const m of renderers[kind].meshes) scene.add(m);
    }
    return renderers[kind];
  }
  // the sky cube that glass reflects (T3.5) shows the clouds too: Low's shells, a second set of meshes on the same
  // material, redrawn with the cube when the clouds have moved a fifth of a kilometre or changed (decision C11)
  let cubeShells = null;
  function build(level) {
    shadow = createCloudShadowMap(cn, { level, lookup: app.cloudShadow });
    cubeShells = createShells(cn, atm, { shadow, city: (Q) => cityLightNode(skyglow, Q, groundR) });
    atm.cubeExtra.objects = cubeShells.meshes;
    shells = rendererFor(kindFor(level));
    if (shells.kind !== 'shells') cirrus = rendererFor('shells');
    stats.renderer = shells.kind;
    attached = true;
  }
  /** A new quality level: the other renderer, compiled as the first one was (the old one draws until then). */
  function setLevel(level) {
    if (!shadow) return;
    shadow.setLevel(level);
    const next = rendererFor(kindFor(level));
    if (next === shells) return;
    for (const m of [...shells.meshes, ...(cirrus ? cirrus.meshes : [])]) m.visible = false;
    shells = next;
    stats.renderer = next.kind;
    stats.compiled = false;
    app.invalidate();
  }
  if (app.quality) app.quality.on('change', (q) => setLevel(q.level));

  /**
   * Compile without blocking (the technique of src/render/warmup.js): for one ordinary frame, the renderer is asked for
   * each object's pipeline with a list to put its promises in, so a pipeline that is not ready is started
   * asynchronously (WebGPU's createRenderPipelineAsync, the WebGL2 backend's parallel linking) and its object skipped.
   * The clouds are in that frame at zero opacity; when the promises resolve they fade in. (renderer.compileAsync with
   * the scene pass's target, or a copy of it, left the renderer drawing into that target afterwards.)
   */
  // Staged: building a node material's shader is main-thread work, and all of the clouds' at once made one frame of
  // 130 to 330 ms; one part a frame (the shadow pass, the sky cube's shells, the cirrus shells, the meshes, the
  // inside meshes) keeps each frame short. The promises of every stage are awaited together.
  let compile = null; // { promises, stages, stage, hooked, restore, waiting }
  // S15: any part's compile hook in place (the renderer's updateForRender not the prototype's plain one): the one test every
  // off-frame build shares, so a part none of the others knows about still holds them back
  const hookIn = () => { const P = renderer._pipelines; return !!P && P.updateForRender !== Object.getPrototypeOf(P).updateForRender; };
  function startCompile() {
    const extra = (cirrus && cirrus !== shells) ? cirrus.meshes : [];
    // High's inside meshes (a second large program) wait until the camera comes near a layer (insideNear below)
    const inner = shells.kind === 'shells' ? shells.meshes.slice(4) : [];
    const stages = [[], cubeShells ? cubeShells.meshes : [], extra, shells.meshes.slice(0, 4), inner].filter((g, i) => i === 0 || g.length);
    compile = { promises: [], stages, stage: 0, hooked: false, waiting: false, restore: null };
  }
  // T6.7: the light shafts pass, made with the system (its programs only when it is first added), in the pipeline only
  // while it is wanted; ?shafts=0 leaves it out (comparisons)
  const shaftsAllowed = typeof location === 'undefined' || new URLSearchParams(location.search).get('shafts') !== '0';
  const shafts = shaftsAllowed && app.cloudShadow && app.pipeline && app.pipeline.addStage && renderer.reversedDepthBuffer
    ? createShafts({ atm, cloud: app.cloudShadow.node, cloudMean: app.cloudShadow.meanNode, terrain: app.env.nodes.terrainShadow || null }) : null;
  let removeShafts = null, shaftsWanted = true;
  function lightShafts(on) {
    if (!shafts) return;
    on = on && shaftsWanted;
    if (on && !removeShafts) { removeShafts = app.pipeline.addStage(shafts.stage); atm.froxels.uniforms.shafts.value = 1; app.invalidate(); }
    else if (!on && removeShafts) { removeShafts(); removeShafts = null; atm.froxels.uniforms.shafts.value = 0; app.invalidate(); }
    if (on) {
      const bases = summary.map((l) => l.baseM).filter((b) => Number.isFinite(b));
      shafts.setTop(bases.length ? Math.min(...bases) : null, EFFECTIVE_RADIUS);
      shafts.uniforms.strength.value = fade;
    }
  }
  /** At the first stage, the haze march gains the cloud shadow (T6.7): its pass is rebuilt and starts compiling then. */
  function hazeShadow() { if (atm.froxels.setCloudShadow && app.cloudShadow) atm.froxels.setCloudShadow(app.cloudShadow.node, app.cloudShadow.meanNode); }
  function hookCompile() {
    const pipelines = renderer._pipelines;
    if (!pipelines || !compile || compile.hooked || compile.waiting || hookIn()) return;
    const original = pipelines.updateForRender;
    pipelines.updateForRender = (renderObject) => pipelines.getForRender(renderObject, compile.promises);
    compile.restore = () => { pipelines.updateForRender = original; };
    compile.hooked = true;
    if (compile.stages[compile.stage] === cubeShells?.meshes && cubeShells) {
      for (const m of cubeShells.meshes) { m.visible = true; m.userData.cloudLayer = states[0]; }
      atm.cubeExtra.key = `compile${performance.now()}`;
    }
    if (compile.stage === 0) { if (shadow) shadow.invalidate(); hazeShadow(); }
  }
  /** The objects the compiling frame draws (none but this stage's). */
  const compileObjects = () => (compile && compile.hooked ? compile.stages[compile.stage] : null);
  function unhookCompile() {
    if (!compile || !compile.hooked) return;
    compile.restore();
    compile.hooked = false;
    if (cubeShells) for (const m of cubeShells.meshes) m.visible = false;
    compile.stage++;
    app.invalidate();
    if (compile.stage < compile.stages.length) return;
    compile.waiting = true;
    const t0 = performance.now();
    Promise.all(compile.promises).then(() => {
      stats.compileMs = performance.now() - t0;
      stats.compiled = true;
      compile = null;
      if (shadow) shadow.invalidate();
      app.invalidate();
    });
  }
  pipeline.around.push((on) => {
    if (on) return;
    unhookCompile();
    // the compile hooks undone in the reverse of the order they were made (each puts back what it found: the inside
    // meshes' hook, made after the rain's in the same update, put the rain's hook back after the rain had undone it,
    // and three stayed hooked: the stars' build then waited for a free frame for ever, and a paused settle at dusk with
    // it, rain.spec's shaft test)
    if (insideCompile.priming) {
      insideCompile.priming = false;
      insideCompile.restore();
      // the inside meshes were shown for the priming frame only: hidden again now, not at the next update (a draw with
      // no update between, Drive's capture after a seek, drew them from outside the layer: a trace of cloud, one level
      // on a few pixels of road)
      for (const m of shells.meshes.slice(4)) m.visible = false;
      // a frame only if it shows something new: the inside meshes draw only with the camera in a layer. Unconditional,
      // it drew one frame after the loop had settled whenever the compile finished late (the "still" spec's paused
      // frame, one run in eight: the default view of Las Vegas is within 3 km of a cumulus base)
      Promise.all(insideCompile.promises).then(() => {
        insideCompile.done = true;
        if ('insideReady' in shells) shells.insideReady = true;
        if (insideCompile.camInside) app.invalidate();
      });
    }
    // phase 7: the rain's sky pass, compiled in the background the first time it rains (as the inside program)
    if (rain && rain.compile.priming) {
      rain.compile.priming = false;
      rain.compile.restore();
      rain.shafts.mesh.visible = false;
      Promise.all(rain.compile.promises).then(() => { rain.ready = true; app.invalidate(); });
    }
    if (rain && rain.streaks && rain.streaks.compile.priming) {
      const k = rain.streaks.compile;
      k.priming = false;
      k.restore();
      for (const m of rain.streaks.meshes) m.visible = false;
      Promise.all(k.promises).then(() => { k.ready = true; app.invalidate(); });
    }

  });
  const insideCompile = { done: false, promises: null, priming: false, restore: null, camInside: false };

  // phase 7: rain below the bases (src/weather/rain/): the field the haze march and the sky pass read, made the first
  // time the storms' state has any rain, so a dry sky, cloudy or not, makes and compiles none of it
  let rain = null, rainKey = '';
  // phase 7 (T7.6): the dust wall's GPU parts (src/weather/dust/, their own chunk), loaded the first frame with a wall
  let dust = null, dustLoading = null, dustModule = null, dustOn = false;
  // ?dust=0 leaves it out (comparisons); clouds.dustAllowed switches it in one page (its cost, measured alternately)
  let dustWanted = typeof location === 'undefined' || new URLSearchParams(location.search).get('dust') !== '0';
  let dustStage = null, removeDustStage = null; // the drawing stage (src/weather/dust/sky.js), in the pipeline while there is a wall
  /** tests: the shafts' rain off (the sky pass and the haze's medium both), to compare a view with and without it */
  let rainOff = false;
  /**
   * Readiness from what was really drawn: an object whose pipeline three is still creating is skipped, yet its
   * onAfterRender runs (a compile's promise can resolve before the renderer draws it; a camera move has been seen to
   * need a new pipeline for the shafts, skipped for a second and a half while the counts went on). A draw call made
   * between onBeforeRender and onAfterRender is a real draw; the last attempt skipped keeps the rain pending.
   */
  const countDraws = (mesh, key) => {
    let before = 0;
    mesh.onBeforeRender = (r) => { before = r.info.render.drawCalls; };
    mesh.onAfterRender = (r) => {
      if (!rain) return;
      const real = r.info.render.drawCalls > before;
      if (real) rain.drawn[key]++;
      rain.skipped[key] = !real;
    };
  };
  const rainFor = () => {
    if (!rain) {
      // virga hangs from the lowest layer (layer set 0: the field's layers are sorted by base)
      const field = createRainField({ coverageAt: (xz) => cn.coverage(cn.U.layerSets[0], xz, 2) });
      const shafts = createRainShafts(field, atm, cn, { cloudShadow: app.cloudShadow ? app.cloudShadow.node : null, cityLight: skyglow ? (P) => cityRadianceNode(skyglow, P) : null });
      scene.add(shafts.mesh);
      rain = { field, shafts, ready: false, hazeOn: false, compile: { promises: null, priming: false, restore: null }, drawn: { shafts: 0, streaks: 0 }, skipped: { shafts: false, streaks: false } };
      countDraws(shafts.mesh, 'shafts');
    }
    return rain;
  };
  // the rain at the camera (T7.2): made the first time it rains there, at the quality profile's kind
  const camPrev = { pos: new Vector3(), at: 0, vel: new Vector3(), set: false };
  function streaksFor(R) {
    if (R.streaks) return R.streaks;
    const kind = app.quality && app.quality.profile ? app.quality.profile.rain : 'layers';
    const r = kind === 'layers' ? createStreakLayers() : createStreaks(Number(kind) || 16000);
    const meshes = r.meshes || [r.mesh];
    for (const m of meshes) scene.add(m);
    R.streaks = { r, meshes, compile: { promises: null, priming: false, restore: null, ready: false } };
    countDraws(meshes[0], 'streaks');
    return R.streaks;
  }
  function updateStreaks(R) {
    const st = env.state, rate = st && st.rain ? st.rain.rateMmH : 0;
    if (!(rate > 0) && !R.streaks) return;
    const k = streaksFor(R), S = k.r.uniforms;
    const show = rate > 0 && env.mode === 'clock';
    if (show && !k.compile.ready && !k.compile.promises && stats.compiled && !(compile && compile.hooked) && !R.compile.priming && !hookIn()) {
      const pipelines = renderer._pipelines, original = pipelines.updateForRender, promises = [];
      pipelines.updateForRender = (ro) => pipelines.getForRender(ro, promises);
      k.compile.promises = promises;
      k.compile.restore = () => { pipelines.updateForRender = original; };
      k.compile.priming = true;
      for (const m of k.meshes) m.visible = true;
      if (k.r.setCount) k.r.setCount(1);
      return;
    }
    const on = show && k.compile.ready;
    for (const m of k.meshes) m.visible = on;
    R.streaksOn = on;
    if (!on) return;
    // simulation time (a day's seconds: float precision), so a paused clock is still
    S.t.value = (st.timeMs % 86400000) / 1000;
    S.fall.value = st.rain.fallSpeedMs || 7;
    S.wind.value.copy(st.wind);
    // the camera's velocity over the last frames (still when it does not move)
    const cam = app.camera.position, now = performance.now();
    if (camPrev.set && now > camPrev.at) {
      const v = cam.clone().sub(camPrev.pos).divideScalar(Math.max((now - camPrev.at) / 1000, 1 / 240));
      camPrev.vel.lerp(v.lengthSq() < 1e6 ? v : new Vector3(), 0.5);
      if (cam.distanceToSquared(camPrev.pos) === 0) camPrev.vel.set(0, 0, 0);
    }
    camPrev.pos.copy(cam); camPrev.at = now; camPrev.set = true;
    if (R.pinCamVel) S.camVel.value.copy(R.pinCamVel); else S.camVel.value.copy(camPrev.vel); // (pinCamVel: tests, a moving camera's streaks in a still picture)
    S.ambient.value = app.look && app.look.current ? app.look.current.ambientLux || 0 : 0;
    S.flashLux.value = lit.reduce((a, x) => a + flashLux(x.f, x.e, { x: cam.x, y: cam.y + groundM, z: cam.z }), 0);
    // the city's light at the camera (phase 4's sky glow, the CPU twin: the scalar illuminance, with the switch-on and
    // the lights-out factor in it); half of it on a drop's cross-section, as the sky's on the horizontal (0 before the
    // volume is in)
    const fl = skyglow ? skyglow.fluence([cam.x, Math.max(0, cam.y), cam.z]) : null;
    S.city.value = fl ? fl.E / 2 : 0;
    const sh = env.precipitation.shelter;
    if (sh && sh.matrixWorld && sh.halfSize) { S.shelterInv.value.copy(sh.matrixWorld).invert(); S.shelterHalf.value.copy(sh.halfSize); } else S.shelterHalf.value.set(0, 0, 0);
    const spots = env.precipitation.illuminators || [];
    S.spots.forEach((u, i) => {
      const p = spots[i];
      if (!p) { u.pos.value.w = 0; return; }
      u.pos.value.set(p.position.x, p.position.y, p.position.z, p.candela);
      u.dir.value.set(p.direction.x, p.direction.y, p.direction.z, Math.cos(((p.coneDeg || 30) * Math.PI) / 180 / 2));
      if (p.color) u.color.value.copy(p.color);
    });
    if (k.r.setCount) k.r.setCount(k.r.maxCount * densityFor(rate)); else k.r.density.value = densityFor(rate);
  }
  // lightning (T7.5's drawing): the bolts of the cloud-to-ground flashes, and the brightest flash's light in the clouds
  let bolts = null;
  const reducedFlashes = () => !!(app.settings && app.settings.reduceFlashes)
    || (typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches);
  let lit = []; // the flashes lit now: [{ f, e }], the brightest first (updateLightning)
  function updateLightning() {
    const st = app.storms && env.mode === 'clock' && env.state ? app.storms : null;
    if (!st) { U.flash.value.w = 0; U.flash2.value.w = 0; lit = []; return; }
    const t = env.state.timeMs;
    const strikes = st.lightning.strikesBetween(t - 1500, t + 1);
    if (!strikes.length && !bolts) { U.flash.value.w = 0; U.flash2.value.w = 0; lit = []; return; }
    bolts ||= createBolts(scene, { seed: seedNow, groundM });
    const reduced = reducedFlashes();
    bolts.update(strikes, t, reduced);
    // the two brightest flashes now, each lit (one light moved between them as one outshone the other between strokes)
    lit = strikes.map((x) => ({ f: x, e: (reduced ? glowEnvelope : envelope)(x, t) })).filter((x) => x.e > 1e-3).sort((p, q) => q.e - p.e).slice(0, 2);
    [U.flash, U.flash2].forEach((u, i) => {
      const x = lit[i];
      if (!x) { u.value.w = 0; return; }
      const p = x.f.position, e = reduced ? Math.min(x.e, 0.35) : x.e;
      u.value.set(p.x, p.y - groundM, p.z, x.f.peakCandela * e);
    });
  }
  /**
   * Whether rain that should show has not yet been drawn: shafts while any rain is in the shafts' state, streaks while
   * it rains at the camera; each must have been drawn twice (the frame it first drew and one after).
   */
  function rainPending() {
    if (env.mode !== 'clock' || !env.state || !app.storms) return false;
    const sh = app.storms.precipitation.shafts(env.state.timeMs);
    const wantShafts = !rainOff && sh.kind !== 'none';
    const wantStreaks = env.state.rain && env.state.rain.rateMmH > 0;
    if (!wantShafts && !wantStreaks) return false;
    if (!stats.compiled) return true;
    if (!rain) return true;
    if (wantShafts && (!rain.ready || rain.drawn.shafts < 2 || rain.skipped.shafts)) return true;
    if (wantStreaks && (!rain.streaks || !rain.streaks.compile.ready || rain.drawn.streaks < 2 || rain.skipped.streaks)) return true;
    return false;
  }
  /**
   * T7.6: the dust wall for this frame, from the storms' CPU wall (src/weather/dust.js): the field's uniforms, the haze
   * volume's and the shadow map's keys (they change as the front moves, not while the clock is paused), the sky pass.
   */
  function updateDust() {
    const st = app.storms && env.mode === 'clock' && env.state ? app.storms : null;
    const wall = st && st.dustWallAt ? st.dustWallAt(env.state.timeMs) : null;
    dustOn = dustWanted && !!wall && wall.betaPerM > 0 && wall.strength > 0;
    if (!dust) {
      atm.dustKey = '';
      if (dustOn && !dustLoading) dustLoading = import('../dust/index.js').then((m) => { dustModule = m; app.invalidate(); });
      // installed only once no compile runs in the background (the clouds' staged one, the rain's, the inside meshes'):
      // its parts rebuild the shadow map's pass and the haze march's, and a material disposed while its program was
      // still linking in parallel (the WebGL2 backend) left that compile unfinished for good ("attempt to use a deleted
      // object", the clouds never shown)
      // (S15: and not in a frame the rain's drops or the wet variants (src/weather/rain/wetVariants.js) build their programs)
      const busy = (compile && !stats.compiled) || (rain && rain.compile.priming) || insideCompile.priming
        || (rain && rain.streaks && rain.streaks.compile.priming) || !!(app.wetVariants && app.wetVariants.pending()) || hookIn();
      if (dustOn && dustModule && !busy) {
        dust = dustModule.createDust({ atm, cloudShadow: app.cloudShadow ? app.cloudShadow.node : null, lookup: app.cloudShadow || null });
        if (shadow) shadow.setDust(dust.field);
        app.invalidate();
      }
      return;
    }
    const tSec = env.state ? env.state.timeMs / 1000 : 0;
    dust.field.update(dustOn ? wall : null, tSec);
    const ev = dust.field.U.ev.value;
    atm.dustKey = ''; // (the haze volume does not carry the dust: the stage draws it)
    if (shadow) {
      // the shadow map is redrawn as the front moves a quarter of a texel, or the lobes change
      const texel = shadow.config.extentM / shadow.config.size;
      // (the lobes' churn every 2.5 s of simulation time: a redraw of the whole map, which Low draws in software)
      shadow.dustFrame(dustOn ? `${Math.round(wall.frontM / (texel / 4))}|${ev.toFixed(2)}|${wall.strength.toFixed(2)}` : '', wall ? wall.heightM * 1.25 * 1.25 : 0, groundM, field ? field.layers.length : 0);
    }
    stats.dust = { on: dustOn, ready: !!removeDustStage, frontM: wall ? wall.frontM : null, visible: !!removeDustStage };
  }
  /**
   * T7.6: the dust's drawing stage in the pipeline while there is a wall (made at the quality level's steps; added from
   * the frame's update, before the frame, as the light shafts are), out of it otherwise.
   */
  function syncDustStage() {
    if (!dust || !app.pipeline || !app.pipeline.addStage) return;
    const level = app.quality ? app.quality.level : 'high';
    const want = dustOn ? (level === 'low' ? 'low' : 'high') : null;
    if (removeDustStage && (!want || dustStage.level !== want)) { removeDustStage(); removeDustStage = null; app.invalidate(); }
    if (want && !removeDustStage) {
      if (!dustStage || dustStage.level !== want) dustStage = dust.createStage(want);
      removeDustStage = app.pipeline.addStage(dustStage.stage);
      app.invalidate();
    }
  }
  /** The rain's state for this frame, from the storms' (src/weather/storms.js); returns the haze volume's key part. */
  function updateRain() {
    const st = app.storms && env.mode === 'clock' && env.state ? app.storms : null;
    const sh = st ? st.precipitation.shafts(env.state.timeMs) : null;
    const any = !rainOff && !!sh && sh.kind !== 'none';
    const atCamera = env.state && env.state.rain && env.state.rain.rateMmH > 0;
    if (!any && !atCamera && !rain) return '';
    const R = rainFor();
    const rates = sh ? [sh.rateMmH || 0, sh.aloftMmH || 0, ...sh.cores.map((c) => c.rateMmH)] : [0];
    R.field.update(any ? sh : null, env.state.wind, rainFallSpeedMs(Math.max(...rates, 1)), groundM);
    // the rain in the haze march, and (phase 7) the city's light it scatters there, pre-exposed as the march's lights are
    if (any && !R.hazeOn) { atm.froxels.setRainMedium(R.field.sigmaKm, skyglow ? (P) => cityRadianceNode(skyglow, P).mul(exposure) : null); R.hazeOn = true; }
    // (only once the clouds' own compile is done: its hook on the pipelines would otherwise be the "original" this one
    // restores, after it had finished)
    if (any && !R.ready && !R.compile.promises && stats.compiled && !(compile && compile.hooked) && !hookIn()) {
      const pipelines = renderer._pipelines, original = pipelines.updateForRender, promises = [];
      pipelines.updateForRender = (ro) => pipelines.getForRender(ro, promises);
      R.compile.promises = promises;
      R.compile.restore = () => { pipelines.updateForRender = original; };
      R.compile.priming = true;
      R.shafts.mesh.visible = true;
    } else R.shafts.update(any && R.ready, app.look && app.look.current ? app.look.current.ambientLux : 0);
    stats.rain = { kind: sh ? sh.kind : 'none', ready: R.ready, visible: R.shafts.mesh.visible, cores: sh ? sh.cores.length : 0, hazeOn: R.hazeOn, drawn: { ...R.drawn }, skipped: { ...R.skipped } };
    updateStreaks(R);
    if (!any) return '';
    return `${sh.kind}|${Math.round(sh.rateMmH * 10)}|${Math.round(sh.fadeAglM / 50)}|${sh.cores.map((c) => `${Math.round(c.x / 200)},${Math.round(c.z / 200)},${Math.round(c.rateMmH)}`).join(';')}`;
  }

  /** The weather's clouds as a key (layers, seed). */
  const keyOf = (w) => `${seed}|${(w.clouds || []).map((c) => `${c.genus}:${c.baseM.toFixed(0)}:${c.topM.toFixed(0)}:${c.cover.toFixed(3)}`).join(',')}`;

  const system = {
    stats, cn,
    get field() { return field; },
    get fade() { return fade; },
    get ready() { return ready; },
    get shadow() { return shadow; },
    get shells() { return shells; },
    get states() { return states; },
    /** phase 7: the rain's renderers and state (field, shafts, streaks), once it has rained */
    get rain() { return rain; },
    get rainOff() { return rainOff; },
    set rainOff(v) { rainOff = !!v; app.invalidate(); },
    /** T6.7: whether the light shafts pass may run (measurements toggle it in one page), and whether it is in the pipeline. */
    /** T7.6: the dust wall drawn (true) or left out (false: comparisons); stats.dust says whether it is on. */
    get dustAllowed() { return dustWanted; },
    set dustAllowed(v) { dustWanted = !!v; app.invalidate(); },
    get shaftsAllowed() { return shaftsWanted; },
    set shaftsAllowed(v) { shaftsWanted = !!v; app.invalidate(); },
    get shaftsOn() { return !!removeShafts; },
    prepare,

    /** Frame step 43. */
    update(frame) {
      syncDustStage(); // T7.6
      const s = env.state;
      const cloudy = env.mode === 'clock' && !!s && s.weather.clouds.length > 0;
      if (cloudy && !ready) prepare();
      const now = frame && frame.nowMs !== undefined ? frame.nowMs : performance.now();
      const dt = lastWall === null ? 0 : Math.min(now - lastWall, 250);
      lastWall = now;
      want = cloudy && stats.compiled;
      if (!field) return;
      // not compiled yet and cloudy: the next frame starts the pipelines (hooked from here, before the frame, so the sky
      // cube's draw in the atmosphere's prepare is in it too), with the clouds at zero opacity
      if (cloudy && !stats.compiled) {
        if (!compile) startCompile();
        hookCompile();
      }
      const target = want ? 1 : 0;
      if (fade !== target) {
        fade = target > fade ? Math.min(1, fade + dt / FADE_MS) : Math.max(0, fade - dt / FADE_MS);
        if (fade > 0 && stats.firstShownAt === null) stats.firstShownAt = now;
      }
      U.fade.value = fade;
      if (shadow) shadow.on = fade > 0 || dustOn; // T7.6: the dust's shadow is in the map too
      if (fade <= 0 && !want) {
        if (app.look && app.look.skyLight) app.look.skyLight.setClouds(null);
        atm.cloudLight = 1;
        if (cubeShells && atm.cubeExtra.key) { for (const m of cubeShells.meshes) m.visible = false; atm.cubeExtra.key = ''; }
        atm.cloudKey = '';
        if (shadow) shadow.on = dustOn; // T7.6: the dust keeps the map on
        if (stats.compiled) for (const m of [...shells.meshes, ...(cirrus ? cirrus.meshes : [])]) m.visible = false;
        lightShafts(false);
        if (stats.compiled || !cloudy) return;
      }
      // the field at the clock's time (with no cloud in the weather now, keep the last layers while they fade out)
      if (cloudy) {
        const k = keyOf(s.weather);
        if (k !== weatherKey) { weatherKey = k; }
        field.set(s.weather, s.timeMs, advection);
        if (k !== summaryKey) { summaryKey = k; summary = field.summary(); }
      }
      if (app.look && app.look.skyLight) app.look.skyLight.setClouds({ key: `${summaryKey}|${fade.toFixed(3)}`, layers: summary.map((l) => ({ ...l, cover: l.cover * fade })) });
      // storm cells
      for (let i = 0; i < 4; i++) {
        const c = field.cells[i];
        U.cells[i].value.set(c ? c.x : 0, c ? c.z : 0, c ? c.radiusM : 1, c ? c.strength : 0);
      }
      // T6.7: light shafts on High and Ultra, with broken cloud and the Sun up (shafts.js)
      const level = app.quality ? app.quality.level : 'high';
      lightShafts(fade > 0 && stats.compiled && !!s && s.sun.altDeg > 0 && (level === 'high' || level === 'ultra')
        && summary.some((l) => l.cover > 0.05 && l.cover < 0.9));
    },

    /** Before each draw, for the camera that draws. */
    prepareCamera(camera) {
      let hazeKeyed = false;
      if (!field || !shells) return;
      updateDust(); // T7.6 (with clouds or without)
      // not compiled yet and cloudy: this frame starts the pipelines (the clouds at zero opacity)
      const compiling = !!compile && compile.hooked;
      if (!compiling && fade <= 0 && !want) return;
      const cam = camera.getWorldPosition(new Vector3());
      U.centreRel.value.copy(centre).sub(cam);
      const camAlt = cam.distanceTo(centre) - EFFECTIVE_RADIUS;
      U.camAlt.value = camAlt;
      // the light, from the look (the clear sky's light: the clouds attenuate it themselves)
      const L = app.look && app.look.current.light;
      if (L) {
        U.sunToa.value.setRGB(...L.sunToa.rgb.map((x) => x * L.sunToa.lux));
        U.moonToa.value.setRGB(...L.moonToa.rgb.map((x) => x * L.moonToa.lux));
      }
      U.moonOn.value = env.state.moon.altDeg > -3 && env.state.sun.altDeg < 5 ? 1 : 0;
      U.sunDir.value.copy(atm.sky.sunAtm.value);
      U.moonDir.value.copy(atm.sky.moonAtm.value);
      const perLayer = L && L.clouds ? L.clouds.perLayer : [];
      atm.cloudLight = L && L.clouds ? Math.min(1, L.clouds.lightRatio) : 1;
      const layers = field.layers;
      for (let i = 0; i < 4; i++) {
        const Lr = layers[i];
        if (!Lr) { states[i].on = 0; continue; }
        const mid = (Lr.baseM + Lr.topM) / 2;
        const above = [0, 1, 2, 3].map((j) => (layers[j] && j !== i && (layers[j].baseM + layers[j].topM) / 2 > mid ? 1 : 0));
        fillLayerState(states[i], Lr, { rKm: atm.params.bottomRadius + (mid - groundM) / 1000, light: perLayer[i] || { diffuseIn: [0, 0, 0], upIn: [0, 0, 0] }, above });
        states[i].shellR = EFFECTIVE_RADIUS + mid;
        states[i].cap = capDistance(mid - groundM, Math.max(camAlt - groundM, 1));
        U.layerSets[i].copy(states[i]);
      }
      for (let i = layers.length; i < 4; i++) U.layerSets[i].copy(states[i]);
      // cirrus and cirrostratus are thin streaked shells on every level (section 7.9): on High and Ultra a second
      // renderer, Low's shells, draws them, and the slabs only the rest (a thin sheet would take every step of the
      // march, never turning opaque)
      const thin = (i) => layers[i] && layers[i].profile === 'cirrus';
      // a layer wholly behind a full deck (cover 1, not cirrus) between it and the camera cannot be seen: not drawn (an
      // overcast's upper layer from below); it still shades in the shadow map
      const hidden = (i) => layers.some((D, j) => j !== i && D.cover >= 0.999 && D.profile !== 'cirrus'
        && ((camAlt < D.baseM && D.topM <= layers[i].baseM) || (camAlt > D.topM && D.baseM >= layers[i].topM)));
      const show = (i) => layers[i] && !hidden(i);
      if (shells.kind !== 'shells') {
        cirrus ||= rendererFor('shells');
        shells.update(states.map((st, i) => (show(i) && !thin(i) ? st : null)), camAlt);
        // the slabs drawn share one search budget (a monsoon's cumulonimbus and altocumulus: 4 steps each, not 8)
        const slabs = states.filter((st, i) => show(i) && !thin(i) && st && st.on).length;
        U.hitCap.value = slabs > 1 ? Math.max(3, Math.floor(SLAB_HIT_STEPS / slabs)) : SLAB_HIT_STEPS;
        cirrus.update(states.map((st, i) => (show(i) && thin(i) ? st : null)), camAlt);
        cirrus.setFog(0, [0, 0, 0]);
      } else shells.update(states.map((st, i) => (show(i) ? st : null)), camAlt);
      if (cubeShells && !(compiling && compileObjects() === cubeShells.meshes)) {
        cubeShells.update(states.map((st, i) => (layers[i] && fade > 0 ? st : null)), camAlt);
        cubeShells.setFog(0, [0, 0, 0]);
        const d = layers[0] ? layers[0].displacement : [0, 0];
        atm.cubeExtra.key = `${summaryKey}|${fade.toFixed(2)}|${Math.round(d[0] / 200)},${Math.round(d[1] / 200)}|${L ? L.key.lux.toPrecision(2) : ''}`;
        hazeKeyed = true; // (the haze volume's key: set at the end of the update, after the shadow map and the rain)
      }
      if (shells.setFog) {
        // Low's in-cloud fog: the field's density at the camera; inside, the light is about the overcast sky's
        const sigma = field.densityAt(cam) * fade;
        const z = L ? L.zenithCdM2 : 0;
        // the layer the camera is in: its path to the base and to the top bounds the fog's per direction
        const inL = layers.find((Lr) => camAlt > Lr.baseM && camAlt < Lr.topM);
        // and the light inside falls from the lit top toward the base, where it is about the light under the deck (the
        // diffuse field's fall with depth, as High's inside march shows it: 0.74 near the top to 0.20 just above the
        // base in clouds.spec's descent): the overcast zenith's luminance at the top, 0.3 of it at the base, linearly
        const f = inL ? (camAlt - inL.baseM) / Math.max(inL.topM - inL.baseM, 1) : 1;
        const zf = z * (FOG_BASE_SHARE + (1 - FOG_BASE_SHARE) * Math.min(Math.max(f, 0), 1));
        shells.setFog(sigma, [zf, zf, zf], inL ? camAlt - inL.baseM : 0, inL ? inL.topM - camAlt : 0);
      }
      updateLightning(); // phase 7 (dry thunder too; before the rain: the drops take this frame's flashes)
      const nextRainKey = updateRain(); // phase 7
      if (rain && nextRainKey !== rainKey) rain.drawn = { shafts: 0, streaks: 0 }; // a new rain is drawn anew
      rainKey = nextRainKey;
      insideCompile.camInside = layers.some((Lr) => camAlt > Lr.baseM && camAlt < Lr.topM);
      // High and Ultra: the inside meshes' program, compiled when the camera first comes within 3 km of a layer
      // (not in a frame the rain's own compile primes: one large program a frame, and one hook at a time)
      if (stats.compiled && shells.kind !== 'shells' && !insideCompile.done && !insideCompile.promises && !(rain && (rain.compile.priming || (rain.streaks && rain.streaks.compile.priming))) && !hookIn()) {
        const near = layers.some((Lr) => camAlt > Lr.baseM - 3000 && camAlt < Lr.topM + 3000);
        if (near) {
          const pipelines = renderer._pipelines, original = pipelines.updateForRender, promises = [];
          pipelines.updateForRender = (ro) => pipelines.getForRender(ro, promises);
          insideCompile.promises = promises;
          insideCompile.restore = () => { pipelines.updateForRender = original; };
          for (const m of shells.meshes.slice(4)) { m.visible = true; m.userData.cloudLayer = states[0]; }
          insideCompile.priming = true;
        }
      }
      if (compiling) {
        // this stage's meshes only (at zero opacity), so the shared programs start one part a frame
        const on = new Set(compileObjects());
        for (const m of [...shells.meshes, ...(cirrus ? cirrus.meshes : [])]) m.visible = on.has(m);
      }
      // (the sky cube's shells compile when the cube is next drawn, after the fade starts: a 64-pixel cube, rarely)
      // the cloud shadow, from the key light (the Sun through twilight)
      const keyDir = atm.keyLight.dir.value;
      const mu = keyDir.y;
      shadow.setMeans(summary, mu);
      if (shadow.update(renderer, { camPos: cam, light: keyDir, layers, key: `${summaryKey}`, groundR })) stats.shadowDraws++;
      // the haze volume follows the shadow map and the rain: keyed after the map's update in this preparation (the
      // atmosphere builds the haze right after it). Keyed before it, a redraw of the map reached the haze a frame later, and a capture after the loop settled drew the old haze (Drive's
      // dry glass: five pixels of road a level off)
      if (hazeKeyed) atm.cloudKey = `${stats.shadowDraws}|${fade.toFixed(2)}|${rainKey}`;
      stats.frames++;
    },

    /**
     * The tier drifting cloud needs (section 5.5): paused, nothing; playing, the slowest rate at which the nearest
     * layer's drift across the sky stays under about a fifth of a degree a frame; fading, every frame.
     */
    demand() {
      // phase 7: falling rain at the camera needs its frames while the clock plays; rain not yet drawn needs frames too
      if (rain && rain.streaksOn && app.clock && app.clock.playing) return 'animated';
      if (rainPending()) return 'animated';
      if (shadow && shadow.pending) return 'animated'; // the cloud shadow's draw was skipped: drawn on the next frame
      const cloudy = env.mode === 'clock' && env.state && env.state.weather.clouds.length > 0;
      if (cloudy && !stats.compiled) return 'animated'; // loading, making the maps, compiling: not settled yet
      if (!field || (fade <= 0 && !want)) return 'idle';
      if ((want && fade < 1) || (!want && fade > 0)) return 'continuous';
      const clock = app.clock;
      if (!clock.playing && !clock.live) return 'idle';
      const camAlt = U.camAlt.value;
      let rate = 0;
      for (const L of field.layers) {
        const dist = Math.max(Math.abs((L.baseM + L.topM) / 2 - camAlt), 500);
        rate = Math.max(rate, (L.speedMs * Math.abs(clock.live ? 1 : clock.rate)) / dist);
      }
      const degPerS = (rate * 180) / Math.PI;
      if (degPerS > 6) return 'continuous';
      if (degPerS > 0.4) return 'animated';
      return 'ambient';
    },
    /** Nothing loading, compiling or fading. */
    settled() {
      const cloudy = env.mode === 'clock' && env.state && env.state.weather.clouds.length > 0;
      if (rainPending()) return false; // phase 7: and the rain that should show has been drawn
      if (shadow && shadow.pending) return false; // and the cloud shadow has really been drawn
      return cloudy ? stats.compiled && fade >= 1 : fade <= 0;
    },
    /** phase 7: resolves once the rain that should show has been drawn (cloudsSettled waits for it too). */
    async rainSettled() {
      while (rainPending()) { app.invalidate(); await new Promise((r) => setTimeout(r, 50)); }
    },
    /** CPU: the city's light on a cloud base at world (x, z) and y metres above the ground, lux (phase 4's sky glow,
     * cityLight.js). */
    cityLux: (x, z, y = 1500) => cityLuxCpu(skyglow, x, y, z),
  };
  return system;
}
