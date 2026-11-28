// The cloud shadow map (plan 01, sections 7.6 and 7.9; task T6.2): for each texel of a square of the ground around
// the camera, the optical depth of each cloud layer along the key light (one layer a channel, RGBA half float), as in
// Frostbite's cloud system: a 2D transmittance texture projected along the light. Every lit material reads it through
// the key light (cloudShadow), the froxel march reads it for crepuscular rays, and the renderers read it for the
// shadow one layer casts on another.
//
// It is drawn only when something it depends on moved: the light (0.02 degree), a layer's displacement (a quarter of
// a texel), the weather, or the camera (the square's centre is snapped to an eighth of its side, on the texel grid,
// so a texel always covers the same piece of ground). With the clock paused and the camera still it is never drawn,
// and a world-fixed grid means no shadow crawls when the camera moves.
//
// Outside the square each layer's shadow fades over the outer tenth to its mean (cover x its mean opacity along the
// light), so distant ground under broken cloud is evenly dimmed and an overcast is dark everywhere.
import { Vector2, Vector3, Vector4 } from 'three';
import { BEAM_SCALE as DIRECT_SCALE } from './shadowLookup.js';
import { QuadMesh, MeshBasicNodeMaterial, RenderTarget, HalfFloatType, RGBAFormat, LinearFilter, ClampToEdgeWrapping } from 'three/webgpu';
import { Fn, uv, uniform, renderGroup, float, vec2, vec3, vec4, sqrt, max, min, dot, length, exp, clamp, smoothstep, texture, Loop, int, select } from 'three/tsl';

const rg = (v, name) => uniform(v).setGroup(renderGroup).setName(name);

/** Sizes and extents by quality level (texels a side, metres). Low uses fewer steps and texels (software rendering). */
export const SHADOW_MAP = { low: { size: 512, extentM: 80000, steps: 4 }, high: { size: 1024, extentM: 80000, steps: 8 }, ultra: { size: 1024, extentM: 80000, steps: 12 } };

/**
 * @param {ReturnType<import('./nodes.js').createCloudNodes>} cn
 */
/**
 * Phase 7 (T7.6): the dust wall's share of the map. Its depth along the light, from the ground up to the dust's ceiling,
 * goes into a channel of its own (the first a layer leaves free; with four layers, the lowest layer's), delta-scaled for
 * its forward-peaked phase (1 - g^2, g = 0.70: what dust scatters forward stays in the beam) and stored, like the
 * layers', for the lookup's DIRECT_SCALE.
 */
export const DUST_STEPS = { low: 4, high: 6, ultra: 8 };
export const DUST_DELTA = 1 - 0.7 * 0.7;

export function createCloudShadowMap(cn, { level = 'high', lookup } = {}) {
  const { U } = cn;
  let dust = null; // T7.6: the dust field (src/weather/dust/field.js), once a wall has come
  const dustChannel = rg(0, 'csDustChannel');
  let cfg = SHADOW_MAP[level] || SHADOW_MAP.high;
  // the uniforms and the lookup are the boot module's (shadowLookup.js: env.nodes.cloudShadow), so materials compiled
  // before the clouds loaded read this map
  const S = lookup.uniforms;
  S.extent.value = cfg.extentM;
  const make = (size) => {
    const t = new RenderTarget(size, size, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, generateMipmaps: false });
    t.texture.wrapS = t.texture.wrapT = ClampToEdgeWrapping;
    return t;
  };
  let target = make(cfg.size);
  const map = lookup.map;
  map.value = target.texture;
  if (lookup.swapped) lookup.swapped(); // the lit materials drawn with the placeholder bound rebind it (steady.js)

  /** Distance along a ray from radius r (zenith cosine mu) out to the sphere of radius Rs > r, in the stable form. */
  const toSphere = (r, mu, Rs) => {
    const k = Rs.sub(r).mul(Rs.add(r));
    return k.div(sqrt(max(r.mul(r).mul(mu).mul(mu).add(k), 0)).add(r.mul(mu)));
  };

  const makePass = (steps) => {
    const material = new MeshBasicNodeMaterial();
    material.fragmentNode = Fn(() => {
      const p = uv();
      const xz = S.centre.add(p.sub(0.5).mul(S.extent));
      // the ground point under (x, z), relative to the planet's centre
      const gy = sqrt(max(S.groundR.mul(S.groundR).sub(dot(xz, xz)), 0));
      const Q = vec3(xz.x, gy, xz.y);
      const r = length(Q);
      const mu = dot(Q.div(r), S.light);
      const taus = [];
      for (let i = 0; i < 4; i++) {
        const L = U.layerSets[i];
        const tau = float(0).toVar();
        const Rb = U.seaR.add(L.base), Rt = U.seaR.add(L.top);
        const t0 = toSphere(r, mu, Rb), t1 = toSphere(r, mu, Rt);
        const dt = t1.sub(t0).div(steps);
        Loop({ start: int(0), end: int(steps) }, ({ i: j }) => {
          const t = t0.add(float(j).add(0.5).mul(dt));
          const P = Q.add(S.light.mul(t));
          const alt = length(P).sub(U.seaR);
          const f = alt.sub(L.base).div(L.top.sub(L.base));
          const c = cn.coverage(L, P.xz, 0);
          tau.addAssign(cn.profile(L, f, c));
        });
        taus.push(select(L.on.greaterThan(0.5), tau.mul(dt).mul(L.sigma), float(0)));
      }
      if (dust) {
        // T7.6: the dust from this ground point up along the light to the dust's ceiling (a flat ground over the few
        // kilometres that matter), in metres above the ground for the field
        const n = DUST_STEPS[level] || DUST_STEPS.high;
        const tTop = dust.ceiling().div(max(mu, 0.05));
        const dtD = tTop.div(n);
        const tauD = float(0).toVar();
        Loop({ start: int(0), end: int(n) }, ({ i: j }) => {
          const P = Q.add(S.light.mul(float(j).add(0.5).mul(dtD)));
          tauD.addAssign(dust.sigmaKm(vec3(P.x, length(P).sub(S.groundR), P.z)));
        });
        const d = tauD.mul(dtD).mul(0.001 * DUST_DELTA / DIRECT_SCALE);
        for (let k = 0; k < 4; k++) taus[k] = taus[k].add(select(dustChannel.equal(k), d, float(0)));
      }
      return vec4(taus[0], taus[1], taus[2], taus[3]);
    })();
    return new QuadMesh(material);
  };
  let quad = makePass(cfg.steps);
  const dustState = { channel: -1, key: '' };

  const depthsAt = lookup.depthsAt;
  const transmittanceAt = lookup.node;

  const last = { light: new Vector3(), centre: new Vector2(NaN, NaN), disp: [], key: '' };
  let pending = false, skips = 0;
  return {
    /** Its last draw was skipped (its pass still being created): drawn again on the next update. */
    get pending() { return pending; },
    /** How many draws were skipped so far (tests). */
    get skips() { return skips; },
    uniforms: S, get target() { return target; }, map, depthsAt, transmittanceAt,
    /** 0..1 transmittance at a world position, with only the layers whose channel is set in `mask` (vec4 node). */
    transmittanceMasked: lookup.masked,
    get config() { return cfg; },
    /** Draw again on the next update (its pipeline was not ready when it last drew). */
    invalidate() { last.key = ''; },
    /** T7.6: the dust field joins the map (its pass is rebuilt once); null leaves it out again. */
    setDust(field) {
      if (field === dust) return;
      dust = field;
      quad.material.dispose(); quad = makePass(cfg.steps);
      last.key = '';
    },
    /** T7.6: this frame's dust (a key that changes as the front moves; its ceiling, metres above the ground; the ground). */
    dustFrame(key, ceilingM, groundM, nLayers) {
      Object.assign(dustState, { key, ceilingM, groundM });
      dustState.channel = !key ? -1 : nLayers < 4 ? nLayers : 0; // the first free channel, else the lowest layer's
    },
    setLevel(lv) {
      const next = SHADOW_MAP[lv] || SHADOW_MAP.high;
      if (next === cfg) return;
      const rebuildPass = next.steps !== cfg.steps;
      cfg = next;
      S.extent.value = cfg.extentM;
      if (target.width !== cfg.size) { target.dispose(); target = make(cfg.size); map.value = target.texture; if (lookup.swapped) lookup.swapped(); }
      if (rebuildPass) { quad.material.dispose(); quad = makePass(cfg.steps); }
      last.key = '';
    },
    /**
     * Draw if anything moved. `camPos` world camera position, `light` world unit vector, `layers` the cloudField
     * layers, `key` a string that changes with the weather. Returns whether it drew.
     */
    update(renderer, { camPos, light, layers, key, groundR }) {
      // each layer's base and top (the share above a position), and on
      S.bases.value.set(...[0, 1, 2, 3].map((i) => (layers[i] ? layers[i].baseM : 0)));
      S.tops.value.set(...[0, 1, 2, 3].map((i) => (layers[i] ? layers[i].topM : 1)));
      // T7.6: the dust's channel spans the ground to its ceiling (in a channel of its own; sharing the lowest layer's,
      // that layer's span stands: below its base the whole depth counts, as it does for the ground)
      const dc = dust && dustState.channel >= 0 ? dustState.channel : -1;
      dustChannel.value = dc;
      S.dustMask.value.set(dc === 0 ? 1 : 0, dc === 1 ? 1 : 0, dc === 2 ? 1 : 0, dc === 3 ? 1 : 0); // (meanNode reads the map there)
      if (dc >= 0 && !layers[dc]) {
        const b = S.bases.value.toArray(), t = S.tops.value.toArray();
        b[dc] = dustState.groundM; t[dc] = dustState.groundM + dustState.ceilingM;
        S.bases.value.fromArray(b); S.tops.value.fromArray(t);
      }
      if (dust) key = `${key}|${dustState.key}`;
      const texel = cfg.extentM / cfg.size, snap = texel * Math.round(cfg.size / 8);
      const cx = Math.round(camPos.x / snap) * snap, cz = Math.round(camPos.z / snap) * snap;
      const moved = !(last.centre.x === cx && last.centre.y === cz) || last.key !== key || last.light.angleTo(light) > 0.02 * Math.PI / 180
        || layers.some((L, i) => !last.disp[i] || Math.hypot(L.displacement[0] - last.disp[i][0], L.displacement[1] - last.disp[i][1]) > texel / 4);
      if (!moved) return false;
      last.centre.set(cx, cz); last.key = key; last.light.copy(light); last.disp = layers.map((L) => L.displacement.slice());
      S.centre.value.set(cx, cz);
      S.light.value.copy(light);
      S.groundR.value = groundR;
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      // (a pass whose pipeline three is still creating is skipped: the map would then stay empty, every lookup full
      // sun, and a paused scene never draws it again. Drawn only if a draw call was made: the count goes up, or was
      // reset by this render and is above zero)
      const before = renderer.info.render.drawCalls;
      quad.render(renderer);
      const after = renderer.info.render.drawCalls;
      renderer.setRenderTarget(previous);
      if (!(after > before || (after < before && after > 0))) { last.key = ''; pending = true; skips++; return false; }
      pending = false;
      S.drawn.value = 1;
      return true;
    },
    /** The layers' mean optical depth along the light (beyond the square): -ln(1 - cover (1 - exp(-tau / mu))). */
    setMeans(summary, mu) {
      const m = [0, 0, 0, 0];
      // stored as undelta-scaled depths like the texels (the lookup multiplies by DIRECT_SCALE)
      summary.forEach((l, i) => { if (i < 4) m[i] = -Math.log(Math.max(1 - l.cover * (1 - Math.exp((-DIRECT_SCALE * l.tau) / Math.max(mu, 0.02))), 1e-4)) / DIRECT_SCALE; });
      S.mean.value.set(...m);
    },
    dispose() { target.dispose(); quad.material.dispose(); map.value = lookup.blank; if (lookup.swapped) lookup.swapped(); S.on.value = 0; S.drawn.value = 0; },
    /** Use the map (1) or not (0: no cloud; the lookup is skipped). */
    set on(v) { S.on.value = v ? 1 : 0; },
  };
}
void min;
