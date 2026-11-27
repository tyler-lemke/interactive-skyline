// A timeout counted in time the page answers input (src/core/responsive.js): the undo toast and the weather's requests.
import { describe, it, expect } from 'vitest';
import { responsiveTimeout } from '../../../src/core/responsive.js';
import { TOAST_MS } from '../../../src/ui/toast.js';

/** Timers driven by hand: `run(gapMs)` advances the clock by the gap and fires what is due. */
function fakePage() {
  const p = { t: 0, queue: [], fired: [] };
  p.timers = { setTimeout: (fn, ms) => { p.queue.push({ fn, at: p.t + ms }); return p.queue.length; }, clearTimeout: (id) => { if (p.queue[id - 1]) p.queue[id - 1].fn = null; } };
  p.now = () => p.t;
  /** The page answers again after `blockedMs` (0: on time): the next due timer runs then. */
  p.next = (blockedMs = 0) => {
    const due = p.queue.filter((q) => q.fn).sort((a, b) => a.at - b.at)[0];
    if (!due) return false;
    p.t = Math.max(p.t, due.at) + blockedMs;
    const fn = due.fn; due.fn = null; fn();
    return true;
  };
  return p;
}

describe('a timeout counted in responsive time', () => {
  it('on a responsive page: at its time', () => {
    const p = fakePage();
    let at = null;
    responsiveTimeout(() => { at = p.t; }, TOAST_MS, { now: p.now, timers: p.timers });
    while (at === null && p.next()) { /* ticks */ }
    expect(at).toBe(TOAST_MS);
  });
  it('a page blocked for 10 s at once counts it as 500 ms: the toast is still up when the page answers again', () => {
    const p = fakePage();
    let at = null;
    responsiveTimeout(() => { at = p.t; }, TOAST_MS, { now: p.now, timers: p.timers });
    p.next(10_000 - 250); // the first tick runs 10 s after the toast was shown
    expect(at).toBeNull();
    while (at === null && p.next()) { /* ticks */ }
    expect(at - 10_000).toBe(TOAST_MS - 500);
  });
  it('a request waiting behind a 7 s frame is not aborted by it (6 s timeout)', () => {
    const p = fakePage();
    let aborted = false;
    responsiveTimeout(() => { aborted = true; }, 6000, { now: p.now, timers: p.timers });
    p.next(7000);
    expect(aborted).toBe(false);
  });
  it('cancelled, it never fires', () => {
    const p = fakePage();
    let fired = false;
    const cancel = responsiveTimeout(() => { fired = true; }, 1000, { now: p.now, timers: p.timers });
    p.next(); cancel();
    while (p.next()) { /* nothing left */ }
    expect(fired).toBe(false);
  });
});
