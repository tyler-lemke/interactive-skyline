// T3.0 / T3.8: the in-house atmosphere (CPU reference, src/sky/atmosphere/cpu.js) against Bruneton's precomputed
// tables (tests/helpers/bruneton.js) in the oracle's own medium: luminance along the solar meridian and around the
// horizon at six Sun altitudes. `node tools/atmosphere/compare-oracle.mjs [--json]`.
import { brunetonParams, SKY_LUX_RGB, luminanceOf } from '../../src/sky/atmosphere/params.js';
import { createAtmosphereCpu } from '../../src/sky/atmosphere/cpu.js';
import { loadBruneton } from '../../tests/helpers/bruneton.js';

const DEG = Math.PI / 180;
export const SUN_ALTITUDES = [60, 30, 10, 2, -3, -9];
/** Directions: the solar meridian (toward and away from the Sun) and the horizon band at 3 degrees. */
export function directions() {
  const out = [];
  for (const alt of [5, 15, 30, 50, 70, 89]) out.push({ az: 0, alt, line: 'meridian' }, { az: 180, alt, line: 'meridian' });
  for (const az of [0, 30, 60, 90, 120, 150, 180]) out.push({ az, alt: 3, line: 'horizon' });
  return out;
}
const dirOf = (az, alt) => [Math.cos(alt * DEG) * Math.cos(az * DEG), Math.sin(alt * DEG), Math.cos(alt * DEG) * Math.sin(az * DEG)];

export function compare({ altitudeM = 1, cpu = null } = {}) {
  const p = brunetonParams();
  const A = cpu || createAtmosphereCpu(p);
  const O = loadBruneton();
  const r = p.bottomRadius + altitudeM / 1000;
  const rows = [];
  for (const sunAlt of SUN_ALTITUDES) {
    const s = dirOf(0, sunAlt);
    for (const d of directions()) {
      const v = dirOf(d.az, d.alt);
      const ours = luminanceOf(A.skyLuminance(altitudeM, v, s, { samples: 48 }));
      const nu = v[0] * s[0] + v[1] * s[1] + v[2] * s[2];
      const rad = O.skyRadiance(r, v[1], s[1], nu);
      const oracle = luminanceOf(rad.map((x, i) => x * (SKY_LUX_RGB[i] / [1.474, 1.8504, 1.91198][i])));
      rows.push({ sunAlt, ...d, ours, oracle, ratio: ours / oracle });
    }
  }
  return rows;
}

export function summarize(rows) {
  const out = {};
  for (const sunAlt of SUN_ALTITUDES) {
    const errs = rows.filter((x) => x.sunAlt === sunAlt).map((x) => Math.abs(x.ratio - 1)).sort((a, b) => a - b);
    out[sunAlt] = { median: errs[Math.floor(errs.length / 2)], max: errs[errs.length - 1] };
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const rows = compare();
  if (process.argv.includes('--json')) console.log(JSON.stringify(rows));
  else {
    for (const x of rows) console.log(`${String(x.sunAlt).padStart(4)} ${x.line.padEnd(9)} az ${String(x.az).padStart(3)} alt ${String(x.alt).padStart(2)}  ours ${x.ours.toPrecision(4).padStart(10)}  oracle ${x.oracle.toPrecision(4).padStart(10)}  ratio ${x.ratio.toFixed(3)}`);
    console.log(summarize(rows));
  }
}
