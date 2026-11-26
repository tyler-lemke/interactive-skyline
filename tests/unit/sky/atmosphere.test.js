// T3.1: the atmosphere's parameters and CPU reference (plan 01, sections 7.4 and 8.2). Optical depths against the
// standard atmosphere and the analytic exponential integral, air mass at the horizon on the effective sphere, the
// Sun above the atmosphere, zenith extinction against Green (1992), transmittance's symmetry and monotonicity, the
// clear-air media of each city, and the CPU reference against Bruneton's tables (the oracle of section 8.2).
import { describe, it, expect } from 'vitest';
import { atmosphereParams, defaultMedium, clearAirMedium, CLEAR_AIR, brunetonParams, SUN_TOA_LUX, RAYLEIGH_PER_KM, atmosphereLightDir,
  TWILIGHT_FACTOR, paramsKey, FREE_TROPOSPHERE_AOD } from '../../../src/sky/atmosphere/params.js';
import * as cpu from '../../../src/sky/atmosphere/cpu.js';
import { EFFECTIVE_RADIUS } from '../../../src/core/earth.js';
import { compare, summarize } from '../../../tools/atmosphere/compare-oracle.mjs';

const clean = (o = {}) => {
  const p = atmosphereParams({ medium: { ...defaultMedium('lv'), aerosolExtinctionPerM: 0 }, groundAltitudeM: 0, ...o });
  p.bgExtinction = [0, 0, 0]; p.bgScattering = [0, 0, 0];
  return p;
};
const verticalOd = (p, r = p.bottomRadius) => cpu.opticalDepth(p, r, 1, cpu.distanceToTop(p, r, 1), 4000);

describe('section 8.2: optical depths', () => {
  it('vertical Rayleigh optical depth at 550 nm from sea level is 0.097 +- 0.005', () => {
    const p = clean();
    p.ozoneAbsorption = [0, 0, 0];
    expect(verticalOd(p)[1]).toBeGreaterThan(0.092);
    expect(verticalOd(p)[1]).toBeLessThan(0.102);
  });

  it('ozone- and aerosol-free zenith transmittance matches the analytic exponential integral to 0.5 %', () => {
    const p = clean();
    p.ozoneAbsorption = [0, 0, 0];
    for (const groundM of [0, 620, 1300]) {
      const q = { ...p, bottomRadius: p.seaRadius + groundM / 1000 };
      const t = cpu.transmittance(q, q.bottomRadius, 1);
      // integral of beta e^{-h/H} from h0 to the top (100 km): beta H (e^{-h0/H} - e^{-100/H})
      for (let c = 0; c < 3; c++) {
        const H = q.rayleighScaleHeight, h0 = groundM / 1000;
        const exact = Math.exp(-RAYLEIGH_PER_KM[c] * H * (Math.exp(-h0 / H) - Math.exp(-100 / H)));
        expect(Math.abs(t[c] / exact - 1)).toBeLessThan(0.005);
      }
    }
  });

  it('the table\u2019s 64 samples agree with a 2,000-sample integral within 0.5 % (zenith to the horizon, both cities)', () => {
    for (const [id, groundM] of [['lv', 620], ['slc', 1300]]) {
    const p = atmosphereParams({ medium: defaultMedium(id), groundAltitudeM: groundM });
    for (const altKm of [0, 0.01, 0.1, 0.5, 2.3, 10.7, 40]) {
      for (const mu of [1, 0.5, 0.1, 0.03, 0.01, 0.003, 0.001, 0, -0.01]) {
        const r = p.bottomRadius + altKm;
        if (cpu.intersectsGround(p, r, mu)) continue;
        const fine = cpu.transmittance(p, r, mu, { d: cpu.distanceToTop(p, r, mu) });
        const od = cpu.opticalDepth(p, r, mu, cpu.distanceToTop(p, r, mu), cpu.TRANSMITTANCE_SAMPLES);
        for (let c = 0; c < 3; c++) {
          const coarse = Math.exp(-od[c]);
          if (fine[c] > 1e-4) expect(Math.abs(coarse / fine[c] - 1), `${id} alt ${altKm} mu ${mu} channel ${c}`).toBeLessThan(0.005);
        }
      }
    }
    }
  });

  it('air mass at the horizon is 36 to 39 on the effective sphere (Kasten and Young: 38.09)', () => {
    const p = clean({ groundAltitudeM: 0 });
    p.ozoneAbsorption = [0, 0, 0];
    const r = p.bottomRadius + 1e-4;
    const horizontal = cpu.opticalDepth(p, r, 0, cpu.distanceToTop(p, r, 0), 8000)[1];
    const m = horizontal / verticalOd(p, r)[1];
    expect(m).toBeGreaterThan(36);
    expect(m).toBeLessThan(39);
    expect(p.seaRadius * 1000).toBe(EFFECTIVE_RADIUS);
  });

  it('the Sun above the atmosphere is 133.3 klx +- 2 % (Darula et al.); the model constants give 132.5', () => {
    expect(Math.abs(SUN_TOA_LUX / 133334 - 1)).toBeLessThan(0.02);
    expect(Math.abs(SUN_TOA_LUX - 132500)).toBeLessThan(100);
  });

  it('zenith extinction from 620 m in clean dry air: Green (1992) 0.20 to 0.23 mag per air mass', () => {
    // optical depth 0.05 to 0.08 (section 8.2): the model gives 0.184 to 0.216 (see the plan's correction there)
    const at = (aod) => {
      const p = atmosphereParams({ medium: clearAirMedium({ ...CLEAR_AIR.lv, aod550: aod }), groundAltitudeM: 620 });
      return 1.0857 * verticalOd(p)[1];
    };
    const lo = at(0.05), hi = at(0.08);
    expect(lo).toBeGreaterThan(0.18);
    expect(hi).toBeGreaterThan(0.2);
    expect(hi).toBeLessThan(0.23);
    expect(at(0.065)).toBeGreaterThan(0.2 - 0.001);
  });
});

describe('transmittance: symmetry and monotonicity', () => {
  const p = atmosphereParams({ medium: defaultMedium('slc'), groundAltitudeM: 1300 });
  it('the same along a path in either direction', () => {
    // from a point A up to B, and from B down to A
    const rA = p.bottomRadius + 0.5, mu = 0.3, d = 20;
    const rB = Math.sqrt(rA * rA + d * d + 2 * rA * mu * d), muB = (rA * mu + d) / rB;
    const up = cpu.transmittance(p, rA, mu, { d }), down = cpu.transmittance(p, rB, -muB, { d });
    for (let c = 0; c < 3; c++) expect(Math.abs(up[c] / down[c] - 1)).toBeLessThan(1e-3);
  });
  it('rises with altitude and toward the zenith; blue is attenuated most', () => {
    let last = 0;
    for (const altKm of [0, 1, 3, 10, 30, 80]) {
      const t = cpu.transmittance(p, p.bottomRadius + altKm, 0.2)[1];
      expect(t).toBeGreaterThan(last);
      last = t;
    }
    last = 0;
    for (const mu of [0, 0.05, 0.2, 0.5, 1]) {
      const t = cpu.transmittance(p, p.bottomRadius, mu);
      expect(t[1]).toBeGreaterThan(last);
      expect(t[2]).toBeLessThan(t[1]);
      expect(t[1]).toBeLessThan(t[0]);
      last = t[1];
    }
  });
  it('the table round-trips its layout and holds 1 at the top looking up', () => {
    for (const [r, mu] of [[p.bottomRadius + 0.01, 0.3], [p.bottomRadius + 20, -0.05], [p.topRadius - 1, 0.9]]) {
      const [u, v] = cpu.transmittanceUv(p, r, mu);
      const [r2, mu2] = cpu.transmittanceRMu(p, u, v);
      expect(r2).toBeCloseTo(r, 6);
      expect(mu2).toBeCloseTo(mu, 6);
    }
    const T = cpu.transmittanceTable(p);
    expect(T.lookup(p.topRadius, 1)[1]).toBeGreaterThan(0.999);
  });
});

describe('the medium (decision 18): every city has clear air when no weather applies', () => {
  it('Las Vegas and Salt Lake City defaults: named, from section 7.5, inside their climatology', () => {
    for (const id of ['lv', 'slc']) {
      const m = defaultMedium(id);
      expect(m.name).toMatch(/clear/);
      expect(m.aerosolOpticalDepth).toBeGreaterThanOrEqual(0.05);
      expect(m.aerosolOpticalDepth).toBeLessThanOrEqual(0.11);
      expect(m.asymmetryG).toBeLessThanOrEqual(0.82);
      // tau = beta0 H + 0.02
      expect(m.aerosolExtinctionPerM * m.aerosolScaleHeightM + FREE_TROPOSPHERE_AOD).toBeCloseTo(m.aerosolOpticalDepth, 9);
    }
    expect(defaultMedium('nowhere')).toEqual(defaultMedium('lv'));
  });
  it('the column optical depth of the parameters equals the medium’s at 550 nm', () => {
    const m = defaultMedium('lv');
    const p = atmosphereParams({ medium: m, groundAltitudeM: 620 });
    const onlyAerosol = { ...p, rayleighScattering: [0, 0, 0], ozoneAbsorption: [0, 0, 0] };
    expect(verticalOd(onlyAerosol)[1]).toBeCloseTo(m.aerosolOpticalDepth, 3);
  });
  it('a different medium changes the key, the same medium does not', () => {
    const a = atmosphereParams({ medium: defaultMedium('lv'), groundAltitudeM: 620 });
    const b = atmosphereParams({ medium: defaultMedium('lv'), groundAltitudeM: 620 });
    const c = atmosphereParams({ medium: defaultMedium('slc'), groundAltitudeM: 620 });
    expect(paramsKey(a)).toBe(paramsKey(b));
    expect(paramsKey(a)).not.toBe(paramsKey(c));
  });
});

describe('section 7.4.1: the twilight correction', () => {
  it('scales a depression by sqrt(6/7) and leaves a Sun above the horizon alone', () => {
    const d = (alt) => [Math.cos(alt), Math.sin(alt), 0];
    expect(atmosphereLightDir(d(0.3))).toEqual(d(0.3));
    const out = atmosphereLightDir(d(-0.2));
    expect(Math.asin(out[1])).toBeCloseTo(-0.2 * TWILIGHT_FACTOR, 9);
    expect(Math.hypot(...out)).toBeCloseTo(1, 9);
  });
});

describe('section 8.2: the CPU reference against Bruneton’s tables (the oracle)', () => {
  const rows = compare({ cpu: cpu.createAtmosphereCpu(brunetonParams()) });
  const s = summarize(rows);
  it('median error at most 10 % for the Sun at 2 degrees and above', () => {
    for (const alt of [60, 30, 10, 2]) expect(s[alt].median, `Sun at ${alt}`).toBeLessThan(0.1);
  });
  it('median error at most 25 % below', () => {
    for (const alt of [-3, -9]) expect(s[alt].median, `Sun at ${alt}`).toBeLessThan(0.25);
  });
});

describe('section 8.2 and T3.5: light at the ground (CPU)', () => {
  const p = atmosphereParams({ medium: clearAirMedium({ ...CLEAR_AIR.lv, aod550: 0.05 }), groundAltitudeM: 620 });
  const A = cpu.createAtmosphereCpu(p);
  it('direct-normal illuminance for a Sun at 60 degrees, optical depth 0.05: 95 to 115 klx', () => {
    const dn = A.sunDirectLux(0, 60).lux;
    expect(dn).toBeGreaterThan(95000);
    expect(dn).toBeLessThan(115000);
  });
  it('horizontal diffuse illuminance for that Sun: 8 to 20 klx', () => {
    const d = A.skyIlluminance(0, 60).lux;
    expect(d).toBeGreaterThan(8000);
    expect(d).toBeLessThan(20000);
  });
  it('a summit 3 km above the valley gets at least twice the valley floor’s sunlight with the Sun at 0.5 degrees', () => {
    expect(A.sunDirectLux(3000, 0.5).lux / A.sunDirectLux(0, 0.5).lux).toBeGreaterThan(2);
  });
});
