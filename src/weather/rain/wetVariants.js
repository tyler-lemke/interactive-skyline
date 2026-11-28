// The wet variants of the lit materials (plan 01, T7.3; the orchestrator's decision C1, clear means free): the terrain
// and the buildings are drawn with dry materials, without the wet layer, until the weather first has rain or wetness.
// Then (start()):
//   1. each dry material's wet variant is made, a new instance from the same builder with the wet terms on
//      (material.userData.makeWet: src/render/materials/terrainMaterial.js, buildingMaterial.js);
//   2. their programs are built off to the side, as the stars' and the bloom's are (decision 71, src/render/warmup.js's
//      technique): in one frame of the pipeline the renderer is handed a list for its pipelines' promises, and one hidden
//      proxy per program (a clone of a real object carrying the wet variant, drawn in that frame's scene pass and
//      shadow passes, so against the same targets and with the same lights as the real objects: the same cache keys) is
//      shown; not ready, the proxies are skipped and nothing else changes;
//   3. from the frame after every promise has resolved, each mesh's material is swapped for its variant (its colour and
//      emissive, which the edits paint, copied over), SWAP_BATCH meshes a frame, and the steady observer is told
//      (decision 73: bumpSteady).
// The wetness starts at zero and rises over minutes, so the swap frame draws the same picture. The variants stay for
// the page's life (no swap back when the rain ends); materials made after the swap are made wet at once (wetBuild).
// Drive's corridor, roads and roadside build their own wetness from Drive's weather; Fly's own materials carry none.
import { Mesh, InstancedMesh } from 'three';
import { wetBuild } from './wetNodes.js';
import { bumpSteady } from '../../render/materials/steady.js';

/** Meshes swapped to their wet variant per frame. */
export const SWAP_BATCH = 24;

/** What makes two objects' programs the same, as far as a proxy can stand for them. */
function programKey(mesh) {
  const m = mesh.material, g = mesh.geometry;
  const attrs = g ? Object.keys(g.attributes).sort().join(',') : '';
  return [m.userData.wetKey, mesh.isInstancedMesh ? 'i' : mesh.isBatchedMesh ? 'b' : mesh.isSkinnedMesh ? 's' : 'm', m.transparent, m.side, m.vertexColors,
    m.blending, m.depthWrite, m.alphaTest, attrs, !!(g && g.morphAttributes && Object.keys(g.morphAttributes).length), mesh.castShadow, mesh.receiveShadow].join('|');
}

export function createWetVariants(app) {
  const { scene, pipeline, renderer } = app;
  const stats = { state: wetBuild.on ? 'swapped' : 'dry', materials: 0, proxies: 0, meshes: 0, startedAt: 0, builtMs: 0, swappedAt: 0 };
  let variants = null, meshes = null, proxies = null, hook = null, building = null;
  const P = () => renderer && renderer._pipelines;

  function collect() {
    variants = new Map(); meshes = [];
    const reps = new Map();
    scene.traverse((o) => {
      const m = o.material;
      if (!o.isMesh || !m || Array.isArray(m) || !m.userData || !m.userData.makeWet) return;
      meshes.push(o);
      if (!variants.has(m)) variants.set(m, m.userData.makeWet());
      const k = programKey(o);
      if (!reps.has(k) || (!reps.get(k).visible && o.visible)) reps.set(k, o);
    });
    proxies = [...reps.values()].map((o) => {
      // made by hand, not o.clone(): Object3D.copy copies userData through JSON, which the city's objects do not survive
      const wet = variants.get(o.material);
      const p = o.isInstancedMesh ? new InstancedMesh(o.geometry, wet, o.count) : new Mesh(o.geometry, wet);
      if (o.isInstancedMesh) { p.instanceMatrix = o.instanceMatrix; if (o.instanceColor) p.instanceColor = o.instanceColor; }
      p.castShadow = o.castShadow; p.receiveShadow = o.receiveShadow; p.renderOrder = o.renderOrder; p.layers.mask = o.layers.mask;
      o.updateWorldMatrix(true, false);
      p.matrixAutoUpdate = false; p.matrix.copy(o.matrixWorld); p.matrixWorld.copy(o.matrixWorld);
      p.frustumCulled = false; p.visible = true; p.name = `wet variant proxy (${o.name || o.material.userData.wetKey})`;
      return p;
    });
    Object.assign(stats, { materials: variants.size, proxies: proxies.length, meshes: meshes.length });
  }

  // the swap goes in batches over a few frames: each mesh's new material is set up for it in the frame it is first drawn
  // (on WebGL2 the 218 of Las Vegas in one frame took it to 151 to 215 ms); the wetness is still zero at the first rain,
  // so a frame with some meshes on their variant and some not draws the same picture
  let next = 0;
  function swap() {
    const end = Math.min(next + SWAP_BATCH, meshes.length);
    for (; next < end; next++) {
      const o = meshes[next], dry = o.material, wet = variants.get(dry);
      if (!wet) continue;
      // what the edits paint on the dry material (a building's colour, its highlight) carries over
      if (dry.color && wet.color) wet.color.copy(dry.color);
      if (dry.emissive && wet.emissive) wet.emissive.copy(dry.emissive);
      for (const k of ['emissiveIntensity', 'opacity', 'transparent', 'visible']) if (k in dry) wet[k] = dry[k];
      o.material = wet;
    }
    bumpSteady();
    if (app.invalidate) app.invalidate();
    if (next < meshes.length) { stats.state = 'swapping'; return; }
    wetBuild.on = true;
    stats.state = 'swapped'; stats.swappedAt = performance.now();
    variants = null; meshes = null; proxies = null;
  }

  // the build frame and the swap frame, in the pipeline's own render (pipeline.around: before and after each render)
  if (pipeline && pipeline.around) {
    pipeline.around.push((on) => {
      const pipes = P();
      if (on) {
        if (stats.state === 'ready' || stats.state === 'swapping') { swap(); return; }
        if (stats.state !== 'start' || !pipes) return;
        // not in a frame another compile has hooked (the clouds', the stars'): the next one, which is asked for here (the
        // loop's pending work asks for none, and a paused, settled app would otherwise wait on this for ever)
        const plain = Object.getPrototypeOf(pipes).updateForRender;
        if (pipes.updateForRender !== plain) { if (app.invalidate) app.invalidate(); return; }
        try { collect(); } catch (e) { console.warn('wet variants: not made', e); stats.state = 'failed'; return; }
        const promises = [];
        pipes.updateForRender = (renderObject) => pipes.getForRender(renderObject, promises);
        for (const p of proxies) scene.add(p);
        hook = { promises, plain };
        stats.state = 'building';
      } else if (hook) {
        pipes.updateForRender = hook.plain;
        for (const p of proxies) scene.remove(p);
        const t0 = performance.now();
        building = Promise.all(hook.promises).then(() => { stats.builtMs = performance.now() - t0; stats.state = 'ready'; building = null; if (app.invalidate) app.invalidate(); });
        hook = null;
      }
    });
  }

  return {
    stats,
    /** The weather has rain or wetness: make the wet variants and build their programs (once for the page). */
    start() {
      if (stats.state !== 'dry' || !pipeline || pipeline.legacy) return;
      stats.state = 'start'; stats.startedAt = performance.now();
      if (app.invalidate) app.invalidate();
    },
    /** Resolves once the variants are in (tests). */
    async ready() {
      for (let i = 0; i < 600 && stats.state !== 'swapped' && stats.state !== 'dry'; i++) { if (app.invalidate) app.invalidate(); await new Promise((r) => setTimeout(r, 50)); }
      return stats.state === 'swapped';
    },
    /** Building or waiting to swap: the loop is not settled (a capture must not be taken across the swap). */
    pending: () => stats.state === 'start' || stats.state === 'building' || stats.state === 'ready' || stats.state === 'swapping',
  };
}
