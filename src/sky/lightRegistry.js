// The light registry (plan 01, sections 5.4 and 7.8; task T4.5): every artificial light the model knows by name, so
// sky glow can be computed from sources and a hidden building stops contributing.
//
//   buildings  every removable building is an emitter computed from the same quantities its material draws
//              (src/render/materials/buildingMaterial.js): lit windows on its facades (60 cd/m2 a window, a block's
//              share of lit windows 5 to 40 %, 35 % of a facade cell is pane), the area integral of its baked `glow`
//              (cd/m2 per unit, photometry.js) and of its LED skins (1,200 cd/m2 by day, dimmed with the signs at
//              night, times the pattern's mean). Distribution 'facade': I(psi) = Ipk (sin psi + G pi/2 cos psi), the
//              second term the light its facades throw on the ground around it, plus `upCd cos psi` for lit faces that
//              look up. Its near-nadir share is what the satellite saw of it (`inSatellite`).
//   specials   from public/data/<city>/lights.json and other plans (`register`): the Luxor beam ('beam'), anything
//              the drive plan registers.
//   the base   baseRadiance = radiance - k x the emitters' near-nadir shares, each spread with a 350 m Gaussian and
//              capped at 80 % of the local value (section 11.7's rule against counting light twice); the street-lamp
//              cells split it further (src/sky/skyglow.cpu.js buildEmission).
//
// The registry is the interface of section 5.4 (register, setBuildingState, version, totals) with what phase 4 adds:
// buildingEmitters() for sky glow, the satellite's share, and the hour-of-night curve of the non-street light.
import { facadePeakCd, facadeIntensity } from './skyglow.cpu.js';
import { occupancy } from '../env/switchOn.js';

/** What a building's facades and skins emit, from the material's own numbers (buildingMaterial.js, photometry.js). */
export const BUILDING_LIGHT = Object.freeze({
  windowCdM2: 60,
  busyMean: 0.225, // mix(0.05, 0.4, hash): the mean share of a block's windows lit
  paneShare: 0.35, // the material's far-field average: busy x 0.35
  ledPatternMean: 0.55 * 0.65, // colour bands (0.55 mean) x pulse (0.65 mean)
  facadeMaxNy: { extruded: 0.87, landmark: 0.2 },
});
/** Satellite overpass (local hours): the base is what was lit then. */
export const OVERPASS_HOUR = 1.5;
/** The near-nadir share's spread (section 11.7) and the cap on what it may take from a cell. */
export const SHARE_SIGMA_M = 350, SHARE_CAP = 0.8;

/**
 * The hour-of-night curve for everything but street lamps and the registry's buildings: its light relative to the
 * satellite's 01:30 overpass. An assumption until a measured curve is found (section 7.8): Dobler et al. (2015,
 * "Dynamics of the urban lightscape", Information Systems 54) saw New York's lights fall steadily from the evening
 * through the night, residential faster than commercial; Kyba et al. (2020) saw Tucson's street lights hold while
 * the rest dimmed after midnight. Here: 1.35 at dusk to 22:00, falling to 1.0 at 01:30 and 0.85 from 03:30 to dawn.
 */
export function restHourCurve(hour) {
  const h = ((hour % 24) + 24) % 24;
  const t = h < 12 ? h + 24 : h; // 12 .. 36: noon to noon
  const knots = [[18, 1.35], [22, 1.35], [25.5, 1.0], [27.5, 0.85], [30, 0.85], [32, 1.0]];
  if (t <= knots[0][0]) return knots[0][1];
  for (let i = 1; i < knots.length; i++) {
    if (t <= knots[i][0]) { const [a0, v0] = knots[i - 1], [a1, v1] = knots[i]; return v0 + ((t - a0) / (a1 - a0)) * (v1 - v0); }
  }
  return 1.0;
}

const lumOf = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * A building's light from its geometry (world coordinates). `landmark`: a hand-made model (reads `glow`, `windows`,
 * `led`), else an extruded one (windows on every wall). `photometry`: { glowCdM2PerUnit, ledCdM2, ledNightDim }.
 * Returns { lumens (one-sided, full switch-on), intensityCd (Ipk), upCd, position [x, y, z], facadeArea, parts }.
 */
export function buildingLight(geometry, { landmark = false, photometry }) {
  const pos = geometry.getAttribute('position');
  const glow = landmark ? geometry.getAttribute('glow') : null;
  const win = landmark ? geometry.getAttribute('windows') : null;
  const led = landmark ? geometry.getAttribute('led') : null;
  const index = geometry.index;
  const tri = index ? index.count / 3 : pos.count / 3;
  const B = BUILDING_LIGHT, maxNy = landmark ? B.facadeMaxNy.landmark : B.facadeMaxNy.extruded;
  const windowL = B.busyMean * B.paneShare * B.windowCdM2;
  const ledL = photometry.ledCdM2 * photometry.ledNightDim * B.ledPatternMean;
  let facadeLA = 0, upLA = 0, area = 0, cx = 0, cy = 0, cz = 0, wsum = 0;
  const parts = { windows: 0, glow: 0, led: 0 };
  const a = [0, 0, 0], b = [0, 0, 0], c = [0, 0, 0];
  // the arrays themselves where the attributes are plain (getX and its kin cost 90 ms over Las Vegas' towers in the
  // night's first frame: the night's eighth pass); an interleaved or normalized attribute goes through the accessors
  const flat = (at) => (at && !at.isInterleavedBufferAttribute && !at.normalized ? at.array : null);
  const P = flat(pos), I = index && !index.isInterleavedBufferAttribute ? index.array : null;
  const Gw = flat(glow), Ww = flat(win), Lw = flat(led);
  const ps = pos.itemSize, gs = glow ? glow.itemSize : 0, ws = win ? win.itemSize : 0, ls = led ? led.itemSize : 0;
  const idx = I ? (k) => I[k] : (k) => (index ? index.getX(k) : k);
  const px = P ? (i) => P[i * ps] : (i) => pos.getX(i), py = P ? (i) => P[i * ps + 1] : (i) => pos.getY(i), pz = P ? (i) => P[i * ps + 2] : (i) => pos.getZ(i);
  const winX = Ww ? (i) => Ww[i * ws] : (i) => win.getX(i), ledX = Lw ? (i) => Lw[i * ls] : (i) => led.getX(i);
  const glowLum = Gw ? (i) => lumOf(Gw[i * gs], Gw[i * gs + 1], Gw[i * gs + 2]) : (i) => lumOf(glow.getX(i), glow.getY(i), glow.getZ(i));
  for (let t = 0; t < tri; t++) {
    const i0 = idx(3 * t), i1 = idx(3 * t + 1), i2 = idx(3 * t + 2);
    a[0] = px(i0); a[1] = py(i0); a[2] = pz(i0);
    b[0] = px(i1); b[1] = py(i1); b[2] = pz(i1);
    c[0] = px(i2); c[1] = py(i2); c[2] = pz(i2);
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len === 0) continue;
    const A = len / 2, nyu = ny / len;
    area += A;
    const facade = Math.abs(nyu) < maxNy;
    let L = 0;
    if (facade) {
      const w = landmark ? (winX(i0) + winX(i1) + winX(i2)) / 3 : 1;
      if (w > 1e-6) { const l = windowL * w; L += l; parts.windows += l * A; }
    }
    if (glow) {
      const g = (glowLum(i0) + glowLum(i1) + glowLum(i2)) / 3;
      if (g > 0) { const l = g * photometry.glowCdM2PerUnit; L += l; parts.glow += l * A; }
    }
    if (led) {
      const e = (ledX(i0) + ledX(i1) + ledX(i2)) / 3;
      if (e > 0) { const l = e * ledL; L += l; parts.led += l * A; }
    }
    if (L <= 0) continue;
    if (nyu > 0.5) upLA += L * A * nyu;
    else if (nyu > -0.5) facadeLA += L * A;
    const wgt = L * A;
    cx += wgt * (a[0] + b[0] + c[0]) / 3; cy += wgt * (a[1] + b[1] + c[1]) / 3; cz += wgt * (a[2] + b[2] + c[2]) / 3; wsum += wgt;
  }
  const lumens = Math.PI * (facadeLA + upLA);
  return {
    lumens, intensityCd: facadePeakCd(Math.PI * facadeLA), upCd: upLA, facadeArea: area,
    position: wsum > 0 ? [cx / wsum, cy / wsum, cz / wsum] : [0, 0, 0],
    parts: { windows: Math.PI * parts.windows, glow: Math.PI * parts.glow, led: Math.PI * parts.led },
  };
}

/** An emitter's intensity toward zenith angle psi (cos given), any distribution. */
export function emitterIntensity(e, cosPsi) {
  if (e.distribution === 'facade') return facadeIntensity(e.intensityCd, cosPsi) + (cosPsi > 0 ? (e.upCd || 0) * cosPsi : 0);
  if (e.distribution === 'upward') return cosPsi > 0 ? e.intensityCd * cosPsi : 0;
  if (e.distribution === 'beam') return cosPsi > Math.cos(e.halfAngleRad || 0.01) ? e.intensityCd : 0;
  return e.intensityCd; // 'garstang' points and anything else: isotropic at their peak (conservative)
}
/** Luminous flux of an emitter (lm). */
export function emitterLumens(e) {
  if (e.lumens) return e.lumens;
  if (e.distribution === 'facade') return Math.PI * Math.PI * e.intensityCd + Math.PI * (e.upCd || 0);
  if (e.distribution === 'beam') return e.intensityCd * 2 * Math.PI * (1 - Math.cos(e.halfAngleRad || 0.01));
  return e.intensityCd * 4 * Math.PI;
}

export function createLightRegistry({ photometry, overpassOccupancy = occupancy(OVERPASS_HOUR) } = {}) {
  const emitters = new Map(); // id -> emitter (home position)
  const buildingState = new Map(); // buildingId -> { visible, dx, dz }
  const listeners = new Set();
  const bump = () => { reg.version++; for (const fn of listeners) fn(reg.version); };

  const reg = {
    version: 0,
    photometry,
    /** Register one emitter or several (section 5.4); returns a function that removes them. */
    register(e) {
      const list = Array.isArray(e) ? e : [e];
      for (const x of list) emitters.set(x.id, { inSatellite: false, distribution: 'garstang', ...x });
      bump();
      return () => { for (const x of list) emitters.delete(x.id); bump(); };
    },
    /** A building's state: hidden buildings stop emitting, moved ones carry their emitters (dx, dz metres). */
    setBuildingState(id, s) {
      const was = buildingState.get(id);
      if (was && was.visible === s.visible && was.dx === s.dx && was.dz === s.dz) return;
      buildingState.set(id, { visible: s.visible !== false, dx: s.dx || 0, dz: s.dz || 0 });
      bump();
    },
    /** Every emitter where it is now (moved with its building), hidden ones left out. */
    current() {
      const out = [];
      for (const e of emitters.values()) {
        const s = e.buildingId ? buildingState.get(e.buildingId) : null;
        if (s && !s.visible) continue;
        out.push(s && (s.dx || s.dz) ? { ...e, position: [e.position[0] + s.dx, e.position[1], e.position[2] + s.dz] } : e);
      }
      return out;
    },
    /** All registered emitters at home, visible or not. */
    all: () => [...emitters.values()],
    /** The facade emitters sky glow gathers exactly (beams draw their own light, src/sky/beam.js). */
    buildingEmitters() { return reg.current().filter((e) => e.distribution === 'facade'); },
    /** Total emission and per building (lm), hidden ones left out (section 5.4). */
    totals() {
      const byBuilding = new Map();
      let lumens = 0;
      for (const e of reg.current()) {
        const lm = emitterLumens(e);
        lumens += lm;
        if (e.buildingId) byBuilding.set(e.buildingId, (byBuilding.get(e.buildingId) || 0) + lm);
      }
      return { lumens, byBuilding };
    },
    /**
     * What the satellite saw of the registered `inSatellite` emitters, at home and all lit at the overpass, as radiance
     * on a grid ({ x0, y0, step, nx, ny }; nW cm-2 sr-1 with constant k): a Float32Array to subtract from the grid.
     */
    satelliteShare(grid, k) {
      const share = new Float32Array(grid.nx * grid.ny);
      const R = 3 * SHARE_SIGMA_M;
      for (const e of emitters.values()) {
        if (!e.inSatellite) continue;
        const nadir = emitterIntensity(e, 1) * (e.distribution === 'facade' ? overpassOccupancy : 1);
        const ex = e.position[0], ey = -e.position[2];
        const i0 = Math.max(0, Math.floor((ex - R - grid.x0) / grid.step)), i1 = Math.min(grid.nx - 1, Math.floor((ex + R - grid.x0) / grid.step));
        const j0 = Math.max(0, Math.floor((ey - R - grid.y0) / grid.step)), j1 = Math.min(grid.ny - 1, Math.floor((ey + R - grid.y0) / grid.step));
        // the Gaussian integrated over each cell (sub-sampled 4 x 4), so the share's total is the emitter's
        const sub = 4, cellA = grid.step * grid.step;
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          let g = 0;
          for (let sj = 0; sj < sub; sj++) for (let si = 0; si < sub; si++) {
            const x = grid.x0 + (i + (si + 0.5) / sub) * grid.step - ex, y = grid.y0 + (j + (sj + 0.5) / sub) * grid.step - ey;
            g += Math.exp(-(x * x + y * y) / (2 * SHARE_SIGMA_M ** 2));
          }
          share[j * grid.nx + i] += (k * nadir * (g / (sub * sub))) / (2 * Math.PI * SHARE_SIGMA_M ** 2) * (cellA / cellA);
        }
      }
      return share;
    },
    /** radiance - share, never below (1 - SHARE_CAP) of the radiance: { base, capped (cells where the cap held) }. */
    baseRadiance(radiance, share) {
      const base = new Float32Array(radiance.length);
      let capped = 0;
      for (let i = 0; i < radiance.length; i++) {
        const floor = (1 - SHARE_CAP) * radiance[i];
        const b = radiance[i] - share[i];
        if (b < floor) capped++;
        base[i] = Math.max(b, floor);
      }
      return { base, capped };
    },
    on(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
  return reg;
}

/**
 * Register every removable building of `tall` ({ data: { id, name }, mesh }) as a facade emitter, `inSatellite`.
 * `isLandmark(entry)`: whether its geometry is a hand-made model. Returns the emitters' ids.
 */
export function registerBuildings(reg, tall, { photometry, isLandmark }) {
  const list = [];
  for (const t of tall) { const e = buildingEmitter(t, photometry, isLandmark); if (e) list.push(e); }
  return { unregister: reg.register(list), emitters: list };
}
function buildingEmitter(t, photometry, isLandmark) {
  const L = buildingLight(t.mesh.geometry, { landmark: isLandmark(t), photometry });
  if (!(L.lumens > 0)) return null;
  return { id: `building:${t.data.id}`, buildingId: t.data.id, name: t.data.name || t.data.id, position: L.position, intensityCd: L.intensityCd,
    upCd: L.upCd, lumens: L.lumens, facadeArea: L.facadeArea, distribution: 'facade', inSatellite: true, parts: L.parts };
}
/**
 * registerBuildings in slices of about `sliceMs`, each in a task of its own (the night's eighth pass: Las Vegas' towers
 * took one task 115 to 200 ms when the night's preparation began). The emitters are registered together at the end.
 */
export async function registerBuildingsSliced(reg, tall, { photometry, isLandmark, sliceMs = 8 }) {
  const list = [], all = tall.slice();
  let t0 = performance.now();
  for (const t of all) {
    const e = buildingEmitter(t, photometry, isLandmark); if (e) list.push(e);
    if (performance.now() - t0 > sliceMs) { await new Promise((r) => setTimeout(r, 0)); t0 = performance.now(); }
  }
  return { unregister: reg.register(list), emitters: list };
}
