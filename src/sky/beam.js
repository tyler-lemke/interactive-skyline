// The Luxor Sky Beam as scattered light (plan 01, section 7.8; task T4.9). Its 39 xenon lamps of 7 kW (about 18 lit on
// a typical night) send roughly 2 x 10^10 cd straight up in a beam a third of a degree wide; what a viewer sees is that
// light scattered toward them by the air and its haze along the beam. So the beam is drawn as an integral of
// in-scattering along each view ray through a narrow vertical cone of Gaussian profile: brighter in haze, fainter
// with height as the air thins, lighting whatever stands in it.
//
//   I(theta) = I0 exp(-theta^2 / 2 sigma^2), sigma from the lamps' flux and I0 (Phi = 2 pi sigma^2 I0)
//   L = integral beta_s(h) P(scattering angle) E(p) T(viewer, p) dt, E(p) = I(r / z) / z^2 x T(apex, p)
//   with beta_s and P the atmosphere's own (molecules, the haze layer, the free troposphere) and the transmittance to
//   the viewer from the aerial-perspective volume. Where the beam is narrower than a pixel its profile is widened to
//   one, keeping the light that crosses each height (the screen-integrated radiance does not depend on the width), so
//   it never sparkles from far away.
// It belongs to Luxor (`w27858544`, the building the extra names): hidden with it, standing on its apex when it is
// dragged. On Low the extra's own mesh (luxor_beam.glb, an additive glow) stays as the stand-in; on High and Ultra
// that mesh's material is turned off (the extra itself, and src/attractions.js, are left as they are).
import { Mesh, CylinderGeometry, BackSide, AdditiveBlending, Vector3, Box3 } from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { uniform, renderGroup, Fn, positionWorld, cameraPosition, normalize, vec3, vec4, float, dot, exp, max, min, sqrt, abs, clamp, Loop, int, length, screenSize, cameraProjectionMatrix, smoothstep } from 'three/tsl';
import { exposure, cityFactor, switchOn } from '../render/materials/shared.js';
import { glowMedium, mieDensity } from './skyglow.cpu.js';

const u = (v, name) => uniform(v).setGroup(renderGroup).setName(name);
export const BEAM_DEFAULTS = Object.freeze({ peakCd: 2e10, lumens: 18 * 7000 * 35, heightM: 15000, samples: 16 });
/** sigma (rad) for a peak intensity and a flux. */
export const beamSigma = (peakCd, lumens) => Math.sqrt(lumens / (2 * Math.PI * peakCd));

/**
 * The radiance (cd/m2) a viewer at `cam` sees along `dir` from a beam standing at `apex` (world metres), with a medium
 * (skyglow.cpu.js glowMedium) and the transmittance to the viewer ignored: the CPU twin of the shader, for tests.
 */
export function beamRadianceCpu({ cam, dir, apex, peakCd, sigma, medium, heightM = BEAM_DEFAULTS.heightM, samples = 400, pixelRad = 0 }) {
  // closest approach of the ray to the axis
  const w = [cam[0] - apex[0], cam[2] - apex[2]];
  const d2 = dir[0] * dir[0] + dir[2] * dir[2];
  const tc = d2 > 1e-12 ? -(w[0] * dir[0] + w[1] * dir[2]) / d2 : 0;
  const zc = cam[1] + dir[1] * tc - apex[1];
  const width = Math.max(sigma * Math.max(zc, 10), 1) * 6 / Math.sqrt(Math.max(d2, 1e-6));
  let L = 0;
  const t0 = Math.max(0, tc - width), t1 = tc + width, dt = (t1 - t0) / samples;
  for (let s = 0; s < samples; s++) {
    const t = t0 + (s + 0.5) * dt;
    const x = cam[0] + dir[0] * t - apex[0], y = cam[1] + dir[1] * t, z = cam[2] + dir[2] * t - apex[2];
    const zz = y - apex[1];
    if (zz <= 1 || zz > heightM) continue;
    const r = Math.hypot(x, z);
    const sig = Math.max(sigma * zz, pixelRad * t);
    const E = (peakCd * sigma * sigma * zz * zz / (sig * sig)) * Math.exp(-(r * r) / (2 * sig * sig)) / (zz * zz);
    const h = y; // above the ground
    const ray = medium.ray * medium.rayBase * Math.exp(-h / medium.rayH);
    const mie = medium.mieSca * mieDensity(medium, h) + medium.bgSca * Math.exp(-h / medium.bgH);
    const c = -dir[1]; // light travels up; toward the viewer is -dir
    const g = medium.g, g2 = g * g;
    const pr = (3 / (16 * Math.PI)) * (1 + c * c);
    const pm = ((3 / (8 * Math.PI)) * (1 - g2) * (1 + c * c)) / ((2 + g2) * Math.pow(1 + g2 - 2 * g * c, 1.5));
    L += (ray * pr + mie * pm) * E * dt;
  }
  return L;
}

export function createBeam({ atm, scene, peakCd = BEAM_DEFAULTS.peakCd, lumens = BEAM_DEFAULTS.lumens, heightM = BEAM_DEFAULTS.heightM }) {
  const sigma = beamSigma(peakCd, lumens);
  const U = {
    apex: u(new Vector3(0, -1e6, 0), 'beamApex'),
    peak: u(peakCd, 'beamPeak'),
    sigma: u(sigma, 'beamSigma'),
    on: u(0, 'beamOn'),
  };
  const A = atm.U; // the medium's uniforms (per km)
  const geo = new CylinderGeometry(Math.tan(4 * sigma) * heightM + 30, 30, heightM, 32, 1, true);
  geo.translate(0, heightM / 2, 0);
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, depthTest: true, fog: false, blending: AdditiveBlending, side: BackSide });
  material.colorNode = Fn(() => {
    const v = normalize(positionWorld.sub(cameraPosition));
    const cam = cameraPosition;
    const wx = cam.x.sub(U.apex.x), wz = cam.z.sub(U.apex.z);
    const d2 = max(v.x.mul(v.x).add(v.z.mul(v.z)), 1e-6);
    const tc = max(wx.mul(v.x).add(wz.mul(v.z)).negate().div(d2), 0);
    const zc = max(cam.y.add(v.y.mul(tc)).sub(U.apex.y), 10);
    const pixel = float(2).div(cameraProjectionMatrix.element(1).y.mul(screenSize.y).max(1));
    const sigR = max(U.sigma.mul(zc), pixel.mul(tc).mul(0.7));
    const half = sigR.mul(4).div(sqrt(d2));
    const t0 = max(tc.sub(half), 0), dt = half.mul(2).div(BEAM_DEFAULTS.samples);
    const L = float(0).toVar();
    // the medium at a height above the ground (km uniforms, per km -> per m)
    const seaKm = A.bottomRadius.sub(A.seaRadius);
    Loop({ start: int(0), end: int(BEAM_DEFAULTS.samples) }, ({ i }) => {
      const t = t0.add(float(i).add(0.5).mul(dt));
      const p = cam.add(v.mul(t));
      const zz = p.y.sub(U.apex.y);
      const r = length(vec3(p.x.sub(U.apex.x), 0, p.z.sub(U.apex.z)));
      const sig = max(U.sigma.mul(max(zz, 1)), pixel.mul(t).mul(0.7));
      // flux crossing height zz is constant: E = I0 sigma^2 / sig^2 x exp(-r^2 / 2 sig^2)
      const E = U.peak.mul(U.sigma.mul(U.sigma)).div(sig.mul(sig)).mul(exp(r.mul(r).div(sig.mul(sig).mul(-2))));
      const hKm = max(p.y, 0).div(1000);
      const ray = A.rayleighScattering.y.mul(exp(hKm.add(seaKm).negate().div(A.rayleighScaleHeight)));
      // the aerosol layer ends at its top, faded out below it (the sky branch's decision 34; atmosphere/nodes.js)
      const fade = float(1).sub(smoothstep(A.mieTop.sub(A.mieTopFade), A.mieTop, hKm));
      const mieD = exp(min(hKm, A.mieTop).negate().div(A.mieScaleHeight)).mul(fade).mul(fade);
      const mie = A.mieScattering.y.mul(mieD).add(A.bgScattering.y.mul(exp(hKm.negate().div(A.bgScaleHeight))));
      const c = v.y.negate();
      const g = A.miePhaseG, g2 = g.mul(g);
      const pr = c.mul(c).add(1).mul(3 / (16 * Math.PI));
      const pm = float(3 / (8 * Math.PI)).mul(float(1).sub(g2)).mul(c.mul(c).add(1)).div(g2.add(2).mul(max(g2.add(1).sub(g.mul(2).mul(c)), 1e-6).pow(1.5)));
      const inside = zz.greaterThan(1).and(zz.lessThan(heightM));
      L.addAssign(inside.select(ray.mul(pr).add(mie.mul(pm)).mul(E).mul(dt).div(1000), float(0)));
    });
    // dimmed by the haze between the viewer and the beam (the aerial-perspective volume's transmittance)
    const T = atm.froxels.aerialPerspective(cam.add(v.mul(tc))).a;
    const rgb = vec3(0.93, 0.97, 1.12); // xenon, slightly blue of white (luminance 1)
    return vec4(rgb.mul(L).mul(T).mul(exposure).mul(cityFactor).mul(switchOn.signs).mul(U.on), 1);
  })();
  void abs; void min; void clamp; void dot;
  const mesh = new Mesh(geo, material);
  mesh.name = 'luxor beam (scattered)';
  mesh.frustumCulled = false;
  mesh.renderOrder = 10;
  mesh.visible = false;
  mesh.raycast = () => {};
  scene.add(mesh);

  const box = new Box3();
  let extra = null, owner = null;
  const beam = {
    mesh, uniforms: U, sigma,
    /** Tie to the extra (the Luxor Sky Beam object) and its building entry (tall entry or null). */
    attach(object, building) { extra = object; owner = building; },
    get attached() { return !!extra; },
    /**
     * The CPU twin (tests): the radiance (cd/m2, before the haze's transmittance and the switch-on states) a camera
     * at `cam` sees along unit `dir`, with the atmosphere's medium and the pixel widening of a camera whose pixel
     * subtends `pixelRad`.
     */
    radianceCpu(cam, dir, pixelRad = 0) {
      return beamRadianceCpu({ cam, dir, apex: U.apex.value.toArray(), peakCd: U.peak.value, sigma, medium: glowMedium(atm.params), heightM, pixelRad: pixelRad * 0.7 });
    },
    /**
     * Per frame: follow the extra (its building's hide and move are already applied to it by src/attractions.js), on
     * High and Ultra draw the scattered beam and turn the stand-in's material off; on Low the reverse.
     */
    update({ physical = true, night = true }) {
      if (!extra) { mesh.visible = false; return; }
      const shown = extra.visible && night && (!owner || owner.mesh.visible);
      extra.updateMatrixWorld(true);
      box.setFromObject(extra);
      // the stand-in mesh's base is the apex of the pyramid
      U.apex.value.set((box.min.x + box.max.x) / 2, box.min.y, (box.min.z + box.max.z) / 2);
      mesh.position.copy(U.apex.value);
      mesh.updateMatrixWorld(true);
      mesh.visible = shown && physical;
      U.on.value = mesh.visible ? 1 : 0;
      extra.traverse((o) => { if (o.material) o.material.visible = !physical; });
    },
  };
  return beam;
}
