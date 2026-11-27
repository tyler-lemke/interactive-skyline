// The new renderer's sky (plan 01, phase 3; decision 16): the atmosphere draws the sky, the haze and the light, so
// this holds only what the rest of the app expects of "the sky" (the interface of the classic one in
// src/render/legacy/legacySky.js): the key light `sun` (one DirectionalLight for the page's life, the hooks contract),
// aimed at env.state.key with its on-demand shadow map; the ambient light probe; the ground's street glow; the
// buildings' night uniform; the tint of removable towers; the pinned/clock switch. No dome, no scene.fog, no
// hemisphere light: src/render/look.js puts the atmosphere's sky, aerial perspective and light in the scene.
//
// Between frames `sun.intensity` keeps the classic numbers the hooks contract and the landmark checker read (2.7 by
// day, 0.2 at the pinned night, 0 with no key light); the look puts the physical, pre-exposed values on it only while
// the pipeline draws.
import * as THREE from 'three';
import { night } from '../night.js';
import { createKeyLight } from './lighting.js';
import { haze } from '../render/materials/shared.js';
import { onDemandShadow } from '../render/shadowCompat.js';
import { KeyLight } from './atmosphere/lightNode.js';
import { pinnedSunOf } from '../env/environment.js';

const smooth = (t) => t * t * (3 - 2 * t);
const smoothstep = (e0, e1, x) => smooth(Math.min(1, Math.max(0, (x - e0) / (e1 - e0))));
/** The classic looks' numbers the interface still carries (the street glow per grid, the towers' tint, the haze). */
export const CLASSIC = {
  day: { sunPower: 2.7, tint: 0.45, haze: 0xd3dee8, street: [0, 0] },
  night: { sunPower: 0.2, tint: 0.16, haze: 0x3b3850, street: [0.07, 0.26] },
};
/** The towers' tint through dusk, by solar altitude (the classic keyframes'). */
const TINT = [[10, 0.45], [0, 0.36], [-6, 0.22], [-12, 0.17], [-18, 0.16]];
const STREET_GLOW = 0xffa858;
const DEG = Math.PI / 180;

export function tintAt(altDeg) {
  if (altDeg >= TINT[0][0]) return TINT[0][1];
  for (let i = 1; i < TINT.length; i++) {
    if (altDeg >= TINT[i][0]) { const [a0, t0] = TINT[i - 1], [a1, t1] = TINT[i]; return t1 + (t0 - t1) * smooth((altDeg - a1) / (a0 - a1)); }
  }
  return TINT[TINT.length - 1][1];
}

export function createSky() {
  const dayHaze = new THREE.Color(CLASSIC.day.haze), nightHaze = new THREE.Color(CLASSIC.night.haze);
  const sky = {
    physical: true,
    sun: null, probe: null, scene: null, invalidate: null, renderer: null,
    /**
     * The classic sky's dome is gone (the atmosphere draws the sky behind everything); Drive (src/drive/index.js)
     * saves and restores the dome's position around a drive, so a stand-in that is never drawn keeps that member.
     */
    dome: new THREE.Object3D(),
    mode: 'pinned', state: null, imagery: true, terrain: [], current: null, paintedTint: NaN,
    /** decision 72: the tint's scale under clouds (src/render/look.js highlightScale; 1 under a clear sky) */
    tintScale: 1,
    /** What the classic interface carried (src/render/look.js reads the street glow and the classic intensities). */
    classic: { sunPower: CLASSIC.day.sunPower, street: [0, 0], imagery: true, keyBody: 'sun', keyWeight: 1, pinned: true, night: 0 },
    init({ scene, city, invalidate, renderer }) {
      Object.assign(sky, { scene, invalidate, renderer });
      const sun = sky.sun = new KeyLight(0xffffff, CLASSIC.day.sunPower);
      // the shadow map covers a square around the towers, sized per city (until the cascades of T3.6)
      const shade = sky.shade = city.shadow;
      sky.city = city;
      sun.target.position.set(shade.x, 0, -shade.y);
      sun.castShadow = true;
      sun.shadow.mapSize.set(4096, 4096);
      Object.assign(sun.shadow.camera, { left: -shade.half, right: shade.half, top: shade.half, bottom: -shade.half, near: shade.half * 0.5, far: shade.half * 4.5 });
      sun.shadow.bias = -0.0004;
      sun.shadow.normalBias = 1.2;
      onDemandShadow(renderer, sun);
      scene.add(sun, sun.target);
      sky.key = createKeyLight({ sun, renderer, shade });
      sky.aimPinned();
      // the sky's light on everything, as second-order spherical harmonics (src/render/look.js fills it from the
      // atmosphere's CPU reference, section 7.6)
      sky.probe = new THREE.LightProbe();
      sky.probe.name = 'sky light';
      scene.add(sky.probe);
      return sky;
    },
    /** The pinned looks and the settings: the night switch, the photo, the ground's grids. */
    apply({ night: isNight, imagery, terrain }) {
      sky.imagery = imagery;
      sky.terrain = terrain;
      if (sky.mode === 'clock' && sky.state) sky.update(sky.state);
      else sky.look(isNight ? 1 : 0, isNight ? CLASSIC.night.street : CLASSIC.day.street);
      sky.invalidate();
    },
    look(nightValue, street) {
      night.value = nightValue;
      haze.value.lerpColors(dayHaze, nightHaze, nightValue);
      Object.assign(sky.classic, { street: [...street], imagery: sky.imagery, night: nightValue, pinned: sky.mode !== 'clock' });
      if (sky.mode !== 'clock') {
        Object.assign(sky.classic, { keyBody: nightValue > 0.5 ? 'moon' : 'sun', keyWeight: 1, sunPower: nightValue > 0.5 ? CLASSIC.night.sunPower : CLASSIC.day.sunPower });
        sky.sun.intensity = sky.classic.sunPower;
      }
      sky.terrain.forEach((t, i) => {
        t.mesh.material.emissive.set(STREET_GLOW);
        t.mesh.material.emissiveIntensity = (street[i] || 0) * (sky.imagery ? 1 : 0.3);
      });
    },
    /** Clock state (frame step 40): follow env.state. */
    update(state) {
      sky.state = state;
      if (sky.mode !== 'clock') return;
      const alt = state.sun.altDeg;
      const nightValue = smoothstep(2, -6, alt);
      sky.look(nightValue, CLASSIC.night.street.map((v) => v * state.lights.street));
      sky.light(state);
      const tint = tintAt(alt) * sky.tintScale;
      // paintedTint is NaN after setMode('clock') (and at first): a comparison with NaN is false, so the test is
      // written to be true then; as `> 0.004` it never was, and the towers kept the tint of their last paint (the
      // pinned day's or night's, by settings.night) instead of following the Sun through dusk
      if (!(Math.abs(tint - sky.paintedTint) <= 0.004)) { sky.paintedTint = tint; sky.current = { tint }; sky.onTint(); }
    },
    /**
     * decision 72: the look's scale of the tint under clouds (what a lit white surface displays now over under the clear
     * sky at this Sun). A change repaints at once (the look runs before the frame is drawn), with the same test as update.
     */
    setTintScale(f) {
      if (!(f > 0) || f === sky.tintScale) return;
      sky.tintScale = f;
      if (sky.mode !== 'clock' || !sky.state) return;
      const tint = tintAt(sky.state.sun.altDeg) * f;
      if (!(Math.abs(tint - sky.paintedTint) <= 0.004)) { sky.paintedTint = tint; sky.current = { tint }; sky.onTint(); }
    },
    /** The key light from env.state.key: the Sun, the Moon or nothing (section 7.6). */
    light(state) {
      const { key } = state;
      if (key.body !== 'none') sky.key.aim(key.dir);
      const power = key.body === 'sun' ? CLASSIC.day.sunPower : key.body === 'moon' ? CLASSIC.night.sunPower : 0;
      sky.sun.intensity = power * key.weight;
      Object.assign(sky.classic, { keyBody: key.body, keyWeight: key.weight, sunPower: power, pinned: false });
    },
    setMode(mode, state) {
      sky.mode = mode;
      if (state) sky.state = state;
      if (mode === 'pinned') { sky.aimPinned(); sky.key.reset(); sky.current = null; }
      else sky.paintedTint = NaN;
    },
    /** The pinned light: the afternoon Sun, and at the pinned night the classic renderer's stand-in moon direction. */
    aimPinned() {
      const shade = sky.shade, [az, el] = pinnedSunOf(sky.city).map((d) => d * DEG);
      sky.sun.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(shade.half * 2.5).add(sky.sun.target.position);
      if (sky.renderer) sky.renderer.shadowMap.needsUpdate = true;
    },
    tint: (isNight) => (sky.mode === 'clock' && sky.current ? sky.current.tint : (isNight ? CLASSIC.night : CLASSIC.day).tint),
    onTint: () => {},
    dispose() {
      sky.scene.remove(sky.sun, sky.sun.target, sky.probe);
      sky.sun.shadow.dispose();
    },
  };
  return sky;
}
