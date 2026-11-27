// The shipped look on the new renderer (plan 01, T2.5, T2.6 and phase 3): physical light, pre-exposure, automatic
// exposure. Frame step 44, after env.update and the sky (40) and before the pipeline (60). Each rendered frame it
//   1. takes the light from the atmosphere (src/sky/lighting.js createSkyLight: the key body through the
//      atmosphere, the sky's light as spherical harmonics) and the interim city light (src/render/photometry.js),
//   2. runs the exposure (src/render/exposure.js) from the prior those lights give (decision 17),
//   3. writes the pre-exposed intensities: key light, the sky's light probe, the city's own ambient light, the
//      ground's street glow, and the uniforms the materials read (exposure, legacyScale, switch-on), and hands the
//      lights and the exposure to the atmosphere, whose sky is the scene's background and whose aerial perspective
//      is the scene's fog node.
//
// `?display=classic` keeps the classic look instead, on the classic sky (src/render/legacy/legacySky.js, decision
// 16): its own values, exposure 1, ACES, no bloom. The parity specs use it to compare materials with the classic
// renderer; nothing here runs on that renderer.
import { AmbientLight, Color, Mesh, SphereGeometry, BackSide } from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { physicalLights, priorEv100, viewPriorEv100, streetCdM2, PHOTOMETRY } from './photometry.js';
import { createExposure, VIEW_EYE, LEGACY_EYE } from './exposure.js';
import { shadowOptions } from './shadows.js';
import { TERRAIN_BELOW_DEG } from '../sky/atmosphere/lightNode.js';
import { exposure as exposureUniform, physical, legacyScale } from './materials/shared.js';
import { DARK_END, darkEndStrength, nightWeight } from './darkEnd.js'; // phase 4
import { colorTemperatureToLinearSrgb } from '../core/units.js';
import { lum } from './pipeline.js';
import { positionWorld, positionLocal, cameraPosition, cameraFar, normalize, modelWorldMatrixInverse, vec4 } from 'three/tsl';
import { skyNode } from '../sky/atmosphere/skyNode.js';
import { createSkyLight } from '../sky/lighting.js';

const DEG = Math.PI / 180;
/** The moonless natural night sky at the zenith until T3.7 draws it (21.6 mag/arcsec2). */
const NATURAL_ZENITH_CDM2 = 10.8e4 * 10 ** (-0.4 * 21.6);
/** Tone mapping and bloom of the shipped look (section 7.3). */
/** AgX renders mid-grey about half a stop darker than ACES: the shipped display exposes that much more. */
export const SHIPPED_OFFSET_EV = 0.5;
export const SHIPPED_DISPLAY = { toneMapping: 'agx', bloom: 0.06, contrast: 0.08, saturation: 0.12 };
const lumOf = (c) => Math.max(lum(c.r, c.g, c.b), 1e-6);

/** The display the address asks for: 'classic' or the shipped 'physical' one. */
export const displayFromSearch = (search) => (new URLSearchParams(search).get('display') === 'classic' ? 'classic' : 'physical');

/**
 * The eye's adaptation to the colour of the light (decision 36). The pipeline renders against D65; daylight at the
 * ground is the Sun's direct light, warmer than D65, plus the sky's, bluer. Against D65 a sunlit white is cream and
 * the haze toward the Sun, sunlight scattered with red above green and blue from the air, reads lavender; the eye
 * (and a camera's white balance) adapts to the light it is in, as Eye mode's exposure adapts to its level. So the
 * frame is scaled per channel toward the illuminant on level ground (the direct light times sin of the Sun's altitude,
 * plus the sky's), by a degree DAYLIGHT_ADAPTATION by day, fading out between ADAPT_SUN_DEG: a dusk and a night keep
 * the colour of their light, as the eye leaves them. Gains normalised so the luminance is unchanged. Pure.
 */
export const DAYLIGHT_ADAPTATION = 0.8;
export const ADAPT_SUN_DEG = Object.freeze([-2, 10]);
export function adaptation(L, degree = DAYLIGHT_ADAPTATION) {
  // under clouds the sky's light is the light they pass on (diffuseRgb), not the clear sky's blue behind them: adapted
  // to that blue, a grey overcast was warmed to sand (the rain preset at 13:00: blue's gain 0.75)
  const sun = L.sunDirect && L.sunDirect.rgb ? L.sunDirect.rgb : [0, 0, 0], sky = L.diffuseRgb || L.skyRgb || [0, 0, 0];
  const alt = L.key && Number.isFinite(L.key.altDeg) ? L.key.altDeg : -90;
  const s = Math.max(0, Math.sin((alt * Math.PI) / 180));
  const e = [0, 1, 2].map((c) => sun[c] * s + sky[c]);
  const Y = 0.2126 * e[0] + 0.7152 * e[1] + 0.0722 * e[2];
  const t = Math.min(1, Math.max(0, (alt - ADAPT_SUN_DEG[0]) / (ADAPT_SUN_DEG[1] - ADAPT_SUN_DEG[0])));
  const d = degree * t * t * (3 - 2 * t);
  if (!(Y > 0) || d <= 0) return [1, 1, 1];
  const g = e.map((x) => 1 + d * (Y / Math.max(x, 1e-9) - 1));
  const gY = 0.2126 * g[0] + 0.7152 * g[1] + 0.0722 * g[2];
  return g.map((x) => x / gY);
}

/** How far outside the view's corner the Sun still needs the bloom for its glare (degrees): the halo's reach. */
export const BLOOM_GLARE_MARGIN_DEG = 20;
/**
 * Whether the bloom has anything to do (decision 33). It is mixed in, a share of every pixel's light moved into a
 * blurred copy (src/render/pipeline.js), and what it is for is the halo round a source far brighter than its
 * surroundings: the lamps, signs and lit windows once they are on, the Moon, and the Sun's glare. By day with the Sun
 * outside the view and its halo's reach, the frame is lit within a few stops and the blurred copy only softens it by a
 * few hundredths; the passes are skipped then. Pure.
 * @param {{ sunAltDeg: number, sunDir: {x,y,z} | null, keyBody: string, lights: { street?: number, windows?: number,
 *   signs?: number } | null, camDir: {x,y,z} | null, halfDiagDeg: number }} o
 */
export function bloomWanted({ sunAltDeg, sunDir, keyBody, lights, camDir, halfDiagDeg }) {
  if (!(sunAltDeg >= 0) || keyBody !== 'sun') return true; // twilight, the night, the Moon as the key
  if (lights && ((lights.street || 0) > 0 || (lights.windows || 0) > 0 || (lights.signs || 0) > 0)) return true;
  if (!sunDir || !camDir) return true;
  const cos = (sunDir.x * camDir.x + sunDir.y * camDir.y + sunDir.z * camDir.z)
    / Math.max(1e-9, Math.hypot(sunDir.x, sunDir.y, sunDir.z) * Math.hypot(camDir.x, camDir.y, camDir.z));
  const deg = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
  return deg < halfDiagDeg + BLOOM_GLARE_MARGIN_DEG;
}

/** decision 72's scale of the highlight under clouds; ?hlScale=0 leaves it out (comparisons) */
const HL_SCALE = typeof location === 'undefined' || new URLSearchParams(location.search).get('hlScale') !== '0';

export function createLook(app, { display = displayFromSearch(globalThis.location ? location.search : '') } = {}) {
  const { scene, sky, env, renderer, pipeline, clock, settings } = app;
  const classicDisplay = display === 'classic';
  const warm = colorTemperatureToLinearSrgb(PHOTOMETRY.cityKelvin);
  const cityLight = new AmbientLight(new Color(...warm), 0);
  cityLight.name = 'city light';
  scene.add(cityLight);
  physical.value = classicDisplay ? 0 : 1;

  const current = { keyLux: 0, ambientLux: 0, cityLux: 0, priorEv: 15, keyAltDeg: 32 };
  const exposure = createExposure({ renderer, pipeline, uniform: exposureUniform, clock, settings, offsetEv: SHIPPED_OFFSET_EV, invalidate: app.invalidate,
    // the atmosphere's view prior has its own Eye curve; the classic sky keeps the level card's
    curve: app.atmosphere && !classicDisplay && sky.physical ? VIEW_EYE : LEGACY_EYE,
    prior: () => current.priorEv });
  if (classicDisplay) {
    exposure.hold(1);
    pipeline.configure({ toneMapping: 'aces', bloom: 0, contrast: 0, saturation: 0 });
  } else {
    // the shipped display (section 7.3): AgX with a mild contrast and saturation lift, a little bloom mixed in
    pipeline.configure(SHIPPED_DISPLAY);
  }

  const atm = app.atmosphere;
  const physicalSky = !!atm && !classicDisplay && !!sky.physical;
  // the J2000 -> scene rotation (the ecliptic for the zodiacal light), memoised to a minute of simulation time
  let eqjKey = NaN, eqjValue = null;
  const eqjAt = (t) => { const k = Math.round(t / 60000); if (k !== eqjKey) { eqjKey = k; eqjValue = env.ephemeris.eqjToScene ? env.ephemeris.eqjToScene(t) : null; } return eqjValue; };
  const skyLight = physicalSky ? createSkyLight(atm) : null;
  /** The environment's sky values from the atmosphere (section 11.4). */
  const writeSky = (s, L) => {
    s.sky.ambientLux = L.skyLux;
    s.sky.horizontalLux = L.skyLux + L.directLux;
    s.sky.zenithCdM2 = Math.max(L.zenithCdM2, NATURAL_ZENITH_CDM2);
  };
  // ...written by the environment itself each time it builds a state (src/env/environment.js setSkyProvider), so an
  // update between frames (Drive's seeks and weather changes make them) never shows its own table to a draw that
  // follows (the review of phase 3: Drive's lamps and wet road read these in their beforeRender)
  // phase 4: with the state's own medium (main.js feeds the atmosphere at step 41, after the state is built at 40, so a
  // weather change lit the first state after it with the old air: the same moment's light differed by 1.4 % with the
  // frames drawn, and Drive's street lamps switched on it, the rain-on-glass check)
  const ownMedium = (s) => { if (atm.setMedium) atm.setMedium(env.mode === 'clock' ? s.medium || null : null); };
  if (physicalSky && env.setSkyProvider) env.setSkyProvider((s) => { ownMedium(s); writeSky(s, skyLight.compute(s, { ...env.ephemeris.at(s.timeMs), eqjToScene: eqjAt(s.timeMs) })); });
  current.sh = new Array(27).fill(0);
  current.keyRgb = [1, 1, 1];

  let adaptColour = true; // look.adaptColour (lights() runs before the look object exists)
  function lights() {
    const s = env.state, c = sky.classic;
    if (physicalSky) {
      const L = skyLight.compute(s, { ...env.ephemeris.at(s.timeMs), eqjToScene: eqjAt(s.timeMs) });
      current.light = L; // phase 6: the cloud renderers read the light from here
      current.keyLux = L.key.lux; current.keyRgb = L.key.rgb; current.keyAltDeg = L.key.altDeg;
      current.keyToaLux = L.key.toaLux; current.keyToaRgb = L.key.toaRgb;
      // phase 6, interim (decision C13): the clouds' mean transmission of the key body's beam, until the key light's
      // node carries the cloud shadow per fragment (with the shadows' merge); 1 with no cloud or once that is wired
      current.keyCloud = L.clouds && !(atm && atm.keyLightCloudShadow) ? (s.key.body === 'moon' ? L.clouds.beamT.moon : L.clouds.beamT.sun) : 1;
      atm.keyLight.dir.value.copy(L.key.dir);
      // whether there is a key light: the light the node is given (above the atmosphere, x weight), not what reaches the
      // ground (0 just below the horizon while the Sun's weight is not yet: the node would then skip the transmittance
      // and pass the light at full strength)
      const keyLit = L.key.toaLux > 0;
      atm.keyLight.lit.value = keyLit ? 1 : 0;
      atm.keyLight.terrain.value = keyLit && L.key.altDeg < TERRAIN_BELOW_DEG ? 1 : 0;
      current.ambientLux = L.skyLux; current.sh = L.sh;
      Object.assign(current, physicalLights({ keyBody: 'none' }, { pinned: c.pinned, moonLux: 0, ambientLux: L.skyLux, street: s.lights.street }), { keyLux: L.key.lux });
      // phase 4: the city's light on itself and its emission from the night-lights grid and the light registry,
      // recomputed when the lights change (an edit, the slider, the hour); the lights-out factor is in them
      const city = app.nightSky ? app.nightSky.cityTerms() : null;
      if (city) { current.cityLux = city.cityLux; current.emissionLux = city.emissionLux; }
      else { const cf = s.lights.cityFactor ?? 1; current.cityLux *= cf; current.emissionLux *= cf; }
      // the eye's adaptation to the light's colour (decision 36)
      current.whiteBalance = adaptColour ? adaptation(L) : [1, 1, 1];
      // phase 4: the night's dark end follows how night-like the light is (src/render/darkEnd.js)
      darkEndStrength.value = DARK_END.on ? nightWeight(current.priorEv ?? 15) : 0;
      if (pipeline && pipeline.setWhiteBalance) pipeline.setWhiteBalance(current.whiteBalance);
      // the view prior (the phase 3 review): what a level view holds, from the light alone
      current.skyHorizonCdM2 = L.skyHorizonCdM2;
      if (!priorTerms) current.priorEv = viewPriorEv100(current);
      else {
        // a mode whose camera is not standing in the lit city (Fly) replaces the light terms; the sky near the horizon
        // stays the atmosphere's
        current.priorTerms = priorTerms({ keyLux: current.keyLux, keyAltDeg: current.keyAltDeg, ambientLux: current.ambientLux,
          cityLux: current.cityLux, emissionLux: current.emissionLux, keyBody: s.key.body, street: s.lights.street });
        // the view prior's sky term rides with the terms, so what reads them (Fly's cabin, src/flight/cabin/cabin.js
        // guardEv) computes with the prior that set the exposure (decision 26)
        current.priorTerms.skyHorizonCdM2 = L.skyHorizonCdM2;
        current.priorEv = viewPriorEv100(current.priorTerms);
      }
      // decision 72: the removable towers' highlight is a display-referred tint (src/sky/sky.js tintAt, by the Sun alone);
      // under clouds the lit city is displayed dimmer and the tint was not (the rain's afternoon: highlighted roofs 5.8
      // times their unlit selves, white against a grey city). Scaled by what a lit white surface displays now over what
      // it displays under the clear sky at this Sun: the horizontal light (the key, the sky, the city's own) times the
      // exposure the eye settles at for it. Exactly 1 without clouds: the clear day and the night are as they were
      let hs = 1;
      if (L.clear && !priorTerms && HL_SCALE) {
        const pClear = viewPriorEv100({ ...current, keyLux: L.clear.keyLux, ambientLux: L.clear.skyLux, skyHorizonCdM2: L.clear.skyHorizonCdM2 });
        const city = current.cityLux || 0;
        const now = (L.directLux + L.skyLux + city) * exposure.expectedFor(current.priorEv);
        const clear = (L.clear.directLux + L.clear.skyLux + city) * exposure.expectedFor(pClear);
        hs = clear > 0 ? Math.min(4, Math.max(0.02, now / clear)) : 1;
      }
      current.highlightScale = hs;
      if (sky.setTintScale) sky.setTintScale(hs);
      writeSky(s, L);
      return;
    }
    const keyDir = s && s.key && s.key.body !== 'none' ? s.key.dir : sky.sun.position.clone().sub(sky.sun.target.position).normalize();
    current.keyAltDeg = c.pinned ? 32 : Math.asin(Math.max(-1, Math.min(1, keyDir.y))) / DEG;
    const ambientLux = c.pinned ? (c.keyBody === 'sun' ? 15000 : s.sky.ambientLux) : s.sky.ambientLux;
    const street = s ? s.lights.street : 0;
    Object.assign(current, physicalLights(c, { pinned: c.pinned, moonLux: s ? s.moon.illuminanceLux : 0, ambientLux, street }));
    if (!priorTerms) { current.priorEv = priorEv100(current); return; }
    // a mode whose camera is not standing in the lit city (the flight) gives the prior its own terms (and the city light its lux)
    current.priorTerms = priorTerms({ keyLux: current.keyLux, keyAltDeg: current.keyAltDeg, ambientLux: current.ambientLux,
      cityLux: current.cityLux, emissionLux: current.emissionLux, keyBody: c.keyBody, street });
    current.priorEv = priorEv100(current.priorTerms);
  }
  /** setPriorTerms(fn): fn(terms) -> the terms the prior is computed from (null: the lights' own, as by default). */
  let priorTerms = null;

  // The physical, pre-exposed intensities are put on the lights only while the pipeline draws, and the classic
  // values the legacy sky set are put back after: window.__skyline.sun and the landmark checker read them, and
  // they keep their meaning between frames (the hooks contract).
  const saved = { sun: 0, hemi: 0, terrain: [], sunColor: new Color() };
  function applyLight(on) {
    if (classicDisplay) return;
    const terrain = sky.terrain || [];
    if (!on) {
      sky.sun.intensity = saved.sun; cityLight.intensity = 0;
      if (sky.hemi) sky.hemi.intensity = saved.hemi;
      if (physicalSky) sky.sun.color.copy(saved.sunColor);
      terrain.forEach((t, i) => { t.mesh.material.emissiveIntensity = saved.terrain[i]; });
      return;
    }
    saved.sun = sky.sun.intensity; saved.hemi = sky.hemi ? sky.hemi.intensity : 0;
    saved.sunColor.copy(sky.sun.color);
    saved.terrain = terrain.map((t) => t.mesh.material.emissiveIntensity);
    const k = exposureUniform.value, c = sky.classic;
    if (physicalSky) {
      // above the atmosphere: the key light's node multiplies by the transmittance at each fragment (T3.5)
      sky.sun.color.setRGB(...current.keyToaRgb);
      sky.sun.intensity = current.keyToaLux * k * (current.keyCloud ?? 1);
      const co = sky.probe.sh.coefficients;
      for (let i = 0; i < 9; i++) co[i].set(current.sh[i * 3] * k, current.sh[i * 3 + 1] * k, current.sh[i * 3 + 2] * k);
    } else {
      sky.sun.intensity = (current.keyLux * k) / lumOf(sky.sun.color);
      sky.hemi.intensity = (current.ambientLux * k) / lumOf(sky.hemi.color);
    }
    // Fly (plan 03) may give the city's ambient light its own lux (look.setPriorTerms: the lamps' light at the aircraft);
    // phase 4: otherwise current.cityLux carries the lights-out factor already in the physical look (the ground's
    // emission is its own node, src/sky/nightlightsGpu.js, so the classic street glow is off there)
    const flyLux = current.priorTerms && Number.isFinite(current.priorTerms.cityLightLux) ? current.priorTerms.cityLightLux : null;
    const cityLux = flyLux ?? current.cityLux;
    const factor = flyLux !== null || !physicalSky ? env.nodes.cityFactor.value : 1;
    cityLight.intensity = (cityLux * k * factor) / lumOf(cityLight.color);
    terrain.forEach((t, i) => {
      const m = t.mesh.material;
      m.emissiveIntensity = physicalSky && app.nightSky ? 0 : (streetCdM2(c.street[i] || 0) * (c.imagery ? 1 : 0.3) * k * env.nodes.cityFactor.value) / lumOf(m.emissive);
    });
  }
  pipeline.around.push(applyLight);
  if (!classicDisplay) lights();

  // phase 3: the atmosphere's sky behind everything (T3.3) and its aerial perspective on everything lit (T3.4)
  if (physicalSky) {
    sky.sun.atmosphere = atm;
    atm.keyLight.on.value = 1;
    // the far terrain shadow counts once on surfaces: the key light's node (src/sky/atmosphere/lightNode.js) multiplies
    // env.nodes.terrainShadow into every surface the key light reaches, those that receive no shadow map too (Drive's
    // road and roadside, the wide terrain, the apron), so the cascades' node must not multiply it again (T3.6's seam,
    // src/render/shadows.js shadowOptions; read when initShadows builds the node, after the look). The haze's march
    // samples it on its own (froxels.js).
    shadowOptions.terrainInKeyShadow = false;
    // the sky on a dome around the camera, a mesh in the scene rather than scene.backgroundNode, as the classic dome was:
    // tools and specs that hide the scene's objects to draw one alone (Drive's cabin checks) see the clear colour around
    // it, and Drive saves and restores sky.dome around a drive. Drawn after everything opaque, depth-tested, at 0.98 of
    // the drawing camera's far plane (so behind all the ground and the city), so the sky's shader runs only where the sky
    // shows: drawn first and untested it ran on every pixel, 1.1 ms a frame in Salt Lake City's views on the WebGL2
    // backend (the joined phase 3's speed, 25 November). Whatever blends over it is transparent, drawn after it. Its
    // vertices are placed in the shader from the drawing camera's own position and far plane (per-render uniforms), not
    // by moving the mesh: with a depth test the mesh's transform has to match the camera that draws it exactly, and one
    // set in onBeforeRender missed a draw in five in the Venus check (the sky not drawn at all).
    const domeMaterial = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false, depthTest: true, fog: false });
    // The mesh's own transform is taken back out (modelWorldMatrixInverse): the classic dome's users move and scale
    // sky.dome (Fly scales it to just inside its far plane, src/flight/world.js; Drive saves and restores it), and a
    // scale of 5 at cruise put this dome beyond the far plane, the clear colour in its place (the night final drew a
    // pale grey sky, the Fly merge of 25 November).
    domeMaterial.positionNode = modelWorldMatrixInverse.mul(vec4(cameraPosition.add(positionLocal.mul(cameraFar.mul(0.98))), 1)).xyz;
    domeMaterial.colorNode = skyNode(atm, atm.sky, normalize(positionWorld.sub(cameraPosition)), { moonMap: atm.moonMap });
    const dome = new Mesh(new SphereGeometry(1, 48, 24), domeMaterial);
    dome.name = 'sky';
    dome.frustumCulled = false;
    dome.renderOrder = 1e9;
    scene.add(dome);
    sky.dome = dome;
    scene.fogNode = atm.froxels.fogNode;
    atm.loadMoonMap().then(() => app.invalidate());
  }

  // the bloom this frame (bloomWanted), for the camera that draws
  const camDir = { x: 0, y: 0, z: -1 };
  function bloomNow() {
    const s = env.state;
    if (!s || !s.sun) return true;
    const cam = pipeline && pipeline.scenePass ? pipeline.scenePass.camera : app.camera;
    if (!cam || !cam.isPerspectiveCamera) return true;
    const e = cam.matrixWorld.elements; // the camera looks down its -z
    camDir.x = -e[8]; camDir.y = -e[9]; camDir.z = -e[10];
    const halfV = (cam.fov * Math.PI) / 360, halfDiagDeg = (Math.atan(Math.tan(halfV) * Math.hypot(1, cam.aspect)) * 180) / Math.PI;
    return bloomWanted({ sunAltDeg: s.sun.altDeg, sunDir: s.sun.dir, keyBody: s.key ? s.key.body : 'none', lights: s.lights, camDir, halfDiagDeg });
  }

  const look = {
    /** [atmosphere-2] 'auto' (bloomWanted), 'always' or 'never': the bloom's passes (sheets and tests compare). */
    bloomMode: 'auto',
    /** [atmosphere-2] the eye's adaptation to the light's colour (decision 36); false for comparisons */
    get adaptColour() { return adaptColour; },
    set adaptColour(v) { adaptColour = !!v; },
    display, exposure, current, cityLight,
    /** phase 6: the sky's light (src/sky/lighting.js); the cloud system gives it the clouds (setClouds) */
    skyLight,
    update(frame) {
      if (env.mode === 'pinned') env.update(); // the pinned state follows settings.night (cached; cheap)
      env.nodes.sync();
      if (classicDisplay) return;
      lights();
      exposure.update(frame);
      if (pipeline && pipeline.setBloomActive) pipeline.setBloomActive(look.bloomMode === 'always' || (look.bloomMode !== 'never' && bloomNow()));
      // the interim legacy surfaces follow the exposure's departure from what the prior alone would give
      legacyScale.value = exposureUniform.value / exposure.expectedFor(current.priorEv);
      if (physicalSky) {
        const t = env.state.timeMs;
        atm.setLights(env.state, exposureUniform.value, { ...env.ephemeris.at(t), eqjToScene: eqjAt(t) });
      }
    },
    /** After the frame is drawn: meter it for the next. */
    afterRender() { if (!classicDisplay) exposure.afterRender(); },
    demand() { return classicDisplay ? 'idle' : exposure.demand(); },
    /** A seek for the exposure: a new view, a pinned look, a new city (`newView` forgets the meter's offsets). */
    seek(newView = true) { exposure.snap(newView); },
    /**
     * Replace the terms the prior is computed from, while a mode needs it (the flight: the light at the aircraft, not
     * in the lit city), or put the default back with null. `fn({ keyLux, keyAltDeg, ambientLux, cityLux, emissionLux,
     * keyBody, street })` returns { keyLux, keyAltDeg, ambientLux, cityLux, emissionLux } for photometry.js
     * priorEv100, every frame, and optionally cityLightLux: the lux of the city's ambient light where the camera is
     * (omitted: plan 01's cityLux); the other lights are not changed. Without it everything is exactly as before.
     */
    setPriorTerms(fn) {
      priorTerms = typeof fn === 'function' ? fn : null;
      if (!priorTerms) delete current.priorTerms;
      exposure.snap(false); // Camera mode: a new prior is a seek (Eye mode follows the prior every frame anyway)
    },
  };
  return look;
}
