// The light's steps with the medium stepped (src/weather/medium.js MEDIUM_STEP_MS), over every recorded day of
// weather: writes tests/fixtures/medium-steps.json, which tests/unit/weather/mediumStep.test.js reads.
//   node tools/atmosphere/medium-steps.mjs [--days a,b,...] [--out file]     (about 300 references a day, 75 s)
// Within an hour the weather, and so the medium, is interpolated linearly, and the light is smooth along it: the change
// over 5 minutes, divided by the steps in it, is the step there to about 1 % (Salt Lake City, 22 Feb 2023 at 11:00, the worst
// hour: 5 min 0.1189 EV against 1 min 0.0240 EV, each minute's own step computed). Each hour gets its largest. An hour
// whose estimate passes REFINE_EV has its steps computed one by one instead; a step that one sixth of it carries
// (JUMP_SHARE of its change or more) is a jump in the medium itself, the same at any step size, and is listed apart
// (the deck's cap on the aerosol entering as an interpolated cover crosses DECK_COVER, src/weather/medium.js aerosolTopM).
import fs from 'node:fs';
import { recordedDays, mediaOfDay, lightOf, stepOf, groundOf, ELEVATIONS } from '../../tests/helpers/mediumSteps.js';
import { MEDIUM_STEP_MS } from '../../src/weather/medium.js';

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const days = arg('--days') ? arg('--days').split(',') : recordedDays();
const out = arg('--out') || 'tests/fixtures/medium-steps.json';
const SEG = 5, PER = (SEG * 60000) / MEDIUM_STEP_MS; // minutes a segment, steps in it
const REFINE_EV = 0.006, JUMP_SHARE = 0.8, STEP_MIN = MEDIUM_STEP_MS / 60000;
const result = { stepMs: MEDIUM_STEP_MS, segmentMin: SEG, elevations: ELEVATIONS, days: {} };
for (const day of days) {
  const t0 = performance.now();
  const minutes = Array.from({ length: 24 * 60 / SEG + 1 }, (_, i) => Math.min(i * SEG, 24 * 60 - 1));
  const L = (await mediaOfDay(day, minutes)).map((m) => lightOf(m, groundOf(day)));
  const hours = [];
  for (let h = 0; h < 24; h++) {
    let ev = 0, lux = 0, minute = h * 60;
    for (let k = h * (60 / SEG); k < (h + 1) * (60 / SEG); k++) {
      const st = stepOf(L[k], L[k + 1]), span = (minutes[k + 1] - minutes[k]) / SEG;
      const e = st.ev / (PER * span);
      if (e > ev) { ev = e; minute = minutes[k]; }
      lux = Math.max(lux, st.lux / (PER * span));
    }
    hours.push({ ev: +ev.toFixed(5), lux: +lux.toFixed(5), minute });
  }
  // the hours near the limit, step by step
  const jumps = [];
  for (let h = 0; h < 24; h++) {
    if (hours[h].ev <= REFINE_EV) continue;
    const at = Array.from({ length: 60 / STEP_MIN + 1 }, (_, i) => Math.min(h * 60 + i * STEP_MIN, 24 * 60 - 1));
    const M = await mediaOfDay(day, at), S = M.map((m) => lightOf(m, groundOf(day)));
    let ev = 0, lux = 0, minute = h * 60;
    for (let i = 0; i + 1 < S.length; i++) {
      const st = stepOf(S[i], S[i + 1]);
      if (st.ev > REFINE_EV) {
        // in sixths: one carrying most of the change is a jump in the medium
        const sub = Array.from({ length: 7 }, (_, k) => at[i] + (k * STEP_MIN) / 6);
        const P = (await mediaOfDay(day, sub)).map((m) => lightOf(m, groundOf(day)));
        const parts = P.slice(1).map((x, k) => stepOf(P[k], x).ev);
        if (Math.max(...parts) >= JUMP_SHARE * st.ev) {
          jumps.push({ minute: at[i], ev: +st.ev.toFixed(5), lux: +st.lux.toFixed(5), topM: [Math.round(M[i].aerosolTopM), Math.round(M[i + 1].aerosolTopM)] });
          continue;
        }
      }
      if (st.ev > ev) { ev = st.ev; minute = at[i]; }
      lux = Math.max(lux, st.lux);
    }
    hours[h] = { ev: +ev.toFixed(5), lux: +lux.toFixed(5), minute, exact: true };
  }
  const wh = hours.reduce((w, x, i) => (x.ev > hours[w].ev ? i : w), 0);
  const worst = hours[wh];
  result.days[day] = { hours, jumps, worst };
  console.log(day, `worst ${MEDIUM_STEP_MS / 1000} s step`, worst.ev.toFixed(4), 'EV at minute', worst.minute, worst.exact ? '(exact)' : '', 'jumps', JSON.stringify(jumps), `(${((performance.now() - t0) / 1000).toFixed(0)} s)`);
}
fs.writeFileSync(out, `${JSON.stringify(result, null, 1)}\n`);
