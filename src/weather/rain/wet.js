// The wetness field's uniforms from the storms' CPU state (plan 01, section 7.11; task T7.3): the weather chunk's half of
// src/weather/rain/wetNodes.js. Each frame, if the camera has moved a sixteenth of the grid or the clock half a minute
// (the water changes over minutes), the grid about the camera is filled from storms.wetness.at(t, point) (exact after any
// scrub: wetness.js integrates the history in five-minute bins, cached per place), and `on` set while any point is wet.
// The sky a wet surface mirrors: the sky's light under the clouds as the look has it (its illuminance over pi: a uniform
// sky's radiance), in its colour.
import { W, WET_GRID, WET_SPAN_M } from './wetNodes.js';

export const WET_REFRESH_MS = 30000;

export function createWetUpdater(app, storms) {
  const { env } = app;
  const last = { t: NaN, x: NaN, z: NaN, version: 0 };
  let version = 0;
  const cell = WET_SPAN_M / (WET_GRID - 1);
  return {
    /** The weather changed (storms.reset): the next frame fills the grid again. */
    invalidate() { version++; },
    update() {
      const s = env.state;
      if (!s || env.mode !== 'clock') { W.on.value = 0; return; }
      const cam = app.camera.position;
      // the sky mirrored
      const L = app.look && app.look.current && app.look.current.light;
      if (L && L.skyRgb) {
        const [r, g, b] = L.skyRgb, Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const k = Y > 0 ? (L.skyLux || Y) / Math.PI / Y : 0;
        W.sky.value.setRGB(r * k, g * k, b * k);
      }
      const moved = Math.hypot(cam.x - last.x, cam.z - last.z);
      if (!(moved > WET_SPAN_M / 16) && Math.abs(s.timeMs - last.t) < WET_REFRESH_MS && last.version === version) return;
      last.t = s.timeMs; last.x = cam.x; last.z = cam.z; last.version = version;
      // the grid's first point on the cell lattice, so a small move does not shift every point
      const ox = Math.round((cam.x - WET_SPAN_M / 2) / cell) * cell, oz = Math.round((cam.z - WET_SPAN_M / 2) / cell) * cell;
      W.origin.value.set(ox, oz);
      let any = false;
      const arr = W.grid.array;
      for (let j = 0; j < WET_GRID; j++) for (let i = 0; i < WET_GRID; i++) {
        const w = storms.wetness.at(s.timeMs, { x: ox + i * cell, y: 0, z: oz + j * cell });
        arr[j * WET_GRID + i].set(w.film, w.puddles);
        if (w.film > 1e-3 || w.puddles > 1e-3) any = true;
      }
      W.on.value = any ? 1 : 0;
    },
  };
}
