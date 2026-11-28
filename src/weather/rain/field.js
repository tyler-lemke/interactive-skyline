// The rain field on the GPU (plan 01, section 7.10; task T7.1): the same shafts as the CPU's (src/weather/
// precipitation.js shaftsOf, rateIn), as uniforms filled each frame from the storms' state, and one node: the rain's
// extinction (km^-1) at a world position. The haze march (froxels.js, through its rain hook) and the rain's sky pass
// (shafts.js) read it, so geometry seen through rain and a shaft against the sky are the same rain.
//
// World positions: x, z metres from the city's origin (east, south), y metres above the city's ground, as the cloud
// field's. Streaks: the density in a shaft varies across it and not along the fall vector (rain slanted by the wind),
// a value noise of the position carried back along the fall to the base, 0.6 to 1.4 of the rate.
import { Vector2, Vector3, Vector4 } from 'three';
import { uniform, renderGroup, float, vec2, vec3, max, min, smoothstep, length, pow, select, floor, fract, sin, dot, mix, Fn, If } from 'three/tsl';
import { RAIN_EXTINCTION, CORE_REACH } from '../precipitation.js';

export const MAX_CORES = 6;
/** The steepest a shaft leans from the vertical (degrees; tuned). */
export const LEAN_MAX_DEG = 20;
const rg = (v, name) => uniform(v).setGroup(renderGroup).setName(name);

/** A cheap value noise in 2D (0..1), for the streaks. */
// (Dave Hoskins' hash12, without sin(): unreliable on GPUs for large arguments)
const hash = (p) => {
  const p3 = fract(vec3(p.x, p.y, p.x).mul(0.1031));
  const q = p3.add(dot(p3, vec3(p3.y, p3.z, p3.x).add(33.33)));
  return fract(q.x.add(q.y).mul(q.z));
};
function valueNoise(p) {
  const i = floor(p), f = fract(p);
  const u = f.mul(f).mul(float(3).sub(f.mul(2)));
  const a = hash(i), b = hash(i.add(vec2(1, 0))), c = hash(i.add(vec2(0, 1))), d = hash(i.add(vec2(1, 1)));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

/**
 * `coverageAt(xz)` (a node, 0..1): the precipitating layer's coverage at a world (x, z), for virga, which hangs from the
 * clouds themselves (the cloud nodes' coverage of the lowest layer); without it virga is a uniform veil.
 */
export function createRainField({ coverageAt = null } = {}) {
  const U = {
    /** 1 while any rain is anywhere (the nodes skip everything with 0: a uniform branch) */
    on: rg(0, 'rnOn'),
    /** stratiform rate (mm/h, uniform under the base); 0 for convective or virga */
    strat: rg(0, 'rnStrat'),
    /** a virga's rate aloft with no cores (mm/h) */
    aloft: rg(0, 'rnAloft'),
    /** the precipitating layer's base and the height the shafts fade out at, metres above the ground */
    baseAgl: rg(3000, 'rnBase'),
    fadeAgl: rg(0, 'rnFade'),
    /** the cores: (x, z, radius, rate); radius 0 for an empty slot */
    cores: Array.from({ length: MAX_CORES }, (_, i) => rg(new Vector4(0, 0, 0, 0), `rnCore${i}`)),
    /** the shaft's horizontal drift per metre of fall (downwind; the wind over the fall speed, the lean capped) */
    slant: rg(new Vector2(), 'rnSlant'),
    /** the fall direction (world, unit), for the light's phase */
    fall: rg(new Vector3(0, -1, 0), 'rnFall'),
  };
  /** The rate (mm/h) at a world position, streaks included. */
  const rateAt = (P) => Fn(() => {
    const R = float(0).toVar();
    If(U.on.greaterThan(0.5).and(P.y.greaterThanEqual(U.fadeAgl)).and(P.y.lessThanEqual(U.baseAgl)), () => {
      // the position carried back up the fall vector to the base: a streak keeps its place along the fall, and a shaft
      // leans downwind (drops drift with the wind as they fall: at a height the shaft stands downwind of its core at the
      // base by the drift down to there), so the cores are found at q, upwind of P
      const q = P.xz.sub(U.slant.mul(U.baseAgl.sub(P.y)));
      const streak = valueNoise(q.div(70)).mul(0.6).add(valueNoise(q.div(19)).mul(0.4)).mul(1.4).add(0.3);
      // virga falls from the clouds: where the layer above is thin it is thin (the CPU field keeps a uniform rate aloft)
      const under = coverageAt ? smoothstep(0.02, 0.35, coverageAt(q)) : float(1);
      let c = max(U.strat, U.aloft.mul(streak).mul(under));
      for (const k of U.cores) {
        const d = length(q.sub(k.xy));
        const core = k.w.mul(float(1).sub(smoothstep(k.z.mul(0.2), max(k.z.mul(CORE_REACH), 1), d))).mul(select(k.z.greaterThan(0), float(1), float(0)));
        c = max(c, core.mul(streak));
      }
      // the shaft fades into the cloud over its last 600 m (no flat cap under the base) and out at a virga's fade height
      // over 400 m (curtains that end in mid-air, softly)
      const top = float(1).sub(smoothstep(U.baseAgl.sub(600), U.baseAgl, P.y));
      const edge = smoothstep(U.fadeAgl, U.fadeAgl.add(400), P.y).mul(top);
      R.assign(c.mul(select(U.fadeAgl.greaterThan(1), edge, top)));
    });
    return R;
  })();
  /** The extinction (km^-1) at a world position: 0.11 R^0.88 (precipitation.js). */
  const sigmaKm = (P) => {
    const R = rateAt(P);
    return select(R.greaterThan(1e-4), pow(max(R, 1e-4), RAIN_EXTINCTION.b).mul(RAIN_EXTINCTION.a), float(0));
  };

  return {
    U, rateAt, sigmaKm,
    /**
     * From one moment's shafts (precipitation.js shaftsOf), the wind (world vector, m/s), the fall speed (m/s) and the
     * ground's height above sea level (the shafts' base is given above sea level).
     * Returns whether there is any rain.
     */
    update(shafts, wind, fallSpeedMs, groundM = 0) {
      const s = shafts || { kind: 'none', cores: [] };
      const any = s.kind !== 'none';
      U.on.value = any ? 1 : 0;
      U.strat.value = s.kind === 'stratiform' ? s.rateMmH : 0;
      U.aloft.value = s.kind === 'virga' && !s.cores.length ? s.aloftMmH || 0 : 0;
      U.baseAgl.value = Math.max(50, s.baseM !== undefined ? s.baseM - groundM : 3000);
      U.fadeAgl.value = s.fadeAglM || 0;
      const cores = [...(s.cores || [])].sort((a, b) => b.rateMmH - a.rateMmH).slice(0, MAX_CORES);
      U.cores.forEach((u, i) => { const c = cores[i]; u.value.set(c ? c.x : 0, c ? c.z : 0, c ? c.radiusM : 0, c ? c.rateMmH : 0); });
      const v = Math.max(fallSpeedMs || 7, 1);
      // a cell moves with the wind that steers it, so its shaft leans by the wind relative to it, not the whole wind
      // over the fall speed (8 m/s over 7 leaned shafts 50 degrees): capped at LEAN_MAX_DEG (tuned to photographs)
      const sx = (wind ? wind.x : 0) / v, sz = (wind ? wind.z : 0) / v, sl = Math.hypot(sx, sz), cap = Math.tan((LEAN_MAX_DEG * Math.PI) / 180);
      const k = sl > cap ? cap / sl : 1;
      U.slant.value.set(sx * k, sz * k);
      U.fall.value.set(wind ? wind.x : 0, -v, wind ? wind.z : 0).normalize();
      return any;
    },
  };
}
void vec3; void min;
