// Bakes the ground's night-emission map off the main thread (src/sky/groundMap.js; plan 01 phase 4's second pass).
//   in   { id, em: { x0, y0, step, nx, ny, street, rest }, box: [x0, y0, size], n, photo: { bitmap, rect: [x0, y0, w, h] }
//          | null, lamps: { x, y, lumens } | null }
//   out  { id, n, box, data: Uint16Array (n * n * 2 half floats: street, rest), ms }
import { bakeGroundMap } from './groundMap.js';

const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
function toHalf(v) {
  f32[0] = v;
  const x = u32[0], s = (x >>> 16) & 0x8000;
  let e = ((x >>> 23) & 0xff) - 127 + 15, m = x & 0x7fffff;
  if (e >= 31) return s | 0x7bff;
  if (e <= 0) { if (e < -10) return s; m = (m | 0x800000) >> (1 - e); return s | ((m + 0x1000) >> 13); }
  return s | (e << 10) | ((m + 0x1000) >> 13);
}

/** The photo over the box, n x n RGBA (row 0 north), or null. */
function photoPixels(photo, box, n) {
  if (!photo || typeof OffscreenCanvas === 'undefined') return null;
  const [bx, by, size] = box, [px, py, pw, ph] = photo.rect;
  const W = photo.bitmap.width, H = photo.bitmap.height;
  const c = new OffscreenCanvas(n, n), g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  // the box in the photo's pixels (its top row is north: y = py + ph)
  const sx = ((bx - px) / pw) * W, sy = ((py + ph - (by + size)) / ph) * H, sw = (size / pw) * W, sh = (size / ph) * H;
  g.drawImage(photo.bitmap, sx, sy, sw, sh, 0, 0, n, n);
  return { data: g.getImageData(0, 0, n, n).data };
}

self.onmessage = (ev) => {
  const { id, em, box, n, photo, lamps } = ev.data;
  const t0 = performance.now();
  const map = bakeGroundMap({ em, box, n, photo: photoPixels(photo, box, n), lamps });
  const data = new Uint16Array(map.length);
  for (let i = 0; i < map.length; i++) data[i] = toHalf(map[i]);
  if (photo && photo.bitmap.close) photo.bitmap.close();
  self.postMessage({ id, n, box, data, ms: performance.now() - t0 }, [data.buffer]);
};
