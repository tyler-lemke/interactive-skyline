// The key light (plan 01, section 7.6; task T3.5): one DirectionalLight for the life of the page (window.__skyline.sun,
// the hooks contract), a subclass so the renderer gives it a light node of its own (three's Light.registerNode, the
// mechanism of three's SunLight addon and takram's AtmosphereLight): the light's colour and strength come from the
// atmosphere per fragment, the top-of-atmosphere illuminance (the light's colour x intensity, set by the look while
// the pipeline draws) times the transmittance table at the fragment's altitude toward the light, times the far terrain
// shadow (env.nodes.terrainShadow, filled by T3.6), times the cloud shadow (env.nodes.cloudShadow, phase 6). At sunset the valley floor sees the Sun through about 38 air
// masses and a summit 3 km up through about 26: alpenglow, with no special case.
import { DirectionalLight, Vector3 } from 'three';
import { DirectionalLightNode } from 'three/webgpu';
import { positionWorld, texture, dot, length, mix, uniform, renderGroup, vec3, float, Fn, If } from 'three/tsl';

class KeyLightNode extends DirectionalLightNode {
  static get type() { return 'KeyLightNode'; }

  setupDirect(builder) {
    const data = super.setupDirect(builder);
    const atm = this.light && this.light.atmosphere;
    if (!atm || !data) return data;
    const { A, luts } = atm, K = atm.keyLight;
    const P = positionWorld.sub(K.centre);
    const rW = length(P);
    const up = P.div(rW);
    const r = rW.div(1000).add(K.radiusShift);
    const mu = dot(up, K.dir);
    const T = texture(luts.transmittance.texture, A.transmittanceUv(r, mu)).level(0).rgb.mul(A.sunVisibility(r, mu));
    // the far terrain shadow only while the key light is low enough for mountains to shade the valleys (K.terrain, set
    // by the look): three texture slots a fragment, skipped by a branch on a uniform when the light is high (the joined
    // phase 3's speed, 25 November)
    const shadow = atm.terrainShadow ? Fn(() => {
      const v = float(1).toVar();
      If(K.terrain.greaterThan(0.5), () => { v.assign(atm.terrainShadow(positionWorld)); });
      return v;
    })() : 1;
    // the cloud shadow per fragment (phase 6, env.nodes.cloudShadow: its own uniform branch skips it with no cloud),
    // beside the cascades (in the light colour three gives) and the far terrain shadow; atm.cloudShadow is set by the
    // clouds' boot module before the warm-up compiles any material (src/weather/clouds/index.js)
    const cloud = atm.cloudShadow ? atm.cloudShadow(positionWorld) : null;
    // with no key light (K.lit 0: its strength is 0) the transmittance and the terrain and cloud shadows are not computed
    const along = Fn(() => {
      const v = vec3(1).toVar();
      If(K.lit.greaterThan(0.5), () => {
        const a = mix(vec3(1), T.mul(shadow), K.on);
        v.assign(cloud ? a.mul(cloud) : a);
      });
      return v;
    })();
    return { ...data, lightColor: data.lightColor.mul(along) };
  }
}

export class KeyLight extends DirectionalLight {
  constructor(color, intensity) {
    super(color, intensity);
    this.isKeyLight = true;
    /** The atmosphere (src/sky/atmosphere/index.js) whose transmittance the light node reads; null: a plain light. */
    this.atmosphere = null;
  }
}
KeyLight.registerNode(KeyLightNode);

/** Above this altitude the key light's node does not sample the far terrain shadow (no mountain shades a valley then). */
export const TERRAIN_BELOW_DEG = 30;

/** The uniforms the key light node reads (the atmosphere owns one set). */
export function keyLightUniforms(centre) {
  const u = (v, n) => uniform(v).setGroup(renderGroup).setName(n);
  return {
    /** the light's true direction (world, unit) */
    dir: u(new Vector3(0, 1, 0), 'keyDir'),
    centre: u(centre.clone(), 'keyCentre'),
    radiusShift: u(0, 'keyRadiusShift'),
    /** 1: the atmosphere's transmittance per fragment; 0: the light as given (the classic display) */
    on: u(0, 'keyOn'),
    /** 1: the far terrain shadow is sampled (the key light below TERRAIN_BELOW_DEG); 0: skipped */
    terrain: u(1, 'keyTerrain'),
    /** 1: there is a key light (the look sets 0 when its strength is 0: the node then computes nothing) */
    lit: u(1, 'keyLit'),
  };
}
