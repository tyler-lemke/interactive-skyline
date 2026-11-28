// The honest night (plan 01, phase 4): ties the night's parts together for the app.
//   stars          src/sky/stars.js (T4.1, T4.2, T4.10)
//   Milky Way      src/sky/milkyWay.js (T4.3), in the sky's dome
//   night lights   the grid and the ground's emission (T4.4; src/sky/nightlights.js, nightlightsGpu.js); env.nightlights
//   registry       every building's light (T4.5; src/sky/lightRegistry.js); env.lights
//   sky glow       the city's light in the sky and the haze (T4.6; src/sky/skyglow.js), through the atmosphere's one
//                  entry point (atm.setArtificialLight), in place of decision 19's interim glow
//   lights-out     env.setCityFactor, the readout (T4.8; src/ui/skyPopover.js shows them)
//   the beam       src/sky/beam.js (T4.9)
//   the prior      the city's terms of the exposure prior from the grid and the registry, recomputed when the lights
//                  change (cityTerms(); src/render/look.js reads them), never from the view
// createNightSky() runs at boot, before the look builds the sky's dome; attachCity() once the city's buildings exist.
import { Vector3 } from 'three';
import { createSkyglow, emitterZenith } from './skyglow.js';
import * as G from './skyglow.cpu.js';
import { createStars } from './stars.js';
import { createMilkyWay, LOAD_BELOW_MAG } from './milkyWay.js';
import { createLightRegistry, registerBuildings, registerBuildingsSliced, restHourCurve } from './lightRegistry.js';
import { ground, setGroundEmission, setGroundMap, setDrawnMask, toUV } from './nightlightsGpu.js';
import { mapBox } from './groundMap.js';
import { limitingMagnitude, bortleClass, milkyWayVisible } from './visibility.js';
import { zonedParts } from '../core/time.js';
import { luminanceFromEv100, magArcsec2FromCdM2, cdM2FromMagArcsec2, luxFromMagnitude } from '../core/units.js';
import { SUN_LUX_RGB, SUN_TOA_LUX, luminanceOf, atmosphereLightDir } from './atmosphere/params.js';
import { MOON_RGB, oppositionSurge } from './atmosphere/index.js';
import { PHOTOMETRY } from '../render/photometry.js';

/** The natural sky's zenith (airglow, zodiacal light, starlight) when the atmosphere gives none lower. */
const NATURAL_ZENITH_CDM2 = cdM2FromMagArcsec2(21.8);
/** Stars are drawn once the Sun is this far down (all of them are invisible above it anyway). */
const STARS_BELOW_DEG = -1;
const smooth01 = (x) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
/**
 * Above this altitude of the Sun the city's glow is not drawn (its weights are 0: against a sky of thousands of cd/m2 its
 * hundredths are nothing, and drawn by day the volume's arrival changed the day's pixels and asked for frames); it
 * comes in by GLOW_RAMP_DEG lower. The city's lights and the worker's volume are made after the boot's fill-rate
 * benchmark (src/render/setupQuality.js benchDone), by day too: run beside it they made it read slow and drop the
 * quality a tier (the shadows' journey check, after the join).
 */
export const NIGHT_PREP_BELOW_DEG = 8;
/**
 * What lands from a worker while the city's lights are on comes in over this long (the ground's fine map over the grid,
 * the sky glow from nothing). Shown at once, each stepped the picture in one frame: jumping from day to night the fine
 * map's arrival was +25 % of the frame's mean in Salt Lake City and +214 % in Las Vegas, the sky glow's +14 % and
 * +53 % (26 November 2026; under load the map landed in the middle of T1.4's dusk scrub, 7.7 % against its 3 %).
 * Landing by day, unseen, they are simply in.
 */
export const ARRIVE_MS = 600;
const GLOW_RAMP_DEG = 4;
const MOON_TINT = MOON_RGB.map((x, i) => x / (SUN_LUX_RGB[i] / SUN_TOA_LUX));

export function createNightSky(app) {
  const { atmosphere: atm, env, scene, loop, invalidate, pipeline, settings } = app;
  const levelNow = () => (app.quality ? app.quality.level : 'high');
  const spec = G.volumeSpec({ n: 64, levels: 16 });
  // new tables change the sky that glass reflects too (the atmosphere's sky cube is redrawn from the same sky node)
  const skyglow = createSkyglow({ renderer: app.renderer, invalidate, spec, onTables: () => { if (atm.refreshSkyCube) atm.refreshSkyCube(); },
    mayAskForFrame: () => !(app.drive && app.drive.active) }); // drive seam: the drive's settle draws the frame
  const milky = createMilkyWay({ sky: atm.sky });
  // the one entry point: the city's glow and the faint sky in the dome, the glow in the haze (decision 19 ends here)
  atm.setArtificialLight({
    sky: (ctx) => skyglow.nodes.sky(ctx).add(milky.node(ctx)),
    haze: (ctx) => skyglow.nodes.haze(ctx),
    // the aerial-perspective volume holds the haze's share: rebuilt when the tables, the weights or the exposure move
    key: () => skyglow.key(),
  });
  const stars = createStars({ atm, skyglow });
  // first: the camera's tables are drawn before the atmosphere builds the haze volume (which reads them) and its sky cube
  pipeline.prepare.unshift((cam) => skyglow.prepare(cam));
  atm.on((what) => { if (what === 'medium' && city.emission) skyglow.setMedium(G.glowMedium(atm.params), city.gamma); });

  const registry = createLightRegistry({ photometry: { glowCdM2PerUnit: PHOTOMETRY.glowCdM2PerUnit, ledCdM2: PHOTOMETRY.ledCdM2, ledNightDim: PHOTOMETRY.ledNightDim } });
  env.lights = registry;
  const city = { loaded: false, emission: null, k: null, gamma: 0, ledFactor: 1, meta: null, lights: null, nl: null, terms: null, beamSpec: null };
  const nightlightsApi = {
    radiance: (x, z) => (city.nl ? city.nl.radiance(x, z) : 0),
    baseRadiance: (x, z) => (city.nl ? city.nl.baseRadiance(x, z) : 0),
    upwardLuminance: (x, z) => (city.nl ? city.nl.upwardLuminance(x, z) : 0),
    groundEmission: (x, z) => (city.nl ? city.nl.groundEmission(x, z) : 0),
    get texture() { return ground.emission.value; },
    toUV,
    setDrawnMask,
    setLampCells(cells) { city.lampOverride = cells; if (city.loaded) rebuildEmission(); },
    get source() { return city.meta ? city.meta.source || 'VNP46A4' : null; },
  };
  env.nightlights = nightlightsApi;

  let beam = null;
  const reducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  const st = { hourKey: NaN, hour: 0, eqjKey: NaN, eqj: null, readout: null, readoutKey: '', bgKey: '', bgGrid: null, lastTwinkleS: 0, twinkleBase: 0 };

  // ---------------------------------------------------------------- per frame (step 45: after the look's lights)
  /** The channel weights (street lamps, the rest, the buildings) of a state: cityFactor x switch-on x the hour's curve. */
  function weightsOf(s) {
    const t = s.timeMs;
    if (Math.floor(t / 60000) !== st.hourKey) {
      st.hourKey = Math.floor(t / 60000);
      const p = zonedParts(t, app.city.tz);
      st.hour = p.hour + p.minute / 60;
    }
    const cf = s.lights.cityFactor ?? 1;
    return [cf * s.lights.street, cf * s.lights.street * restHourCurve(st.hour), cf * s.lights.windows];
  }
  // the arrivals' ramps (ARRIVE_MS): t0 null until the first frame after landing; -1 = landed unseen, fully in
  const arrive = { mapT0: null, glowT0: null, glowIn: 1, hold: false };
  const ramp = (t0, nowMs) => (t0 === -1 ? 1 : smooth01((nowMs - t0) / ARRIVE_MS));
  /** Whether something that landed is still coming in (the loop keeps drawing; ready() and Drive's settle wait). */
  const arriving = () => (city.mapLanded && ground.mapIn.value < 1) || (skyglow.landed && arrive.glowIn < 1);
  function frame(f) {
    const s = env.state;
    if (!s) return;
    const t = s.timeMs;
    const nowMs = f && Number.isFinite(f.nowMs) ? f.nowMs : performance.now();
    if (!st.benchHooked && app.quality) { st.benchHooked = true; benchWait().then(() => { st.benchOver = true; askFrame(); }); }
    const w = weightsOf(s);
    if (city.requested && !cityPromise && st.benchOver && s.sun.trueAltDeg < NIGHT_PREP_BELOW_DEG) attachCityNowOnce();
    const dayFade = smooth01((NIGHT_PREP_BELOW_DEG - s.sun.trueAltDeg) / GLOW_RAMP_DEG); // 0 by day
    // the sky glow comes in from its landing (never quite from 0: with every weight 0 the glow counts as off, and what
    // waits for a visible glow would stop waiting for one frame). Until it lands the weights are whole: they start it
    if (skyglow.landed && (arrive.glowT0 === null || arrive.glowIn < 1)) {
      if (arrive.hold) arrive.glowIn = 0.02; // (a test holds what landed at its start)
      else {
        if (arrive.glowT0 === null) arrive.glowT0 = (w[0] + w[1] + w[2]) * dayFade > 1e-6 ? nowMs : -1;
        arrive.glowIn = Math.max(0.02, ramp(arrive.glowT0, nowMs));
      }
    }
    const gi = skyglow.landed ? arrive.glowIn : 1;
    skyglow.setWeights(w[0] * dayFade * gi, w[1] * dayFade * gi, w[2] * dayFade * gi);
    ground.weights.value.set(w[0], w[1]);
    // and the ground's fine map over the grid (bakeGround starts it at 0 when the lights are on)
    if (city.mapLanded && ground.mapIn.value < 1 && !arrive.hold) {
      if (arrive.mapT0 === null) arrive.mapT0 = nowMs;
      ground.mapIn.value = ramp(arrive.mapT0, nowMs);
    }
    if (t !== st.eqjKey) { st.eqjKey = t; st.eqj = env.ephemeris.eqjToScene ? env.ephemeris.eqjToScene(t) : null; }
    const night = s.sun.trueAltDeg < STARS_BELOW_DEG;
    // fetched with the rest of the night's preparation (the Sun under NIGHT_PREP_BELOW_DEG), so a dusk watched with the
    // clock running finds the mesh and its program ready before the first star shows (by day nothing is fetched)
    if (s.sun.trueAltDeg < NIGHT_PREP_BELOW_DEG && !stars.loaded && st.benchOver) stars.load(scene).then((ok) => { if (ok) invalidate(); });
    // twinkle (T4.10): only while the clock plays at up to 10 times real speed (which already asks for frames), on
    // High and Ultra, not under reduced motion. It depends on the state alone, never on how the loop happens to be
    // running (that made two captures of one paused instant differ, Drive's same-pose checks), and its time is the
    // simulation's, so an instant always shows the same stars and a paused clock holds them still
    const twinkleOk = levelNow() !== 'low' && !reducedMotion.matches && !settings.reduceFlashes && settings.twinkle !== false
      && app.clock.playing && Math.abs(app.clock.rate) <= 10;
    st.lastTwinkleS = (t / 1000) % 86400;
    const look = app.look ? app.look.current : null;
    stars.update({ eqjToScene: st.eqj, adaptationCdM2: look ? luminanceFromEv100(look.priorEv) : 0.001, naturalZenithCdM2: NATURAL_ZENITH_CDM2,
      on: night ? 1 : 0, twinkle: twinkleOk ? 1 : 0, timeS: st.lastTwinkleS,
      // the darkest background any star can have: the natural sky and half the darkest glow in the twin's table
      darkestCdM2: NATURAL_ZENITH_CDM2 + 0.5 * skyglow.darkestSky() });
    milky.update(st.eqj, s.sun.trueAltDeg < -6);
    holdExtras();
    if (beam) {
      beam.update({ physical: levelNow() !== 'low', night: s.lights.signs > 0.01 });
      if (!beamPrime.compiled && beam.mesh.visible) { beam.mesh.visible = false; askFrame(); } // drawn once its program is built
    }
    // the faint sky loads the first time the zenith is darker than 19 mag/arcsec2 (section 9.3)
    if (!milky.loaded && night && st.benchOver) {
      const z = zenithParts();
      // uploaded as soon as it is decoded, in a task of its own, not inside the first frame that samples it (the sky cube)
      if (z && magArcsec2FromCdM2(z.total) > LOAD_BELOW_MAG) milky.load(levelNow() === 'low' ? '2k' : '4k').then((ok) => {
        if (ok && milky.texture && app.renderer && app.renderer.initTexture) app.renderer.initTexture(milky.texture);
        if (ok) invalidate();
      });
    }
  }
  // no vote for frames of its own: a result from the worker asks for one frame when it lands (frames drawn while waiting
  // made Drive's same-pose frames differ: the atmosphere's lazy table rebuilds depend on which frames were drawn);
  // tests and tools wait with ready()
  // (but for an arrival's ramp: thirty frames a second for ARRIVE_MS, once)
  loop.add({ update: frame, demand: () => (arriving() ? 'animated' : 'idle') }, 45);
  // work that will ask for its frame when it lands (the worker's rebuild, the ground's bake, the night's modules and
  // files): loop.settle() waits for it (src/render/frameLoop.js pending), so a test that settles and then counts frames
  // or takes a picture does not race it; no frame is asked for while it waits
  if (loop.pending) loop.pending(() => (skyglow.pending && skyglow.visible()) || city.baking || (stars.loading && !stars.loaded) || starsCompiling() || extrasHeld() || (milky.loading && !milky.loaded));
  // the stars' program, built without blocking (the technique of src/render/warmup.js): in the first frame after the
  // mesh exists, the renderer is handed a list for its pipelines' promises, so the stars' pipeline is started
  // asynchronously (WebGPU's createRenderPipelineAsync, the WebGL2 backend's parallel linking) and the mesh, not ready,
  // is skipped; they are drawn from the frame after the promises resolve. Built in the frame that first drew them, the
  // program took that frame to 24 to 52 ms on the WebGL2 backend (the first dusk frame). Not in a frame another
  // compile has hooked (the clouds'): the next one
  // The Luxor beam's scattered-light mesh the same way (the night's eighth pass: built in the frame that first drew it,
  // 15 to 75 ms on the WebGL2 backend), and never two in one frame: one part primes per frame, the stars first.
  let primeHook = null;
  const beamPrime = { compiled: false, building: null };
  const starsCompiling = () => !!stars.mesh && !stars.compiled;
  const beamCompiling = () => !!beam && !beamPrime.compiled && !!env.state && env.state.sun.trueAltDeg < NIGHT_PREP_BELOW_DEG;
  let starsBuilding = null;
  const parts = [
    { mesh: () => stars.mesh, ready: () => stars.compiled || !!starsBuilding, done: (p) => { starsBuilding = p.then(() => { stars.compiled = true; starsBuilding = null; invalidate(); }); } },
    // the beam only when the night is near (attached by day for a test's ready(), it waits: an idle day stays idle)
    { mesh: () => (beam && env.state && env.state.sun.trueAltDeg < NIGHT_PREP_BELOW_DEG ? beam.mesh : null), ready: () => beamPrime.compiled || !!beamPrime.building, done: (p) => { beamPrime.building = p.then(() => { beamPrime.compiled = true; beamPrime.building = null; invalidate(); }); } },
  ];
  // The attractions' night-only extras (src/attractions.js is generated: primed from here, not edited there). They follow
  // the Night setting, so switching the pinned night on showed them in the next frame and built their programs in it
  // (the Luxor beam's stand-in, "Luxor Sky Beam": nightArrival.spec.js). Each is kept hidden while it wants to show and
  // its program is not built, and takes its turn after the stars and the beam, one part a frame.
  const nightExtras = []; // { mesh, compiled, building, held }
  const extrasHeld = () => nightExtras.some((x) => x.held);
  function holdExtras() {
    for (const x of nightExtras) {
      // given back as the Night setting has it now (an extra that names a building is set again by attractions.js each tick)
      if (x.compiled) { if (x.held) { x.held = false; x.mesh.visible = !!(app.settings && app.settings.night); } continue; }
      if (x.held && !(app.settings && app.settings.night)) { x.held = false; continue; } // the night switched off while it waited
      if (x.mesh.visible) { x.mesh.visible = false; x.held = true; invalidate(); }
    }
  }
  pipeline.around.push((on) => {
    const P = app.renderer && app.renderer._pipelines;
    if (!P) { if (stars.mesh) stars.compiled = true; if (beam) beamPrime.compiled = true; return; }
    if (on) {
      const plain = Object.getPrototypeOf(P).updateForRender;
      if (primeHook || P.updateForRender !== plain) return;
      let part = parts.find((x) => x.mesh() && !x.ready());
      if (!part) {
        const x = nightExtras.find((e) => e.held && !e.compiled && !e.building);
        if (x) part = { mesh: () => x.mesh, done: (p) => { x.building = p.then(() => { x.compiled = true; x.building = null; holdExtras(); invalidate(); }); } };
      }
      if (!part) return;
      const promises = [], mesh = part.mesh();
      P.updateForRender = (renderObject) => P.getForRender(renderObject, promises);
      // its colour is 0 until the night (the stars' `on`, the beam's): nothing is seen if it draws
      const was = mesh.visible; mesh.visible = true;
      primeHook = { promises, plain, part, mesh, was };
    } else if (primeHook) {
      const { promises, plain, part, mesh, was } = primeHook;
      P.updateForRender = plain;
      mesh.visible = was;
      part.done(Promise.all(promises));
      primeHook = null;
    }
  });
  /** The boot's fill-rate benchmark has run: the night's GPU and worker work may begin (setupQuality.js benchDone). */
  /** A frame only if the night is near: by day the city's light changes nothing on screen (an idle day stays idle). */
  const askFrame = () => { const s = env.state; if (!s || s.sun.trueAltDeg < NIGHT_PREP_BELOW_DEG) invalidate(); };
  const benchWait = () => (app.quality && app.quality.benchDone) || Promise.resolve();

  // ---------------------------------------------------------------- the city
  let cityPromise = null;
  const NL = { createNightLights: null }; // the night-lights module, loaded with the city's lights
  let cityAttached; const cityAttachedP = new Promise((r) => { cityAttached = r; }); // whenever the city is attached
  /**
   * Ask for the city's lights (main.js, once the buildings exist): made when the night first comes near (the Sun under
   * NIGHT_PREP_BELOW_DEG, after the boot's benchmark), or at once when ready() is awaited, and the worker's volume after
   * them. Daylight fetches, decodes and uploads nothing of the night's (the follow-up of phase 4: by day the boot made
   * 15 more requests in Las Vegas and held 8 more textures than before the night).
   */
  function attachCity() {
    city.requested = true;
    invalidate(); // the next frame decides
  }
  function attachCityNowOnce() {
    if (cityPromise) return cityPromise;
    city.loading = true;
    cityPromise = attachCityNow().finally(() => { city.loading = false; cityAttached(); });
    cityPromise.then((ok) => { if (ok) skyglow.start(); });
    return cityPromise;
  }
  async function attachCityNow() {
    const base = `/data/${app.cityId}/`;
    const get = (f, kind = 'json') => fetch(base + f).then((r) => { if (!r.ok) throw new Error(`${f}: ${r.status}`); return kind === 'json' ? r.json() : r.arrayBuffer(); });
    let meta, lights, lampMeta;
    try {
      [meta, lights, lampMeta] = await Promise.all([get('nightlights.json'), get('lights.json').catch(() => null), get('lamp-cells.json').catch(() => null)]);
    } catch (e) { console.warn('no night-lights grid for this city; the night has no city light', e.message); return false; }
    const [metroBuf, lampBuf] = await Promise.all([get(meta.grids.metro.file, 'bin'), lampMeta ? get(lampMeta.file, 'bin').catch(() => null) : null]);
    await benchWait(); // the boot's fill-rate benchmark first (src/render/setupQuality.js)
    const { decodeNightLightsGrid, decodeLampCells, createNightLights } = await import('./nightlights.js'); // with the night
    NL.createNightLights = createNightLights;
    city.meta = meta;
    city.lights = lights;
    city.metro = decodeNightLightsGrid(meta.grids.metro, metroBuf);
    city.lamps = lampBuf ? decodeLampCells(lampMeta, lampBuf) : null;
    const cal = (lights && lights.calibration) || {};
    city.k = cal.k ?? meta.calibration?.k ?? 371;
    city.gamma = cal.gamma ?? 0;
    city.ledFactor = cal.ledFactor ?? 1;
    city.facadeEscape = cal.facadeEscape ?? 1;
    city.beamSpec = lights && lights.specials ? lights.specials.find((x) => x.distribution === 'beam') : null;
    await registerTallSliced();
    registerSpecials();
    // the registry and the emission grid in tasks of their own: one task held a frame 170 to 310 ms (the night's eighth
    // pass; with the ground map's photo cut and buildingLight's accessors, both since moved)
    await new Promise((r) => setTimeout(r, 0));
    city.loaded = true;
    rebuildEmission();
    app.events.on('buildings:changed', (e) => onEdit(e));
    app.events.on('buildings:rebuilt', () => { registerTall(); rebuildEmission(); });
    return true;
  }

  let unregisterTall = null;
  /** registerTall in slices (the attach, when the night's preparation begins); an edit's rebuild stays synchronous. */
  async function registerTallSliced() {
    if (unregisterTall) unregisterTall();
    const isLandmark = (t) => (t.mesh.material.userData && t.mesh.material.userData.buildingVariant === 'landmark') || !!t.mesh.geometry.getAttribute('glow');
    const r = await registerBuildingsSliced(registry, app.tall, { photometry: registry.photometry, isLandmark });
    unregisterTall = r.unregister;
    syncStates();
  }
  function registerTall() {
    if (unregisterTall) unregisterTall();
    const photometry = registry.photometry;
    const isLandmark = (t) => (t.mesh.material.userData && t.mesh.material.userData.buildingVariant === 'landmark') || !!t.mesh.geometry.getAttribute('glow');
    const r = registerBuildings(registry, app.tall, { photometry, isLandmark });
    unregisterTall = r.unregister;
    syncStates();
  }
  /**
   * The upward specials of lights.json (the second pass: the Fountains of Bellagio), registered with the city so the
   * grid gives up their share in its first build: at their centre (metres east and north), hidden and moved with their
   * building like any emitter (src/fountain.js and src/attractions.js are left as they are).
   */
  function registerSpecials() {
    const list = (city.lights && city.lights.specials ? city.lights.specials : []).filter((x) => x.distribution === 'upward' && x.center);
    if (!list.length) return;
    registry.register(list.map((x) => ({ id: x.id, buildingId: x.buildingId, name: x.name, position: [x.center[0], 2, -x.center[1]],
      intensityCd: x.lumens / Math.PI, lumens: x.lumens, distribution: 'upward', inSatellite: x.inSatellite !== false })));
  }
  function syncStates() {
    for (const t of app.tall) registry.setBuildingState(t.data.id, { visible: t.mesh.visible, dx: t.offset.x, dz: t.offset.z });
  }

  /** The emission grid from the satellite's grid less the registry's share, split with the lamp cells. */
  function rebuildEmission() {
    const g = city.metro;
    const share = registry.satelliteShare(g, city.k);
    const { base, capped } = registry.baseRadiance(g.radiance, share);
    city.baseCapped = capped;
    city.nl = NL.createNightLights({ meta: { ...city.meta, calibration: { ...(city.meta.calibration || {}), k: city.k } }, metro: g, k: city.k, base });
    const cells = city.lampOverride || city.lamps;
    const lamps = cells ? { sodium: cells.sodiumLm, led: cells.ledLm, other: cells.otherLm } : null;
    const em = G.buildEmission({ grid: { x0: g.x0, y0: g.y0, step: g.step, nx: g.nx, ny: g.ny }, radiance: base, ratio: g.ratio, lamps, k: city.k, ledFactor: city.ledFactor });
    city.emission = em;
    city.share = share;
    setGroundEmission(em);
    city.baking = true;
    // the fine map, in a worker; started in a task of its own (cutting the photo to the map's size is synchronous work,
    // 25 to 35 ms, that the attach's first frame paid on top of the registry and the grid: the night's eighth pass)
    city.bake = new Promise((r) => setTimeout(r, 0)).then(bakeGround).finally(() => { city.baking = false; });
    const streetLumens = cells ? sums(cells) : null;
    skyglow.setSources({ emission: em, emitters: glowEmitters(), medium: G.glowMedium(atm.params), gamma: city.gamma, streetLumens });
    city.terms = cityTermsFrom(em);
    // the anchor: this city as built, nothing hidden (a rebuild after an edit or a new cutoff keeps the first one)
    if (!city.anchor) city.anchor = { ...city.terms, buildingLm: city.terms.allBuildingLm };
    askFrame();
  }
  const sums = (c) => ({ sodium: sum(c.sodiumLm), led: sum(c.ledLm), other: sum(c.otherLm) });
  const sum = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
  /**
   * The registry's emitters in the volume: facades, and upward points as faces looking up; a tower's light scaled by
   * the calibration's facade escape fraction (the share that leaves the street canyon for the sky: lights.json).
   */
  const escaped = (e) => { const f = city.facadeEscape; return f === 1 ? e : { ...e, intensityCd: e.intensityCd * f, upCd: (e.upCd || 0) * f }; };
  const glowEmitters = () => registry.current().filter((e) => e.distribution === 'facade' || e.distribution === 'upward')
    .map((e) => (e.distribution === 'upward' ? { ...e, intensityCd: 0, upCd: e.intensityCd } : escaped(e)));

  function onEdit() {
    syncStates();
    skyglow.setEmitters(glowEmitters());
    city.terms = city.emission ? cityTermsFrom(city.emission) : null;
  }

  // ---------------------------------------------------------------- the ground's fine map (groundMap.js)
  /** The map's side (m) and texels: 40 km about the city's light at 20 m (40 m on Low), whole 500 m cells. */
  const MAP_SIZE_M = 40000;
  let groundWorker = null, bakeId = 0, lampsP = null;
  /** The city's street lamps (Drive's lamp product, where the city has one): positions and lumens, enclosed ones left out. */
  function lampsOnce() {
    if (!lampsP) {
      const base = `/data/${app.cityId}/`;
      // only the file lights.json names (a city without a lamp product asks for nothing: a 404 is a console error)
      const named = city.lights && city.lights.lampProduct ? city.lights.lampProduct.file : null;
      if (!named) { lampsP = Promise.resolve(null); return lampsP; }
      lampsP = fetch(base + named).then((r) => (r.ok ? r.json() : null)).then(async (meta) => {
        if (!meta) return null;
        const buf = await fetch(base + (meta.file || 'lamps-drive.bin')).then((r) => r.arrayBuffer());
        const { decodeLampPack } = await import('../drive/lights/pack.js');
        const p = decodeLampPack(meta, buf);
        let n = 0; for (let i = 0; i < p.count; i++) if (!p.enclosed[i]) n++;
        const x = new Float32Array(n), y = new Float32Array(n), lumens = new Float32Array(n);
        for (let i = 0, k = 0; i < p.count; i++) if (!p.enclosed[i]) { x[k] = p.x[i]; y[k] = p.y[i]; lumens[k] = p.lumens[i]; k++; }
        return { x, y, lumens };
      }).catch(() => null);
    }
    return lampsP;
  }
  /** Bake the fine map in a worker and set it; resolves when it is shown (or could not be made). */
  async function bakeGround() {
    const em = city.emission;
    if (!em || typeof Worker === 'undefined') return false;
    const id = ++bakeId;
    const n = levelNow() === 'low' ? MAP_SIZE_M / 40 : MAP_SIZE_M / 20;
    const box = mapBox(em, MAP_SIZE_M);
    const img = app.terrain && app.terrain[0] && app.terrain[0].map ? app.terrain[0].map.image : null;
    const g = app.terrainMeta && app.terrainMeta.grids ? app.terrainMeta.grids.far : null;
    let photo = null;
    try {
      if (img && g && typeof createImageBitmap === 'function') {
        // the box cut out of the photo at the map's size by the browser (its top row is north)
        const pw = (g.nx - 1) * g.step, ph = (g.ny - 1) * g.step, W = img.width, H = img.height;
        const sx = ((box[0] - g.x0) / pw) * W, sy = ((g.y0 + ph - (box[1] + box[2])) / ph) * H, sw = (box[2] / pw) * W, sh = (box[2] / ph) * H;
        photo = { bitmap: await createImageBitmap(img, sx, sy, sw, sh, { resizeWidth: n, resizeHeight: n, resizeQuality: 'high' }), rect: [box[0], box[1], box[2], box[2]] };
      }
    } catch { photo = null; }
    const lamps = await lampsOnce();
    if (id !== bakeId) { if (photo) photo.bitmap.close(); return false; }
    try { groundWorker ||= new Worker(new URL('./groundMap.worker.js', import.meta.url), { type: 'module' }); } catch { return false; }
    const res = await new Promise((resolve) => {
      groundWorker.onmessage = (ev) => resolve(ev.data);
      groundWorker.onerror = (e) => { console.warn('ground map bake failed', e.message); resolve(null); };
      const msg = { id, n, box, photo, em: { x0: em.x0, y0: em.y0, step: em.step, nx: em.nx, ny: em.ny, street: { a: Float32Array.from(em.street.a) }, rest: { a: Float32Array.from(em.rest.a) } },
        lamps: lamps ? { x: lamps.x.slice(), y: lamps.y.slice(), lumens: lamps.lumens.slice() } : null };
      groundWorker.postMessage(msg, photo ? [photo.bitmap] : []);
    });
    if (!res || res.id !== bakeId) return false;
    if (!city.mapLanded) {
      // the first fine map: over the grid in ARRIVE_MS when the ground's light is on, at once when it is not
      city.mapLanded = true;
      const s0 = env.state, on = !!s0 && (s0.lights.cityFactor ?? 1) * s0.lights.street > 1e-6;
      ground.mapIn.value = on ? 0 : 1;
    }
    setGroundMap(res);
    city.mapMs = res.ms;
    askFrame();
    return true;
  }

  // ---------------------------------------------------------------- the exposure prior's city terms
  /**
   * The city's light on itself and its emission seen by a camera, at full switch-on and cityFactor 1, for the
   * exposure prior (src/render/photometry.js viewPriorLuminance): emission-weighted mean upward emission of the grid
   * (lm/m2) per channel, and the registry's mean facade exitance (lm/m2). Their scales are the look's (photometry.js
   * CITY_PRIOR), so the prior's city term moves with the data: an edit, the slider, the hour.
   */
  function cityTermsFrom(em) {
    const mean = (a, F) => {
      let s1 = 0, s2 = 0;
      for (let i = 0; i < a.length; i++) { const g = G.gleFromI0(a[i], F); s1 += g; s2 += g * g; }
      return s1 > 0 ? s2 / s1 : 0;
    };
    const totals = registry.totals();
    let area = 0;
    for (const e of registry.current()) if (e.distribution === 'facade') area += e.facadeArea || 0;
    const all = registry.all().filter((e) => e.distribution === 'facade');
    let allLm = 0;
    for (const e of all) allLm += e.lumens || 0;
    // the ground's emission-weighted mean upward luminance (cd/m2) per channel, for the prior's ground term
    const meanA = (a) => { let s1 = 0, s2 = 0; for (let i = 0; i < a.length; i++) { s1 += a[i]; s2 += a[i] * a[i]; } return s1 > 0 ? s2 / s1 : 0; };
    return { streetGle: mean(em.street.a, G.GARSTANG.F_STREET), restGle: mean(em.rest.a, 0.1), buildingLm: totals.lumens, allBuildingLm: allLm,
      streetCdM2: meanA(em.street.a), restCdM2: meanA(em.rest.a) };
  }
  /**
   * { cityLux, emissionLux } now (switch-on, the hour, cityFactor applied), for the look's prior. Each city's own
   * reference night (every light on at 22:00, nothing hidden) gives the phase 2-3 values (PHOTOMETRY.cityPrior: 1 lux
   * each); from there they move in proportion to the data: an edit, the slider, the switch-on, the hour. The anchor is
   * the city's own (measured at its first build here), so no city reads another's numbers, and the night keeps the
   * exposure it was tuned for while every change of the lights moves it.
   */
  function cityTerms() {
    const s = env.state;
    if (!city.terms || !s) return null;
    const cf = s.lights.cityFactor ?? 1;
    // from the state itself: the look asks at frame step 44, before frame() (45) has put this frame's weights on the glow
    const w = weightsOf(s);
    const T = city.terms, A = city.anchor, P = PHOTOMETRY.cityPrior;
    const ground = T.streetGle * w[0] + T.restGle * w[1];
    const groundRef = A.streetGle + A.restGle * restHourCurve(22);
    const cityLux = P.lux * (groundRef > 0 ? ground / groundRef : 0);
    const emissionLux = P.emissionLux * (A.buildingLm > 0 ? (T.buildingLm / A.buildingLm) : 0) * cf * (s.lights.windows || 0);
    return { cityLux, emissionLux };
  }

  // ---------------------------------------------------------------- the readout (T4.8) and the CPU twin of the stars
  /** The zenith now at the camera: natural (the atmosphere's, the Moon's included) and artificial, cd/m2. */
  function zenithParts() {
    const s = env.state;
    if (!s) return null;
    const natural = Math.max(s.sky.zenithCdM2 || 0, NATURAL_ZENITH_CDM2);
    const z = skyglow.zenith();
    const artificial = z ? z.cdM2 : 0;
    return { natural, artificial, total: natural + artificial };
  }
  /** The sky behind a direction (cd/m2) as the stars' shader sees it, coarsely: natural, Sun and Moon, sky glow. */
  function backgroundFn(artificialScale = 1) {
    const s = env.state;
    const key = `${atm.stats.cpu}|${s.sun.dir.toArray().map((v) => v.toFixed(3))}|${s.moon.dir.toArray().map((v) => v.toFixed(3))}|${s.moon.altDeg > -3}`;
    if (key !== st.bgKey) {
      st.bgKey = key;
      st.bgGrid = scatteredGrid(s);
    }
    const grid = st.bgGrid;
    return (d) => {
      const vanRhijn = 1 / Math.sqrt(Math.max(1 - 0.972 * (1 - d.y * d.y), 0.05));
      let L = NATURAL_ZENITH_CDM2 * vanRhijn;
      if (grid) L += readGrid(grid, d);
      const a = skyglow.tableLuminance(d);
      if (a) L += a * artificialScale;
      return L;
    };
  }
  /** The Sun's and the Moon's scattered light on an 8 x 6 grid of directions (only when they light the sky). */
  function scatteredGrid(s) {
    const A = atm.cpu;
    const sunOn = s.sun.trueAltDeg > -20, moonOn = s.moon.altDeg > -3;
    if (!sunOn && !moonOn) return null;
    const cel = env.ephemeris.at(s.timeMs).moon;
    const moonScale = (luxFromMagnitude(cel.magnitude ?? -10) * oppositionSurge(cel.phaseAngleDeg ?? 90)) / SUN_TOA_LUX;
    const sa = atmosphereLightDir([s.sun.dir.x, s.sun.dir.y, s.sun.dir.z], atm.twilightFactor);
    const ma = atmosphereLightDir([s.moon.dir.x, s.moon.dir.y, s.moon.dir.z], atm.twilightFactor);
    const AZ = 8, EL = 6, out = new Float32Array(AZ * EL);
    for (let j = 0; j < EL; j++) {
      const el = (90 * (j + 0.5)) / EL;
      for (let i = 0; i < AZ; i++) {
        const d = G.dirFromAzEl((i + 0.5) / AZ, el);
        let L = 0;
        if (sunOn) L += luminanceOf(A.skyLuminance(0, d, sa, { scale: 1, samples: 16 }));
        if (moonOn) L += luminanceOf(A.skyLuminance(0, d, ma, { scale: moonScale, samples: 16 }).map((v, c) => v * MOON_TINT[c]));
        out[j * AZ + i] = L;
      }
    }
    return { AZ, EL, data: out };
  }
  function readGrid(g, d) {
    const el = (Math.asin(Math.max(0, Math.min(1, d.y))) * 180) / Math.PI;
    const fj = Math.min(Math.max((el / 90) * g.EL - 0.5, 0), g.EL - 1), fi = G.azimuthU([d.x, d.y, d.z]) * g.AZ - 0.5;
    const j0 = Math.min(Math.floor(fj), g.EL - 2), i0 = Math.floor(fi), aj = fj - j0, ai = fi - i0;
    const at = (i, j) => g.data[j * g.AZ + (((i % g.AZ) + g.AZ) % g.AZ)];
    return (at(i0, j0) * (1 - ai) + at(i0 + 1, j0) * ai) * (1 - aj) + (at(i0, j0 + 1) * (1 - ai) + at(i0 + 1, j0 + 1) * ai) * aj;
  }

  /**
   * The readout (section 4.4): the zenith in mag/arcsec2 at the camera, the Bortle class, the stars above the horizon
   * and brighter than the limit behind each, "Milky Way visible". Recomputed when the lights or the sky change.
   */
  /**
   * `artificialScale` (tests, the second pass's review): the city's sky glow times this, as if the grid were that much
   * dimmer (0.738 is 0.33 mag: the model's excess a mile east of the Strip, data/skyglow_report-lv.json).
   */
  function readout({ artificialScale = 1 } = {}) {
    const s = env.state;
    const z0 = zenithParts();
    if (!s || !z0) return null;
    const z = artificialScale === 1 ? z0 : { ...z0, artificial: z0.artificial * artificialScale, total: z0.natural + z0.artificial * artificialScale };
    const look = app.look ? app.look.current : null;
    const adaptation = look ? luminanceFromEv100(look.priorEv) : 0.001;
    const key = `${z.total.toPrecision(4)}|${adaptation.toPrecision(3)}|${st.eqjKey}|${stars.loaded}|${skyglow.stats.tables}|${artificialScale}`;
    if (key === st.readoutKey && st.readout) return st.readout;
    st.readoutKey = key;
    const limit = limitingMagnitude(z.total, adaptation);
    const night = s.sun.trueAltDeg < STARS_BELOW_DEG;
    const bgFn = backgroundFn(artificialScale);
    const count = night && stars.loaded && st.eqj ? stars.count({ eqjToScene: st.eqj, background: bgFn, adaptationCdM2: adaptation }) : { count: 0 };
    st.readout = {
      zenithCdM2: z.total, naturalCdM2: z.natural, artificialCdM2: z.artificial, magArcsec2: magArcsec2FromCdM2(z.total),
      limitingMag: limit, bortle: bortleClass(limit), stars: count.count, milkyWay: night && milkyWayVisible(z.total),
      cityFactor: s.lights.cityFactor ?? 1, adaptationCdM2: adaptation,
    };
    return st.readout;
  }

  /**
   * The sky glow overhead that hiding these buildings removes, as a fraction of the glow overhead now (the toast,
   * decision 8): null when there is no glow to speak of (by day, or before the volume exists).
   */
  function glowShareOf(buildingIds, pos) {
    const z = skyglow.zenith();
    if (!z || !(z.cdM2 > 0) || !skyglow.visible()) return null;
    const ids = new Set(buildingIds);
    // what the volume holds of them, as glowEmitters() puts it there: facades (times the escape fraction) and upward
    // emitters (the fountain) as faces looking up
    const ems = registry.all().filter((e) => ids.has(e.buildingId) && (e.distribution === 'facade' || e.distribution === 'upward'))
      .map((e) => (e.distribution === 'upward' ? { ...e, intensityCd: 0, upCd: e.intensityCd } : escaped(e)));
    const own = emitterZenith(ems, pos || (z && skyglow.stats.camera) || [0, 2, 0], G.glowMedium(atm.params), city.gamma) * skyglow.weights[2];
    return own / z.cdM2;
  }

  let beamP = null;
  /** Attach the Luxor beam once the extras are loaded (src/attractions.js's api). */
  async function attachBeamNow(attractions) {
    await cityAttachedP; // with the city's lights (attachCity)
    await attractions.ready;
    if (!city.beamSpec) return null;
    const extra = attractions.find(city.beamSpec.extra);
    if (!extra) return null;
    const { createBeam } = await import('./beam.js'); // with the night, not at boot
    beam = createBeam({ atm, scene, peakCd: city.beamSpec.peakCd, lumens: city.beamSpec.lumens, heightM: city.beamSpec.heightM });
    const owner = app.tall.find((t) => t.data.id === city.beamSpec.buildingId) || null;
    beam.attach(extra, owner);
    registry.register({ id: city.beamSpec.id, buildingId: city.beamSpec.buildingId, name: city.beamSpec.name, position: [extra.position.x, extra.position.y, extra.position.z],
      intensityCd: city.beamSpec.peakCd, lumens: city.beamSpec.lumens, distribution: 'beam', halfAngleRad: beam.sigma * 2, inSatellite: false });
    askFrame();
    return beam;
  }

  /** Resolves once nothing that landed is still coming in (a frame notices a landing, the ramp runs ARRIVE_MS). */
  async function arrived() {
    const frames2 = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    invalidate();
    await frames2();
    for (let i = 0; i < 600 && arriving(); i++) { invalidate(); await frames2(); }
  }

  const api = {
    skyglow, stars, milky, registry, ground, nightlights: nightlightsApi, spec,
    /** How far the ground's fine map and the sky glow have come in since they landed (0 to 1; tests). */
    get arrival() {
      return { map: city.mapLanded ? ground.mapIn.value : 0, glow: skyglow.landed && (arrive.glowT0 !== null || arrive.hold) ? arrive.glowIn : 0,
        mapLanded: !!city.mapLanded, glowLanded: skyglow.landed, arriving: arriving() };
    },
    /** Tests: hold what lands at the start of its ramp (true), then let it come in (false). */
    holdArrivals(on) { arrive.hold = !!on; invalidate(); },
    get beam() { return beam; },
    get city() { return city; },
    attachCity,
    /** Attach the Luxor beam once the extras are loaded (src/attractions.js's api). */
    attachBeam(attractions) {
      Promise.resolve(attractions.ready).then(() => {
        for (const m of attractions.extras || []) if (m.userData.extra && m.userData.extra.visible === 'night') nightExtras.push({ mesh: m, compiled: false, building: null, held: false });
        if (!app.renderer || !app.renderer._pipelines) for (const x of nightExtras) x.compiled = true;
      });
      // ready() waits for this: the beam's mesh and program arrive late, and only in Las Vegas (a budget scene read one
      // geometry and one program more about one run in thirty when they landed after "ready")
      beamP = attachBeamNow(attractions);
      return beamP;
    },
    cityTerms,
    readout,
    zenithParts,
    glowShareOf,
    /**
     * Drive mode's part (src/drive/parts.js): its whenSettled resolves once a frame at the new pose has asked for the
     * sky glow's tables there and they are in, so a drive frame drawn after settling is the same whichever way the
     * pose was reached (the tables arrive from a worker).
     */
    drivePart() {
      return {
        name: 'skyglow',
        async whenSettled() {
          // the night's own setup first, when the drive is at night: the city's lights (a boot by day attaches them only
          // after the boot) and the boot's benchmark, which the night's work waits for; settling without them let the
          // city's light arrive a second after the drive had called itself settled (Drive's rain on the glass: the
          // first picture of a pose differed from the second)
          const nightNear = () => { const s = env.state; return !!s && s.sun.trueAltDeg < NIGHT_PREP_BELOW_DEG; };
          if (nightNear() && city.requested) await attachCityNowOnce();
          if (nightNear()) await benchWait();
          if (nightNear() && city.bake) await city.bake; // the ground's fine map
          // the atmosphere keeps its sky-view tables while the camera stays within a tolerance and stores them in half
          // floats, so a pose reached two ways could draw the sky a quantum apart, which the night's glow and stars carry
          // across 8-bit steps: a settled pose rebuilds them there (about 3.5 ms, only when Drive settles after a seek)
          if (atm.invalidate) atm.invalidate();
          // a frame at the pose (it starts the worker and asks for the pose's tables), then whatever that brought on: the
          // tables, the stars, the faint sky (which loads once the tables show a dark enough zenith: another frame)
          for (let i = 0; i < 3; i++) {
            const f0 = loop.frames;
            invalidate();
            while (loop.frames === f0) await new Promise((r) => requestAnimationFrame(r));
            // the glow's own pending (the worker, its GPU tables loading, a tables draw skipped while their pipelines
            // compiled: decision 72; and, since the night's eighth pass, while they wait for the phase table from the worker
            // or for their programs to be built off the frame), not stats.pending, which is the worker's alone
            const more = skyglow.pending || (stars.loading && !stars.loaded) || starsCompiling() || beamCompiling() || extrasHeld() || (milky.loading && !milky.loaded);
            await skyglow.settled();
            if (stars.loading) await stars.loading;
            if (milky.loading) await milky.loading;
            if (!more) break;
          }
          // the sky glow started and its first tables in, as ready() does: the loop above sees nothing pending while the
          // glow has not started yet (it starts in the frame its weights first come out lit), and the drive called itself
          // settled with the glow's tables still to come (drive-depth.spec.js, the reveal: 0.75 of the distance differed
          // between two page loads)
          if (skyglow.visible()) {
            skyglow.start();
            await skyglow.settled();
            if (!skyglow.stats.tables) await new Promise((r) => setTimeout(r, 50)).then(() => skyglow.settled());
            // and its tables drawn: a draw skipped while the pipelines compiled, waiting for the worker's phase table or for
            // its programs (built off the frame) is pending until a frame draws them; bounded in time, not in frames (a
            // program on the WebGL2 backend can take longer than a second of frames to build)
            const until = performance.now() + 5000;
            while (skyglow.pending && performance.now() < until) { const f0 = loop.frames; invalidate(); while (loop.frames === f0) await new Promise((r) => requestAnimationFrame(r)); await skyglow.settled(); }
          }
          await arrived(); // and what landed has come in (ARRIVE_MS)
        },
        stats: () => skyglow.stats,
      };
    },
    /** Wait until the sky glow has no rebuild pending (tests). */
    settled: () => skyglow.settled(),
    /**
     * Resolves when the city's lights are attached and, if any city light is on, the sky glow's tables are in and the
     * stars are loaded at night (tests and screenshots wait on it after staging a scene).
     */
    async ready() {
      const frames2 = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      // the atmosphere's CPU reference for the current medium (built in a worker since a medium change stalled the frame)
      if (atm.whenCpuReady) await atm.whenCpuReady();
      // a frame first, so the light and the switch-on states of the scene just staged reach the state and the weights
      invalidate();
      await frames2();
      // by day nothing of the night's is made (attachCity): the city's lights only when the night is near
      const near = () => { const s0 = env.state; return !!s0 && s0.sun.trueAltDeg < NIGHT_PREP_BELOW_DEG; };
      if (cityPromise || (city.requested && near())) {
        await attachCityNowOnce();
        if (city.bake) await city.bake;
        if (beamP) await beamP; // the beam's mesh (Las Vegas): the frames below build its program, then draw it
        invalidate();
        await frames2();
        for (let i = 0; i < 300 && (beamCompiling() || extrasHeld()); i++) { invalidate(); await frames2(); }
      }
      const s = env.state;
      if (s && s.sun.trueAltDeg < STARS_BELOW_DEG) {
        const p = stars.load(scene); await p;
        // and its program (built in a frame of its own, above)
        for (let i = 0; i < 300 && (starsCompiling() || beamCompiling()); i++) { invalidate(); await frames2(); }
      }
      if (skyglow.visible()) {
        skyglow.start();
        await skyglow.settled();
        if (!skyglow.stats.tables) await new Promise((r) => setTimeout(r, 50)).then(() => skyglow.settled());
      }
      await arrived();
      return true;
    },
  };
  return api;
}

