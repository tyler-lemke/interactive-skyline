// A timeout counted in time the page answers input, not by the wall clock. A page blocked for seconds (a frame on a
// software rasterizer, the view tiles' redraw after an edit, a slow device) counts each blocked stretch as at most
// `maxStepMs`: by the wall clock the undo toast was gone before such a page answered a click again, and the weather's
// requests were aborted while their answers waited behind a frame (SwiftShader: the archive never loaded).

/**
 * Call `fn` once `ms` of responsive time has passed; returns a function that cancels it. Counted every `tickMs`; a
 * longer gap between ticks counts as `maxStepMs` (two ticks by default). On a responsive page it fires at `ms`,
 * rounded up to a tick.
 */
export function responsiveTimeout(fn, ms, { tickMs = 250, maxStepMs = 2 * tickMs, now = () => performance.now(), timers = globalThis } = {}) {
  let lived = 0, last = now(), id = 0, done = false;
  const step = () => {
    if (done) return;
    const t = now();
    lived += Math.min(Math.max(t - last, 0), maxStepMs);
    last = t;
    if (lived >= ms) { done = true; fn(); } else id = timers.setTimeout(step, Math.min(tickMs, ms - lived));
  };
  id = timers.setTimeout(step, Math.min(tickMs, ms));
  return () => { done = true; timers.clearTimeout(id); };
}
