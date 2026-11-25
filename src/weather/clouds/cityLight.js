// The city's light arriving at a cloud from below (plan 01, sections 7.8 and 7.9; task T6.5).
//
// STAND-IN (marked for the merge with phase 4): the real quantity is phase 4's sky-glow fluence volume, exported as
// env.nodes.artificialLight(posWorld) (vec3 lux arriving from the city) and its CPU twin env.at(pos).artificialLux
// (section 11.5 and 11.4). Until those are real (env.nodes.artificialLight.stub is true while it is the phase 1 stub),
// this is the interim city glow of decision 19 carried to a cloud base: the light a deck receives from below falls
// off with the distance from the city's centre as 1 / (1 + (d / D)^2), its strength at the centre chosen so that an
// overcast's zenith is about ten times the clear sky's interim glow there and about three times at 30 km, Kyba et
// al.'s 10.1 and 2.8 (section 8.2): D = 9.2 km against the interim glow's own 20 km. Times the street lights' switch-on
// and the lights-out factor, in the interim glow's warm colour.
import { float, vec3, length, max, select } from 'three/tsl';
import { CITY_GLOW_ZENITH } from '../../sky/atmosphere/index.js';
import { CITY_GLOW_RGB } from '../../sky/atmosphere/skyNode.js';

/** Lux at a cloud base over the centre, per cd/m2 of the interim glow's zenith: 0.9 lux for Las Vegas' 0.022. */
export const BASE_LUX_PER_ZENITH = 0.9 / 0.022;
export const CITY_FALLOFF_M = 9200;
const Y = 0.2126 * CITY_GLOW_RGB[0] + 0.7152 * CITY_GLOW_RGB[1] + 0.0722 * CITY_GLOW_RGB[2];
export const CITY_RGB = CITY_GLOW_RGB.map((c) => c / Y);

/** The stand-in's strength at the centre (lux) for a city, its street lights' switch-on and the lights-out factor. */
export const cityBaseLux = (cityId, street, cityFactor) => (CITY_GLOW_ZENITH[cityId] ?? CITY_GLOW_ZENITH.lv) * BASE_LUX_PER_ZENITH * street * cityFactor;

/** CPU: lux from the city at world (x, z) (stand-in). */
export const cityLuxCpu = (centreLux, x, z) => centreLux / (1 + (Math.hypot(x, z) / CITY_FALLOFF_M) ** 2);

/**
 * The node: vec3 lux from the city at Q (relative to the planet's centre; its x and z are the world's). Uses phase 4's
 * env.nodes.artificialLight when it is real.
 */
export function cityLightNode(env, U, Q, groundR) {
  const real = env && env.nodes && env.nodes.artificialLight && !env.nodes.artificialLight.stub;
  if (real) return env.nodes.artificialLight(Q.sub(vec3(0, groundR, 0)));
  const d = length(Q.xz).div(U.cityFalloff);
  return vec3(...CITY_RGB).mul(U.cityLux.div(d.mul(d).add(1)));
}
void float; void max; void select;
