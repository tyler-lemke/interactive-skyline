// The aerosol's top (decision 34): the boundary layer, or a broken or overcast deck's top when lower; below it the
// profile that keeps the ground's extinction (the reported visibility) and the column's optical depth.
import { describe, it, expect } from 'vitest';
import { atmosphereMedium, aerosolTopM, scaleHeightFor, aerosolFadeM, aerosolFade, KOSCHMIEDER, FREE_TROPOSPHERE_AOD, deckWeight, DECK_COVER, DECK_COVER_FROM } from '../../../src/weather/medium.js';
import { atmosphereParams } from '../../../src/sky/atmosphere/params.js';
import { mieDensity, extinctionAt } from '../../../src/sky/atmosphere/cpu.js';

const ELEV = 665;
// lv-wx at FL180 (the probe of 25 November): 4 SM in mist became 10.4 km, optical depth 0.93, overcast stratocumulus
// from 817 to 1,517 m above sea level, a boundary layer of 1,500 m
const wx = { aerosol: { aod550: 0.93, angstrom: 1.3, dustUgM3: 0, layerHeightM: 1500 }, visibilityM: 10440, rh: 0.93,
  clouds: [{ genus: 'sc', baseM: 817, topM: 1517, cover: 1 }] };

describe('the aerosol\'s top', () => {
  it('is the boundary layer, or a broken or overcast deck\'s top when lower; thin or ice cloud does not cap it', () => {
    expect(aerosolTopM(wx, ELEV)).toBeCloseTo(1517 - ELEV, 6);
    expect(aerosolTopM({ ...wx, clouds: [] }, ELEV)).toBe(1500);
    expect(aerosolTopM({ ...wx, clouds: [{ genus: 'sc', baseM: 817, topM: 1517, cover: 0.4 }] }, ELEV)).toBe(1500);
    expect(aerosolTopM({ ...wx, clouds: [{ genus: 'cs', baseM: 900, topM: 1200, cover: 1 }] }, ELEV)).toBe(1500);
    expect(aerosolTopM({ ...wx, clouds: [{ genus: 'as', baseM: 4000, topM: 5000, cover: 1 }] }, ELEV)).toBe(1500);
  });
  // The cap comes in with the cover between DECK_COVER_FROM and DECK_COVER: interpolated between hours, a deck that capped
  // at one cover moved the top at once (0.134 EV of the prior in one step of the medium, Salt Lake City, 22 Feb 2023)
  it('the deck\'s cap comes in smoothly with its cover: none to scattered, all from broken, continuous between', () => {
    expect(deckWeight(DECK_COVER_FROM)).toBe(0);
    expect(deckWeight(0.45)).toBe(0);
    expect(deckWeight(DECK_COVER)).toBe(1);
    expect(deckWeight(1)).toBe(1);
    const deck = (cover, topM = 1517) => ({ ...wx, clouds: [{ genus: 'sc', baseM: 817, topM, cover }] });
    // a cover swept across the band by 0.001: no step in the top or in the medium larger than the smoothstep's
    // steepest slope allows (1.5 / band a unit of cover)
    const slope = 1.5 / (DECK_COVER - DECK_COVER_FROM), span = 1500 - (1517 - ELEV);
    let prevTop = null, prevMed = null, worstTop = 0, worstMed = 0;
    for (let c = 0.4; c <= 0.85 + 1e-9; c += 0.001) {
      const top = aerosolTopM(deck(c), ELEV), m = atmosphereMedium(deck(c), { elevationM: ELEV });
      if (prevTop !== null) {
        worstTop = Math.max(worstTop, Math.abs(top - prevTop));
        for (const k of ['aerosolTopM', 'aerosolScaleHeightM', 'aerosolExtinctionPerM']) {
          const a = prevMed[k], b = m[k];
          if (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) < 1e9) worstMed = Math.max(worstMed, Math.abs(b - a) / Math.max(Math.abs(a), 1e-12));
        }
      }
      prevTop = top; prevMed = m;
    }
    expect(worstTop).toBeLessThanOrEqual(slope * 0.001 * span * 1.0001);
    expect(worstMed).toBeLessThan(0.01);
    // two decks whose tops cross while both are part-way in: the top does not jump with the order of the decks
    const two = (t1) => ({ ...wx, clouds: [{ genus: 'sc', baseM: 700, topM: t1, cover: 0.6 }, { genus: 'st', baseM: 700, topM: 1300, cover: 0.65 }] });
    let prev = aerosolTopM(two(1250), ELEV), worst = 0;
    for (let t1 = 1251; t1 <= 1350; t1++) { const x = aerosolTopM(two(t1), ELEV); worst = Math.max(worst, Math.abs(x - prev)); prev = x; }
    expect(worst).toBeLessThan(1);
  });
  it('the scale height keeps the column below the top: falling, uniform, or growing toward the top', () => {
    for (const [beta, tau, top] of [[1e-4, 0.05, 1500], [1e-4, 0.15, 1500], [3.64e-4, 0.91, 852], [1e-3, 0.2, 1000]]) {
      const H = scaleHeightFor(beta, tau, top);
      expect(beta * H * (1 - Math.exp(-top / H)), `${beta} ${tau} ${top}`).toBeCloseTo(tau, 6);
    }
    expect(scaleHeightFor(1e-4, 0.15, 1500)).toBeGreaterThan(1e6); // beta x top = tau: well mixed
    expect(scaleHeightFor(3.64e-4, 0.91, 852)).toBeLessThan(0); // more column than the ground's extinction gives: growing
  });
});

describe('lv-wx: the mist under its overcast', () => {
  const m = atmosphereMedium(wx, { elevationM: ELEV });
  const p = atmosphereParams({ medium: m, groundAltitudeM: ELEV });
  it('the visibility at the ground is the report\'s, and the column below the top is the sample\'s', () => {
    expect(m.visibilityM).toBeCloseTo(10440, 3);
    expect(KOSCHMIEDER / (m.aerosolExtinctionPerM + m.rayleighExtinctionPerM)).toBeCloseTo(10440, 3);
    const H = m.aerosolScaleHeightM, top = m.aerosolTopM, w = aerosolFadeM(top);
    let col = 0; for (let h = 0.5; h < top; h += 1) col += Math.exp(-h / H) * aerosolFade(h, top, w);
    expect(m.aerosolExtinctionPerM * col + FREE_TROPOSPHERE_AOD).toBeCloseTo(0.93, 3);
  });
  it('at the deck\'s top the aerosol layer is gone; the column of the parameters is kept within 2 %', () => {
    const topKm = p.mieTop;
    expect(mieDensity(p, topKm)).toBe(0);
    let col = 0;
    for (let h = 0; h < 5; h += 0.001) col += p.mieExtinction[1] * mieDensity(p, h + 0.0005) * 0.001;
    expect(col / (0.93 - FREE_TROPOSPHERE_AOD)).toBeGreaterThan(0.98);
    expect(col / (0.93 - FREE_TROPOSPHERE_AOD)).toBeLessThan(1.02);
  });
  it('a climb through the top has no step: the optical depth above the eye, every 100 m, falls smoothly to the clear air\'s', () => {
    // the vertical optical depth above height h (km above the ground), at 550 nm
    const above = (h) => { let od = 0; for (let z = h; z < 40; z += 0.002) od += extinctionAt(p, p.bottomRadius + z + 0.001)[1] * 0.002; return od; };
    const ods = []; for (let h = 0; h <= 3.0001; h += 0.1) ods.push(above(h));
    for (let i = 1; i < ods.length; i++) {
      expect(ods[i], `at ${(i / 10).toFixed(1)} km`).toBeLessThan(ods[i - 1]);
      expect(ods[i - 1] - ods[i], `the 100 m to ${(i / 10).toFixed(1)} km`).toBeLessThan(0.25);
    }
    // above the deck only the air and the free troposphere's background are left (their column from there up)
    const clearAbove = (h) => { const q = { ...p, mieExtinction: [0, 0, 0] }; let od = 0; for (let z = h; z < 40; z += 0.002) od += extinctionAt(q, q.bottomRadius + z + 0.001)[1] * 0.002; return od; };
    expect(above(1.2) / clearAbove(1.2)).toBeCloseTo(1, 3);
  });
});
