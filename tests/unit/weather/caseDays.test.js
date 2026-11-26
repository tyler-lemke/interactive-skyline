// T7.7's data: the archive case days (tests/reference/case_days.json) hold the thunderstorm times their own METARs
// state. The model's timing against them is judged once the storm renderers exist (T7.7, T7.8); this checks the fixture.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';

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
});
