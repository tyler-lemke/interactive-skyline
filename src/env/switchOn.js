// When the city's lights come on (plan 01, sections 7.12 and 11.4; task T3.9). Pure: the Sun's altitude and the local
// hour in, each kind's share switched on out (env.state.lights; the materials read them as the switchOn uniforms).
//   street   photocells: on at -1 degree, over about a degree
//   signs    on at +2 degrees, before sunset
//   windows  a share rising from 0 at the horizon to all at -8 degrees (each window compares its own hash with the
//            share, so they come on one by one over about 40 minutes), times the hour-of-night occupancy
const smooth = (t) => t * t * (3 - 2 * t);
const ramp = (from, to, x) => smooth(Math.min(1, Math.max(0, (x - from) / (to - from))));

/** The share of windows lit by the hour of night (local hours, 0-24): all until 22:00, about 45 % from 02:00 to 05:00. */
export function occupancy(hour) {
  const h = ((hour % 24) + 24) % 24;
  if (h >= 22) return 1 - 0.55 * ramp(22, 26, h);
  if (h < 2) return 1 - 0.55 * ramp(-2, 2, h);
  if (h < 5) return 0.45;
  if (h < 6.5) return 0.45 + 0.55 * ramp(5, 6.5, h);
  return 1;
}

/** { windows, street, signs } in 0..1 for a solar altitude (degrees) and a local hour. */
export function switchOnAt(sunAltDeg, localHour) {
  return {
    street: ramp(-0.5, -1.5, sunAltDeg),
    signs: ramp(2.5, 1.5, sunAltDeg),
    windows: ramp(0, -8, sunAltDeg) * occupancy(localHour),
  };
}
