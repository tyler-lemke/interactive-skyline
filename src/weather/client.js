// The weather code proper, loaded on first need by src/weather/index.js: the service (fetching, fusion, sources,
// overrides), the provider the environment reads, and the weather rows of #sky.
import { createWeatherService } from './service.js';
import { presetSample } from './presets.js';
import { atmosphereMedium } from './derive.js';
import { initWeatherRows } from '../ui/weatherRows.js';
import { createStorms } from './storms.js';
import { createWetUpdater } from './rain/wet.js'; // phase 7
import { createWetVariants } from './rain/wetVariants.js'; // phase 7
import { createReflections } from '../render/reflections.js'; // phase 7
import { DEFAULT_CLOUD_SEED } from './cloudField.js';

const seedFromSearch = () => {
  try { const v = new URLSearchParams(location.search).get('seed'); return v !== null && Number.isFinite(Number(v)) ? Number(v) : null; } catch { return null; }
};

export function startWeather(app) {
  const { city, cityId, env } = app;
  const service = createWeatherService({ cityId, city });
  env.setWeather({
    sample: (t, o) => service.sample(t, o),
    preset: (id, t) => presetSample(id, t, service.groundM, { zone: city.tz }),
    medium: (s) => atmosphereMedium(s, { elevationM: city.base }), // the scene's ground, where the atmosphere starts
  });
  service.on('change', () => env.weatherChanged());
  // the Sun's altitude for the wet surfaces' drying, on a half-hour grid (linear between: under half a degree off), so
  // a day of drying history costs a hundred ephemeris calls, not six hundred (137 ms measured for 576)
  const SUN_GRID_MS = 1800000, sunGrid = new Map();
  const sunAtGrid = (k) => {
    let v = sunGrid.get(k);
    if (v === undefined) { if (sunGrid.size > 512) sunGrid.clear(); v = env.ephemeris.at(k * SUN_GRID_MS).sun.altDeg; sunGrid.set(k, v); }
    return v;
  };
  const sunAltAt = (t) => { const x = t / SUN_GRID_MS, k = Math.floor(x); return sunAtGrid(k) + (sunAtGrid(k + 1) - sunAtGrid(k)) * (x - k); };
  // phase 7: rain, wet surfaces and lightning over the same weather and the clouds' storm cells (src/weather/storms.js)
  const storms = createStorms({
    // the history looks back up to two days: what is loaded, no fetch for it (a month's archive asked for at the clock's
    // own time was a request the weather specs do not expect); what loads later drops the caches ('weather')
    weatherAt: (t) => env.weatherAt(t, { load: false }), sunAltAt, groundM: city.base, zone: city.tz,
    seed: () => env.frozen.seed ?? seedFromSearch() ?? DEFAULT_CLOUD_SEED,
  });
  // phase 7: the wet surfaces' field about the camera (src/weather/rain/wet.js), before the frame draws
  // the lit materials' wet variants, made and built at the first rain (clear means free)
  const wetVariants = createWetVariants(app);
  app.wetVariants = wetVariants; // (the dust waits for it: src/weather/clouds/system.js updateDust)
  if (app.loop && app.loop.pending) app.loop.pending(wetVariants.pending);
  const wet = createWetUpdater(app, storms, wetVariants);
  env.on('weather', () => { storms.reset(); wet.invalidate(); });
  env.setStorms(storms, { viewer: () => app.camera.position });
  app.storms = storms;
  // phase 7: the wet ground's reflections (T7.4), in the pipeline while anything is wet
  const reflections = createReflections(app);
  app.reflections = reflections;
  if (app.loop) app.loop.add({ update() { wet.update(); if (reflections) reflections.update(); } }, 42);
  initWeatherRows(app, service);
  app.weather = service;
  // window.__skyline gains `weather` and `storms` (members are only ever added); it exists once the app has booted
  const expose = () => { if (window.__skyline) Object.assign(window.__skyline, { weather: service, storms, reflections, wetVariants }); else setTimeout(expose, 50); };
  expose();
  return service;
}
