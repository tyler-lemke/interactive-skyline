// Named weather scenes (plan 01, sections 4.2 and 6.4; task T5.1): each is a complete WeatherSample. Heights are
// given above the ground here and returned above sea level, so a preset looks the same over either city. The
// numbers are typical of the desert South-west (section 6.1, finding 7): dry air, a deep mixed layer by day,
// monsoon storms with high bases and virga.
import { rhFrom } from './schema.js';
import { zonedParts, zonedToUtc } from '../core/time.js';

export const PRESETS = [
  { id: 'clear', label: 'Clear' },
  { id: 'hazy', label: 'Hazy' },
  { id: 'dusty', label: 'Dusty' },
  { id: 'cumulus', label: 'Fair-weather cumulus' },
  { id: 'cirrus', label: 'High cirrus' },
  { id: 'overcast', label: 'Overcast' },
  { id: 'rain', label: 'Rain' },
  { id: 'monsoon', label: 'Monsoon storm' },
  { id: 'haboob', label: 'Haboob' },
  { id: 'virga', label: 'Virga at sunset' },
];
/** Scripted presets, by id (env.freeze({ weather: id })); not in the #sky list of section 4.2. */
export const SCRIPTS = [{ id: 'monsoon-sequence', label: 'Monsoon evening (40 min)' }];

// [genus, base above ground (m), depth (m), cover]
const SCENES = {
  clear: { tempC: 24, dewPointC: -4, wind: [200, 3, 5], visibilityM: 160000, aod: 0.05, dust: 4, pm25: 4, layer: 2500 },
  hazy: { tempC: 30, dewPointC: 2, wind: [180, 2, 4], visibilityM: 30000, aod: 0.35, dust: 12, pm25: 35, layer: 1800, wx: ['HZ'] },
  dusty: { tempC: 31, dewPointC: -6, wind: [210, 11, 17], visibilityM: 16000, aod: 0.4, dust: 400, pm25: 30, layer: 2500, angstrom: 0.3, wx: ['BLDU'] },
  cumulus: { tempC: 33, dewPointC: 4, wind: [190, 4, 7], visibilityM: 120000, aod: 0.08, dust: 8, pm25: 6, layer: 3000,
    clouds: [['cu', 2800, 900, 0.25]] },
  cirrus: { tempC: 26, dewPointC: -2, wind: [240, 4, 6], visibilityM: 140000, aod: 0.06, dust: 4, pm25: 5, layer: 2200,
    clouds: [['ci', 8800, 1200, 0.45]] },
  overcast: { tempC: 12, dewPointC: 6, wind: [160, 4, 7], visibilityM: 40000, aod: 0.08, dust: 3, pm25: 6, layer: 1200,
    clouds: [['sc', 1200, 700, 1], ['as', 3500, 1800, 0.75]] },
  rain: { tempC: 14, dewPointC: 12, wind: [150, 5, 9], visibilityM: 12000, aod: 0.1, dust: 2, pm25: 6, layer: 900,
    clouds: [['st', 450, 400, 1], ['as', 2500, 2500, 1]], precip: [3, 'rain', false], wx: ['RA', 'BR'] },
  monsoon: { tempC: 34, dewPointC: 15, wind: [140, 9, 18], visibilityM: 30000, aod: 0.15, dust: 40, pm25: 12, layer: 3500,
    clouds: [['cb', 2600, 9500, 0.45], ['ac', 4500, 600, 0.3], ['ci', 10500, 1200, 0.6]], precip: [12, 'rain', true],
    storm: [true, 6, 2, 1500], wx: ['TSRA'] },
  // the air ahead of the front; the wall's own visibility is HABOOB.visibilityM (T7.6: the wall carries the dust)
  haboob: { tempC: 36, dewPointC: 10, wind: [150, 18, 27], visibilityM: 30000, aod: 0.3, dust: 60, pm25: 25, layer: 2000, angstrom: 0.6,
    clouds: [['cb', 3000, 8500, 0.35]], storm: [true, 1, 1, 1200], dustWall: [150, 6000, 15, 1500], wx: ['VCTS', 'BLDU'] },
  virga: { tempC: 35, dewPointC: 2, wind: [200, 5, 9], visibilityM: 110000, aod: 0.09, dust: 15, pm25: 7, layer: 3800,
    clouds: [['ac', 3600, 900, 0.4], ['tcu', 3200, 3500, 0.2]], precip: [0, 'virga', true], virgaAgl: 3200, wx: ['VIRGA'] },
};

// ---------------------------------------------------------------- the monsoon evening (T7.7)
// A 40-minute script from 19:20 to 20:00 local time (a July sunset in Las Vegas is near 19:58): towering cumulus with
// distant lightning; an outflow front raising dust ahead of the storm; heavy rain; clearing; virga at sunset. Before
// the start the first scene holds, after the end the last. Every number moves smoothly between the keyframes
// (smoothstep in time), so nothing jumps: the same four layers stay in the list throughout (a layer is "gone" at a
// cover of 0.02), the storm keeps its two cells, the dust front is always placed (its distance moves at its speed, 0 once
// it has passed), and the kind of precipitation changes only while the rate is (near) zero.
export const SEQUENCE_START = { hour: 19, minute: 20 };
export const SEQUENCE_MINUTES = 40;
// minute: [tempC, dewPointC, windDir, windMs, gustMs, visibilityKm, aod, dustUg, rateMmH, flashPerMin,
//          cb cover, cb top agl, tcu cover, ac cover, ci cover]
const KEYS = [
  [0, [38, 8, 190, 4, 7, 100, 0.10, 10, 0, 1, 0.05, 7000, 0.25, 0.20, 0.30]],
  [8, [38, 9, 160, 6, 12, 90, 0.12, 15, 0, 3, 0.20, 9000, 0.35, 0.25, 0.35]],
  [12, [37, 10, 150, 12, 22, 40, 0.30, 150, 0, 6, 0.35, 9800, 0.30, 0.25, 0.40]],
  [15, [34, 11, 150, 15, 26, 5, 0.80, 800, 0, 8, 0.42, 10000, 0.27, 0.25, 0.43]],
  [16, [33, 12, 150, 15, 26, 5, 0.80, 800, 0, 8, 0.45, 10000, 0.25, 0.25, 0.45]],
  [18, [31, 14, 150, 13, 24, 4, 0.75, 700, 0.5, 10, 0.50, 10000, 0.20, 0.25, 0.45]],
  [22, [27, 18, 160, 10, 20, 3, 0.35, 150, 30, 12, 0.55, 10000, 0.15, 0.25, 0.45]],
  [28, [26, 18, 180, 8, 15, 5, 0.20, 50, 25, 8, 0.50, 9500, 0.10, 0.30, 0.45]],
  [32, [27, 16, 200, 6, 11, 20, 0.15, 30, 2, 2, 0.30, 8500, 0.08, 0.35, 0.40]],
  [34, [28, 14, 210, 5, 9, 50, 0.12, 25, 0, 0.5, 0.18, 8000, 0.10, 0.38, 0.35]],
  [36, [29, 11, 210, 5, 9, 80, 0.10, 20, 0, 0, 0.10, 7500, 0.14, 0.40, 0.30]],
  [40, [30, 6, 210, 5, 9, 100, 0.09, 15, 0, 0, 0.05, 7000, 0.18, 0.40, 0.25]],
];
/** The dust front: from the south-east at 15 m/s, at the station at minute 15; 5 km visibility inside (the keys' at 15). */
const FRONT = { bearingDeg: 150, speedMs: 15, arrivesMin: 15, heightM: 1200, visibilityM: 5000 };
/**
 * The haboob (T7.6): a front that starts HABOOB.startM away every HABOOB.periodMin minutes (on the UTC clock, so any
 * moment has one answer), approaches at its speed, passes over the city at minute startM / speed / 60 (6 min 40 s) and
 * goes on, its tail thinning; it builds up over its first minute (the outflow raising the dust). Inside it the
 * visibility is visibilityM; ahead of it the air is the preset's.
 */
export const HABOOB = { periodMin: 30, startM: 6000, buildS: 60, visibilityM: 1200 };
/** The haboob's front at `t`: { frontM (signed: + ahead of the city), strength 0..1, phaseS }. */
export function haboobFront(t, speedMs = 15) {
  const period = HABOOB.periodMin * 60000;
  const phaseS = ((((t % period) + period) % period) / 1000);
  return { frontM: HABOOB.startM - speedMs * phaseS, strength: smoothstep(Math.min(1, phaseS / HABOOB.buildS)), phaseS };
}

const smoothstep = (x) => x * x * (3 - 2 * x);
/** The script's values at `m` minutes from its start (clamped to the script). */
export function sequenceValues(m) {
  const t = Math.min(SEQUENCE_MINUTES, Math.max(0, m));
  let i = 0;
  while (i < KEYS.length - 2 && t > KEYS[i + 1][0]) i++;
  const [m0, a] = KEYS[i], [m1, b] = KEYS[i + 1];
  const f = smoothstep(Math.min(1, Math.max(0, (t - m0) / (m1 - m0))));
  return a.map((v, k) => v + (b[k] - v) * f);
}
/** The script's start (UTC ms) for the local day of `t` in `zone`. */
export function sequenceStart(t, zone) {
  const d = zonedParts(t, zone);
  return zonedToUtc({ year: d.year, month: d.month, day: d.day, hour: SEQUENCE_START.hour, minute: SEQUENCE_START.minute }, zone);
}
function sequenceSample(t, groundM, zone) {
  const start = sequenceStart(t, zone);
  const m = (t - start) / 60000;
  const [tempC, dewPointC, dirDeg, speedMs, gustMs, visKm, aod, dust, rate, flash, cbCover, cbTop, tcuCover, acCover, ciCover] = sequenceValues(m);
  const raining = rate > 0.001, virga = !raining && Math.min(SEQUENCE_MINUTES, m) > 35;
  const layer = (genus, agl, depth, cover) => ({ genus, baseM: groundM + agl, topM: groundM + agl + depth, cover: Math.max(0.02, cover) });
  const clouds = [layer('cb', 2600, cbTop - 2600, cbCover), layer('tcu', 2900, 4200, tcuCover), layer('ac', 3600, 900, acCover), layer('ci', 10500, 1200, ciCover)]
    .sort((p, q) => p.baseM - q.baseM);
  const wx = [];
  if (flash > 0.01) wx.push(raining ? 'TSRA' : 'VCTS');
  else if (raining) wx.push('RA');
  if (dust > 300) wx.push('BLDU');
  if (virga) wx.push('VIRGA');
  return {
    t, source: { surface: 'preset', clouds: 'preset', aerosol: 'preset' },
    tempC, dewPointC, rh: rhFrom(tempC, dewPointC),
    pressureHPa: 1013.25 * (1 - 2.25577e-5 * groundM) ** 5.25588,
    wind: { dirDeg, speedMs, gustMs },
    windAloft: [],
    visibilityM: visKm * 1000, visibilityCensored: false,
    aerosol: { aod550: aod, angstrom: 0.3 + 1.0 * Math.min(1, 50 / Math.max(dust, 1)), dustUgM3: dust, pm25UgM3: 5 + dust * 0.05, layerHeightM: 3000 },
    clouds,
    precip: { rateMmH: raining ? rate : 0, kind: raining ? 'rain' : virga ? 'virga' : 'none', convective: true, virgaBaseM: virga ? groundM + 3600 : null },
    storm: { thunder: flash > 0.01, flashRatePerMin: flash, cells: 2, capeJKg: 1800 },
    // the front's distance to the station, 0 once it has passed (the dust behind it settles over the next six minutes)
    dustWall: { active: Math.min(SEQUENCE_MINUTES, Math.max(0, m)) < FRONT.arrivesMin + 6, bearingDeg: FRONT.bearingDeg,
      distanceM: Math.max(0, (FRONT.arrivesMin - Math.min(SEQUENCE_MINUTES, Math.max(0, m))) * 60 * FRONT.speedMs), speedMs: FRONT.speedMs, heightM: FRONT.heightM,
      // T7.6: the front's signed position (it goes on past the city) and the visibility inside it
      frontM: (FRONT.arrivesMin - Math.min(SEQUENCE_MINUTES, Math.max(0, m))) * 60 * FRONT.speedMs, visibilityM: FRONT.visibilityM },
    wxCodes: wx,
  };
}

/**
 * The preset `id` (the clear one if unknown) as a complete sample at time `t`, over ground at `groundM` metres.
 * Returns a fresh object every time. `zone`: the city's time zone, for the scripted presets (the monsoon evening).
 */
export function presetSample(id, t, groundM, { zone = 'America/Los_Angeles' } = {}) {
  if (id === 'monsoon-sequence') return sequenceSample(t, groundM, zone);
  const p = SCENES[id] || SCENES.clear;
  const [dirDeg, speedMs, gustMs] = p.wind;
  const clouds = (p.clouds || [])
    .map(([genus, agl, depth, cover]) => ({ genus, baseM: groundM + agl, topM: groundM + agl + depth, cover }))
    .sort((a, b) => a.baseM - b.baseM);
  const [rateMmH, kind, convective] = p.precip || [0, 'none', false];
  const [thunder, flashRatePerMin, cells, capeJKg] = p.storm || [false, 0, 0, null];
  return {
    t, source: { surface: 'preset', clouds: 'preset', aerosol: 'preset' },
    tempC: p.tempC, dewPointC: p.dewPointC, rh: rhFrom(p.tempC, p.dewPointC),
    pressureHPa: 1013.25 * (1 - 2.25577e-5 * groundM) ** 5.25588,
    wind: { dirDeg, speedMs, gustMs },
    windAloft: [],
    visibilityM: p.visibilityM, visibilityCensored: false,
    aerosol: { aod550: p.aod, angstrom: p.angstrom ?? 1.3, dustUgM3: p.dust, pm25UgM3: p.pm25, layerHeightM: p.layer },
    clouds,
    precip: { rateMmH, kind, convective, virgaBaseM: p.virgaAgl ? groundM + p.virgaAgl : null },
    storm: { thunder, flashRatePerMin, cells, capeJKg },
    dustWall: p.dustWall ? dustWallOf(id, p.dustWall, t) : null,
    wxCodes: [...(p.wx || [])],
  };
}

/** A preset's dust wall at `t` (the haboob's moves: haboobFront). */
function dustWallOf(id, [bearingDeg, distanceM, speedMs, heightM], t) {
  if (id !== 'haboob') return { active: true, bearingDeg, distanceM, speedMs, heightM };
  const f = haboobFront(t, speedMs);
  return { active: true, bearingDeg, distanceM: Math.max(0, f.frontM), speedMs, heightM, frontM: f.frontM, visibilityM: HABOOB.visibilityM, strength: f.strength };
}

export const presetLabel = (id) => (PRESETS.find((p) => p.id === id) || PRESETS[0]).label;
