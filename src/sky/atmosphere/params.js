// The atmosphere's medium (plan 01, sections 7.4 and 7.5; task T3.1). Pure: numbers in, numbers out, no three.js.
//
// Units: kilometres and inverse kilometres, as in Hillaire's and Bruneton's reference code, so float32 keeps its
// precision on a planet 7,433 km across. Three wavelengths, 680, 550 and 440 nm, are the red, green and blue channels.
//
// The planet is the app's refraction sphere (section 7.4.1): radius EFFECTIVE_RADIUS, centre (0, -base - R, 0) in
// world metres, the atmosphere's top 100 km above sea level. The ground the atmosphere meets (the virtual ground of the
// sky-view table, the shadow of the planet) is the sphere through the city's base elevation; molecules and ozone are
// laid out from sea level, aerosols from that ground.
//
// Every quantity is a number here and a uniform on the GPU (src/sky/atmosphere/uniforms.js), so a new medium costs a
// table rebuild and never a shader compilation.
import { EFFECTIVE_RADIUS } from '../../core/earth.js';
import { aerosolFadeM } from '../../weather/medium.js';

export const WAVELENGTHS_NM = [680, 550, 440];
/** Solar spectral irradiance at the top of the atmosphere at the three wavelengths, W m^-2 nm^-1 (Bruneton). */
export const SOLAR_IRRADIANCE = [1.474, 1.8504, 1.91198];
/** Bruneton's radiance-to-luminance factors for the Sun's spectrum and the sky's (Luminance3 = radiance x factor). */
export const SUN_RADIANCE_TO_LUMINANCE = [98242.786222, 69954.398112, 66475.012354];
export const SKY_RADIANCE_TO_LUMINANCE = [114974.916437, 71305.954816, 65310.548555];
/** The Sun's illuminance per channel above the atmosphere, lux in linear sRGB (Y = 132,500 lux). */
export const SUN_LUX_RGB = SOLAR_IRRADIANCE.map((e, i) => e * SUN_RADIANCE_TO_LUMINANCE[i]);
/** Sky radiance per unit solar irradiance -> luminance: SOLAR_IRRADIANCE x SKY_RADIANCE_TO_LUMINANCE. */
export const SKY_LUX_RGB = SOLAR_IRRADIANCE.map((e, i) => e * SKY_RADIANCE_TO_LUMINANCE[i]);
export const luminanceOf = (rgb) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
/** 132,500 lux (section 7.4). */
export const SUN_TOA_LUX = luminanceOf(SUN_LUX_RGB);

/**
 * Molecular scattering at sea level, per km. Bruneton's coefficients (5.802, 13.558, 33.1 x 10^-3) over an 8 km scale
 * height give a vertical optical depth of 0.108 at 550 nm, outside section 8.2's 0.097 +- 0.005; the standard
 * atmosphere's own values (Bucholtz 1995, as src/weather/medium.js carries them: 1.16 x 10^-2 per km at 550 nm and a
 * scale height of 8.434 km) give 0.0978. The other two wavelengths keep Bruneton's ratios to 550 nm.
 */
export const RAYLEIGH_550_PER_KM = 1.16e-2;
export const RAYLEIGH_SCALE_KM = 8.434;
export const RAYLEIGH_PER_KM = [5.802, 13.558, 33.1].map((b) => (b / 13.558) * RAYLEIGH_550_PER_KM);
/** Ozone absorption at the peak of its tent (25 km, half-width 15 km), per km (Bruneton). */
export const OZONE_PER_KM = [0.65e-3, 1.881e-3, 0.085e-3];
export const OZONE_CENTER_KM = 25, OZONE_HALF_WIDTH_KM = 15;
export const ATMOSPHERE_TOP_KM = 100;
/** The free troposphere's aerosol optical depth above the mixing layer, spread over this scale height (section 7.5). */
export const FREE_TROPOSPHERE_AOD = 0.02, FREE_TROPOSPHERE_SCALE_KM = 8;
/** Ground albedo for the multiple-scattering term and the virtual ground (section 7.4, city config). */
export const GROUND_ALBEDO = 0.3;
/** The paper's limit for the isotropic multiple-scattering approximation (section 7.4). */
export const MAX_G = 0.82;

/**
 * The clear air each city shows when no weather applies (decision 18 after review): the pinned day and night, the
 * tests, the landmark checker and the clock state before weather loads. Chosen from section 7.5 and the monthly
 * climatology in public/data/<city>/aerosol.json: Las Vegas' months have median optical depths of 0.05 to 0.11, Salt
 * Lake City's 0.07 to 0.18; these are a clean day in each (Green 1992's 0.20 to 0.23 mag per air mass at 620 m holds
 * for 0.05 to 0.08).
 */
export const CLEAR_AIR = {
  lv: { name: 'Las Vegas clear desert air', aod550: 0.06, layerHeightM: 2500, angstrom: 1.0, asymmetryG: 0.76, singleScatteringAlbedo: 0.93, singleScatteringAlbedo440: 0.93 },
  slc: { name: 'Salt Lake valley clear air', aod550: 0.08, layerHeightM: 1800, angstrom: 1.2, asymmetryG: 0.76, singleScatteringAlbedo: 0.93, singleScatteringAlbedo440: 0.93 },
};

/** A medium (src/weather/medium.js's shape) from a clear-air entry. */
export function clearAirMedium(entry) {
  const H = entry.layerHeightM;
  const beta = Math.max(0, entry.aod550 - FREE_TROPOSPHERE_AOD) / H;
  return {
    name: entry.name,
    aerosolExtinctionPerM: beta, aerosolScaleHeightM: H, aerosolOpticalDepth: entry.aod550,
    angstrom: entry.angstrom, asymmetryG: entry.asymmetryG,
    singleScatteringAlbedo: entry.singleScatteringAlbedo, singleScatteringAlbedo440: entry.singleScatteringAlbedo440,
  };
}

/** The default medium of a city (Las Vegas' for an unknown id). */
export const defaultMedium = (cityId) => clearAirMedium(CLEAR_AIR[cityId] || CLEAR_AIR.lv);

/**
 * Atmosphere parameters (km) for a medium over ground at `groundAltitudeM` above sea level.
 * @param {{ medium: object, groundAltitudeM?: number, groundAlbedo?: number, seaRadiusKm?: number }} o
 */
/** No top to the aerosol layer (a medium without one): far above the atmosphere's. */
export const NO_TOP_KM = 1000;
const signedKm = (m) => (m < 0 ? -1 : 1) * Math.max(0.05, Math.abs(m) / 1000);

export function atmosphereParams({ medium, groundAltitudeM = 0, groundAlbedo = GROUND_ALBEDO, seaRadiusKm = EFFECTIVE_RADIUS / 1000 }) {
  const a = medium.angstrom ?? 1.3;
  const spectral = WAVELENGTHS_NM.map((nm) => (nm / 550) ** -a);
  const ssa = [medium.singleScatteringAlbedo ?? 0.93, medium.singleScatteringAlbedo ?? 0.93, medium.singleScatteringAlbedo440 ?? medium.singleScatteringAlbedo ?? 0.93];
  const layer = (medium.aerosolExtinctionPerM ?? 0) * 1000; // per km at 550 nm
  const background = FREE_TROPOSPHERE_AOD / FREE_TROPOSPHERE_SCALE_KM;
  return {
    seaRadius: seaRadiusKm,
    bottomRadius: seaRadiusKm + groundAltitudeM / 1000,
    topRadius: seaRadiusKm + ATMOSPHERE_TOP_KM,
    rayleighScattering: [...RAYLEIGH_PER_KM],
    rayleighScaleHeight: RAYLEIGH_SCALE_KM,
    ozoneAbsorption: [...OZONE_PER_KM],
    ozoneCenter: OZONE_CENTER_KM,
    ozoneHalfWidth: OZONE_HALF_WIDTH_KM,
    mieExtinction: spectral.map((s) => layer * s),
    mieScattering: spectral.map((s, i) => layer * s * ssa[i]),
    // signed (decision 34): negative grows toward the top, a very long one is a well-mixed layer
    mieScaleHeight: signedKm(medium.aerosolScaleHeightM ?? 1500),
    // where the aerosol layer ends above the ground, km, faded out over mieTopFade below it (no top: out of reach)
    mieTop: Number.isFinite(medium.aerosolTopM) ? medium.aerosolTopM / 1000 : NO_TOP_KM,
    mieTopFade: Number.isFinite(medium.aerosolTopM) ? aerosolFadeM(medium.aerosolTopM) / 1000 : 1,
    bgExtinction: spectral.map((s) => background * s),
    bgScattering: spectral.map((s, i) => background * s * ssa[i]),
    bgScaleHeight: FREE_TROPOSPHERE_SCALE_KM,
    miePhaseG: Math.min(MAX_G, medium.asymmetryG ?? 0.76),
    groundAlbedo: [groundAlbedo, groundAlbedo, groundAlbedo],
  };
}

/**
 * Bruneton's demo atmosphere (the medium of the precomputed tables @takram/three-atmosphere ships, section 8.2's
 * oracle): a 6,360 km planet, Rayleigh over 8 km, Mie extinction 4.44 x 10^-3 per km over 1.2 km, g = 0.8, albedo 0.1.
 */
export function brunetonParams() {
  return {
    seaRadius: 6360, bottomRadius: 6360, topRadius: 6420,
    rayleighScattering: [5.802e-3, 13.558e-3, 33.1e-3], rayleighScaleHeight: 8,
    ozoneAbsorption: [...OZONE_PER_KM], ozoneCenter: 25, ozoneHalfWidth: 15,
    mieExtinction: [4.44e-3, 4.44e-3, 4.44e-3], mieScattering: [3.996e-3, 3.996e-3, 3.996e-3], mieScaleHeight: 1.2, mieTop: NO_TOP_KM, mieTopFade: 1,
    bgExtinction: [0, 0, 0], bgScattering: [0, 0, 0], bgScaleHeight: 8,
    miePhaseG: 0.8, groundAlbedo: [0.1, 0.1, 0.1],
  };
}

/** A key that changes whenever anything the tables depend on changes (section 7.4's last column). */
export function paramsKey(p) {
  return JSON.stringify([p.bottomRadius, p.topRadius, p.rayleighScattering, p.rayleighScaleHeight, p.ozoneAbsorption, p.mieExtinction,
    p.mieScattering, p.mieScaleHeight, p.mieTop ?? NO_TOP_KM, p.mieTopFade ?? 1, p.bgExtinction, p.bgScattering, p.miePhaseG, p.groundAlbedo].map((v) => (Array.isArray(v) ? v.map((x) => +x.toPrecision(7)) : +v.toPrecision(9))));
}

/**
 * The Sun direction the atmosphere is given (section 7.4.1): any depression below the horizon is multiplied by
 * sqrt(6/7), so the Earth's shadow on a sphere 7/6 too large rises at the true rate. `dir` is a unit vector (y up);
 * returns a new [x, y, z].
 */
export const TWILIGHT_FACTOR = Math.sqrt(6 / 7);
export function atmosphereLightDir([x, y, z], factor = TWILIGHT_FACTOR) {
  if (y >= 0) return [x, y, z];
  const alt = Math.asin(Math.max(-1, y)) * factor, h = Math.hypot(x, z) || 1;
  const c = Math.cos(alt);
  return [(x / h) * c, Math.sin(alt), (z / h) * c];
}
