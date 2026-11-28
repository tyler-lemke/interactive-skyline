// The atmosphere (plan 01, sections 5.4 and 7.4; tasks T3.2 to T3.5): the medium as uniforms, the tables on the GPU,
// the CPU reference beside them, and the nodes the rest of the app reads (sky, aerial perspective, the key light's
// transmittance).
//
// What is rebuilt when (section 7.4's last column; counted in `stats` for the tests):
//   transmittance, multiple scattering   the medium changed (setMedium with a different medium)
//   sky view (Sun, Moon)                 the light moved, the camera's altitude changed, the medium changed, or the
//                                        light's strength or the exposure moved the stored values out of range
//   froxels                              the camera or anything above changed (T3.4)
// Nothing is rebuilt while nothing it depends on changed: with the clock paused and the camera still, no pass runs.
//
// The world: x east, y up, z south, metres; the planet's centre is (0, -base - R, 0) with R = EFFECTIVE_RADIUS
// (section 7.4.1). The atmosphere works in kilometres from that centre.
import { Vector3, Matrix3, DataTexture, RGBAFormat, TextureLoader, SRGBColorSpace, LinearFilter, LinearMipmapLinearFilter, CubeCamera, Scene } from 'three';
import { skyCubeTarget } from '../../render/materials/shared.js';
import { EFFECTIVE_RADIUS } from '../../core/earth.js';
import { luxFromMagnitude } from '../../core/units.js';
import { atmosphereParams, defaultMedium, paramsKey, atmosphereLightDir, SUN_LUX_RGB, SUN_TOA_LUX, luminanceOf } from './params.js';
import { createAtmosphereCpu } from './cpu.js';
import { MEDIUM_STEP_MS } from '../../weather/medium.js';
import { createMediumUniforms, atmosphereNodes } from './nodes.js';
import { createLuts } from './luts.js';
import { createSkyUniforms, moonDiscIntegral, PLANETS, skyNode, cityGlowNode } from './skyNode.js';
import { createFroxels } from './froxels.js';
import { ECLIPTIC_POLE_EQJ } from '../naturalSky.js';
import { eclipsedFractionOf } from '../eclipse.js';
import { keyLightUniforms } from './lightNode.js';
import { texture, positionWorldDirection } from 'three/tsl';

/** The Moon's colour: sunlight times a reddish lunar reflectance, luminance 1 (section 7.4, addition 1). */
const LUNAR_REDDENING = [1.08, 1.0, 0.86];
export const MOON_RGB = (() => { const c = SUN_LUX_RGB.map((x, i) => x * LUNAR_REDDENING[i]); const y = luminanceOf(c); return c.map((x) => x / y); })();
export const SUN_RGB = SUN_LUX_RGB.map((x) => x / SUN_TOA_LUX);
const MOON_TINT = MOON_RGB.map((x, i) => x / SUN_RGB[i]);
/** Opposition surge: up to 35 % within a few degrees of exactly full (Krisciunas and Schaefer). */
export const oppositionSurge = (phaseAngleDeg) => 1 + 0.35 * Math.max(0, 1 - Math.abs(phaseAngleDeg) / 4);
/** Earthshine on the dark limb relative to the sunlit surface at full (Danjon's 1/5000 at new Moon), x Earth's lit fraction. */
export const EARTHSHINE_AT_NEW = 1 / 5000;
const SUN_DIST_M = 1.496e11;
/**
 * Interim (phase 4's sky-glow volume replaces it): the city's own glow at the zenith, cd/m2, near its centre. Las
 * Vegas: 16.7 mag/arcsec2, measured a mile from the Strip (section 8.3); Salt Lake City: about 17.6.
 */
export const CITY_GLOW_ZENITH = { lv: 0.022, slc: 0.009 };
/** A table is rebuilt when its stored values would need more than this scale either way. */
const SCALE_RANGE = 4;

/** The CPU tables the app keeps (smaller than the GPU's: a few hundred milliseconds to build, once per medium). */
export const CPU_TABLES = { msDirections: 64, msSize: [32, 16] }; // 36 directions left -12 degrees 0.5 in log10 too dark

/** A change of medium nearer than this to the last is part of a run (a scrub, the slider dragged: the exposure's own rule). */
export const MEDIUM_ALONE_MS = 500;

export function createAtmosphere({ renderer, city, cityId, profile = {}, terrainShadow = null }) {
  const groundAltitudeM = city.base;
  /** The planet's centre in world metres. */
  const centre = new Vector3(0, -(city.base + EFFECTIVE_RADIUS), 0);
  let medium = defaultMedium(cityId);
  let params = atmosphereParams({ medium, groundAltitudeM });
  let key = paramsKey(params);
  const U = createMediumUniforms(params);
  const A = atmosphereNodes(U);
  const luts = createLuts(renderer, U, A, { skyViewSize: profile.skyView || [192, 108] });
  let cpu = createAtmosphereCpu(params, CPU_TABLES);
  // The CPU reference follows the medium off the main thread (cpu.worker.js): a change of medium cost 140 to 370 ms of
  // the frame it happened in, and with weather on and the clock moving the medium changes on nearly every frame (a day's
  // scrub rebuilt it on 171 of 240 steps). The reference in use is kept until the new one lands; one build at a time,
  // and only the newest medium waits behind it (a medium that changes again does not queue stale builds). A landed
  // build replaces the reference when it is the current medium's, or when the one in use is no closer (in a scrub,
  // each lands a frame or two behind); cpuPending() is true until the current medium's is in (loop.pending, settles).
  let cpuKey = paramsKey(params), worker = null, building = null, wanted = null, buildSeq = 0;
  // the last few references by medium: going back to one already built (the map's clear air when Drive or a pinned look
  // hands it back, a preset switched back) takes it in the same frame, with no build and no frame of the old light
  const CPU_CACHE = 4, cpuCache = new Map([[cpuKey, cpu]]);
  const remember = (k, c) => { cpuCache.delete(k); cpuCache.set(k, c); while (cpuCache.size > CPU_CACHE) cpuCache.delete(cpuCache.keys().next().value); };
  const cpuWaiters = [];
  const cpuSettled = () => { if (cpuKey === key && !building && !wanted) cpuWaiters.splice(0).forEach((fn) => fn()); };
  function buildCpu(p, k) {
    const known = cpuCache.get(k);
    if (known) { wanted = null; useCpu(known, k, 0); if (!building) cpuSettled(); return; }
    wanted = { p, k };
    if (!building) startCpuBuild();
  }
  // in the frame: from the cache, else built here (stats.cpuSync); a worker build still on its way for an older medium
  // lands unused (cpuLanded keeps the current medium's) and nothing waits behind it
  function buildCpuNow(p, k) {
    wanted = null;
    const known = cpuCache.get(k);
    if (known) { useCpu(known, k, 0); if (!building) cpuSettled(); return; }
    stats.cpuSync++;
    const t0 = performance.now();
    useCpu(createAtmosphereCpu(p, CPU_TABLES), k, performance.now() - t0);
    if (!building) cpuSettled();
  }
  function useCpu(next, k, ms) {
    cpu = next; cpuKey = k; remember(k, next);
    stats.cpu++; stats.cpuMs.push(Math.round(ms)); if (stats.cpuMs.length > 64) stats.cpuMs.shift();
    for (const fn of listeners) fn('cpu');
  }
  function startCpuBuild() {
    const job = wanted; wanted = null;
    if (!job) { cpuSettled(); return; }
    if (worker === null) makeWorker();
    if (worker === false) { // no workers (a test harness): as before, in the frame
      stats.cpuSync++;
      const t0 = performance.now();
      useCpu(createAtmosphereCpu(job.p, CPU_TABLES), job.k, performance.now() - t0);
      startCpuBuild();
      return;
    }
    building = { id: ++buildSeq, ...job };
    stats.cpuPosted++;
    worker.postMessage({ id: building.id, p: job.p, opts: CPU_TABLES });
  }
  function cpuLanded({ id, T, ms, elapsed }) {
    if (!building || id !== building.id) return;
    const job = building; building = null;
    if (job.k === key || cpuKey !== key) useCpu(createAtmosphereCpu(job.p, { ...CPU_TABLES, tables: { T, ms } }), job.k, elapsed);
    startCpuBuild();
  }
  // the worker started at once and given the boot's medium to build (its result unused): a cold worker's first build took
  // 0.6 to 1.8 s to land (the module's fetch, the compiler's first pass) against about 160 ms once warm
  function makeWorker() {
    try {
      worker = new Worker(new URL('./cpu.worker.js', import.meta.url), { type: 'module' });
      worker.onmessage = (ev) => cpuLanded(ev.data);
      worker.onerror = () => { worker = false; const j = building; building = null; if (j) { wanted = wanted || j; startCpuBuild(); } };
    } catch { worker = false; }
  }
  function warmCpu() {
    if (worker !== null || typeof Worker === 'undefined') return;
    makeWorker();
    if (worker) worker.postMessage({ id: 0, p: params, opts: CPU_TABLES }); // id 0: no build waits for it, cpuLanded drops it
  }
  const stats = { transmittance: 0, multiScatter: 0, skyView: [0, 0], froxels: 0, skyCube: 0, cpu: 1, mediumChanges: 0, cpuMs: [], cpuPosted: 0, cpuSync: 1 }; // cpuSync: references built on the main thread (the boot's, a test's override, no worker)
  let tablesDirty = true, lastAsked, override = null, glowBase = 0, lastChange = -Infinity, lastStep = null;
  const listeners = new Set();
  const S = createSkyUniforms();
  /** What each sky-view table was built for: { muS, rc, weight, tables } */
  const built = [null, null];
  const lights = { sun: { dir: new Vector3(0, 1, 0), weight: 1 }, moon: { dir: new Vector3(0, 1, 0), weight: 0, active: false } };
  const tmp = new Vector3(), tmp2 = new Vector3();
  // (phase 6: the clouds add their shadow to the haze march when they first load, froxels.setCloudShadow)
  // phase 4: the artificial light (sky glow, the Milky Way) enters the sky and the haze through one named entry point,
  // atm.setArtificialLight; until it is set, the interim city glow of decision 19 stands
  const artificial = { sky: null, haze: null };
  const froxels = createFroxels({ U, A, luts, centre, sky: S, cityGlowNode, artificial }, { n: profile.froxels || 32, terrainShadow });
  const grey = new DataTexture(new Uint8Array([160, 160, 160, 255]), 1, 1, RGBAFormat);
  grey.needsUpdate = true;
  // one texture node, sampled where needed with .sample(): setting its value swaps the map without a new shader
  const moonMap = texture(grey);
  let moonLoad = null;

  const atm = {
    U, A, luts, stats, centre, groundAltitudeM,
    get params() { return params; },
    get medium() { return medium; },
    /** The CPU reference for the current medium (src/sky/atmosphere/cpu.js createAtmosphereCpu). */
    get cpu() { return cpu; },
    /** false: every change of medium goes to the worker, even a single one with the clock still (src/main.js; tests, tools). */
    inFrame: true,
    /**
     * Use this medium (src/weather/medium.js's shape; null: the city's clear air). Returns true when it changed what
     * the tables hold. Which reference lights the frame (the contract of decisions 17 and 24 as it now is: the exposure
     * is a function of the light, and the light is the current medium's once its reference is in):
     *   the clock flowing into the next step (m.stepMs one MEDIUM_STEP_MS from the last), or a change within
     *   MEDIUM_ALONE_MS of the last (a scrub, the slider dragged): the worker builds it, and the previous medium's
     *   reference lights the frames until it lands (at most one step's change: 0.012 EV in the worst recorded hour)
     *   any other change (a seek, a preset, an override, entering the clock state): its reference is taken in this
     *   frame, from the cache or built here (about 160 ms), so that frame has the new light
     * `now` forces either way; atm.inFrame = false sends every change to the worker (tests, tools).
     */
    setMedium(m, { now = null } = {}) {
      if (m === lastAsked && lastAsked !== undefined) return false; // the same object as last time: nothing to compare
      lastAsked = m;
      // the clock flowing into the next step, not a jump: one step on (or back, playing backwards)
      const step = m && Number.isFinite(m.stepMs) ? m.stepMs : null;
      const flowing = step !== null && lastStep !== null && Math.abs(step - lastStep) === MEDIUM_STEP_MS;
      lastStep = step;
      if (override) return false;
      const next = m || defaultMedium(cityId);
      const p = atmosphereParams({ medium: next, groundAltitudeM });
      const k = paramsKey(p);
      medium = next;
      if (k === key) return false;
      params = p; key = k;
      U.set(p);
      tablesDirty = true;
      const t = performance.now();
      if (now ?? (atm.inFrame && !flowing && t - lastChange > MEDIUM_ALONE_MS)) buildCpuNow(p, k); else buildCpu(p, k);
      lastChange = t;
      stats.mediumChanges++;
      for (const fn of listeners) fn('medium');
      return true;
    },
    /**
     * Tests: use these parameters (src/sky/atmosphere/params.js shape) instead of the medium's, and this twilight
     * factor (section 7.4.1; 1 turns the correction off); null goes back to the medium. Altitudes above the ground
     * are kept, so another planet (Bruneton's 6,360 km, for the oracle) works from the same camera.
     */
    setParamsOverride(p, { twilightFactor = 1 } = {}) {
      override = p ? { params: p, twilightFactor } : null;
      lastAsked = undefined;
      const use = p || atmosphereParams({ medium, groundAltitudeM });
      params = use; key = paramsKey(use);
      U.set(use);
      tablesDirty = true;
      // in the frame, as before: tests read the reference at once (the oracle's planet, the validation's media); a build
      // still on its way for an older medium is not used over it, and none waits behind it
      wanted = null;
      if (cpuCache.has(key)) cpu = cpuCache.get(key); else { cpu = createAtmosphereCpu(use, CPU_TABLES); stats.cpuSync++; }
      cpuKey = key; remember(key, cpu);
      stats.cpu++;
    },
    /** A reference for these parameters built here and now, not cached or used (tests: the worker's against it, to the bit). */
    buildCpuReference: (p = params) => createAtmosphereCpu(p, CPU_TABLES),
    /** True while the CPU reference is not yet the current medium's (cpu.worker.js builds it). */
    cpuPending: () => cpuKey !== key || !!building || !!wanted,
    /** True while the haze volume's rebuilt pass has not drawn yet (froxels.js: the volume holds its last contents). */
    hazePending: () => froxels.pending,
    /** Resolves once the CPU reference is the current medium's (settles wait for it: the light follows it). */
    whenCpuReady: () => new Promise((resolve) => { cpuWaiters.push(resolve); cpuSettled(); }),
    /**
     * Section 7.4.1's twilight correction: deleted in T3.8, as that section asks when the uncorrected sky meets the
     * twilight table (tests/unit/sky/twilight.test.js); 1 is no correction. Tests may set another through the override.
     */
    get twilightFactor() { return override ? override.twilightFactor : 1; },
    /**
     * Rebuild every table on the next prepare(): main.js calls it after the warm-up frame (src/render/warmup.js), whose
     * parallel linking skipped the passes. The sky cube waits for it too: drawn inside the warm-up, its programs were
     * deleted while the warm-up still polled them, and the boot never finished.
     */
    invalidate() { tablesDirty = true; warmedUp = true; cubeKey = ''; for (const fn of listeners) fn('invalidate'); },
    /** The sky's uniforms (src/sky/atmosphere/skyNode.js). */
    sky: S,
    /**
     * phase 4: the artificial light's one entry point. `sky({ dir, trueDir, T, viewZenithCos })` returns the pre-exposed
     * rgb added to the sky toward `dir` (the dome and the sky cube), `haze({ view, dist })` the pre-exposed rgb the haze
     * gathers up to `dist` metres along `view` (added per texel of the aerial-perspective volume when it is built),
     * `key()` a string that changes whenever the haze's light does (the volume is rebuilt then). Setting either turns
     * the interim city glow off. Set before the first frame (the nodes are read when the shaders are built).
     */
    setArtificialLight({ sky = null, haze = null, key = null } = {}) { artificial.sky = sky; artificial.haze = haze; artificial.key = key; },
    /** phase 4: the artificial light changed (new sky-glow tables): the sky cube glass reflects is redrawn before the next frame */
    refreshSkyCube() { cubeKey = ''; },
    get artificial() { return artificial; },
    /** Aerial perspective (src/sky/atmosphere/froxels.js): its fog node goes on the scene. */
    froxels,
    /** The key light node's uniforms (src/sky/atmosphere/lightNode.js); the look sets `dir` and `on`. */
    keyLight: keyLightUniforms(centre),
    terrainShadow,
    /** The Moon's albedo map: grey until loadMoonMap() has it (public/data/sky/moon-1k.jpg, the CGI Moon Kit). */
    moonMap,
    /** Load the Moon's map once; resolves when the texture node holds it (or the load failed). */
    loadMoonMap() {
      if (!moonLoad) moonLoad = new TextureLoader().loadAsync('/data/sky/moon-1k.jpg').then((tex) => {
        tex.colorSpace = SRGBColorSpace;
        tex.minFilter = LinearMipmapLinearFilter; tex.magFilter = LinearFilter; tex.generateMipmaps = true;
        moonMap.value = tex;
        S.moonMapMean.value = meanLuminance(tex.image);
        for (const fn of listeners) fn('moon');
        return true;
      }, () => false);
      return moonLoad;
    },
    /**
     * The lights and the exposure for this frame (frame step 44): the Sun and the Moon from env.state (the CelestialState
     * of section 5.4 plus magnitudes), the pre-exposure `exposure`. Sets the sky's uniforms; the tables follow in
     * prepare().
     */
    /** How near the main camera is to the city (1 at its centre, half at 20 km), for the interim glow. */
    nearness: 1,
    /**
     * phase 6: the clouds' area-mean dimming of the light in the haze (the ground's light under them over the clear
     * sky's; 1 with no cloud). Interim, until the froxel march samples the cloud shadow per sample (T6.7).
     */
    cloudLight: 1,
    /** phase 6: the cloud shadow node (src/weather/clouds/shadowLookup.js), set by the clouds at boot; and a key of the
     * clouds' state that rebuilds the haze volume when they change or drift */
    cloudShadow: null,
    /** phase 6: true once the key light's node multiplies the cloud shadow in per fragment (the look then stops scaling
     * the key light by the clouds' mean beam transmission, decision C13) */
    keyLightCloudShadow: false,
    cloudKey: '',
    /** phase 7 (T7.6): the dust wall's state that rebuilds the haze volume when the front moves (the cloud system's) */
    dustKey: '',
    /** phase 6: objects the sky cube draws over the sky (the clouds), and a key that redraws the cube when it changes */
    cubeExtra: { objects: [], key: '' },
    setLights(state, exposure, celestial = null) {
      const sun = state.sun, moon = state.moon;
      const ecl = 1 - eclipsedFractionOf(state, celestial);
      // the atmosphere's light directions (section 7.4.1); the discs use the true directions
      const sa = atmosphereLightDir([sun.dir.x, sun.dir.y, sun.dir.z], atm.twilightFactor);
      lights.sun.dir.set(sa[0], sa[1], sa[2]);
      lights.sun.weight = ecl * exposure;
      const ma = atmosphereLightDir([moon.dir.x, moon.dir.y, moon.dir.z], atm.twilightFactor);
      lights.moon.dir.set(ma[0], ma[1], ma[2]);
      const cm = celestial && celestial.moon ? celestial.moon : moon;
      const phaseDeg = cm.phaseAngleDeg ?? 90;
      const moonLux = luxFromMagnitude(cm.magnitude ?? -10) * oppositionSurge(phaseDeg);
      // a lunar eclipse (T8.1): the Moon's sky follows the disc's mean light; the disc itself is shaded per pixel
      const lunar = cm.eclipse || null;
      lights.moon.weight = (moonLux / SUN_TOA_LUX) * exposure * (lunar ? lunar.light : 1);
      // the Moon's sky is worth a table of its own only when the Sun no longer drowns it
      lights.moon.active = moon.altDeg > -3 && sun.altDeg < 5;
      S.sunAtm.value.copy(lights.sun.dir);
      S.moonAtm.value.copy(lights.moon.dir);
      // the Sun's disc: mean radiance E / (pi alpha^2)
      const a = sun.angularRadiusRad || 0.004675;
      S.sunRadius.value = a;
      // (uneclipsed: in an eclipse the Moon's disc is drawn over it, T8.1, and covers what eclipsedFraction removes)
      const k = exposure / (Math.PI * a * a);
      S.sunRadiance.value.setRGB(SUN_LUX_RGB[0] * k, SUN_LUX_RGB[1] * k, SUN_LUX_RGB[2] * k);
      S.sunTrue.value.copy(trueDir(sun, tmp));
      // the Moon's disc
      const ma2 = moon.angularRadiusRad || 0.0045;
      S.moonRadius.value = ma2;
      S.moonTrue.value.copy(trueDir(moon, tmp));
      // the bite: the Sun's pixels test the Moon's disc only while the two discs touch (no work on any other day)
      S.sunEclipse.value = S.sunTrue.value.distanceTo(S.moonTrue.value) < 1.2 * (a + ma2) ? 1 : 0;
      // the Earth's shadow on the Moon's pixels, only while the Moon is in it
      S.moonEclipse.value = lunar ? 1 : 0;
      if (lunar) {
        S.shadowDir.value.copy(lunar.shadowDir);
        S.umbraRad.value = lunar.umbraRad;
        S.penumbraRad.value = lunar.penumbraRad;
        S.earthToSun.value = lunar.earthToSun;
      }
      // the Sun seen from the Moon: true (unrefracted) directions; refraction bends only the light that reaches us
      trueDir(sun, tmp2).multiplyScalar(SUN_DIST_M).addScaledVector(trueDir(moon, tmp), -(cm.distanceM || 3.844e8)).normalize();
      S.moonLight.value.copy(tmp2);
      const mean = moonDiscIntegral((phaseDeg * Math.PI) / 180, 24);
      const radiance = (moonLux * exposure) / (Math.PI * ma2 * ma2) / Math.max(mean, 1e-4);
      S.moonRadiance.value.setRGB(MOON_RGB[0] * radiance, MOON_RGB[1] * radiance, MOON_RGB[2] * radiance);
      const earthLit = (1 - Math.cos((phaseDeg * Math.PI) / 180)) / 2;
      S.earthshine.value = 0.5 * EARTHSHINE_AT_NEW * earthLit;
      if (celestial && celestial.moon && celestial.moon.orientation) S.moonToFixed.value.copy(celestial.moon.orientation).transpose();
      // the interim city glow (phase 4 replaces it): the zenith's luminance near the city, pre-exposed
      // (times the camera's nearness to the city in prepareSky, which knows the camera that draws: a moving frame used
      // the previous pose's nearness when it was applied here)
      glowBase = artificial.sky || artificial.haze ? 0 : (CITY_GLOW_ZENITH[cityId] ?? CITY_GLOW_ZENITH.lv) * (state.lights.street || 0) * (state.lights.cityFactor ?? 1) * exposure; // phase 4: off once the sky glow is in
      // the ecliptic's pole, for the zodiacal light (T3.7)
      if (celestial && celestial.eqjToScene) S.eclipticPole.value.copy(ECLIPTIC_POLE_EQJ).applyMatrix3(celestial.eqjToScene).normalize();
      // planets: point sources above the atmosphere
      PLANETS.forEach((name, i) => {
        const p = celestial && celestial.planets ? celestial.planets[name] : null;
        if (!p) { S.planetFlux[i].value = 0; return; }
        S.planetDirs[i].value.copy(trueDir(p, tmp));
        S.planetFlux[i].value = luxFromMagnitude(p.magnitude) * exposure;
      });
    },
    /** Before the scene is drawn: rebuild what is out of date. `camera`: the camera about to draw. */
    prepare(camera = null) {
      if (tablesDirty) {
        luts.buildTransmittance(); stats.transmittance++;
        luts.buildMultiScatter(); stats.multiScatter++;
        tablesDirty = false;
        built[0] = built[1] = null;
        for (const fn of listeners) fn('tables');
      }
      // the sky follows whichever camera draws: the map's (its view tiles move that same camera), Drive's own
      // (pipeline.setCamera), a test's
      if (camera) { prepareSky(camera); prepareCube(camera); }
      if (camera) prepareFroxels(camera);
    },

    /** What each sky-view table was last built for ({ muS, rc, weight }; tests and tools). */
    get builtSky() { return built.map((b) => (b ? { ...b } : null)); },
    /** Whether a table rebuild is waiting (loop.settle-style checks). */
    get pending() { return tablesDirty; },
    /** World position (metres) -> radius from the planet's centre (km). */
    radiusOf(pos) { return pos.distanceTo(centre) / 1000; },
    /** World position (metres) -> altitude above the ground sphere (metres). */
    altitudeOf(pos) { return pos.distanceTo(centre) - (EFFECTIVE_RADIUS + groundAltitudeM); },
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    dispose() { luts.dispose(); froxels.dispose(); listeners.clear(); },
  };
  /** The sky-view tables for the camera's altitude and the current lights. */
  /**
   * The sky cube that glass reflects (T3.5, T3.9; src/render/materials/shared.js skyCubeTarget): the same sky as the
   * background, 64 pixels a face, redrawn when the sky's tables or their scales change, or the Moon's map arrives.
   */
  let cube = null, cubeKey = '', moonLoaded = 0;
  listeners.add((what) => { if (what === 'moon') moonLoaded++; });
  let warmedUp = false;
  function prepareCube(camera) {
    if (!warmedUp) return;
    const key = `${stats.skyView.join(',')}|${S.scaleSun.value.toPrecision(3)}|${S.scaleMoon.value.toPrecision(3)}|${moonLoaded}|${atm.cubeExtra.key}`; // phase 6: the clouds' key
    if (key === cubeKey) return;
    cubeKey = key;
    if (!cube) {
      const scene = new Scene();
      scene.backgroundNode = skyNode(atm, S, positionWorldDirection, { moonMap });
      cube = { scene, camera: new CubeCamera(1, 10, skyCubeTarget) };
    }
    // phase 6: what else the sky cube shows (the clouds' shells), added once
    for (const o of atm.cubeExtra.objects) if (o.parent !== cube.scene) cube.scene.add(o);
    camera.getWorldPosition(cube.camera.position);
    cube.camera.updateMatrixWorld();
    cube.camera.update(renderer, cube.scene);
    stats.skyCube++;
  }

  /** The aerial-perspective volume for the camera about to draw (every camera: the view tiles have their own). */
  function prepareFroxels(camera) {
    const moonOn = lights.moon.active ? lights.moon.weight : 0;
    // phase 6: the clouds dim the sky's light in the haze (its multiple scattering); the Sun's own light there is
    // shadowed per sample by the cloud shadow map (T6.7); the key changes as the clouds change or drift
    const cl = atm.cloudLight;
    froxels.uniforms.cloudMs.value = cl;
    const key = `${stats.transmittance}|${lights.sun.dir.toArray().map((v) => v.toFixed(5))}|${lights.moon.dir.toArray().map((v) => v.toFixed(5))}|${lights.sun.weight.toPrecision(5)}|${moonOn.toPrecision(5)}|${cl.toPrecision(4)}|${atm.cloudKey}|${atm.dustKey}`
      + (artificial.key ? `|${artificial.key()}` : ''); // phase 4: the haze's artificial light is in the volume
    const drew = froxels.build(renderer, camera, {
      key, sun: lights.sun.dir, moon: lights.moon.dir,
      sunWeight: luts.skyLux.map((x) => x * lights.sun.weight),
      moonWeight: luts.skyLux.map((x, i) => x * moonOn * MOON_TINT[i]),
      radiusShiftKm: params.bottomRadius - (EFFECTIVE_RADIUS + groundAltitudeM) / 1000,
    });
    if (drew) stats.froxels++;
    atm.keyLight.radiusShift.value = params.bottomRadius - (EFFECTIVE_RADIUS + groundAltitudeM) / 1000;
  }

  function prepareSky(camera) {
    camera.getWorldPosition(tmp);
    atm.nearness = 1 / (1 + (Math.hypot(tmp.x, tmp.z) / 20000) ** 2);
    S.cityGlow.value = glowBase * atm.nearness;
    // the camera's altitude above the ground sphere, on the atmosphere's own planet
    const rc = params.bottomRadius + Math.max((tmp.distanceTo(centre) - EFFECTIVE_RADIUS - groundAltitudeM) / 1000, 0.0005);
    const up = tmp.sub(centre).normalize();
    S.up.value.copy(up);
    const altKm = rc - params.bottomRadius;
    const want = [
      { muS: up.dot(lights.sun.dir), weight: lights.sun.weight, on: true },
      { muS: up.dot(lights.moon.dir), weight: lights.moon.weight, on: lights.moon.active },
    ];
    for (let k = 0; k < 2; k++) {
      const w = want[k], b = built[k];
      if (!w.on) { (k === 0 ? S.scaleSun : S.scaleMoon).value = 0; continue; }
      const stale = !b || Math.abs(b.muS - w.muS) > 2e-4 || Math.abs(b.rc - rc) > Math.max(0.02, 0.02 * altKm)
        || !(w.weight / b.weight < SCALE_RANGE && b.weight / w.weight < SCALE_RANGE);
      if (stale && w.weight > 0) {
        // the Moon's light is the Sun's, reddened (MOON_RGB / SUN_RGB per channel, luminance kept)
        const tint = k === 1 ? MOON_TINT : [1, 1, 1];
        luts.buildSkyView(k, { rcKm: rc, muS: w.muS, weight: luts.skyLux.map((x, i) => x * w.weight * tint[i]) });
        built[k] = { muS: w.muS, rc, weight: w.weight };
        stats.skyView[k]++;
      }
      const b2 = built[k];
      (k === 0 ? S.scaleSun : S.scaleMoon).value = b2 && b2.weight > 0 ? w.weight / b2.weight : 0;
      if (k === 0 && b2) S.rc.value = b2.rc;
    }
  }

  setTimeout(warmCpu, 0);
  return atm;
}

/** Mean linear luminance of an sRGB image (a 64 x 32 copy), or 1 without a canvas. */
function meanLuminance(image) {
  try {
    const c = new OffscreenCanvas(64, 32).getContext('2d', { willReadFrequently: true });
    c.drawImage(image, 0, 0, 64, 32);
    const px = c.getImageData(0, 0, 64, 32).data;
    const lin = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += 0.2126 * lin(px[i]) + 0.7152 * lin(px[i + 1]) + 0.0722 * lin(px[i + 2]);
    return sum / (px.length / 4) || 1;
  } catch { return 1; }
}

/** A body's true (unrefracted) direction from its azimuth and true altitude. */
function trueDir(body, out) {
  const az = (body.azDeg * Math.PI) / 180, alt = ((body.trueAltDeg ?? body.altDeg) * Math.PI) / 180;
  return out.set(Math.sin(az) * Math.cos(alt), Math.sin(alt), -Math.cos(az) * Math.cos(alt));
}
void Matrix3;
