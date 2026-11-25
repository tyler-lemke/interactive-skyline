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
import { QuadMesh, MeshBasicNodeMaterial, RenderTarget, HalfFloatType, RGBAFormat, LinearFilter, ClampToEdgeWrapping } from 'three/webgpu';
import { DIRECT_SCALE } from './light.js';
import { Fn, uv, uniform, renderGroup, float, vec2, vec3, vec4, sqrt, max, min, dot, length, exp, clamp, smoothstep, texture, Loop, int, select } from 'three/tsl';

const rg = (v, name) => uniform(v).setGroup(renderGroup).setName(name);

/** Sizes and extents by quality level (texels a side, metres). Low uses fewer steps and texels (software rendering). */
export const SHADOW_MAP = { low: { size: 512, extentM: 80000, steps: 4 }, high: { size: 1024, extentM: 80000, steps: 8 }, ultra: { size: 1024, extentM: 80000, steps: 12 } };

/**
 * @param {ReturnType<import('./nodes.js').createCloudNodes>} cn
 */
export function createCloudShadowMap(cn, { level = 'high' } = {}) {
  const { U } = cn;
  let cfg = SHADOW_MAP[level] || SHADOW_MAP.high;
  const S = {
    centre: rg(new Vector2(), 'csCentre'),
    extent: rg(cfg.extentM, 'csExtent'),
    /** the light the shadows are cast from (world, unit, toward it) */
    light: rg(new Vector3(0, 1, 0), 'csLight'),
    /** the scene ground's radius from the planet's centre (sea radius + city base) */
    groundR: rg(7433453, 'csGroundR'),
    /** each layer's mean optical depth along the light (beyond the square), one per channel */
    mean: rg(new Vector4(), 'csMean'),
    /** 1 once drawn (before that the lookup is the mean) */
    drawn: rg(0, 'csDrawn'),
  };
  const make = (size) => {
    const t = new RenderTarget(size, size, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, generateMipmaps: false });
    t.texture.wrapS = t.texture.wrapT = ClampToEdgeWrapping;
    return t;
  };
  let target = make(cfg.size);
  const map = texture(target.texture);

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
      return vec4(taus[0], taus[1], taus[2], taus[3]);
    })();
    return new QuadMesh(material);
  };
  let quad = makePass(cfg.steps);

  /**
   * Each layer's optical depth along the light above a world position (vec4, one layer a channel): `Q` the position
   * relative to the planet's centre (vec3 node). Beyond the square, the layers' means.
   */
  function depthsAt(Q) {
    const r = length(Q);
    const up = Q.div(r);
    const alt = r.sub(U.seaR);
    const mu = max(dot(up, S.light), 0.02);
    const agl = max(r.sub(S.groundR), 0);
    // back along the light to the ground, where the texel's ray starts
    const G = Q.xz.sub(S.light.xz.mul(agl.div(mu)));
    const p = G.sub(S.centre).div(S.extent).add(0.5);
    const inside = float(1).sub(smoothstep(0.4, 0.5, max(p.sub(0.5).abs().x, p.sub(0.5).abs().y))).mul(S.drawn);
    const d = mix4(S.mean, map.sample(clamp(p, 0, 1)).level(0), inside);
    // the share of each layer above the position
    const w = vec4(...[0, 1, 2, 3].map((i) => { const L = U.layerSets[i]; return clamp(L.top.sub(alt).div(max(L.top.sub(L.base), 1)), 0, 1); }));
    return d.mul(w);
  }
  const mix4 = (a, b, f) => a.add(b.sub(a).mul(f));

  // world -> planet-centred: the centre is (0, -groundR, 0) in world metres
  const centreOffset = () => vec3(0, S.groundR, 0);
  /** 0..1: the key light's transmittance through cloud at a world position (vec3 node); the direct beam's depth is delta-scaled (light.js). */
  const transmittanceAt = (posWorld) => exp(dot(depthsAt(posWorld.add(centreOffset())), vec4(1)).mul(-DIRECT_SCALE));

  const last = { light: new Vector3(), centre: new Vector2(NaN, NaN), disp: [], key: '' };
  return {
    uniforms: S, get target() { return target; }, map, depthsAt, transmittanceAt,
    /** 0..1 transmittance at a world position, with only the layers whose channel is set in `mask` (vec4 node). */
    transmittanceMasked(posWorld, mask) { return exp(dot(depthsAt(posWorld.add(centreOffset())), mask).mul(-DIRECT_SCALE)); },
    get config() { return cfg; },
    /** Draw again on the next update (its pipeline was not ready when it last drew). */
    invalidate() { last.key = ''; },
    setLevel(lv) {
      const next = SHADOW_MAP[lv] || SHADOW_MAP.high;
      if (next === cfg) return;
      const rebuildPass = next.steps !== cfg.steps;
      cfg = next;
      S.extent.value = cfg.extentM;
      if (target.width !== cfg.size) { target.dispose(); target = make(cfg.size); map.value = target.texture; }
      if (rebuildPass) { quad.material.dispose(); quad = makePass(cfg.steps); }
      last.key = '';
    },
    /**
     * Draw if anything moved. `camPos` world camera position, `light` world unit vector, `layers` the cloudField
     * layers, `key` a string that changes with the weather. Returns whether it drew.
     */
    update(renderer, { camPos, light, layers, key, groundR }) {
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
      quad.render(renderer);
      renderer.setRenderTarget(previous);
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
    dispose() { target.dispose(); quad.material.dispose(); },
  };
}
void min;
