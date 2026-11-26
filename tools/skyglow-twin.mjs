// Writes tests/fixtures/skyglow-twin.json: a small grid through src/sky/skyglow.cpu.js's emission and direct sums, which
// tests/python/test_calibrate_skyglow.py recomputes with scripts/calibrate_skyglow.py (the twins must agree).
// node tools/skyglow-twin.mjs
import fs from 'node:fs';
import path from 'node:path';
import * as G from '../src/sky/skyglow.cpu.js';
import { atmosphereParams, defaultMedium } from '../src/sky/atmosphere/params.js';
import { emitterZenith } from '../src/sky/skyglow.js';

const grid = { x0: -3000, y0: -2000, step: 500, nx: 12, ny: 9 };
const n = grid.nx * grid.ny;
const radiance = [], ratio = [], sodium = [], led = [], other = [];
for (let j = 0; j < grid.ny; j++) for (let i = 0; i < grid.nx; i++) {
  const x = grid.x0 + (i + 0.5) * grid.step, y = grid.y0 + (j + 0.5) * grid.step;
  radiance.push(+(600 * Math.exp(-(x * x + (y - 500) ** 2) / (2 * 1200 ** 2)) + (i === 2 && j === 7 ? 90 : 0)).toFixed(4));
  ratio.push(+(1 + 1.2 * Math.exp(-(x * x + y * y) / (2 * 700 ** 2))).toFixed(4));
  sodium.push(1e4 * ((i + j) % 3)); led.push(2e4 * ((i * j) % 2)); other.push(i === 5 ? 3e3 : 0);
}
const k = 450, ledFactor = 1.3, gamma = 0.25;
const em = G.buildEmission({ grid, radiance: Float32Array.from(radiance), ratio: Float32Array.from(ratio), lamps: { sodium: Float32Array.from(sodium), led: Float32Array.from(led), other: Float32Array.from(other) }, k, ledFactor });
const medium = G.glowMedium(atmosphereParams({ medium: defaultMedium('lv'), groundAltitudeM: 620 }));
const points = [[0, 2, 0], [2500, 2, -1000], [9000, 2, 4000], [-30000, 2, 0]];
const zenith = points.map((p) => G.directZenith(em, medium, p, { gamma, tauMoment: true }));
const emitters = [{ position: [300, 60, -200], intensityCd: 4e4, upCd: 1e4 }, { position: [-800, 25, 400], intensityCd: 1.5e4, upCd: 0 }, { position: [2000, 110, 900], intensityCd: 9e4, upCd: 3e4 }];
const out = {
  note: 'src/sky/skyglow.cpu.js on a small grid (tools/skyglow-twin.mjs); scripts/calibrate_skyglow.py must give the same (tests/python/test_calibrate_skyglow.py)',
  grid, radiance, ratio, lamps: { sodium, led, other }, k, ledFactor, gamma, city: 'lv', baseM: 620,
  medium: Object.fromEntries(Object.entries(medium).filter(([, v]) => typeof v === 'number')),
  emission: { streetLm: em.streetLm, restLm: em.restLm, streetA: Array.from(em.street.a), restA: Array.from(em.rest.a) },
  points, zenith: zenith.map((z) => ({ street: z.L[0], rest: z.L[1], streetTau: z.tauL[0], restTau: z.tauL[1] })),
  emitters, emitterZenith: points.map((p) => emitterZenith(emitters, p, medium, gamma)),
};
fs.writeFileSync(path.resolve(import.meta.dirname, '../tests/fixtures/skyglow-twin.json'), JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify(out.zenith));
