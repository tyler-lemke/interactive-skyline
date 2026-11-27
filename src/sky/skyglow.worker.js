// The sky-glow worker (plan 01, T4.6; phase 4's decision on where the volume is built): builds the fluence volume
// and the camera's tables with src/sky/skyglow.cpu.js off the main thread, so an edit or a camera move never stalls a
// frame. Messages (all optional fields; the latest wins, and work is coalesced into one pass):
//   in   { spec, medium, gamma, emission, emitters: [{ id, position, intensityCd, upCd }], camera: [x, y, z], seq }
//   out  { seq, volumeVersion, volume?: Float32Array (packed for the GPU, when it changed), sky, haze, camera,
//          zenith: [street, rest, buildings], ms: { volume, emitters, tables }, phase?: { g, ray, mie } (the medium's
//          phase table, once per new g: 40 to 85 ms that the main thread spent in the frame that first drew the tables) }
import { buildVolume, addEmittersToVolume, skyTable, hazeTable, marchRay, phaseTable, VOXEL_STRIDE } from './skyglow.cpu.js';

export function createSkyglowEngine() {
  const st = { spec: null, medium: null, gamma: 0, emission: null, emitters: new Map(), camera: null, vol: null, volumeVersion: 0, dirtyGround: false, dirtyAll: false, pendingEmitters: null, cameraDirty: false, phaseSent: NaN };
  return {
    /** Take a message; returns nothing (call run() to do the work). */
    take(msg) {
      if (msg.spec) { st.spec = msg.spec; st.dirtyAll = true; }
      if (msg.medium) { st.medium = msg.medium; st.dirtyAll = true; }
      if (msg.gamma !== undefined && msg.gamma !== st.gamma) { st.gamma = msg.gamma; st.dirtyAll = true; }
      if (msg.emission) { st.emission = msg.emission; st.dirtyGround = true; }
      if (msg.emitters) st.pendingEmitters = msg.emitters;
      if (msg.camera) { st.camera = msg.camera; st.cameraDirty = true; }
    },
    /** Do what is pending; returns a result message or null. */
    run() {
      if (!st.spec || !st.medium || !st.emission) return null;
      const ms = { volume: 0, emitters: 0, tables: 0 };
      let volumeChanged = false;
      let t = performance.now();
      if (st.dirtyAll || !st.vol) {
        st.vol = buildVolume(st.emission, st.spec, st.medium, { gamma: st.gamma });
        const all = st.pendingEmitters || [...st.emitters.values()];
        st.emitters = new Map(all.map((e) => [e.id, e]));
        st.pendingEmitters = null;
        addEmittersToVolume(st.vol, st.spec, st.medium, all, { gamma: st.gamma });
        st.dirtyAll = st.dirtyGround = false;
        volumeChanged = true;
        ms.volume = performance.now() - t;
      } else if (st.dirtyGround) {
        // rebuild the two ground channels, keep the buildings channel
        const fresh = buildVolume(st.emission, st.spec, st.medium, { gamma: st.gamma });
        for (let o = 0; o < fresh.length; o += VOXEL_STRIDE) for (let q = 0; q < 8; q++) st.vol[o + q] = fresh[o + q];
        st.dirtyGround = false;
        volumeChanged = true;
        ms.volume = performance.now() - t;
      }
      t = performance.now();
      if (st.pendingEmitters) {
        // the difference only: removed and changed emitters out, new and changed ones in
        const next = new Map(st.pendingEmitters.map((e) => [e.id, e]));
        const out = [], inn = [];
        for (const [id, e] of st.emitters) {
          const n = next.get(id);
          if (!n || n.position[0] !== e.position[0] || n.position[1] !== e.position[1] || n.position[2] !== e.position[2] || n.intensityCd !== e.intensityCd || (n.upCd || 0) !== (e.upCd || 0)) out.push(e);
        }
        for (const [id, n] of next) {
          const e = st.emitters.get(id);
          if (!e || out.includes(e)) inn.push(n);
        }
        if (out.length) addEmittersToVolume(st.vol, st.spec, st.medium, out, { gamma: st.gamma, sign: -1 });
        if (inn.length) addEmittersToVolume(st.vol, st.spec, st.medium, inn, { gamma: st.gamma });
        st.emitters = next;
        st.pendingEmitters = null;
        if (out.length || inn.length) volumeChanged = true;
        ms.emitters = performance.now() - t;
      }
      if (volumeChanged) st.volumeVersion++;
      if (!volumeChanged && !st.cameraDirty) return null;
      t = performance.now();
      const cam = st.camera || [0, 2, 0];
      const sky = skyTable(st.vol, st.spec, st.medium, cam);
      const haze = hazeTable(st.vol, st.spec, st.medium, cam);
      const z = marchRay(st.vol, st.spec, st.medium, cam, [0, 1, 0], new Float64Array(3));
      ms.tables = performance.now() - t;
      st.cameraDirty = false;
      const res = { volumeVersion: st.volumeVersion, sky, haze, camera: cam.slice(), zenith: [z[0], z[1], z[2]], ms };
      if (volumeChanged) res.volume = Float32Array.from(st.vol);
      if (st.medium.g !== st.phaseSent) { st.phaseSent = st.medium.g; const pt = phaseTable(st.medium.g); res.phase = { g: st.medium.g, ray: pt.ray.slice(), mie: pt.mie.slice() }; }
      return res;
    },
    get state() { return st; },
  };
}

// as a worker: coalesce messages, then run once
if (typeof self !== 'undefined' && typeof window === 'undefined' && typeof self.postMessage === 'function') {
  const engine = createSkyglowEngine();
  let scheduled = false, seq = 0;
  self.onmessage = (ev) => {
    engine.take(ev.data);
    if (ev.data.seq !== undefined) seq = ev.data.seq;
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      const res = engine.run();
      if (!res) { self.postMessage({ seq, idle: true }); return; }
      res.seq = seq;
      const transfer = [res.sky.buffer, res.haze.buffer];
      if (res.volume) transfer.push(res.volume.buffer);
      self.postMessage(res, transfer);
    }, 0);
  };
}
