// The checks written for a software rasterizer: what the app does for a visitor with no GPU. With baseline.spec.js
// (the reference pictures, which are recorded on SwiftShader) and bench.spec.js these are the default software project
// (webgl2-software, pnpm test:e2e); every other map spec runs on the GPU, and on SwiftShader only on request
// (software-full). A check that only makes sense there goes in this file.
import { test, expect } from '@playwright/test';
import { boot } from '../helpers/app.js';

test('on a software rasterizer: no more cascades than Low has, whatever the quality', async ({ page }) => {
  await boot(page, 'slc', 'q=high');
  const r = await page.evaluate(() => ({ software: window.__skyline.perf.gpu().software, n: window.__skyline.shadows.debug.cascades().length }));
  test.skip(!r.software, 'a hardware GPU');
  expect(r.n).toBeLessThanOrEqual(2);
});
