// The night reads as night (the stability pass, plan 01; restated in phase 4's third pass, decision 68). Each of the
// five night scenes of the goldens, on the goldens' crop (x 0..1180, y 60..660, clear of the controls), drawn by the
// shipped look, with the classic renderer (?renderer=legacy) drawn in the same run for the log. The ranges against the
// classic were written when the classic was the only reference; a night with a visible sky glow (the dark end,
// src/render/darkEnd.js) cannot keep the classic's share of black pixels, nor its mean, so those two are now absolute
// limits on the frame itself, and the classic's numbers stay in the log:
//   - the median code of the frame at most 44 in every night scene (the night is dark: Las Vegas' aerial view, mostly
//     the lit valley's ground, reads 40 with the dark end and without it; the others 19 to 36);
//   - at most 2 % of the pixels at or above code 250 in luma (lit windows and signs are not blown; none measured);
//   - over the Strip (Las Vegas' east and Strat views) the sky 10 degrees above the city between 8 and 24 (a visible
//     dark glow, not black, not a fog; 11 and 12 measured), and the highest sky sampled darker than the sky 3 degrees
//     up (the dome over the city);
//   - the zenith at a dark site (40 km west of the Strip) at most 4.
// Kept against the classic, where the shipped look holds them as a matter of tone: the mean at least 0.8 times the
// classic one (0.6 for the east view, mostly sky the classic painted navy), the share brighter than 0.85 at most the
// classic share plus 1.5 points, and in the Strat view the mean saturation at least 0.8 times the classic one (the
// signs and the Sphere stay coloured). Parity specs stay as they are; this checks the shipped look's tone, not its pixels.
import { test, expect } from '@playwright/test';
import { boot, stage } from '../helpers/app.js';

test.describe.configure({ timeout: 1_800_000 });

const SCENES = [['lv', 'aerial'], ['lv', 'east'], ['lv', 'strat'], ['slc', 'aerial'], ['slc', 'ensign']];
const CROP = { x: 0, y: 60, w: 1180, h: 600 };

/**
 * Statistics of a PNG on the crop, worked out in the page (no image library in Node here), and the median luma code of
 * 9 x 9 pixels at each of `at` (page pixels).
 */
const stats = (page, png, at = []) => page.evaluate(async ({ b64, at, CROP }) => {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const full = new OffscreenCanvas(bmp.width, bmp.height).getContext('2d');
  full.drawImage(bmp, 0, 0);
  const px = full.getImageData(CROP.x, CROP.y, CROP.w, CROP.h).data;
  let sum = 0, bright = 0, dark = 0, sat = 0, blown = 0;
  const hist = new Uint32Array(256);
  for (let i = 0; i < px.length; i += 4) {
    const r = px[i] / 255, gg = px[i + 1] / 255, b = px[i + 2] / 255;
    const l = 0.2126 * r + 0.7152 * gg + 0.0722 * b, mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
    sum += l; if (l > 0.85) bright++; if (l < 0.08) dark++;
    sat += mx > 1e-4 ? (mx - mn) / mx : 0;
    const code = Math.round(l * 255);
    hist[code]++; if (code >= 250) blown++;
  }
  const n = px.length / 4;
  let acc = 0, median = 0;
  for (let k = 0; k < 256; k++) { acc += hist[k]; if (acc >= n / 2) { median = k; break; } }
  const patch = ([x, y]) => {
    const d = full.getImageData(x - 4, y - 4, 9, 9).data, v = [];
    for (let i = 0; i < d.length; i += 4) v.push(0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]);
    v.sort((a, b2) => a - b2);
    return Math.round(v[v.length >> 1]);
  };
  return { mean: sum / n, bright: bright / n, dark: dark / n, sat: sat / n, median, blown: blown / n, at: at.map(patch) };
}, { b64: png.toString('base64'), at, CROP });

/** Page pixels of the sky along the camera's heading at elevations `els` (degrees), and of the crop's top sky. */
const skyPoints = (page, els) => page.evaluate(({ els, CROP }) => {
  const s = window.__skyline, cam = s.camera, V = s.three.Vector3;
  const W = s.renderer.domElement.clientWidth, H = s.renderer.domElement.clientHeight;
  const f = new V(); cam.getWorldDirection(f);
  const az = Math.atan2(f.x, -f.z);
  const at = (el) => {
    const e = (el * Math.PI) / 180;
    const p = cam.position.clone().add(new V(Math.sin(az) * Math.cos(e), Math.sin(e), -Math.cos(az) * Math.cos(e)).multiplyScalar(1e5)).project(cam);
    return [Math.round(((p.x + 1) / 2) * W), Math.round(((1 - p.y) / 2) * H)];
  };
  return [...els.map(at), [Math.round(W / 2), CROP.y + 6]];
}, { els, CROP });

for (const [city, view] of SCENES) {
  test(`${city}-${view} at night: the night reads as night`, async ({ browser }) => {
    const strip = city === 'lv' && (view === 'east' || view === 'strat');
    const shot = async (query, sky) => {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await boot(page, city, query);
      await stage(page, { view, look: 'night' });
      const at = sky ? await skyPoints(page, [10, 3]) : [];
      const png = await page.screenshot();
      const s = await stats(page, png, at);
      await page.close();
      return { ...s, points: at };
    };
    const classic = await shot('renderer=legacy', false);
    const shipped = await shot('backend=webgl', strip);
    const r = { classic, shipped, ratio: shipped.mean / classic.mean, darkRatio: shipped.dark / classic.dark };
    console.log(city, view, JSON.stringify(r));
    test.info().annotations.push({ type: 'night-look', description: JSON.stringify(r) });
    expect(shipped.median, 'the median code of the frame').toBeLessThanOrEqual(44);
    expect(shipped.blown, 'the share of pixels at or above code 250').toBeLessThanOrEqual(0.02);
    if (strip) {
      const [sky10, sky3, top] = shipped.at;
      // the highest of the two points above the 3-degree one: the crop's top, or 10 degrees up where that is higher
      const high = shipped.points[0][1] < shipped.points[2][1] ? sky10 : top;
      expect(sky10, 'the sky 10 degrees above the city').toBeGreaterThanOrEqual(8);
      expect(sky10, 'the sky 10 degrees above the city').toBeLessThanOrEqual(24);
      expect(high, 'the highest sky sampled against the sky 3 degrees up').toBeLessThan(sky3);
    }
    expect(r.ratio, 'mean luma against the classic night').toBeGreaterThanOrEqual(view === 'east' ? 0.6 : 0.8);
    expect(shipped.bright, 'share brighter than 0.85').toBeLessThanOrEqual(classic.bright + 0.015);
    if (view === 'strat') expect(shipped.sat, 'mean saturation').toBeGreaterThanOrEqual(0.8 * classic.sat);
  });
}

test('a dark site at night: the zenith 40 km west of the Strip is dark', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await boot(page, 'lv', 'backend=webgl');
  await stage(page, { view: 'aerial', look: 'night' });
  await page.evaluate(async () => {
    const s = window.__skyline, c = s.camera;
    s.cameraLimits.enabled = false; s.controls.enabled = false; s.controls.update = () => false;
    c.position.set(-40000, 1500, 0); c.up.set(0, 0, -1); c.lookAt(-40000, 101500, 0); c.updateMatrixWorld(true);
    s.invalidate();
    await new Promise((d) => requestAnimationFrame(() => requestAnimationFrame(d)));
    await s.night.ready();
    await s.loop.settle();
  });
  const png = await page.screenshot();
  const s = await stats(page, png, [[640, 400]]);
  const readout = await page.evaluate(() => window.__skyline.night.readout());
  test.info().annotations.push({ type: 'dark-site', description: JSON.stringify({ zenith: s.at[0], median: s.median, zenithMag: readout.magArcsec2 }) });
  expect(s.at[0], 'the zenith code at the dark site').toBeLessThanOrEqual(4);
});
