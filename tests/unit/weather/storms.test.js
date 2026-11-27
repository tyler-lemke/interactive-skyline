// Phase 7's CPU state over the environment (src/weather/storms.js): rain, wet surfaces and lightning together.
import { describe, it, expect } from 'vitest';
import { createStorms } from '../../../src/weather/storms.js';
import { presetSample } from '../../../src/weather/presets.js';

const GROUND = 620, ZONE = 'America/Los_Angeles';
const T = Date.UTC(2026, 6, 14, 22, 0); // 15:00 in Las Vegas
const sunAltAt = (t) => 60 * Math.sin(((t / 3600000 - 13) / 24) * 2 * Math.PI); // a smooth stand-in day
const frozen = (id) => (t) => presetSample(id, t, GROUND);

describe('storms over the environment', () => {
  it('a frozen rain preset: rain at the viewer, the film saturated, puddles full, visibility from the rain', () => {
    const s = createStorms({ weatherAt: frozen('rain'), sunAltAt, groundM: GROUND, zone: ZONE });
    const st = s.stateAt(T);
    expect(st.rain.rateMmH).toBe(3);
    expect(st.rain.fallSpeedMs).toBeGreaterThan(6);
    expect(st.rain.streakM).toBeCloseTo(st.rain.fallSpeedMs / 60, 9);
    expect(st.wetness.film).toBeGreaterThan(0.99);
    expect(st.wetness.puddles).toBeGreaterThan(0.99);
    expect(s.query({ x: 5000, y: 0, z: 0 }, T).rainVisibilityM).toBeLessThan(20000);
    expect(st.lightning.flash).toBe(0);
  });
  it('clear: dry, no flash', () => {
    const s = createStorms({ weatherAt: frozen('clear'), sunAltAt, groundM: GROUND, zone: ZONE });
    // (T7.6: the dust wall at the viewer, none, and the visibility there, the sample's)
    expect(s.stateAt(T)).toEqual({ rain: { rateMmH: 0, fallSpeedMs: 0, streakM: 0 }, wetness: { film: 0, puddles: 0 }, lightning: { flash: 0, last: null },
      dust: null, visibilityM: presetSample('clear', T, 620).visibilityM });
    expect(s.lightning.strikesBetween(T, T + 600000)).toEqual([]);
  });
  it('the monsoon: the station in rain, flashes in its cells, the same after a scrub', () => {
    const s = createStorms({ weatherAt: frozen('monsoon'), sunAltAt, groundM: GROUND, zone: ZONE });
    expect(s.stateAt(T).rain.rateMmH).toBe(12);
    const f = s.lightning.strikesBetween(T, T + 600000);
    expect(f.length).toBeGreaterThan(30); // 6 a minute requested
    const cells = s.cellsAt(f[0].timeMs);
    expect(cells.some((c) => c.id === f[0].cellId)).toBe(true);
    const s2 = createStorms({ weatherAt: frozen('monsoon'), sunAltAt, groundM: GROUND, zone: ZONE });
    s2.stateAt(T + 5e6); s2.lightning.strikesBetween(T - 1e6, T - 9e5);
    expect(s2.lightning.strikesBetween(T, T + 600000)).toEqual(f);
    expect(s2.stateAt(T + 1234)).toEqual(s.stateAt(T + 1234));
  });
  it('virga: rain aloft, none at the ground, the ground dry', () => {
    const s = createStorms({ weatherAt: frozen('virga'), sunAltAt, groundM: GROUND, zone: ZONE });
    const st = s.stateAt(T);
    expect(st.rain.rateMmH).toBe(0);
    expect(st.wetness.film).toBe(0);
    expect(s.precipitation.shafts(T).fadeAglM).toBeGreaterThan(500);
  });
  it('rain that stopped an hour ago leaves puddles and a dry film (the series changes with time)', () => {
    const stop = T - 3600000;
    const wx = (t) => presetSample(t < stop && t > stop - 2 * 3600000 ? 'rain' : 'clear', t, GROUND);
    const s = createStorms({ weatherAt: wx, sunAltAt, groundM: GROUND, zone: ZONE });
    const st = s.stateAt(T);
    expect(st.rain.rateMmH).toBe(0);
    expect(st.wetness.film).toBe(0);
    expect(st.wetness.puddles).toBeGreaterThan(0);
  });
  it('a new place costs little once the moment\'s shafts are known (a drive crossing the grid)', () => {
    const s = createStorms({ weatherAt: frozen('monsoon'), sunAltAt, groundM: GROUND, zone: ZONE });
    s.stateAt(T);
    const t0 = performance.now();
    for (let i = 1; i <= 20; i++) s.query({ x: i * 600, y: 0, z: 0 }, T);
    expect((performance.now() - t0) / 20, 'ms per new place').toBeLessThan(20);
  });
});
