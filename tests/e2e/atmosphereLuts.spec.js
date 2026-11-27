// T3.2: the atmosphere's tables on the GPU (plan 01, section 7.4). Read back and compared with the CPU reference
// (src/sky/atmosphere/cpu.js) at 200 random texels within 1 %; rebuilt when the medium changes and never otherwise;
// changing the aerosol on every frame compiles no shader. A small viewport: nothing here compares pictures, and a
// software frame of the full page takes seconds (decision 23).
import { test, expect } from '@playwright/test';
import { boot, frames } from '../helpers/app.js';
import * as cpu from '../../src/sky/atmosphere/cpu.js';

test.use({ viewport: { width: 320, height: 200 } });
test.setTimeout(600_000);

function half(x) {
  const s = x >> 15 ? -1 : 1, e = (x >> 10) & 31, f = x & 1023;
  if (e === 0) return s * 2 ** -14 * (f / 1024);
  if (e === 31) return f ? NaN : s * Infinity;
  return s * 2 ** (e - 15) * (1 + f / 1024);
}
/** A read-back target as a cpu.js table; `flip` reverses the rows (the backends read rows in opposite orders). */
function asTable({ width: w, height: h, data, type }, flip, scale = 1) {
  const vals = type === 'Uint16Array' ? data.map(half) : data;
  const t = cpu.table(w, h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const src = ((flip ? h - 1 - j : j) * w + i) * 4, dst = (j * w + i) * 3;
    for (let c = 0; c < 3; c++) t.data[dst + c] = vals[src + c] / scale;
  }
  return t;
}
const readTables = (page) => page.evaluate(async () => {
  const s = window.__skyline, a = s.atmosphere, r = s.renderer;
  const read = async (rt) => { const px = await r.readRenderTargetPixelsAsync(rt, 0, 0, rt.width, rt.height); return { width: rt.width, height: rt.height, data: Array.from(px), type: px.constructor.name }; };
  return { params: a.params, t: await read(a.luts.transmittance), ms: await read(a.luts.ms), stats: JSON.parse(JSON.stringify(a.stats)) };
});

// a fixed pseudo-random sample of texels
function texels(w, h, n, seed = 7) {
  let x = seed;
  const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
  return Array.from({ length: n }, () => [Math.floor(rnd() * w), Math.floor(rnd() * h)]);
}
function worst(gpu, ref, sample, floor) {
  let max = 0, at = null;
  for (const [i, j] of sample) {
    const a = gpu.texel(i, j), b = ref.texel(i, j);
    for (let c = 0; c < 3; c++) {
      const e = Math.abs(a[c] - b[c]) / Math.max(Math.abs(b[c]), floor);
      if (e > max) { max = e; at = { i, j, c, gpu: a[c], cpu: b[c] }; }
    }
  }
  return { max, at };
}

test.describe('T3.2: atmosphere tables', () => {
  test('the GPU tables equal the CPU reference within 1 % at 200 random texels', async ({ page }) => {
    await boot(page, 'lv');
    await frames(page, 2);
    const r = await readTables(page);
    const T = cpu.transmittanceTable(r.params);
    // the transmittance table's top row (the top of the atmosphere, looking up) holds 1: that finds the row order
    const flip = Math.abs(asTable(r.t, true).texel(0, r.t.height - 1)[1] - 1) < Math.abs(asTable(r.t, false).texel(0, r.t.height - 1)[1] - 1);
    const t = worst(asTable(r.t, flip), T, texels(256, 64, 200), 1e-3);
    expect(t.max, JSON.stringify(t.at)).toBeLessThan(0.01);
    const MS = cpu.multiScatterTable(r.params, T);
    // within 1 %, or within 10^-6 where a texel holds less than 10^-4 (deep twilight, a hundredth of the table's peak)
    const m = worst(asTable(r.ms, flip, cpu.MS_STORAGE_SCALE), MS, texels(32, 32, 200), 1e-4);
    expect(m.max, JSON.stringify(m.at)).toBeLessThan(0.01);
  });

  test('rebuilt when the medium changes, never otherwise; no shader compiled for a new aerosol', async ({ page }) => {
    // the level given, not 'auto': under load the boot's fill-rate benchmark can settle on Low after ready, and the change
    // of level compiles the new level's programs inside this test's window (3 counted in a full GPU run, 26 Nov 2026; a
    // level change forced in the middle compiles 23, none without), as in perf.budgets.spec.js
    await boot(page, 'lv', 'q=high');
    await frames(page, 2);
    const r = await page.evaluate(async () => {
      const s = window.__skyline, a = s.atmosphere;
      const raf = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const before = { ...a.stats };
      // nothing changes: frames drawn on request rebuild nothing
      for (let i = 0; i < 2; i++) { s.invalidate(); await raf(); }
      const idle = { ...a.stats };
      // count every program and pipeline the backend creates from now on
      let compiled = 0;
      const be = s.renderer.backend;
      for (const name of ['createProgram', 'createRenderPipeline', 'createComputePipeline']) {
        if (typeof be[name] === 'function') { const f = be[name].bind(be); be[name] = (...x) => { compiled++; return f(...x); }; }
      }
      const base = a.medium;
      const times = [];
      console.log('atmosphere tables before the loop', JSON.stringify(a.stats));
      for (let f = 0; f < 4; f++) {
        const t0 = performance.now(), n = a.stats.transmittance;
        a.setMedium({ ...base, aerosolExtinctionPerM: (0.01 + 0.01 * f) / 2500, aerosolOpticalDepth: 0.03 + 0.01 * f });
        s.invalidate();
        while (a.stats.transmittance === n) await raf(); // the next frame drawn rebuilds
        times.push(performance.now() - t0);
        console.log('rebuild frame', f, (performance.now() - t0).toFixed(0), 'ms');
      }
      return { before, idle, after: { ...a.stats }, compiled, times };
    });
    expect(r.idle.transmittance).toBe(r.before.transmittance);
    expect(r.idle.multiScatter).toBe(r.before.multiScatter);
    expect(r.after.transmittance - r.idle.transmittance).toBe(4);
    expect(r.after.multiScatter - r.idle.multiScatter).toBe(4);
    expect(r.compiled).toBe(0);
    test.info().annotations.push({ type: 'frame times with a new aerosol (ms, software)', description: r.times.map((x) => x.toFixed(0)).join(' ') });
  });
});
