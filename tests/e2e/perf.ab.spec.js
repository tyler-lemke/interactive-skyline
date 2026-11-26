// A/B frame time (plan 01, T2.0, the phase 2 ship gate and decision 63): the classic renderer and the new one, in the
// same run, interleaved, on this machine's GPU. A shared, noisy machine can double a frame time between two runs, so a
// new measurement is never compared with a committed number here: both renderers are loaded side by side in two
// pages, staged in the same scene at the same size, and timed in alternation (A B, B A, ...), as throughput:
// a batch of frames submitted back to back, ended by a wait for the GPU (perf.throughput() says why not timer
// queries). The verdict is the median of the per-pair ratios B / A, per scene, and their geometric mean overall.
//
// Decision 63's three gates (tests/helpers/perf.js AB_GATES), each measured against classic in its turn:
//   WebGPU at High   overall at most 1.00, any one scene at most 1.00
//   WebGL2 at High   overall at most 1.25, any one scene at most 1.40
//   WebGL2 at Low    overall at most 1.00, any one scene at most 1.05
//
//   pnpm test:perf:ab                       all three
//   SKYLINE_AB_CONFIGS=webgl2-low ...       a subset of them (comma-separated)
//   SKYLINE_AB_B='backend=webgpu&q=high'    one comparison of your own (gated by its backend and level when it
//                                           names them, else by SKYLINE_AB_GATE overall)
//   SKYLINE_AB_A, SKYLINE_AB_ROUNDS (pairs per scene, default 6), SKYLINE_AB_SCENES (a comma-separated subset)
//
// Prints a table per configuration and writes them to test-results/<project>/perf-ab.json.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { test, expect } from '@playwright/test';
import { SCENES, CITIES, sceneName, stage } from '../helpers/app.js';
import { median, round, AB_GATES, AB_CONFIGS, abGateKey } from '../helpers/perf.js';

const A = process.env.SKYLINE_AB_A ?? 'renderer=legacy&nobench=1';
// q=high or q=low: the quality held (the governor would change the render scale during a measurement)
const CONFIGS = process.env.SKYLINE_AB_B
  ? [{ key: abGateKey(process.env.SKYLINE_AB_B) || 'custom', b: process.env.SKYLINE_AB_B }]
  : (process.env.SKYLINE_AB_CONFIGS ? process.env.SKYLINE_AB_CONFIGS.split(',') : Object.keys(AB_CONFIGS)).map((key) => ({ key, b: AB_CONFIGS[key] }));
const gateOf = (key) => AB_GATES[key] || { overall: Number(process.env.SKYLINE_AB_GATE || 1.15), scene: Infinity };
const ROUNDS = Number(process.env.SKYLINE_AB_ROUNDS || 6);
const ONLY = process.env.SKYLINE_AB_SCENES ? new Set(process.env.SKYLINE_AB_SCENES.split(',')) : null;
const FRAMES = 60, WARM = 10;

test.describe.configure({ mode: 'serial' });
test.setTimeout(20 * 60_000);

async function open(browser, city, query) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`/?city=${city}${query ? `&${query}` : ''}`);
  await page.waitForFunction(() => window.__skyline && window.__skyline.attractions, null, { timeout: 120_000 });
  await page.evaluate(() => window.__skyline.attractions.ready);
  page.errors = errors;
  return page;
}

// throughput (src/render/perf.js says why: GPU timer queries on ANGLE Metal follow the GPU's clock, not the work)
const time = (page) => page.evaluate(async ([n, warm]) => {
  const r = await window.__skyline.perf.throughput(n, warm);
  return { med: r.msPerFrame, method: r.method };
}, [FRAMES, WARM]);

const results = {};

for (const { key, b: B } of CONFIGS) {
  results[key] = {};
  for (const city of CITIES) {
    test(`A/B frame time ${key} ${city}`, async ({ browser }, testInfo) => {
      const scenes = SCENES.filter((s) => s.city === city && (!ONLY || ONLY.has(sceneName(s))));
      test.skip(!scenes.length, 'no scene of this city selected');
      const a = await open(browser, city, A), b = await open(browser, city, B);
      const backends = { a: await a.evaluate(() => window.__skyline.perf.gpu()), b: await b.evaluate(() => window.__skyline.perf.gpu()) };
      if (key !== 'custom') expect(await b.evaluate(() => window.__skyline.quality.level), 'the level asked for').toBe(key.split('-')[1]);
      for (const scene of scenes) {
        await stage(a, scene);
        await stage(b, scene);
        const ratios = [], am = [], bm = [];
        let methods;
        for (let i = 0; i < ROUNDS; i++) {
          // alternate which goes first, so a clock ramp or a neighbour's burst does not favour one side
          const first = i % 2 ? b : a, second = i % 2 ? a : b;
          const r1 = await time(first), r2 = await time(second);
          const ra = i % 2 ? r2 : r1, rb = i % 2 ? r1 : r2;
          am.push(ra.med); bm.push(rb.med); ratios.push(rb.med / ra.med);
          methods = [ra.method, rb.method];
        }
        results[key][sceneName(scene)] = { ratio: round(median(ratios), 3), aMs: round(median(am), 2), bMs: round(median(bm), 2),
          ratios: ratios.map((r) => round(r, 3)), methods };
      }
      expect([...a.errors, ...b.errors], 'page errors').toEqual([]);
      await a.close(); await b.close();
      testInfo.annotations.push({ type: 'backends', description: JSON.stringify(backends) });
    });
  }

  test(`A/B overall ${key}`, async ({}, testInfo) => {
    const res = results[key], names = Object.keys(res), gate = gateOf(key);
    expect(names.length, 'run the whole file: the per-city tests fill the table').toBeGreaterThan(0);
    const overall = Math.exp(names.reduce((s, n) => s + Math.log(res[n].ratio), 0) / names.length);
    const worst = names.reduce((w, n) => (!w || res[n].ratio > res[w].ratio ? n : w), null);
    const report = { config: key, a: A, b: B, rounds: ROUNDS, frames: FRAMES, load: round(os.loadavg()[0], 1), overall: round(overall, 3), gate,
      worst: { scene: worst, ratio: res[worst].ratio }, date: new Date().toISOString(), scenes: res };
    const lines = [`${key}: A = ?${A}   B = ?${B}   ${ROUNDS} pairs of ${FRAMES} frames per scene, load ${report.load}`,
      'scene                      A ms    B ms   B/A (median of pairs)'];
    for (const n of names) lines.push(`${n.padEnd(24)} ${String(res[n].aMs).padStart(6)}  ${String(res[n].bMs).padStart(6)}   ${res[n].ratio}`);
    lines.push(`overall (geometric mean)                   ${report.overall}   gate ${gate.overall}; worst ${worst} ${res[worst].ratio}, gate ${gate.scene}`);
    console.log(lines.join('\n'));
    fs.mkdirSync(testInfo.project.outputDir, { recursive: true });
    const file = path.join(testInfo.project.outputDir, 'perf-ab.json');
    const all = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    fs.writeFileSync(file, `${JSON.stringify({ ...(all && !all.overall ? all : {}), [key]: report }, null, 2)}\n`);
    testInfo.annotations.push({ type: 'ab', description: JSON.stringify(report) });
    expect(overall, `${key}: the new renderer is ${round(overall, 3)}x the classic one overall (limit ${gate.overall})`).toBeLessThanOrEqual(gate.overall);
    for (const n of names) expect(res[n].ratio, `${key}: ${n} at ${res[n].ratio}x (limit ${gate.scene})`).toBeLessThanOrEqual(gate.scene);
  });
}
