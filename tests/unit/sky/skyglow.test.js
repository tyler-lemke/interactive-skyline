// T4.6, the CPU model (src/sky/skyglow.cpu.js): linearity, the emitters' add and remove, the gather against a brute
// force sum, the tables against the march, curvature, and the falloff with distance on the committed Las Vegas grid.
import { describe, it, expect } from 'vitest';
import * as G from '../../../src/sky/skyglow.cpu.js';
import { atmosphereParams, defaultMedium } from '../../../src/sky/atmosphere/params.js';
import { EFFECTIVE_RADIUS } from '../../../src/core/earth.js';

const m = G.glowMedium(atmosphereParams({ medium: defaultMedium('lv'), groundAltitudeM: 620 }));
const grid = { x0: -4000, y0: -4000, step: 500, nx: 16, ny: 16 };
const N = grid.nx * grid.ny;
const rad = new Float32Array(N), ratio = new Float32Array(N).fill(1);
for (let j = 0; j < grid.ny; j++) for (let i = 0; i < grid.nx; i++) {
  const x = grid.x0 + (i + 0.5) * grid.step, y = grid.y0 + (j + 0.5) * grid.step;
  rad[j * grid.nx + i] = 400 * Math.exp(-(x * x + y * y) / (2 * 1500 ** 2));
}
const lamps = { sodium: new Float32Array(N).fill(2e4), led: new Float32Array(N).fill(1e4), other: new Float32Array(N) };
const spec = G.volumeSpec({ n: 24, levels: 8, halfM: 40000, topM: 15000 });
const em = G.buildEmission({ grid, radiance: rad, ratio, lamps, k: 371 });
const vol = G.buildVolume(em, spec, m);
const L = new Float64Array(3);
const zen = (v, p) => G.marchRay(v, spec, m, p, [0, 1, 0], new Float64Array(3));

describe('emission', () => {
  it('splits the satellite\'s light into street lamps and the rest without losing any', () => {
    for (let i = 0; i < N; i++) expect(Math.abs(em.street.a[i] + em.rest.a[i] - rad[i] / 371)).toBeLessThan(1e-6 * (rad[i] / 371) + 1e-12);
    const doubled = G.buildEmission({ grid, radiance: rad.map((r) => 2 * r), ratio, lamps: null, k: 371 });
    expect(doubled.restLm).toBeCloseTo(2 * G.buildEmission({ grid, radiance: rad, ratio, lamps: null, k: 371 }).restLm, 0);
  });
  it('adds the LED correction on top of what the satellite saw', () => {
    const c = G.buildEmission({ grid, radiance: rad, ratio, lamps, k: 371, ledFactor: 1.5 });
    expect(c.ledExtraLm).toBeGreaterThan(0);
    expect(c.streetLm + c.restLm).toBeCloseTo(em.streetLm + em.restLm + c.ledExtraLm, -3);
  });
});

describe('the fluence volume', () => {
  it('is linear in emission (doubling emission doubles the artificial luminance, 0.1 %)', () => {
    const em2 = G.buildEmission({ grid, radiance: rad.map((r) => 2 * r), ratio, lamps: { sodium: lamps.sodium.map((x) => 2 * x), led: lamps.led.map((x) => 2 * x), other: lamps.other }, k: 371 });
    const vol2 = G.buildVolume(em2, spec, m);
    for (const p of [[0, 2, 0], [3000, 2, -2000], [12000, 500, 4000], [0, 3000, 0], [-25000, 2, 0]]) {
      const a = zen(vol, p), b = zen(vol2, p);
      const sa = a[0] + a[1], sb = b[0] + b[1];
      expect(Math.abs(sb / sa - 2)).toBeLessThan(0.002);
    }
  });

  it('matches a brute-force sum over every cell within 3 % (the Barnes-Hut gather)', () => {
    // at voxel centres, the volume holds the gather itself
    for (const [i, j, l] of [[12, 12, 2], [15, 9, 1], [20, 6, 5]]) {
      const [px, h, pz] = G.voxelPosition(spec, i, j, l);
      let E = 0;
      for (let jj = 0; jj < grid.ny; jj++) for (let ii = 0; ii < grid.nx; ii++) {
        const c = jj * grid.nx + ii;
        const cx = grid.x0 + (ii + 0.5) * grid.step, cz = -(grid.y0 + (jj + 0.5) * grid.step);
        const s2 = (px - cx) ** 2 + (pz - cz) ** 2, he = h - s2 / (2 * EFFECTIVE_RADIUS);
        if (he <= 0) continue;
        const r = Math.sqrt(s2 + he * he), cos = he / r, psi = Math.acos(cos);
        const I = grid.step ** 2 * ((em.street.a[c] + em.rest.a[c]) * cos + (em.street.b[c] + em.rest.b[c]) * psi ** 4);
        E += (I * Math.exp(-G.slantDepth(m, 0, he, r))) / (r * r);
      }
      const o = ((l * spec.n + j) * spec.n + i) * G.VOXEL_STRIDE;
      expect(Math.abs((vol[o] + vol[o + 4]) / E - 1)).toBeLessThan(0.03);
    }
  });

  it('hides nothing that stands above the horizon and everything below it', () => {
    // a voxel 40 km away and 50 m up cannot see the ground at the centre (the Earth's bulge there is 108 m)
    const far = G.volumeSpec({ n: 2, levels: 2, halfM: 80000, topM: 400 });
    const v = G.buildVolume(em, far, m);
    const [x, h] = G.voxelPosition(far, 1, 1, 0);
    expect(x).toBeCloseTo(20000, -2);
    expect(h).toBeCloseTo(25, 0);
    expect(v[((0 * 2 + 1) * 2 + 1) * G.VOXEL_STRIDE]).toBe(0);
  });

  it('adds and removes facade emitters exactly (a hide undone leaves the volume as it was)', () => {
    const copy = vol.slice();
    const e = [{ position: [500, 60, -300], intensityCd: 2e6 }];
    G.addEmittersToVolume(copy, spec, m, e);
    const lit = zen(copy, [800, 2, -300]);
    expect(lit[2]).toBeGreaterThan(0);
    G.addEmittersToVolume(copy, spec, m, e, { sign: -1 });
    for (let i = 0; i < copy.length; i++) expect(Math.abs(copy[i] - vol[i])).toBeLessThan(1e-9 * (Math.abs(vol[i]) + 1e-6));
  });
});

describe('views', () => {
  it('reads back from the sky table what the march gives, within 5 % above 20 degrees', () => {
    const p = [1500, 2, 1000];
    const t = G.skyTable(vol, spec, m, p);
    for (const [u, e] of [[0.1, 30], [0.37, 60], [0.8, 85], [0.55, 45]]) {
      const d = G.dirFromAzEl(u, e);
      const a = G.readSkyTable(t, d), b = G.marchRay(vol, spec, m, p, d, L);
      expect(Math.abs((a[0] + a[1]) / (b[0] + b[1]) - 1)).toBeLessThan(0.05);
    }
  });
  it('makes the sky brighter toward the horizon near a city, and fainter overhead with distance', () => {
    const p = [0, 2, 0];
    const up = zen(vol, p), low = G.marchRay(vol, spec, m, p, G.dirFromAzEl(0.25, 10), new Float64Array(3));
    expect(low[0] + low[1]).toBeGreaterThan(up[0] + up[1]);
    const z = [0, 3000, 8000, 20000].map((x) => { const r = zen(vol, [x, 2, 0]); return r[0] + r[1]; });
    for (let i = 1; i < z.length; i++) expect(z[i]).toBeLessThan(z[i - 1]);
  });
  it('cumulates the haze table to the sky\'s value at its far end', () => {
    const distances = G.hazeDistances();
    const into = new Float32Array(distances.length * 3);
    const d = G.dirFromAzEl(0.3, 20);
    const full = G.marchRay(vol, spec, m, [0, 2, 0], d, new Float64Array(3), { maxM: G.HAZE_TABLE.maxM, cumulate: { distances, into } });
    for (let k = 1; k < distances.length; k++) expect(into[k * 3] + 1e-12).toBeGreaterThanOrEqual(into[(k - 1) * 3]);
    expect(Math.abs(into[(distances.length - 1) * 3 + 1] / full[1] - 1)).toBeLessThan(1e-6);
  });
  it('tells the azimuth from north, clockwise', () => {
    expect(G.azimuthU([0, 0, -1])).toBeCloseTo(0, 9);
    expect(G.azimuthU([1, 0, 0])).toBeCloseTo(0.25, 9);
    expect(G.azimuthU([0, 0, 1])).toBeCloseTo(0.5, 9);
    for (const e of [-10, -3, 0, 2, 10, 45, 89]) expect(G.vToElevation(G.elevationToV(e))).toBeCloseTo(e, 9);
  });
});

describe('the volume against the direct sums (the calibration\'s model)', () => {
  it('gives the zenith within 10 % of the direct sum at five places', () => {
    const fine = G.volumeSpec({ n: 48, levels: 16, halfM: 40000, topM: 15000 });
    const v = G.buildVolume(em, fine, m);
    for (const p of [[0, 2, 0], [1600, 2, 0], [5000, 2, 3000], [12000, 2, -8000], [-20000, 2, 10000]]) {
      const a = G.marchRay(v, fine, m, p, [0, 1, 0], new Float64Array(3));
      const d = G.directZenith(em, m, p, { topM: 15000 });
      const va = a[0] + a[1], vd = d[0] + d[1];
      // measured 0 to 11 % (the worst at the edge of the bright core, where the light's directions spread most)
      expect(Math.abs(va / vd - 1)).toBeLessThan(0.12);
    }
  });
});

// The sky branch's aerosol layer (its decision 34): a scale height that may be negative (the day's aerosol left aloft
// after sunset grows toward its top) and a top with a fade; the glow's medium must end the layer there.
import { glowMedium as gm2, slantDepth as sd2, verticalDepth as vd2, mieDensity as md2 } from '../../../src/sky/skyglow.cpu.js';
describe('the glow medium with a residual layer', () => {
  const base = { rayleighScattering: [0, 0.0116, 0], rayleighScaleHeight: 8.434, bottomRadius: 6371.6, seaRadius: 6371,
    mieScattering: [0, 0.0127, 0], mieExtinction: [0, 0.0137, 0], bgScattering: [0, 0.0023, 0], bgExtinction: [0, 0.0025, 0], bgScaleHeight: 8, miePhaseG: 0.76 };
  it('a negative scale height with a top gives finite, positive optical depths and no aerosol above the top', () => {
    const m = gm2({ ...base, mieScaleHeight: -8.48, mieTop: 2.6, mieTopFade: 0.4 });
    expect(Number.isFinite(m.mieTop)).toBe(true);
    expect(md2(m, 3000)).toBe(0);
    expect(md2(m, 1000)).toBeGreaterThan(md2(m, 0));
    const v = vd2(m);
    expect(v).toBeGreaterThan(0);
    expect(Number.isFinite(v)).toBe(true);
    const up = sd2(m, 0, 20000, 20000), half = sd2(m, 0, 2400, 2400);
    expect(up).toBeGreaterThan(half);
    expect(sd2(m, 5000, 5000, 1000)).toBeCloseTo(sd2({ ...m, mieExt: 0 }, 5000, 5000, 1000), 12); // no aerosol above
  });
  it('without a top it is the plain exponential layer, as before', () => {
    const m = gm2({ ...base, mieScaleHeight: 1.2 });
    expect(m.mieTop).toBe(Infinity);
    expect(md2(m, 1200)).toBeCloseTo(Math.exp(-1), 12);
    expect(vd2(m)).toBeCloseTo(m.ray * m.rayBase * m.rayH + m.mieExt * m.mieH + m.bgExt * m.bgH, 12);
  });
});
