// The Low cloud renderer, shells (plan 01, section 7.9; task T6.2): each layer is one surface on the planet sphere at
// its middle height, drawn in the scene pass as a transparent mesh after the opaque world, so the city and the
// mountains in front of it hide it by the depth test and it covers what lies behind it; the sky, the stars and the
// Moon are drawn first and so lie behind every cloud. The atmosphere's aerial perspective is applied in the material.
//
// Per pixel: the view ray's crossing of the layer's middle surface (found analytically, so the deck reaches the
// horizon whatever the camera's far plane), the layer's coverage there, the column's analytic thickness (cloudField
// columnFit), its opacity along the view, and its light: the Sun and the Moon through the atmosphere (the
// transmittance table) and through the layers above (the cloud shadow map), scattered once with a two-lobe phase
// function and many times as a two-stream layer; the sky's light from above and the ground's (and the city's) from
// below, from the CPU model of the light between layers (light.js).
//
// The mesh is a polar grid about the camera's nadir, its vertices computed in the vertex shader relative to the
// camera (the mesh sits at the camera), and pulled in to 95 % of the far plane so the depth test still works there.
import { BufferGeometry, Float32BufferAttribute, Mesh, DoubleSide, BackSide, SphereGeometry, Color } from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  Fn, attribute, float, vec3, vec4, dot, smoothstep, uniform, mix, normalize, cross, length, max, min, abs, exp, sqrt, select, texture, positionWorld, cameraPosition, cameraFar,
} from 'three/tsl';
import { exposure } from '../../render/materials/shared.js';
import { horizonDistance } from '../../core/earth.js';

/**
 * The draw order of the clouds seen from outside (shells and slabs, at 95 % of the far plane): first of the transparent
 * objects, as the farthest. Drawn at 10 to 13 they painted over everything transparent nearer and drawn before them
 * that does not write depth: the city's light sprites and their halos, Drive's lamps and the rain on its glass.
 */
export const CLOUD_ORDER = -40;

/** A polar grid: rings at s = (k / rings)^2 of the cap's radius, `segments` around. Attribute polar = (s, azimuth). */
export function polarGrid(rings = 48, segments = 96) {
  const pos = [], polar = [], index = [];
  pos.push(0, 0, 0); polar.push(0, 0);
  for (let k = 1; k <= rings; k++) {
    const s = (k / rings) ** 2;
    for (let j = 0; j < segments; j++) { pos.push(0, 0, 0); polar.push(s, (j / segments) * Math.PI * 2); }
  }
  const at = (k, j) => (k === 0 ? 0 : 1 + (k - 1) * segments + (j % segments));
  for (let j = 0; j < segments; j++) index.push(0, at(1, j), at(1, j + 1));
  for (let k = 1; k < rings; k++) for (let j = 0; j < segments; j++) {
    const a = at(k, j), b = at(k, j + 1), c = at(k + 1, j), d = at(k + 1, j + 1);
    index.push(a, c, b, b, c, d);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('polar', new Float32BufferAttribute(polar, 2));
  g.setIndex(index);
  return g;
}

/** The cap's radius on the ground for a layer at height hsM above the ground seen from hcM: both horizons, and a margin. */
export const capDistance = (hsM, hcM) => Math.min(horizonDistance(Math.max(hsM, 1)) + horizonDistance(Math.max(hcM, 1)) + 30000, 1000000);

/**
 * The vertex position (camera-relative) of the polar grid on the sphere of radius L.shellR about the planet's centre
 * (U.centreRel, camera-relative), pulled in to 95 % of the far plane along the view ray.
 */
export function shellPosition(U, L) {
  return Fn(() => {
    const polar = attribute('polar', 'vec2');
    const nadir = normalize(U.centreRel.negate());
    const e1 = normalize(cross(vec3(0, 0, 1), nadir));
    const e2 = cross(nadir, e1);
    const angle = polar.x.mul(L.cap).div(L.shellR);
    const radial = e1.mul(polar.y.cos()).add(e2.mul(polar.y.sin()));
    const dirC = nadir.mul(angle.cos()).add(radial.mul(angle.sin()));
    const P = U.centreRel.add(dirC.mul(L.shellR));
    const d = max(length(P), 1);
    return P.mul(min(float(1), cameraFar.mul(0.95).div(d)));
  })();
}

/**
 * The distance along a view ray (unit `dir`, camera-relative) to the sphere at height `hs` above sea level, from a
 * camera at height U.camAlt; the far crossing from below, the near one from above; negative when missed.
 */
export function rayToShell(U, dir, hs) {
  const rc = U.seaR.add(U.camAlt);
  const up = normalize(U.centreRel.negate());
  const mu = dot(dir, up);
  const Rs = U.seaR.add(hs);
  const k = Rs.sub(rc).mul(Rs.add(rc)); // > 0 when the camera is below
  const disc = rc.mul(rc).mul(mu).mul(mu).add(k);
  const root = sqrt(max(disc, 0));
  const below = k.greaterThan(0);
  const tBelow = k.div(root.add(rc.mul(mu)));
  // from above: the near crossing, only when looking down and the ray meets the sphere
  const tAbove = k.negate().div(rc.mul(mu).negate().add(root));
  return select(below, tBelow, select(disc.greaterThanEqual(0).and(mu.lessThan(0)), tAbove, float(-1)));
}

/**
 * The light a layer's surface sends toward the camera, and its opacity: { color (pre-exposed, divided by the
 * opacity so normal blending gives the right radiance), alpha }. Shared by the shells and the sky cube.
 * `L` layer uniforms, `Q` the point relative to the planet's centre, `dir` the view direction (unit), `tauV` the
 * column's vertical optical depth, `atm` the atmosphere, `shadowUp` the transmittance of the layers above toward
 * the Sun (float node), `city` lux from below of the city's light (vec3 node).
 */
export function shadeLayer(cn, atm, { L, Q, dir, tauV, shadowUp = float(1), sunShade = float(1), city = vec3(0), viewerBelow }) {
  const { U } = cn;
  const { A, luts } = atm;
  const up = normalize(Q);
  const muV = max(abs(dot(dir, up)), 0.03);
  const alpha = float(1).sub(exp(tauV.negate().div(muV)));
  const Td = cn.totalT(tauV, float(0.5));
  const Rd = float(1).sub(Td);
  // only light the cloud scatters counts (the sky behind it comes through the blend): of the diffuse light crossing
  // it, what is not straight through (exp(-2 tau) for diffuse light)
  const TdScattered = max(Td.sub(exp(tauV.mul(-2))), 0);
  // the many-times-scattered field exists once the layer is past the single-scattering regime: delta-scaled, its
  // optical depth is (1 - g) tau, and a thin edge keeps single scattering only, whose phase function makes it bright
  // toward the Sun (a silver lining) and fade into the sky away from it (the review of phase 6: no white rim)
  // (cirrus and cirrostratus keep it whole: thin everywhere, they would vanish, and their edges are soft)
  const diffusion = select(L.kind.greaterThan(1.5), float(1), float(1).sub(exp(tauV.mul(-0.15))));
  const light = (toa, ldir) => {
    const muS = dot(up, ldir);
    const T = texture(luts.transmittance.texture, A.transmittanceUv(L.rKm, muS)).level(0).rgb.mul(A.sunVisibility(L.rKm, muS));
    const E = vec3(toa).mul(T);
    const a = max(abs(muS), 0.02);
    const Tb = exp(tauV.negate().div(a));
    const Tt = cn.totalT(tauV, a);
    const nu = dot(dir, ldir);
    const P = cn.phase(nu);
    const sameSide = muS.greaterThan(0).equal(viewerBelow.not());
    // single scattering: reflected (same side) or transmitted
    const ssR = P.mul(a).div(a.add(muV)).mul(float(1).sub(exp(tauV.negate().mul(float(1).div(a).add(float(1).div(muV))))));
    const Tv = exp(tauV.negate().div(muV));
    // mu0 / (mu0 - mu) (exp(-tau / mu0) - exp(-tau / mu)) (Chandrasekhar), tau / mu for a thin layer; the sign was
    // flipped until the review of phase 6, which made every thin margin seen from below darker than the sky behind it
    const diff = a.sub(muV);
    const ssT = select(abs(diff).lessThan(1e-3), P.mul(tauV).mul(Tv).div(muV), P.mul(a).mul(Tb.sub(Tv)).div(diff));
    const msR = float(1).sub(Tt), msT = max(Tt.sub(Tb), 0);
    const here = select(sameSide, ssR, ssT).add(select(sameSide, msR, msT).mul(a).div(Math.PI).mul(diffusion));
    const there = select(sameSide, ssT, ssR).add(select(sameSide, msT, msR).mul(a).div(Math.PI).mul(diffusion));
    // a cloud seen edge-on (far toward the horizon) shows its sides: half its light is from the other face
    const side = float(1).sub(smoothstep(0.05, 0.35, muV)).mul(0.5);
    return E.mul(mix(here, there, side));
  };
  const sun = light(U.sunToa, U.sunDir).mul(shadowUp).mul(sunShade);
  const moon = light(U.moonToa, U.moonDir);
  // the ground under a cloud is in that cloud's own shadow: the light it returns to the base keeps its diffuse part
  // (about a quarter under a clear sky) and the Sun's part only as far as the column lets the beam through, so a thick
  // middle is darker from below than a thin edge (T6.3, the review of phase 6)
  const muSun = max(dot(up, U.sunDir), 0.1);
  const underShadow = float(0.25).add(exp(tauV.mul(-0.2775).div(muSun)).mul(0.75));
  const fromBelow = vec3(L.upIn).mul(underShadow).add(city);
  const amb = select(viewerBelow, vec3(L.diffuseIn).mul(TdScattered).add(fromBelow.mul(Rd)), vec3(L.diffuseIn).mul(Rd).add(fromBelow.mul(TdScattered))).div(Math.PI);
  const radiance = sun.add(moon).add(amb);
  return { color: radiance.div(max(alpha, 1e-3)).mul(exposure), alpha };
}

/**
 * phase 7 (T7.5): the light of a lightning flash at a world point of a cloud (lux, rgb): the flash's intensity over the
 * distance squared, diffused through the cloud (e-folding over 1.5 km), in the channel's colour. 0 with no flash.
 */
export function flashLight(U, Pworld) {
  // the two brightest flashes, each lit on its own: lighting only the brightest moved the light to a flash 50 km away
  // for the one frame another flash outshone a near one between its strokes (the near clouds went dark for a frame)
  const one = (F) => {
    const d2 = max(dot(Pworld.sub(F.xyz), Pworld.sub(F.xyz)), 1e4);
    return F.w.div(d2).mul(exp(d2.sqrt().div(-1500)));
  };
  return vec3(0.82, 0.88, 1).mul(one(U.flash).add(one(U.flash2)));
}

/**
 * The shells: four meshes sharing one material, each drawing the layer in its userData.cloudLayer.
 * `shadow`: the cloud shadow map (shadowMap.js), `city(Q)`: the city's light from below at a point (vec3 node).
 */
/** Low's in-cloud fog: the longest path inside a layer it counts (m). */
export const FOG_PATH_M = 500;

export function createShells(cn, atm, { shadow, city }) {
  const { U } = cn;
  const L = U.active;
  // fog: false: the scene's fog node, on a transparent material, binds the scene pass's own colour (a WebGPU
  // validation error); the aerial perspective is applied here instead, with the same froxel volume
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide, fog: false });
  material.name = 'cloud shells';
  material.positionNode = shellPosition(U, L);
  const shaded = Fn(() => {
    const dir = normalize(positionWorld.sub(cameraPosition));
    const t = rayToShell(U, dir, L.mid);
    const Prel = dir.mul(max(t, 0));
    const Q = Prel.sub(U.centreRel);
    const c = cn.coverage(L, Q.xz, null);
    const tauV = cn.columnFit(L, c).mul(L.top.sub(L.base)).mul(L.sigma);
    const viewerBelow = U.camAlt.lessThan(L.mid);
    const shadowUp = shadow ? shadow.transmittanceMasked(Q.sub(vec3(0, shadow.uniforms.groundR, 0)), L.above) : float(1);
    const s = shadeLayer(cn, atm, { L, Q, dir, tauV, shadowUp, city: city ? city(Q) : vec3(0), viewerBelow });
    // a camera near the middle surface sees the shell fade as the layer's fog takes over (no pop going through)
    const nearMid = smoothstep(0, max(L.top.sub(L.base).mul(0.5), 1), abs(U.camAlt.sub(L.mid)));
    const a = select(t.greaterThan(0), s.alpha, float(0)).mul(U.fade).mul(nearMid);
    // aerial perspective between the camera and the cloud: blended by alpha, alpha (c T + L) + (1 - alpha) behind, which
    // is the right composite because the sky behind already holds the whole path's light
    // at the cloud's own point (the proxy's flat triangles put the haze's distance in steps: bands at sunset)
    const ap = atm.froxels.aerialPerspective(cameraPosition.add(Prel));
    // phase 7: a lightning flash inside or near the cloud lights it
    const flash = flashLight(U, cameraPosition.add(Prel)).div(Math.PI).mul(exposure);
    return vec4(s.color.add(flash).mul(ap.a).add(ap.rgb), a);
  })();
  material.colorNode = shaded.rgb;
  material.opacityNode = shaded.a;
  // inside a layer, Low draws its fog (section 7.9): one sphere about the camera, its opacity from the density where
  // the camera is (the cloud field on the CPU) over half a kilometre, its colour the overcast sky's light
  // Its opacity per direction, from the view's own path inside the layer (to the base looking down, to the top looking
  // up, at most FOG_PATH_M): one opacity for every direction (the density times 500 m) stood at 0.84 twenty metres
  // above the base and was gone one 60 m step below it, a jump of 0.61 in a level view's mean (clouds.spec's descent,
  // at Low); with the path, the view down thins to nothing as the camera reaches the base, as High's inside march does
  const fogColor = uniform(new Color(0, 0, 0)).setName('clFogColor'), fogSigma = uniform(0).setName('clFogSigma');
  const fogBelow = uniform(0).setName('clFogBelow'), fogAbove = uniform(0).setName('clFogAbove');
  const fogMaterial = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: BackSide, fog: false });
  fogMaterial.name = 'cloud fog';
  fogMaterial.colorNode = vec3(fogColor).mul(exposure);
  fogMaterial.opacityNode = Fn(() => {
    const dir = normalize(positionWorld.sub(cameraPosition));
    const path = select(dir.y.lessThan(0), fogBelow.div(max(dir.y.negate(), 1e-3)), fogAbove.div(max(dir.y, 1e-3)));
    return float(1).sub(exp(fogSigma.mul(min(path, FOG_PATH_M)).negate()));
  })();
  const fogMesh = new Mesh(new SphereGeometry(20, 24, 12), fogMaterial);
  fogMesh.name = 'cloud fog';
  fogMesh.frustumCulled = false; fogMesh.matrixAutoUpdate = false; fogMesh.renderOrder = 30; fogMesh.visible = false;
  fogMesh.onBeforeRender = (r, sc, cam) => { cam.getWorldPosition(fogMesh.position); fogMesh.updateMatrix(); fogMesh.updateMatrixWorld(true); };
  const geometry = polarGrid();
  const meshes = [0, 1, 2, 3].map((i) => {
    const m = new Mesh(geometry, material);
    m.name = `cloud shell ${i}`;
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    m.renderOrder = CLOUD_ORDER + (3 - i); // higher layers first, so lower (nearer from below) blend over them
    m.visible = false;
    m.userData.cloudLayer = null;
    m.onBeforeRender = (r, sc, cam) => { cam.getWorldPosition(m.position); m.updateMatrix(); m.updateMatrixWorld(true); };
    return m;
  });
  return {
    material, meshes: [...meshes, fogMesh], kind: 'shells',
    /**
     * Low's in-cloud fog: extinction per metre at the camera, the light inside (cd/m2 rgb, not pre-exposed), and the
     * camera's height above the layer's base and below its top (m; the view's path inside the layer).
     */
    setFog(sigma, rgb, below = FOG_PATH_M, above = FOG_PATH_M) {
      fogSigma.value = sigma;
      fogBelow.value = Math.max(below, 0); fogAbove.value = Math.max(above, 0);
      fogColor.value.setRGB(...rgb);
      fogMesh.visible = 1 - Math.exp(-sigma * FOG_PATH_M) > 0.002;
    },
    /** Show each mesh for its layer state (null: hidden). The camera inside a layer hides it (the fog draws it). */
    update(states, camAltM) {
      meshes.forEach((m, i) => {
        const s = states[i];
        m.userData.cloudLayer = s;
        m.visible = !!(s && s.on);
        // from above, the higher layers are nearer: draw the lower ones first
        if (s) m.renderOrder = camAltM > s.mid ? CLOUD_ORDER + i : CLOUD_ORDER + (3 - i);
      });
    },
    dispose() { geometry.dispose(); material.dispose(); fogMesh.geometry.dispose(); fogMaterial.dispose(); },
  };
}
