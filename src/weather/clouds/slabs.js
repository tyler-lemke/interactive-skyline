// The High cloud renderer, slabs (plan 01, section 7.9; task T6.3): each layer is the slab between its two shells,
// marched in at most eight steps through the 2D field with its vertical profile, so cumulus have lit tops, dark bases
// and parallax, and a deck seen from above shows relief and its own shadow, with no 3D texture.
//
// Drawn like the shells (shells.js): a mesh on the near shell (the base seen from below, the top from above) in the
// scene pass, transparent, after the opaque world; the depth test against the entry point lets the city and the
// mountains hide it. Full resolution, not the half resolution with depth-aware upsampling that section 7.9 planned
// (the orchestrator's decision C7): drawn this way the edges against towers are the scene pass's own, MSAA included,
// and there is nothing to upsample, so nothing crawls; it fits High's budget on the reference M4 (measured, see the
// plan's phase 6 outcome).
//
// The light at each step: the Sun (and Moon) through the atmosphere at the layer and through the layers above (the
// cloud shadow map, at the entry point), and through this layer above the step: its optical depth toward the light,
// from the local top of the column found at a point half-way toward the light (one more coverage sample: the
// "2D sun-optical-depth" of section 7.9, without a map of its own), scattered once with the two-lobe phase
// function and many times as the two-stream diffuse field at that depth;
// the sky's light from above and the ground's and the city's from below, mixed by height in the layer. Each step
// integrates its segment's overlap with the column's occupied height range (no terraces between the slices); the
// density in the core is the profile's mean (0.85 of its peak).
import { BufferGeometry, Mesh, DoubleSide, BackSide, SphereGeometry } from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  Fn, float, vec3, vec4, dot, normalize, max, min, abs, exp, sqrt, select, texture, positionWorld, cameraPosition, log2, clamp, pow, mix,
  Loop, int, cameraProjectionMatrix, screenSize, If, Break,
} from 'three/tsl';
import { exposure } from '../../render/materials/shared.js';
import { smoothstep } from 'three/tsl';
const smoothstepC = (x, a, b) => smoothstep(a, b, x);
import { shellPosition, polarGrid, shadeLayer } from './shells.js';
import { MAP_SIZE, CUMULUS_TOP, CU_EDGE } from '../cloudField.js';
import { EFFECTIVE_RADIUS } from '../../core/earth.js';

export const SLAB_STEPS = 6;
/** Seen from outside: the first-hit search's equal steps through the slab (then four bisections). */
export const SLAB_HIT_STEPS = 20;
/** Seen from outside: samples of the density along the ray from the first hit, for its opacity. */
export const HIT_SAMPLES = 8;
/** Grazing rays take more steps, about one per this many metres (up to SLAB_MAX_STEPS), so cells stay resolved. */
export const SLAB_STEP_M = 900, SLAB_MAX_STEPS = 8; // (SLAB_STEP_M unused since the step count is fixed)
/** Measurement override: ?slabsteps=min,max,metres (tools/clouds/cost.mjs). */
const STEP_OVERRIDE = (() => { try { const v = new URLSearchParams(location.search).get('slabsteps'); return v ? v.split(',').map(Number) : null; } catch { return null; } })();
/** The march stops this far past the entry (grazing rays through a deck are opaque well before). */
export const SLAB_MAX_PATH_M = 60000;
/** The sphere about the camera that carries the march from inside a layer (nearer than this, nothing is covered). */
export const INSIDE_RADIUS_M = 20;

/** The two crossings (near, far) of a view ray (camera-relative, unit `dir`) with the sphere at height `hs` above sea
 * level, and whether it meets it; stable for a camera near the sphere. */
export function sphereRoots(U, dir, hs) {
  const rc = U.seaR.add(U.camAlt);
  const up = normalize(U.centreRel.negate());
  const b = rc.mul(dot(dir, up));
  const Rs = U.seaR.add(hs);
  const k = Rs.sub(rc).mul(Rs.add(rc)); // t^2 + 2 b t - k = 0
  const disc = b.mul(b).add(k);
  const sq = sqrt(max(disc, 0));
  const q = select(b.greaterThanEqual(0), b.add(sq), b.sub(sq)).negate();
  const t1 = q, t2 = k.negate().div(select(abs(q).lessThan(1e-6), float(1e-6), q));
  return { near: min(t1, t2), far: max(t1, t2), hit: disc.greaterThanEqual(0) };
}

/** Ultra (T6.4): more, shorter steps, and the 3D detail noise eroding the edges and varying the density inside. */
export const ULTRA = { minSteps: 24, maxSteps: 24, stepM: 200, detailM: 2400 };

export function createSlabs(cn, atm, { shadow, city, steps = SLAB_STEPS, detail = null }) {
  const ultra = !!detail;
  let minS = ultra ? ULTRA.minSteps : steps, maxS = ultra ? ULTRA.maxSteps : SLAB_MAX_STEPS, stepLen = ultra ? ULTRA.stepM : SLAB_STEP_M;
  if (STEP_OVERRIDE && !ultra) [minS, maxS, stepLen] = STEP_OVERRIDE;
  const { U } = cn;
  const L = U.active;
  const { A, luts } = atm;
  /** The slab's colour and opacity toward this fragment; `inside`: the march starts at the camera, in the layer. */
  const shade = (inside) => Fn(() => {
    const dir = normalize(positionWorld.sub(cameraPosition));
    const below = U.camAlt.lessThan(L.base);
    const base = sphereRoots(U, dir, L.base), top = sphereRoots(U, dir, L.top);
    // from below: in through the base (its far crossing), out through the top; from above: in through the top, out
    // through the base where the ray meets it, else back out through the top; from inside: from the camera, out
    // through the base looking down at it, else through the top
    const meetsBase = base.hit.and(base.near.greaterThan(0));
    const tIn = inside ? float(1) : select(below, base.far, top.near);
    const tOut = inside ? select(meetsBase, base.near, top.far) : select(below, top.far, select(meetsBase, base.near, top.far));
    const valid = tIn.greaterThan(0).and(tOut.greaterThan(tIn));
    const len = min(tOut.sub(tIn), SLAB_MAX_PATH_M);
    // a fixed number of steps for every pixel: a count that changed with the view angle re-laid the steps' boundaries
    // along lines of the screen, and those lines showed as stripes across every cloud
    const n = float(maxS);
    const dt = len.div(n);
    const H = L.top.sub(L.base);
    // the map's level of detail for this distance: a pixel's footprint over a texel
    const pixel = float(2).div(cameraProjectionMatrix.element(1).y.mul(screenSize.y).max(1));
    const lod = clamp(log2(max(tIn.mul(pixel).div(L.tile.div(MAP_SIZE)), 1e-6)), 0, 8);
    // the top of the column (as a height fraction) where the coverage is c
    const topOf = (c) => select(L.kind.lessThan(0.5), pow(max(c, 1e-4), CUMULUS_TOP), select(L.kind.lessThan(1.5), pow(max(c, 1e-4), 0.8).mul(0.5).add(0.5), float(1)));
    const bottomOf = (c) => select(L.kind.lessThan(0.5), float(0), select(L.kind.lessThan(1.5), float(0.5).sub(pow(max(c, 1e-4), 0.8).mul(0.5)), float(0)));
    // optical depth toward a light from a point at height fraction f, with coverage c there and cs half-way toward it
    const toLight = (f, c, cs, mu) => {
      const up = mu.greaterThanEqual(0);
      // through its own column above it, or through the neighbour's toward the light where that stands taller (the
      // relief and self-shadow of section 7.9)
      const t = select(up, max(max(topOf(c), select(cs.greaterThan(0), topOf(cs), float(0))).sub(f), 0), max(f.sub(min(bottomOf(c), select(cs.greaterThan(0), bottomOf(cs), float(1)))), 0));
      return t.mul(H).mul(L.sigma).mul(0.8).div(max(abs(mu), 0.05));
    };
    // the light scattered toward the camera at a point with optical depth tau toward a light of irradiance E: once,
    // with the two-lobe phase function, and many times as the two-stream field (light.js): the diffuse radiance a
    // conservative layer holds at that depth, E |mu| T(tau) / pi, so a thick cloud's lit top is about as bright as
    // its albedo says and its base as its transmission says
    const scatter = (E, tau, nu, mu) => {
      const am = max(abs(mu), 0.05);
      return E.mul(cn.phase(nu).mul(exp(tau.negate())).add(am.mul(cn.totalT(tau, am)).div(Math.PI)));
    };
    const tauHit = float(0).toVar();
    const T = float(1).toVar(), wSum = float(0).toVar(), fAcc = float(0).toVar(), cAcc = float(0).toVar(), tAcc = float(0).toVar();
    // the column at each step boundary (shared by the two steps that meet there): height fraction of the ray, coverage,
    // and the occupied range [lo, hi]; between two boundaries all four are taken as linear, and the share of the step
    // where the ray is inside the range is solved exactly, so neighbouring steps meet with no gap and no terrace
    const fAt = (tt) => dir.mul(tt).sub(U.centreRel).length().sub(U.seaR).sub(L.base).div(H);
    const xzAt = (tt) => dir.mul(tt).sub(U.centreRel).xz;
    // Ultra: the 3D detail noise at a point (0..1), drifting with the layer, fading out with distance
    const nAt = (tt) => {
      if (!ultra) return float(1);
      const Q = dir.mul(tt).sub(U.centreRel);
      const w = vec3(Q.x.sub(L.disp.x), Q.length().sub(U.seaR), Q.z.sub(L.disp.y)).div(ULTRA.detailM);
      return mix(detail.sample(w).level(0).r, float(0.6), smoothstep(20000, 60000, tt));
    };
    const erode = (h, c, nz) => (ultra ? max(h.sub(float(1).sub(nz).mul(0.35).mul(float(1).sub(smoothstep(0.2, 1, c)))), 0) : h);
    const c0v = cn.coverage(L, xzAt(tIn), lod).toVar();
    const f0v = fAt(tIn).toVar();
    const n0v = nAt(tIn).toVar();
    // the interval of s in [0, 1] where a + (b - a) s <= 0
    const below0 = (a, b) => {
      const r = a.div(a.sub(b).add(select(abs(a.sub(b)).lessThan(1e-6), float(1e-6), float(0))));
      const lo = select(a.lessThanEqual(0), float(0), select(b.lessThanEqual(0), clamp(r, 0, 1), float(1)));
      const hi = select(a.lessThanEqual(0), select(b.lessThanEqual(0), float(1), clamp(r, 0, 1)), float(1));
      return { lo, hi };
    };
    // the far shell (section 7.9): along a long path through the slab the march's steps are farther apart than a
    // cumulus is wide and alias into stripes, so beyond 2.5 km of path the column model at the middle surface (Low's
    // shells) takes over, fully past 6 km; the march is skipped where it alone is used
    const wShell = inside ? float(0) : smoothstep(2500, 6000, len);
    If(wShell.lessThan(0.999), () => {
      if (inside) {
        Loop({ start: int(0), end: int(n) }, ({ i }) => {
          const t1 = tIn.add(float(i).add(1).mul(dt));
          const c1 = cn.coverage(L, xzAt(t1), lod);
          const f1 = fAt(t1);
          const n1 = nAt(t1);
          const c0 = c0v, f0 = f0v, n0 = n0v;
          const hi0 = select(c0.greaterThan(0), erode(topOf(c0), c0, n0), float(0)), hi1 = select(c1.greaterThan(0), erode(topOf(c1), c1, n1), float(0));
          const lo0 = select(c0.greaterThan(0), bottomOf(c0), float(1)), lo1 = select(c1.greaterThan(0), bottomOf(c1), float(1));
          // inside: f - hi <= 0 and lo - f <= 0
          const A = below0(f0.sub(hi0), f1.sub(hi1)), B = below0(lo0.sub(f0), lo1.sub(f1));
          const sIn = max(A.lo, B.lo), sOut = min(A.hi, B.hi);
          const share = max(sOut.sub(sIn), 0);
          const sMid = sIn.add(sOut).mul(0.5);
          const c = mix(c0, c1, sMid);
          const core = select(L.kind.lessThan(0.5), smoothstepC(c, 0, 0.35).mul(1 - CU_EDGE).add(CU_EDGE), select(L.kind.lessThan(1.5), c.mul(0.5).add(0.5), c));
          const sigma = core.mul(share).mul(L.sigma).mul(0.85).mul(ultra ? mix(n0, n1, sMid).mul(0.5).add(0.6) : float(1));
          // where the ray enters cloud within the step, weighted by what the camera sees of it (lit once after the march)
          If(share.greaterThan(1e-4), () => {
            const a = float(1).sub(exp(sigma.mul(dt).negate()));
            const w = T.mul(a);
            wSum.addAssign(w);
            fAcc.addAssign(w.mul(clamp(mix(f0, f1, sIn), 0, 1)));
            cAcc.addAssign(w.mul(mix(c0, c1, sIn)));
            tAcc.addAssign(w.mul(tIn.add(float(i).add(sIn).mul(dt))));
            T.mulAssign(float(1).sub(a));
          });
          // opaque: nothing behind counts
          If(T.lessThan(0.01), () => { Break(); });
          c0v.assign(c1); f0v.assign(f1); n0v.assign(n1);
        });
      } else {
        // seen from outside, the first crossing of the ray with the layer's height field (relief mapping; the review of
        // phase 6): the column at (x, z) is cloud between its bottom and its top for the coverage there. Sixteen equal
        // steps find the first sample inside, four bisections the crossing between it and the step before, so the
        // silhouette and the point that is lit move continuously with the view (no step edges); opacity and light come
        // from the column at that point
        // the fine lumps move with height (cumulus only: a stratiform sheet has no sides to show), so a side is not the
        // outline drawn straight up
        const shiftAt = (f) => select(L.kind.lessThan(0.5), clamp(f, 0, 1), float(0));
        const covAt = (tt) => cn.coverage(L, xzAt(tt), lod, shiftAt(fAt(tt)));
        const inCloud = (tt) => {
          const f = fAt(tt);
          const c = cn.coverage(L, xzAt(tt), lod, shiftAt(f));
          const nz = nAt(tt);
          // at a cloud's margin at least a sheet 6 % of the layer thick, so the steps do not alias against it (the fur)
          const lo = bottomOf(c).sub(0.03), hi = max(erode(topOf(c), c, nz), sheet);
          return { c, ok: c.greaterThan(0).and(f.greaterThanEqual(lo)).and(f.lessThanEqual(hi)) };
        };
        const hitT = float(-1).toVar();
        const nHit = SLAB_HIT_STEPS;
        const dh = len.div(nHit);
        const sheet = float(0.06);
        // the steps are dense near the base, where a cumulus' thin margins are (its columns' tops rise from the base),
        // and long where only thick columns reach: from below the first steps are short, from above the last ones; equal
        // steps skipped margins narrower than a step and left them stippled (the review of phase 6)
        const sAt = (k) => { const x = float(k).div(nHit); return select(below, x.mul(x), float(1).sub(float(1).sub(x).mul(float(1).sub(x)))); };
        const prevT = float(0).toVar();
        prevT.assign(tIn);
        Loop({ start: int(0), end: int(nHit + 1) }, ({ i }) => {
          const tt = tIn.add(sAt(i).mul(len));
          If(inCloud(tt).ok, () => { hitT.assign(tt); Break(); });
          prevT.assign(tt);
        });
        If(hitT.greaterThanEqual(0), () => {
          const a = prevT.toVar(), b = hitT.toVar();
          If(hitT.greaterThan(tIn), () => {
            for (let r = 0; r < 4; r++) {
              const m = a.add(b).mul(0.5);
              If(inCloud(m).ok, () => { b.assign(m); }).Else(() => { a.assign(m); });
            }
          });
          const th = b;
          // the opacity: the optical depth along the ray from the crossing, over a third of the slab's path (eight
          // samples of the profile's density), so a ray that first meets a thin margin goes on into the cloud behind it
          // (without that, sky showed between a cumulus' base margin and its side). An integral along the ray, not the
          // thickest of a few columns: a maximum of point samples copied each lump along the ray, streaks converging on
          // the zenith from below (the review of phase 6). The column's coverage for the light is the samples' mean,
          // weighted by what each adds to the opacity.
          const span = max(min(tOut.sub(th), len.mul(0.35)), 1);
          const ds = span.div(HIT_SAMPLES);
          const tauR = float(0).toVar(), cW = float(0).toVar(), wW = float(0).toVar();
          for (let k = 0; k < HIT_SAMPLES; k++) {
            const tk = th.add(ds.mul(k + 0.5));
            const fk = fAt(tk);
            const ck = covAt(tk);
            const dk = cn.profile(L, fk, ck);
            const dt2 = dk.mul(L.sigma).mul(ds);
            const w = exp(tauR.negate()).mul(float(1).sub(exp(dt2.negate())));
            cW.addAssign(w.mul(ck)); wW.addAssign(w);
            tauR.addAssign(dt2);
          }
          const ch = cW.div(max(wW, 1e-6)).max(covAt(th).mul(float(1).sub(clamp(wW.mul(4), 0, 1))));
          const aHit = float(1).sub(exp(tauR.negate()));
          tauHit.assign(tauR);
          T.assign(float(1).sub(aHit));
          wSum.assign(aHit); fAcc.assign(aHit.mul(clamp(fAt(th), 0, 1))); cAcc.assign(aHit.mul(ch)); tAcc.assign(aHit.mul(th));
        });
      }
    });
    {
      const mid = L.base.add(L.top).mul(0.5);
      const tm = sphereRoots(U, dir, mid);
      const tMid = select(below, tm.far, select(tm.hit.and(tm.near.greaterThan(0)), tm.near, tm.far));
      const Qm = dir.mul(max(tMid, 0)).sub(U.centreRel);
      const cm = cn.coverage(L, Qm.xz, lod);
      const muV = max(abs(dot(dir, normalize(Qm))), 0.03);
      const aShell = float(1).sub(exp(cn.columnFit(L, cm).mul(H).mul(L.sigma).negate().div(muV)));
      // blend: the slab's transmittance and entry toward the shell's
      const Tm = mix(T, float(1).sub(aShell), wShell);
      const wm = aShell.mul(wShell);
      wSum.assign(wSum.mul(float(1).sub(wShell)).add(wm));
      fAcc.assign(fAcc.mul(float(1).sub(wShell)).add(wm.mul(0.5)));
      cAcc.assign(cAcc.mul(float(1).sub(wShell)).add(wm.mul(cm)));
      tAcc.assign(tAcc.mul(float(1).sub(wShell)).add(wm.mul(tMid)));
      T.assign(Tm);
    }
    const alpha = select(valid, float(1).sub(T), float(0)).mul(U.fade);
    // the light, once, at the opacity-weighted entry (the march above only gathers where the camera sees cloud); none
    // of it, nor the haze lookup, where the pixel stays clear (a branch most of a broken field's sky takes)
    const out = vec3(0).toVar();
    If(alpha.greaterThan(1e-3), () => {
      const k = float(1).div(max(wSum, 1e-6));
      const fm = fAcc.mul(k), cIn = cAcc.mul(k), tE = tAcc.mul(k);
    // the light at the entry: through the atmosphere at the layer, and through the layers above
      const Qin = dir.mul(max(tE, 0)).sub(U.centreRel);
      const upIn = normalize(Qin);
      const lightAt = (toa, ldir) => {
        const mu = dot(upIn, ldir);
        return vec3(toa).mul(texture(luts.transmittance.texture, A.transmittanceUv(L.rKm, mu)).level(0).rgb.mul(A.sunVisibility(L.rKm, mu)));
      };
      const shadowUp = shadow ? shadow.transmittanceMasked(Qin.sub(vec3(0, shadow.uniforms.groundR, 0)), L.above) : float(1);
      const Esun = lightAt(U.sunToa, U.sunDir).mul(shadowUp), Emoon = lightAt(U.moonToa, U.moonDir);
      const muS = dot(upIn, U.sunDir), muM = dot(upIn, U.moonDir);
      const nuS = dot(dir, U.sunDir), nuM = dot(dir, U.moonDir);
      const cityBelow = city ? city(Qin) : vec3(0);
      const fromBelow = vec3(L.upIn).add(cityBelow).div(Math.PI);
      const fromAbove = vec3(L.diffuseIn).div(Math.PI);
      const Q = Qin;
      const reach = max(select(muS.greaterThanEqual(0), float(1).sub(fm), fm), 0.05).mul(H).div(max(abs(muS), 0.15)).mul(0.5);
      const cs = cn.coverage(L, Q.xz.add(U.sunDir.xz.mul(reach)), lod.add(1));
      const J = vec3(0).toVar();
      if (inside) {
        J.assign(scatter(Esun, toLight(fm, cIn, cs, muS), nuS, muS)
          // inside a layer the many-times-scattered light is nearly isotropic: half the light from below, half from
          // above as far as it reaches this depth
          .add(fromBelow.add(fromAbove.mul(cn.totalT(max(max(topOf(cIn), fm).sub(fm), 0).mul(H).mul(L.sigma).mul(0.8), float(0.5)))).mul(0.5))
          );
        // the Moon's light only while it lights the sky (a uniform branch)
        If(U.moonOn.greaterThan(0.5), () => { J.addAssign(scatter(Emoon, toLight(fm, cIn, cIn, muM), nuM, muM)); });

      } else {
        // seen from outside: the column at the entry as a layer of its depth (shells.js shadeLayer: reflected light on
        // the lit side, transmitted light from below, thick middles darker than thin edges, thin edges by single
        // scattering only), the Sun's light dimmed where a taller neighbour stands toward it (relief and self-shadow)
        // the column's depth for the light: its analytic thickness, and at least what the ray met (the fit is 0 below
        // a coverage of about 0.04, where a margin the ray crossed still has depth: lit as nothing under an opacity of
        // 0.4, the margins were black)
        const tauV = max(cn.columnFit(L, cIn).mul(H).mul(L.sigma), tauHit.mul(max(abs(dot(dir, upIn)), 0.03)).mul(float(1).sub(wShell)));
        const taller = max(topOf(select(cs.greaterThan(0), cs, float(0))).sub(topOf(cIn)), 0);
        const sunShade = exp(taller.mul(H).mul(L.sigma).mul(0.8).negate().div(max(abs(muS), 0.05)).mul(0.2775));
        const viewerBelow = U.camAlt.lessThan(L.base.add(L.top).mul(0.5));
        // (from below the light through the column already holds the column's own depth: the relief term is for views
        // from above, where a taller neighbour toward the Sun shades the tops)
        const sh = shadeLayer(cn, atm, { L, Q, dir, tauV, shadowUp, sunShade: select(viewerBelow, float(1), sunShade), city: cityBelow, viewerBelow });
        J.assign(sh.color.div(exposure));
      }
      // the haze between the camera and the cloud, at the cloud's own entry point (not the proxy mesh's surface: its
      // flat triangles between the rings of the polar grid put the haze's distance in steps, the bands of the review)
      const ap = atm.froxels.aerialPerspective(cameraPosition.add(dir.mul(max(tE, 0))));
      out.assign(J.mul(exposure).mul(ap.a).add(ap.rgb));
    });
    return vec4(out, alpha);
  })();
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide, fog: false });
  material.name = ultra ? 'cloud volumes' : 'cloud slabs';
  material.positionNode = shellPosition(U, L);
  const outside = shade(false);
  material.colorNode = outside.rgb;
  material.opacityNode = outside.a;
  // from inside a layer: a small sphere about the camera, seen from within, marched from the camera (section 7.9's
  // fog with a soft edge: the march starts in whatever the camera is in)
  const insideMaterial = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: BackSide, fog: false });
  insideMaterial.name = 'cloud slabs, inside';
  const insideShade = shade(true);
  insideMaterial.colorNode = insideShade.rgb;
  insideMaterial.opacityNode = insideShade.a;
  const insideGeometry = new SphereGeometry(INSIDE_RADIUS_M, 32, 16);
  const insideMeshes = [0, 1, 2, 3].map((i) => {
    const m = new Mesh(insideGeometry, insideMaterial);
    m.name = `cloud slab ${i}, inside`;
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    m.renderOrder = 20 + i;
    m.visible = false;
    m.userData.cloudLayer = null;
    m.onBeforeRender = (r, sc, cam) => { cam.getWorldPosition(m.position); m.updateMatrix(); m.updateMatrixWorld(true); };
    return m;
  });
  const geometry = polarGrid();
  const meshes = [0, 1, 2, 3].map((i) => {
    const m = new Mesh(geometry, material);
    m.name = `cloud slab ${i}`;
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    m.renderOrder = 10 + (3 - i);
    m.visible = false;
    m.userData.cloudLayer = null;
    m.onBeforeRender = (r, sc, cam) => { cam.getWorldPosition(m.position); m.updateMatrix(); m.updateMatrixWorld(true); };
    return m;
  });
  const all = [...meshes, ...insideMeshes];
  const api = {
    /** the inside program is compiled (system.js compiles it when the camera nears a layer) */
    insideReady: false,
    material, insideMaterial, meshes: all, kind: ultra ? 'volumetric' : 'slabs',
    /** The near shell's radius for each layer (base from below, top from above), which mesh shows, the order. */
    update(states, camAltM) {
      meshes.forEach((m, i) => {
        const s = states[i];
        m.userData.cloudLayer = s;
        const inside = !!s && camAltM > s.base && camAltM < s.top;
        m.visible = !!(s && s.on && !inside);
        insideMeshes[i].userData.cloudLayer = s;
        insideMeshes[i].visible = !!(s && s.on && inside && api.insideReady);
        if (!s) return;
        s.shellR = EFFECTIVE_RADIUS + (camAltM < s.base ? s.base : s.top);
        m.renderOrder = camAltM > s.mid ? 10 + i : 10 + (3 - i);
      });
    },
    dispose() { geometry.dispose(); material.dispose(); insideGeometry.dispose(); insideMaterial.dispose(); },
  };
  return api;
}
void BufferGeometry;
