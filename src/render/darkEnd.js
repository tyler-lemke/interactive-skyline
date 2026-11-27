// phase 4 (the night's dark end; decisions 66 and 68 on the sky branch): how a night frame shows what lies far under
// middle grey, and how the eye's dark adaptation shows a sky without the city's light. All of it is here, behind one
// switch: on by default, ?darkend=0 turns it off (the shipped look before it, for comparisons); ?darkD= ?darkSa=
// ?darkSb= ?darkFloor=0 ?darkBoost= ?scotFloor= set other candidates.
//
// The chain at the shipped night exposure (lv-strat-night): middle grey falls on 5.7 cd/m2; the lit facades (2 to 17
// cd/m2) and the streets (up to 11) land in the mid-tones; the sky glow (0.03 cd/m2 at the zenith, 0.15 ten degrees
// above the city) lies 5 to 7.5 stops under middle grey, and three's ACES fit has a hard black floor (an input under
// 0.00195 display-linear, 0.061 cd/m2 at that exposure, is exactly black) with a slope near 0.1 just above it: the sky
// came out at sRGB codes 0 to 2, black on any display, though a visitor on the Strip sees a plainly lit dark sky.
//
// The dark lift (the owner chose M2 from the candidates): what lies more than DARK_END.sb stops under middle grey is
// raised by DARK_END.D stops, keeping its own contrast (the beam against the sky beside it, the dome against the
// zenith); from DARK_END.sa stops under it fades to nothing, so the mid-tones and highlights (facades, signs, lamps) do
// not move. In stops under middle grey s:
//   s' = s - D smoothstep(sa, sb, s)        (monotonic: sb - sa > 1.5 D)
// and the ACES floor is moved to zero (the fit's own black offset added back), so true black stays black. The strength
// follows how night-like the light is (nightWeight of the exposure prior's EV): 1 at night, 0 from dusk up, so the day
// is untouched. DARK_END.nightEvBoost moves where Eye mode's night exposure sits (0, as chosen).
//
// Dark adaptation (scotopic): Eye mode's exposure follows the prior, and the prior falls with the light all the way
// down: with the city's lights out it reads EV -10.8 (starlight) against the lit city's 1.2, the exposure opened a
// thousandfold and the natural sky (21.6 mag/arcsec2) came out at code 47, olive, brighter than the lit Strip's sky. An
// eye adapted to starlight still sees a dark sky, nearly without colour, the stars brilliant on it. So the eye's
// exposure has a ceiling: middle grey never stands for less than SCOTOPIC.floorCdM2, joined softly,
//   1 / exposure = 1 / eye's + 1 / (0.18 / floor)
// which leaves the lit city (0.2 %) and Fly's cruise over it (1.6 %, 0.02 EV) as they were and takes the starlit night's 123 to
// 13.4. A slope on the prior's EV cannot do it: from 1 % of the lights to none the prior falls 5.4 EV and the sky 2.2
// stops, so a curve that opens the exposure by more than that brightens the sky on screen, and one that does not leaves
// the starlit sky black. Measured (the top of the Strat deck's frame, sRGB codes) at 100, 50, 25, 10, 3, 1 and 0 % of
// the lights: 12, 11, 11, 11, 12, 11, 10 (before: 1, 1, 1, 1, 1, 1, 47); the July Milky Way with the lights out 21
// against the sky's 13 beside it (before: 84 against 56). What lies well under middle grey drains toward a blue-grey
// (rod vision) as much as the ceiling holds the exposure down (eye's / (eye's + ceiling)): none for the lit city, nine
// tenths under starlight (the sky's chroma 4 against 37 to 51). The visibility model (which stars and how much of the
// Milky Way can be seen) reads the prior, not the exposure, and is not touched.
import { uniform, float, vec3, log2, max, pow, smoothstep, dot, mix } from 'three/tsl';

const q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
const num = (k, d) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);

export const DARK_END = Object.freeze({
  on: q.get('darkend') !== '0',
  /** stops raised, and the range (stops under middle grey) over which the raise comes in: M2 */
  D: num('darkD', 1.5), sa: num('darkSa', 2.5), sb: num('darkSb', 6),
  /** add back the ACES fit's black offset (its floor at 0.00195 display-linear) */
  floor: q.get('darkFloor') !== '0',
  /** EV added to Eye mode's night exposure (a candidate; 0 as chosen) */
  nightEvBoost: num('darkBoost', 0),
});

export const SCOTOPIC = Object.freeze({
  /** the least luminance (cd/m2) middle grey stands for in Eye mode: the eye's adaptation stops there */
  floorCdM2: num('scotFloor', 0.012),
  /** the rods' grey, luminance 1 (a blue-grey: the Purkinje shift as it is seen) */
  tint: [0.92, 1.0, 1.17],
});

/** The ACES fit's black floor, display-linear (three's RRTAndODTFit is 0 at v0 = 0.00325; input / 0.6). */
export const ACES_FLOOR = 0.00195;

/** How night-like the light is, from the exposure prior's EV100: 1 at night (EV 3 and below), 0 from EV 6 up. */
export function nightWeight(ev100) {
  const t = Math.min(1, Math.max(0, (6 - ev100) / 3));
  return t * t * (3 - 2 * t);
}

/**
 * Eye mode's exposure under the scotopic ceiling, and how far the eye is into rod vision (0 to 1), for the exposure the
 * eye's curve gives. The identity with the switch off.
 */
export function scotopic(eyeExposure) {
  if (!DARK_END.on || !(eyeExposure > 0)) return { exposure: eyeExposure, rods: 0 };
  const ceiling = 0.18 / SCOTOPIC.floorCdM2;
  return { exposure: 1 / (1 / eyeExposure + 1 / ceiling), rods: eyeExposure / (eyeExposure + ceiling) };
}

/** The strengths set each frame (0 turns the stage into the identity): the lift by the look, the rods by the exposure. */
export const darkEndStrength = uniform(0).setName('darkEndStrength');
export const scotopicStrength = uniform(0).setName('darkEndScotopic');

/** The stage on a pre-exposed linear colour (vec3 node), before the tone map. */
export function darkEndNode(rgb, { aces = true } = {}) {
  const w = darkEndStrength;
  const Y = max(dot(rgb, vec3(0.2126, 0.7152, 0.0722)), 1e-9);
  const s = log2(float(0.18).div(Y));
  // rod vision: what lies two stops and more under middle grey loses its colour (stars and lit things keep theirs)
  const rods = scotopicStrength.mul(smoothstep(1, 3, s));
  const grey = mix(rgb, vec3(...SCOTOPIC.tint).mul(Y), rods);
  const gain = pow(float(2), w.mul(DARK_END.D).mul(smoothstep(DARK_END.sa, DARK_END.sb, s)));
  const lifted = grey.mul(gain);
  return DARK_END.floor && aces ? lifted.add(w.mul(ACES_FLOOR)) : lifted;
}

/** Eye mode's exposure offset (EV) for a prior EV: the night boost at night (0 as chosen); 0 by day and when off. */
export const nightEvOffset = (ev100) => (DARK_END.on ? DARK_END.nightEvBoost * nightWeight(ev100) : 0);
