// The key light (plan 01, section 7.6; task T3.5): one DirectionalLight for the life of the page (window.__skyline.sun,
// the hooks contract), a subclass so the renderer gives it a light node of its own: the light's colour and strength
// come from the atmosphere per fragment, the top-of-atmosphere illuminance times the transmittance table at the
// fragment's altitude toward the light, times the far terrain shadow (env.nodes.terrainShadow, T3.6). At sunset the
// valley floor sees the Sun through about 38 air masses and a summit 3 km up through about 26: alpenglow, with no
// special case.
import { DirectionalLight } from 'three';

export class KeyLight extends DirectionalLight {
  constructor(color, intensity) {
    super(color, intensity);
    this.isKeyLight = true;
  }
}
