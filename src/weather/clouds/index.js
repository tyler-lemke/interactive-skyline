// Clouds, on demand (plan 01, phase 6; the orchestrator's decision C1, clear means free). Nothing of the clouds is
// imported, compiled or allocated while the weather has none: the first frame whose weather has cloud loads the cloud
// system (system.js, its own chunk), which makes its maps in a worker, compiles its programs without blocking and fades
// the clouds in. Opening #sky fetches the chunk ahead (code only: no program, no texture).
import { Fn, varying, positionWorld } from 'three/tsl';
import { createCloudShadowLookup } from './shadowLookup.js';
import { wetnessAt, wetLayer, applyWetSurface, W as wetUniforms } from '../rain/wetNodes.js'; // phase 7
import { bumpSteady } from '../../render/materials/steady.js';

export function initClouds(app) {
  if (!app.atmosphere || !app.pipeline || app.pipeline.legacy) return null;
  // the cloud shadow every lit thing reads (env.nodes.cloudShadow, section 11.5), its lookup in place from the start
  // (a uniform branch skips it with no cloud); the haze march takes it when the clouds first load (system.js), the key
  // light's node from the start
  // (its placeholder: the sky-view table, which only the dome and the stars sample: a texture the lit materials, the
  // clouds and the haze march also sample shared one binding with it, which the swap to the map did not separate)
  const views = app.atmosphere.luts && app.atmosphere.luts.views;
  const lookup = app.cloudShadow = createCloudShadowLookup({ placeholder: views && views[0] ? views[0].texture : null });
  app.env.nodes.cloudShadow = lookup.node;
  // phase 7: the wet surfaces' nodes (T7.3, section 11.5), in place from the start as the cloud shadow is (src/weather/rain/wetNodes.js)
  Object.assign(app.env.nodes, { wetness: wetnessAt, wetLayer, applyWetSurface });
  // the map's texture is swapped when the cloud system draws it (and back at its end): the buildings' steady observer
  // does not watch a swapped texture, so the shadow map calls this after each swap (src/render/materials/steady.js)
  lookup.swapped = bumpSteady;
  // the key light's node reads it per fragment, but per vertex (interpolated: the light is km-scale and soft-edged) in a
  // material that says its fragment stage is full (the terrain's: in Drive it had 16 textures without it, the limit on
  // both backends). Per vertex everywhere cost the clear map 6.5 % on WebGPU (every building's vertices); per fragment
  // 0.7 %. The haze march keeps its own lookup per sample.
  app.atmosphere.cloudShadow = (posWorld) => Fn((builder) => (builder.material && builder.material.userData.cloudShadowPerVertex
    ? varying(lookup.node(positionWorld)) : lookup.node(posWorld)))();
  // the key light's node multiplies it in per fragment (src/sky/atmosphere/lightNode.js), so the look's interim scaling
  // of the key light by the clouds' mean beam transmission (decision C13) is off
  app.atmosphere.keyLightCloudShadow = true;
  let system = null, loading = null;
  const load = () => (loading ||= import('./system.js').then((m) => { system = app.clouds = m.createCloudSystem(app); return system; }));
  const check = () => {
    const s = app.env.state;
    // (T7.6: a dust wall needs the system too: its field joins the haze march and the cloud shadow map)
    const wall = s && s.weather.dustWall && s.weather.dustWall.active;
    if (!system && !loading && app.env.mode === 'clock' && s && (s.weather.clouds.length || wall)) load().then((sys) => { sys.prepare(); app.invalidate(); });
  };
  // a new weather or a new state (a freeze, the clock state) is drawn: the haze changes with it, and clouds may come
  app.env.on('weather', () => { check(); app.invalidate(); });
  app.env.on('mode', () => { check(); app.invalidate(); });
  app.loop.add({
    update(frame) {
      check();
      if (system) system.update(frame);
    },
    // while the clouds load and compile the loop is not settled (loop.settle() waits: a capture must not be taken
    // before them), at a modest rate
    demand() { return system ? system.demand() : loading ? 'animated' : 'idle'; },
  }, 43);
  // before the atmosphere's own preparation, which draws the haze volume and the sky cube from what this sets
  app.pipeline.prepare.unshift((camera) => { if (system) system.prepareCamera(camera); });
  app.events.on('sky:open', (open) => { if (open) import('./system.js'); });
  app.loadClouds = load;
  /** Resolves once no cloud is loading, compiling or fading (Drive's whenSettled waits for it: a capture after a seek
   * must see the clouds of that weather, not a fade toward them). */
  app.cloudsSettled = async () => {
    for (;;) {
      const s = app.env.state;
      const cloudy = app.env.mode === 'clock' && s && s.weather.clouds.length > 0;
      if (!cloudy && !system) return;
      if (system && system.settled()) break;
      app.invalidate();
      await new Promise((r) => setTimeout(r, 50));
    }
    // the sky cube shows the clouds (C11) and is redrawn as the sky's tables are, twice on a seek: which of its redraws
    // was last depended on the path to the pose (Drive's dry glass: four faces differed at the last bit after a second
    // seek to the same place and time). Drawn once more now, at the settled pose, from the settled state
    if (app.atmosphere && app.atmosphere.refreshSkyCube) {
      const n = app.atmosphere.stats.skyCube;
      app.atmosphere.refreshSkyCube();
      for (let k = 0; k < 20 && app.atmosphere.stats.skyCube === n; k++) { app.invalidate(); await new Promise((r) => requestAnimationFrame(r)); }
    }
  };
  app.env.cloudsSettled = app.cloudsSettled; // additive (section 11.4): what a mode's own settle waits for
  // window.__skyline gains `clouds` (the system, once loaded) and `loadClouds`; members are only ever added
  const expose = () => {
    if (!window.__skyline) { setTimeout(expose, 50); return; }
    window.__skyline.loadClouds = load;
    window.__skyline.wet = wetUniforms; // phase 7: the wet surfaces' field (tests read and set it)
    Object.defineProperty(window.__skyline, 'clouds', { configurable: true, enumerable: true, get: () => system });
  };
  expose();
  return { load, get system() { return system; } };
}
