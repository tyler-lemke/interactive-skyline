// The cloud-to-ground bolt (plan 01, section 7.10; T7.5's drawing): the channel and its branches as bright ribbons in
// HDR for the strokes' duration, from the geometry src/weather/lightning.js grows from the seed (growBolt), so a bolt is
// the same after a scrub back to its time and on both backends.
//
// Each segment of the channel is an instanced camera-facing quad (the main channel 4 m wide, branches 2 m, at least a
// pixel and a half). Its luminance is the flash's peak intensity over the channel's area seen side-on (a few hundred
// thousand cd/m2 for a 3 km channel: far above the sky, which the bloom spreads), times the flash's envelope at the
// moment (lightning.js envelope: the strokes' pulses, the light rising over at least 33 ms), or the slow glow with
// "Reduce flashes" or prefers-reduced-motion.
import { Mesh, InstancedBufferGeometry, InstancedBufferAttribute, BufferAttribute, AdditiveBlending, DoubleSide, Vector3 } from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  float, vec3, vec4, attribute, normalize, cross, length, max, mix, uniform, renderGroup, cameraPosition, cameraProjectionMatrix,
  screenSize, modelWorldMatrixInverse, smoothstep, abs,
} from 'three/tsl';
import { exposure } from '../../render/materials/shared.js';
import { growBolt, envelope, glowEnvelope } from '../lightning.js';

export const MAX_SEGMENTS = 2048;
export const CHANNEL_M = 4, BRANCH_M = 2;
/** The channel's drawn luminance as a share of the flash's intensity over its area (tuned: the full value, about
 * 2e5 cd/m2, floods the bloom at night into a glowing worm a hundred pixels wide; a twentieth draws a thin bright
 * channel with a glow, as night photographs show it). The flash's light on the scene keeps the full intensity. */
export const DRAWN_SHARE = 0.05;
/** The colour of a lightning channel: a hot, slightly blue white (assumed). */
export const BOLT_RGB = [0.82, 0.88, 1];

/** One bolt's mesh: up to MAX_SEGMENTS segments, filled from growBolt's lines. */
function boltMesh() {
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const a = new InstancedBufferAttribute(new Float32Array(MAX_SEGMENTS * 3), 3);
  const b = new InstancedBufferAttribute(new Float32Array(MAX_SEGMENTS * 3), 3);
  const w = new InstancedBufferAttribute(new Float32Array(MAX_SEGMENTS), 1);
  g.setAttribute('segA', a); g.setAttribute('segB', b); g.setAttribute('segW', w);
  g.instanceCount = 0;
  const radiance = uniform(0).setGroup(renderGroup).setName('boltRadiance'); // cd/m2 now (envelope applied)
  const m = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: DoubleSide, blending: AdditiveBlending });
  m.name = 'lightning bolt';
  const corner = attribute('position', 'vec3');
  const A = attribute('segA', 'vec3'), B = attribute('segB', 'vec3'), W = attribute('segW', 'float');
  const P0 = mix(A, B, corner.x);
  const along = normalize(B.sub(A));
  const side = normalize(cross(along, normalize(cameraPosition.sub(P0))));
  const dist = length(P0.sub(cameraPosition));
  const pixel = float(2).div(cameraProjectionMatrix.element(1).y.mul(screenSize.y).max(1)).mul(dist);
  const width = max(W, pixel.mul(1.5));
  m.positionNode = modelWorldMatrixInverse.mul(vec4(P0.add(side.mul(width.mul(corner.y))), 1)).xyz;
  // a channel narrower than its drawn width (far away) keeps its light: the radiance falls as the width grows
  const v = corner.y;
  m.colorNode = vec3(...BOLT_RGB).mul(radiance).mul(W.div(width)).mul(float(1).sub(smoothstep(0.4, 1, abs(v)))).mul(exposure);
  m.opacityNode = float(1);
  const mesh = new Mesh(g, m);
  mesh.name = 'lightning bolt';
  mesh.frustumCulled = false;
  mesh.renderOrder = -9; // after the clouds and the rain's sky pass (it is in front of them), before anything nearer
  mesh.visible = false;
  return {
    mesh, radiance,
    fill(lines) {
      let n = 0;
      lines.forEach((pts, li) => {
        for (let i = 0; i + 1 < pts.length && n < MAX_SEGMENTS; i++, n++) {
          a.setXYZ(n, pts[i].x, pts[i].y, pts[i].z); b.setXYZ(n, pts[i + 1].x, pts[i + 1].y, pts[i + 1].z);
          w.setX(n, li === 0 ? CHANNEL_M : BRANCH_M);
        }
      });
      a.needsUpdate = b.needsUpdate = w.needsUpdate = true;
      g.instanceCount = n;
      let len = 0;
      for (const p of lines[0].slice(1).map((q, i) => [lines[0][i], q])) len += Math.hypot(p[1].x - p[0].x, p[1].y - p[0].y, p[1].z - p[0].z);
      return len;
    },
    dispose() { g.dispose(); m.dispose(); },
  };
}

/**
 * The bolts now showing. `seed()` the lightning's seed, `groundM` the ground above sea level (strikes carry heights
 * above sea level; the world's y is above the ground). Two meshes: two bolts can overlap in time at most (the cap's
 * third of a second between flashes, a flash's light lasting under a second).
 */
export function createBolts(scene, { seed, groundM }) {
  const slots = [boltMesh(), boltMesh()];
  for (const s of slots) scene.add(s.mesh);
  const shown = [null, null]; // strike ids
  const lengths = [0, 0];
  return {
    meshes: slots.map((s) => s.mesh),
    /**
     * `strikes`: the cloud-to-ground flashes of the last second and a half; `t` now (ms); `reduced`: the slow glow.
     * Returns the brightest envelope drawn (0..1).
     */
    update(strikes, t, reduced = false) {
      const live = strikes.filter((f) => f.kind === 'cloud-ground')
        .map((f) => ({ f, e: (reduced ? glowEnvelope : envelope)(f, t) }))
        .filter((x) => x.e > 1e-3)
        .sort((p, q) => q.e - p.e).slice(0, 2);
      let peak = 0;
      slots.forEach((slot, i) => {
        const x = live[i];
        if (!x) { slot.mesh.visible = false; shown[i] = null; return; }
        if (shown[i] !== x.f.id) {
          const p = x.f.position, top = { x: p.x, y: x.f.cloudBaseM - groundM, z: p.z }, ground = { x: p.x, y: 0, z: p.z };
          // the channel leans: its top a few hundred metres from the strike point (from the seed, so the same bolt again)
          const lean = (k) => ((Math.sin(x.f.timeMs * 0.001 + k) + 1) / 2 - 0.5) * 800;
          top.x += lean(1); top.z += lean(2);
          lengths[i] = slot.fill(growBolt(seed(), x.f.id, top, ground));
          shown[i] = x.f.id;
        }
        // the channel's luminance: the flash's intensity over its side-on area
        slot.radiance.value = (x.f.peakCandela / Math.max(lengths[i] * CHANNEL_M, 1)) * x.e * DRAWN_SHARE;
        slot.mesh.visible = true;
        peak = Math.max(peak, x.e);
      });
      return peak;
    },
    dispose() { for (const s of slots) { scene.remove(s.mesh); s.dispose(); } },
  };
}
void Vector3;
