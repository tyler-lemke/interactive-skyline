// The dust wall on the CPU (plan 01, T7.6; src/weather/dust.js): the haboob preset's front approaches at its speed and
// is about a kilometre and a half tall; inside it the visibility is the configured one within 30 %; ahead of it the air
// is the preset's; the same moment and place always give the same dust (a paused clock, a scrub away and back).
import { describe, it, expect } from 'vitest';
import { wallOf, dustExtinctionAt, dustQuery, dustDepthToward, frontFrame, LOBE_PUSH_M, LEAD_M } from '../../../src/weather/dust.js';
import { presetSample, haboobFront, HABOOB } from '../../../src/weather/presets.js';
import { createStorms } from '../../../src/weather/storms.js';

const T0 = Date.UTC(2026, 6, 14, 23, 0); // a cycle's start (on the half hour): the front 6 km out
const at = (sec) => presetSample('haboob', T0 + sec * 1000, 620);
const wallAt = (sec) => wallOf(at(sec), 1);
/** Where the dust starts along the line from the city toward the bearing, at 10 m: the edge's position (metres). */
function edgeAlongBearing(w, sec) {
  for (let s = -20000; s < 20000; s += 10) { // from the city's side: the dust lies beyond the front
    if (dustExtinctionAt(w, w.dirX * s, 10, w.dirZ * s, sec) > 0.5 * w.betaPerM * 0.75) return s;
  }
  return NaN;
}

describe('the dust wall (T7.6)', () => {
  it('the haboob\'s front starts 6 km out every half hour and approaches at 15 m/s', () => {
    expect(haboobFront(T0).frontM).toBeCloseTo(HABOOB.startM, 6);
    expect(haboobFront(T0 + 120000).frontM).toBeCloseTo(HABOOB.startM - 15 * 120, 6);
    // the edge drawn (lobes and all) moves with it: 900 m a minute, within what the lobes' churn moves it in a minute
    // (0.24 noise units: up to about 200 m of their 260 m push)
    const e1 = edgeAlongBearing(wallAt(120), T0 / 1000 + 120), e2 = edgeAlongBearing(wallAt(180), T0 / 1000 + 180);
    expect(Number.isFinite(e1)).toBe(true);
    expect(e1 - e2).toBeGreaterThan(900 - 250);
    expect(e1 - e2).toBeLessThan(900 + 250);
    // and is where the front is, within the lobes' push and the edge's half-width
    expect(Math.abs(e1 - wallAt(120).frontM)).toBeLessThan(LOBE_PUSH_M + LEAD_M);
  });

  it('builds up over its first minute', () => {
    expect(wallAt(0).strength).toBe(0);
    expect(wallAt(30).strength).toBeGreaterThan(0.3);
    expect(wallAt(60).strength).toBe(1);
  });

  it('inside, the visibility is the configured 1.2 km within 30 %; ahead, the preset\'s 30 km', () => {
    const sec = 400, s = at(sec), w = wallOf(s, 1), tSec = (T0 / 1000) + sec;
    // 800 m behind the edge (beyond it, seen from the city), 2 m up, along the bearing line
    const behind = w.frontM + 800;
    const inside = dustQuery(s, 1, { x: w.dirX * behind, y: 2, z: w.dirZ * behind }, tSec * 1000);
    expect(inside.visibilityM).toBeGreaterThan(HABOOB.visibilityM * 0.7);
    expect(inside.visibilityM).toBeLessThan(HABOOB.visibilityM * 1.3);
    const ahead = dustQuery(s, 1, { x: w.dirX * (w.frontM - 2000), y: 2, z: w.dirZ * (w.frontM - 2000) }, tSec * 1000);
    expect(ahead.dustExtinctionPerM).toBe(0);
    expect(ahead.visibilityM).toBe(30000);
  });

  it('is about a kilometre and a half tall at its head, and thins over a long tail', () => {
    const w = wallAt(300), tSec = T0 / 1000 + 300;
    const p = (behind, y) => dustExtinctionAt(w, w.dirX * (w.frontM + behind), y, w.dirZ * (w.frontM + behind), tSec);
    const tops = [];
    for (let k = 0; k < 40; k++) { // along the front, over the lobes
      const f = frontFrame(w, w.dirX * (w.frontM + 600) + w.dirZ * k * 300, w.dirZ * (w.frontM + 600) - w.dirX * k * 300, tSec);
      tops.push(f.heightM);
    }
    const mean = tops.reduce((a, b) => a + b, 0) / tops.length;
    expect(mean).toBeGreaterThan(1000);
    expect(mean).toBeLessThan(2000);
    expect(p(600, 300)).toBeGreaterThan(0);
    expect(p(600, 3000)).toBe(0);
    expect(p(8000, 50)).toBeLessThan(p(600, 50));
    expect(p(8000, 50)).toBeGreaterThan(0);
  });

  it('the same moment and place give the same dust; nothing without a wall', () => {
    const w = wallAt(200), tSec = T0 / 1000 + 200;
    const a = dustExtinctionAt(w, 1234, 56, -789, tSec), b = dustExtinctionAt(wallAt(200), 1234, 56, -789, tSec);
    expect(a).toBe(b);
    expect(wallOf(presetSample('clear', T0, 620), 1)).toBe(null);
    expect(wallOf(presetSample('monsoon', T0, 620), 1)).toBe(null);
  });

  it('shades: the optical depth toward a low Sun through the head is large, above the wall none', () => {
    const w = wallAt(400), tSec = T0 / 1000 + 400;
    const x = w.dirX * (w.frontM + 800), z = w.dirZ * (w.frontM + 800);
    const sun = [Math.cos(0.35) * w.dirX, Math.sin(0.35), Math.cos(0.35) * w.dirZ]; // 20 degrees up, beyond the front: through its body
    expect(dustDepthToward(w, x, 2, z, ...sun, tSec)).toBeGreaterThan(1);
    expect(dustDepthToward(w, x, 3000, z, ...sun, tSec)).toBe(0);
  });

  it('env.at() through the storms: the dust\'s extinction and the visibility inside', () => {
    const storms = createStorms({ weatherAt: (t) => presetSample('haboob', t, 620), sunAltAt: () => 30, groundM: 620, zone: 'America/Los_Angeles' });
    const t = T0 + 400000, w = storms.dustWallAt(t);
    const q = storms.query({ x: w.dirX * (w.frontM + 800), y: 2, z: w.dirZ * (w.frontM + 800) }, t);
    expect(q.dustExtinctionPerM).toBeGreaterThan(0);
    expect(q.dustVisibilityM).toBeLessThan(HABOOB.visibilityM * 1.3);
    const s = storms.stateAt(t, { x: w.dirX * (w.frontM - 3000), y: 2, z: w.dirZ * (w.frontM - 3000) });
    expect(s.dust.extinctionPerM).toBe(0);
    expect(s.visibilityM).toBe(30000);
  });

  it('the monsoon evening\'s front passes the city at minute 15 and goes on', () => {
    const start = Date.UTC(2026, 6, 15, 2, 20); // 19:20 PDT
    const s = (m) => presetSample('monsoon-sequence', start + m * 60000, 620, { zone: 'America/Los_Angeles' });
    expect(s(15).dustWall.frontM).toBeCloseTo(0, 6);
    expect(s(18).dustWall.frontM).toBeCloseTo(-2700, 6);
    expect(s(10).dustWall.frontM).toBeCloseTo(4500, 6);
    expect(wallOf(s(10), 1).betaPerM).toBeGreaterThan(0);
  });
});
