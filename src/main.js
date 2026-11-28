// Interactive Skyline: bootstrap. Builds the shared context, loads the city, wires the interface, starts the
// frame loop. Each part lives in its own module (src/app, city, interaction, ui, sky, render; plan 01, 5.2).
//
// The landmark skill (.claude/skills/blender-landmark-model) reads the integration hooks across src/: the
// custom-model loader (city/data.js), the `windows` and `led` attributes (city/extrude.js) and the
// attractions import and call below, which stay in this file.
import { createApp } from './app/context.js';
import { installHooks } from './app/hooks.js';
import { initSim, applyTimeParams } from './app/sim.js';
import { loadTerrain } from './city/terrain.js';
import { createBuildings } from './city/buildings.js';
import { createViews } from './city/views.js';
import { initEdits } from './interaction/edits.js';
import { initSelection } from './interaction/selection.js';
import { initFocus } from './interaction/focus.js';
import { initPicking } from './interaction/picking.js';
import { initCameraLimits } from './interaction/cameraLimits.js';
import { createFormat } from './ui/format.js';
import { initCard } from './ui/card.js';
import { initToast, initHint } from './ui/toast.js';
import { initList } from './ui/list.js';
import { initMenu } from './ui/menu.js';
import { initPopovers } from './ui/popovers.js';
import { initSettingsPanel } from './ui/settingsPanel.js';
import { initCityMenu } from './ui/cityMenu.js';
import { initSkyPopover } from './ui/skyPopover.js';
import { initTransport } from './ui/transport.js';
import { initWeather } from './weather/index.js';
import { initAttractions } from './attractions.js';
import { createPipeline } from './render/pipeline.js';
import { createLook, displayFromSearch } from './render/look.js';
import { initQuality } from './render/setupQuality.js';
import { createBench } from './render/bench.js';
import { warmUp } from './render/warmup.js';
import { createAtmosphere } from './sky/atmosphere/index.js'; // phase 3, atmosphere and light
import { createSky } from './sky/sky.js'; // phase 3, atmosphere and light
import { initShadows } from './render/shadows.js';
import { initDrive } from './drive/index.js'; // drive seam
import { createNightSky } from './sky/nightSky.js'; // phase 4, the honest night
import { initNightRows } from './ui/nightRows.js'; // phase 4
import { initFlight } from './flight/index.js'; // flight seam
import { initClouds } from './weather/clouds/index.js'; // phase 6
import cities from '../data/cities.json';

const app = await createApp(cities);
const { cityId, city, pending, settings, scene, camera, renderer, controls, loop, invalidate } = app;
const drive = app.drive = { active: false, focus: null, holding: null }; // drive seam: set by Drive mode (src/drive/index.js) while it is active
const fly = app.fly = { active: false, focus: null, blocked: null }; // flight seam: Fly mode (src/flight/index.js) sets these while it is active
app.format = createFormat(settings, city);
// phase 3 (decision 16): the classic sky only for the classic renderer and the classic display, as a chunk of its own
app.sky = (app.rendererKind === 'legacy' || displayFromSearch(location.search) === 'classic'
  ? (await import('./render/legacy/legacySky.js')).createLegacySky() : createSky()).init(app);
initSim(app);
// plan 01, phase 2: the render pipeline and the shipped look (physical light, automatic exposure) on the new
// renderer; the classic renderer (?renderer=legacy) draws the scene directly, as before
const pipeline = app.pipeline = createPipeline({ renderer, scene, camera, legacy: app.rendererKind === 'legacy', exposure: app.env.nodes.exposure });
app.draw = () => pipeline.render();
// plan 01, phase 3 (atmosphere and light): the atmosphere on the new renderer. Its tables are rebuilt before a frame
// when what they depend on changed; its CPU reference is built here, while the city downloads.
if (!pipeline.legacy) {
  const atmosphere = app.atmosphere = createAtmosphere({ renderer, city, cityId, terrainShadow: app.env.nodes.terrainShadow });
  pipeline.prepare.push((cam) => atmosphere.prepare(cam));
  // the CPU reference follows a new medium from a worker: settle() waits for it, and its landing draws a frame (the light
  // and the exposure prior read it)
  if (loop.pending) loop.pending(() => atmosphere.cpuPending());
  // the haze volume's pass is rebuilt when the clouds, the rain or the dust first join its march, and at a new quality:
  // until the new one can draw the volume holds what it held, and frames go on so that it is tried again
  if (loop.pending) loop.pending(() => atmosphere.hazePending());
  loop.add({ demand: () => (atmosphere.hazePending() ? 'animated' : 'idle') }, 41);
  atmosphere.on((what) => { if (what === 'cpu') app.invalidate(); });
  // the weather's medium in the clock state; the city's clear air in the pinned looks and until weather loads (decision 18)
  // (in 20 s steps, src/weather/medium.js MEDIUM_STEP_MS; which changes take their reference in the frame and which go to
  // the worker: src/sky/atmosphere/index.js setMedium)
  let fed;
  loop.add({ update: () => {
    const m = app.env.mode === 'clock' && app.env.state ? app.env.state.medium : null;
    if (m !== fed) { fed = m; atmosphere.setMedium(m); }
  } }, 41);
}
// phase 4: stars, the Milky Way, sky glow and the city's light, before the look builds the sky's dome
if (app.atmosphere) app.nightSky = createNightSky(app);
if (!pipeline.legacy) loop.add(app.look = createLook(app), 44);
initQuality(app);
// phase 3: the aerial-perspective volume follows the quality profile (Low 16, High 32, Ultra 64 texels a side)
if (app.atmosphere) {
  app.atmosphere.froxels.setResolution(app.quality.profile.froxels);
  app.quality.on('change', (q) => app.atmosphere.froxels.setResolution(q.profile.froxels));
}
// ------------------------------------------------------------------ load
const model = await pending.model;
const terrainData = await pending.terrain;
const customModels = await pending.custom;
const { near, far, terrain, groundY } = await loadTerrain(app, terrainData, pending.maps);
const buildings = createBuildings(app, model, customModels);
const { tall } = buildings;
Object.assign(app, { model, near, far, terrain, groundY, buildings, tall });
app.views = createViews(app, { near, groundY });
// plan 01, T3.6: cascades that follow the camera, the far terrain shadow, local cascades (src/render/shadows.js)
app.shadows = initShadows(app);
app.terrainMeta = terrainData.meta; // phase 4: the ground's photos' extents, for the night lights' pattern
if (app.nightSky) app.nightSky.attachCity(); // phase 4: the night-lights grid, the registry, sky glow (in the background)
initCameraLimits(app); // the explore camera stays over the terrain and above the ground

// ------------------------------------------------------------------ interface
initToast(app);
initEdits(app);
initSelection(app);
initCard(app);
initFocus(app);
initList(app);
initMenu(app);
initPopovers(app);
initPicking(app);
initSettingsPanel(app);
initHint(app);
initCityMenu(app);
initSkyPopover(app);
initTransport(app);
initWeather(app);
initClouds(app); // phase 6: clouds, loaded the first time the weather has any
initNightRows(app); // phase 4: the lights-out slider and the readout in #sky

// ------------------------------------------------------------------ go
app.views.resize();
app.views.set(city.views[0].id);
app.applySettings();
applyTimeParams(app);
// the WebGL2 backend links the first frame's programs in parallel, under the loading cover (src/render/warmup.js)
// phase 3: the Moon's map (130 kB, downloaded beside the city) is in place before the first frame, so its arrival never
// asks for a frame later
if (app.atmosphere) await app.atmosphere.loadMoonMap();
await warmUp(app);
if (app.atmosphere) app.atmosphere.invalidate(); // phase 3: the warm-up frame skipped the table passes it linked
document.getElementById('loading').classList.add('done');
performance.mark('skyline-ready');
const readyAt = performance.now();

let lastFrame = null;
loop.start(renderer, {
  before(now) {
    app.views.tick(); // the view cards' round for the end of an arrival (src/city/views.js)
    if (fly.active) return; // flight seam: the flight places the camera itself (loop order 20)
    if (!drive.active) { app.stepFlight(now); controls.update(); } // drive seam: while driving the drive moves the camera
  },
  render(now) {
    // while the camera is still, so the extra frames cost nothing during a drag
    if (app.views.stale && !app.views.held && !app.flying() && !app.dragging() && !drive.active && !fly.active) { app.views.stale = false; app.views.snap(); } // drive seam; flight seam
    if (!(drive.active && drive.holding())) pipeline.render(); // drive seam: a route switch holds the last frame
    if (app.look) app.look.afterRender();
    // the quality governor sees the interval between frames drawn back to back (section 7.14, T2.7)
    // (not in the first five seconds: shader compilation makes the first frames slow, and the governor never raises
    // a render scale it lowered then until a long continuous stretch)
    if (loop.tier === 'continuous' && lastFrame !== null && now - lastFrame < 250 && now - readyAt > 5000) app.quality.frame(now, now - lastFrame);
    lastFrame = now;
    if (!performance.getEntriesByName('skyline-frame').length) performance.mark('skyline-frame');
  },
});

installHooks(app);
// the bloom's programs, built ahead of its first use (by day it does not run): after the boot's benchmark, in idle
// time between frames, without drawing (src/render/bloom.js compile); again after a quality change (its last pass)
if (pipeline.precompileBloom) {
  const idle = (fn) => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 2000 }) : setTimeout(fn, 200));
  const prewarmBloom = () => idle(() => pipeline.precompileBloom());
  // not before the first frame has been drawn (nor while the boot's benchmark runs): the boot pays nothing for it
  const drawn = () => new Promise((resolve) => {
    const check = () => (performance.getEntriesByName('skyline-frame').length ? resolve() : setTimeout(check, 250));
    check();
  });
  Promise.all([app.quality.benchDone || Promise.resolve(), drawn()]).then(prewarmBloom);
  app.quality.on('change', prewarmBloom);
}
// ?bench=1: the per-pass benchmark (plan 01, T2.8)
if (new URLSearchParams(location.search).get('bench') === '1') {
  window.__skyline.bench = app.bench = createBench(app);
  setTimeout(() => app.bench.run(), 1000);
}

// extras, the fountain show and animated LED surfaces (skyline-integration v7, src/attractions.js): a subsystem of
// the frame loop, its show time from the simulation clock (plan 01, T2.11)
initAttractions({ cityId, scene, camera, renderer, settings, invalidate, groundY, tall, loop, clock: app.clock, env: app.env });
if (app.nightSky) app.nightSky.attachBeam(window.__skyline.attractions); // phase 4: the Luxor beam as scattered light (src/sky/beam.js)
// the view cards show the Sphere's skin and the fountains as they stand: holding the show's clocks or letting them go
// owes a round of cards (src/attractions.js is generated: its freeze() is wrapped here), so a card is never a moment
// drawn before the clocks were held (the Las Vegas day pictures differed run to run on the Sphere in each card)
{
  const att = window.__skyline.attractions;
  if (att && typeof att.freeze === 'function') {
    const freeze = att.freeze;
    att.freeze = (seconds) => { const r = freeze(seconds); app.views.refreshSoon(); return r; };
  }
}

// drive seam: Drive mode, offered for cities with routes; it adds window.__skyline.drive and .terrain
initDrive(app, { terrainData });
// flight seam: Fly mode, offered for cities with an airport and recorded flights; it adds window.__skyline.flight
initFlight(app, { terrainData });
