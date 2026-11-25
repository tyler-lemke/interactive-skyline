// Clouds, on demand (plan 01, phase 6; the orchestrator's decision C1, clear means free). Nothing of the clouds is
// imported, compiled or allocated while the weather has none: the first frame whose weather has cloud loads the cloud
// system (system.js, its own chunk), which makes its maps in a worker, compiles its programs without blocking and fades
// the clouds in. Opening #sky fetches the chunk ahead (code only: no program, no texture).
import { createCloudShadowLookup } from './shadowLookup.js';

export function initClouds(app) {
  if (!app.atmosphere || !app.pipeline || app.pipeline.legacy) return null;
  // the cloud shadow every lit thing reads (env.nodes.cloudShadow, section 11.5), its lookup in place from the start
  // (a uniform branch skips it with no cloud); the haze march reads it (T6.7), and the key light after the shadows merge
  const lookup = app.cloudShadow = createCloudShadowLookup();
  app.env.nodes.cloudShadow = lookup.node;
  app.atmosphere.cloudShadow = lookup.node;
  let system = null, loading = null;
  const load = () => (loading ||= import('./system.js').then((m) => { system = app.clouds = m.createCloudSystem(app); return system; }));
  const check = () => {
    const s = app.env.state;
    if (!system && !loading && app.env.mode === 'clock' && s && s.weather.clouds.length) load().then((sys) => { sys.prepare(); app.invalidate(); });
  };
  // a new weather or a new state (a freeze, the clock state) is drawn: the haze changes with it, and clouds may come
  app.env.on('weather', () => { check(); app.invalidate(); });
  app.env.on('mode', () => { check(); app.invalidate(); });
  app.loop.add({
    update(frame) {
      check();
      if (system) system.update(frame);
    },
    demand() { return system ? system.demand() : 'idle'; },
  }, 43);
  // before the atmosphere's own preparation, which draws the haze volume and the sky cube from what this sets
  app.pipeline.prepare.unshift((camera) => { if (system) system.prepareCamera(camera); });
  app.events.on('sky:open', (open) => { if (open) import('./system.js'); });
  app.loadClouds = load;
  // window.__skyline gains `clouds` (the system, once loaded) and `loadClouds`; members are only ever added
  const expose = () => {
    if (!window.__skyline) { setTimeout(expose, 50); return; }
    window.__skyline.loadClouds = load;
    Object.defineProperty(window.__skyline, 'clouds', { configurable: true, enumerable: true, get: () => system });
  };
  expose();
  return { load, get system() { return system; } };
}
