// T7.7: the monsoon evening, a 40-minute scripted preset that plays through without a discontinuity.
import { describe, it, expect } from 'vitest';
import { presetSample, sequenceStart, SEQUENCE_MINUTES, SCRIPTS } from '../../../src/weather/presets.js';
import { validateSample } from '../../../src/weather/schema.js';
import { createStorms } from '../../../src/weather/storms.js';

const GROUND = 620, ZONE = 'America/Los_Angeles';
const DAY = Date.UTC(2026, 6, 14, 20, 0);
const START = sequenceStart(DAY, ZONE);
const at = (m) => presetSample('monsoon-sequence', START + m * 60000, GROUND, { zone: ZONE });

describe('the monsoon evening', () => {
  it('starts at 19:20 local and is listed among the scripts', () => {
    expect(new Date(START).toISOString()).toBe('2026-07-15T02:20:00.000Z');
    expect(SCRIPTS.some((p) => p.id === 'monsoon-sequence')).toBe(true);
  });
  it('every sample is valid', () => {
    for (let m = -5; m <= SEQUENCE_MINUTES + 5; m += 0.5) expect(validateSample(at(m)), `minute ${m}`).toEqual([]);
  });
  it('plays its stages: towers and distant lightning, outflow dust, heavy rain, clearing, virga at sunset', () => {
    const s5 = at(5), s15 = at(15), s24 = at(24), s34 = at(34), s39 = at(39);
    expect(s5.clouds.find((c) => c.genus === 'tcu').cover).toBeGreaterThan(0.25);
    expect(s5.storm.thunder).toBe(true);
    expect(s5.precip.rateMmH).toBe(0);
    expect(s15.aerosol.dustUgM3).toBeGreaterThan(400);
    expect(s15.visibilityM).toBeLessThan(10000);
    expect(s15.wxCodes).toContain('BLDU');
    expect(Math.abs(s15.dustWall.distanceM)).toBeLessThan(1000); // the front at the station
    expect(s24.precip.rateMmH).toBeGreaterThan(20);
    expect(s24.wxCodes).toContain('TSRA');
    expect(s34.precip.rateMmH).toBe(0);
    expect(s39.precip.kind).toBe('virga');
    expect(s39.storm.thunder).toBe(false);
  });
  it('no state value jumps: every number, sampled each second, moves by a bounded step', () => {
    // the largest change a second may make (the script's steepest ramps are well inside these)
    const bound = {
      tempC: 0.05, dewPointC: 0.05, 'wind.speedMs': 0.05, 'wind.gustMs': 0.08, 'wind.dirDeg': 0.2, visibilityM: 400, // (an outflow front takes the visibility from 90 to 5 km in seven minutes)
      'aerosol.aod550': 0.005, 'aerosol.dustUgM3': 6, 'precip.rateMmH': 0.25, 'storm.flashRatePerMin': 0.04,
      'dustWall.distanceM': 15.01, cover: 0.0025, topM: 15,
    };
    const get = (o, k) => k.split('.').reduce((v, p) => v[p], o);
    let prev = at(-2);
    const worst = {};
    for (let s = -119; s <= (SEQUENCE_MINUTES + 2) * 60; s++) {
      const cur = at(s / 60);
      for (const k of Object.keys(bound).filter((k) => k !== 'cover' && k !== 'topM')) {
        const d = Math.abs(get(cur, k) - get(prev, k));
        worst[k] = Math.max(worst[k] || 0, d);
      }
      expect(cur.clouds.map((c) => c.genus)).toEqual(prev.clouds.map((c) => c.genus));
      cur.clouds.forEach((c, i) => {
        worst.cover = Math.max(worst.cover || 0, Math.abs(c.cover - prev.clouds[i].cover));
        worst.topM = Math.max(worst.topM || 0, Math.abs(c.topM - prev.clouds[i].topM));
      });
      // the kind of precipitation changes only while nothing falls
      if (cur.precip.kind !== prev.precip.kind) expect(Math.max(cur.precip.rateMmH, prev.precip.rateMmH), `kind change at ${s} s`).toBeLessThan(0.01);
      expect(cur.storm.cells).toBe(prev.storm.cells);
      prev = cur;
    }
    for (const [k, b] of Object.entries(bound)) expect(worst[k], k).toBeLessThanOrEqual(b);
  });
  it('the state built on it (rain at the station, wet surfaces) has no jump either', () => {
    const storms = createStorms({ weatherAt: (t) => presetSample('monsoon-sequence', t, GROUND, { zone: ZONE }), sunAltAt: () => 5, groundM: GROUND, zone: ZONE });
    let prev = storms.stateAt(START - 60000), worstRain = 0, worstFilm = 0, worstPuddles = 0;
    for (let s = -59; s <= SEQUENCE_MINUTES * 60 + 60; s++) {
      const cur = storms.stateAt(START + s * 1000);
      worstRain = Math.max(worstRain, Math.abs(cur.rain.rateMmH - prev.rain.rateMmH));
      worstFilm = Math.max(worstFilm, Math.abs(cur.wetness.film - prev.wetness.film));
      worstPuddles = Math.max(worstPuddles, Math.abs(cur.wetness.puddles - prev.wetness.puddles));
      prev = cur;
    }
    expect(worstRain).toBeLessThanOrEqual(0.25);
    // heavy rain fills the 0.4 mm film at R / 3600 / 0.4 a second (0.021 at 30 mm/h): fast, not a jump
    expect(worstFilm).toBeLessThan(0.025);
    expect(worstPuddles).toBeLessThan(0.01);
  });
});
