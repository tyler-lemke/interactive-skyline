// Viewpoints: each city lists its own in cities.json, in local meters: an eye (above ground, or at a fixed
// elevation, optionally snapped to the nearest summit) and the point it looks at. Each gets a button with a
// picture of the live scene.
import * as THREE from 'three';
import { summit } from './terrain.js';
import { stopMomentum } from '../interaction/cameraLimits.js';

const LENS_HFOV = 39.6; // horizontal field of view of a 50 mm lens on full frame
const THUMB = { w: 176, h: 116 };

export function createViews(app, { near, groundY }) {
  const { city, camera, controls, renderer, scene, canvas, invalidate, base: BASE } = app;
  const VIEWS = {};
  // held: the tiles wait (a test's synthetic scrub, as a map drag holds them: src/main.js); snaps: redraws so far
  // snaps counts rounds (all the tiles drawn), not tiles. A round is one tile a frame (the night's eighth pass: the three
  // tiles drawn in one frame took it 130 to 230 ms on the WebGL2 backend at night); `stale` stays true while a round is
  // owed or in progress, so the frame loop's render asks for the next tile, and src/main.js's conditions (a drag, a
  // flight, Drive, Fly, `held`) pause it as they held the whole redraw before
  const views = { VIEWS, active: null, snap: snapViews, set: setView, resize, refreshSoon, held: false, snaps: 0 };
  // owed: a round is due (a timer below or in src/app/sim.js set stale); restart: the round in progress begins again
  // at its first tile, because what the tiles show changed after it began
  let owed = true, restart = false, round = null;
  Object.defineProperty(views, 'stale', {
    get: () => owed || round !== null,
    set: (v) => { if (v) { if (round) restart = true; owed = true; } else owed = false; },
    enumerable: true,
  });
  const viewBar = document.querySelector('.views');
  for (const v of city.views) {
    const e = v.eye.summit ? summit(near, v.eye, v.eye.summit) : v.eye;
    const eyeY = v.eye.elev !== undefined ? v.eye.elev - BASE : groundY(e.x, e.y) + v.eye.agl;
    VIEWS[v.id] = {
      pos: new THREE.Vector3(e.x, eyeY, -e.y),
      target: new THREE.Vector3(v.target.x, groundY(v.target.x, v.target.y) + v.target.agl, -v.target.y),
    };
    const btn = document.createElement('button');
    btn.dataset.view = v.id;
    btn.title = `View: ${v.label}`;
    VIEWS[v.id].thumb = Object.assign(document.createElement('canvas'), { width: THUMB.w, height: THUMB.h });
    btn.append(VIEWS[v.id].thumb, Object.assign(document.createElement('span'), { textContent: v.label }));
    viewBar.append(btn);
  }
  /**
   * The tiles drawn again 400 ms after the last call, in one round (a tile a frame): after an edit, as after a seek (src/app/sim.js).
   * A redraw of the tiles fits and draws the shadow cascades for every viewpoint and for the main view again, so it
   * stays out of the frame that answers a click, and a run of edits (undo, undo, undo) draws the tiles once.
   */
  let soon = null;
  function refreshSoon() {
    clearTimeout(soon);
    soon = setTimeout(() => { soon = null; views.stale = true; invalidate(); }, 400);
  }
  // and the lights-out slider (the environment's cityFactor) is on the cards too: a change owes a round
  if (app.env && app.env.on) app.env.on('lights', () => refreshSoon());
  // and so is the weather (a preset, a slider of "Adjust the weather", live data landing): the cards kept the last
  // weather's sky until the next seek (28 November 2026: an overcast main view over three cards of a clear noon)
  if (app.env && app.env.on) app.env.on('weather', () => refreshSoon());
  // loop.settle() waits for that redraw (src/render/frameLoop.js pending)
  // and a round under way until its last tile; one that a hold, a drag, a flight, Drive or Fly interrupted (no tile in
  // the last frame) does not hold settle(), as the owed redraw did not before
  const running = () => round !== null && !views.held && (!app.loop || app.loop.frames - round.frame <= 1);
  /**
   * A round is drawn when it is owed, as it always was, and is a picture of the scene at that moment. When something
   * was still arriving then, one more round is owed for when it has arrived: the loop's other waits (the atmosphere's
   * reference from its worker, the haze volume's rebuilt pass, the night's data, the terrain shadow, the wet variants),
   * the clouds (loading, their maps, their programs, their fade), the night's data easing in, the exposure still
   * adapting. Without it the cards kept a half-arrived scene until the next seek: a clear sky under live weather that
   * came a second later (28 November 2026). (Holding the round back until everything had arrived was tried first that
   * day: the first frame of a page then drew the main view before any card, which on the WebGL2 backend bound 56
   * deleted textures, and the cards stood empty for seconds.) settle() waits for that round. There is no limit on the
   * wait: everything waited for here holds settle() by itself, and a limit of ten seconds was passed by the sky
   * glow's first volume on a busy machine, which left the night's cards without their glow. And no timer: the end of
   * the arrival is looked for on each animation frame (views.tick, from the loop's own tick). A 100 ms poll ran a
   * page under a virtual-time budget through that budget before its workers had answered, and the landmark checker
   * photographed an unfinished page (`check: a building model (the Strat)`, its highlight shot, 28 November 2026).
   */
  let awaited = false; // a round is owed for the end of an arrival
  const arriving = () => {
    if (app.loop && app.loop.waiting && app.loop.waiting(own)) return true;
    const env = app.env, st = env && env.state, wx = st && st.weather;
    const cloudy = !!wx && env.mode === 'clock' && ((wx.clouds && wx.clouds.length > 0) || !!(wx.dustWall && wx.dustWall.active));
    if (app.clouds ? !app.clouds.settled() : cloudy) return true;
    if (app.nightSky && app.nightSky.arrival && app.nightSky.arrival.arriving) return true;
    if (app.look && app.look.exposure && app.look.exposure.state && !app.look.exposure.state.settled) return true;
    return false;
  };
  /** Each animation frame: the round owed for the end of an arrival, once nothing is arriving. */
  views.tick = () => {
    if (!awaited || arriving()) return;
    awaited = false;
    views.stale = true;
    invalidate();
  };
  const own = [() => soon !== null || running() || awaited];
  if (app.loop && app.loop.pending) app.loop.pending(own[0]);
  /** Draw each viewpoint's tile from the live scene, so the tiles follow night, the photo and hidden buildings. */
  function snapViews() {
    // the main camera given back exactly as it was, not re-aimed at the orbit target: a camera posed elsewhere with the
    // controls off (the specs' probes, tools) came back from the tiles' frame looking at controls.target, and a probe of
    // the next frame read the wrong view (aerialPerspective.spec.js's Koschmieder target, contrast -1.18, after the
    // tiles began to be drawn 400 ms after more kinds of change: the Fly merge, 25 November)
    const keys = Object.keys(VIEWS);
    const frame = app.loop ? app.loop.frames : 0;
    // a new round; or the one in progress again from its first tile when what the tiles show changed, or when a frame
    // went by without its next tile (a hold, a drag: what it showed may have moved)
    if (!round || restart || round.frame !== frame - 1) round = { next: 0, frame, early: false };
    restart = false;
    if (arriving()) round.early = true; // a tile of this round shows a scene still on its way
    const pos = camera.position.clone(), quat = camera.quaternion.clone();
    // the shadow cascades follow the camera: fitted to the viewpoint for its tile, and to the main view again after (in
    // this frame, before the main view is drawn), so a tile is a picture of its view at this moment and not of where
    // the main camera happened to be
    const fitShadows = app.shadows && app.shadows.fitNow ? app.shadows.fitNow : null;
    const v = VIEWS[keys[round.next]];
    camera.position.copy(v.pos);
    camera.lookAt(v.target);
    if (fitShadows) fitShadows();
    // through the pipeline on the new renderer, so the tiles have the frame's look (no exposure metering)
    if (app.draw) app.draw(); else renderer.render(scene, camera);
    // crop the middle of the frame to the tile's shape
    const w = Math.min(canvas.width, canvas.height * THUMB.w / THUMB.h), h = w * THUMB.h / THUMB.w;
    v.thumb.getContext('2d').drawImage(canvas, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h, 0, 0, THUMB.w, THUMB.h);
    camera.position.copy(pos);
    camera.quaternion.copy(quat);
    camera.updateMatrixWorld(true);
    if (fitShadows) fitShadows();
    round.next++;
    round.frame = frame;
    if (round.next < keys.length) invalidate(); // the next tile, in a frame of its own
    else { const early = round.early; round = null; views.snaps++; if (early) awaited = true; }
  }
  function setView(name) {
    views.active = name;
    // the rest of the last drag is dropped, not added to the view
    stopMomentum(controls);
    if (app.look) app.look.seek(); // a new view is a seek for the exposure (plan 01, T2.6)
    camera.position.copy(VIEWS[name].pos);
    controls.target.copy(VIEWS[name].target);
    controls.update();
    for (const btn of document.querySelectorAll('.views button')) btn.classList.toggle('active', btn.dataset.view === name);
    invalidate();
  }
  for (const btn of document.querySelectorAll('.views button')) btn.addEventListener('click', () => setView(btn.dataset.view));
  controls.addEventListener('change', () => {
    if (views.active && camera.position.distanceTo(VIEWS[views.active].pos) > 1) {
      views.active = null;
      document.querySelectorAll('.views button').forEach((b) => b.classList.remove('active'));
    }
    // keep the camera out of the ground
    const floor = groundY(camera.position.x, -camera.position.z) + 1.7;
    if (camera.position.y < floor) camera.position.y = floor;
  });

  function resize() {
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // hold the horizontal field of view of a 50 mm lens, whatever the window shape
    const v = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(LENS_HFOV) / 2) / camera.aspect);
    camera.fov = Math.min(THREE.MathUtils.radToDeg(v), 60);
    camera.updateProjectionMatrix();
    invalidate();
  }
  addEventListener('resize', resize);
  return views;
}
