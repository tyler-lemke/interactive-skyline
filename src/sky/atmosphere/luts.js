// The atmosphere's tables on the GPU (plan 01, section 7.4; tasks T3.2 and T3.3): fragment passes into half-float
// targets, so they run on both backends.
//   transmittance     256 x 64, (r, mu) in Bruneton's layout, 64 samples          rebuilt when the medium changes
//   multiple scatter  32 x 32, (sun cosine stretched at the horizon, altitude),     rebuilt when the medium changes
//                     64 directions x 20 samples
//   sky view          192 x 108 (Ultra 384 x 216), azimuth from the light x a       rebuilt when the light, the
//                     latitude stretched around the horizon, 30 samples; one for    camera's altitude, the medium or
//                     the Sun and one for the Moon                                  the light's strength changes
// The same formulas as src/sky/atmosphere/cpu.js; tests/e2e/atmosphereLuts.spec.js compares them texel by texel.
// Adapted from Hillaire's reference (MIT, Copyright (c) 2020 Epic Games, Inc.) by way of @pmndrs/sky (MIT,
// Copyright (c) 2026 Dennis Smolek); see LICENSES.md.
import { Vector3 } from 'three';
import { RenderTarget, QuadMesh, MeshBasicNodeMaterial, HalfFloatType, RGBAFormat, LinearFilter, ClampToEdgeWrapping } from 'three/webgpu';
import {
  Fn, uv, float, vec2, vec3, vec4, sqrt, max, min, clamp, exp, cos, acos, select, Loop, int, floor, uniform, renderGroup,
} from 'three/tsl';
import { TRANSMITTANCE_SIZE, TRANSMITTANCE_SAMPLES, MULTISCATTER_SIZE, MULTISCATTER_DIRECTIONS, MULTISCATTER_SAMPLES, MS_STORAGE_SCALE } from './cpu.js';
import { integrateNode } from './nodes.js';
import { SKY_LUX_RGB } from './params.js';

export const SKY_VIEW_SAMPLES = 30;

export function lutTarget(w, h) {
  const t = new RenderTarget(w, h, { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, generateMipmaps: false });
  t.texture.wrapS = t.texture.wrapT = ClampToEdgeWrapping;
  return t;
}

const coordToUnit = (c, n) => c.sub(0.5 / n).div(1 - 1 / n);

/** The transmittance table's pass. */
function transmittancePass(U, A) {
  const [W, H] = TRANSMITTANCE_SIZE;
  const material = new MeshBasicNodeMaterial();
  material.fragmentNode = Fn(() => {
    const xMu = clamp(coordToUnit(uv().x, W), 0, 1), xR = clamp(coordToUnit(uv().y, H), 0, 1);
    const rho = U.horizonH.mul(xR);
    const r = sqrt(rho.mul(rho).add(U.bottomRadius.mul(U.bottomRadius)));
    const dMin = U.topRadius.sub(r), dMax = rho.add(U.horizonH);
    const d = dMin.add(xMu.mul(dMax.sub(dMin)));
    const mu = select(d.lessThanEqual(0), float(1), clamp(U.horizonH.mul(U.horizonH).sub(rho.mul(rho)).sub(d.mul(d)).div(r.mul(d).mul(2)), -1, 1));
    const tMax = A.distanceToTop(r, mu);
    const od = vec3(0).toVar();
    const N = TRANSMITTANCE_SAMPLES;
    Loop({ start: int(0), end: int(N) }, ({ i }) => {
      const a = float(i).div(N), b = float(i).add(1).div(N);
      const t = tMax.mul(a.mul(a).add(b.mul(b).sub(a.mul(a)).mul(0.5))), dt = tMax.mul(b.mul(b).sub(a.mul(a)));
      const ri = sqrt(r.mul(r).add(t.mul(t)).add(r.mul(mu).mul(t).mul(2)));
      od.addAssign(A.extinctionAt(ri).mul(dt));
    });
    return vec4(exp(od.negate()), 1);
  })();
  return new QuadMesh(material);
}

/** The multiple-scattering table's pass (Hillaire's NewMultiScattCS as a fragment pass). */
function multiScatterPass(U, A, transmittance) {
  const [W, H] = MULTISCATTER_SIZE;
  const n = Math.round(Math.sqrt(MULTISCATTER_DIRECTIONS));
  const material = new MeshBasicNodeMaterial();
  material.fragmentNode = Fn(() => {
    const x = clamp(coordToUnit(uv().x, W), 0, 1), y = clamp(coordToUnit(uv().y, H), 0, 1);
    const s = x.sub(0.5).mul(2);
    const muS = s.sign().mul(s).mul(s);
    const r = U.bottomRadius.add(y.mul(U.topRadius.sub(U.bottomRadius)));
    const pos = vec3(0, max(r, U.bottomRadius.add(0.001)), 0);
    const light = vec3(sqrt(max(muS.mul(muS).oneMinus(), 0)), muS, 0);
    const L = vec3(0).toVar(), f = vec3(0).toVar();
    Loop({ start: int(0), end: int(n * n) }, ({ i }) => {
      const ia = floor(float(i).div(n)), ib = float(i).sub(ia.mul(n));
      const theta = ia.add(0.5).mul((2 * Math.PI) / n), phi = acos(float(1).sub(ib.add(0.5).mul(2 / n)));
      const dir = vec3(cos(theta).mul(phi.sin()), cos(phi), theta.sin().mul(phi.sin()));
      const res = integrateNode(A, U, { pos, dir, lights: [{ dir: light, weight: float(1) }], transmittance, samples: MULTISCATTER_SAMPLES, iso: true, ground: true });
      L.addAssign(res.L.div(n * n));
      f.addAssign(res.f.div(n * n));
    });
    return vec4(L.div(float(1).sub(min(f, vec3(0.999)))).mul(MS_STORAGE_SCALE), 1);
  })();
  return new QuadMesh(material);
}

/**
 * The sky-view layout (Hillaire 2020, section 5.3, with @pmndrs/sky's sub-texel corrections): u = sqrt((1 - cos
 * azimuth from the light) / 2), v = the zenith angle stretched quadratically toward the horizon, sky in the lower half
 * and ground in the upper. `rc` is the viewer's radius (node, km).
 */
export function skyViewParamsFromUv(A, rc, uvn, [W, H]) {
  const uc = clamp(coordToUnit(uvn.x, W), 0, 1), vc = clamp(coordToUnit(uvn.y, H), 0, 1);
  const beta = acos(clamp(A.rhoOf(rc).div(rc), -1, 1));
  const zh = float(Math.PI).sub(beta);
  const ca = float(1).sub(vc.mul(2));
  const above = cos(zh.mul(float(1).sub(ca.mul(ca))));
  const cb = vc.mul(2).sub(1);
  const below = cos(zh.add(beta.mul(cb.mul(cb))));
  const viewZenithCos = select(vc.lessThan(0.5), above, below);
  const lightViewCos = uc.mul(uc).mul(2).sub(1).negate();
  return { viewZenithCos, lightViewCos };
}

export function skyViewUvFromParams(A, rc, viewZenithCos, lightViewCos, [W, H]) {
  const beta = acos(clamp(A.rhoOf(rc).div(rc), -1, 1));
  const zh = float(Math.PI).sub(beta);
  const vz = acos(clamp(viewZenithCos, -1, 1));
  const ground = A.intersectsGround(rc, viewZenithCos);
  const vSky = float(1).sub(sqrt(max(float(1).sub(vz.div(max(zh, 1e-6))), 0))).mul(0.5);
  const vGround = sqrt(max(vz.sub(zh).div(max(beta, 1e-6)), 0)).mul(0.5).add(0.5);
  const v = select(ground, vGround, vSky);
  const u = sqrt(clamp(lightViewCos.negate().mul(0.5).add(0.5), 0, 1));
  return vec2(u.mul(1 - 1 / W).add(0.5 / W), v.mul(1 - 1 / H).add(0.5 / H));
}

/**
 * A sky-view table's pass for one light. Its uniforms: `rc` (the viewer's radius, km), `muS` (the light's zenith
 * cosine at the viewer), `weight` (rgb: luminance per unit radiance per unit irradiance x the light's strength
 * relative to the Sun x the exposure at build time; see index.js), `emission` (an extra rgb term added along the
 * ray: airglow, T3.7, a function of the sample's altitude in km).
 */
function skyViewPass(U, A, transmittance, ms, size, { emission = null } = {}) {
  const rc = uniform(U.bottomRadius.value + 0.001).setGroup(renderGroup);
  const muS = uniform(1).setGroup(renderGroup);
  const w = uniform(new Vector3(1, 1, 1)).setGroup(renderGroup);
  const material = new MeshBasicNodeMaterial();
  material.fragmentNode = Fn(() => {
    const { viewZenithCos, lightViewCos } = skyViewParamsFromUv(A, rc, uv(), size);
    const pos = vec3(0, rc, 0);
    const light = vec3(sqrt(max(muS.mul(muS).oneMinus(), 0)), muS, 0);
    const s = sqrt(max(viewZenithCos.mul(viewZenithCos).oneMinus(), 0));
    const dir = vec3(s.mul(lightViewCos), viewZenithCos, s.mul(sqrt(max(lightViewCos.mul(lightViewCos).oneMinus(), 0))));
    const res = integrateNode(A, U, { pos, dir, lights: [{ dir: light, weight: w }], transmittance, ms, samples: SKY_VIEW_SAMPLES, ground: true });
    let L = res.L;
    if (emission) L = L.add(emission({ pos, dir, U, A }));
    return vec4(L, 1);
  })();
  return { quad: new QuadMesh(material), rc, muS, weight: w };
}

/**
 * All the tables. `size.skyView` follows the quality profile. Build methods draw into the targets; they leave the
 * renderer's target as they found it.
 */
export function createLuts(renderer, U, A, { skyViewSize = [192, 108], emission = null } = {}) {
  const transmittance = lutTarget(...TRANSMITTANCE_SIZE);
  const ms = lutTarget(...MULTISCATTER_SIZE);
  const tPass = transmittancePass(U, A);
  const msPass = multiScatterPass(U, A, transmittance.texture);
  const views = [0, 1].map(() => lutTarget(...skyViewSize));
  const viewPasses = [0, 1].map((k) => skyViewPass(U, A, transmittance.texture, ms.texture, skyViewSize, { emission: k === 0 ? emission : null }));
  const draw = (quad, target) => {
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    quad.render(renderer);
    renderer.setRenderTarget(previous);
  };
  return {
    transmittance, ms, views, viewPasses, skyViewSize,
    /** Sky radiance per unit solar irradiance -> luminance (cd/m2, linear sRGB) for a Sun of unit strength. */
    skyLux: SKY_LUX_RGB,
    buildTransmittance() { draw(tPass, transmittance); },
    buildMultiScatter() { draw(msPass, ms); },
    /** Sky view k (0: the Sun, 1: the Moon) for a viewer at radius rcKm, the light at zenith cosine muS. */
    buildSkyView(k, { rcKm, muS, weight }) {
      const p = viewPasses[k];
      p.rc.value = rcKm; p.muS.value = muS; p.weight.value.set(weight[0], weight[1], weight[2]);
      draw(p.quad, views[k]);
    },
    dispose() {
      for (const t of [transmittance, ms, ...views]) t.dispose();
      for (const q of [tPass, msPass, ...viewPasses.map((p) => p.quad)]) q.material.dispose();
    },
  };
}
