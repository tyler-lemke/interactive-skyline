// The render targets of the camera's sky-glow tables (src/sky/skyglowTables.js draws them; made at boot because the
// sky's nodes read them, while the passes' module loads with the night).
import { RenderTarget } from 'three/webgpu';
import { HalfFloatType, LinearFilter, RepeatWrapping, ClampToEdgeWrapping } from 'three';
import { SKY_TABLE, HAZE_TABLE } from './skyglow.cpu.js';

/** The two targets the tables are drawn into (made at boot by skyglow.js: the sky's nodes read them; this module is loaded with the night). */
export function tableTargets() {
  const { az: SA, el: SE } = SKY_TABLE;
  const { az: HA, el: HE, slices: HS } = HAZE_TABLE;
  const target = (w, h, repeatU) => {
    const rt = new RenderTarget(w, h, { type: HalfFloatType, depthBuffer: false });
    const t = rt.texture;
    t.minFilter = t.magFilter = LinearFilter;
    t.wrapS = repeatU ? RepeatWrapping : ClampToEdgeWrapping;
    t.wrapT = ClampToEdgeWrapping;
    t.generateMipmaps = false;
    return rt;
  };
  return { skyRT: target(SA, SE, true), hazeRT: target(HA * HS, HE, false) };
}

