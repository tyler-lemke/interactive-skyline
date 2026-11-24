// T3.0 bake-off driver: runs tools/atmosphere/bakeoff.html on this machine's GPU (both backends), compares the GPU
// tables with the CPU reference texel by texel and the sky view with Bruneton's tables, and prints the timings.
// usage: node tools/atmosphere/bakeoff.mjs <baseUrl of `pnpm dev`> [out.json]
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { brunetonParams, SKY_LUX_RGB, luminanceOf } from '../../src/sky/atmosphere/params.js';
import * as cpu from '../../src/sky/atmosphere/cpu.js';
import { loadBruneton } from '../../tests/helpers/bruneton.js';
const require = createRequire(process.cwd() + '/');
const { chromium } = require('@playwright/test');
const [base, outFile] = process.argv.slice(2);

function half(x) {
  const s = x >> 15 ? -1 : 1, e = (x >> 10) & 31, f = x & 1023;
  if (e === 0) return s * 2 ** -14 * (f / 1024);
  if (e === 31) return f ? NaN : s * Infinity;
  return s * 2 ** (e - 15) * (1 + f / 1024);
}
/** A read-back target as a cpu.js table (rgb), rows flipped if `flip`. */
function asTable(t, flip) {
  const { width: w, height: h } = t;
  const vals = t.type === 'Uint16Array' ? t.data.map(half) : t.data;
  const tab = cpu.table(w, h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const src = ((flip ? h - 1 - j : j) * w + i) * 4, dst = (j * w + i) * 3;
    tab.data[dst] = vals[src]; tab.data[dst + 1] = vals[src + 1]; tab.data[dst + 2] = vals[src + 2];
  }
  return tab;
}
function maxRel(a, b, floor = 1e-4) {
  let m = 0, worst = null;
  for (let k = 0; k < a.data.length; k++) {
    const x = a.data[k], y = b.data[k];
    if (Math.abs(y) < floor && Math.abs(x) < floor) continue;
    const e = Math.abs(x - y) / Math.max(Math.abs(y), floor);
    if (e > m) { m = e; worst = k; }
  }
  return { max: m, at: worst };
}

const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', '--enable-webgpu-developer-features'] });
const p = brunetonParams();
const T = cpu.transmittanceTable(p);
const MS = cpu.multiScatterTable(p, T);
const O = loadBruneton();
const results = {};
for (const backend of ['webgl', 'webgpu']) {
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.type() === 'error') console.log(backend, 'console:', m.text().slice(0, 300)); });
  await page.goto(`${base}/tools/atmosphere/bakeoff.html?backend=${backend}`);
  await page.waitForFunction(() => window.__bake && window.__bake.done, null, { timeout: 300000 });
  const r = await page.evaluate(() => window.__bake);
  await page.close();
  if (r.errors.length) { console.log(backend, 'errors', r.errors); results[backend] = { errors: r.errors }; continue; }
  // orientation: the transmittance table's top row (the top of the atmosphere) is near 1 at the zenith
  const a = asTable(r.transmittance, false), b = asTable(r.transmittance, true);
  const flip = maxRel(b, T).max < maxRel(a, T).max;
  const gpuT = flip ? b : a, gpuMS = asTable(r.multiScatter, flip);
  const res = { backend: r.backend, flip, firstBuildMs: r.firstBuildMs, transmittanceMs: r.transmittanceMs, multiScatterMs: r.multiScatterMs, skyViewMs: r.skyViewMs,
    transmittanceVsCpu: maxRel(gpuT, T, 1e-3), multiScatterVsCpu: maxRel(gpuMS, MS, 1e-6),
    aerosolFrameMs: { median: [...r.aerosolFrames].sort((x, y) => x - y)[30], max: Math.max(...r.aerosolFrames) }, programs: [r.programsBefore, r.programsAfter], takram: r.takram };
  // the sky view against the CPU table and the oracle, luminance at the bake-off directions
  const DEG = Math.PI / 180, rc = p.bottomRadius + 0.001;
  const sv = {};
  for (const alt of Object.keys(r.skyViews).map(Number)) {
    const tab = asTable(r.skyViews[alt], flip);
    const muS = Math.sin(alt * DEG), s = [Math.cos(alt * DEG), muS, 0];
    const errs = [], errsCpu = [];
    for (const vAlt of [3, 5, 15, 30, 50, 70, 89]) for (const az of [0, 30, 60, 90, 120, 150, 180]) {
      const v = [Math.cos(vAlt * DEG) * Math.cos(az * DEG), Math.sin(vAlt * DEG), Math.cos(vAlt * DEG) * Math.sin(az * DEG)];
      const [uu, vv] = cpu.skyViewUv(p, rc, v[1], Math.cos(az * DEG));
      const gpu = luminanceOf(tab.sample(uu, vv).map((x, i) => x * SKY_LUX_RGB[i]));
      const ours = luminanceOf(cpu.integrate(p, T, [0, rc, 0], v, s, { ms: MS, samples: 30 }).L.map((x, i) => x * SKY_LUX_RGB[i]));
      const nu = v[0] * s[0] + v[1] * s[1];
      const oracle = luminanceOf(O.skyRadiance(rc, v[1], muS, nu).map((x, i) => x * (SKY_LUX_RGB[i] / [1.474, 1.8504, 1.91198][i])));
      errs.push(Math.abs(gpu / oracle - 1)); errsCpu.push(Math.abs(gpu / ours - 1));
    }
    errs.sort((x, y) => x - y); errsCpu.sort((x, y) => x - y);
    sv[alt] = { vsOracleMedian: errs[errs.length >> 1], vsOracleMax: errs[errs.length - 1], vsCpuMedian: errsCpu[errsCpu.length >> 1], vsCpuMax: errsCpu[errsCpu.length - 1] };
  }
  res.skyView = sv;
  results[backend] = res;
  console.log(JSON.stringify(res, null, 1));
}
{
  const page = await browser.newPage();
  await page.goto(`${base}/tools/atmosphere/bakeoff.html?takram=1`);
  await page.waitForFunction(() => window.__bake && window.__bake.done, null, { timeout: 300000 });
  const r = await page.evaluate(() => window.__bake);
  results.takram = r.takram || { errors: r.errors };
  console.log('takram', JSON.stringify(results.takram));
}
await browser.close();
if (outFile) fs.writeFileSync(outFile, JSON.stringify(results, null, 1));
