// T3.0 bake-off harness (plan 01): the in-house tables on the GPU, timed and read back; the aerosol changed every
// frame while counting shader programs; @takram/three-atmosphere's table generator timed on the same renderer.
// Served by `pnpm dev`; driven by tools/atmosphere/bakeoff.mjs. ?backend=webgl|webgpu
import { WebGPURenderer, HalfFloatType } from 'three/webgpu';
import { brunetonParams, atmosphereParams, defaultMedium } from '/src/sky/atmosphere/params.js';
import { createMediumUniforms, atmosphereNodes } from '/src/sky/atmosphere/nodes.js';
import { createLuts } from '/src/sky/atmosphere/luts.js';

const q = new URLSearchParams(location.search);
const out = { backend: null, errors: [] };
window.__bake = out;
window.addEventListener('error', (e) => out.errors.push(String(e.message)));

async function readTarget(renderer, rt) {
  const { width, height } = rt;
  const px = await renderer.readRenderTargetPixelsAsync(rt, 0, 0, width, height);
  return { width, height, data: Array.from(px), type: px.constructor.name };
}

/** @takram/three-atmosphere's classic WebGL table generator (Bruneton's precomputation), timed wall-clock. */
async function takram() {
  const { WebGLRenderer, HalfFloatType: H } = await import('three');
  const { PrecomputedTexturesGenerator, AtmosphereParameters } = await import('@takram/three-atmosphere');
  const renderer = new WebGLRenderer({ canvas: document.getElementById('c') });
  const gen = new PrecomputedTexturesGenerator(renderer, { type: H });
  const r = { times: [] };
  for (let i = 0; i < 4; i++) {
    const params = new AtmosphereParameters();
    params.mieScattering.setScalar(0.003996 * (1 + 0.1 * i));
    params.mieExtinction.setScalar(0.00444 * (1 + 0.1 * i));
    const a = performance.now();
    await gen.update(params);
    r.times.push(performance.now() - a);
  }
  return r;
}

async function main() {
  if (q.get('takram') === '1') { out.takram = await takram(); out.done = true; return; }
  const renderer = new WebGPURenderer({ canvas: document.getElementById('c'), forceWebGL: q.get('backend') !== 'webgpu' });
  await renderer.init();
  out.backend = renderer.backend.isWebGPUBackend ? 'webgpu' : 'webgl2';
  const p = q.get('medium') === 'lv' ? atmosphereParams({ medium: defaultMedium('lv'), groundAltitudeM: 620 }) : brunetonParams();
  const U = createMediumUniforms(p);
  const A = atmosphereNodes(U);
  const luts = createLuts(renderer, U, A);
  const sync = () => renderer.readRenderTargetPixelsAsync(luts.transmittance, 0, 0, 1, 1);
  // first build compiles; time the second
  const t0 = performance.now();
  luts.buildTransmittance(); luts.buildMultiScatter();
  await sync();
  out.firstBuildMs = performance.now() - t0;
  const time = async (fn, n = 5) => { await sync(); const a = performance.now(); for (let i = 0; i < n; i++) fn(); await sync(); return (performance.now() - a) / n; };
  out.transmittanceMs = await time(() => luts.buildTransmittance());
  out.multiScatterMs = await time(() => luts.buildMultiScatter());
  const rc = p.bottomRadius + 0.001;
  out.skyViewMs = await time(() => luts.buildSkyView(0, { rcKm: rc, muS: 0.5, weight: [1, 1, 1] }));
  out.transmittance = await readTarget(renderer, luts.transmittance);
  out.multiScatter = await readTarget(renderer, luts.ms);
  out.skyViews = {};
  for (const alt of [60, 30, 10, 2, -3, -9]) {
    luts.buildSkyView(0, { rcKm: rc, muS: Math.sin((alt * Math.PI) / 180), weight: [1, 1, 1] });
    out.skyViews[alt] = await readTarget(renderer, luts.views[0]);
  }
  // the aerosol changed every frame: count programs, time the rebuilds
  let compiled = 0;
  const be = renderer.backend;
  for (const name of ['createProgram', 'createRenderPipeline', 'createComputePipeline']) {
    if (typeof be[name] === 'function') { const f = be[name].bind(be); be[name] = (...a) => { compiled++; return f(...a); }; }
  }
  const programs = () => compiled;
  const before = programs();
  const frames = [];
  for (let f = 0; f < 60; f++) {
    const a = performance.now();
    const pf = atmosphereParams({ medium: { ...defaultMedium('lv'), aerosolExtinctionPerM: (0.01 + 0.04 * (f % 10) / 10) / 2500 }, groundAltitudeM: 620 });
    U.set(pf);
    luts.buildTransmittance(); luts.buildMultiScatter(); luts.buildSkyView(0, { rcKm: pf.bottomRadius + 0.001, muS: 0.5, weight: [1, 1, 1] });
    await sync();
    frames.push(performance.now() - a);
  }
  out.aerosolFrames = frames;
  out.programsBefore = before; out.programsAfter = programs();
  out.pipelineCount = renderer._pipelines ? [...(renderer._pipelines.caches?.values?.() || [])].length : null;

  out.done = true;
}
main().catch((e) => { out.errors.push(String(e && e.stack || e)); out.done = true; });
