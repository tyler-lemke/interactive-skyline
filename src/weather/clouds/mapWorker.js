// The cloud field's weather maps, made off the main thread (about a quarter of a second of work; plan 01, task T6.1):
// postMessage({ seed, N }) -> { seed, N, A, B, quantiles: { A, B }, ms }, the arrays transferred.
import { weatherMaps } from '../cloudField.js';
import { detailNoise3D } from './noise.js';

self.onmessage = (e) => {
  const { seed, N, detail = 0 } = e.data;
  if (detail) {
    // the Ultra renderer's 3D detail noise, on its own
    const d = detailNoise3D(detail, seed);
    self.postMessage({ seed, detail, data: d }, [d.buffer]);
    return;
  }
  const m = weatherMaps(seed, N);
  // copies: the cache keeps its own, the copies are transferred
  const A = m.A.slice(), B = m.B.slice(), qA = m.quantiles.A.slice(), qB = m.quantiles.B.slice();
  self.postMessage({ seed, N, A, B, quantiles: { A: qA, B: qB }, ms: m.ms }, [A.buffer, B.buffer, qA.buffer, qB.buffer]);
};
