// Transient messages in the dock: the undo toast, and the first-visit hint.
const HINTED = 'slc-skyline-hinted';

/** How long the undo toast stays, in time the page answers input, and how often that time is counted. */
export const TOAST_MS = 7000, TOAST_TICK_MS = 250;

/**
 * The toast's lifetime counted in responsive time: a stretch the page spent blocked (seconds-long frames on a software
 * rasterizer, the view tiles' redraw after an edit) counts as two ticks at most. By the wall clock the toast was gone
 * before such a page answered a click again, and its Undo could not be reached (interactions.spec.js on SwiftShader).
 */
export function toastClock(lifeMs = TOAST_MS, tickMs = TOAST_TICK_MS) {
  let lived = 0, last = 0;
  return {
    start(nowMs) { lived = 0; last = nowMs; },
    /** True once the toast has lived its time. */
    tick(nowMs) { lived += Math.min(Math.max(nowMs - last, 0), 2 * tickMs); last = nowMs; return lived >= lifeMs; },
    get lived() { return lived; },
  };
}

export function initToast(app) {
  const toast = document.getElementById('toast');
  const hint = document.getElementById('hint');
  let toastTimer = 0;
  const life = toastClock();
  const step = () => { toastTimer = life.tick(performance.now()) ? (hideToast(), 0) : setTimeout(step, TOAST_TICK_MS); };
  function showToast(text, undoable) {
    toast.querySelector('span').textContent = text;
    toast.querySelector('button').hidden = !undoable;
    toast.hidden = false;
    clearTimeout(toastTimer);
    life.start(performance.now());
    toastTimer = setTimeout(step, TOAST_TICK_MS);
  }
  function hideToast() { toast.hidden = true; clearTimeout(toastTimer); }
  toast.querySelector('button').addEventListener('click', () => app.undo());

  // the hint stays until the visitor has selected a building once, on any visit
  function dismissHint() {
    if (hint.hidden) return;
    hint.hidden = true;
    try { localStorage.setItem(HINTED, '1'); } catch { /* private window: the hint returns next visit */ }
  }
  Object.assign(app, { showToast, hideToast, dismissHint });
}

/** Show the hint unless this visitor has already used the app. Called once the rest of the interface is set up. */
export function initHint(app) {
  const hint = document.getElementById('hint');
  hint.querySelector('.x').addEventListener('click', app.dismissHint);
  try { hint.hidden = !!localStorage.getItem(HINTED); } catch { hint.hidden = false; }
}
