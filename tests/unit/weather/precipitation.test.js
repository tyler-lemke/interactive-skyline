// T7.1: the precipitation field on the CPU (plan 01, section 7.10).
import { describe, it, expect } from 'vitest';
import {
  createPrecipitation, shaftsOf, rateIn, rainExtinctionPerKm, rainVisibilityM, fallSpeedMs, rainFallSpeedMs, medianDropMm,
  virgaFadeAglM, virgaSurvivalM, STATION_CORE_M,
} from '../../../src/weather/precipitation.js';
import { presetSample } from '../../../src/weather/presets.js';
import { stormCells } from '../../../src/weather/cloudField.js';

const GROUND = 620;
const T = Date.UTC(2026, 6, 14, 20, 30);

describe('the published fits', () => {
  it('extinction: 0.11 R^0.88 per km (Montero-Martinez and Garcia-Garcia 2025)', () => {
    expect(rainExtinctionPerKm(0)).toBe(0);
    expect(rainExtinctionPerKm(1)).toBeCloseTo(0.11, 6);
    expect(rainExtinctionPerKm(10)).toBeCloseTo(0.11 * 10 ** 0.88, 6);
    // visibility in rain alone: about 35 km at 1 mm/h, 5 km at 10 mm/h, 1.6 km at 40 mm/h
    expect(rainVisibilityM(1)).toBeCloseTo(35564, -2);
    expect(rainVisibilityM(10)).toBeGreaterThan(4500);
    expect(rainVisibilityM(10)).toBeLessThan(5000);
    expect(rainVisibilityM(0)).toBe(Infinity);
  });
  it('fall speed: 9.65 - 10.3 exp(-0.6 D) (Atlas et al. 1973), never negative', () => {
    expect(fallSpeedMs(1)).toBeCloseTo(9.65 - 10.3 * Math.exp(-0.6), 6);
    expect(fallSpeedMs(2)).toBeCloseTo(6.55, 2);
    expect(fallSpeedMs(5)).toBeCloseTo(9.14, 2);
    expect(fallSpeedMs(0.05)).toBe(0);
    // the drops of moderate rain fall at 6 to 9 m/s (T7.2's acceptance for the streaks)
    for (const R of [2, 5, 10, 25]) { // the reflectivity-weighted mean, the large drops that show
      expect(rainFallSpeedMs(R)).toBeGreaterThan(6);
      expect(rainFallSpeedMs(R)).toBeLessThan(9);
    }
    expect(rainFallSpeedMs(5)).toBeGreaterThan(6);
    expect(medianDropMm(5)).toBeCloseTo(0.89 * 5 ** 0.21, 6);
  });
});

describe('virga', () => {
  it('the drier the air below the base, the higher the shaft ends; humid air lets it reach the ground', () => {
    expect(virgaSurvivalM(5, 10)).toBeCloseTo(2500, 6);
    const humid = { tempC: 22, dewPointC: 19 }, dry = { tempC: 35, dewPointC: 2 };
    expect(virgaFadeAglM(humid, 1500, 5)).toBe(0);
    const fade = virgaFadeAglM(dry, 3200, 2);
    expect(fade).toBeGreaterThan(2000); // Las Vegas in July: the shaft ends well up
    expect(fade).toBeLessThan(3200);
    expect(virgaFadeAglM(dry, 3200, 20)).toBeLessThan(fade); // heavier rain falls further
  });
  it('the virga preset shows a shaft that ends in mid-air and no rain at the ground', () => {
    const s = presetSample('virga', T, GROUND);
    const sh = shaftsOf(s, [], GROUND);
    expect(sh.kind).toBe('virga');
    expect(sh.fadeAglM).toBeGreaterThan(500);
    expect(rateIn(sh, { x: 0, y: 0, z: 0 })).toBe(0);
    expect(rateIn(sh, { x: 0, y: sh.fadeAglM + 100, z: 0 })).toBeGreaterThan(0);
  });
});

describe('stratiform and convective rain', () => {
  it('the rain preset: the sample\'s rate everywhere under the deck', () => {
    const s = presetSample('rain', T, GROUND);
    const p = createPrecipitation({ weatherAt: () => s, groundM: GROUND });
    expect(p.rateAt(T, { x: 0, y: 0, z: 0 })).toBe(s.precip.rateMmH);
    expect(p.rateAt(T, { x: 30000, y: 0, z: -20000 })).toBe(s.precip.rateMmH);
    const a = p.at(T, { x: 0, y: 0, z: 0 });
    expect(a.rainVisibilityM).toBeCloseTo(rainVisibilityM(s.precip.rateMmH), 6);
  });
  it('the monsoon: rain in the cells\' cores and over the station, dry between', () => {
    const s = presetSample('monsoon', T, GROUND);
    const cb = s.clouds.find((c) => c.genus === 'cb');
    const cellsAt = (t) => stormCells({ seed: 1, count: s.storm.cells, t, baseM: cb.baseM, topM: cb.topM, displaced: () => [0, 0] });
    const p = createPrecipitation({ weatherAt: () => s, cellsAt, groundM: GROUND });
    const sh = p.shafts(T);
    expect(sh.kind).toBe('convective');
    expect(p.rateAt(T, { x: 0, y: 0, z: 0 })).toBe(s.precip.rateMmH); // the station's own core
    expect(p.rateAt(T, { x: STATION_CORE_M * 1.31, y: 0, z: 0 })).toBe(0); // (cores reach 1.3 radii)
    // each raining cell's core rains at its rate at its centre; a point between cells far away is dry
    for (const c of sh.cores.filter((k) => !k.station)) expect(p.rateAt(T, { x: c.x, y: 0, z: c.z })).toBeCloseTo(c.rateMmH, 6);
    let dry = 0;
    for (let i = 0; i < 200; i++) if (p.rateAt(T, { x: -40000 + i * 400, y: 0, z: 31000 }) === 0) dry++;
    expect(dry).toBeGreaterThan(150);
  });
  it('a clear sample has no rain anywhere', () => {
    const s = presetSample('clear', T, GROUND);
    const p = createPrecipitation({ weatherAt: () => s, groundM: GROUND });
    expect(p.shafts(T).kind).toBe('none');
    expect(p.rateAt(T, { x: 0, y: 0, z: 0 })).toBe(0);
  });
  it('is a pure function of the moment and the place', () => {
    const s = presetSample('monsoon', T, GROUND);
    const cb = s.clouds.find((c) => c.genus === 'cb');
    const cellsAt = (t) => stormCells({ seed: 1, count: s.storm.cells, t, baseM: cb.baseM, topM: cb.topM, displaced: () => [0, 0] });
    const a = createPrecipitation({ weatherAt: () => s, cellsAt, groundM: GROUND });
    const b = createPrecipitation({ weatherAt: () => s, cellsAt, groundM: GROUND });
    for (const t of [T + 3600000, T - 600000]) b.rateAt(t, { x: 1, y: 0, z: 2 });
    for (let i = 0; i < 50; i++) {
      const pos = { x: -20000 + i * 900, y: 0, z: 5000 - i * 300 };
      expect(b.rateAt(T, pos)).toBe(a.rateAt(T, pos));
    }
  });
});
