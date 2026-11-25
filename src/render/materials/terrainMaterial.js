// The ground's material (plan 01, T2.3 and T4.4): the aerial photo as albedo. On the new renderer a
// MeshLambertNodeMaterial; on the classic renderer the MeshLambertMaterial it always was.
//
// At night the ground emits light (section 7.12, "Terrain"; phase 4): in the physical look, the night-lights grid's
// upward luminance per 500 m cell times a unit-mean pattern from the photo, the switch-on states and the lights-out
// factor (src/sky/nightlightsGpu.js); at the classic display (?display=classic) the classic street glow the legacy sky
// sets (its emissive colour and intensity), as before.
import { MeshLambertMaterial } from 'three';
import { MeshLambertNodeMaterial } from 'three/webgpu';
import { materialEmissive, texture, uv, mix } from 'three/tsl';
import { active } from '../active.js';
import { physical } from './shared.js';
import { groundEmissionNode } from '../../sky/nightlightsGpu.js';

export function createTerrainMaterial(map) {
  if (active.legacy) return new MeshLambertMaterial({ map });
  const material = new MeshLambertNodeMaterial({ map });
  // the photo's colour as the pattern's input (linear, as the material reads it); without a photo no pattern
  const photo = map ? texture(map, uv()) : null;
  material.emissiveNode = mix(materialEmissive, groundEmissionNode(photo), physical);
  return material;
}
