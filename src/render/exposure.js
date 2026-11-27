// Exposure (plan 01, section 7.2; task T2.6, revised by decision 14 after the stability pass). Exposure is applied as
// pre-exposure (env.nodes.exposure): light intensities and emission are multiplied by it before they reach the HDR
// buffer, and tone mapping runs at exposure 1. Two modes:
//
//   Eye         the default: the exposure is the prior's alone, exposureFor(prior, 'eye', compensation). The
//               brightness follows the light (the clock, a pinned look, the night setting, the compensation), never
//               where the camera looks: no meter is drawn, nothing is read back, a camera move never asks for frames.
//               The key falls from 0.18 at EV 9 and above to EYE_NIGHT_KEY at EYE_NIGHT_EV and below, so night is
//               drawn as dark as it is seen; a tunable perceptual model, not a measurement
//   Camera      the metered automatic exposure, as built in phase 2, for people who choose it: the brightness then
//               follows the view. Maps the adapted average to middle grey at every light level, as a long-exposure
//               photograph. The meter exists only while this mode is on:
//     meter       the HDR frame reduced to 64 x 64 log2-luminance texels, centre-weighted, clamped at 8 stops above
//                 the prior (so a few signs cannot drag it), averaged down to one texel and read back asynchronously
//                 (one to three frames late, on both backends)
//     clamp       the meter is kept within -3 and +2 EV of the prior
//     adaptation  exponential in EV: 0.6 s toward brighter, 3 s toward darker; instantaneous on a seek or when the
//                 clock runs faster than 60x
//   prior       what a level view holds, from the light alone (src/render/photometry.js, viewPriorEv100); the
//               classic sky keeps the level card, L = 0.2 (E_key max(sin alt, 0) + E_sky + E_city) / pi
//   compensation  +-EV from the settings
import { RenderTarget, QuadMesh, MeshBasicNodeMaterial, FloatType, HalfFloatType, RGBAFormat, NearestFilter } from 'three/webgpu';
import { Fn, texture, uniform, vec2, vec4, float, uv, log2, max, min, dot, vec3, length, exp, Loop, int } from 'three/tsl';
import { exposureFromEv100, ev100FromExposure } from './photometry.js';
import { nightEvOffset, scotopic, scotopicStrength } from './darkEnd.js'; // phase 4
import { ev100FromLuminance } from '../core/units.js';

export const ADAPT_UP_S = 0.6;
export const ADAPT_DOWN_S = 3;
export const CLAMP_BELOW_EV = 3;
export const CLAMP_ABOVE_EV = 2;
/** The meter ignores light more than this many stops above the prior's average. */
export const METER_CLAMP_STOPS = 8;
/** Settled once the adapted exposure is this close to its target. */
export const SETTLED_EV = 0.03;
/**
 * Once settled, a reading reopens adaptation only beyond this. Display-referred emission (the blue highlight of the
 * removable towers is not multiplied by the exposure, on purpose) makes the metered scene luminance depend a
 * little on the exposure itself; without hysteresis that feedback kept a settled view drawing every frame.
 */
export const REOPEN_EV = 0.15;

/**
 * Eye mode's key, as knots [EV100, key] joined linearly in log2 of the key (in stops), flat beyond the end knots; and
 * a shift: Eye mode exposes for the prior less `shift` EV. Section 7.2 proposed 0.05 at EV -4; phase 2 used 0.03 at
 * EV 0, linear in the key, which with the meter gone (decision 14) drew the city at night (EV about 1) at three times
 * the classic look's brightness; the stability pass lowered the dark end to 0.005 at EV 1 to match the classic night's
 * tone (LEGACY_EYE, 0.005 at EV 1 to 0.18 at EV 9, on the level-card prior; a tunable perceptual model, checked against
 * the photo boards in phase 4).
 *
 * VIEW_EYE, on the view prior (src/render/photometry.js, viewPriorEv100; the phase 3 review). The view prior reads 0.6
 * to 0.95 EV above the card by day and 1.1 EV above it at night, where the city's light is most of what the camera
 * sees; at a low Sun up to 2.5 EV above it, and the exposure falls with it: that was the overexposed dusk. The curve
 * keeps the day's and the night's exposure as they were on the card, each knot for a reason:
 *   1.15  the night's view prior (1.13): its key is the old night's exposure carried over (0.0061)
 *   3.0   the exposure held from the night to here (the key rises a stop per EV): the view prior of a Sun near -7
 *         degrees. Through the end of twilight the prior rises with the sky's own light (0.6 EV at -9 degrees, 3.2 at
 *         -6) while a view held by the city's lights does not change, and with a steeper fall of the exposure such a
 *         view was darker at -9 than at -18 and at -6 than at -9 (the dusk sheets; the noon-to-midnight scrub of
 *         tests/e2e/exposure.spec.js)
 *   8.0   the prior of a Sun at -3 degrees; from here up the curve is the one the offsets were fitted with (log-linear
 *         from 0.0096 at EV 1.8 to 0.18 at 14.5), so the dusk from -3 degrees up is as measured
 *   14.5  the day's 0.18 from the prior of a Sun at 10 degrees (the classic curve's day reached down to the horizon;
 *         ending it at EV 15, a Sun near 25 degrees, dimmed the +10 degree frame against the +2 degree one)
 * Above `brightEv` (the prior of a Sun a little above 30 degrees) the key falls `brightSlope` stops per EV: the sky
 * near the horizon, one of the prior's terms, hardly changes from a 30 degree Sun to a 90 degree one while the level
 * card keeps growing, so the view prior rises 0.31 EV less than the card over that range, and a flat key exposed a high
 * Sun 0.2 EV brighter than before (the day is to stay as it was within 0.15 EV). `shift` takes the day's 0.82 EV back.
 * Neither the shift nor the key touches the prior or Camera mode.
 */
export const LEGACY_EYE = Object.freeze({ knots: [[1, 0.005], [9, 0.18]], shift: 0 });
export const VIEW_EYE = Object.freeze({ knots: [[1.15, 0.0061], [3, 0.0061 * 2 ** 1.85], [8, 0.0401], [14.5, 0.18]], brightEv: 16, brightSlope: 0.4, shift: 0.822 });
export const EYE_NIGHT_KEY = VIEW_EYE.knots[0][1];
export const EYE_NIGHT_EV = VIEW_EYE.knots[0][0];
export const EYE_DAY_EV = VIEW_EYE.knots[VIEW_EYE.knots.length - 1][0];
export function eyeKey(ev100, curve = VIEW_EYE) {
  const K = curve.knots;
  let k;
  if (ev100 <= K[0][0]) k = K[0][1];
  else if (ev100 >= K[K.length - 1][0]) k = K[K.length - 1][1];
  else {
    let i = 1;
    while (K[i][0] < ev100) i++;
    const [e0, k0] = K[i - 1], [e1, k1] = K[i];
    k = k0 * (k1 / k0) ** ((ev100 - e0) / (e1 - e0));
  }
  if (curve.brightEv !== undefined && ev100 > curve.brightEv) k *= 2 ** (-curve.brightSlope * (ev100 - curve.brightEv));
  return k;
}

/** The EV to expose at, from a metered EV (or null) and the prior's: the meter clamped to [prior - 3, prior + 2]. */
export function targetEv(meteredEv, priorEv) {
  if (meteredEv === null || !Number.isFinite(meteredEv)) return priorEv;
  return Math.min(priorEv + CLAMP_ABOVE_EV, Math.max(priorEv - CLAMP_BELOW_EV, meteredEv));
}

/** One step of adaptation in EV over `dtS` seconds: fast toward brighter, slow toward darker. */
export function adaptEv(currentEv, target, dtS) {
  if (!Number.isFinite(currentEv)) return target;
  // a higher EV means a brighter scene: the eye closes down quickly, opens up slowly
  const tau = target > currentEv ? ADAPT_UP_S : ADAPT_DOWN_S;
  return target + (currentEv - target) * Math.exp(-Math.max(dtS, 0) / tau);
}

/**
 * The pre-exposure for a scene EV in a mode: Camera maps the average to middle grey (exposureFromEv100); Eye exposes
 * for the EV less the curve's shift and scales that by key / 0.18. `compensation` is in EV (+1 = twice as bright).
 */
export function exposureFor(ev100, mode = 'eye', compensation = 0, curve = VIEW_EYE) {
  if (mode === 'camera') return exposureFromEv100(ev100) * 2 ** compensation;
  return exposureFromEv100(ev100 - curve.shift) * 2 ** compensation * (eyeKey(ev100, curve) / 0.18);
}

const SIZE = 64;

/** The GPU half: meter the scene pass's colour into one texel and read it back. */
function createMeter(renderer, colorTexture) {
  const clampLog = uniform(20); // log2 of the buffer value above which light is ignored
  const exposureAt = uniform(1);
  const target = (n, type = HalfFloatType) => new RenderTarget(n, n, { type, format: RGBAFormat, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false });
  const t64 = target(SIZE), t16 = target(16), t4 = target(4), t1 = target(1, FloatType);
  // pass 1: log2 luminance, centre-weighted (r: weight x log, g: weight)
  const first = new MeshBasicNodeMaterial();
  first.fragmentNode = Fn(() => {
    const c = texture(colorTexture, uv()).rgb;
    const l = max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-7);
    const lg = min(log2(l), clampLog);
    const r = length(uv().sub(0.5)).mul(2);
    const w = exp(r.mul(r).mul(-1.5)); // centre weighting: the middle counts about 4.5 times the corners
    return vec4(lg.mul(w), w, 0, 1);
  })();
  // passes 2 to 4: each output texel averages 4 x 4 input texels
  const reducer = (src, n) => {
    const m = new MeshBasicNodeMaterial();
    m.fragmentNode = Fn(() => {
      const acc = vec4(0).toVar();
      const texel = float(1 / (n * 4));
      const base = uv().sub(texel.mul(1.5));
      Loop({ start: int(0), end: int(4) }, ({ i }) => {
        Loop({ start: int(0), end: int(4) }, ({ i: j }) => {
          acc.addAssign(texture(src.texture, base.add(vec2(float(i), float(j)).mul(texel))));
        });
      });
      return vec4(acc.xy.div(16), 0, 1);
    })();
    return new QuadMesh(m);
  };
  const quads = [[new QuadMesh(first), t64], [reducer(t64, 16), t16], [reducer(t16, 4), t4], [reducer(t4, 1), t1]];
  let pending = null, latest = null;
  return {
    clampLog, exposureAt,
    /** Run the passes for the frame just drawn and start a readback if none is in flight. */
    /** The readback in flight, if any. */
    get pending() { return pending; },
    measure(exposure, gen = 0) {
      if (pending) return null;
      const previous = renderer.getRenderTarget();
      for (const [quad, t] of quads) { renderer.setRenderTarget(t); quad.render(renderer); }
      renderer.setRenderTarget(previous);
      const k = exposure, askedAt = performance.now(); // the time of the frame measured, not of the readback
      pending = renderer.readRenderTargetPixelsAsync(t1, 0, 0, 1, 1).then((px) => {
        pending = null;
        const meanLog = px[0] / Math.max(px[1], 1e-6);
        // back to scene luminance: the buffer held cd/m2 x exposure
        latest = { luminanceCdM2: 2 ** meanLog / k, at: askedAt, gen };
        return latest;
      }, () => { pending = null; return null; });
      return pending;
    },
    get latest() { return latest; },
    reset() { latest = null; },
    dispose() { for (const t of [t64, t16, t4, t1]) t.dispose(); for (const [q] of quads) q.material.dispose(); },
  };
}

/**
 * The exposure subsystem. `prior()` returns the prior EV100 for the current state; `uniform` is the pre-exposure
 * uniform it drives. Frame step 45 (after env.update, before the pipeline).
 *
 * Eye mode (the default) exposes at the prior every frame: a seek, a scrub or the clock playing move it with the
 * light, a camera move never does. Camera mode meters the frame: a seek (a clock seek, a new view, a pinned look)
 * lands on the prior plus the meter's last offset from it, so a time seek in the same view is right on its first
 * frame; the first meter reading taken after the seek is then applied at once. Continuous change (a pan, the clock
 * playing) adapts with the time constants above.
 */
export function createExposure({ renderer, pipeline, prior, uniform: exposureUniform, settings = {}, clock = null, offsetEv = 0, invalidate = () => {}, curve = VIEW_EYE }) {
  const canMeter = !!(pipeline && pipeline.scenePass);
  let meter = null;
  const mode0 = settings.exposureMode === 'camera' ? 'camera' : 'eye';
  const state = { mode: mode0, compensation: settings.exposureComp || 0, enabled: true,
    ev: NaN, target: NaN, prior: NaN, bias: 0, biases: [], metered: null, meteredAt: -Infinity, lastSnapMs: -Infinity, lastPrior: NaN,
    settled: mode0 !== 'camera', snapRequested: true, awaiting: false, lastMs: null, gen: 0 };
  /** The meter's passes and readback exist only in Camera mode. */
  function useMeter(on) {
    if (on && !meter && canMeter) meter = createMeter(renderer, pipeline.scenePass.getTexture('output'));
    if (!on && meter) { meter.dispose(); meter = null; }
    state.metered = null; state.biases = []; state.bias = 0; state.gen++;
  }
  const metering = () => state.mode === 'camera' && !!meter;
  if (mode0 === 'camera') { useMeter(true); state.awaiting = !!meter; }
  if (clock) {
    clock.on('seek', () => { state.snapRequested = true; });
    clock.on('rate', () => { if (Math.abs(clock.rate) > 60) state.snapRequested = true; });
  }
  let missed = false;
  /** A reading that moves the target asks for frames (the scene may be idle by then: a pan draws one frame). */
  function onReading(r) {
    if (!r || r.gen !== state.gen || !state.enabled || !metering()) return;
    const t = targetEv(ev100FromLuminance(r.luminanceCdM2), state.prior);
    if (state.awaiting || Math.abs(t - state.target) > (state.settled ? REOPEN_EV : SETTLED_EV)) { state.settled = false; invalidate(); }
  }
  const sub = {
    state,
    /** Turn adaptation off (the classic display): exposure is then held at `value`; hold() turns it back on. */
    hold(value) {
      state.enabled = value === undefined;
      if (!state.enabled) { exposureUniform.value = value; state.settled = true; } // held: nothing left to adapt
      else { state.snapRequested = true; state.settled = !metering(); }
    },
    setMode(mode) {
      mode = mode === 'camera' ? 'camera' : 'eye';
      if (mode === state.mode) return;
      state.mode = mode;
      useMeter(mode === 'camera');
      state.snapRequested = true;
      state.awaiting = metering();
      state.settled = !metering();
      invalidate();
    },
    setCompensation(ev) { state.compensation = ev; },
    /**
     * A seek: in Camera mode the next frame lands on prior + bias, the next meter reading is taken at once.
     * `newView`: the meter's offsets from the prior, remembered per light level, belong to the old view and are
     * forgotten. In Eye mode there is nothing to do: the exposure is the prior's on every frame.
     */
    snap(newView = false) { state.snapRequested = true; if (newView) state.biases = []; },
    update(frame) {
      if (!state.enabled) return;
      const nowMs = frame ? frame.nowMs : performance.now();
      // up to a second per frame, so a slow (software) renderer still adapts in about the same wall time
      const dtS = state.lastMs === null ? 0 : Math.min((nowMs - state.lastMs) / 1000, 1);
      state.lastMs = nowMs;
      state.prior = prior();
      if (!metering()) {
        // Eye mode (decision 14): the light alone sets the exposure
        state.snapRequested = false;
        state.ev = state.target = state.prior;
        state.lastPrior = state.prior;
        state.awaiting = false; state.settled = true;
        // phase 4: under the eye's scotopic ceiling, the rods' grey with it (src/render/darkEnd.js)
        const eye = scotopic(exposureFor(state.ev, 'eye', state.compensation + offsetEv + nightEvOffset(state.ev), curve));
        exposureUniform.value = eye.exposure;
        scotopicStrength.value = eye.rods;
        return;
      }
      // the light itself moved since the last frame (a scrub, the clock playing): the exposure then always follows
      const priorMoved = Number.isFinite(state.lastPrior) && Math.abs(state.prior - state.lastPrior) > 1e-6;
      if (state.snapRequested) {
        state.snapRequested = false;
        // a seek within half a second of the last is a scrub: keep adapting smoothly instead of jumping to each
        // fresh reading (a dusk scrub would otherwise step at every reading)
        const scrubbing = nowMs - state.lastSnapMs < 500;
        state.lastSnapMs = nowMs;
        state.gen++;
        // the offset remembered nearest this light level (within 1.5 EV), else the last one
        let best = null;
        for (const [p, b] of state.biases) if (Math.abs(p - state.prior) < 1.5 && (!best || Math.abs(p - state.prior) < Math.abs(best[0] - state.prior))) best = [p, b];
        if (best) state.bias = best[1];
        if (!scrubbing || !Number.isFinite(state.ev)) { state.ev = state.prior + state.bias; state.awaiting = true; }
        else { state.ev += state.prior - state.lastPrior; state.awaiting = false; } // follow the light, keep the offset
      }
      state.lastPrior = state.prior;
      const reading = meter.latest && meter.latest.gen === state.gen ? meter.latest : null;
      const metered = reading ? ev100FromLuminance(reading.luminanceCdM2) : null;
      state.metered = metered;
      state.meteredAt = reading ? reading.at : state.meteredAt; // when the reading in use was taken (ms)
      if (metered !== null) {
        state.bias = Math.min(CLAMP_ABOVE_EV, Math.max(-CLAMP_BELOW_EV, metered - state.prior));
        const i = state.biases.findIndex(([p]) => Math.abs(p - state.prior) < 0.25);
        if (i >= 0) state.biases.splice(i, 1);
        state.biases.push([state.prior, state.bias]);
        if (state.biases.length > 48) state.biases.shift();
      }
      state.target = metered !== null ? targetEv(metered, state.prior) : state.prior + state.bias;
      const fast = clock && (clock.playing || clock.live) && Math.abs(clock.rate) > 60;
      const holding = state.settled && !state.awaiting && Math.abs(state.target - state.ev) <= REOPEN_EV && !priorMoved;
      if (holding) { /* settled: small moves of the reading do not reopen adaptation */ }
      else if (state.awaiting && metered !== null) { state.ev = state.target; state.awaiting = false; }
      else if (fast || !Number.isFinite(state.ev)) state.ev = state.target;
      else state.ev = adaptEv(state.ev, state.target, dtS);
      state.settled = !state.awaiting && (holding || Math.abs(state.ev - state.target) < SETTLED_EV);
      exposureUniform.value = exposureFor(state.ev, 'camera', state.compensation + offsetEv);
      scotopicStrength.value = 0; // phase 4: Camera mode is a long exposure, not an eye
      // the meter ignores light more than 8 stops above the prior's average (in buffer units)
      meter.clampLog.value = Math.log2(Math.max(2 ** state.prior * 12.5 / 100, 1e-9) * exposureUniform.value) + METER_CLAMP_STOPS;
    },
    /** After the frame is drawn: meter it (Camera mode only). */
    afterRender() {
      if (!state.enabled || !metering()) return;
      const m = meter;
      const p = m.measure(exposureUniform.value, state.gen);
      // this frame could not be metered (a readback was still in flight): when that one lands, meter the scene pass
      // again (it still holds this frame), so a change seen by only one frame (a pan, an edit) is metered without
      // drawing another; the reading then asks for frames only if it moves the target (only for a settled scene:
      // while adapting, frames keep coming and skipping a reading is normal)
      if (!p && m.pending && !missed && state.settled) {
        missed = true;
        const k = exposureUniform.value, gen = state.gen;
        m.pending.then(() => {
          missed = false;
          if (meter !== m) return; // the mode changed meanwhile
          const again = m.measure(k, gen);
          if (again) again.then(onReading);
        });
      }
      if (p) p.then(onReading);
    },
    /** Camera mode: continuous until the eye has adapted (section 5.5); idle once settled. Eye mode: always idle. */
    demand() { return state.enabled && !state.settled ? 'continuous' : 'idle'; },
    get ev100() { return state.ev; },
    /** Whether the meter's passes exist (Camera mode on the new renderer's pipeline). */
    get metering() { return metering(); },
    /** When the latest meter reading's frame was drawn (ms), whether or not it moved the exposure. */
    get lastReadingAt() { return meter && meter.latest ? meter.latest.at : -Infinity; },
    /** That reading as EV100 (null before the first). */
    get lastReadingEv() { return meter && meter.latest ? ev100FromLuminance(meter.latest.luminanceCdM2) : null; },
    /** The exposure the prior alone would give (for surfaces that keep their classic relation to the scene). */
    expectedFor: (ev) => (state.mode === 'eye' // phase 4: Eye mode's as it is set (the night boost, the scotopic ceiling)
      ? scotopic(exposureFor(ev, 'eye', state.compensation + offsetEv + nightEvOffset(ev), curve)).exposure
      : exposureFor(ev, state.mode, state.compensation + offsetEv, curve)),
    dispose() { if (meter) meter.dispose(); meter = null; },
  };
  return sub;
}

export { ev100FromExposure };
