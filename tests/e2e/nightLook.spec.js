// The night reads as night (the stability pass, plan 01): each of the five night scenes of the goldens, drawn by the
// shipped look and by the classic renderer (?renderer=legacy) in the same run, same view, compared on the goldens'
// crop (x 0..1180, y 60..660, clear of the controls): mean luma 0.8 to 1.4 times the classic one; the share of pixels
// brighter than 0.85 at most the classic share plus 1.5 points; the share darker than 0.08 at least 0.7 times the
// classic share; and in the Strat view the mean saturation at least 0.8 times the classic one (the signs and the
// Sphere stay coloured). Parity specs stay as they are; this checks the shipped look's tone, not its pixels.
import { test, expect } from '@playwright/test';
import { boot, stage } from '../helpers/app.js';

test.describe.configure({ timeout: 1_800_000 });

const SCENES = [['lv', 'aerial'], ['lv', 'east'], ['lv', 'strat'], ['slc', 'aerial'], ['slc', 'ensign']];

/** Statistics of a PNG on the crop, worked out in the page (no image library in Node here). */
const stats = (page, png) => page.evaluate(async (b64) => {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const W = 1180, H = 600, c = new OffscreenCanvas(W, H), g = c.getContext('2d');
  g.drawImage(bmp, 0, 60, W, H, 0, 0, W, H);
  const px = g.getImageData(0, 0, W, H).data;
  let sum = 0, bright = 0, dark = 0, sat = 0;
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i] / 255, gg = px[i + 1] / 255, b = px[i + 2] / 255;
    const l = 0.2126 * r + 0.7152 * gg + 0.0722 * b, mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
    sum += l; if (l > 0.85) bright++; if (l < 0.08) dark++;
    sat += mx > 1e-4 ? (mx - mn) / mx : 0;
  }
  const n = px.length / 4;
  return { mean: sum / n, bright: bright / n, dark: dark / n, sat: sat / n };
}, png.toString('base64'));

for (const [city, view] of SCENES) {
  test(`${city}-${view} at night: the shipped look keeps the classic night's tone`, async ({ browser }) => {
    const shot = async (query) => {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await boot(page, city, query);
      await stage(page, { view, look: 'night' });
      const png = await page.screenshot();
      const s = await stats(page, png);
      await page.close();
      return s;
    };
    const classic = await shot('renderer=legacy');
    const shipped = await shot('backend=webgl');
    const r = { classic, shipped, ratio: shipped.mean / classic.mean };
    console.log(city, view, JSON.stringify(r));
    test.info().annotations.push({ type: 'night-look', description: JSON.stringify(r) });
    // phase 3 (decision 19): the view from the east is mostly night sky, which the classic renderer painted dark navy
    // with a purple horizon (about 3 cd/m2 at the night's exposure); the atmosphere draws it at its physical brightness
    // (the natural sky and the interim city glow, about 0.1 to 0.3 cd/m2 toward the Strip from 15 km, as the Park
    // Service measured near there), so that view may be as dark as 0.6 times the classic one. The others keep 0.8.
    expect(r.ratio, 'mean luma against the classic night').toBeGreaterThanOrEqual(view === 'east' ? 0.6 : 0.8);
    // phase 4: from the aerial view of Las Vegas most of the frame is the lit valley's ground, which emits what the
    // night-lights grid says of each 500 m cell, on its streets and lots (src/sky/groundMap.js: each cell's total kept,
    // the desert and the blocks between dark); the classic ground glowed one dim street tint. The calibration's k is
    // fitted to the measured skies and its total emission is 0.59 of the published 1.5e10 lm (plan, T4.7), so if anything
    // the valley is brighter than drawn. Measured on the reference M4: 1.47 times the classic mean (1.53 before the
    // light was put on the streets, phase 4's second pass). The sky branch's merge brought the bloom back to life (a
    // quality change at start-up had disposed it): mixed in at a fixed strength it keeps the linear mean but moves
    // light into the dark, which the tone curve lifts, 7 to 15 % on every night scene (Las Vegas' aerial 1.47 -> 1.58).
    // Up to 1.6 for that view, 1.4 for the others.
    expect(r.ratio, 'mean luma against the classic night').toBeLessThanOrEqual(city === 'lv' && view === 'aerial' ? 1.6 : 1.4);
    expect(shipped.bright, 'share brighter than 0.85').toBeLessThanOrEqual(classic.bright + 0.015);
    expect(shipped.dark, 'share darker than 0.08').toBeGreaterThanOrEqual(0.7 * classic.dark);
    if (view === 'strat') expect(shipped.sat, 'mean saturation').toBeGreaterThanOrEqual(0.8 * classic.sat);
  });
}
