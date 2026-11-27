// phase 4 (the night's dark end; the follow-up of the honest night): how a night frame shows what lies far under
// middle grey. All of it is here, behind one switch (DARK_END.on). Off by default until the owner chooses among the
// candidates: ?darkend=1 turns it on, ?darkD= ?darkSa= ?darkSb= ?darkFloor=0 ?darkBoost= set its candidate.
//
// The chain at the shipped night exposure (lv-strat-night): middle grey falls on 5.7 cd/m2; the lit facades (2 to 17
// cd/m2) and the streets (up to 11) land in the mid-tones; the sky glow (0.03 cd/m2 at the zenith, 0.15 ten degrees
// above the city) lies 5 to 7.5 stops under middle grey, and three's ACES fit has a hard black floor (an input under
// 0.00195 display-linear, 0.061 cd/m2 at that exposure, is exactly black) with a slope near 0.1 just above it: the sky
// came out at sRGB codes 0 to 2, black on any display, though a visitor on the Strip sees a plainly lit dark sky.
//
// The dark lift: what lies more than DARK_END.sb stops under middle grey is raised by DARK_END.D stops, keeping its own
// contrast (the beam against the sky beside it, the dome against the zenith); from DARK_END.sa stops under it fades to
// nothing, so the mid-tones and highlights (facades, signs, lamps) do not move. In stops under middle grey s:
//   s' = s - D smoothstep(sa, sb, s)        (monotonic: sb - sa > 1.5 D)
// and the ACES floor is moved to zero (the fit's own black offset added back), so true black stays black and a
// lights-out sky, 13 stops under, stays black too. The strength follows how night-like the light is (nightWeight of the
// exposure prior's EV): 1 at night, 0 from dusk up, so the day is untouched. DARK_END.nightEvBoost moves where Eye mode's
// night exposure sits (0: as shipped), for the comparison the owner asked for. The visibility model (which stars and
// how much of the Milky Way can be seen) is not touched: this decides only how what is drawn is shown.
import { uniform, float, vec3, log2, max, pow, smoothstep, dot } from 'three/tsl';

const q = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
const num = (k, d) => (q.has(k) && Number.isFinite(Number(q.get(k))) ? Number(q.get(k)) : d);

export const DARK_END = Object.freeze({
  on: q.get('darkend') === '1',
  /** stops raised, and the range (stops under middle grey) over which the raise comes in */
  D: num('darkD', 2.5), sa: num('darkSa', 1.5), sb: num('darkSb', 5.5),
  /** add back the ACES fit's black offset (its floor at 0.00195 display-linear) */
  floor: q.get('darkFloor') !== '0',
  /** EV added to Eye mode's night exposure (a candidate; 0 as shipped) */
  nightEvBoost: num('darkBoost', 0),
});

/** The ACES fit's black floor, display-linear (three's RRTAndODTFit is 0 at v0 = 0.00325; input / 0.6). */
export const ACES_FLOOR = 0.00195;

/** How night-like the light is, from the exposure prior's EV100: 1 at night (EV 3 and below), 0 from EV 6 up. */
export function nightWeight(ev100) {
  const t = Math.min(1, Math.max(0, (6 - ev100) / 3));
  return t * t * (3 - 2 * t);
}

/** The strength the look sets each frame (0 turns the stage into the identity). */
export const darkEndStrength = uniform(0).setName('darkEndStrength');

/** The stage on a pre-exposed linear colour (vec3 node), before the tone map. */
export function darkEndNode(rgb, { aces = true } = {}) {
  const w = darkEndStrength;
  const Y = max(dot(rgb, vec3(0.2126, 0.7152, 0.0722)), 1e-9);
  const s = log2(float(0.18).div(Y));
  const gain = pow(float(2), w.mul(DARK_END.D).mul(smoothstep(DARK_END.sa, DARK_END.sb, s)));
  const lifted = rgb.mul(gain);
  return DARK_END.floor && aces ? lifted.add(w.mul(ACES_FLOOR)) : lifted;
}

/** Eye mode's night exposure offset (EV) for a prior EV: DARK_END.nightEvBoost at night, 0 by day. */
export const nightEvOffset = (ev100) => (DARK_END.on ? DARK_END.nightEvBoost * nightWeight(ev100) : 0);
