// Light under and between cloud layers (plan 01, sections 7.6 and 7.9; task T6.2): the CPU model that gives the
// ground's light under cloud (the key light's mean transmission, the diffuse light, the overcast sky's luminance for
// the ambient harmonics and the exposure prior) and each layer's incident light (the uniforms the renderers read).
// Pure; area-averaged over the layers' cover, so it depends on the weather and the light, never on the view.
//
// Each layer of cover c and mean vertical optical depth tau (over its footprint) scatters conservatively with
// asymmetry g = 0.85. Direct beam: exp(-(1 - g^2) tau / muS) (DIRECT_SCALE). Total transmission of a beam (direct plus diffuse), the
// two-stream (Eddington, delta-scaled) result for a conservative layer, tau' = (1 - g) tau:
//   T(mu) = ((1/2 + 3/4 mu) + (1/2 - 3/4 mu) exp(-tau' / mu)) / (1 + 3/4 tau')
// Diffuse light from above is a beam at mu = 1/2 for this purpose. The layers are taken top-down; the ground's
// return is reflected again by the lowest layer's base (a geometric series). The overcast part of the sky has the
// CIE overcast distribution, L(zenith angle) = Lz (1 + 2 cos) / 3, whose horizontal illuminance is Lz 7 pi / 9.

export const CLOUD_G = 0.85;
/**
 * The direct beam through cloud keeps its forward peak (delta-M scaling, f = g^2): what crosses a layer within a few
 * degrees of the Sun still lights and shades like the Sun, so the beam's optical depth is tau (1 - g^2). Thin cirrus
 * then dims the Sun a little instead of turning a third of it into sky light; an overcast still lets none through.
 */
export const DIRECT_SCALE = 1 - CLOUD_G * CLOUD_G;

/** Total transmission (direct + diffuse) of a beam at zenith cosine mu through a conservative layer. */
export function totalTransmission(tau, mu) {
  const t = (1 - CLOUD_G) * tau, m = Math.max(mu, 0.02);
  return Math.min(1, ((0.5 + 0.75 * m) + (0.5 - 0.75 * m) * Math.exp(-t / m)) / (1 + 0.75 * t));
}
/** Diffuse transmission of light arriving diffusely from above. */
export const diffuseTransmission = (tau) => totalTransmission(tau, 0.5);

const add = (a, b) => a.map((v, i) => v + b[i]);
const mul = (a, k) => a.map((v) => v * k);
const lumOf = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/**
 * @param {{ layers: { cover: number, tau: number, baseM: number }[], muS: number, beamRgb: number[], skyRgb: number[],
 *   albedo?: number }} o
 *   layers   any order; tau the mean vertical optical depth over the layer's footprint
 *   muS      the key body's zenith cosine (negative: below the horizon, no beam)
 *   beamRgb  the beam's horizontal illuminance at the ground under a clear sky (lux, rgb)
 *   skyRgb   the clear sky's diffuse horizontal illuminance (lux, rgb)
 * @returns {{ beamT: number, beamRgb: number[], diffuseRgb: number[], groundRgb: number[], gap: number, cloudFraction: number,
 *   cloudDiffuseRgb: number[], overcastZenithRgb: number[], perLayer: { beamIn: number[], diffuseIn: number[], upIn: number[] }[] }}
 *   beamT          the mean transmission of the direct beam (luminance); beamRgb / diffuseRgb at the ground
 *   gap            the share of the sky seen through no cloud (the product of 1 - cover)
 *   cloudFraction  1 - the product of (1 - cover x opacity)
 *   cloudDiffuseRgb  the diffuse light that comes from the clouds (not through the gaps)
 *   overcastZenithRgb  Lz of the CIE overcast distribution that gives cloudDiffuseRgb (cd/m2, the whole sky's share)
 *   perLayer       in the order given: the beam and diffuse light arriving at each layer's top (horizontal lux),
 *                  and the light arriving at its base from below (the ground's return)
 */
export function cloudLight({ layers, muS, beamRgb, skyRgb, albedo = 0.25 }) {
  const order = layers.map((l, i) => ({ ...l, i })).sort((a, b) => b.baseM - a.baseM);
  let B = muS > 0 ? beamRgb.slice() : [0, 0, 0];
  let D = skyRgb.slice();
  const perLayer = layers.map(() => ({ beamIn: [0, 0, 0], diffuseIn: [0, 0, 0], upIn: [0, 0, 0] }));
  let gap = 1, cloudFraction = 1;
  const B0 = lumOf(B);
  for (const l of order) {
    perLayer[l.i].beamIn = B.slice();
    perLayer[l.i].diffuseIn = D.slice();
    const c = Math.min(Math.max(l.cover, 0), 1);
    const direct = muS > 0 ? Math.exp((-DIRECT_SCALE * l.tau) / Math.max(muS, 0.02)) : 0;
    const total = muS > 0 ? totalTransmission(l.tau, muS) : 0;
    const Td = diffuseTransmission(l.tau);
    const scattered = mul(B, c * Math.max(total - direct, 0));
    B = mul(B, 1 - c + c * direct);
    D = add(mul(D, 1 - c + c * Td), scattered);
    gap *= 1 - c;
    cloudFraction *= 1 - c * (1 - Math.exp(-l.tau / 0.5));
  }
  // the ground's return, reflected again by the lowest layer's base
  const low = order[order.length - 1];
  const rLow = low ? Math.min(Math.max(low.cover, 0), 1) * (1 - diffuseTransmission(low.tau)) : 0;
  const k = 1 / (1 - albedo * rLow);
  const groundRgb = mul(add(B, D), k);
  const diffuseRgb = add(D, mul(add(B, D), k - 1));
  if (low) perLayer[low.i].upIn = mul(groundRgb, albedo);
  // light from below at higher layers: what the layers beneath let through of the ground's return (diffusely)
  for (let j = order.length - 2; j >= 0; j--) {
    const below = order[j + 1];
    const t = 1 - Math.min(Math.max(below.cover, 0), 1) * (1 - diffuseTransmission(below.tau));
    perLayer[order[j].i].upIn = mul(perLayer[below.i].upIn, t);
  }
  const clearThroughGaps = mul(skyRgb, gap);
  const cloudDiffuseRgb = diffuseRgb.map((v, i) => Math.max(v - clearThroughGaps[i], 0));
  return {
    beamT: B0 > 0 ? lumOf(B) / B0 : 0, beamRgb: B, diffuseRgb, groundRgb, gap, cloudFraction: 1 - cloudFraction,
    cloudDiffuseRgb, overcastZenithRgb: mul(cloudDiffuseRgb, 9 / (7 * Math.PI)), perLayer,
  };
}

/** The CIE overcast sky's luminance at elevation `elevDeg`, for zenith luminance Lz. */
export const cieOvercast = (lz, elevDeg) => (lz * (1 + 2 * Math.sin(Math.max(elevDeg, 0) * Math.PI / 180))) / 3;
