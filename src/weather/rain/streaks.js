// Rain at the camera (plan 01, section 7.10; task T7.2): streaks, drawn in the scene pass as the clouds are.
//
//   High, Ultra  instanced streak quads (the quality profile's `rain`: 16,000 and 64,000 at most) in a box that wraps
//                around the camera. A drop is fixed in the air (moving with the wind and falling at its speed), so a
//                camera that moves goes through the rain; each streak is the drop's path relative to the camera over
//                1/60 s (fall speed plus wind minus the camera's velocity: rain slants toward a moving car), at least a
//                pixel wide. The share of the drops drawn follows the rate.
//   Low          three camera-facing layers at 3, 7 and 15 m, a scrolling streak pattern each: real geometry at those
//                depths, so the scene's own depth test hides them behind anything nearer (no change to pipeline.js).
//
// Animated by the simulation's time (env.state.timeMs), so a paused clock is still and an instant is the same picture.
// Nothing is drawn inside the shelter box a mode supplies (env.precipitation.setShelter). The light on a drop: the sky
// under the clouds, the lightning flash (the strikes' schedule: its peak intensity over the distance squared), the city's
// street light (STAND-IN until phase 4's env.nodes.artificialLight: the lit streets' illuminance, marked below) and up
// to four spot illuminators a mode supplies (env.precipitation.setIlluminators: headlights, a lamp over the car).
import { Mesh, InstancedBufferGeometry, InstancedBufferAttribute, BufferAttribute, PlaneGeometry, Matrix4, Vector3, Vector4, Color, DoubleSide } from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  Fn, float, vec2, vec3, vec4, attribute, instanceIndex, normalize, cross, length, max, min, mix, fract, sin, dot, floor, abs,
  clamp, smoothstep, select, uniform, renderGroup, cameraPosition, cameraWorldMatrix, cameraProjectionMatrix, positionWorld,
  screenSize, modelWorldMatrixInverse, mod, exp, pow, If, Discard,
} from 'three/tsl';
import { exposure } from '../../render/materials/shared.js';

export const BOX_M = 20;
/** The streak's exposure: one 60 Hz frame (T7.2: length = speed x 1/60 s). */
export const EXPOSURE_S = 1 / 60;
/** A drop's width (m): the median drop's at moderate rain, before the pixel floor. */
export const DROP_M = 0.0015;
/** STAND-IN for phase 4: the street lights' illuminance on the streets of the city (lux) at full switch-on. */
export const STREET_LUX = 15;
export const STREET_FALLOFF_M = 6000;
/** The share of the drops drawn at R mm/h: (R / 10)^0.5, all of them from 10 mm/h. */
export const densityFor = (R) => (R > 0 ? Math.min(1, (R / 10) ** 0.5) : 0);
export const LAYER_DEPTHS = [3, 7, 15];
const rg = (v, name) => uniform(v).setGroup(renderGroup).setName(name);
/** A hash of a float (0..1) without sin(): sin() of large arguments is unreliable on GPUs (garbage or NaN on Metal at
 * the seeds' 1e5: every drop vanished). Dave Hoskins' hash11. */
const hash = (n, k) => {
  const p = fract(n.mul(0.1031).add(k * 0.3713));
  const q = p.mul(p.add(33.33));
  return fract(q.mul(q.add(q)));
};

/** The uniforms both kinds read. */
function lightUniforms() {
  return {
    t: rg(0, 'rsTime'), // seconds of simulation time (wrapped to a day: float precision)
    fall: rg(7, 'rsFall'),
    wind: rg(new Vector3(), 'rsWind'),
    camVel: rg(new Vector3(), 'rsCamVel'),
    ambient: rg(0, 'rsAmbient'), // lux, the sky under the clouds
    flashLux: rg(0, 'rsFlash'), // lux from the lightning at the camera
    street: rg(0, 'rsStreet'), // lux, the stand-in's strength at the centre (street switch-on x lights-out x STREET_LUX)
    shelterInv: rg(new Matrix4(), 'rsShelterInv'),
    shelterHalf: rg(new Vector3(), 'rsShelterHalf'), // 0: none
    /** tests: one drop at xyz (world), the others hidden, while w is 1 (the streak's length measured on screen) */
    probe: rg(new Vector4(0, 0, 0, 0), 'rsProbe'),
    spots: [0, 1, 2, 3].map((i) => ({
      pos: rg(new Vector4(0, 0, 0, 0), `rsSpotP${i}`), // xyz, w: candela (0 = off)
      dir: rg(new Vector4(0, -1, 0, 1), `rsSpotD${i}`), // xyz, w: cos of the half cone
      color: rg(new Color(1, 1, 1), `rsSpotC${i}`),
    })),
  };
}
/** The light (lux, rgb) arriving at a drop at world P. */
function lightAt(S, P) {
  const d = length(P.xz).div(STREET_FALLOFF_M);
  // STAND-IN: street light near the ground in the city, falling off with the distance from the centre and with height
  const street = S.street.div(d.mul(d).add(1)).mul(float(1).sub(smoothstep(10, 60, P.y)));
  let E = vec3(S.ambient.add(S.flashLux)).add(vec3(1, 0.82, 0.6).mul(street));
  for (const sp of S.spots) {
    const v = P.sub(sp.pos.xyz), dist2 = max(dot(v, v), 0.25);
    const inCone = smoothstep(sp.dir.w, sp.dir.w.add(0.02), dot(normalize(v), sp.dir.xyz));
    E = E.add(vec3(sp.color).mul(sp.pos.w.div(dist2)).mul(inCone));
  }
  return E;
}
/** Inside the shelter box (1) or not (0). */
function sheltered(S, P) {
  const q = S.shelterInv.mul(vec4(P, 1)).xyz;
  const inside = abs(q.x).lessThan(S.shelterHalf.x).and(abs(q.y).lessThan(S.shelterHalf.y)).and(abs(q.z).lessThan(S.shelterHalf.z));
  return select(S.shelterHalf.x.greaterThan(0).and(inside), float(1), float(0));
}

/** High and Ultra: `max` instanced streaks. */
export function createStreaks(maxCount) {
  const S = lightUniforms();
  const quad = new InstancedBufferGeometry();
  // corner: x along the streak (0 head, 1 tail), y across (-1, 1)
  quad.setAttribute('position', new BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3));
  quad.setIndex([0, 1, 2, 0, 2, 3]);
  // a per-instance seed: the backend draws an instanced geometry only with an instanced attribute (none: nothing drawn)
  quad.setAttribute('seed', new InstancedBufferAttribute(Float32Array.from({ length: maxCount }, (_, k) => k), 1));
  quad.instanceCount = 0;
  // double-sided: a streak's quad winds either way as seen from the camera (head to tail runs up or down the screen)
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: DoubleSide });
  material.name = 'rain streaks';
  const corner = attribute('position', 'vec3');
  const i = attribute('seed', 'float');
  // the drop: a place in the box, its own speed (drop sizes: 0.8 to 1.2 of the fall speed), moving with the air
  const h = vec3(hash(i, 1), hash(i, 2), hash(i, 3));
  const speed = S.fall.mul(hash(i, 4).mul(0.4).add(0.8));
  const vDrop = vec3(S.wind.x, speed.negate(), S.wind.z);
  const local = mod(h.mul(BOX_M).add(vDrop.mul(S.t)).sub(cameraPosition), BOX_M).sub(BOX_M / 2);
  const head = select(S.probe.w.greaterThan(0.5), S.probe.xyz, cameraPosition.add(local));
  const vRel = vDrop.sub(S.camVel);
  const tail = head.sub(vRel.mul(EXPOSURE_S));
  const along = normalize(tail.sub(head).add(vec3(0, -1e-4, 0)));
  const toCam = normalize(cameraPosition.sub(head));
  const side = normalize(cross(along, toCam));
  const dist = length(head.sub(cameraPosition));
  const pixel = float(2).div(cameraProjectionMatrix.element(1).y.mul(screenSize.y).max(1)).mul(dist);
  const width = max(float(DROP_M), pixel);
  const P = mix(head, tail, corner.x).add(side.mul(width.mul(corner.y)));
  material.positionNode = modelWorldMatrixInverse.mul(vec4(P, 1)).xyz;
  const vAcross = corner.y;
  material.colorNode = Fn(() => {
    const E = lightAt(S, positionWorld);
    // a drop refracts its whole surroundings into the eye: about their mean radiance (E / pi), brighter than a dark
    // background and nearly lost against the sky, as rain is
    return E.div(Math.PI).mul(0.9).mul(exposure);
  })();
  material.opacityNode = Fn(() => {
    If(sheltered(S, positionWorld).greaterThan(0.5), () => { Discard(); });
    If(S.probe.w.greaterThan(0.5).and(i.greaterThan(0.5)), () => { Discard(); });
    // thinner and fainter far away (the pixel floor widens a far streak: its opacity falls as the drop's share of the
    // pixel), soft across, faded at the box's edge so the wrap never pops
    const share = clamp(float(DROP_M).div(width), 0.08, 1);
    const edge = float(1).sub(smoothstep(BOX_M * 0.35, BOX_M * 0.5, dist));
    return float(0.8).mul(share).mul(float(1).sub(vAcross.mul(vAcross))).mul(edge).mul(smoothstep(0.3, 1.2, dist));
  })();
  const mesh = new Mesh(quad, material);
  mesh.name = 'rain streaks';
  mesh.frustumCulled = false;
  mesh.renderOrder = 45;
  mesh.visible = false;
  return {
    kind: 'streaks', mesh, material, uniforms: S, maxCount,
    setCount(n) { quad.instanceCount = Math.max(0, Math.min(maxCount, Math.round(n))); },
    get count() { return quad.instanceCount; },
    dispose() { quad.dispose(); material.dispose(); },
  };
}

/** Low: three camera-facing streak layers at LAYER_DEPTHS, tested against the scene's depth by being geometry there. */
export function createStreakLayers() {
  const S = lightUniforms();
  const density = rg(0, 'rsDensity');
  const meshes = LAYER_DEPTHS.map((depth, k) => {
    const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: DoubleSide });
    material.name = `rain layer ${k}`;
    const g = new PlaneGeometry(2, 2, 1, 1);
    const corner = attribute('position', 'vec3'); // x, y in -1..1
    // the plane fills the view at `depth` (from the projection, never fov and aspect: section 5.7)
    const tx = float(1).div(cameraProjectionMatrix.element(0).x), ty = float(1).div(cameraProjectionMatrix.element(1).y);
    const viewP = vec3(corner.x.mul(tx).mul(depth * 1.05), corner.y.mul(ty).mul(depth * 1.05), -depth);
    const P = cameraWorldMatrix.mul(vec4(viewP, 1)).xyz;
    material.positionNode = modelWorldMatrixInverse.mul(vec4(P, 1)).xyz;
    // the pattern: streaks in screen-sized cells, scrolling down at the fall speed's angular rate at this depth and
    // sideways with the wind relative to the camera
    const cellsX = 90 / (k + 1);
    material.colorNode = Fn(() => lightAt(S, positionWorld).div(Math.PI).mul(0.9).mul(exposure))();
    material.opacityNode = Fn(() => {
      const vRel = vec3(S.wind.x, S.fall.negate(), S.wind.z).sub(S.camVel);
      const u = corner.x.mul(cellsX).add(vRel.x.mul(S.t).div(depth).mul(cellsX * 0.1));
      const col = floor(u);
      const r = hash(col.add(k * 1000), 7);
      const v = corner.y.mul(cellsX * 0.25).add(S.t.mul(vRel.y.negate()).div(depth).mul(cellsX * 0.04)).add(r.mul(10));
      const streak = smoothstep(0.82, 1, fract(v)).mul(float(1).sub(smoothstep(0.08, 0.2, abs(fract(u).sub(0.5)))));
      const on = select(r.lessThan(density), float(1), float(0));
      return streak.mul(on).mul(0.35 / (k + 1)).mul(float(1).sub(sheltered(S, positionWorld)));
    })();
    const mesh = new Mesh(g, material);
    mesh.name = `rain layer ${k}`;
    mesh.frustumCulled = false;
    mesh.renderOrder = 45 + k;
    mesh.visible = false;
    return mesh;
  });
  return {
    kind: 'layers', meshes, uniforms: S, density,
    set visible(v) { for (const m of meshes) m.visible = v; },
    get visible() { return meshes[0].visible; },
    dispose() { for (const m of meshes) { m.geometry.dispose(); m.material.dispose(); } },
  };
}

/** The flash's illuminance (lux) at the camera from a strike: its peak intensity times the envelope over d^2. */
export function flashLux(strike, envelope, camera) {
  if (!strike || !(envelope > 0)) return 0;
  const p = strike.position;
  const d2 = (p.x - camera.x) ** 2 + (p.y - camera.y) ** 2 + (p.z - camera.z) ** 2;
  return (strike.peakCandela * envelope) / Math.max(d2, 1e4);
}
void vec2; void min; void exp; void pow; void dot;
