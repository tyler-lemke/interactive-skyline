// The precipitation field on the CPU (plan 01, section 7.10; task T7.1): the rain rate anywhere and at any time, from
// the weather sample and the storm cells, as a pure function of the moment and the place (no state, so a scrub is
// exact). The renderers' rain medium and shafts (phase 7's GPU part) read the same functions.
//
//   stratiform  rain or drizzle reaching the ground, not convective: the sample's rate, uniform under the lowest
//               layer's base
//   convective  rain in the storm cells' cores only (cloudField.stormCells: each cell's rainCore, radius and rate),
//               and, while the sample itself reports rain at the ground, a core of the sample's rate over the station
//               (the city's origin), so the place the report comes from is in rain
//   virga       rain that leaves the base and evaporates before the ground: the fade height from the dew-point
//               depression of the air below the base (virgaFadeAglM)
//
// Published constants, and where they were read (the plan asks for both fits to be re-read at their sources):
//   extinction  sigma = 0.11 R^0.88 km^-1 (R in mm/h): Montero-Martinez and Garcia-Garcia 2025, "The influence of
//               rainfall on the extinction coefficient and the meteorological optical range", Atmosfera 39, 247-262,
//               doi:10.20937/ATM.53491, Table III (Chamela, 305 one-minute samples; Juriquilla 0.12 R^0.81). Read at
//               the primary source (scielo.org.mx PDF), 25 November 2026. Fitted to heavy rain only (R > 10 mm/h), from
//               disdrometer size spectra with an extinction efficiency of 2, so it holds across the visible; the
//               authors note the exponent is biased high (drops under 0.8 mm undercounted). Below 10 mm/h it is used
//               as an extrapolation (Shipley et al. 1974, 0.16 R^0.74, as quoted there, is within 30 % of it from
//               1 to 10 mm/h).
//   fall speed  v = 9.65 - 10.3 exp(-0.6 D) m/s (D in mm): Atlas, Srivastava and Sekhon 1973, "Doppler radar
//               characteristics of precipitation at vertical incidence", Rev. Geophys. 11(1), 1-35,
//               doi:10.1029/RG011i001p00001. The paper itself could not be opened (publisher 403); the coefficients
//               were read in Bolek and Testik 2022, J. Hydrometeor. 23(5), doi:10.1175/JHM-D-21-0004.1, which gives it
//               as a fit to Gunn and Kinzer's 1949 measurements, within about 2 % for D 0.5 to 5 mm, at sea level (no
//               air-density correction in the fit). Clipped at 0 below D 0.12 mm, where it turns negative.
//   drop size   the median volume diameter D0 = 0.89 R^0.21 mm of the Marshall-Palmer distribution (Marshall and
//               Palmer 1948; Lambda = 4.1 R^-0.21 mm^-1, D0 = 3.67 / Lambda). RECALLED, not re-read at its source.
//   virga       the survival depth below the base, VIRGA_DEPTH_M (R / 5)^0.3 (10 / depression)^0.75: a model with a tuned
//               scale, not a published fit: 2.5 km for 5 mm/h through air 10 degrees from saturation, about 800 m for
//               2 mm/h in Las Vegas' July air (depression 33 degrees), the streamers of a high-based desert storm (the
//               first tuning, a depth of 1 km and an exponent of 1.5, left 130 m there: invisible).

/** sigma = A R^B km^-1 (see above). */
export const RAIN_EXTINCTION = Object.freeze({ a: 0.11, b: 0.88 });
/** Atlas et al. 1973 (see above). */
export const FALL_SPEED = Object.freeze({ a: 9.65, b: 10.3, c: 0.6 });
/** The model's survival depth (m) for 5 mm/h through air 10 degrees from saturation. */
export const VIRGA_DEPTH_M = 2500;
/** The rate (mm/h) a virga shaft carries aloft when the sample gives none (virga reports no rate at the ground). */
export const VIRGA_ALOFT_MMH = 10; // (tuned: 2 and 5 mm/h left virga a faint smudge; virga aloft is often heavier than what reaches the ground elsewhere)
/** The station's own core (convective rain reported at the ground): radius in metres. */
export const STATION_CORE_M = 4000;

const RAINING = new Set(['rain', 'drizzle', 'hail']);
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Extinction of rain (km^-1) at R mm/h; 0 when dry. */
export function rainExtinctionPerKm(R) {
  return R > 0 ? RAIN_EXTINCTION.a * R ** RAIN_EXTINCTION.b : 0;
}
/** The visibility (meteorological optical range, m) rain alone allows: 3.912 / sigma. Infinity when dry. */
export function rainVisibilityM(R) {
  const s = rainExtinctionPerKm(R);
  return s > 0 ? 3912 / s : Infinity;
}
/** Terminal fall speed (m/s) of a drop of D mm, at sea level; 0 for the smallest drops, where the fit turns negative. */
export function fallSpeedMs(Dmm) {
  return Math.max(0, FALL_SPEED.a - FALL_SPEED.b * Math.exp(-FALL_SPEED.c * Dmm));
}
/** The median volume diameter (mm) of rain at R mm/h (Marshall-Palmer, recalled). */
export function medianDropMm(R) {
  return R > 0 ? 0.89 * R ** 0.21 : 0;
}
/**
 * The fall speed (m/s) a shaft of R mm/h shows: the reflectivity-weighted mean over the Marshall-Palmer sizes
 * (N(D) ~ exp(-Lambda D), weighted by D^6), what a vertically pointing Doppler radar measures (Atlas et al. 1973's own
 * subject) and the drops that show as streaks: the large ones (6.2 m/s at 2 mm/h, 7.3 at 10). The median drop
 * falls slower (4 m/s at 2 mm/h).
 */
export function rainFallSpeedMs(R) {
  if (!(R > 0)) return 0;
  const lambda = 4.1 * R ** -0.21; // mm^-1
  let num = 0, den = 0;
  for (let D = 0.05; D <= 7; D += 0.05) { const w = D ** 6 * Math.exp(-lambda * D); num += w * fallSpeedMs(D); den += w; }
  return num / den;
}

/**
 * How far below the base (m) rain of R mm/h survives in air `depressionC` degrees from saturation at the ground
 * (the depression shrinks toward the base, which sits near the lifting condensation level; the model folds that in).
 */
export function virgaSurvivalM(R, depressionC) {
  const r = Math.max(R, 0.1), d = Math.max(depressionC, 0.5);
  return VIRGA_DEPTH_M * (r / 5) ** 0.3 * (10 / d) ** 0.75;
}

/**
 * The height above the ground (m) where a shaft from a base `baseAglM` up fades out: 0 when it reaches the ground.
 * @param {{ tempC: number, dewPointC: number }} sample
 */
export function virgaFadeAglM(sample, baseAglM, R) {
  const dep = (sample.tempC ?? 20) - (sample.dewPointC ?? sample.tempC ?? 20);
  return Math.max(0, baseAglM - virgaSurvivalM(R, dep));
}

/**
 * The shafts of one moment, from a weather sample (section 6.4) and the storm cells then:
 * { kind: 'none'|'stratiform'|'convective'|'virga', rateMmH (the sample's at the ground), baseM (the precipitating
 * layer's base, above sea level), fadeAglM, cores: [{ x, z, radiusM, rateMmH }] }.
 * @param {object} sample   the weather sample
 * @param {object[]} cells  cloudField.stormCells at that moment (each with rainCore)
 * @param {number} groundM  the ground's height above sea level
 */
export function shaftsOf(sample, cells, groundM) {
  const p = sample && sample.precip;
  const layers = (sample && sample.clouds) || [];
  const lowest = layers.length ? layers.reduce((a, b) => (b.baseM < a.baseM ? b : a)) : null;
  const baseM = p && p.virgaBaseM != null ? p.virgaBaseM : lowest ? lowest.baseM : groundM + 3000;
  const baseAgl = Math.max(0, baseM - groundM);
  const none = { kind: 'none', rateMmH: 0, baseM, fadeAglM: 0, cores: [] };
  if (!p) return none;
  const coresOf = () => (cells || []).filter((c) => c.rainCore && c.rainCore.rateMmH > 0)
    .map((c) => ({ x: c.x, z: c.z, radiusM: c.rainCore.radiusM, rateMmH: c.rainCore.rateMmH * (c.strength ?? 1) }));
  if (p.kind === 'virga') {
    const R = Math.max(p.rateMmH || 0, VIRGA_ALOFT_MMH);
    return { kind: 'virga', rateMmH: 0, baseM, fadeAglM: Math.max(1, virgaFadeAglM(sample, baseAgl, R)), aloftMmH: R, cores: p.convective ? coresOf() : [] };
  }
  if (!RAINING.has(p.kind) || !(p.rateMmH > 0)) {
    // no rain reported at the ground, but convective cells may still rain (a storm 20 km out on a dry afternoon)
    const cores = coresOf();
    return cores.length ? { kind: 'convective', rateMmH: 0, baseM, fadeAglM: fadeOf(sample, baseAgl, cores), cores } : none;
  }
  if (!p.convective) return { kind: 'stratiform', rateMmH: p.rateMmH, baseM, fadeAglM: 0, cores: [] };
  const cores = coresOf();
  cores.push({ x: 0, z: 0, radiusM: STATION_CORE_M, rateMmH: p.rateMmH, station: true });
  return { kind: 'convective', rateMmH: p.rateMmH, baseM, fadeAglM: 0, cores };
}
/** Convective rain under dry air (no rain reported at the ground): the heaviest core's fade height. */
function fadeOf(sample, baseAgl, cores) {
  const R = Math.max(...cores.map((c) => c.rateMmH));
  return virgaFadeAglM(sample, baseAgl, R);
}

/** How far past its radius a core's rain reaches: its rate falls from 0.2 of the radius to CORE_REACH of it. */
export const CORE_REACH = 1.3;
/** A core's rate at distance d (m): full in its middle, falling smoothly over hundreds of metres to 0 at 1.3 radii
 * (a shaft is soft at its sides; the first version fell over the outer 30 % and drew a box). */
export function coreRate(core, d) {
  return core.rateMmH * (1 - smoothstep(0.2 * core.radiusM, CORE_REACH * core.radiusM, d));
}

/**
 * The rain rate (mm/h) at a world position (x, z metres from the city's origin, y metres above the ground) in the
 * shafts of one moment (shaftsOf): 0 above the base and below a virga's fade height.
 */
export function rateIn(shafts, pos) {
  if (shafts.kind === 'none') return 0;
  const y = pos.y ?? 0;
  if (y < shafts.fadeAglM) return 0;
  let R = shafts.kind === 'stratiform' ? shafts.rateMmH : 0;
  if (shafts.kind === 'virga' && !shafts.cores.length) R = shafts.aloftMmH;
  for (const c of shafts.cores) R = Math.max(R, coreRate(c, Math.hypot(pos.x - c.x, pos.z - c.z)));
  return R;
}

/**
 * The field over time. `weatherAt(tMs)` gives the sample (env.weatherAt), `cellsAt(tMs)` the storm cells then (the
 * cloud field's stormCells with its advection), `groundM` the ground's height above sea level. Pure: every answer is a
 * function of (t, pos).
 */
export function createPrecipitation({ weatherAt, cellsAt = () => [], groundM = 0 }) {
  const shafts = (tMs) => shaftsOf(weatherAt(tMs), cellsAt(tMs), groundM);
  return {
    shafts,
    /** mm/h at a position (y above the ground) and a time. */
    rateAt(tMs, pos) { return rateIn(shafts(tMs), pos); },
    /** What env.at() reports: the rate, the extinction and the visibility rain alone allows, the fall speed. */
    at(tMs, pos) {
      const R = rateIn(shafts(tMs), pos);
      return { rainRateMmH: R, rainExtinctionPerKm: rainExtinctionPerKm(R), rainVisibilityM: rainVisibilityM(R), fallSpeedMs: rainFallSpeedMs(R) };
    },
  };
}
