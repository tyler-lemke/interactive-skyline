// The clearance rule over rough ground, with three's own OrbitControls (damping, minDistance, maxDistance): a camera
// that starts clear and is dragged down into relief until it stops is never left under its clearance, at any distance
// up to the zoom limit.
//
// Written while looking for one sample 5 cm short at 30 km on the GPU (tests/e2e/cameraLimits.spec.js, "tilting to
// the limit, mountain", once). It does NOT reproduce that: over 900 random spots on smooth analytic ground the camera
// is never short, so the limiter's arithmetic is not the cause. What this ground lacks and the app's has: two height
// grids with a blended seam, a pivot ground that differs from the drawn ground, and the e2e test's own ground sampler.
// Kept as a guard on the arithmetic.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { clearanceFor, createCameraLimits } from '../../../src/interaction/cameraLimits.js';

/** mulberry32 */
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Rough ground: broad ranges 1.5 km high with ridges and gullies on them, slopes up to about 1 in 1. */
const ground = (x, z) => 900
  + 760 * Math.sin(x / 2300) * Math.cos(z / 1700)
  + 420 * Math.sin(x / 610 + z / 870)
  + 160 * Math.sin(x / 190 - z / 240)
  + 45 * Math.sin(x / 47 + 1.3) * Math.sin(z / 61);

const element = () => {
  const taker = { addEventListener() {}, removeEventListener() {} };
  return { ...taker, style: {}, ownerDocument: taker, getRootNode: () => taker };
};

function rig() {
  const camera = new THREE.PerspectiveCamera(27, 1, 5, 150000);
  const controls = new OrbitControls(camera, element());
  Object.assign(controls, { enableDamping: true, dampingFactor: 0.12, minDistance: 150, maxDistance: 30000, maxPolarAngle: THREE.MathUtils.degToRad(93.6) });
  const bounds = { minX: -1e6, maxX: 1e6, minZ: -1e6, maxZ: 1e6 };
  const limits = createCameraLimits({ camera, controls, ground, pivotGround: ground, bounds });
  return { camera, controls, limits };
}

/** Put the camera `dist` from a pivot on the ground at (x, z), `elevDeg` above it, on compass `bearingDeg`. */
function place({ camera, controls }, x, z, dist, elevDeg, bearingDeg) {
  const e = THREE.MathUtils.degToRad(elevDeg), b = THREE.MathUtils.degToRad(bearingDeg);
  controls.target.set(x, ground(x, z), z);
  camera.position.set(x + dist * Math.cos(e) * Math.sin(b), controls.target.y + dist * Math.sin(e), z + dist * Math.cos(e) * Math.cos(b));
  camera.lookAt(controls.target);
}

/** Eight drags that tilt down and turn, each left to run out in the damping. The worst shortfall under the clearance. */
function dragDown({ camera, controls }, tiltPerFrame, turnPerFrame) {
  let worst = -Infinity, at = null;
  for (let drag = 0; drag < 8; drag++) {
    controls.dispatchEvent({ type: 'start' });
    for (let i = 0; i < 30; i++) {
      if (i < 10) { controls._sphericalDelta.phi += tiltPerFrame; controls._sphericalDelta.theta += turnPerFrame; }
      controls.update();
      const p = camera.position, d = p.distanceTo(controls.target);
      const short = clearanceFor(d) - (p.y - ground(p.x, p.z));
      if (short > worst) { worst = short; at = { drag, frame: i, d: +d.toFixed(3), agl: +(p.y - ground(p.x, p.z)).toFixed(3) }; }
    }
    controls.dispatchEvent({ type: 'end' });
  }
  return { worst, at };
}

describe('the clearance over rough ground, with OrbitControls', () => {
  for (const dist of [300, 3000, 30000]) {
    it(`a camera dragged down into relief from ${dist} m keeps its clearance, 300 random spots`, () => {
      const rand = rng(20261125 + dist);
      const failures = [];
      let tried = 0, lifted = 0;
      for (let n = 0; n < 300; n++) {
        const r = rig();
        const x = (rand() - 0.5) * 40000, z = (rand() - 0.5) * 40000, bearing = rand() * 360;
        place(r, x, z, dist, 35, bearing);
        const p = r.camera.position;
        if (p.y - ground(p.x, p.z) < clearanceFor(dist)) continue; // 35 degrees is already inside a ridge here: not this test's case
        tried++;
        const { worst, at } = dragDown(r, 0.01 + rand() * 0.03, (rand() - 0.5) * 0.02);
        lifted += r.limits.stats.lifted;
        // the limiter aims 1 cm above the line; under the line by any amount is a failure
        if (worst > 0) failures.push({ n, x: Math.round(x), z: Math.round(z), bearing: Math.round(bearing), short: +worst.toFixed(4), ...at });
      }
      expect(tried, 'spots that start clear').toBeGreaterThan(200);
      expect(lifted, 'the limiter was at work').toBeGreaterThan(1000);
      expect(failures.slice(0, 5), `${failures.length} of ${tried} spots left the camera under its clearance`).toEqual([]);
    });
  }
});
