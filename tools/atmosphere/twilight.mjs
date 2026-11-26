import { atmosphereParams, defaultMedium, atmosphereLightDir, TWILIGHT_FACTOR, luminanceOf } from '/Users/tyler/.t3/worktrees/interactive-skyline/t3-c1e59156/src/sky/atmosphere/params.js';
import * as cpu from '/Users/tyler/.t3/worktrees/interactive-skyline/t3-c1e59156/src/sky/atmosphere/cpu.js';
import { naturalSkyCdM2 } from '/Users/tyler/.t3/worktrees/interactive-skyline/t3-c1e59156/src/sky/naturalSky.js';
import { Vector3 } from 'three';
// T3.8: horizontal illuminance in twilight, with and without section 7.4.1's correction, against tests/reference/twilight.json
import ref from '/Users/tyler/.t3/worktrees/interactive-skyline/t3-c1e59156/tests/reference/twilight.json' with { type: 'json' };
const p = atmosphereParams({ medium: defaultMedium('lv'), groundAltitudeM: 620 });
const A = cpu.createAtmosphereCpu(p);
const D = Math.PI / 180;
// the natural sky's horizontal illuminance: integral of its luminance x cos over the upper hemisphere
const up = new Vector3(0, 1, 0), pole = new Vector3(0, 0.9, 0.43).normalize(), sunDir = new Vector3(0, -0.5, -0.86).normalize();
let nat = 0; const n = 24;
for (let j = 0; j < n; j++) { const s0 = j / n, s1 = (j + 1) / n, sm = (s0 + s1) / 2, cm = Math.sqrt(1 - sm * sm);
  for (let k = 0; k < 2 * n; k++) { const az = (2 * Math.PI * (k + 0.5)) / (2 * n); const d = new Vector3(cm * Math.cos(az), sm, cm * Math.sin(az));
    const T = luminanceOf(cpu.transmittanceToLight(p, A.T, p.bottomRadius + 0.002, sm));
    nat += naturalSkyCdM2(d, { sunDir, pole, up, rKm: p.bottomRadius + 0.002, seaKm: p.seaRadius }).cdM2 * T * Math.PI * (s1 * s1 - s0 * s0) / (2 * n); } }
console.log('natural sky horizontal lux', nat.toExponential(3));
for (const corr of [1, TWILIGHT_FACTOR]) {
  const rows = [];
  for (const [i, alt] of ref.sources.supplement.sunAltitudeDeg.entries()) {
    const d = atmosphereLightDir([Math.cos(alt * D), Math.sin(alt * D), 0], corr);
    const altAtm = Math.asin(d[1]) / D;
    const direct = alt > 0 ? A.sunDirectLux(0, alt).lux * Math.sin(alt * D) : 0;
    const sky = A.skyIlluminance(0, altAtm).lux;
    const E = direct + sky + nat;
    rows.push(`${alt}: ${E.toPrecision(3)} vs ${ref.sources.supplement.lux[i]} (log ${Math.log10(E / ref.sources.supplement.lux[i]).toFixed(2)})`);
  }
  console.log('factor', corr.toFixed(3), rows.join(' | '));
}
