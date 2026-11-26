// Eclipses (plan 01, T8.1, decision 64): the Moon over the Sun and the Earth's shadow on the Moon. Pure: no renderer
// and no DOM; three.js only for Vector3. The same per-point formulas are written in TSL in the sky node
// (src/sky/atmosphere/skyNode.js), so what the CPU averages for the light on the ground is what the disc shows.
//
// Solar: the fraction of the Sun's disc the Moon's covers, from the two discs as the sky node draws them (their true,
// unrefracted directions and angular radii). It multiplies the Sun's light everywhere the light is read (the key
// light, the sky's tables and the exposure prior); the disc itself shows the bite instead.
//
// Lunar: astronomy-engine's shadow model (the Earth's radius plus 88 km of atmosphere: its EarthShadow and CalcShadow,
// which its SearchLunarEclipse uses). A point of the Moon at distance d from the shadow's axis receives the part of the
// solar disc the Earth does not cover (the penumbra, exact for two discs) plus sunlight bent into the umbra by the
// Earth's atmosphere, dim and red (a working model, not a measurement; decision 64 gives its numbers).
import { Body, GeoVector, GeoMoon, KM_PER_AU } from 'astronomy-engine';
import { Vector3 } from 'three';

export const SUN_RADIUS_KM = 695700;
/** The Earth's shadow-casting radius: astronomy-engine's EARTH_ECLIPSE_RADIUS_KM (6,371 km plus 88 km of air). */
export const EARTH_SHADOW_RADIUS_KM = 6371 + 88;

/** Fraction of the solar disc's area covered by the Moon's: two discs of angular radii `rs`, `rm` whose centres
 * are `d` apart (any one unit). */
export function discOverlap(rs, rm, d) {
  if (d >= rs + rm) return 0;
  if (d <= Math.abs(rm - rs)) return rm >= rs ? 1 : (rm * rm) / (rs * rs);
  const a = rs * rs * Math.acos((d * d + rs * rs - rm * rm) / (2 * d * rs));
  const b = rm * rm * Math.acos((d * d + rm * rm - rs * rs) / (2 * d * rm));
  const c = 0.5 * Math.sqrt((-d + rs + rm) * (d + rs - rm) * (d - rs + rm) * (d + rs + rm));
  return (a + b - c) / (Math.PI * rs * rs);
}

/** The angle between two unit vectors, accurate when it is small (the chord, not the dot product). */
export function angleBetween(a, b) {
  const c = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  return 2 * Math.asin(Math.min(1, c / 2));
}

/** The fraction of the Sun's disc covered by the Moon's, as drawn: true directions (unit vectors), angular radii. */
export function solarEclipsedFraction(sunDir, sunRadiusRad, moonDir, moonRadiusRad) {
  return discOverlap(sunRadiusRad, moonRadiusRad, angleBetween(sunDir, moonDir));
}

/**
 * The Earth's shadow at the Moon, at an astronomy-engine time: the point of the shadow's axis nearest the Moon's
 * centre, relative to it (J2000 equatorial, km; the observer cancels), the umbra's and the penumbra's radii there
 * (km), and the ratio of the Earth's to the Sun's angular radius as seen from the Moon.
 */
export function earthShadowAtMoon(time) {
  const s = GeoVector(Body.Sun, time, true);
  const m = GeoMoon(time);
  const e = [-s.x, -s.y, -s.z];
  const u = (e[0] * m.x + e[1] * m.y + e[2] * m.z) / (e[0] * e[0] + e[1] * e[1] + e[2] * e[2]);
  const umbraKm = SUN_RADIUS_KM - (1 + u) * (SUN_RADIUS_KM - EARTH_SHADOW_RADIUS_KM);
  const penumbraKm = -SUN_RADIUS_KM + (1 + u) * (SUN_RADIUS_KM + EARTH_SHADOW_RADIUS_KM);
  const offsetKm = [(u * e[0] - m.x) * KM_PER_AU, (u * e[1] - m.y) * KM_PER_AU, (u * e[2] - m.z) * KM_PER_AU];
  const moonKm = Math.hypot(m.x, m.y, m.z) * KM_PER_AU, sunKm = Math.hypot(s.x, s.y, s.z) * KM_PER_AU;
  // from the Moon: the Earth at moonKm, the Sun at about sunKm + moonKm (the Moon is beyond the Earth in an eclipse)
  const earthToSun = (EARTH_SHADOW_RADIUS_KM / moonKm) / (SUN_RADIUS_KM / (sunKm + moonKm));
  return { offsetKm, axisKm: Math.hypot(...offsetKm), umbraKm, penumbraKm, earthToSun, moonKm };
}

/** The umbral magnitude of a shadow (earthShadowAtMoon) for a Moon of radius `moonRadiusKm`. */
export const umbralMagnitude = (sh, moonRadiusKm = 1737.4) => (sh.umbraKm - sh.axisKm + moonRadiusKm) / (2 * moonRadiusKm);

/**
 * The light bent into the umbra, relative to the uneclipsed Moon: log10 at the shadow's centre and at the umbra's edge
 * (between them as the square of the distance), fading to nothing across the penumbra; its colour deepens from the
 * edge (orange) to the centre (red). Luminance 1 tints, linear sRGB. A Danjon 2 to 3 eclipse: the Moon at
 * mid-totality of 14 March 2025 about 9 to 10 magnitudes below its full brightness. A working model, not a measurement.
 */
export const UMBRA = Object.freeze({ log10Centre: -4.6, log10Edge: -2.8 });
const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const norm = (c) => c.map((x) => x / lum(c));
export const UMBRA_TINT_CENTRE = Object.freeze(norm([1, 0.2, 0.07]));
export const UMBRA_TINT_EDGE = Object.freeze(norm([1, 0.42, 0.18]));

/**
 * The share of the solar disc (radius 1) seen past the Earth's (radius rho) from a point a fraction t across the
 * penumbra: internally tangent at t = 0 (the umbra's edge), externally at t = 1. discOverlap's terms, written in t so
 * that nothing cancels: 1 - overlap from acos() of arguments near +-1 leaves about 1e-3 in float32 (the GPU's), which
 * lit the whole umbra at some instants. With s = rho - 1 + 2t the separation, c = 2 sqrt(t (1 - t) (rho - 1 + t)
 * (rho + t)) is twice the triangle's area, and the visible part is (alpha' - rho^2 beta + c) / pi, alpha' the
 * supplement of the angle at the Sun's centre, beta the angle at the Earth's. Mirrored in TSL (skyNode.js).
 */
export function sunVisible(t, rho) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const c = 2 * Math.sqrt(t * (1 - t) * (rho - 1 + t) * (rho + t));
  const alpha = Math.atan2(c, (rho - 1) * (1 - 2 * t) - 2 * t * t);
  const beta = Math.atan2(c, rho * (rho - 1) + 2 * t * (rho - 1) + 2 * t * t);
  return Math.min(1, Math.max(0, (alpha - rho * rho * beta + c) / Math.PI));
}

/**
 * The light on a point of the Moon at `dKm` from the shadow's axis, relative to the uneclipsed Moon, linear sRGB.
 * Mirrored in TSL by lunarLightNode (skyNode.js); keep the two the same.
 */
export function lunarLight(dKm, umbraKm, penumbraKm, earthToSun) {
  const t = Math.min(1, Math.max(0, (dKm - umbraKm) / (penumbraKm - umbraKm)));
  const direct = sunVisible(t, earthToSun);
  const x = Math.min(1, dKm / umbraKm);
  const fade = (1 - t) * (1 - t);
  const bent = 10 ** (UMBRA.log10Centre + (UMBRA.log10Edge - UMBRA.log10Centre) * x * x) * fade;
  return [0, 1, 2].map((i) => direct + bent * (UMBRA_TINT_CENTRE[i] + (UMBRA_TINT_EDGE[i] - UMBRA_TINT_CENTRE[i]) * x));
}

/** The Sun's eclipsed fraction (T8.1): the environment's (the discs as drawn, a frozen Sun included), else the
 * ephemeris'. */
export const eclipsedFractionOf = (state, celestial) => state.sun.eclipsedFraction ?? (celestial && celestial.sun ? celestial.sun.eclipsedFraction || 0 : 0);

/** The phase angle (degrees) under which the Moon cannot touch the penumbra: (penumbra + Moon) / distance plus the
 * observer's parallax is at most 2.6 degrees. */
export const LUNAR_GATE_DEG = 4;

/**
 * The Earth's shadow on the Moon as drawn: from the shadow (earthShadowAtMoon), the Moon's true direction `moonDir`
 * (unit, scene axes) and topocentric distance (km), and a J2000 -> scene rotation `eqjToScene` (a function on a
 * Vector3). Returns null when no part of the Moon is in the penumbra, else
 *   shadowDir   the shadow's centre seen from the observer (unit, scene axes)
 *   umbraRad, penumbraRad   the shadow's angular radii there
 *   earthToSun  for the penumbra's light (lunarLight)
 *   umbra       the fraction of the Moon's disc inside the umbra (0..1)
 *   light       the mean light on the disc relative to the uneclipsed Moon (luminance), and rgb (linear sRGB)
 */
export function lunarEclipseAt(sh, moonDir, moonDistanceKm, moonRadiusKm, eqjToScene, n = 24) {
  const off = eqjToScene(new Vector3(...sh.offsetKm));
  // the offset across the line of sight (the shadow is a cone along the axis, seen almost end-on)
  const perp = off.clone().addScaledVector(moonDir, -off.dot(moonDir));
  const dCentre = perp.length();
  if (dCentre >= sh.penumbraKm + moonRadiusKm) return null;
  const shadowDir = moonDir.clone().multiplyScalar(moonDistanceKm).add(perp).normalize();
  // the disc's mean light and its share in the umbra, on an n x n grid in the plane across the line of sight
  const sum = [0, 0, 0];
  let count = 0, inUmbra = 0;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const a = ((i + 0.5) / n) * 2 - 1, b = ((j + 0.5) / n) * 2 - 1;
    if (a * a + b * b > 1) continue;
    // the grid's axes: along the offset and across it (only the distance to the axis matters)
    const d = Math.hypot(a * moonRadiusKm - dCentre, b * moonRadiusKm);
    const l = lunarLight(d, sh.umbraKm, sh.penumbraKm, sh.earthToSun);
    for (let k = 0; k < 3; k++) sum[k] += l[k];
    if (d < sh.umbraKm) inUmbra++;
    count++;
  }
  const rgb = sum.map((x) => x / count);
  return {
    shadowDir, umbraRad: sh.umbraKm / moonDistanceKm, penumbraRad: sh.penumbraKm / moonDistanceKm, earthToSun: sh.earthToSun,
    umbra: inUmbra / count, light: lum(rgb), rgb,
  };
}
