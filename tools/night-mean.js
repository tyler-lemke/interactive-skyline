// (for tools/night-probe.mjs) the mean sRGB luma of a fresh capture on the nightLook crop
window.__nightMean = async (s) => {
  s.invalidate();
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const blob = await s.capture();
  const bmp = await createImageBitmap(blob);
  const W = 1180, H = 600, c = new OffscreenCanvas(W, H), g = c.getContext('2d');
  g.drawImage(bmp, 0, 60, W, H, 0, 0, W, H);
  const d = g.getImageData(0, 0, W, H).data;
  let m = 0;
  for (let i = 0; i < d.length; i += 4) m += (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
  return m / (d.length / 4);
};
