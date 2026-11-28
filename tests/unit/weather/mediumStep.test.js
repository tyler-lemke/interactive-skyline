// The medium follows the weather in 20 s steps (src/weather/medium.js MEDIUM_STEP_MS): no step may move the exposure's
// prior more than 0.015 EV on any recorded day. The steps of all sixteen days come from tools/atmosphere/medium-steps.mjs
// (tests/fixtures/medium-steps.json: each hour's largest step, from the light every 5 minutes, and step by step in
// the hours near the limit); this test reads that table and computes its worst step again with the code as it is, so a
// change to the light or the medium that moves the steps fails here until the table is made again.
//
// Jumps are apart: a step that one sixth of it carries is a jump in the medium itself, the same at any step size. The
// known ones are the deck's cap on the aerosol (src/weather/medium.js aerosolTopM: a deck caps the layer once its cover
// reaches DECK_COVER, and the cover is interpolated between hours, so the cap enters at the minute it crosses); they are
// listed here so that a new one fails.
import fs from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { ROOT } from '../../helpers/staticServer.js';
import { recordedDays, mediaOfDay, lightOf, stepOf, groundOf, ELEVATIONS } from '../../helpers/mediumSteps.js';
import { MEDIUM_STEP_MS } from '../../../src/weather/medium.js';

const LIMIT_EV = 0.015;
const STEP_MIN = MEDIUM_STEP_MS / 60000;
const table = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/fixtures/medium-steps.json'), 'utf8'));
/**
 * The jumps in the medium on the recorded days, in the hours the table computes step by step: [day, minute from 00:00
 * UTC] (the deck's cap, see above; a jump in another hour is in that hour's estimate, all under REFINE_EV there).
 */
const KNOWN_JUMPS = [
  ['lv-2024-01-23', 959.6666666666666], // 0.084 EV: the aerosol's top from 947 m to 466 m
  ['slc-2023-02-22', 941.3333333333334], // 0.134 EV: 915 m to 715 m
];

describe('the medium in steps of MEDIUM_STEP_MS', () => {
  it('the table is for this step, these elevations and every recorded day', () => {
    expect(table.stepMs).toBe(MEDIUM_STEP_MS);
    expect(table.elevations).toEqual(ELEVATIONS);
    expect(Object.keys(table.days).sort()).toEqual(recordedDays().sort());
  });

  it(`no step moves the prior more than ${LIMIT_EV} EV, on any hour of the sixteen days (jumps in the medium apart)`, () => {
    const over = [];
    for (const [day, d] of Object.entries(table.days)) d.hours.forEach((h, i) => { if (h.ev > LIMIT_EV) over.push({ day, hour: i, ...h }); });
    expect(over).toEqual([]);
  });

  it('the jumps in the medium are the known ones, each where the deck\'s cap on the aerosol enters or leaves', () => {
    const jumps = Object.entries(table.days).flatMap(([day, d]) => d.jumps.map((j) => ({ day, ...j })));
    expect(jumps.map((j) => [j.day, j.minute])).toEqual(KNOWN_JUMPS);
    for (const j of jumps) expect(j.topM[0]).not.toBe(j.topM[1]);
  });

  it('the worst step and the largest jump, computed again: the table is current', async () => {
    const [day, d] = Object.entries(table.days).sort((a, b) => b[1].worst.ev - a[1].worst.ev)[0];
    const w = d.worst, g = groundOf(day);
    expect(w.ev).toBeLessThan(LIMIT_EV);
    if (w.exact) {
      const [a, b] = (await mediaOfDay(day, [w.minute, w.minute + STEP_MIN])).map((x) => lightOf(x, g));
      expect(stepOf(a, b).ev).toBeCloseTo(w.ev, 4);
    } else {
      const [a, b] = (await mediaOfDay(day, [w.minute, w.minute + table.segmentMin])).map((x) => lightOf(x, g));
      expect(stepOf(a, b).ev / ((table.segmentMin * 60000) / MEDIUM_STEP_MS)).toBeCloseTo(w.ev, 4);
    }
    const jumps = Object.entries(table.days).flatMap(([jd, x]) => x.jumps.map((j) => ({ day: jd, ...j }))).sort((a, b) => b.ev - a.ev);
    if (jumps.length) {
      const j = jumps[0];
      const [a, b] = (await mediaOfDay(j.day, [j.minute, j.minute + STEP_MIN])).map((x) => lightOf(x, groundOf(j.day)));
      expect(stepOf(a, b).ev).toBeCloseTo(j.ev, 4);
    }
  }, 60_000);
});
