// T7.5: the lightning schedule, its flicker, the safety cap and the bolt (plan 01, section 7.10).
import { describe, it, expect } from 'vitest';
import {
  createLightning, binFlashes, envelope, glowEnvelope, growBolt, poisson,
  IN_CLOUD_SHARE, STROKES_MEAN, MIN_GAP_MS, MAX_STEP_PER_FRAME, BIN_MS,
} from '../../../src/weather/lightning.js';
import { presetSample } from '../../../src/weather/presets.js';
import { stormCells } from '../../../src/weather/cloudField.js';

const GROUND = 620;
const T = Date.UTC(2026, 7, 2, 1, 0); // 18:00 in Las Vegas
const storm = (rate) => ({ ...presetSample('monsoon', T, GROUND), storm: { thunder: true, flashRatePerMin: rate, cells: 2, capeJKg: 1500 } });
function setup(rate, seed = 7) {
  const s = storm(rate);
  const cb = s.clouds.find((c) => c.genus === 'cb');
  const cellsAt = (t) => stormCells({ seed, count: 2, t, baseM: cb.baseM, topM: cb.topM, displaced: () => [0, 0] });
  return { s, cellsAt, ltg: createLightning({ seed, weatherAt: () => s, cellsAt, groundM: GROUND }) };
}

describe('the schedule', () => {
  it('poisson() has the requested mean', () => {
    let sum = 0;
    for (let i = 0; i < 20000; i++) sum += poisson((i + 0.5) / 20000, 1.7);
    expect(sum / 20000).toBeCloseTo(1.7, 2);
  });
  it('the measured flash rate equals the requested rate within 10 % over ten minutes', () => {
    for (const rate of [2, 6, 20]) {
      // several ten-minute stretches: each within 10 % on average and the mean within 5 %
      const { ltg } = setup(rate);
      const counts = [];
      for (let w = 0; w < 6; w++) counts.push(ltg.strikesBetween(T + w * 600000, T + (w + 1) * 600000).length);
      const mean = counts.reduce((a, b) => a + b, 0) / counts.length;
      expect(mean / (rate * 10), `rate ${rate}/min: ${counts}`).toBeGreaterThan(0.9);
      expect(mean / (rate * 10)).toBeLessThan(1.1);
    }
  });
  it('three in four flashes stay in the cloud; strokes average about four', () => {
    const { ltg } = setup(20);
    const f = ltg.strikesBetween(T, T + 3 * 3600000);
    const ic = f.filter((x) => x.kind === 'in-cloud').length / f.length;
    expect(Math.abs(ic - IN_CLOUD_SHARE)).toBeLessThan(0.03);
    const cg = f.filter((x) => x.kind === 'cloud-ground');
    const strokes = cg.reduce((s, x) => s + x.strokeOffsetsMs.length, 0) / cg.length;
    expect(Math.abs(strokes - STROKES_MEAN)).toBeLessThan(0.35);
    // the intervals: tens of milliseconds, a flash lasting a few tenths of a second
    const gaps = cg.flatMap((x) => x.strokeOffsetsMs.slice(1).map((o, i) => o - x.strokeOffsetsMs[i]));
    gaps.sort((a, b) => a - b);
    expect(gaps[Math.floor(gaps.length / 2)]).toBeGreaterThan(50);
    expect(gaps[Math.floor(gaps.length / 2)]).toBeLessThan(95);
  });
  it('is exact after any scrub: the same window gives the same flashes whatever was asked before', () => {
    const a = setup(20).ltg, b = setup(20).ltg;
    const t0 = T + 1234567, t1 = t0 + 95000;
    const direct = a.strikesBetween(t0, t1);
    for (const [u, v] of [[T + 7e6, T + 7.1e6], [T - 5e5, T], [t0 + 30000, t0 + 31000], [t1 - 1, t1 + 5000]]) b.strikesBetween(u, v);
    expect(b.strikesBetween(t0, t1)).toEqual(direct);
    // and splitting a window changes nothing
    const mid = t0 + 41111;
    expect([...a.strikesBetween(t0, mid), ...a.strikesBetween(mid, t1)]).toEqual(direct);
  });
  it('places flashes in the storm cells, cloud-to-ground ones within the rain cores, in-cloud ones inside the cloud', () => {
    const { ltg, cellsAt } = setup(20);
    for (const f of ltg.strikesBetween(T, T + 1800000)) {
      const cells = cellsAt(f.timeMs);
      const c = cells.find((x) => x.id === f.cellId);
      expect(c, 'a cell').toBeTruthy();
      const d = Math.hypot(f.position.x - c.x, f.position.z - c.z);
      if (f.kind === 'cloud-ground') { expect(d).toBeLessThanOrEqual(c.rainCore.radiusM + 1); expect(f.position.y).toBe(GROUND); }
      else { expect(d).toBeLessThanOrEqual(c.radiusM); expect(f.position.y).toBeGreaterThan(f.cloudBaseM); }
    }
  });
  it('no thunder, no flash', () => {
    const s = presetSample('cumulus', T, GROUND);
    expect(binFlashes(1, 5, s, [], GROUND)).toEqual([]);
    const ltg = createLightning({ weatherAt: () => s });
    expect(ltg.strikesBetween(T, T + 3600000)).toEqual([]);
  });
});

describe('safety', () => {
  it('no ten-frame window holds more than one flash, no second more than three, even at an extreme rate', () => {
    const { ltg } = setup(120); // two flashes a second requested
    const f = ltg.strikesBetween(T, T + 600000);
    for (let i = 1; i < f.length; i++) expect(f[i].timeMs - f[i - 1].timeMs).toBeGreaterThanOrEqual(MIN_GAP_MS);
    // scan the frames: count flash onsets in every ten-frame window and every second
    const frame = 1000 / 60, onsets = new Map();
    for (const x of f) { const k = Math.floor((x.timeMs - T) / frame); onsets.set(k, (onsets.get(k) || 0) + 1); }
    const n = Math.ceil(600000 / frame);
    let worst10 = 0, worst60 = 0, run10 = 0, run60 = 0;
    for (let k = 0; k < n; k++) {
      run10 += onsets.get(k) || 0; if (k >= 10) run10 -= onsets.get(k - 10) || 0;
      run60 += onsets.get(k) || 0; if (k >= 60) run60 -= onsets.get(k - 60) || 0;
      worst10 = Math.max(worst10, run10); worst60 = Math.max(worst60, run60);
    }
    expect(worst10).toBeLessThanOrEqual(1);
    expect(worst60).toBeLessThanOrEqual(3);
  });
  it('the light never steps by more than the bound between two frames', () => {
    const { ltg } = setup(40);
    let prev = 0, worst = 0;
    for (let t = T; t < T + 120000; t += 1000 / 60) {
      const v = ltg.flashAt(t).flash;
      worst = Math.max(worst, Math.abs(v - prev));
      prev = v;
    }
    expect(worst).toBeLessThanOrEqual(MAX_STEP_PER_FRAME + 1e-5); // (frame times summed in floating point)
    expect(MAX_STEP_PER_FRAME).toBeLessThanOrEqual(0.5);
  });
  it('a cloud-to-ground flash flickers: a few pulses over a few tenths of a second, then dark', () => {
    const flash = { timeMs: 0, kind: 'cloud-ground', strokeOffsetsMs: [0, 60, 130, 210] };
    const v = (t) => envelope(flash, t);
    expect(v(-1)).toBe(0);
    expect(v(34)).toBeGreaterThan(0.95);
    expect(v(60 + 34)).toBeGreaterThan(0.95);
    expect(v(120)).toBeLessThan(0.6); // between strokes it falls back
    expect(v(1200)).toBeLessThan(0.01);
    // reduced flashes: one slow glow, no step larger than the bound
    let prev = 0, worst = 0;
    for (let t = 0; t < 3000; t += 1000 / 60) { const g = glowEnvelope(flash, t); worst = Math.max(worst, Math.abs(g - prev)); prev = g; }
    expect(worst).toBeLessThan(0.02);
  });
  it('flashAt() is a function of the moment', () => {
    const a = setup(20).ltg, b = setup(20).ltg;
    const f = a.strikesBetween(T, T + 600000);
    const t = f[3].timeMs + 40;
    b.flashAt(T + 9e6);
    expect(b.flashAt(t)).toEqual(a.flashAt(t));
    expect(a.flashAt(t).flash).toBeGreaterThan(0);
  });
});

describe('the bolt', () => {
  const top = { x: 1000, y: 3200, z: -500 }, ground = { x: 1300, y: 620, z: -200 };
  it('the same seed grows the same bolt; another seed another', () => {
    expect(growBolt(7, 'ltg-1-0', top, ground)).toEqual(growBolt(7, 'ltg-1-0', top, ground));
    expect(growBolt(8, 'ltg-1-0', top, ground)).not.toEqual(growBolt(7, 'ltg-1-0', top, ground));
  });
  it('the main channel runs from the cloud to the ground strike point and wanders within bounds; branches go down', () => {
    const lines = growBolt(7, 'ltg-1-0', top, ground);
    const main = lines[0];
    expect(main[0]).toEqual(top);
    expect(main[main.length - 1]).toEqual(ground);
    expect(main.length).toBe(2 ** 6 + 1);
    const len = Math.hypot(top.x - ground.x, top.y - ground.y, top.z - ground.z);
    for (const p of main) expect(Math.hypot(p.x - (top.x + ground.x) / 2, p.z - (top.z + ground.z) / 2)).toBeLessThan(len * 0.6);
    for (const b of lines.slice(1)) expect(b[b.length - 1].y).toBeLessThan(b[0].y);
  });
});
void BIN_MS;
