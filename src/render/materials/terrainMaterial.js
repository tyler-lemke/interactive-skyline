// The ground's material (plan 01, T2.3 and T4.4): the aerial photo as albedo. On the new renderer a
// MeshLambertNodeMaterial; on the classic renderer the MeshLambertMaterial it always was.
//
// At night the ground emits light (section 7.12, "Terrain"; phase 4): in the physical look, the night-lights grid's
// upward luminance per 500 m cell times a unit-mean pattern from the photo, the switch-on states and the lights-out
// factor (src/sky/nightlightsGpu.js); at the classic display (?display=classic) the classic street glow the legacy sky
// sets (its emissive colour and intensity), as before.
import { MeshLambertMaterial } from 'three';
import { MeshLambertNodeMaterial } from 'three/webgpu';
import { materialEmissive, mix } from 'three/tsl';
import { active } from '../active.js';
import { physical } from './shared.js';
import { groundEmissionNode } from '../../sky/nightlightsGpu.js';
import { applyWetSurface, wetBuild } from '../../weather/rain/wetNodes.js'; // phase 7

/** `wet`: with the wet layer (phase 7: the variant made when the weather first has rain, src/weather/rain/wetVariants.js). */
export function createTerrainMaterial(map, { wet = wetBuild.on } = {}) {
  if (active.legacy) return new MeshLambertMaterial({ map });
  const material = new MeshLambertNodeMaterial({ map });
  // the albedo the material samples anyway is the pattern's input (src/sky/nightlightsGpu.js); without a photo no pattern
  material.emissiveNode = mix(materialEmissive, groundEmissionNode(map ? true : null), physical);
  material.userData.cloudShadowPerVertex = true; // plan 01 phase 6: its fragment stage is full (16 textures in Drive)
  // phase 7: wet ground (T7.3), porosity from the photo's colour; built dry until the weather first has rain
  if (map && wet) applyWetSurface(material, { porosityFrom: map });
  else if (map) { material.userData.makeWet = () => createTerrainMaterial(map, { wet: true }); material.userData.wetKey = 'terrain'; }
  return material;
}
