// Transient messages in the dock: the undo toast, and the first-visit hint.
import { responsiveTimeout } from '../core/responsive.js';

const HINTED = 'slc-skyline-hinted';

/** How long the undo toast stays, in time the page answers input (src/core/responsive.js): on a software rasterizer
 * the hide's frame and the view tiles' redraw block the page for longer than this, and by the wall clock the toast was
 * gone before the page answered a click again (interactions.spec.js on SwiftShader). */
export const TOAST_MS = 7000;

export function initToast(app) {
  const toast = document.getElementById('toast');
  const hint = document.getElementById('hint');
  let cancelToast = () => {};
  function showToast(text, undoable) {
    toast.querySelector('span').textContent = text;
    toast.querySelector('button').hidden = !undoable;
    toast.hidden = false;
    cancelToast();
    cancelToast = responsiveTimeout(hideToast, TOAST_MS);
  }
  function hideToast() { toast.hidden = true; cancelToast(); }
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
