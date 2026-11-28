// Wet surfaces' state (plan 01, section 7.11; task T7.3): a film (0..1) that saturates within minutes of rain and dries
// in tens of minutes in desert heat, and puddles (0..1) that fill more slowly and last hours, at any place and time.
//
// Exact after any scrub: the state at t is a function of t alone. It is the water balance integrated over the rain and
// the drying of the past, in five-minute bins aligned to the epoch (each bin's rates taken at its middle: exact for the
// hourly weather series, which is linear within an hour), from a fixed starting point: the UTC midnight one to two days
// back, with no water then. Across a midnight the starting point moves a day; what that changes is water more than a
// day old, which the drying has removed (under 1e-3 of the puddles' capacity after a day, see the tests).
//
// Within a bin the rates are constant and each step is solved exactly:
//   film      W' = R - E, held in [0, FILM_CAPACITY_MM]; the rain beyond capacity runs off into the puddles
//   puddles   P' = q - E - k P, held in [0, PUDDLE_CAPACITY_MM] (q the film's run-off, k the drainage)
// with R the rain at the ground (mm/h) and E the evaporation (mm/h) from the temperature, the dew point, the wind and
// the sunlight (evaporationMmH).
//
// The constants (a model; none is a published fit for pavement):
//   film capacity 0.4 mm: a road's texture holds a few tenths of a millimetre before water stands (so 5 mm/h saturates
//     it in about five minutes, inside the plan's ten);
//   puddle capacity 4 mm averaged over the puddle-prone area, drainage 0.25 per hour;
//   evaporation: the aerodynamic term of Penman's open-water formula, 0.26 (1 + 0.54 u) mm/day per hPa of vapour
//     deficit (u the wind at 2 m, m/s; RECALLED, not re-read at its source), plus a sunlight term of up to 0.5 mm/h on
//     dark pavement (tuned: with it a film dries in 15 to 30 minutes on a July afternoon after a storm, the plan's
//     acceptance).

export const FILM_CAPACITY_MM = 0.4;
export const PUDDLE_CAPACITY_MM = 4;
export const PUDDLE_DRAIN_PER_H = 0.25;
export const SUN_EVAPORATION_MMH = 0.5;
export const BIN_MIN = 5;
const BIN_MS = BIN_MIN * 60000;
const DAY_MS = 86400000;

/** Saturation vapour pressure over water (hPa) at T degrees C (Magnus, Alduchov and Eskridge's constants). */
export function saturationHpa(tC) {
  return 6.1094 * Math.exp((17.625 * tC) / (tC + 243.04));
}

/**
 * Evaporation from a wet surface (mm/h).
 * @param {{ tempC: number, dewPointC: number, windMs?: number, sunAltDeg?: number, cloudCover?: number }} c
 */
export function evaporationMmH({ tempC, dewPointC, windMs = 0, sunAltDeg = -90, cloudCover = 0 }) {
  const deficit = Math.max(0, saturationHpa(tempC) - saturationHpa(Math.min(dewPointC, tempC)));
  const aero = (0.26 * (1 + 0.54 * Math.max(0, windMs)) * deficit) / 24;
  const sun = Math.max(0, Math.sin((sunAltDeg * Math.PI) / 180)) * (1 - 0.75 * Math.min(1, Math.max(0, cloudCover)));
  return aero + SUN_EVAPORATION_MMH * sun;
}

/**
 * One step of the water balance, solved exactly for constant rates over `dtH` hours.
 * @param {{ filmMm: number, puddleMm: number }} s
 * @returns {{ filmMm: number, puddleMm: number }}
 */
export function step(s, rateMmH, evapMmH, dtH) {
  if (!(dtH > 0)) return { filmMm: s.filmMm, puddleMm: s.puddleMm };
  const R = Math.max(0, rateMmH), E = Math.max(0, evapMmH);
  // the film: linear in time, held in [0, capacity]; what rains beyond capacity runs off (over the time it is full)
  const net = R - E;
  let film = s.filmMm + net * dtH, runoff = 0;
  if (film > FILM_CAPACITY_MM) { runoff = film - FILM_CAPACITY_MM; film = FILM_CAPACITY_MM; }
  if (film < 0) film = 0;
  // the puddles: P' = q - E - k P with q the run-off spread over the step
  const k = PUDDLE_DRAIN_PER_H, q = runoff / dtH;
  const Pinf = (q - E) / k, P0 = s.puddleMm;
  let P = Pinf + (P0 - Pinf) * Math.exp(-k * dtH);
  if (P < 0) P = 0; // dry before the step ends (Pinf < 0): it stays dry
  if (P > PUDDLE_CAPACITY_MM) P = PUDDLE_CAPACITY_MM;
  return { filmMm: film, puddleMm: P };
}

/**
 * The state over time, at a place. `rateAt(tMs, pos)` gives the rain at the ground there (mm/h; precipitation.js
 * rateAt with y 0), `conditionsAt(tMs)` the drying conditions ({ tempC, dewPointC, windMs, sunAltDeg, cloudCover }).
 * Positions are taken on a grid of `cellM` metres (the rain's own scale is kilometres), and each place's integration
 * is kept for the current starting point, so a frame costs one partial bin.
 */
export function createWetness({ rateAt, conditionsAt, cellM = 500 }) {
  const runs = new Map(); // `${anchor}|${cell}` -> { states: [{filmMm, puddleMm}] at bin boundaries from the anchor }
  const binRates = (k, pos) => {
    const tMid = (k + 0.5) * BIN_MS;
    return [rateAt(tMid, pos), evaporationMmH(conditionsAt(tMid))];
  };
  function at(tMs, pos = { x: 0, y: 0, z: 0 }) {
    const anchor = Math.floor(tMs / DAY_MS) * DAY_MS - DAY_MS;
    const cx = Math.round((pos.x || 0) / cellM), cz = Math.round((pos.z || 0) / cellM);
    const p = { x: cx * cellM, y: 0, z: cz * cellM };
    const key = `${anchor}|${cx},${cz}`;
    let run = runs.get(key);
    if (!run) {
      if (runs.size > 256) runs.clear();
      run = { states: [{ filmMm: 0, puddleMm: 0 }] };
      runs.set(key, run);
    }
    const k0 = anchor / BIN_MS, kt = Math.floor(tMs / BIN_MS);
    const need = kt - k0; // full bins from the anchor to t's bin
    while (run.states.length <= need) {
      const i = run.states.length - 1;
      const [R, E] = binRates(k0 + i, p);
      run.states.push(step(run.states[i], R, E, BIN_MIN / 60));
    }
    const [R, E] = binRates(kt, p);
    const s = step(run.states[need], R, E, (tMs - kt * BIN_MS) / 3600000);
    return { film: s.filmMm / FILM_CAPACITY_MM, puddles: s.puddleMm / PUDDLE_CAPACITY_MM, filmMm: s.filmMm, puddleMm: s.puddleMm };
  }
  return { at, clear() { runs.clear(); } };
}
