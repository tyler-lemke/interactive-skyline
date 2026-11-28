// The atmosphere's medium from weather (plan 01, section 7.5; task T5.4): aerosol optical depth, mixing-layer height
// and visibility to extinction, phase asymmetry and albedo. Small and dependency-free, so the environment facade can
// import it without the rest of src/weather (derive.js re-exports all of it). Every constant is named and tested.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lerp = (a, b, f) => a + (b - a) * f;

/**
 * The atmosphere's medium follows the weather in steps of this much simulated time (follow-up 1 to the medium's worker):
 * the weather is interpolated between hours, so an unstepped medium changed on every frame the clock moved, and each
 * change rebuilt the CPU reference (about 160 ms in a worker, which then never rested) and the GPU's transmittance and
 * multiple-scattering tables, the sky-view tables, the sky cube, the haze volume and, at night, the sky glow's tables.
 * 20 s: the largest step of the exposure's prior over sixteen recorded days is 0.011 EV, of the light 0.94 % (Salt Lake City, 14 Jul 1975
 * just before 14:00 UTC, the Sun 10 degrees up;
 * tests/fixtures/medium-steps.json, tests/unit/weather/mediumStep.test.js holds it under 0.015 EV). 30 s was chosen first
 * and failed that: 0.0163 EV in Salt Lake City on 14 Jul 1975 just before 14:00 UTC, the Sun 10 degrees up, a shallow humid
 * layer whose top was falling. The weather a state carries, which the panel reads, is not stepped (src/env/environment.js).
 */
export const MEDIUM_STEP_MS = 20_000;
/** The start of the step `timeMs` is in. */
export const mediumTime = (timeMs) => Math.floor(timeMs / MEDIUM_STEP_MS) * MEDIUM_STEP_MS;

/** Koschmieder: visual range = 3.912 / extinction (a 2 % contrast threshold). */
export const KOSCHMIEDER = 3.912;
/** Rayleigh extinction at 550 nm at sea level, per metre (Bucholtz 1995, US standard atmosphere). */
export const RAYLEIGH_550_SEA_PER_M = 1.16e-5;
/** Scale height of the molecular atmosphere, metres. */
export const RAYLEIGH_SCALE_M = 8434;
/** Optical depth of the free troposphere above the mixing layer (section 7.5), spread over an 8 km scale height. */
export const FREE_TROPOSPHERE_AOD = 0.02;
/** Mass extinction efficiency of mineral dust at 550 nm, m^2/g (coarse dust is 0.3 to 1). */
export const DUST_MEE_M2_PER_G = 0.6;
/** Mixing-layer height limits for the aerosol layer (section 6.4). */
export const LAYER_MIN_M = 300, LAYER_MAX_M = 4500;


/** Molecular extinction at 550 nm at an elevation, per metre. */
export const rayleighExtinction = (elevationM) => RAYLEIGH_550_SEA_PER_M * Math.exp(-elevationM / RAYLEIGH_SCALE_M);

/**
 * Aerosol extinction at the ground, 550 nm, per metre: beta0 = (tau - 0.02) / H (section 7.5), and never less than
 * what the near-surface dust alone gives (blowing dust is a surface layer the column total underweights).
 */
export function aerosolExtinction({ aod550, layerHeightM, dustUgM3 = 0 }) {
  const fromColumn = Math.max(0, aod550 - FREE_TROPOSPHERE_AOD) / Math.max(layerHeightM, 1);
  const fromDust = DUST_MEE_M2_PER_G * dustUgM3 * 1e-6;
  return Math.max(fromColumn, fromDust);
}

/** Meteorological visual range from aerosols and air alone (Koschmieder), metres. */
export const visibilityFromAerosol = (aerosol, elevationM) =>
  KOSCHMIEDER / (aerosolExtinction(aerosol) + rayleighExtinction(elevationM));

// ------------------------------------------------------------------ the aerosol's top (section 7.5)
// [atmosphere-2, shared edit] The aerosol lives in the boundary layer: mist, haze and dust are mixed up to the
// inversion that caps it and no further, and a broken or overcast deck's top caps it too (the humid air under the
// inversion is where the deck forms). The layer's depth below was free to grow so that a report's visibility and the
// column's optical depth were both kept: on lv-wx (4 SM in mist, optical depth 0.93) that spread the mist up a 2.5 km
// scale height, over an overcast whose top is 850 m above the ground, and from FL180 the deck was beige and the sky
// grey (decision 34). Now the aerosol ends at the top, and its profile below is the one that keeps both: the ground's
// extinction (the reported visibility) and the column's optical depth, below the top.

/** Cloud genera too thin to cap the boundary layer (cirrus, cirrostratus, cirrocumulus). */
const ICE_GENERA = new Set(['ci', 'cs', 'cc']);
/** The layer fades out over this share of its top's height, below the top: nothing is left at the top itself (a sunlit
 * deck's top sees clean air above it). The atmosphere's density uses the same (src/sky/atmosphere/params.js). */
export const AEROSOL_TOP_FADE = 0.35;
/** The fade's depth below a top (metres): AEROSOL_TOP_FADE of it, at least 50 m. */
export const aerosolFadeM = (topM) => Math.max(50, AEROSOL_TOP_FADE * topM);
/**
 * The share of the layer's density left at height h below a top faded over w (any one unit): the square of a
 * smoothstep's complement, so that little is left just under the top. A level ray grazes the top for tens of
 * kilometres, and with a plain smoothstep its last few percent of density still hid the horizon, which then cleared
 * all at once in the last 100 m of a climb.
 */
export function aerosolFade(h, top, w) {
  const t = Math.min(1, Math.max(0, (h - (top - w)) / w)), s = 1 - t * t * (3 - 2 * t);
  return s * s;
}
/**
 * A deck at least this covered (broken) caps the aerosol at its top; one under DECK_COVER_FROM does not; between, the cap
 * comes in smoothly with the cover. The cover is interpolated between hours, and a cap that came in at one cover moved
 * the aerosol's top at once (Salt Lake City, 22 Feb 2023, 15:41 UTC: 915 m to 715 m, 0.134 EV of the exposure's prior
 * and 4.9 % of the light in one step of the medium). The presets' decks are at 0.45 or less, or at 0.75 and over: they
 * are as they were.
 */
export const DECK_COVER = 0.75, DECK_COVER_FROM = 0.5;
/** How much of its cap a deck of this cover applies: 0 up to DECK_COVER_FROM, 1 from DECK_COVER, a smoothstep between. */
export function deckWeight(cover) {
  const t = Math.min(1, Math.max(0, (cover - DECK_COVER_FROM) / (DECK_COVER - DECK_COVER_FROM)));
  return Number.isFinite(t) ? t * t * (3 - 2 * t) : 0;
}

/**
 * The aerosol's top above the ground, metres: the boundary layer's height (the sample's mixing layer), or a broken or
 * overcast deck's top when lower, a deck between scattered and broken lowering it part way (deckWeight). Pure.
 * @param {{ aerosol: { layerHeightM: number }, clouds?: { genus?: string, baseM: number, topM: number, cover: number }[] }} sample
 * @param {number} elevationM  the ground's (the clouds' heights are above sea level)
 */
export function aerosolTopM(sample, elevationM) {
  // each deck lowers the top toward its own by its weight; the largest lowering holds (with every weight 1, the lowest
  // deck's top, as before; continuous in every cover and top, whatever the order of the decks)
  const layer = sample.aerosol.layerHeightM;
  let lower = 0;
  for (const c of sample.clouds || []) {
    if (ICE_GENERA.has(c.genus) || !Number.isFinite(c.topM)) continue;
    const w = deckWeight(c.cover), t = c.topM - elevationM;
    if (w > 0 && t > 0 && t < layer) lower = Math.max(lower, w * (layer - t));
  }
  return Math.max(LAYER_MIN_M / 6, layer - lower);
}

/**
 * The aerosol's scale height (metres, signed) for an extinction `beta` at the ground (per metre) whose column below
 * `topM` is `tau`: beta H (1 - exp(-top / H)) = tau. A positive H falls off with height, an infinite one is uniform (a
 * well-mixed layer), a negative one grows toward the top (a humid layer thickening toward its deck). Pure.
 */
export function scaleHeightFor(beta, tau, topM, fadeM = 0) {
  if (!(beta > 0) || !(tau > 0) || !(topM > 0)) return 1e10;
  const L = tau / beta; // the column's length at the ground's extinction
  // the column of exp(-k h) below the top, faded over fadeM (decreasing in k): analytic without a fade, else summed
  const g = fadeM > 0
    ? (k) => { let c = 0; const n = 400, dh = topM / n; for (let i = 0; i < n; i++) { const h = (i + 0.5) * dh; c += Math.exp(-k * h) * aerosolFade(h, topM, fadeM) * dh; } return c; }
    : (k) => (Math.abs(k * topM) < 1e-9 ? topM : (1 - Math.exp(-k * topM)) / k);
  let lo = -40 / topM, hi = 40 / topM;
  if (L >= g(lo)) return -topM / 40;
  if (L <= g(hi)) return topM / 40;
  for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (g(mid) > L) lo = mid; else hi = mid; }
  const k = (lo + hi) / 2;
  return Math.abs(k) < 1e-10 ? 1e10 : 1 / k;
}

// ------------------------------------------------------------------ medium (section 7.5)

/** Phase asymmetry: 0.70 for dust, 0.76 for dry haze, 0.82 when the air is humid (above 80 %). */
export const G_DUST = 0.70, G_HAZE = 0.76, G_HUMID = 0.82;
/** Single-scattering albedo at 550 nm, and at 440 nm when dust dominates (the brown-yellow cast of a dusty sky). */
export const SSA = 0.93, SSA_440_DUST = 0.88;
/** Ångström exponent from fine urban haze (1.4) down to dust (0.2). */
export const ANGSTROM_FINE = 1.4, ANGSTROM_DUST = 0.2;

/** The dust share of the aerosol, 0..1, as the Ångström exponent encodes it. */
export const dustShareOf = (angstrom) => clamp((ANGSTROM_FINE - angstrom) / (ANGSTROM_FINE - ANGSTROM_DUST), 0, 1);
/** The Ångström exponent for a dust share. */
export const angstromFor = (dustShare) => ANGSTROM_FINE - (ANGSTROM_FINE - ANGSTROM_DUST) * clamp(dustShare, 0, 1);

/**
 * The atmosphere's medium from a weather sample (section 7.5): what phase 3's atmosphere takes as uniforms.
 * The aerosol layer holds the optical depth over the mixing-layer height. Where the sample's visibility differs from
 * what that layer gives (it came from an observation: below 10 miles, fog, rain, or an uncensored older report such
 * as 1975's 35SM), extinction at the ground is set to match it and the layer's depth changed so the optical depth is
 * kept (section 7.5 raises it only; matching both ways keeps an uncensored report honest too).
 */
export function atmosphereMedium(sample, { elevationM }) {
  const { aod550, angstrom } = sample.aerosol;
  const rayleigh = rayleighExtinction(elevationM);
  let beta = aerosolExtinction(sample.aerosol);
  const wanted = Math.max(0, KOSCHMIEDER / sample.visibilityM - rayleigh);
  if (Math.abs(wanted - beta) > beta * 0.001 + 1e-9) beta = wanted;
  // the layer ends at its top (decision 34); below it, the profile that keeps the ground's extinction and the column
  const top = aerosolTopM(sample, elevationM);
  const height = scaleHeightFor(beta, Math.max(0, aod550 - FREE_TROPOSPHERE_AOD), top, aerosolFadeM(top));
  const dustShare = dustShareOf(angstrom);
  const dryG = lerp(G_HAZE, G_DUST, dustShare);
  return {
    rayleighExtinctionPerM: rayleigh,
    aerosolExtinctionPerM: beta,
    aerosolScaleHeightM: height,
    aerosolTopM: top,
    aerosolOpticalDepth: aod550,
    angstrom,
    asymmetryG: lerp(dryG, G_HUMID, clamp((sample.rh - 0.6) / 0.2, 0, 1)),
    singleScatteringAlbedo: SSA,
    singleScatteringAlbedo440: dustShare > 0.5 ? SSA_440_DUST : SSA,
    dustShare,
    visibilityM: KOSCHMIEDER / (beta + rayleigh),
  };
}

/** Uniform name -> medium field: the names phase 3's atmosphere (section 7.4) is expected to use. */
export const ATMOSPHERE_UNIFORMS = {
  rayleighExtinction: 'rayleighExtinctionPerM', aerosolExtinction: 'aerosolExtinctionPerM', aerosolScaleHeight: 'aerosolScaleHeightM',
  aerosolAngstrom: 'angstrom', miePhaseG: 'asymmetryG', aerosolAlbedo: 'singleScatteringAlbedo', aerosolAlbedo440: 'singleScatteringAlbedo440',
};

/**
 * Phase 3 calls this each time env.state.medium changes: it writes the medium into the atmosphere's uniforms
 * (objects with a `value`, as three's uniforms are). Uniforms it does not have are skipped. Returns the names written.
 */
export function setAtmosphereFromWeather(uniforms, medium) {
  const written = [];
  for (const [name, field] of Object.entries(ATMOSPHERE_UNIFORMS)) {
    if (uniforms && uniforms[name] && typeof uniforms[name] === 'object' && 'value' in uniforms[name]) {
      uniforms[name].value = medium[field];
      written.push(name);
    }
  }
  return written;
}

