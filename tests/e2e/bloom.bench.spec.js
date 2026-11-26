// The bloom's cost (plan 01, section 7.3; the phase 3 review after the Fly merge): perf:ab's scenes and method
// (tests/e2e/perf.ab.spec.js: pages side by side, staged alike, timed in alternation as throughput), with three pages
// per city: the classic renderer (A, which has no bloom: src/render/pipeline.js legacyPipeline), the new one as it
// ships (B), and the new one with the bloom off (C, pipeline.configure({ bloom: 0 })). Per scene: B/A and C/A (the
// medians of the rounds' ratios) and the bloom's own time, B - C (the median of the rounds' differences, ms).
//
//   pnpm exec playwright test --project=gpu-ab bloom.bench --workers=1            the WebGL2 backend
//   SKYLINE_BLOOM_B='backend=webgpu&nobench=1&q=high' ... bloom.bench ...          the WebGPU backend
//   SKYLINE_AB_ROUNDS (default 6), SKYLINE_AB_SCENES (a subset)
//
// A measurement, not a gate: it prints the table and writes test-results/<project>/bloom-bench.json.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { test, expect } from '@playwright/test';
import { SCENES, CITIES, sceneName, stage } from '../helpers/app.js';
import { median, round } from '../helpers/perf.js';

const A = 'renderer=legacy&nobench=1';
const B = process.env.SKYLINE_BLOOM_B ?? 'backend=webgl&nobench=1&q=high';
const ROUNDS = Number(process.env.SKYLINE_AB_ROUNDS || 6);
const ONLY = process.env.SKYLINE_AB_SCENES ? new Set(process.env.SKYLINE_AB_SCENES.split(',')) : null;
const FRAMES = 60, WARM = 10;

test.describe.configure({ mode: 'serial' });
test.setTimeout(30 * 60_000);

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
const time = (page) => page.evaluate(async ([n, warm]) => (await window.__skyline.perf.throughput(n, warm)).msPerFrame, [FRAMES, WARM]);
const bloomOff = (page) => page.evaluate(() => { const s = window.__skyline; s.pipeline.configure({ bloom: 0 }); s.invalidate(); });

const results = {};
for (const city of CITIES) {
  test(`bloom cost ${city}`, async ({ browser }) => {
    const scenes = SCENES.filter((s) => s.city === city && (!ONLY || ONLY.has(sceneName(s))));
    test.skip(!scenes.length, 'no scene of this city selected');
    const a = await open(browser, city, A), b = await open(browser, city, B), c = await open(browser, city, B);
    for (const scene of scenes) {
      await stage(a, scene); await stage(b, scene); await stage(c, scene);
      await bloomOff(c);
      await stage(c, scene);
      expect(await c.evaluate(() => window.__skyline.pipeline.settings.bloom), 'C has the bloom off').toBe(0);
      expect(await b.evaluate(() => window.__skyline.pipeline.settings.bloom), 'B has the bloom on').toBeGreaterThan(0);
      const ab = [], ac = [], bc = [], ms = { a: [], b: [], c: [] };
      for (let i = 0; i < ROUNDS; i++) {
        // the order turns each round, so a clock ramp or a neighbour's burst favours no page
        const order = [[a, 'a'], [b, 'b'], [c, 'c']];
        for (let k = 0; k < i % 3; k++) order.push(order.shift());
        const t = {};
        for (const [p, k] of order) t[k] = await time(p);
        ms.a.push(t.a); ms.b.push(t.b); ms.c.push(t.c);
        ab.push(t.b / t.a); ac.push(t.c / t.a); bc.push(t.b - t.c);
      }
      const active = await b.evaluate(() => window.__skyline.pipeline.bloomActive ?? true);
      // the bloom's own time on one page: its passes forced on and off in alternation (look.bloomMode; no rebuild either
      // way), the median of the differences; a page against itself, so the machine's noise mostly cancels
      const own = [];
      for (let i = 0; i < 2 * ROUNDS; i++) {
        const t = {};
        for (const mode of i % 2 ? ['never', 'always'] : ['always', 'never']) {
          await b.evaluate((m) => { const s = window.__skyline; s.look.bloomMode = m; s.invalidate(); }, mode);
          t[mode] = await time(b);
        }
        own.push(t.always - t.never);
      }
      await b.evaluate(() => { window.__skyline.look.bloomMode = 'auto'; window.__skyline.invalidate(); });
      results[sceneName(scene)] = { active, on: round(median(ab), 3), off: round(median(ac), 3), bloomMs: round(median(bc), 2), ownMs: round(median(own), 2),
        aMs: round(median(ms.a), 2), bMs: round(median(ms.b), 2), cMs: round(median(ms.c), 2) };
    }
    expect([...a.errors, ...b.errors, ...c.errors], 'page errors').toEqual([]);
    await a.close(); await b.close(); await c.close();
  });
}

test('bloom cost: the table', async ({}, testInfo) => {
  const names = Object.keys(results);
  expect(names.length).toBeGreaterThan(0);
  const geo = (k) => round(Math.exp(names.reduce((s, n) => s + Math.log(results[n][k]), 0) / names.length), 3);
  const report = { a: A, b: B, rounds: ROUNDS, frames: FRAMES, load: round(os.loadavg()[0], 1), overallOn: geo('on'), overallOff: geo('off'),
    date: new Date().toISOString(), scenes: results };
  const lines = [`A = ?${A} (no bloom)   B = ?${B}   C = B with the bloom off   ${ROUNDS} rounds of ${FRAMES} frames, load ${report.load}`,
    'scene                    A ms    B ms    C ms   B/A on  C/A off  B-C ms  own ms  B\'s bloom'];
  for (const n of names) {
    const r = results[n];
    lines.push(`${n.padEnd(22)} ${String(r.aMs).padStart(6)}  ${String(r.bMs).padStart(6)}  ${String(r.cMs).padStart(6)}   ${String(r.on).padStart(6)}  ${String(r.off).padStart(6)}   ${String(r.bloomMs).padStart(5)}   ${String(r.ownMs).padStart(5)}   ${r.active ? 'runs' : 'skipped'}`);
  }
  lines.push(`overall (geometric mean)                       ${report.overallOn}  ${report.overallOff}`);
  console.log(lines.join('\n'));
  fs.mkdirSync(testInfo.project.outputDir, { recursive: true });
  fs.writeFileSync(path.join(testInfo.project.outputDir, 'bloom-bench.json'), `${JSON.stringify(report, null, 2)}\n`);
});
