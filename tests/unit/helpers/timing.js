// Wall-clock budgets in the unit suite. A budget in milliseconds is written on one machine (a quiet Apple M4) and the
// suite runs wherever it runs, often beside browsers and other suites: the fastest of twelve runs of a 4 ms job was
// 8.7 ms against its 8 at a load of 30 with the swap full (27 November 2026), which says nothing about the code.
// slowdown() measures how much slower this process is right now than that machine, on a fixed piece of work of the
// same kind as what the budgets time (arithmetic, typed arrays, short-lived objects, a sort); a budget is multiplied
// by it. On the reference machine at rest it is 1, so the budgets are what they were.

/** The reference work's fastest time on the machine the budgets were written on (Apple M4, at rest), milliseconds. */
export const REFERENCE_MS = 2.55;

function work() {
  const n = 20000, xs = new Float32Array(n), list = [];
  let a = 0;
  for (let i = 0; i < n; i++) { xs[i] = Math.sin(i * 0.37) * 1000; a += Math.sqrt(i + 1) * Math.cos(i * 1e-3); }
  for (let i = 0; i < n; i += 4) list.push({ x: xs[i], y: xs[i + 1], k: (i * 2654435761) % 1013 });
  list.sort((p, q) => p.k - q.k || p.x - q.x);
  for (let i = 0; i < list.length; i++) a += Math.hypot(list[i].x, list[i].y);
  return a;
}

/** How many times slower this process runs now than the reference machine at rest (never under 1): the fastest of 15. */
export function slowdown() {
  let best = Infinity, sink = 0;
  for (let k = 0; k < 15; k++) { const t = performance.now(); sink += work(); best = Math.min(best, performance.now() - t); }
  if (!Number.isFinite(sink)) throw new Error('timing reference');
  return Math.max(1, best / REFERENCE_MS);
}
