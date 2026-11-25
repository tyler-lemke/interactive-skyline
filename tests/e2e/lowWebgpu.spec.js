// The Low preset on the WebGPU backend draws a picture (the review of phase 6). Low asks for 2x MSAA, which WebGPU
// does not have (1 or 4 samples): the scene pass's target was invalid and every frame drew nothing, on the base too,
// until src/render/setupQuality.js gave WebGPU 4 samples there. Runs on a real GPU (--project=gpu-functional).
//
// Headless Chromium now and then never presents a WebGPU canvas for a whole browser context (the base app too, seen
// while building phase 6), so a uniform screenshot is retried once in a new context before it counts as a failure; a
// validation error or a sample count WebGPU does not have fails at once.
import { test, expect } from '@playwright/test';

test.describe.configure({ timeout: 300_000 });

async function picture(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/?city=lv&q=low&backend=webgpu');
  await page.waitForFunction(() => window.__skyline && window.__skyline.attractions, null, { timeout: 120_000 });
  await page.waitForFunction(() => getComputedStyle(document.getElementById('loading')).opacity === '0', null, { timeout: 120_000 });
  const info = await page.evaluate(async () => {
    const s = window.__skyline;
    s.invalidate();
    await new Promise((done) => { let k = 4; const step = () => (k-- <= 0 ? done() : requestAnimationFrame(step)); requestAnimationFrame(step); });
    return { backend: s.backend, level: s.quality.level, samples: s.renderer.samples };
  });
  // a band across the horizon: terrain, the city and the sky, never one colour in a picture
  const png = await page.screenshot({ clip: { x: 100, y: 250, width: 1080, height: 300 } });
  await context.close();
  return { info, errors, bytes: png.length };
}

test('Low on the WebGPU backend draws a picture (4 samples, no validation error)', async ({ browser }) => {
  let r = await picture(browser);
  if (r.bytes < 20000 && !r.errors.length) r = await picture(browser); // the headless blank-canvas quirk: once more
  console.log('low webgpu', JSON.stringify({ ...r.info, bytes: r.bytes, errors: r.errors.length }));
  expect(r.info.backend).toBe('webgpu');
  expect(r.info.level).toBe('low');
  expect([1, 4], 'WebGPU has 1 or 4 samples').toContain(r.info.samples);
  expect(r.errors.filter((e) => /GPUValidationError|Invalid/.test(e)), 'no WebGPU validation error').toEqual([]);
  // a uniform band compresses to a few kilobytes; the drawn scene to tens
  expect(r.bytes, 'the frame is a picture, not one colour').toBeGreaterThan(20000);
});
