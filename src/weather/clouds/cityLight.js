// The city's light arriving at a cloud from below (plan 01, sections 7.8 and 7.9; task T6.5), from phase 4's sky glow:
// its fluence volume (src/sky/skyglow.js `nodes.fluence`, the net flux and the scalar illuminance at a point, lux, with
// the lights-out factor and the switch-on states; zero outside +-100 km and above 20 km) and the CPU twin
// (`skyglow.fluence`). The volume is built in a worker: until it is in (night.ready()), the city lights nothing.
//
// A cloud base faces down: the light it receives from below, from the scalar illuminance E and the net flux F, is
// E / 4 + max(F . up, 0) / 2 (exact for light from every direction alike and for light from the lower half alike, three
// quarters of a beam straight up: the volume's light under a deck is the city's, from below and spread). In the
// interim city glow's warm colour (the volume holds one channel).
import { vec3, max } from 'three/tsl';
import { CITY_GLOW_RGB } from '../../sky/atmosphere/skyNode.js';

const Y = 0.2126 * CITY_GLOW_RGB[0] + 0.7152 * CITY_GLOW_RGB[1] + 0.0722 * CITY_GLOW_RGB[2];
export const CITY_RGB = CITY_GLOW_RGB.map((c) => c / Y);

/** Lux on a downward-facing surface from the fluence (E, F): E / 4 + max(F_y, 0) / 2. */
export const fromBelowLux = (E, Fy) => E / 4 + Math.max(Fy, 0) / 2;

/** CPU: lux from the city on a cloud base at world (x, y, z) (y above the city's ground); 0 before the volume is in. */
export function cityLuxCpu(skyglow, x, y, z) {
  const f = skyglow ? skyglow.fluence([x, y, z]) : null;
  return f ? fromBelowLux(f.E, f.F[1]) : 0;
}

/** The node: vec3 lux from the city at Q (relative to the planet's centre; its x and z are the world's). */
export function cityLightNode(skyglow, Q, groundR) {
  if (!skyglow) return vec3(0);
  const f = skyglow.nodes.fluence(Q.sub(vec3(0, groundR, 0)));
  return vec3(...CITY_RGB).mul(f.w.mul(0.25).add(max(f.y, 0).mul(0.5)));
}

/**
 * Phase 7: the radiance an isotropic scatterer at world `P` (metres; y above the city's ground) gives off per unit of
 * its scattering, from the city's light: the scalar illuminance over 4 pi (cd/m2 rgb, not pre-exposed), in the city
 * light's colour. The rain against the sky (rain/shafts.js) and the rain in the haze march (froxels' rain hook) use it.
 */
export function cityRadianceNode(skyglow, P) {
  if (!skyglow) return vec3(0);
  return vec3(...CITY_RGB).mul(skyglow.nodes.fluence(P).w.div(4 * Math.PI));
}
