// The atmosphere's CPU reference built off the main thread (src/sky/atmosphere/cpu.js createAtmosphereCpu): its two
// tables' texels, sent back as transferred Float32Arrays; the main thread wraps them with their lookups. A change of
// medium (a preset, the weather's hour) cost 140 to 370 ms of the main thread here, on nearly every frame of a scrub.
//   in   { id, p: atmosphereParams, opts: { msDirections, msSize } }
//   out  { id, T: Float32Array, ms: Float32Array, ms: elapsed }
import { createAtmosphereCpu } from './cpu.js';

self.onmessage = (ev) => {
  const { id, p, opts } = ev.data;
  const t0 = performance.now();
  const c = createAtmosphereCpu(p, opts);
  const T = c.T.data, ms = c.ms.data;
  self.postMessage({ id, T, ms, elapsed: performance.now() - t0 }, [T.buffer, ms.buffer]);
};
