// The lights-out slider and the night's readout, the last rows of #sky (plan 01, sections 4.2 and 4.4; task T4.8).
//   City lights  one factor, 0 to 100 %, on every artificial light (env.setCityFactor): windows, signs, the ground's
//                emission, the beam, the drive plan's lights, and so the sky glow, which is computed from them. "Real" at
//                100 %; double-click resets it; not saved (a reload is always honest). Dragging it is a multiply: no
//                volume is rebuilt and no shader compiled, and the exposure follows the light continuously.
//   readout      the zenith's brightness at the camera in mag/arcsec2 (with "about"), the Bortle class derived from the
//                limiting magnitude, the catalogue's stars above the horizon brighter than the limit behind each, and
//                "Milky Way visible" once its criterion is met (src/sky/visibility.js). Recomputed as the slider moves
//                and while the popover is open, at most four times a second.
// And the toast's sky-glow change when a building is hidden or shown (decision 8): glowToastText.
import { glowToastText } from '../sky/glowToast.js';

export function initNightRows(app) {
  const night = app.nightSky;
  const form = document.getElementById('sky');
  const slider = document.getElementById('sky-lights'), out = document.getElementById('sky-lights-out'), readout = document.getElementById('sky-readout');
  if (!slider) return;
  const rows = form.querySelector('.sky-night');
  if (!night) { rows.hidden = true; return; } // the classic renderer has no honest night
  const label = (v) => (v >= 100 ? 'Real' : `${v} %`);
  const set = (v) => {
    slider.value = String(v);
    out.value = label(v);
    app.env.setCityFactor(v / 100);
    app.invalidate();
    schedule();
  };
  slider.addEventListener('input', () => set(Number(slider.value)));

  // twinkle (T4.10): the visitor's switch, saved with the settings; off, and the switch with it, whenever the system
  // asks for reduced motion
  const twinkle = document.getElementById('sky-twinkle');
  if (twinkle) {
    const reduced = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
    const show = () => {
      const r = !!(reduced && reduced.matches);
      twinkle.disabled = r;
      twinkle.checked = !r && app.settings.twinkle !== false;
      twinkle.parentElement.title = r ? 'Off: this device asks for reduced motion' : '';
    };
    twinkle.addEventListener('change', () => { app.setSetting('twinkle', twinkle.checked); app.invalidate(); });
    if (reduced && reduced.addEventListener) reduced.addEventListener('change', () => { show(); app.invalidate(); });
    show();
  }
  slider.addEventListener('dblclick', () => set(100));
  // another control (a test, freeze) may set the factor: follow it
  app.env.on('lights', (f) => { const v = Math.round(f * 100); if (Number(slider.value) !== v) { slider.value = String(v); out.value = label(v); } schedule(); });

  let last = 0, timer = 0;
  function schedule() {
    if (form.hidden || timer) return;
    const wait = Math.max(0, 250 - (performance.now() - last));
    timer = setTimeout(() => { timer = 0; render(); }, wait);
  }
  function render() {
    last = performance.now();
    const r = night.readout();
    if (!r) { readout.textContent = ''; return; }
    const parts = [`Overhead about ${r.magArcsec2.toFixed(1)} mag/arcsec²`, `Bortle ${r.bortle}`];
    const lines = [parts.join(' · ')];
    lines.push(r.stars > 0 ? `${r.stars.toLocaleString('en-US')} stars visible${r.milkyWay ? ' · Milky Way visible' : ''}` : 'No stars visible');
    readout.textContent = lines.join('\n');
    readout.style.whiteSpace = 'pre-line';
  }
  app.events.on('sky:open', (open) => { if (open) render(); });
  // while open, follow the clock and the camera (the loop's frames), at most four times a second
  app.loop.add({ update: () => { if (!form.hidden) schedule(); } }, 46);

  // the toast's sky-glow change (decision 8): appended to "Hidden: …" and "Shown: …"
  app.glowToast = (entries, hidden) => {
    const f = night.glowShareOf(entries.map((e) => e.data.id));
    return f === null ? '' : glowToastText(hidden ? -f : f);
  };
  Object.assign(app, { renderNightReadout: render });
}
