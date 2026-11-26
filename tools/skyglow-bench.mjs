// Times the sky-glow model on the CPU for one city (node tools/skyglow-bench.mjs lv [n] [levels]).
import fs from 'node:fs';
import path from 'node:path';
import { decodeNightLightsGrid } from '../src/sky/nightlights.js';
import * as G from '../src/sky/skyglow.cpu.js';
import { atmosphereParams, defaultMedium } from '../src/sky/atmosphere/params.js';
import cities from '../data/cities.json' with { type: 'json' };
const city = process.argv[2] || 'lv', n = +(process.argv[3] || 64), levels = +(process.argv[4] || 16);
const dir = path.resolve(import.meta.dirname, '../public/data', city);
const meta = JSON.parse(fs.readFileSync(path.join(dir, 'nightlights.json')));
const metro = decodeNightLightsGrid(meta.grids.metro, fs.readFileSync(path.join(dir, meta.grids.metro.file)));
const lc = JSON.parse(fs.readFileSync(path.join(dir, 'lamp-cells.json')));
const lb = new Float32Array(fs.readFileSync(path.join(dir, 'lamp-cells.bin')).buffer.slice(0));
const N = lc.nx * lc.ny;
const lamps = { sodium: lb.subarray(0, N), led: lb.subarray(N, 2 * N), other: lb.subarray(2 * N, 3 * N) };
const m = G.glowMedium(atmosphereParams({ medium: defaultMedium(city), groundAltitudeM: cities[city].base }));
let t = performance.now();
const em = G.buildEmission({ grid: { x0: metro.x0, y0: metro.y0, step: metro.step, nx: metro.nx, ny: metro.ny }, radiance: metro.radiance, ratio: metro.ratio, lamps, k: 371 });
console.log('emission', (performance.now() - t).toFixed(1), 'ms', 'street lm', em.streetLm.toExponential(3), 'rest lm', em.restLm.toExponential(3));
const spec = G.volumeSpec({ n, levels });
t = performance.now();
const vol = G.buildVolume(em, spec, m, { gamma: 0 });
console.log('volume', n, levels, (performance.now() - t).toFixed(0), 'ms');
const L = new Float64Array(3);
t = performance.now();
const table = G.skyTable(vol, spec, m, [0, 2, 0]);
console.log('sky table', (performance.now() - t).toFixed(0), 'ms');
t = performance.now();
G.hazeTable(vol, spec, m, [0, 2, 0]);
console.log('haze table', (performance.now() - t).toFixed(0), 'ms');
for (const [label, x, z] of [['strip', 0, 0], ['1.6 km E', 1600, 0], ['5 km', 5000, 0], ['10 km', 10000, 0], ['20 km', 20000, 0], ['40 km', 40000, 0]]) {
  G.marchRay(vol, spec, m, [x, 2, z], [0, 1, 0], L);
  const tot = L[0] + L[1] + L[2];
  console.log(label, 'zenith art', (tot * 1000).toFixed(3), 'mcd/m2', 'street share', (L[0] / tot).toFixed(2));
}
