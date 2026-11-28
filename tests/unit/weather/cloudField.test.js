// T6.1: the cloud field (plan 01, section 7.9). The CPU queries here are the oracle for every cloud renderer, the
// cloud shadow and the light: realized cover equals the requested cover, the same (seed, time) gives the same field
// after any scrub path, and the field is continuous across an hourly boundary of the weather.
import { describe, it, expect } from 'vitest';
import {
  createCloudField, createAdvection, weatherMaps, combinedNoise, GENERA, PROFILES, columnIntegral, columnFit,
  profileDensity, stormCells, shellSegments, windAt, MAP_SIZE,
} from '../../../src/weather/cloudField.js';
import { toHalf, fromHalf, sampleMap } from '../../../src/weather/clouds/noise.js';
import { presetSample } from '../../../src/weather/presets.js';
import { EFFECTIVE_RADIUS } from '../../../src/core/earth.js';
import { slowdown } from '../helpers/timing.js';

const GROUND = 620; // Las Vegas' base
const T = Date.UTC(2026, 6, 14, 20, 30); // 1:30 pm PDT
const H = 3600000;
const sample = (clouds, wind = { dirDeg: 200, speedMs: 4, gustMs: 6 }, windAloft = []) => ({ ...presetSample('clear', T, GROUND), clouds, wind, windAloft });

describe('the weather maps', () => {
  const maps = weatherMaps(1);
  it('are 512 a side, 0..1, and made in well under a second', () => {
    expect(maps.N).toBe(MAP_SIZE);
    for (const m of ['A', 'B']) {
      let lo = Infinity, hi = -Infinity;
      for (const v of maps[m]) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
      expect(lo).toBeGreaterThanOrEqual(0);
      expect(hi).toBeLessThanOrEqual(1);
      expect(hi - lo).toBeGreaterThan(0.99);
    }
    // the faster of this file's build and one more, against 2 s on the reference machine at rest scaled by how slow the
    // machine is now (tests/unit/helpers/timing.js): one build read over 2 s at a load of 22 beside the browser suites
    const ms = Math.min(maps.ms, weatherMaps(1).ms);
    console.log(`weather maps: ${ms.toFixed(0)} ms for both`);
    expect(ms).toBeLessThan(2000 * slowdown());
  });
  it('tile: the value at u and at u + 1 is the same, and the seam is as smooth as the rest', () => {
    for (const m of ['A', 'B']) {
      for (const [u, v] of [[0.001, 0.3], [0.999, 0.7], [0.5, 0.0004]]) {
        expect(sampleMap(maps[m], maps.N, u + 1, v)).toBeCloseTo(sampleMap(maps[m], maps.N, u, v), 6);
        expect(sampleMap(maps[m], maps.N, u, v - 3)).toBeCloseTo(sampleMap(maps[m], maps.N, u, v), 6);
      }
      // the step across the seam is no larger than the largest step anywhere along that row
      const N = maps.N, row = 100, a = maps[m];
      let worst = 0;
      for (let i = 1; i < N; i++) worst = Math.max(worst, Math.abs(a[row * N + i] - a[row * N + i - 1]));
      expect(Math.abs(a[row * N] - a[row * N + N - 1])).toBeLessThanOrEqual(worst + 1e-6);
    }
  });
  it('depend on the seed only', () => {
    const again = weatherMaps(1), other = weatherMaps(7);
    expect(again).toBe(maps); // cached
    let diff = 0;
    for (let i = 0; i < 1000; i++) diff += Math.abs(other.A[i * 97] - maps.A[i * 97]);
    expect(diff / 1000).toBeGreaterThan(0.05);
  });
  it('hold values a half float holds exactly (the GPU texture is half float)', () => {
    for (let i = 0; i < 5000; i++) { const v = maps.B[i * 31]; expect(fromHalf(toHalf(v))).toBe(v); }
    expect(fromHalf(toHalf(0.333333))).toBeCloseTo(0.3333, 3);
    expect(fromHalf(toHalf(1))).toBe(1);
  });
});

describe('cover (section 8.2: realized sky cover within 0.05 of the request)', () => {
  const covers = [0.05, 0.19, 0.25, 0.44, 0.6, 0.75, 0.9, 1];
  for (const genus of Object.keys(GENERA)) {
    it(`${genus}`, () => {
      const worst = [];
      for (const cover of covers) {
        const base = genus === 'ci' || genus === 'cs' ? 9000 : 2500;
        const f = createCloudField({ groundM: GROUND }).set(sample([{ genus, baseM: base, topM: base + 900, cover }]), T);
        const L = f.layers[0];
        // measured over 200 x 200 points across 200 km, far from where the map was sampled for its quantiles
        const got = f.realizedCover(L, { n: 200, extentM: 200000, cx: 31000, cz: -77000 });
        worst.push(Math.abs(got - cover));
        expect(Math.abs(got - cover), `${genus} at ${cover}: ${got.toFixed(3)}`).toBeLessThan(0.05);
      }
      expect(Math.max(...worst)).toBeLessThan(0.05);
    });
  }
  it('cover 1 leaves no gap, and some depth everywhere', () => {
    const f = createCloudField({ groundM: GROUND }).set(sample([{ genus: 'sc', baseM: 1800, topM: 2500, cover: 1 }]), T);
    const L = f.layers[0];
    let min = 1;
    for (let i = 0; i < 4000; i++) min = Math.min(min, f.coverage(L, (i % 63) * 977, Math.floor(i / 63) * 1213));
    expect(min).toBeGreaterThanOrEqual(0.29);
  });
  it('no cloud: no layers, and nothing anywhere', () => {
    const f = createCloudField({ groundM: GROUND }).set(sample([]), T);
    expect(f.layers).toEqual([]);
    expect(f.cloudy).toBe(false);
    expect(f.densityAt({ x: 0, y: 2000, z: 0 })).toBe(0);
    expect(f.transmittanceToLight({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 })).toBe(1);
  });
});

describe('the column model', () => {
  it("the Low renderer's quartic follows the column integral within 0.02 for every profile", () => {
    for (const kind of PROFILES) for (let i = 0; i <= 20; i++) {
      const c = i / 20;
      expect(Math.abs(columnFit(kind, c) - columnIntegral(kind, c)), `${kind} at ${c}`).toBeLessThan(0.02);
    }
  });
  it('profiles are zero outside the layer and where coverage is zero', () => {
    for (const kind of PROFILES) {
      expect(profileDensity(kind, -0.01, 1)).toBe(0);
      expect(profileDensity(kind, 1.01, 1)).toBe(0);
      expect(profileDensity(kind, 0.5, 0)).toBe(0);
    }
  });
  it('cumulus have flat bases and tops that rise with coverage', () => {
    expect(profileDensity('cumulus', 0.1, 1)).toBeGreaterThan(0.9);
    expect(profileDensity('cumulus', 0.5, 0.3)).toBe(0);
    expect(profileDensity('cumulus', 0.5, 1)).toBeGreaterThan(0.9);
  });
  it('a vertical ray through a layer has the optical depth of its column (within 2 %)', () => {
    const f = createCloudField({ groundM: GROUND }).set(sample([{ genus: 'cu', baseM: 3000, topM: 4000, cover: 0.5 }, { genus: 'as', baseM: 5000, topM: 6500, cover: 0.8 }]), T);
    let n = 0;
    for (let i = 0; i < 400 && n < 30; i++) {
      const x = i * 41 - 8000, z = i * 29 - 6000;
      const o = { x, y: 0, z };
      // straight up from (x, z): the planet's vertical there is nearly +y within 100 km
      const up = { x: x - f.centre[0], y: 0 - f.centre[1], z: z - f.centre[2] };
      const len = Math.hypot(up.x, up.y, up.z);
      const d = { x: up.x / len, y: up.y / len, z: up.z / len };
      const ray = f.opticalDepth(o, d, Infinity, { steps: 200 });
      const col = f.layers.reduce((s, L) => s + f.columnDepth(L, x, z), 0);
      if (col < 0.5) continue;
      n++;
      expect(Math.abs(ray - col) / col, `at ${x}, ${z}`).toBeLessThan(0.02);
    }
    expect(n).toBeGreaterThan(10);
  });
  it('an overcast lets no direct sunlight through; a gap in cumulus lets it all', () => {
    const over = createCloudField({ groundM: GROUND }).set(sample([{ genus: 'sc', baseM: 1800, topM: 2500, cover: 1 }]), T);
    const sun = { x: 0.3, y: 0.9, z: -0.316 }; const l = Math.hypot(sun.x, sun.y, sun.z);
    const d = { x: sun.x / l, y: sun.y / l, z: sun.z / l };
    for (let i = 0; i < 20; i++) expect(over.transmittanceToLight({ x: i * 1500, y: 0, z: -i * 900 }, d)).toBeLessThan(0.01);
    expect(over.coverAbove({ x: 0, y: 0, z: 0 })).toBeGreaterThan(0.99);
    expect(over.coverAbove({ x: 0, y: 3000, z: 0 })).toBe(0); // above it
    const cu = createCloudField({ groundM: GROUND }).set(sample([{ genus: 'cu', baseM: 2800, topM: 3700, cover: 0.25 }]), T);
    let clear = 0, shaded = 0;
    for (let i = 0; i < 400; i++) {
      const t = cu.transmittanceToLight({ x: i * 377, y: 0, z: i * 211 }, d);
      if (t > 0.99) clear++; else if (t < 0.05) shaded++;
    }
    expect(clear).toBeGreaterThan(200);
    expect(shaded).toBeGreaterThan(40);
  });
  it('rays between shells: inside, through, tangent below', () => {
    const c = [0, -1000, 0];
    expect(shellSegments({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, c, 1500, 2000)).toEqual([[500, 1000]]);
    expect(shellSegments({ x: 0, y: 700, z: 0 }, { x: 0, y: 1, z: 0 }, c, 1500, 2000)).toEqual([[0, 300]]);
    const through = shellSegments({ x: -5000, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, c, 1500, 2000);
    expect(through.length).toBe(2); // it passes 1000 m from the centre, inside the inner sphere: in, out of the inner, out
  });
});

describe('advection (the same instant, the same field, whatever the path)', () => {
  // a weather series whose wind turns and strengthens hour by hour, interpolated linearly between hours as the
  // weather service does
  const hourly = (h) => ({ dirDeg: (180 + h * 7) % 360, speedMs: 3 + (h % 5) * 2 });
  const sampleAt = (t) => {
    const h0 = Math.floor(t / H), f = t / H - h0;
    const vec = (w) => { const to = ((w.dirDeg + 180) * Math.PI) / 180; return [Math.sin(to) * w.speedMs, -Math.cos(to) * w.speedMs]; };
    const a = vec(hourly(h0)), b = vec(hourly(h0 + 1));
    const v = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
    const speed = Math.hypot(v[0], v[1]);
    const dirDeg = (((Math.atan2(v[0], -v[1]) * 180) / Math.PI + 180) % 360 + 360) % 360;
    return sample([{ genus: 'cu', baseM: 2800, topM: 3700, cover: 0.4 }], { dirDeg, speedMs: speed, gustMs: speed }, []);
  };
  const zone = 'America/Los_Angeles';
  it('constant wind: displacement is the wind times the time since local midnight', () => {
    const adv = createAdvection({ sampleAt: () => sample([], { dirDeg: 270, speedMs: 5, gustMs: 5 }), groundM: GROUND, zone });
    const anchor = adv.anchorOf(T);
    expect(new Date(anchor).toISOString()).toBe('2026-07-14T07:00:00.000Z'); // midnight PDT
    const d = adv.at(GROUND + 10, T);
    expect(d[0]).toBeCloseTo(5 * (T - anchor) / 1000, 3); // a west wind blows toward the east (+x)
    expect(d[1]).toBeCloseTo(0, 6);
  });
  it('a turning wind: the table equals a fine numerical integral', () => {
    const adv = createAdvection({ sampleAt, groundM: GROUND, zone });
    const anchor = adv.anchorOf(T);
    let x = 0, z = 0;
    const dt = 10;
    for (let s = 0; s < (T - anchor) / 1000; s += dt) {
      const w = windAt(sampleAt(anchor + (s + dt / 2) * 1000), GROUND + 10, GROUND);
      x += w[0] * dt; z += w[1] * dt;
    }
    const d = adv.at(GROUND + 10, T);
    expect(Math.hypot(d[0] - x, d[1] - z)).toBeLessThan(2); // metres, over 13 hours and ~250 km
  });
  it('any scrub path gives the same field at the same instant', () => {
    const times = [T, T - 5 * H, T + 2.5 * H, T - 40 * 60000, T + 11 * H, T];
    const pts = Array.from({ length: 50 }, (_, i) => [i * 1733 - 40000, i * 977 - 25000]);
    const read = (adv, t) => { const f = createCloudField({ groundM: GROUND }).set(sampleAt(t), t, adv); return pts.map(([x, z]) => f.coverage(f.layers[0], x, z)); };
    // one advection queried along a path, another fresh for each instant, a third along the reverse path
    const along = createAdvection({ sampleAt, groundM: GROUND, zone });
    const results = times.map((t) => read(along, t));
    const reverse = createAdvection({ sampleAt, groundM: GROUND, zone });
    const back = [...times].reverse().map((t) => read(reverse, t)).reverse();
    times.forEach((t, i) => {
      const fresh = read(createAdvection({ sampleAt, groundM: GROUND, zone }), t);
      expect(results[i]).toEqual(fresh);
      expect(back[i]).toEqual(fresh);
    });
  });
  it('is continuous across an hourly boundary', () => {
    const adv = createAdvection({ sampleAt, groundM: GROUND, zone });
    const h = Math.ceil(T / H) * H;
    for (const alt of [GROUND + 10, 3000, 6000, 10000]) {
      const a = adv.at(alt, h - 1), b = adv.at(alt, h + 1);
      expect(Math.hypot(b[0] - a[0], b[1] - a[1]), `at ${alt} m`).toBeLessThan(0.2); // 2 ms of wind < 0.2 m
    }
    // and the field's coverage either side of the hour, at the same points
    const fa = createCloudField({ groundM: GROUND }).set(sampleAt(h - 1), h - 1, adv);
    const fb = createCloudField({ groundM: GROUND }).set(sampleAt(h + 1), h + 1, adv);
    for (let i = 0; i < 200; i++) {
      const x = i * 911 - 90000, z = i * 577 - 50000;
      expect(Math.abs(fa.coverage(fa.layers[0], x, z) - fb.coverage(fb.layers[0], x, z))).toBeLessThan(0.01);
    }
  });
  it('higher layers move with the wind at their height', () => {
    const s = sample([], { dirDeg: 200, speedMs: 4, gustMs: 6 }, [{ level: 300, dirDeg: 250, speedMs: 40 }, { level: 500, dirDeg: 240, speedMs: 20 }]);
    const adv = createAdvection({ sampleAt: () => s, groundM: GROUND, zone });
    const lo = adv.at(1500, T), hi = adv.at(9500, T);
    expect(Math.hypot(...hi)).toBeGreaterThan(5 * Math.hypot(...lo));
  });
});

describe('storm cells', () => {
  const displaced = (t) => [((t - T) / 1000) * 8, 0];
  it('are the same list for the same seed and time, whatever was asked before', () => {
    const a = stormCells({ seed: 3, count: 2, t: T, baseM: 2600, topM: 12000, displaced });
    stormCells({ seed: 3, count: 2, t: T + 7 * H, baseM: 2600, topM: 12000, displaced });
    const b = stormCells({ seed: 3, count: 2, t: T, baseM: 2600, topM: 12000, displaced });
    expect(b).toEqual(a);
  });
  it('average the requested number alive, drift with the 700 hPa air and live and die', () => {
    let total = 0;
    const n = 300;
    for (let i = 0; i < n; i++) total += stormCells({ seed: 5, count: 3, t: T + i * 17 * 60000, baseM: 2600, topM: 12000, displaced }).length;
    expect(total / n).toBeGreaterThan(2.2);
    expect(total / n).toBeLessThan(3.8);
    const c0 = stormCells({ seed: 5, count: 3, t: T, baseM: 2600, topM: 12000, displaced })[0];
    const c1 = stormCells({ seed: 5, count: 3, t: T + 60000, baseM: 2600, topM: 12000, displaced }).find((c) => c.id === c0.id);
    if (c1) expect(c1.x - c0.x).toBeCloseTo(480, 0); // 8 m/s for a minute
    expect(['growing', 'mature', 'dissipating']).toContain(c0.stage);
  });
  it('none when the weather has none', () => {
    expect(stormCells({ seed: 5, count: 0, t: T, baseM: 2600, topM: 12000, displaced })).toEqual([]);
    const f = createCloudField({ groundM: GROUND }).set(presetSample('monsoon', T, GROUND), T);
    expect(f.cells.length).toBeGreaterThanOrEqual(0);
    expect(f.layers.map((l) => l.genus)).toEqual(['cb', 'ac', 'ci']);
  });
});

describe('the presets as fields', () => {
  it('overcast: two layers, opaque overhead; clear: none', () => {
    const f = createCloudField({ groundM: GROUND }).set(presetSample('overcast', T, GROUND), T);
    expect(f.layers.map((l) => l.genus)).toEqual(['sc', 'as']);
    expect(f.coverAbove({ x: 0, y: 0, z: 0 })).toBeGreaterThan(0.999);
    expect(createCloudField({ groundM: GROUND }).set(presetSample('clear', T, GROUND), T).layers).toEqual([]);
  });
  it('the inside of a cumulus is dense; between two clouds is clear', () => {
    const f = createCloudField({ groundM: GROUND }).set(presetSample('cumulus', T, GROUND), T);
    const L = f.layers[0];
    let inside = 0, outside = 0, covered = 0;
    for (let i = 0; i < 2000; i++) {
      const p = { x: i * 13, y: L.baseM - GROUND + 100, z: i * 7 };
      const d = f.densityAt(p);
      if (f.coverage(L, p.x, p.z) > 0) covered++;
      if (d > 0.02) inside++; else if (d === 0) outside++;
    }
    // 100 m above the base, most columns under cloud are inside it (the thinnest margins rise less than that: the
    // columns' tops rise across the whole cloud, decision C20)
    expect(covered).toBeGreaterThan(100);
    expect(inside / covered).toBeGreaterThan(0.5);
    expect(outside).toBeGreaterThan(1000);
  });
  it('the planet sphere: a layer seen 150 km away is lower in world y by the curvature', () => {
    const f = createCloudField({ groundM: GROUND });
    const near = f.altitudeOf({ x: 0, y: 2000, z: 0 }), far = f.altitudeOf({ x: 150000, y: 2000, z: 0 });
    expect(far - near).toBeCloseTo(150000 ** 2 / (2 * EFFECTIVE_RADIUS), -1);
  });
  it('the combined noise is what the GPU will compute from the same texels', () => {
    const maps = weatherMaps(1);
    // a hand computation of the two-sample mix at one point
    const u = 0.3127, v = 0.8811;
    const c = Math.cos((37 * Math.PI) / 180), s = Math.sin((37 * Math.PI) / 180);
    const c3 = Math.cos((71 * Math.PI) / 180), s3 = Math.sin((71 * Math.PI) / 180);
    const c4 = Math.cos((113 * Math.PI) / 180), s4 = Math.sin((113 * Math.PI) / 180);
    const want = 0.49 * sampleMap(maps.A, maps.N, u, v) + 0.28 * sampleMap(maps.A, maps.N, (c * u - s * v) / 2.71 + 0.37, (s * u + c * v) / 2.71 + 0.37)
      + 0.15 * sampleMap(maps.A, maps.N, (c3 * u - s3 * v) * 3.7 + 0.61, (s3 * u + c3 * v) * 3.7 + 0.61)
      + 0.08 * sampleMap(maps.A, maps.N, (c4 * u - s4 * v) * 14.3 + 0.23, (s4 * u + c4 * v) * 14.3 + 0.23);
    expect(combinedNoise(maps.A, maps.N, u, v)).toBeCloseTo(want, 6);
  });
});
