// Run first by every timing project (playwright.config.js adds this file to their testMatch; its name keeps it out of
// the functional projects, which match *.spec.js): the page as that project serves it loads the dedicated workers. A
// timing project whose pages could not load them measured a fallback no visitor runs: the sky glow's volume, the
// ground's map and the meshes' BVH on the main thread (the night's eighth pass found it in perf.timing.spec.js, whose
// pages were cross-origin isolated on the document alone).
import { test, expect } from '@playwright/test';
import { boot } from '../helpers/app.js';
import { isolateFor } from '../helpers/isolation.js';

test('the timing project\'s page loads the dedicated workers: the sky glow\'s answers, nothing falls back', async ({ page }, testInfo) => {
  test.setTimeout(900_000); // a boot and a night on a software rasterizer
  const problems = [];
  page.on('console', (m) => { if (/worker failed|bake failed|computing on the main thread/i.test(m.text())) problems.push(`console: ${m.text().slice(0, 160)}`); });
  page.on('pageerror', (e) => { if (/worker/i.test(String(e))) problems.push(`pageerror: ${String(e).slice(0, 160)}`); });
  const isolated = await isolateFor(page, testInfo);
  await boot(page, 'lv', 'nobench=1&q=high');
  const r = await page.evaluate(async () => {
    const s = window.__skyline;
    s.attractions.freeze(47);
    s.setSetting('night', true);
    s.env.freeze({ time: '2026-07-14T22:00:00-07:00', weather: 'clear', seed: 1 });
    await s.night.ready(); await s.loop.settle();
    const st = s.night.skyglow.stats;
    return { crossOriginIsolated, glowResults: st.results, glowMs: st.ms, mapLanded: !!s.night.city.mapLanded };
  });
  test.info().annotations.push({ type: 'workers', description: JSON.stringify({ project: testInfo.project.name, isolated, ...r, problems }) });
  expect(r.crossOriginIsolated, 'isolated as the project serves its pages').toBe(isolated);
  expect(problems, 'a worker that failed to load, or work that fell back to the main thread').toEqual([]);
  expect(r.glowResults, 'the sky glow\'s worker answered').toBeGreaterThan(0);
  expect(r.mapLanded, 'the ground\'s map was baked (in its worker)').toBe(true);
});
