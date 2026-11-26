// `renderer.shadowMap.needsUpdate` and `.autoUpdate` on WebGPURenderer (plan 01, T2.1). The classic renderer draws
// its shadow maps on demand through those two flags, and the app (edits, picking, the key light, attractions), the
// test helpers and the landmark checker all write `renderer.shadowMap.needsUpdate = true`. WebGPURenderer has no
// such flags: each light's shadow has its own `autoUpdate` and `needsUpdate`, and a light left at the default
// redraws its shadow map every frame. This shim gives the old flags their old meaning on top of the per-light ones,
// so every writer keeps working.
//
// Phase 3 (T3.6): once the cascades (src/render/shadows.js) hang on the key light, its own shadow map is never drawn
// and its flags mean nothing. The cascades register themselves with setShadowTarget(); from then on writing
// `needsUpdate = true` asks them to redraw (every cascade, or only the ones an edit in the same task touched), reading
// it says whether a redraw is pending, and `autoUpdate` redraws them on every frame. The per-light path stays for a
// renderer without cascades.

/** Every shadow-casting light in the scene. */
export function shadowCasters(scene) {
  const out = [];
  scene.traverse((o) => { if (o.isLight && o.castShadow && o.shadow) out.push(o); });
  return out;
}

const TARGET = Symbol('shadow target');

/**
 * Hand the two flags to the cascades: target = { request(), pending(): boolean, autoUpdate } (src/render/shadows.js).
 */
export function setShadowTarget(renderer, target) { renderer.shadowMap[TARGET] = target; }

export function installShadowCompat(renderer, scene) {
  let autoUpdate = false;
  const sm = renderer.shadowMap;
  Object.defineProperty(sm, 'needsUpdate', {
    configurable: true,
    get: () => (sm[TARGET] ? sm[TARGET].pending() : shadowCasters(scene).some((l) => l.shadow.needsUpdate)),
    set(v) {
      if (!v) return;
      if (sm[TARGET]) { sm[TARGET].request(); return; }
      for (const l of shadowCasters(scene)) { l.shadow.autoUpdate = autoUpdate; l.shadow.needsUpdate = true; }
    },
  });
  Object.defineProperty(sm, 'autoUpdate', {
    configurable: true,
    get: () => (sm[TARGET] ? sm[TARGET].autoUpdate : autoUpdate),
    set(v) {
      autoUpdate = !!v;
      if (sm[TARGET]) { sm[TARGET].autoUpdate = autoUpdate; return; }
      for (const l of shadowCasters(scene)) l.shadow.autoUpdate = autoUpdate;
    },
  });
}

/** Make a newly created shadow-casting light follow the on-demand rule (a no-op on the classic renderer). */
export function onDemandShadow(renderer, light) {
  if (renderer.isWebGPURenderer) light.shadow.autoUpdate = renderer.shadowMap.autoUpdate === true;
}
