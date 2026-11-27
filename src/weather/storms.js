// Rain, wet surfaces and lightning on the CPU, over the environment (plan 01, phase 7: T7.1, T7.3, T7.5): the three
// pure modules (precipitation.js, wetness.js, lightning.js) built on the same storm cells the clouds draw (the cloud
// field's stormCells with its own advection and seed, decision C2), answering env.at(), env.state.rain, .wetness and
// .lightning, and env.lightning.strikesBetween(). Installed by the weather chunk once the clock state has weather
// (client.js), so a page that never needs weather loads none of it; every answer is a function of the moment (and the
// place), so a scrub is exact.
import { createAdvection, stormCells, DEFAULT_CLOUD_SEED } from './cloudField.js';
import { createPrecipitation, rateIn } from './precipitation.js';
import { createWetness } from './wetness.js';
import { createLightning } from './lightning.js';
import { wallOf, dustExtinctionAt, dustDepthToward } from './dust.js'; // T7.6
import { KOSCHMIEDER } from './medium.js';

/** The 700 hPa height the cells drift with (cloudField's own). */
const CELL_LEVEL_M = 3012;

/**
 * @param {{ weatherAt: (t: number) => object, sunAltAt: (t: number) => number, groundM: number, zone: string,
 *   seed?: () => number }} o   seed: the clouds' (env.freeze's or ?seed=, else 1)
 */
export function createStorms({ weatherAt, sunAltAt, groundM, zone, seed = () => DEFAULT_CLOUD_SEED }) {
  const advection = createAdvection({ sampleAt: weatherAt, groundM, zone });
  const cellsAt = (t) => {
    const w = weatherAt(t);
    const cb = (w.clouds || []).find((c) => c.genus === 'cb' || c.genus === 'tcu');
    const count = w.storm ? w.storm.cells : 0;
    return cb && count > 0 ? stormCells({ seed: seed(), count, t, baseM: cb.baseM, topM: cb.topM, displaced: (tt) => advection.at(CELL_LEVEL_M, tt) }) : [];
  };
  const precipitation = createPrecipitation({ weatherAt, cellsAt, groundM });
  const conditionsAt = (t) => {
    const w = weatherAt(t);
    const cover = Math.max(0, ...(w.clouds || []).map((c) => c.cover));
    return { tempC: w.tempC, dewPointC: w.dewPointC ?? w.tempC - 10, windMs: w.wind ? w.wind.speedMs : 0, sunAltDeg: sunAltAt(t), cloudCover: cover };
  };
  // the wetness history asks for the same bin middles at every place: the shafts and the drying conditions of a moment
  // do not depend on the place, so they are kept per moment (a new place then costs a few hundred cheap lookups)
  const memo = (fn, n = 2048) => {
    const m = new Map();
    const get = (t) => { let v = m.get(t); if (v === undefined) { if (m.size > n) m.clear(); v = fn(t); m.set(t, v); } return v; };
    get.clear = () => m.clear();
    return get;
  };
  const shaftsMemo = memo((t) => precipitation.shafts(t));
  const conditionsMemo = memo(conditionsAt);
  const wetness = createWetness({ rateAt: (t, p) => rateIn(shaftsMemo(t), { x: p.x, y: 0, z: p.z }), conditionsAt: conditionsMemo });
  let lightning = createLightning({ seed: seed(), weatherAt, cellsAt, groundM });
  let lightningSeed = seed();
  const ltg = () => {
    if (seed() !== lightningSeed) { lightningSeed = seed(); lightning = createLightning({ seed: lightningSeed, weatherAt, cellsAt, groundM }); }
    return lightning;
  };
  /** The dust wall's added extinction at a place (T7.6): { extinctionPerM, visibilityM, wall, at, tSec }. */
  const dustAt = (pos, tMs) => {
    const w = weatherAt(tMs), wall = wallOf(w, seed()), tSec = tMs / 1000;
    const beta = wall ? dustExtinctionAt(wall, pos.x, pos.y, pos.z, tSec) : 0;
    const station = KOSCHMIEDER / Math.max(w.visibilityM, 1);
    const at = { x: pos.x, y: pos.y, z: pos.z };
    return { extinctionPerM: beta, visibilityM: beta > 0 ? KOSCHMIEDER / (station + beta) : w.visibilityM, wall, at, tSec,
      /** the dust's optical depth from here toward a direction (unit), for the sky's light (src/sky/lighting.js) */
      depthToward: (dx, dy, dz) => dustDepthToward(wall, at.x, at.y, at.z, dx, dy, dz, tSec) };
  };
  return {
    precipitation, wetness, cellsAt,
    get lightning() { return ltg(); },
    /** The weather changed (a new source, an override): the tables and caches built from the old one are dropped. */
    reset() {
      advection.reset(); wetness.clear(); shaftsMemo.clear(); conditionsMemo.clear();
      lightningSeed = seed(); lightning = createLightning({ seed: lightningSeed, weatherAt, cellsAt, groundM });
    },
    /** env.at()'s members at a position (x, z from the city's origin, y above the ground) and time. */
    query(pos, tMs) {
      const p = precipitation.at(tMs, pos);
      const w = wetness.at(tMs, pos);
      const d = dustAt(pos, tMs);
      return { rainRateMmH: p.rainRateMmH, rainVisibilityM: p.rainVisibilityM, wetness: { film: w.film, puddles: w.puddles },
        dustExtinctionPerM: d.extinctionPerM, dustVisibilityM: d.visibilityM };
    },
    /** T7.6: the dust wall at a moment (src/weather/dust.js wallOf), or null. */
    dustWallAt: (tMs) => wallOf(weatherAt(tMs), seed()),
    /** env.state's members at the viewer: { rain: { rateMmH, fallSpeedMs, streakM }, wetness, lightning }. */
    stateAt(tMs, viewer = { x: 0, y: 0, z: 0 }) {
      const p = precipitation.at(tMs, viewer);
      const w = wetness.at(tMs, viewer);
      const f = ltg().flashAt(tMs);
      const d = dustAt(viewer, tMs);
      return {
        // the streak a drop draws in one 60 Hz frame (T7.2's length = speed x 1/60 s)
        rain: { rateMmH: p.rainRateMmH, fallSpeedMs: p.fallSpeedMs, streakM: p.fallSpeedMs / 60 },
        // T7.6: the dust wall at the viewer (the sky's light dims through it: src/sky/lighting.js), and the visibility
        // there with it
        dust: d.wall ? d : null, visibilityM: Math.min(weatherAt(tMs).visibilityM, d.visibilityM),
        wetness: { film: w.film, puddles: w.puddles },
        lightning: { flash: f.flash, last: f.last },
      };
    },
  };
}
