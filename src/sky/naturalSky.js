// The natural night sky (plan 01, section 7.7; task T3.7): the light of a moonless sky far from any city, which the
// limiting-magnitude model and a lights-out sky need as a floor. Three parts, in cd/m2 above the atmosphere, each
// attenuated by the atmosphere along the view ray where it is drawn (src/sky/atmosphere/skyNode.js):
//   airglow             a thin emitting shell 85 to 100 km up; the path through it gives the brightening toward the
//                       horizon (van Rhijn) with no formula for it
//   zodiacal light      an analytic fit to Leinert et al. (1998)'s table over elongation from the Sun and ecliptic
//                       latitude: 60 S10 at the ecliptic pole, about 200 in the ecliptic at 90 degrees, rising toward
//                       the Sun, with the gegenschein opposite it
//   integrated starlight a uniform 39 S10 (Leinert's value near the north galactic pole) until phase 4 draws the stars
//                       and the faint-sky texture, which replace it
// Together they give a moonless zenith of 21.6 to 22.0 mag/arcsec2 (Hänel et al. 2018's natural range 21.4 to 21.9;
// Falchi et al. 2016 use 22.0). Units: 1 S10 = 8.36e-7 cd/m2 (22 mag/arcsec2 = 205 S10 = 1.71e-4 cd/m2, section 7.7).
import { Vector3 } from 'three';
import { cdM2FromMagArcsec2 } from '../core/units.js';

export const S10_CDM2 = cdM2FromMagArcsec2(22) / 205;
/** Airglow at the zenith above the atmosphere (S10) and its shell (km above sea level). */
export const AIRGLOW_ZENITH_S10 = 140;
export const AIRGLOW_SHELL_KM = [85, 100];
export const STARLIGHT_S10 = 39;
/** Colours, luminance 1: airglow's green oxygen line with sodium and OH, sunlight for the zodiacal light. */
export const AIRGLOW_RGB = [0.85, 1.1, 0.55];
export const STARLIGHT_RGB = [1.08, 1.0, 0.85];
const OBLIQUITY = 23.4393 * (Math.PI / 180);
/** The ecliptic's north pole in J2000 equatorial axes. */
export const ECLIPTIC_POLE_EQJ = new Vector3(0, -Math.sin(OBLIQUITY), Math.cos(OBLIQUITY));
const DEG = Math.PI / 180;

/** Zodiacal light (S10) at elongation `elongDeg` from the Sun and ecliptic latitude `betaDeg`. */
export function zodiacalS10(elongDeg, betaDeg) {
  const e = Math.max(elongDeg, 15);
  const ecliptic = 140 + 7000 * Math.exp(-(e - 15) / 12) + 250 * Math.exp(-(e - 30) / 40) + 40 * Math.exp(-(((180 - e) / 8) ** 2));
  return 60 + (ecliptic - 60) * Math.exp(-Math.abs(betaDeg) / 25);
}

/**
 * Airglow luminance above the atmosphere (cd/m2) seen from radius `rKm` along a ray of zenith cosine `mu`, on a planet
 * whose sea level is `seaKm`: the zenith value times the path through the shell over the shell's thickness.
 */
export function airglowCdM2(rKm, mu, seaKm) {
  const [h0, h1] = AIRGLOW_SHELL_KM;
  const d = (R) => -rKm * mu + Math.sqrt(Math.max(0, rKm * rKm * (mu * mu - 1) + R * R));
  const path = d(seaKm + h1) - d(seaKm + h0);
  return (AIRGLOW_ZENITH_S10 * S10_CDM2 * path) / (h1 - h0);
}

/**
 * The natural sky's luminance above the atmosphere toward `dir` (world, unit): { cdM2, parts }. `sunDir` the Sun's
 * true direction, `pole` the ecliptic pole in world axes, `rKm` and `seaKm` as airglowCdM2, `up` the local vertical.
 */
export function naturalSkyCdM2(dir, { sunDir, pole, up, rKm, seaKm }) {
  const mu = dir.dot(up);
  const elong = Math.acos(Math.max(-1, Math.min(1, dir.dot(sunDir)))) / DEG;
  const beta = Math.asin(Math.max(-1, Math.min(1, dir.dot(pole)))) / DEG;
  const parts = { airglow: airglowCdM2(rKm, mu, seaKm), zodiacal: zodiacalS10(elong, beta) * S10_CDM2, starlight: STARLIGHT_S10 * S10_CDM2 };
  return { cdM2: parts.airglow + parts.zodiacal + parts.starlight, parts };
}

/**
 * Krisciunas and Schaefer (1991): the sky's brightening by moonlight (cd/m2), for the Moon's phase angle `alphaDeg`,
 * its zenith distance `zMoonDeg`, the sky point's `zDeg`, their separation `rhoDeg` and the extinction `k` (mag per air
 * mass). Their stated accuracy is 8 to 23 %. The check for the moonlit sky of section 8.2 (T3.7).
 */
export function krisciunasSchaeferCdM2({ alphaDeg, zMoonDeg, zDeg, rhoDeg, k = 0.2 }) {
  const X = (z) => 1 / Math.sqrt(1 - 0.96 * Math.sin(z * DEG) ** 2);
  const I = 10 ** (-0.4 * (3.84 + 0.026 * Math.abs(alphaDeg) + 4e-9 * alphaDeg ** 4));
  const f = 10 ** 5.36 * (1.06 + Math.cos(rhoDeg * DEG) ** 2) + 10 ** (6.15 - rhoDeg / 40);
  const nL = f * I * 10 ** (-0.4 * k * X(zMoonDeg)) * (1 - 10 ** (-0.4 * k * X(zDeg)));
  return nL * 3.183e-6; // 1 nanolambert = 1e-9 / pi cd/cm2
}
