// T3.6: the shadows' arithmetic (plan 01, section 7.6): reach, splits, fitting and snapping, the redraw policy, and
// the far terrain shadow's CPU march on the committed Las Vegas grids.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  maxFarM, startDepthM, cascadeSplits, cascadeWindows, cascadeWeight, lightBasis, toLight, fromLight, sliceCorners,
  clipToSlab, diameter, requiredRegion, fitCascade, fitHolds, lightRect, fitContains, boxCorners, planRedraws,
  angleDeg, terrainVisibilityCpu, marchSteps, SNAP_TEXELS, terrainStepDeg,
} from '../../../src/render/shadowMath.js';
import { curveDrop } from '../../../src/core/earth.js';
import { createEphemeris, dirFromAzAlt } from '../../../src/sky/ephemeris.js';
import cities from '../../../data/cities.json' with { type: 'json' };

const DEG = Math.PI / 180;
const unit = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };

describe('reach and splits', () => {
  it('maxFarM: 4 h + 2 km, clamped to 3 km and the preset, quantized to 250 m; off above 6 km', () => {
    expect(maxFarM(1.7, 8000)).toBe(3000);
    expect(maxFarM(450, 8000)).toBe(4000);
    expect(maxFarM(1000, 8000)).toBe(6000);
    expect(maxFarM(2000, 8000)).toBe(8000);
    expect(maxFarM(2000, 3000)).toBe(3000);
    expect(maxFarM(4000, 12000)).toBe(12000);
    expect(maxFarM(6001, 12000)).toBeNull();
    expect(maxFarM(470, 8000)).toBe(4000); // 3880 rounds up to 4000: a small climb does not move it
  });
  it('the first split is at 250 m at street level, and splits grow outward', () => {
    const s = cascadeSplits(3, 5, 8000);
    expect(s[0]).toBe(5);
    expect(s[1]).toBeCloseTo(250, 6);
    expect(s[2]).toBeCloseTo(Math.sqrt(250 * 8000), 6);
    expect(s[3]).toBe(8000);
    for (const n of [2, 3, 4]) {
      const t = cascadeSplits(n, 5, 12000);
      expect(t).toHaveLength(n + 1);
      for (let i = 1; i < t.length; i++) expect(t[i]).toBeGreaterThan(t[i - 1]);
    }
  });
  it('seen from high above, the first cascade starts at the roofs, not the camera', () => {
    const start = startDepthM(2400, 400, 5);
    expect(start).toBe(1800);
    const s = cascadeSplits(3, start, 8000);
    expect(s[1]).toBeGreaterThan(2500);
  });
  it('cascade weights sum to 1 across the fades, and fade out at the far end', () => {
    const w = cascadeWindows(cascadeSplits(3, 5, 8000));
    for (let d = 1; d < 7000; d += 7) {
      const sum = w.reduce((a, c) => a + cascadeWeight(c, d), 0);
      expect(sum).toBeCloseTo(1, 9);
    }
    expect(w.reduce((a, c) => a + cascadeWeight(c, 7990), 0)).toBeLessThan(0.05);
    expect(w.reduce((a, c) => a + cascadeWeight(c, 8001), 0)).toBe(0);
  });
});

describe('light space, fitting and snapping', () => {
  const dir = unit(dirFromAzAlt(250, 20).toArray());
  const basis = lightBasis(dir);
  it('the basis is orthonormal with z toward the light, and round-trips', () => {
    expect(basis.z.map((v, i) => v - dir[i]).every((d) => Math.abs(d) < 1e-12)).toBe(true);
    const p = [1234.5, 67.8, -910.1];
    const q = fromLight(basis, toLight(basis, p));
    for (let i = 0; i < 3; i++) expect(q[i]).toBeCloseTo(p[i], 9);
  });
  const cam = (pos, yawDeg, pitchDeg) => {
    const y = yawDeg * DEG, p = pitchDeg * DEG;
    const forward = [Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p)];
    const right = unit([Math.cos(y), 0, Math.sin(y)]);
    const c = [right[1] * forward[2] - right[2] * forward[1], right[2] * forward[0] - right[0] * forward[2], right[0] * forward[1] - right[1] * forward[0]];
    return { position: pos, forward, right, up: c, tanH: Math.tan(19.8 * DEG), tanV: Math.tan(12.6 * DEG) };
  };
  it('the fitted map holds the slab-clipped slice', () => {
    for (const [pos, yaw, pitch] of [[[0, 2, 0], 30, 0], [[1500, 260, -3500], 250, -8], [[4600, 2300, 3600], 330, -30]]) {
      const c = cam(pos, yaw, pitch);
      for (const [a, b] of [[5, 250], [250, 1414], [1414, 8000]]) {
        const corners = sliceCorners(c, a, b);
        const pts = clipToSlab(corners, -150, 420);
        const region = requiredRegion(pts, basis, -150, 420);
        if (!region) continue;
        const fit = fitCascade(region, diameter(corners), 2048);
        expect(fitHolds(fit, region, fit.texel)).toBe(true);
      }
    }
  });
  it('the texel grid never moves: centres are whole multiples of the snap step', () => {
    const corners = sliceCorners(cam([0, 2, 0], 30, 0), 250, 1414);
    const width = diameter(corners);
    for (let k = 0; k < 50; k++) {
      const pts = clipToSlab(corners.map((p) => [p[0] + k * 1.37, p[1], p[2] - k * 0.71]), -150, 420);
      const fit = fitCascade(requiredRegion(pts, basis, -150, 420), width, 2048);
      expect(Math.abs(fit.cx / fit.texel - Math.round(fit.cx / fit.texel))).toBeLessThan(1e-6);
      expect(Math.abs(fit.cy / fit.texel - Math.round(fit.cy / fit.texel))).toBeLessThan(1e-6);
    }
  });
  it('a small camera move keeps the drawn fit; a long one needs a refit', () => {
    const c = cam([0, 2, 0], 30, 0);
    const corners = sliceCorners(c, 250, 1414), width = diameter(corners);
    const region0 = requiredRegion(clipToSlab(corners, -150, 420), basis, -150, 420);
    const fit = fitCascade(region0, width, 2048);
    const moved = (d) => requiredRegion(clipToSlab(corners.map((p) => [p[0] + d, p[1], p[2]]), -150, 420), basis, -150, 420);
    expect(fitHolds(fit, moved(fit.texel * 3), fit.texel)).toBe(true);
    expect(fitHolds(fit, moved(fit.half * 2), fit.texel)).toBe(false);
    expect(SNAP_TEXELS).toBeGreaterThan(1);
  });
  it('a slice that is all sky needs nothing', () => {
    const corners = sliceCorners(cam([0, 2, 0], 0, 60), 1414, 8000); // its lowest corner is 1 km up
    expect(requiredRegion(clipToSlab(corners, -150, 420), basis, -150, 420)).toBeNull();
  });
  it('a building inside a map is found; one far away is not', () => {
    const corners = sliceCorners(cam([0, 2, 0], 30, 0), 250, 1414);
    const fit = fitCascade(requiredRegion(clipToSlab(corners, -150, 420), basis, -150, 420), diameter(corners), 2048);
    const box = (x, z) => ({ min: [x - 20, 0, z - 20], max: [x + 20, 300, z + 20] });
    const inside = corners[5].map((v, i) => (v + corners[1][i]) / 2);
    expect(fitContains(fit, lightRect(boxCorners(box(inside[0], inside[2])), basis))).toBe(true);
    expect(fitContains(fit, lightRect(boxCorners(box(20000, 20000)), basis))).toBe(false);
  });
});

describe('redraw policy', () => {
  const c = (o = {}) => ({ refit: false, forced: false, angle: 0, ...o });
  it('still light, still camera: nothing', () => {
    expect(planRedraws([c(), c(), c()], { moving: false })).toEqual([]);
    expect(planRedraws([c(), c(), c()], { moving: true })).toEqual([]);
  });
  it('a refit or a forced redraw draws just that cascade', () => {
    expect(planRedraws([c(), c({ refit: true }), c()], { moving: false })).toEqual([1]);
    expect(planRedraws([c({ forced: true }), c(), c()], { moving: true })).toEqual([0]);
  });
  it('a jump of the light draws every cascade; a moving light staggers them', () => {
    expect(planRedraws([c({ angle: 3 }), c({ angle: 3 }), c({ angle: 3 })], { moving: false })).toEqual([0, 1, 2]);
    expect(planRedraws([c({ angle: 0.05 }), c({ angle: 0.5 }), c({ angle: 0.6 })], { moving: true })).toEqual([]);
    expect(planRedraws([c({ angle: 0.1 }), c({ angle: 0.5 }), c({ angle: 0.6 })], { moving: true })).toEqual([0, 2]);
    expect(planRedraws([c({ angle: 0.1 }), c({ angle: 0.3 }), c({ angle: 0.2 })], { moving: true })).toEqual([0]);
  });
  it('a scrub draws at most one shadow frame per 0.1 degree of motion', () => {
    const casc = [0, 0, 0].map(() => ({ drawn: 0 }));
    let frames = 0, motion = 0;
    for (let f = 1; f <= 200; f++) {
      motion += 0.05;
      const plan = planRedraws(casc.map((x) => c({ angle: motion - x.drawn })), { moving: true });
      if (plan.length) frames++;
      for (const i of plan) casc[i].drawn = motion;
    }
    expect(frames).toBeLessThanOrEqual(Math.ceil(motion / 0.1) + 1);
    expect(casc.every((x) => motion - x.drawn < 0.6)).toBe(true);
  });
  it('angleDeg', () => {
    expect(angleDeg([1, 0, 0], [0, 1, 0])).toBeCloseTo(90, 9);
  });
});

describe('far terrain shadow (CPU march)', () => {
  it('a wall toward the light shades the ground behind it; the open side is lit; the penumbra is soft', () => {
    const dir = unit(dirFromAzAlt(270, 10).toArray()); // light from the west
    const wall = (x) => (x < -1000 && x > -1100 ? 300 : 0); // 300 m high, 1 km west
    const h = (x) => wall(x);
    expect(terrainVisibilityCpu(h, -500, 0, dir)).toBe(0);      // 300 / tan 10 deg = 1.7 km of shadow
    expect(terrainVisibilityCpu(h, 2000, 0, dir)).toBe(1);
    // the shadow's tip is where the ray clears the wall's east corner: x = -1000 + 300 / tan 10 deg = 701
    const sweep = [];
    for (let x = 600; x <= 800; x += 2) sweep.push(terrainVisibilityCpu(h, x, 0, dir, { t0: 2, steps: 400 }));
    expect(sweep[0]).toBeLessThan(0.1);
    expect(sweep[sweep.length - 1]).toBeGreaterThan(0.9);
    expect(sweep.some((v) => v > 0.05 && v < 0.95)).toBe(true);
  });
  it('the steps grow from t0 to tMax', () => {
    const s = marchSteps(20, 80000, 96);
    expect(s[0]).toBe(20);
    expect(s[95]).toBeCloseTo(80000, 3);
  });
  it('recompute threshold: 0.2 degree low, 1 degree high', () => {
    expect(terrainStepDeg(10)).toBe(0.2);
    expect(terrainStepDeg(40)).toBe(1);
  });

  // the committed Las Vegas grids: at a summer sunset the Spring Mountains' shadow reaches the valley floor west of the
  // Strip before it reaches the Strip (T3.6's acceptance, checked here on the CPU twin)
  const root = path.resolve(import.meta.dirname, '../../..');
  const meta = JSON.parse(fs.readFileSync(path.join(root, 'public/data/lv/terrain.json'), 'utf8'));
  const grid = (g) => {
    const buf = fs.readFileSync(path.join(root, 'public/data/lv', g.file));
    const raw = new Uint16Array(buf.buffer, buf.byteOffset, buf.byteLength / 2);
    const at = (i, j) => raw[Math.min(g.ny - 1, Math.max(0, j)) * g.nx + Math.min(g.nx - 1, Math.max(0, i))] * g.scale;
    return { ...g, at, sample(x, y) {
      const fx = (x - g.x0) / g.step, fy = (y - g.y0) / g.step, i = Math.floor(fx), j = Math.floor(fy), ax = fx - i, ay = fy - j;
      return (at(i, j) * (1 - ax) + at(i + 1, j) * ax) * (1 - ay) + (at(i, j + 1) * (1 - ax) + at(i + 1, j + 1) * ax) * ay;
    }, contains(x, y) { return x > g.x0 && y > g.y0 && x < g.x0 + (g.nx - 1) * g.step && y < g.y0 + (g.ny - 1) * g.step; } };
  };
  const near = grid(meta.grids.near), far = grid(meta.grids.far);
  const base = cities.lv.base;
  const heightAt = (x, z) => { const y = -z; return (near.contains(x, y) ? near.sample(x, y) : far.sample(x, y)) - base - curveDrop(x, y); };
  const eph = createEphemeris({ lat: cities.lv.origin.lat, lon: cities.lv.origin.lon, elevationM: cities.lv.base });
  it('21 June, Las Vegas: the valley floor west of the Strip goes into terrain shadow before the Strip', () => {
    const west = [-9000, 0], strip = [0, 0]; // map metres: 9 km west of the Strip, and the Strip at the origin
    let tWest = null, tStrip = null;
    const day = Date.UTC(2026, 5, 22, 0, 0); // 17:00 PDT on 21 June
    for (let m = 0; m < 240; m += 2) {
      const t = day + m * 60000, s = eph.at(t).sun;
      if (s.altDeg < 0) break;
      const dir = s.dir.toArray();
      if (tWest === null && terrainVisibilityCpu(heightAt, west[0], -west[1], dir) < 0.5) tWest = m;
      if (tStrip === null && terrainVisibilityCpu(heightAt, strip[0], -strip[1], dir) < 0.5) tStrip = m;
    }
    expect(tWest).not.toBeNull();
    expect(tStrip === null || tStrip > tWest).toBe(true);
  });
});
