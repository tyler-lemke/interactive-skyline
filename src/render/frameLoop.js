// The frame loop: render on demand, in four tiers (plan 01, section 5.5; task T1.9).
//
//   idle        render only after invalidate(): exactly the app before phase 1
//   ambient     twice a second (the clock running at up to 60x)
//   animated    30 times a second
//   continuous  every animation frame (scrubbing, a clock faster than 60x, a journey playing)
//
// Each registered subsystem may vote through demand(); the loop takes the highest vote. On a rendered frame the
// subsystems' update(frame) run in their `order` (0 clock, 10 timeline, 40 env, 50 shadows), then render().
// `before(now)` still runs on every animation frame, as it always has, because the camera's damping and the
// fly-to animation must see every frame to know whether they moved (they invalidate when they do). The fountain,
// LED and wheel tick in attractions.js keeps asking for frames through invalidate() until integration v7.
const TIERS = ['idle', 'ambient', 'animated', 'continuous'];
const INTERVAL = { idle: Infinity, ambient: 500, animated: 1000 / 30, continuous: 0 };
const SLACK_MS = 2; // whole 60 Hz ticks: a frame due at 33.3 ms runs on the tick at 33.3, not the one after

/** A clock's vote: paused -> idle; up to 60x -> ambient; faster -> continuous (section 5.5). */
export function clockDemand(clock) {
  if (!clock.playing && !clock.live) return 'idle';
  return Math.abs(clock.rate) > 60 ? 'continuous' : 'ambient';
}

/**
 * @param {{ raf?: (fn: (now: number) => void) => unknown, now?: () => number, hidden?: () => boolean }} [o]
 *   injected in tests; the browser's requestAnimationFrame, performance.now and document.hidden by default.
 */
export function createFrameLoop({
  raf = (fn) => requestAnimationFrame(fn),
  now = () => performance.now(),
  hidden = () => typeof document !== 'undefined' && document.hidden,
} = {}) {
  let dirty = true, running = false, lastRender = -Infinity, frameNo = 0, recording = null;
  // when the tier's next frame is due: a steady cadence (500 ms, 33 ms) that a late animation frame does not push
  // back, so twice a second stays twice a second when frames arrive irregularly
  let nextDue = -Infinity;
  const subsystems = []; // { sub, order, seq }
  let seq = 0;
  const settlers = [];
  const pendings = []; // () => boolean: work that waits on a timer before it asks for its frame

  function vote() {
    let best = 0;
    for (const { sub } of subsystems) {
      if (!sub.demand) continue;
      const i = TIERS.indexOf(sub.demand());
      if (i > best) best = i;
    }
    return TIERS[best];
  }

  const loop = {
    /** Frames rendered since the page loaded; the performance tests read it. */
    frames: 0,
    /** The tier the last animation frame ran at. */
    tier: 'idle',
    invalidate: () => {
      dirty = true;
      if (recording) recording.invalidations.push({ at: now(), stack: String(new Error().stack).split('\n').slice(2, 7).map((l) => l.trim()) });
    },
    clockDemand,
    /**
     * Diagnostics: record(true) starts keeping who invalidates (their stacks) and, for each rendered frame, why it
     * rendered (invalidated, or due at its tier, with each subsystem's vote, and `parts`: the milliseconds of each
     * subsystem's update by its order and of the render); record(false) stops and returns them.
     */
    record(on) {
      if (on) { recording = { invalidations: [], frames: [] }; return recording; }
      const r = recording; recording = null; return r;
    },
    /**
     * Register per-frame work: { update?(frame), demand?() }. `order` places it in the frame (section 5.5;
     * 20 to 29 are reserved for modes). Returns a function that removes it.
     */
    add(sub, order = 50) {
      const entry = { sub, order, seq: seq++ };
      subsystems.push(entry);
      subsystems.sort((a, b) => a.order - b.order || a.seq - b.seq);
      return () => {
        const i = subsystems.indexOf(entry);
        if (i >= 0) subsystems.splice(i, 1);
      };
    },
    /** Resolves when nothing is pending: no frame asked for, no work waiting on a timer, and the tier back at idle. */
    settle() {
      return new Promise((resolve) => settlers.push(resolve));
    },
    /**
     * Work that waits on a timer before it asks for its frame (the view tiles, drawn again 400 ms after a seek or an
     * edit): `fn()` is true while it waits. settle() waits with it, so "settled" means that frame has been drawn too;
     * the tiers do not, so nothing is drawn while it waits. Returns a function that removes it.
     */
    pending(fn) {
      pendings.push(fn);
      return () => { const i = pendings.indexOf(fn); if (i >= 0) pendings.splice(i, 1); };
    },
    /** True while any registered wait but those in `except` is waiting (the view cards hold their round for the others). */
    waiting(except = []) { return pendings.some((fn) => !except.includes(fn) && fn()); },
    /**
     * Start drawing. `before(now)` runs every animation frame; `render(now)` only on frames the tiers or an
     * invalidate() ask for. (`renderer` is kept for the old signature; the loop drives itself.)
     */
    start(renderer, { before, render }) {
      if (running) return;
      running = true;
      const frame = (t) => {
        raf(frame);
        const nowMs = t ?? now();
        if (hidden()) { lastRender = Math.max(lastRender, nowMs - 250); return; } // no catch-up burst on return
        before(nowMs);
        const previous = loop.tier;
        const tier = loop.tier = vote();
        const interval = INTERVAL[tier];
        if (tier !== previous) nextDue = lastRender + interval;
        const due = interval === 0 || (Number.isFinite(interval) && nowMs >= nextDue - SLACK_MS);
        if (!dirty && !due) {
          if (tier === 'idle' && settlers.length && !pendings.some((fn) => fn())) settlers.splice(0).forEach((fn) => fn());
          return;
        }
        if (recording) {
          recording.frames.push({ at: nowMs, tier, dirty, due, votes: subsystems.filter(({ sub }) => sub.demand).map(({ sub, order }) => `${order}:${sub.demand()}`).filter((v) => !v.endsWith(':idle')) });
        }
        dirty = false;
        if (Number.isFinite(interval) && interval > 0) nextDue = nowMs - nextDue > interval ? nowMs + interval : nextDue + interval;
        // wall time since the last rendered frame; after an idle stretch (the clock was paused) only one frame's
        // worth, so a clock that starts playing does not jump by the time it stood still
        const dtWallMs = Number.isFinite(lastRender) ? Math.min(nowMs - lastRender, previous === 'idle' ? 1000 / 60 : 1000) : 0;
        lastRender = nowMs;
        const info = { nowMs, dtWallMs, frame: frameNo++ };
        if (recording) {
          // and where the frame's time went: each subsystem's update by its order, then the render (milliseconds)
          const parts = {}, mark = () => (typeof performance !== 'undefined' ? performance.now() : now());
          for (const { sub, order } of subsystems) {
            if (!sub.update) continue;
            const t0 = mark(); sub.update(info); const ms = mark() - t0;
            if (ms >= 0.05) parts[order] = +((parts[order] || 0) + ms).toFixed(2);
          }
          const t0 = mark(); render(nowMs); parts.render = +(mark() - t0).toFixed(2);
          recording.frames[recording.frames.length - 1].parts = parts;
        } else {
          for (const { sub } of subsystems) if (sub.update) sub.update(info);
          render(nowMs);
        }
        loop.frames++;
      };
      raf(frame);
    },
  };
  return loop;
}
