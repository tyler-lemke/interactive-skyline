// The wetness field's uniforms from the storms' CPU state (plan 01, section 7.11; task T7.3): the weather chunk's half of
// src/weather/rain/wetNodes.js. Each frame, if the camera has moved a sixteenth of the grid or the clock half a minute
// (the water changes over minutes), the grid about the camera is filled from storms.wetness.at(t, point) (exact after any
// scrub: wetness.js integrates the history in five-minute bins, cached per place), and `on` set while any point is wet.
// The sky a wet surface mirrors: the sky just above the horizon as the look's light has it (mirroredSky).
import { W, WET_GRID, WET_SPAN_M } from './wetNodes.js';

export const WET_REFRESH_MS = 30000;
/** The CIE overcast sky's luminance at the horizon over its mean radiance (E / pi): 3/7 of the zenith's 9/7. */
export const OVERCAST_HORIZON = 3 / 7;

/**
 * The sky a wet surface mirrors, rgb cd/m2: what it sees at grazing angles, where its mirror is strong, is the sky just
 * above the horizon (the light's skyHorizonCdM2: 2 to 9 degrees up, averaged over azimuth, under the clouds), never
 * less than the overcast sky's horizon (the Moon's and twilight's light, which skyHorizonCdM2 leaves out). In the colour
 * of the sky's light under the clouds (diffuseRgb), or the clear sky's toward grey as the clouds cover it. (The sky's
 * mean radiance, its illuminance over pi, was twice the
 * horizon's under the rain preset at 13:00: 4,678 against 2,376 cd/m2, and the wet road 12 degrees down read brighter
 * than the sky it mirrored.)
 */
export function mirroredSky(L) {
  // the colour: the sky's light under the clouds where the light has it (diffuseRgb), else the clear sky's toward grey
  // as the clouds cover it
  const [r, g, b] = L.diffuseRgb || L.skyRgb, Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const lum = Math.max(L.skyHorizonCdM2 || 0, (OVERCAST_HORIZON * (L.skyLux || 0)) / Math.PI);
  const grey = L.clouds && !L.diffuseRgb ? Math.min(Math.max(L.clouds.cloudFraction || 0, 0), 1) : 0;
  const c = Y > 0 ? [r / Y, g / Y, b / Y] : [1, 1, 1];
  return c.map((x) => (x + (1 - x) * grey) * lum);
}

/** `variants` (wetVariants.js): started when the weather first has rain or wetness. */
export function createWetUpdater(app, storms, variants = null) {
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
      if (L && L.skyRgb) W.sky.value.setRGB(...mirroredSky(L));
      // the wet variants of the lit materials, at the first rain or wetness (clear means free until then)
      if (variants && (W.on.value > 0.5 || (s.rain && s.rain.rateMmH > 0))) variants.start();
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
      if (variants && any) variants.start();
    },
  };
}
