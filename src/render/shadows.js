// Shadows (plan 01, sections 7.6 and 11.6; task T3.6): cascades that follow the camera, a far terrain shadow over the
// registered height fields, and local cascades for a hero object, all hung on the one key light (sky.sun) and drawn
// on demand.
//
//   cascades       2 / 3 / 4 by preset (at most Low's count on a software rasterizer), from the roofs (or the camera at
//                  street level) out to maxFarM = clamp(4 h + 2 km, 3 km, preset); off above 6 km. Each is a square of
//                  its slice's diameter in light space, centred on the slice's part between the lowest caster and the
//                  highest roof, on a texel grid that never moves (snapped by 32 texels, with 32 texels of padding),
//                  and redrawn only when the view leaves it, the light turns (0.1 degree for the first cascade, 0.4
//                  for the others, staggered while it moves), or an edit touches it. The fades between cascades and
//                  at the far end are in the shader, which reads one node (CascadeShadowNode) set as the key light's
//                  shadowNode; it multiplies the far terrain shadow in, and the local cascades by min().
//   far terrain    a fragment pass per height field marching toward the key light over all the fields (the finest that
//                  holds each step's point), one texel per height sample (on a software rasterizer the coarse field
//                  only, at an eighth: see TERRAIN); redrawn when the light turned 0.2 degree below 25 degrees of altitude (1 degree above),
//                  in bands of a fixed texel-step budget between frames, double-buffered, never inside a frame (the
//                  first one starts while the app is still loading); sampled by env.nodes.terrainShadow (src/render/terrainShadowNode.js).
//   local cascades addLocalCascade(object, { radiusM }): a tight square around the object, redrawn when it or the
//                  light moves. One on Low, two on High and Ultra (their slots exist in the shader from the start).
//
// Frame step 50 (section 5.5) fits and schedules; the passes themselves are drawn by three's ShadowNode inside the
// next scene pass, once per flagged cascade. renderer.shadowMap.needsUpdate = true (src/render/shadowCompat.js) asks
// for every cascade, except in the same task as an edit, which asks only for the cascades holding the buildings that
// changed. The classic renderer (?renderer=legacy) keeps its single shadow map: createShadows() then only reports.
import {
  ShadowBaseNode, Object3D, Vector3, Vector4, Box3, DataTexture, HalfFloatType, RedFormat, LinearFilter, ClampToEdgeWrapping,
  RenderTarget, Mesh, BufferGeometry, Float32BufferAttribute, OrthographicCamera, MeshBasicNodeMaterial, DataUtils, NodeUpdateType, Color,
} from 'three/webgpu';
import {
  Fn, If, Loop, float, vec2, vec4, uniform, positionView, positionWorld, positionGeometry, uv, min, max, mix, shadow as shadowFn,
  context, renderGroup, texture, reference, int,
  screenUV,
} from 'three/tsl';
import {
  maxFarM, startDepthM, cascadeSplits, cascadeWindows, lightBasis, fromLight, toLight, sliceCorners, clipToSlab, diameter,
  requiredRegion, fitCascade, fitHolds, lightRect, fitContains, boxCorners, planRedraws, angleDeg, LIGHT_SAME_DEG,
  LIGHT_STEP_DEG, PENUMBRA_TAN, terrainStepDeg, SNAP_TEXELS,
} from './shadowMath.js';
import { terrainSlots, TERRAIN_SLOTS, SLOT_TEXELS, terrainShadowNode, terrainShadowStrength, slotUv, EMPTY_HEIGHTS } from './terrainShadowNode.js';
import { setShadowTarget } from './shadowCompat.js';
import { PROFILES } from './quality.js';
import { curveDrop } from '../core/earth.js';

const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|microsoft basic|lavapipe/i;
const INACTIVE = 1e9;
/** The far terrain shadow's march: steps along the ray, and how far it looks. */
// On a software rasterizer (SwiftShader) a band of the march that runs for seconds loses the WebGL context (the canvas
// goes blank): there the march takes only the coarse field, one texel per 8 height samples, 64 steps from 200 m (fewer
// steps alias with the crests: the CPU twin at 48 steps misses the Spring Mountains at 19:40 on 21 June), in bands of
// at most 1e5 texel-steps.
const TERRAIN = { steps: 96, maxDistM: 80000, softwareSteps: 64, softwareDownsample: 8, softwareT0M: 200, softwareBudget: 1e5, softwareMinStepM: 50 };

/**
 * The far terrain shadow is multiplied into the key light's shadow here, so every material that receives shadows gets
 * mountain shadows without other changes. A light node that already multiplies env.nodes.terrainShadow() into the key
 * light (section 11.5's keyLight(), phase 3's atmosphere light) must set this to false, or the terrain shadow counts
 * twice. Read when the node is built.
 */
export const shadowOptions = { terrainInKeyShadow: true };

/**
 * Percentage-closer filtering locked to the shadow map, not to the screen: four hardware-filtered comparisons at
 * half a texel (times the shadow's radius) around the lookup, a smooth 3 x 3-texel tent. three's PCF filter rotates
 * its taps by screen-space noise, so a sub-pixel camera move re-dithers every shadow edge; with sharp cascades that
 * showed as flipping pixels along edges (tools/stability/survey.mjs).
 */
/** One hardware-filtered comparison (a 2 x 2-texel bilinear): the filter on a software rasterizer. */
const bilinearPcf = Fn(({ depthTexture, shadowCoord }) => texture(depthTexture, shadowCoord.xy).compare(shadowCoord.z));
/**
 * The tent while `tentOn` is 1, one hardware-filtered tap while it is 0, chosen per frame by a branch on a uniform (no
 * new programs): createShadows sets it to 1 while the Sun is the key and to 0 for the Moon, whose light under the
 * city's own is too faint for the tent's softer edge to show (the joined phase 3, 25 November: the tent's taps were the
 * largest cost of Salt Lake City's night scenes on the WebGL2 backend).
 */
export const tentOn = uniform(1).setGroup(renderGroup);
const stablePcf = Fn(({ depthTexture, shadowCoord, shadow }) => {
  const size = reference('mapSize', 'vec2', shadow).setGroup(renderGroup);
  const radius = reference('radius', 'float', shadow).setGroup(renderGroup);
  const h = vec2(0.5).mul(radius).div(size);
  const tap = (dx, dy) => texture(depthTexture, shadowCoord.xy.add(vec2(h.x.mul(dx), h.y.mul(dy)))).compare(shadowCoord.z);
  const v = float(0).toVar();
  If(tentOn.greaterThan(0.5), () => { v.assign(tap(-1, -1).add(tap(1, -1)).add(tap(-1, 1)).add(tap(1, 1)).mul(0.25)); })
    .Else(() => { v.assign(texture(depthTexture, shadowCoord.xy).compare(shadowCoord.z)); });
  return v;
});

/** A cascade's stand-in light: what ShadowNode reads (matrixWorld, target, shadow, castShadow). */
class CascadeLight extends Object3D {
  constructor(shadow) {
    super();
    this.target = new Object3D();
    this.castShadow = true;
    this.shadow = shadow;
    this.matrixAutoUpdate = false;
  }
  /** Put the light at `pos` (world), looking along -dir. */
  aim(pos, dir) {
    this.position.set(pos[0], pos[1], pos[2]);
    this.target.position.set(pos[0] - dir[0], pos[1] - dir[1], pos[2] - dir[2]);
    this.updateMatrix(); this.updateMatrixWorld(true);
    this.target.updateMatrix(); this.target.updateMatrixWorld(true);
  }
}

/**
 * The key light's shadow: cascades by view depth with linear fades, local cascades by min(), the far terrain shadow
 * multiplied in. Fitting happens outside (createShadows), through each slot's light and window uniform.
 */
export class CascadeShadowNode extends ShadowBaseNode {
  static get type() { return 'CascadeShadowNode'; }
  constructor(light, { cascades, locals, onCount, software = false, soft = !software }) {
    super(light);
    this.updateBeforeType = NodeUpdateType.NONE;
    this.lightNode = null;
    const slot = (kind, i) => {
      const s = light.shadow.clone();
      s.filterNode = soft ? stablePcf : bilinearPcf;
      s.autoUpdate = false;
      s.needsUpdate = false;
      Object.assign(s.camera, { left: -1, right: 1, top: 1, bottom: -1, near: 0, far: 1 });
      s.camera.updateProjectionMatrix();
      s.mapSize.set(1, 1);
      const lw = new CascadeLight(s);
      lw.name = `${kind} ${i}`;
      // until fitted, a 1-texel map looking down from far above everything: its first draw (ShadowNode asks for one
      // when it is built) culls the whole scene
      lw.aim([0, 1e7, 0], [0, 1, 0]);
      // count each redraw: ShadowNode clears needsUpdate once it has drawn the map
      let flag = false;
      Object.defineProperty(s, 'needsUpdate', { configurable: true, get: () => flag, set(v) { if (flag && !v) onCount(kind, i); flag = !!v; } });
      return { kind, i, lw, shadow: s, node: shadowFn(lw, s), drawn: null, forced: false };
    };
    this.cascades = Array.from({ length: cascades }, (_, i) => Object.assign(slot('cascade', i), { win: uniform(new Vector4(INACTIVE, INACTIVE, INACTIVE, INACTIVE)).setGroup(renderGroup) }));
    this.locals = Array.from({ length: locals }, (_, i) => Object.assign(slot('local', i), { active: uniform(0).setGroup(renderGroup), target: null }));
  }

  setup(builder) {
    // the light node that holds this shadow, so a quality change can make it build a new one (disposeShadow())
    if (!this.lightNode && builder.lightsNode) this.lightNode = builder.lightsNode.getLightNodes(builder).find((n) => n.light === this.light) || null;
    // world positions for the shadow lookups: one matrix per cascade for the frame, not one per object
    const at = (n) => context(n, { shadowPositionWorld: positionWorld });
    return Fn((b) => {
      this.setupShadowPosition(b);
      const d = positionView.z.negate().toVar('cascadeDepth');
      const ret = float(1).toVar('cascadeShadow');
      for (const c of this.cascades) {
        const w = c.win;
        If(d.greaterThanEqual(w.x).and(d.lessThanEqual(w.w)), () => {
          const up = d.sub(w.x).div(max(w.y.sub(w.x), 1e-3)).clamp(0, 1);
          const down = w.w.sub(d).div(max(w.w.sub(w.z), 1e-3)).clamp(0, 1);
          ret.subAssign(float(1).sub(at(c.node)).mul(up.mul(down)));
        });
      }
      for (const l of this.locals) If(l.active.greaterThan(0.5), () => { ret.assign(min(ret, at(l.node))); });
      return shadowOptions.terrainInKeyShadow ? ret.mul(terrainShadowNode(positionWorld)) : ret;
    })();
  }

  get slots() { return [...this.cascades, ...this.locals]; }

  dispose() {
    for (const s of this.slots) s.node.dispose();
    super.dispose();
  }
}

/** The far terrain shadow's band of rows [r0, r1) of an output of `rows` rows, as a quad in clip space (three's uv: v = 0 at the top). */
function bandGeometry(r0, r1, rows) {
  const v0 = r0 / rows, v1 = r1 / rows, y0 = 1 - 2 * v0, y1 = 1 - 2 * v1;
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute([-1, y0, 0, 1, y0, 0, -1, y1, 0, 1, y1, 0], 3));
  g.setAttribute('uv', new Float32BufferAttribute([0, v0, 1, v0, 0, v1, 1, v1], 2));
  g.setIndex([0, 2, 1, 1, 2, 3]);
  return g;
}

/** World heights of a terrain.js height field (elevations, map metres) at its samples: hf.at(i, j) - base - curveDrop. */
function worldHeights(hf, base) {
  if (hf.worldHeights) return hf.worldHeights;
  const out = new Float32Array(hf.nx * hf.ny);
  for (let j = 0; j < hf.ny; j++) {
    const y = hf.y0 + j * hf.step;
    for (let i = 0; i < hf.nx; i++) {
      const x = hf.x0 + i * hf.step;
      out[j * hf.nx + i] = hf.at(i, j) - base - curveDrop(x, y);
    }
  }
  return out;
}

const NOOP = () => {};

/**
 * @param {object} app  the app context after the terrain and buildings have loaded
 * @returns {import('../contracts.d.ts').Shadows & { update(frame): void, stats: object, debug: object }}
 */
export function createShadows(app) {
  const { renderer, env, loop, events, sky, quality } = app;
  const stats = { renders: { cascade: [], local: [] }, passFrames: 0, terrainPasses: 0, terrainBands: 0, terrainMs: [], lastPassFrame: -1 };
  const shadows = {
    get castsFrom() { const k = env.state && env.state.key; return k ? k.body : 'none'; },
    stats,
    legacy: !!(app.pipeline && app.pipeline.legacy) || !renderer.isWebGPURenderer,
  };
  if (shadows.legacy) {
    // the classic renderer keeps its single shadow map (src/sky/lighting.js); nothing to fit
    return Object.assign(shadows, { addLocalCascade: () => NOOP, registerHeightField: () => NOOP, update: NOOP, prepare: NOOP, debug: {} });
  }

  const software = SOFTWARE.test(quality.gpu || '');
  // the 4-tap tent on High and Ultra; one hardware-filtered tap (2 x 2 texels, locked to the map as the tent is) on Low
  // and on a software rasterizer. The joined phase 3 (shadows and atmosphere, 25 November) measured the tent at 0.11 of
  // the classic renderer's frame overall on the WebGL2 backend; one tap there stair-stepped the long shadow edges seen
  // from the Strat and changed 0.89 % of their pixels per 0.05 degrees of a moving Sun against 0.35 % for the tent, so
  // the tent stays wherever the preset can pay for it
  const softFor = () => !software && quality.profile.level !== 'low';
  let soft = softFor();
  const sun = sky.sun;
  const count = (kind, i) => {
    const r = stats.renders[kind];
    r[i] = (r[i] || 0) + 1;
    if (stats.lastPassFrame !== loop.frames) { stats.lastPassFrame = loop.frames; stats.passFrames++; }
  };

  // ------------------------------------------------------------------ the node on the key light
  const profileShadows = () => {
    const p = quality.profile.shadows;
    return { ...p, cascades: software ? Math.min(p.cascades, PROFILES.low.shadows.cascades) : p.cascades };
  };
  let prof = profileShadows();
  let node = null;
  function makeNode() {
    const old = node;
    node = new CascadeShadowNode(sun, { cascades: prof.cascades, locals: prof.localCascades, onCount: count, software, soft });
    for (const s of node.slots) {
      if (s.kind === 'cascade') s.shadow.mapSize.set(prof.mapSize, prof.mapSize);
      s.shadow.radius = prof.soft ? 2 : 1;
    }
    sun.shadow.shadowNode = node;
    if (old) {
      // carry the hero objects over; the light node builds the new shadow on the next frame
      old.locals.forEach((l, i) => { if (l.target && node.locals[i]) Object.assign(node.locals[i], { target: l.target, radiusM: l.radiusM, mapSize: l.mapSize }); });
      if (old.lightNode) old.lightNode.disposeShadow(); else old.dispose();
    }
  }
  makeNode();

  // ------------------------------------------------------------------ where casters can be
  // the heights between which shadows are cast and received: the buildings' (casters), widened to the ground around
  // the camera (a car, a tree or a test box on a hillside is a caster too, at most CASTER_M above the ground)
  const CASTER_M = 150;
  const casters = { yMin: -200, yMax: 500 };
  const slab = { yMin: -200, yMax: 500, key: '' };
  function groundSlab(x, z, reach) {
    const key = `${Math.round(x / 500)},${Math.round(z / 500)},${reach}`;
    if (key === slab.key) return;
    let lo = Infinity, hi = -Infinity;
    for (let i = -6; i <= 6; i++) {
      for (let j = -6; j <= 6; j++) {
        const g = app.groundY(x + (i / 6) * reach, -(z + (j / 6) * reach));
        lo = Math.min(lo, g); hi = Math.max(hi, g);
      }
    }
    // in 50 m steps, so a small move does not shift the band (and refit the cascades)
    slab.yMin = Math.floor(Math.min(casters.yMin, lo - 20) / 50) * 50;
    slab.yMax = Math.ceil(Math.max(casters.yMax, hi + CASTER_M) / 50) * 50;
    slab.key = key;
  }
  function measureCasters() {
    const box = new Box3(), b = new Box3();
    const add = (o) => { if (o && o.geometry) { if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); b.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld); box.union(b); } };
    app.scene.updateMatrixWorld();
    for (const t of app.tall || []) add(t.mesh);
    if (app.buildings && app.buildings.low) add(app.buildings.low);
    if (!box.isEmpty()) { casters.yMin = box.min.y - 20; casters.yMax = box.max.y + 20; slab.key = ''; }
  }
  measureCasters();

  // ------------------------------------------------------------------ requests: everything, or what an edit touched
  let autoUpdate = false, requestAll = false, editSeen = false, resolving = false, forceAll = false;
  const resolve = () => {
    resolving = false;
    if (requestAll && !editSeen) forceAll = true;
    requestAll = editSeen = false;
    loop.invalidate();
  };
  const later = () => { if (!resolving) { resolving = true; queueMicrotask(resolve); } };
  setShadowTarget(renderer, {
    request() { requestAll = true; later(); },
    pending: () => forceAll || requestAll || node.slots.some((s) => s.forced || s.shadow.needsUpdate),
    get autoUpdate() { return autoUpdate; },
    set autoUpdate(v) { autoUpdate = !!v; loop.invalidate(); },
  });

  /** Flag the cascades (and local cascades) whose drawn map holds any of these world boxes. */
  function touch(boxes) {
    if (!boxes.length) return;
    for (const s of node.slots) {
      if (!s.drawn || !s.drawn.fit) continue;
      if (boxes.some((bx) => fitContains(s.drawn.fit, lightRect(boxCorners(bx), s.drawn.basis)))) s.forced = true;
    }
  }
  const boxOf = (mesh, dx = 0, dz = 0) => {
    const b = new Box3().setFromObject(mesh, false);
    return { min: [b.min.x + dx, b.min.y, b.min.z + dz], max: [b.max.x + dx, b.max.y, b.max.z + dz] };
  };
  const stateOf = () => ({
    hidden: new Set((app.tall || []).filter((t) => !t.mesh.visible).map((t) => t.data.id)),
    moved: new Map((app.tall || []).filter((t) => t.offset.lengthSq() > 0.01).map((t) => [t.data.id, { dx: t.offset.x, dz: t.offset.z }])),
  });
  let last = stateOf(), lastCutoff = app.settings.cutoff;
  events.on('buildings:changed', (s) => {
    editSeen = true; later();
    const boxes = [];
    for (const t of app.tall) {
      const id = t.data.id;
      const was = last.moved.get(id), now = s.moved.get(id);
      const movedChanged = (was ? `${was.dx},${was.dz}` : '') !== (now ? `${now.dx},${now.dz}` : '');
      if (last.hidden.has(id) === s.hidden.has(id) && !movedChanged) continue;
      t.mesh.updateMatrixWorld(true);
      boxes.push(boxOf(t.mesh));
      if (movedChanged) boxes.push(boxOf(t.mesh, (was ? was.dx : 0) - t.offset.x, (was ? was.dz : 0) - t.offset.z));
    }
    last = { hidden: new Set(s.hidden), moved: new Map(s.moved) };
    touch(boxes);
  });
  // a new height cutoff moves the buildings between the two cutoffs from the merged mesh to their own (or back);
  // those, and any of them that was moved, are what changed
  events.on('buildings:rebuilt', () => {
    editSeen = true; later();
    const cutoff = app.settings.cutoff, lo = Math.min(cutoff, lastCutoff), hi = Math.max(cutoff, lastCutoff);
    const boxes = [];
    for (const b of app.model.buildings) {
      if (b.h < lo || b.h >= hi) continue;
      // each volume: { o: [x, y, x, y, ...] outline in map metres, b, t: bottom and top elevations }
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const vol of b.v) {
        for (let k = 0; k < vol.o.length; k += 2) { x0 = Math.min(x0, vol.o[k]); x1 = Math.max(x1, vol.o[k]); y0 = Math.min(y0, vol.o[k + 1]); y1 = Math.max(y1, vol.o[k + 1]); }
        z0 = Math.min(z0, vol.b); z1 = Math.max(z1, vol.t);
      }
      if (!Number.isFinite(x0)) { x0 = x1 = b.c[0]; y0 = y1 = b.c[1]; z0 = b.ground; z1 = b.ground + b.h; }
      const box = { min: [x0, z0 - app.base - 5, -y1], max: [x1, z1 - app.base + 5, -y0] };
      boxes.push(box);
      const was = last.moved.get(b.id);
      if (was) boxes.push({ min: [box.min[0] + was.dx, box.min[1], box.min[2] + was.dz], max: [box.max[0] + was.dx, box.max[1], box.max[2] + was.dz] });
    }
    lastCutoff = cutoff;
    last = stateOf();
    measureCasters();
    touch(boxes);
  });

  // ------------------------------------------------------------------ fitting (frame step 50)
  const camInfo = (cam) => {
    cam.updateMatrixWorld();
    const e = cam.matrixWorld.elements;
    const tanV = Math.tan((cam.fov * Math.PI) / 360) / (cam.zoom || 1);
    return { position: [e[12], e[13], e[14]], right: [e[0], e[1], e[2]], up: [e[4], e[5], e[6]], forward: [-e[8], -e[9], -e[10]],
      tanV, tanH: tanV * cam.aspect, near: cam.near, far: cam.far };
  };
  // when the light last changed, and the change before that: a change on consecutive frames, or two within a second, is
  // motion (a scrub, a running clock); a frame with no change inside a scrub is still motion for 250 ms; a change after
  // a rest is a jump (a seek)
  const SETTLE_MS = 250;
  const lightState = { dir: null, lastChangeAt: -Infinity, prevChangeAt: -Infinity, prevFrameChanged: false, clockMs: null };
  let off = false;

  /** Place a cascade's light and camera for a fit, and flag it for drawing. */
  function draw(s, fit, basis, dir, texel) {
    const depth = fit.zTop - fit.zBottom;
    const cam = s.shadow.camera;
    Object.assign(cam, { left: -fit.half, right: fit.half, top: fit.half, bottom: -fit.half, near: 0, far: depth });
    cam.updateProjectionMatrix();
    s.lw.aim(fromLight(basis, [fit.cx, fit.cy, fit.zTop]), basis.z);
    // about a texel of slope bias and of normal offset; bias is in the orthographic depth's units
    s.shadow.bias = -(0.3 + 1.0 * texel) / depth;
    s.shadow.normalBias = 0.8 * texel;
    s.shadow.needsUpdate = true;
    s.drawn = { fit, basis, dir: [...dir], texel };
    s.forced = false;
  }

  function fitCascades(dir, basis, moving) {
    const p = prof, cam = app.pipeline && app.pipeline.scenePass ? app.pipeline.scenePass.camera : app.camera;
    const c = camInfo(cam);
    const ground = app.groundY(c.position[0], -c.position[2]);
    const far = maxFarM(c.position[1] - ground, p.maxFarM);
    if (far === null) {
      if (!off) { off = true; for (const s of node.cascades) { s.win.value.set(INACTIVE, INACTIVE, INACTIVE, INACTIVE); s.drawn = null; s.forced = false; } }
      return;
    }
    off = false;
    const n = node.cascades.length;
    groundSlab(c.position[0], c.position[2], Math.min(far, c.far));
    const windows = cascadeWindows(cascadeSplits(n, startDepthM(c.position[1], slab.yMax, c.near), Math.min(far, c.far)));
    const plans = node.cascades.map((s, i) => {
      const w = windows[i];
      const corners = sliceCorners(c, w.fitNear, w.fitFar);
      const width = diameter(corners);
      const texel = width / (s.shadow.mapSize.x - 2 * SNAP_TEXELS);
      const pts = clipToSlab(corners, slab.yMin, slab.yMax);
      const sameWin = s.drawn && s.drawn.win && ['lo', 'loFull', 'hiFull', 'hi'].every((k) => s.drawn.win[k] === w[k]);
      const refit = !sameWin || !fitHolds(s.drawn.fit, s.drawn.fit ? requiredRegion(pts, s.drawn.basis, slab.yMin, slab.yMax) : null, texel);
      return { s, w, pts, width, texel, refit, forced: s.forced || forceAll || autoUpdate, angle: s.drawn ? angleDeg(s.drawn.dir, dir) : 180 };
    });
    for (const i of planRedraws(plans, { moving })) {
      const q = plans[i];
      const region = requiredRegion(q.pts, basis, slab.yMin, slab.yMax);
      q.s.win.value.set(q.w.lo, q.w.loFull, q.w.hiFull, q.w.hi);
      if (!region) { q.s.drawn = { fit: null, basis, dir: [...dir], texel: q.texel, win: q.w }; q.s.forced = false; continue; }
      draw(q.s, fitCascade(region, q.width, q.s.shadow.mapSize.x), basis, dir, q.texel);
      q.s.drawn.win = q.w;
    }
  }

  function fitLocals(dir, basis, moving) {
    const box = new Box3(), center = new Vector3();
    for (const s of node.locals) {
      if (!s.target) { s.active.value = 0; continue; }
      s.target.updateMatrixWorld(true);
      box.setFromObject(s.target, false);
      box.getCenter(center);
      const r = s.radiusM, size = s.mapSize || prof.mapSize;
      if (s.shadow.mapSize.x !== size) s.shadow.mapSize.set(size, size);
      const l = toLight(basis, [center.x, center.y, center.z]);
      const region = { minX: l[0] - r, maxX: l[0] + r, minY: l[1] - r, maxY: l[1] + r, zTop: l[2] + r, zBottom: l[2] - 3 * r };
      const texel = (2 * r) / (size - 2 * SNAP_TEXELS);
      const key = s.target.matrixWorld.elements.join(',');
      const angle = s.drawn ? angleDeg(s.drawn.dir, dir) : 180;
      const holds = s.drawn && s.drawn.key === key && fitHolds(s.drawn.fit, region, texel);
      if (!holds || s.forced || forceAll || autoUpdate || angle >= (moving ? LIGHT_STEP_DEG[0] : LIGHT_SAME_DEG)) {
        draw(s, fitCascade(region, 2 * r, size), basis, dir, texel);
        s.drawn.key = key;
      }
      s.active.value = 1;
    }
  }

  // ------------------------------------------------------------------ the far terrain shadow
  const fields = []; // { hf, heights, out: [rtA, rtB], front, nxo, nyo, material, offset, maxH, step }
  const terrain = { job: null, dir: null, alt: 0, timer: null };
  const marchDir = uniform(new Vector4(0, 0, 1, 0)).setGroup(renderGroup); // ux, uz (map: east, north), slope, light above
  const marchTop = uniform(4000).setGroup(renderGroup);
  const steps = software ? TERRAIN.softwareSteps : (prof.terrainSteps || TERRAIN.steps);
  const marchSteps = uniform(steps).setGroup(renderGroup);
  const marchStepsInt = uniform(steps, 'int').setGroup(renderGroup);
  const downsample = software ? TERRAIN.softwareDownsample : 1;
  const terrainCam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

  /** The composite height (world metres) at a map position: the finest registered field that holds it. */
  function heightAt(x, y) {
    let h = float(0);
    // on a software rasterizer only the coarse field is marched (slot 0), and SwiftShader compiles every texture read in
    // the loop for seconds: read that one slot
    (software ? terrainSlots.slice(0, 1) : terrainSlots).forEach((slot, k) => {
      const p = vec2(x, y);
      const u = vec2(p.x.mul(slot.xfH.x).add(slot.xfH.y), p.y.mul(slot.xfH.z).add(slot.xfH.w));
      const hs = slot.heights.sample(u).r.add(slot.offset);
      if (k === 0) h = hs; // the coarsest: clamped to its border beyond its edge (flat at the border height)
      else h = u.x.greaterThanEqual(0).and(u.x.lessThanEqual(1)).and(u.y.greaterThanEqual(0)).and(u.y.lessThanEqual(1)).select(hs, h);
    });
    return h;
  }

  function marchMaterial(f) {
    const grid = uniform(new Vector4(f.x0, f.y0, f.stepo, 0)).setGroup(renderGroup);
    const size = uniform(new Vector4(f.nxo, f.nyo, f.hf.step, 0)).setGroup(renderGroup);
    const m = new MeshBasicNodeMaterial();
    m.vertexNode = vec4(positionGeometry.xy, 0, 1);
    m.fragmentNode = Fn(() => {
      const t = uv();
      const x = grid.x.add(t.x.mul(size.x).sub(0.5).mul(grid.z)).toVar();
      const y = grid.y.add(t.y.mul(size.y).sub(0.5).mul(grid.z)).toVar();
      const h0 = heightAt(x, y).add(float(1).add(size.z.mul(0.05))).toVar();
      const t0 = max(size.z.mul(0.75), float(software ? TERRAIN.softwareT0M : 0));
      const slope = marchDir.z;
      const tMax = min(float(TERRAIN.maxDistM), max(t0.mul(2), marchTop.sub(h0).div(max(slope, 1e-4))));
      const g = tMax.div(t0).pow(float(1).div(marchSteps.sub(1))).toVar();
      const dist = t0.toVar();
      const worst = float(1e9).toVar();
      // how far above this texel's surface the light begins and is full: the lift each step needs, less and plus its
      // penumbra, at its worst (a point raised by a height raises its whole ray by it)
      const liftFrom = float(-1e4).toVar(), liftFull = float(-1e4).toVar();
      // the count is a uniform, so no shader compiler unrolls the loop (SwiftShader took 20 s to compile 64 unrolled
      // steps of three texture reads, and lost the WebGL context doing it)
      Loop({ start: int(0), end: marchStepsInt, type: 'int', condition: '<' }, () => {
        const hx = x.add(marchDir.x.mul(dist)), hy = y.add(marchDir.y.mul(dist));
        const lift = heightAt(hx, hy).sub(h0.add(dist.mul(slope))), pen = dist.mul(PENUMBRA_TAN);
        const margin = lift.negate().div(pen);
        worst.assign(min(worst, margin));
        liftFrom.assign(max(liftFrom, lift.sub(pen)));
        liftFull.assign(max(liftFull, lift.add(pen)));
        dist.mulAssign(g);
      });
      const s = worst.add(1).mul(0.5).clamp(0, 1);
      const vis = s.mul(s).mul(float(3).sub(s.mul(2))).mul(marchDir.w);
      // r: the surface's visibility; g, b: the heights (scene metres) where the light begins and is full above it, which
      // terrainShadowNode uses for what stands above the surface (a tower's top, a summit's panel, the haze); with the
      // light below the horizon nothing above is lit either
      const up = marchDir.w.greaterThan(0.5);
      const from = up.select(h0.add(liftFrom).clamp(-2e4, 6e4), float(6e4)), full = up.select(h0.add(liftFull).clamp(-2e4, 6e4), float(6e4));
      return vec4(vis, from, full, 1);
    })();
    return m;
  }

  // Each slot's march result is shown from a render target the slot owns for the app's life (SLOT_TEXELS a side), its
  // texture put in the slot's node once, here, before the city's materials are built: three rebinds a built material's
  // textures only when the material needs a full refresh, and a swap of the node's texture is not one. A field's
  // finished march is copied into the slot that holds it. With a target per field (the join of 25 November) a field
  // registered later (Drive's corridor) still swapped the slot's texture, and the materials built before it never saw
  // its shadow (part 2 of the Fly merge, 25 November; tests/e2e/shadows.spec.js, "a material built before a height
  // field is registered").
  const white = new Color(1, 1, 1);
  const slotDisplays = terrainSlots.map(() => new RenderTarget(SLOT_TEXELS, SLOT_TEXELS, { type: HalfFloatType, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false }));
  slotDisplays.forEach((d, k) => { fillDisplay(d, null); terrainSlots[k].shadow.value = d.texture; });
  let slotLayout = '';

  /** Put the registered fields in the shader's slots, coarsest first, and show each one's march in its slot. */
  function assignSlots() {
    const order = [...fields].sort((a, b) => b.hf.step - a.hf.step).slice(0, TERRAIN_SLOTS);
    terrainSlots.forEach((slot, k) => {
      const f = order[k];
      if (!f) { slot.xf.value.set(0, -1, 0, -1); slot.xfH.value.set(0, -1, 0, -1); slot.heights.value = EMPTY_HEIGHTS; slot.offset.value = 0; fillDisplay(slotDisplays[k], null); return; }
      const { hf } = f;
      const ax = 1 / (hf.step * hf.nx), ay = 1 / (hf.step * hf.ny);
      slot.xfH.value.set(ax, -hf.x0 * ax + 0.5 / hf.nx, ay, -hf.y0 * ay + 0.5 / hf.ny);
      const bx = 1 / (f.stepo * f.nxo), by = 1 / (f.stepo * f.nyo);
      slot.xf.value.set(bx, -f.x0 * bx + 0.5 / f.nxo, by, -f.y0 * by + 0.5 / f.nyo);
      slot.heights.value = f.heights;
      slot.offset.value = f.offset;
      fillDisplay(slotDisplays[k], f.done ? f.copies[f.front] : null); // white until its first march is done
    });
    marchTop.value = Math.max(0, ...fields.map((f) => f.maxH)) + 10;
    // the marches read every slot's heights (a finer field's ground shades a coarser one's): when the fields in the
    // slots change, each march's material is built again, for the same reason as above
    const layout = order.map((f) => f.id).join(',');
    if (layout !== slotLayout) {
      slotLayout = layout;
      for (const f of fields) { if (f.material) f.material.dispose(); f.material = marchMaterial(f); }
    }
  }
  let fieldIds = 0;

  shadows.registerHeightField = (hf) => {
    if (software && hf.step < TERRAIN.softwareMinStepM) return NOOP; // the coarse field covers it (see TERRAIN)
    const h = worldHeights(hf, app.base);
    let lo = Infinity, hi = -Infinity;
    for (const v of h) { if (v < lo) lo = v; if (v > hi) hi = v; }
    const half = new Uint16Array(h.length);
    for (let i = 0; i < h.length; i++) half[i] = DataUtils.toHalfFloat(h[i] - lo);
    const heights = new DataTexture(half, hf.nx, hf.ny, RedFormat, HalfFloatType);
    Object.assign(heights, { minFilter: LinearFilter, magFilter: LinearFilter, wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping, generateMipmaps: false, needsUpdate: true });
    const nxo = Math.ceil(hf.nx / downsample), nyo = Math.ceil(hf.ny / downsample);
    const stepo = (hf.step * (hf.nx - 1)) / Math.max(1, nxo - 1);
    const rt = () => new RenderTarget(nxo, nyo, { type: HalfFloatType, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false });
    const f = { id: ++fieldIds, hf, heights, offset: lo, maxH: hi, out: [rt(), rt()], front: 0, nxo, nyo, stepo, x0: hf.x0, y0: hf.y0, done: false, material: null };
    // a finished march is copied into its slot's target: one quad per buffer, each with its own fixed texture
    f.copies = f.out.map((o) => {
      const m = new MeshBasicNodeMaterial();
      m.vertexNode = vec4(positionGeometry.xy, 0, 1);
      m.fragmentNode = texture(o.texture, screenUV);
      const q = new Mesh(bandGeometry(0, 1, 1), m);
      q.frustumCulled = false;
      return q;
    });
    // a march under way leaves this field out (and would mark it done): it starts again with every field
    if (terrain.job) { terrain.job.cancelled = true; terrain.job = null; clearTimeout(terrain.timer); }
    fields.push(f);
    assignSlots();
    terrain.dir = null; // recompute everything with the new field
    return () => {
      const i = fields.indexOf(f);
      if (i < 0) return;
      fields.splice(i, 1);
      if (terrain.job) terrain.job.cancelled = true, terrain.job = null;
      f.out.forEach((r) => r.dispose()); heights.dispose(); f.material.dispose();
      f.copies.forEach((q) => { q.geometry.dispose(); q.material.dispose(); });
      assignSlots();
      terrain.dir = null;
      loop.invalidate();
    };
  };

  /** Fill a slot's target: with a finished buffer (its copy quad), or with white (no shadow) when `quad` is null. */
  function fillDisplay(display, quad) {
    const target = renderer.getRenderTarget(), autoClear = renderer.autoClear, clear = renderer.getClearColor(new Color()), alpha = renderer.getClearAlpha();
    renderer.setRenderTarget(display);
    if (quad) { renderer.autoClear = false; renderer.render(quad, terrainCam); }
    else { renderer.setClearColor(white, 1); renderer.clear(); renderer.setClearColor(clear, alpha); }
    renderer.autoClear = autoClear;
    renderer.setRenderTarget(target);
  }

  /** Draw rows [r0, r1) of a field's back buffer. */
  function band(f, r0, r1) {
    const mesh = new Mesh(bandGeometry(r0, r1, f.nyo), f.material);
    mesh.frustumCulled = false;
    const target = renderer.getRenderTarget(), autoClear = renderer.autoClear;
    renderer.setRenderTarget(f.out[1 - f.front]);
    renderer.autoClear = false;
    renderer.render(mesh, terrainCam);
    renderer.autoClear = autoClear;
    renderer.setRenderTarget(target);
    mesh.geometry.dispose();
    stats.terrainBands++;
  }

  /** Start recomputing every field for the light `dir`: in bands now (all at once the first time) or between frames. */
  function startTerrain(dir, altDeg, all) {
    const lh = Math.hypot(dir[0], dir[2]);
    // map axes: x east (world x), y north (world -z)
    marchDir.value.set(lh > 1e-6 ? dir[0] / lh : 0, lh > 1e-6 ? -dir[2] / lh : 0, lh > 1e-6 ? dir[1] / lh : 1e4, dir[1] > 0 ? 1 : 0);
    const budget = software ? TERRAIN.softwareBudget : (prof.terrainBudget || 24e6); // texel-steps per band
    const work = [];
    for (const f of fields) {
      const rows = Math.max(1, Math.floor(budget / (f.nxo * steps * Math.max(1, fields.length))));
      for (let r = 0; r < f.nyo; r += rows) work.push([f, r, Math.min(f.nyo, r + rows)]);
    }
    const job = { dir: [...dir], alt: altDeg, work, t0: performance.now(), cancelled: false, fields: [...fields] };
    terrain.job = job;
    const finish = () => {
      for (const f of job.fields) if (fields.includes(f)) { f.front = 1 - f.front; f.done = true; }
      assignSlots(); // copies each field's new front into its slot
      terrain.dir = job.dir; terrain.alt = job.alt; terrain.job = null;
      stats.terrainPasses++;
      stats.terrainMs.push(performance.now() - job.t0);
      if (stats.terrainMs.length > 20) stats.terrainMs.shift();
    };
    if (all) { for (const [f, a, b] of work) band(f, a, b); finish(); return; }
    const tick = () => {
      terrain.timer = null;
      if (job.cancelled) return;
      const next = job.work.shift();
      if (next) band(...next);
      if (job.work.length) { terrain.timer = setTimeout(tick, 16); return; }
      finish();
      // the frame that shows it: only when nothing else is drawing (a running clock draws it anyway)
      if (loop.tier === 'idle') loop.invalidate();
    };
    terrain.timer = setTimeout(tick, 0);
  }

  function updateTerrain(dir, altDeg) {
    if (!fields.length || terrain.job) return;
    if (terrain.dir && angleDeg(terrain.dir, dir) < terrainStepDeg(Math.min(altDeg, terrain.alt))) return;
    startTerrain(dir, altDeg, false);
  }
  /**
   * The first far terrain shadow, started as soon as the fields are in (initShadows): in bands between tasks while the
   * rest of the app loads and links its programs, so the first frame neither draws nor waits for it.
   */
  shadows.startTerrain = () => setTimeout(() => {
    if (!env.state) env.update();
    const key = env.state && env.state.key;
    if (!key || key.body === 'none') return;
    const d = key.dir.toArray();
    updateTerrain(d, Math.asin(Math.max(-1, Math.min(1, d[1]))) * (180 / Math.PI));
  }, 0);

  // ------------------------------------------------------------------ the subsystem
  shadows.update = (frame) => {
    const key = env.state && env.state.key;
    if (!key || key.body === 'none') {
      // no key light (between the Sun and the Moon, a moonless night): every receiving fragment would still run the
      // cascades' lookups for a light of strength 0, so their windows close until a key light returns (the joined
      // phase 3, 25 November: the pinned night's scenes on the WebGL2 backend)
      if (!off) { off = true; for (const c of node.cascades) { c.win.value.set(INACTIVE, INACTIVE, INACTIVE, INACTIVE); c.drawn = null; c.forced = false; } }
      forceAll = false;
      return;
    }
    tentOn.value = key.body === 'sun' ? 1 : 0;
    const dir = key.dir.toArray();
    const now = frame ? frame.nowMs : performance.now();
    const changed = !lightState.dir || angleDeg(lightState.dir, dir) > LIGHT_SAME_DEG;
    if (changed) { lightState.prevChangeAt = lightState.lastChangeAt; lightState.lastChangeAt = now; }
    // a change that follows a change on the frame before (however long a frame takes: seconds on a software
    // rasterizer) or within a second is motion
    const moving = changed ? lightState.prevFrameChanged || now - lightState.prevChangeAt < 1000 : now - lightState.lastChangeAt < SETTLE_MS;
    lightState.prevFrameChanged = changed;
    lightState.dir = dir;
    lightState.clockMs = app.clock ? app.clock.timeMs : null;
    const basis = lightBasis(dir);
    fitCascades(dir, basis, moving);
    fitLocals(dir, basis, moving);
    forceAll = false;
    updateTerrain(dir, Math.asin(Math.max(-1, Math.min(1, dir[1]))) * (180 / Math.PI));
  };
  /**
   * One more frame when the light has stopped (a scrub let go, a paused clock) and a cascade still lags it: that frame
   * draws what the stagger left behind. Never while the clock runs (its own cadence draws them).
   */
  shadows.demand = () => {
    const key = env.state && env.state.key;
    if (!key || key.body === 'none' || off || !lightState.dir) return 'idle';
    const clock = app.clock;
    if (clock && (clock.playing || clock.live || clock.timeMs !== lightState.clockMs)) return 'idle';
    if (performance.now() - lightState.lastChangeAt < SETTLE_MS) return 'idle';
    const stale = node.slots.some((s) => s.drawn && angleDeg(s.drawn.dir, lightState.dir) > LIGHT_SAME_DEG);
    return stale ? 'continuous' : 'idle';
  };
  loop.add(shadows, 50);
  // phase 4: the far terrain shadow's march runs in bands on timers between frames and asks for the frame that shows it
  // when it finishes; settle() waits for it (src/render/frameLoop.js, pending), so "settled" includes that frame. It was
  // the stray frame in cameraLimits.spec.js's idle check: a gesture's frames crossed the key light's step, the march
  // started, settle() resolved, and the march finished inside the idle window (named by loop.record, 26 Nov 2026)
  if (loop.pending) loop.pending(() => terrain.job !== null);
  /** Before the first frame (src/render/warmup.js): the environment's state and one fit of every cascade. */
  shadows.prepare = () => {
    if (!env.state) env.update();
    shadows.update({ nowMs: performance.now() });
  };

  /**
   * Fit every cascade to the camera as it stands now, to be drawn with the next picture: for a picture taken from
   * another viewpoint between frames (the view tiles, src/city/views.js), and once more when the camera is put back.
   * The cascades follow the camera, so without this such a picture is drawn with the maps of wherever the main view
   * was: the tiles then showed no shadows, or a band of the main view's, depending on what the visitor had done.
   */
  shadows.fitNow = () => {
    // with no key light the cascades are closed (update()): nothing to fit or draw
    const key = env.state && env.state.key;
    if (!key || key.body === 'none') return;
    forceAll = true;
    shadows.update({ nowMs: performance.now() });
    // three draws a shadow map once per camera per animation frame (ShadowNode.updateBefore, its _cameraFrameId) and
    // the tiles and the main view are drawn in one frame with one camera: without this the first tile's maps would
    // serve every picture after it, the main view's included, and stay until something asked for another frame.
    // A private field of three 0.187; tests/e2e/shadows.spec.js "the view tiles" fails if an upgrade moves it.
    const cam = shadows.debug.camera();
    for (const s of node.slots) { const seen = s.node && s.node._cameraFrameId; if (seen && typeof seen.delete === 'function') seen.delete(cam); }
  };

  shadows.addLocalCascade = (target, { radiusM, mapSize } = {}) => {
    const s = node.locals.find((l) => !l.target);
    if (!s) { console.warn(`shadows.addLocalCascade: all ${node.locals.length} local cascades are in use (quality ${quality.level})`); return NOOP; }
    Object.assign(s, { target, radiusM: Math.max(1, radiusM || 10), mapSize: mapSize || null, drawn: null });
    loop.invalidate();
    return () => {
      const t = node.locals.find((l) => l.target === target);
      if (t) { t.target = null; t.drawn = null; t.active.value = 0; }
      loop.invalidate();
    };
  };

  // quality: a different cascade or local count needs a new node (the materials rebuild once); a new map size, a redraw
  quality.on('change', () => {
    const next = profileShadows();
    const nextSoft = softFor();
    const rebuild = next.cascades !== prof.cascades || next.localCascades !== prof.localCascades || nextSoft !== soft;
    prof = next; soft = nextSoft;
    if (rebuild) makeNode();
    for (const s of node.slots) {
      if (s.kind === 'cascade' && s.shadow.mapSize.x !== prof.mapSize) { s.shadow.mapSize.set(prof.mapSize, prof.mapSize); s.drawn = null; }
      s.shadow.radius = prof.soft ? 2 : 1;
    }
    loop.invalidate();
  });

  // ------------------------------------------------------------------ for tests and tools
  let probe = null;
  shadows.debug = {
    software,
    /** the 4-tap tent (High and Ultra) or one hardware-filtered tap (Low, a software rasterizer) */
    get soft() { return soft; },
    get node() { return node; },
    /** The fitted cascades: index, window, map half-size and texel (m), centre (light space), redraw count. */
    cascades: () => node.cascades.map((s, i) => ({ i, win: s.win.value.toArray(), drawn: !!(s.drawn && s.drawn.fit),
      half: s.drawn && s.drawn.fit ? s.drawn.fit.half : null, texel: s.drawn ? s.drawn.texel : null,
      centre: s.drawn && s.drawn.fit ? [s.drawn.fit.cx, s.drawn.fit.cy, s.drawn.fit.zTop, s.drawn.fit.zBottom] : null,
      mapSize: s.shadow.mapSize.x, renders: stats.renders.cascade[i] || 0 })),
    locals: () => node.locals.map((s, i) => ({ i, active: !!s.target, renders: stats.renders.local[i] || 0, half: s.drawn && s.drawn.fit ? s.drawn.fit.half : null })),
    /** Shadow strength of every slot (1 normal, 0 none) and of the far terrain shadow; for comparisons with and without. */
    setIntensity(v, terrainV = v) {
      for (const s of node.slots) s.shadow.intensity = v;
      terrainShadowStrength.value = terrainV;
      loop.invalidate();
    },
    /** The far terrain shadow (0..1) at world (x, z) on the ground, or at height y (scene metres), read through
     * env.nodes.terrainShadow's own node. */
    async terrainAt(x, z, y = -1e5) {
      if (!probe) {
        const target = new RenderTarget(1, 1, { depthBuffer: false });
        const at = uniform(new Vector4()).setGroup(renderGroup);
        const m = new MeshBasicNodeMaterial();
        m.vertexNode = vec4(positionGeometry.xy, 0, 1);
        m.fragmentNode = vec4(terrainShadowNode(at.xyz), 0, 0, 1);
        const mesh = new Mesh(bandGeometry(0, 1, 1), m);
        mesh.frustumCulled = false;
        probe = { target, at, mesh };
      }
      probe.at.value.set(x, y, z, 0);
      const target = renderer.getRenderTarget();
      renderer.setRenderTarget(probe.target);
      renderer.render(probe.mesh, terrainCam);
      renderer.setRenderTarget(target);
      const px = await renderer.readRenderTargetPixelsAsync(probe.target, 0, 0, 1, 1);
      return px[0] / 255;
    },
    /** Wait until no far-terrain recompute is running. */
    terrainSettled: () => new Promise((done) => { const check = () => (terrain.job ? setTimeout(check, 20) : done(stats.terrainPasses)); check(); }),
    /** Recompute the far terrain shadow now, for the current light, all at once. */
    redrawTerrain() {
      const key = env.state && env.state.key;
      if (!key || !fields.length) return;
      if (terrain.job) { terrain.job.cancelled = true; terrain.job = null; clearTimeout(terrain.timer); }
      const d = key.dir.toArray();
      startTerrain(d, Math.asin(d[1]) * (180 / Math.PI), true);
    },
    /** The cascades (indices) whose drawn map holds a world point [x, y, z]. */
    covering(p) {
      return node.cascades.flatMap((s, i) => (s.drawn && s.drawn.fit && fitContains(s.drawn.fit, lightRect([p], s.drawn.basis)) ? [i] : []));
    },
    /** The camera the cascades follow (the pipeline's: the map's, or the drive's). */
    camera: () => (app.pipeline && app.pipeline.scenePass ? app.pipeline.scenePass.camera : app.camera),
    /** The cascades (indices) whose drawn map holds an object's world box. */
    holding(object) {
      object.updateMatrixWorld(true);
      const b = new Box3().setFromObject(object, false);
      const corners = boxCorners({ min: b.min.toArray(), max: b.max.toArray() });
      return node.cascades.flatMap((s, i) => (s.drawn && s.drawn.fit && fitContains(s.drawn.fit, lightRect(corners, s.drawn.basis)) ? [i] : []));
    },
    fields: () => fields.map((f) => ({ nx: f.hf.nx, ny: f.hf.ny, nxo: f.nxo, nyo: f.nyo, step: f.hf.step, done: f.done })),
    slab,
  };
  void slotUv;
  return shadows;
}

/**
 * Plan 01, T3.6, called once from main.js after the terrain and the buildings have loaded and before the first frame:
 * the shadows on the key light, today's two height grids registered, `app.shadows`.
 */
export function initShadows(app) {
  const shadows = createShadows(app);
  // ?terrainshadow=0: no far terrain shadow (for measuring what it costs)
  const off = typeof location !== 'undefined' && new URLSearchParams(location.search).get('terrainshadow') === '0';
  if (!shadows.legacy && !off) {
    if (app.far) shadows.registerHeightField(app.far);
    if (app.near) shadows.registerHeightField(app.near);
    shadows.startTerrain();
  }
  return shadows;
}
