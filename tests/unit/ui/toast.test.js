// The undo toast's lifetime is counted in time the page answers input (src/ui/toast.js toastClock).
import { describe, it, expect } from 'vitest';
import { toastClock, TOAST_MS, TOAST_TICK_MS } from '../../../src/ui/toast.js';

describe('the undo toast lives 7 s of responsive time', () => {
  it('on a responsive page: 7 s by the wall clock', () => {
    const c = toastClock();
    c.start(0);
    let t = 0, done = false;
    while (!done) { t += TOAST_TICK_MS; done = c.tick(t); }
    expect(t).toBe(TOAST_MS);
  });
  it('a page blocked for 10 s right after the toast (a software frame, the tiles\' redraw) still leaves it about 6.5 s', () => {
    const c = toastClock();
    c.start(0);
    expect(c.tick(10_000)).toBe(false); // the timer fires late, once the page is free: two ticks counted
    expect(c.lived).toBe(2 * TOAST_TICK_MS);
    let t = 10_000, done = false;
    while (!done) { t += TOAST_TICK_MS; done = c.tick(t); }
    expect(t - 10_000).toBe(TOAST_MS - 2 * TOAST_TICK_MS);
  });
  it('a new toast starts over', () => {
    const c = toastClock();
    c.start(0); c.tick(5000);
    c.start(6000);
    expect(c.lived).toBe(0);
  });
});
