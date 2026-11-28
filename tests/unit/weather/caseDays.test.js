// T7.7's data and its timing row (plan 01, section 8.2; T7.8): the archive case days (tests/reference/case_days.json)
// hold the thunderstorm times their own METARs state, and the model (src/weather/derive.js fuse, from the same reports)
// has a thunderstorm at the station within ten minutes of each begin and end (measured: to the minute, by the remarks'
// own minutes; by the nearest report's present weather alone 27 and 29 minutes off on two of the five).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { parseMetar } from '../../../src/weather/normalize.js';
import { fuse } from '../../../src/weather/derive.js';

const fixture = JSON.parse(fs.readFileSync(new URL('../../reference/case_days.json', import.meta.url), 'utf8'));

/** Thunderstorm begin and end times (UTC ms) from TSB/TSE remarks: TSBmm or TSBhhmm, chained as TSB13E38B56. */
function tsEvents(metar, validUtc) {
  const m = / TS((?:[BE]\d{2,4})+)/.exec(metar.split(' RMK ')[1] ? ` ${metar.split(' RMK ')[1]}` : '');
  if (!m) return [];
  const valid = new Date(validUtc);
  const out = [];
  for (const [, kind, digits] of m[1].matchAll(/([BE])(\d{2,4})/g)) {
    const hh = digits.length === 4 ? Number(digits.slice(0, 2)) : valid.getUTCHours();
    const mm = Number(digits.slice(-2));
    let t = Date.UTC(valid.getUTCFullYear(), valid.getUTCMonth(), valid.getUTCDate(), hh, mm);
    if (t > valid.getTime() + 60000) t -= 3600000 * (digits.length === 4 ? 24 : 1); // a time in the previous hour (day)
    out.push({ kind, t });
  }
  return out;
}

describe('the archive case days', () => {
  it('lists the four days the plan names, each with its METARs', () => {
    expect(fixture.days.map((d) => d.id)).toEqual(['2003-07-24', '2022-09-08', '2025-07-01', '2024-07-22']);
    for (const d of fixture.days) {
      expect(d.metars.length, d.id).toBeGreaterThan(20);
      for (const r of d.metars) expect(r.metar.startsWith(d.station)).toBe(true);
    }
  });
  it('the thunderstorm intervals are the ones the remarks state', () => {
    for (const d of fixture.days) {
      const events = new Map();
      for (const r of d.metars) for (const e of tsEvents(r.metar, r.validUtc)) events.set(`${e.kind}${e.t}`, e);
      const begins = [...events.values()].filter((e) => e.kind === 'B').map((e) => e.t).sort();
      const ends = [...events.values()].filter((e) => e.kind === 'E').map((e) => e.t).sort();
      const want = d.thunderstormsUtc.map(([b, e]) => [Date.parse(b), Date.parse(e)]);
      expect(begins, `${d.id} begins`).toEqual(want.map((w) => w[0]));
      expect(ends, `${d.id} ends`).toEqual(want.map((w) => w[1]));
    }
  });
  it('the 24 July 2003 storm brought a quarter mile in thunder and blowing dust', () => {
    const d = fixture.days.find((x) => x.id === '2003-07-24');
    expect(d.metars.some((r) => / 1\/4SM TSRA BLDU /.test(r.metar))).toBe(true);
  });

  it('the model\'s thunderstorm at the station begins and ends within ten minutes of the remarks', () => {
    for (const d of fixture.days) {
      const obs = d.metars.map((r) => ({ ...parseMetar(r.metar), t: Date.parse(r.validUtc) })).sort((a, b) => a.t - b.t);
      const series = { model: [], observations: obs };
      const got = [];
      let on = null;
      for (let t = obs[0].t; t <= obs[obs.length - 1].t; t += 60000) {
        const s = fuse(series, t, { groundM: 664 });
        const ts = !!s && s.storm.flashRatePerMin >= 6; // a thunderstorm at the station (6 a minute, +TS 20; nearby 1)
        if (ts && on === null) on = t;
        if (!ts && on !== null) { got.push([on, t]); on = null; }
      }
      const want = d.thunderstormsUtc.map(([b, e]) => [Date.parse(b), Date.parse(e)]);
      expect(got.length, `${d.id}: storms`).toBe(want.length);
      want.forEach(([b, e], i) => {
        expect(Math.abs(got[i][0] - b) / 60000, `${d.id} storm ${i + 1} begins`).toBeLessThanOrEqual(10);
        expect(Math.abs(got[i][1] - e) / 60000, `${d.id} storm ${i + 1} ends`).toBeLessThanOrEqual(10);
      });
    }
  });
});
