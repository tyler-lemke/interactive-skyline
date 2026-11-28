// The render pipeline (plan 01, sections 5.4, 5.7 and 11.8; task T2.4): the scene pass in half float, the stages
// other plans hook into, bloom, tone mapping, and probe() for reading scene-referred light at a pixel.
//
//   scene pass (HDR colour and depth, MSAA)          sceneColor, sceneDepth
//     -> stages afterScene, afterWorld, beforeBloom, afterAA   (node stages, in that order; render stages draw into
//                                                               the scene pass's own targets right after it)
//     -> bloom (13-tap down, tent up; mixed in)       bloom
//     -> stage afterBloom
//     -> tone map (ACES, AgX or Neutral) and sRGB
//     -> stage overlay
//
// Stage `beforeScene` render callbacks run before the scene pass. The classic renderer (?renderer=legacy) has no
// pipeline: createPipeline() returns a stand-in whose render() is renderer.render(scene, camera).
import { RenderPipeline, RenderTarget, QuadMesh, MeshBasicNodeMaterial, FloatType, RGBAFormat, NearestFilter, NodeUpdateType,
  NoToneMapping, ACESFilmicToneMapping, AgXToneMapping, NeutralToneMapping, SRGBColorSpace, Vector3, HalfFloatType } from 'three/webgpu';
import { pass, uniform, vec2, vec4, float, texture, mix, renderOutput, saturation, luminance, rtt } from 'three/tsl';
import { createBloom } from './bloom.js';
import { darkEndNode } from './darkEnd.js'; // phase 4

export const TONE_MAPPINGS = { aces: ACESFilmicToneMapping, agx: AgXToneMapping, neutral: NeutralToneMapping };
const ORDER = ['afterScene', 'afterWorld', 'beforeBloom', 'afterAA', 'afterBloom', 'overlay'];
/** Rec. 709 luminance of linear RGB (the working space) */
export const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * What the scene pass keeps of its multisampled buffers. Each frame the pass resolves its multisampled colour into the
 * texture everything after it reads; by default three also resolves the depth and stores both multisampled buffers to
 * memory, for whatever might draw into them again or read the depth. Only stages can: a render stage after the scene
 * draws into the multisampled buffers (it needs them stored), a node stage may read sceneDepth. With no stage
 * registered (the app as it ships) the pass discards them, which on a tiled GPU (the reference Apple M4) keeps them in
 * tile memory instead of writing about 48 MB a frame at 1280 x 800 and High. The picture is the same: nothing reads
 * what is no longer kept.
 *
 * Except on WebGPU below 4x: a 2-sample colour attachment whose data are discarded (three makes it a transient
 * attachment) resolved to black in Chrome on the reference M4, so Low drew a blank canvas from its first frame and a
 * drop from High to Low blanked the app (plan 03's "blank frame", 24 Nov 2026). There the colour is stored; the depth
 * may still be discarded (measured). Pure.
 * @param {{ stages: { at: string, render?: Function, node?: Function }[], samples: number, webgpu: boolean }} o
 */
export function bufferPolicy({ stages, samples, webgpu }) {
  const store = stages.some((s) => s.render && s.at !== 'beforeScene' && s.at !== 'overlay');
  const colorMustStore = webgpu && samples > 1 && samples < 4;
  // phase 6 (T6.7): WebGPU has no depth resolve, a node stage that reads the depth (readsDepth: the light shafts) samples
  // the multisampled depth itself, which a discarded (transient) attachment cannot be ("usage doesn't include
  // TextureBinding" on every frame)
  const depthRead = webgpu && samples > 1 && stages.some((s) => s.node && s.readsDepth);
  return { storeMultisampledColorBuffer: store || colorMustStore, storeMultisampledDepthBuffer: store || depthRead, storeMultisampledStencilBuffer: store,
    resolveDepthBuffer: stages.length > 0 };
}

/** The classic renderer's stand-in: no post, the renderer draws the scene as it always has. */
function legacyPipeline({ renderer, scene, camera }) {
  let cam = camera;
  return {
    legacy: true,
    render() { renderer.render(scene, cam); },
    setCamera(c) { cam = c; },
    prepare: [], around: [],
    addStage() { return () => {}; },
    configure() {},
    get settings() { return { toneMapping: 'aces', bloom: 0, contrast: 0, saturation: 0 }; },
    sceneColor: null, sceneDepth: null, bloom: null,
    probe() { return Promise.reject(new Error('probe() needs the new renderer (the classic one has no HDR target)')); },
  };
}

/**
 * @param {{ renderer, scene, camera, legacy?: boolean, exposure?: { value: number } }} o
 *   `exposure`: the pre-exposure uniform (env.nodes.exposure, section 7.2) that probe() divides out.
 */
export function createPipeline({ renderer, scene, camera, legacy = false, exposure = { value: 1 } }) {
  if (legacy) return legacyPipeline({ renderer, scene, camera });
  const scenePass = pass(scene, camera);
  // once per pipeline.render(), not once per animation frame (the default): the view tiles, probe(), capture() and the
  // performance hook draw the scene several times within one animation frame, from different cameras. Checked on
  // every render call (RENDER), run only when the token moved: bloom's own passes sample the scene pass too, and a
  // plain RENDER update would draw the scene again for each of them
  scenePass.updateBeforeType = NodeUpdateType.RENDER;
  const token = { value: 0 };
  const sceneColor = scenePass.getTextureNode('output');
  const sceneDepth = scenePass.getTextureNode('depth');
  const stages = [];
  const settings = { toneMapping: 'aces', bloom: 0, contrast: 0, saturation: 0, bloomScale: 0.5, bloomMips: 5 };
  const bloomStrength = uniform(0), contrast = uniform(0), sat = uniform(0);
  // [atmosphere-2, shared edit] the eye's adaptation to the colour of the light (setWhiteBalance; 1 leaves it)
  const whiteBalance = uniform(new Vector3(1, 1, 1));
  const output = new RenderPipeline(renderer);
  output.outputColorTransform = false; // tone mapping and sRGB happen in the graph, so `overlay` can follow them
  let bloom = null;
  // [atmosphere-2, shared edit] whether the bloom's passes run this frame (setBloomActive): off, its mix weight is 0 and
  // its nine passes are skipped, with the graph as it is (no rebuild, so no hitch when it comes back at dusk)
  let bloomOn = true;

  // render callbacks of the stages after the scene pass draw into its own colour and depth, right after it
  const drawScene = scenePass.updateBefore.bind(scenePass);
  let drawnToken = -1;
  scenePass.updateBefore = (frame) => {
    if (drawnToken === token.value) return undefined;
    drawnToken = token.value;
    for (const s of stages) if (s.at === 'beforeScene' && s.render) s.render(renderer, frame, null);
    const result = drawScene(frame);
    if (bloom && bloomOn) bloom.run(renderer);
    const late = stages.filter((s) => s.render && s.at !== 'beforeScene' && s.at !== 'overlay');
    if (late.length) {
      const target = renderer.getRenderTarget(), autoClear = renderer.autoClear;
      renderer.setRenderTarget(scenePass.renderTarget);
      renderer.autoClear = false;
      for (const s of late) s.render(renderer, frame, scenePass.renderTarget);
      renderer.autoClear = autoClear;
      renderer.setRenderTarget(target);
    }
    return result;
  };

  // What the scene pass keeps of its multisampled buffers (bufferPolicy, below). The WebGPU backend makes discarded
  // multisampled textures transient (they cannot be loaded): a change re-creates them.
  let builtSamples = renderer.samples;
  function keepBuffers() {
    const target = scenePass.renderTarget;
    const want = bufferPolicy({ stages, samples: renderer.samples, webgpu: !!renderer.backend?.isWebGPUBackend });
    if (Object.keys(want).every((k) => target[k] === want[k])) return;
    Object.assign(target, want);
    target.dispose();
  }

  let staged = null, stagedProbe = null; // phase 7 (T7.4)
  function build() {
    // a new MSAA count: the target is made again (the WebGL2 backend kept the old framebuffer and drew black)
    if (renderer.samples !== builtSamples) scenePass.renderTarget.dispose();
    builtSamples = renderer.samples;
    keepBuffers();
    let color = sceneColor;
    // bloomAt (phase 7, T7.4): the blurred frame at a given uv, for stages after the bloom (null without it)
    const inputs = () => ({ color, depth: sceneDepth, bloom: bloom ? bloom.node : vec4(0), bloomAt: bloom ? bloom.sample : null });
    const nodeStages = (at) => { for (const s of stages) if (s.at === at && s.node) color = s.node(inputs()); };
    nodeStages('afterScene');
    nodeStages('afterWorld');
    nodeStages('beforeBloom');
    nodeStages('afterAA');
    if (settings.bloom > 0) {
      // bloom reads the scene pass's resolved colour (node stages before it do not reach the halo)
      if (!bloom) bloom = createBloom(scenePass.getTexture('output'), settings.bloomScale, settings.bloomMips);
      // mixed in, not added: a share of each pixel's light moves into the halo, so light is conserved
      color = vec4(mix(color.rgb, bloom.node.rgb, bloomStrength), color.a);
    } else if (bloom) { bloom.dispose(); bloom = null; }
    nodeStages('afterBloom');
    // phase 7 (T7.4): what probe(..., { stages: true }) reads, the light after every stage before the display's own steps
    staged = color; if (stagedProbe) { stagedProbe.material.dispose(); stagedProbe = null; }
    color = vec4(color.rgb.mul(whiteBalance), color.a);
    // phase 4: the night's dark end (src/render/darkEnd.js): what lies far under middle grey is lifted at night
    color = vec4(darkEndNode(color.rgb, { aces: settings.toneMapping === 'aces' }), color.a);
    // a mild contrast and saturation lift after tone mapping keeps daylight from looking flat under AgX (7.3)
    let display = renderOutput(color, TONE_MAPPINGS[settings.toneMapping], SRGBColorSpace);
    if (settings.contrast || settings.saturation) {
      const rgb = saturation(display.rgb, sat.add(1));
      const c = rgb.sub(0.5).mul(contrast.add(1)).add(0.5);
      display = vec4(c.clamp(0, 1), display.a);
    }
    for (const s of stages) if (s.at === 'overlay' && s.node) display = s.node({ ...inputs(), color: display });
    output.outputNode = display;
    output.needsUpdate = true;
  }
  build();

  // probe(): copy one pixel of the scene pass into a float target, read it back, divide out the exposure
  const probeTarget = new RenderTarget(1, 1, { type: FloatType, format: RGBAFormat, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false });
  const probeUv = uniform(vec2(0.5, 0.5));
  const probeMaterial = new MeshBasicNodeMaterial();
  probeMaterial.fragmentNode = vec4(texture(scenePass.getTexture('output'), probeUv).rgb, float(1));
  const probeQuad = new QuadMesh(probeMaterial);

  const pipeline = {
    legacy: false,
    /** Draw one frame of the current view. */
    render() {
      // three applies the MSAA count to the scene pass's target only when the graph is built (PassNode.setup): a
      // change of renderer.samples (a quality level) takes effect through a rebuild
      if (renderer.samples !== builtSamples) build();
      token.value++;
      // work that must be current before anything reads it this frame (the atmosphere's tables), for the camera
      // that draws; not a stage, so it leaves the scene pass's buffers alone
      for (const fn of pipeline.prepare) fn(scenePass.camera);
      for (const fn of pipeline.around) fn(true);
      renderer.toneMapping = NoToneMapping; // the graph tone-maps; the renderer must not do it again
      output.render();
      renderer.toneMapping = TONE_MAPPINGS[settings.toneMapping];
      for (const fn of pipeline.around) fn(false);
    },
    /** fn(true) before and fn(false) after every render (the look puts its light on the scene only while drawing). */
    around: [],
    /** fn(camera) at the start of every render, before `around` (the atmosphere rebuilds its tables there). */
    prepare: [],
    /** The active view: shadows, atmosphere and exposure follow it. */
    setCamera(c) { scenePass.camera = c; output.needsUpdate = true; },
    /**
     * Add work to the frame (section 11.8): { id, at, render?(renderer, frame, target), node?({ color, depth, bloom, bloomAt }) }.
     * Returns a function that removes it.
     */
    addStage(stage) {
      if (!['beforeScene', ...ORDER].includes(stage.at)) throw new Error(`unknown stage slot ${stage.at}`);
      stages.push(stage);
      build();
      return () => { const i = stages.indexOf(stage); if (i >= 0) { stages.splice(i, 1); build(); } };
    },
    /** Change the display: { toneMapping: 'aces' | 'agx' | 'neutral', bloom: 0..1, contrast, saturation }. */
    configure(o) {
      const rebuild = (o.toneMapping && o.toneMapping !== settings.toneMapping) || (o.bloom !== undefined && (o.bloom > 0) !== (settings.bloom > 0))
        || (o.contrast !== undefined && !!o.contrast !== !!settings.contrast) || (o.saturation !== undefined && !!o.saturation !== !!settings.saturation);
      // the bloom's resolution changes in place: disposing it and rebuilding the graph in the same level change as the
      // MSAA count left a deleted texture bound on WebGL2 and the canvas blank (tests/unit/render/pipelineBuffers.test.js)
      if (o.bloomScale !== undefined && bloom && o.bloomScale !== settings.bloomScale) bloom.setScale(o.bloomScale);
      if (o.bloomMips !== undefined && bloom) bloom.setMips(o.bloomMips); // [atmosphere-2]
      Object.assign(settings, o);
      bloomStrength.value = bloomOn ? settings.bloom : 0;
      contrast.value = settings.contrast;
      sat.value = settings.saturation;
      if (rebuild) build();
    },
    get settings() { return { ...settings }; },
    /**
     * [atmosphere-2] Run the bloom this frame or not (the look decides from the light and the view: src/render/look.js
     * bloomWanted). Off, the frame is drawn exactly as with bloom 0, without rebuilding anything.
     */
    setBloomActive(on) {
      on = !!on;
      if (on === bloomOn) return;
      bloomOn = on;
      bloomStrength.value = on ? settings.bloom : 0;
    },
    get bloomActive() { return bloomOn; },
    /**
     * Build the bloom's programs while it is off, without drawing (src/render/bloom.js compile): main.js calls it once
     * the boot's benchmark is over, in idle time, so the first dusk frame or lightning flash finds them ready.
     */
    precompileBloom() { return bloom && !bloomOn ? bloom.compile(renderer) : Promise.resolve(); },
    /**
     * [atmosphere-2] Per-channel gains before tone mapping: the eye's (and a camera's) adaptation to the colour of the
     * light, as Eye mode's exposure is to its level (src/render/look.js adaptation, decision 36). [1, 1, 1] leaves it.
     */
    setWhiteBalance(rgb) { whiteBalance.value.set(rgb[0], rgb[1], rgb[2]); },
    get whiteBalance() { return whiteBalance.value.toArray(); },
    sceneColor, sceneDepth,
    get bloom() { return bloom ? bloom.node : null; },
    /** The scene pass node, for stages that need its targets. */
    scenePass,
    /**
     * The scene-referred light at a point of the screen (NDC, -1..1), before exposure: { luminanceCdM2, rgb }. Draws
     * a frame first, then copies the pixel to a float target and reads it back.
     */
    async probe(ndcX, ndcY, o = {}) {
      return (await pipeline.probeMany([[ndcX, ndcY]], o))[0];
    },
    /**
     * probe() at several points of one frame: [{ luminanceCdM2, rgb }] in the order given ([[ndcX, ndcY], ...]).
     * `o.stages` (phase 7, T7.4): the light after the stages that work in it (through 'afterBloom': the bloom mixed in,
     * before the white balance and the tone mapping) instead of the scene pass's.
     */
    async probeMany(points, o = {}) {
      pipeline.render();
      let quad = probeQuad;
      if (o.stages) {
        // the staged light drawn at the frame's size (its nodes sample at the screen's uv), then sampled at the point
        if (!stagedProbe) {
          const t = rtt(staged, null, null, { type: HalfFloatType });
          const material = new MeshBasicNodeMaterial();
          material.fragmentNode = vec4(t.sample(probeUv).rgb, float(1));
          // the stages' own render targets (the reflections' trace, the shafts' march) were drawn by this frame: held
          // while probing (drawn again from inside this target they came out black)
          const held = [];
          staged.traverse((n) => { if (n.isRTTNode) held.push(n); });
          stagedProbe = { material, quad: new QuadMesh(material), held };
        }
        quad = stagedProbe.quad;
      }
      const auto = o.stages ? stagedProbe.held.map((n) => n.autoUpdate) : [];
      if (o.stages) for (const n of stagedProbe.held) n.autoUpdate = false;
      const target = renderer.getRenderTarget(), out = [];
      const k = 1 / (exposure.value || 1);
      for (const [x, y] of points) {
        probeUv.value.set((x + 1) / 2, (1 - y) / 2); // texture rows run from the top of the frame
        renderer.setRenderTarget(probeTarget);
        quad.render(renderer);
        renderer.setRenderTarget(target);
        const px = await renderer.readRenderTargetPixelsAsync(probeTarget, 0, 0, 1, 1);
        const rgb = [px[0] * k, px[1] * k, px[2] * k];
        out.push({ luminanceCdM2: lum(...rgb), rgb });
      }
      if (o.stages) stagedProbe.held.forEach((n, i) => { n.autoUpdate = auto[i]; });
      return out;
    },
    dispose() { output.dispose(); if (bloom) bloom.dispose(); probeTarget.dispose(); probeMaterial.dispose(); },
  };
  void luminance;
  return pipeline;
}
