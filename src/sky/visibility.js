// What the eye can see of the stars (plan 01, section 7.7; task T4.2). Pure: numbers in, numbers out.
//
// A screen pixel is far smaller than the eye's blur, so stars drawn at their true flux over a true sky would show
// magnitude 5 on the Strip, where a person sees 2 to 3. The limiting magnitude is therefore modelled from the sky's
// luminance behind each star, and stars fade out over 0.8 magnitude around it (no star flips on or off at the limit).
//   default     m_lim = 7.93 - 5 log10(10^(4.316 - mu/5) + 1), the fit to Schaefer's (1990) threshold model published
//               with Unihedron's sky-quality-meter calculator: 6.62 at 22 mag/arcsec2, 5.49 at 20, 3.97 at 18, 2.83 at
//               16.7 (section 8.2)
//   cross-check Crumey (2014), m = 0.3834 mu - 1.44 - 2.5 log10 F for 20 < mu < 22, F about 2
//   glare       beside bright signs the eye is not dark-adapted: the limit falls by up to one magnitude as the
//               adaptation luminance rises from 0.01 to 10 cd/m2 (a tuned assumption; the About text says so). Schaefer's
//               observer is already adapted to the background, so only adaptation brighter than the background costs
//               magnitudes: the loss is glare(adaptation) - glare(background), never below 0
//   Bortle      the class from Bortle's own 2001 table of limiting magnitudes (derived, not measured)
//   Milky Way   visible while the artificial part of the zenith stays under 87 ucd/m2 above a natural sky of 174
//               (Falchi et al. 2016: lost between 87 and 688 ucd/m2 of artificial brightness), so a moonlit sky hides
//               it too: the criterion is on the whole sky's zenith, natural plus artificial, under 261 ucd/m2
import { magArcsec2FromCdM2, cdM2FromMagArcsec2 } from '../core/units.js';

/** The fade's width in magnitudes (T4.2). */
export const FADE_MAG = 0.8;
/** The glare term: up to this many magnitudes lost between these adaptation luminances (cd/m2). */
export const GLARE = Object.freeze({ maxMag: 1, fromCdM2: 0.01, toCdM2: 10 });
/** Falchi et al. 2016's natural zenith and the artificial brightness at which the Milky Way starts to go (cd/m2). */
export const NATURAL_ZENITH_CDM2 = 174e-6;
export const MILKY_WAY_LOST_CDM2 = 87e-6;

/** Schaefer-based limiting magnitude for a background of `mu` mag/arcsec2 (no glare). */
export const limitingMagnitudeMu = (mu) => 7.93 - 5 * Math.log10(10 ** (4.316 - mu / 5) + 1);
/** Crumey's relation (valid for 20 < mu < 22), field factor F. */
export const crumeyLimit = (mu, F = 2) => 0.3834 * mu - 1.44 - 2.5 * Math.log10(F);
/** Magnitudes lost to glare at adaptation luminance `cdM2`. */
export function glareMag(cdM2) {
  if (!(cdM2 > GLARE.fromCdM2)) return 0;
  const t = Math.log10(cdM2 / GLARE.fromCdM2) / Math.log10(GLARE.toCdM2 / GLARE.fromCdM2);
  return GLARE.maxMag * Math.min(1, t);
}

/**
 * The limiting magnitude for a background `backgroundCdM2` (the sky behind the star) and the eye's adaptation
 * luminance `adaptationCdM2` (by default the background itself: no glare from a dark sky).
 */
export function limitingMagnitude(backgroundCdM2, adaptationCdM2 = backgroundCdM2) {
  const mu = magArcsec2FromCdM2(Math.max(backgroundCdM2, 1e-9));
  return limitingMagnitudeMu(mu) - Math.max(0, glareMag(adaptationCdM2) - glareMag(backgroundCdM2));
}

/** How visible a star of magnitude `m` is against limit `mLim`: 1 well inside, 0 well past, smooth over FADE_MAG. */
export function starVisibility(m, mLim) {
  const t = Math.min(1, Math.max(0, (mLim + FADE_MAG / 2 - m) / FADE_MAG));
  return t * t * (3 - 2 * t);
}

/** Bortle's class from the limiting magnitude (his 2001 table). */
export function bortleClass(mLim) {
  const table = [[7.6, 1], [7.1, 2], [6.6, 3], [6.1, 4], [5.6, 5], [5.05, 6], [4.55, 7], [4.05, 8]];
  for (const [m, c] of table) if (mLim >= m) return c;
  return 9;
}

/** Whether the Milky Way can be seen under a zenith of `zenithCdM2` (natural and artificial, moonlight included). */
export const milkyWayVisible = (zenithCdM2) => zenithCdM2 < NATURAL_ZENITH_CDM2 + MILKY_WAY_LOST_CDM2;

export { magArcsec2FromCdM2, cdM2FromMagArcsec2 };
