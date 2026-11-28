// T3.6 (plan 01, sections 7.6 and 11.6): cascades that follow the camera, the far terrain shadow, local cascades, and
// the contract the drive and flight plans call. Slow on SwiftShader: every check draws a few full frames.
import { test, expect } from '@playwright/test';
import { boot, frames, SHOW_TIME } from '../helpers/app.js';

const STRAT = 'w135457469';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Let everything asked for be drawn: frames, then the loop back at idle. */
const settle = async (page) => {
  await frames(page, 3);
  await page.evaluate(() => window.__skyline.loop.settle());
  await page.evaluate(() => window.__skyline.shadows.debug.terrainSettled());
  // the view tiles redraw about 400 ms after the camera stops (as perf.budgets.spec.js waits for them)
  await sleep(1000);
  await page.evaluate(() => window.__skyline.loop.settle());
  await sleep(600);
  await page.evaluate(() => window.__skyline.loop.settle());
};
const renders = (page) => page.evaluate(() => window.__skyline.shadows.debug.cascades().map((c) => c.renders));

test.describe('shadows', () => {
  test.describe.configure({ timeout: 900_000 });

  test('the contract: castsFrom, addLocalCascade, registerHeightField on window.__skyline.shadows', async ({ page }) => {
    await boot(page, 'lv');
    const r = await page.evaluate(async () => {
      const s = window.__skyline, sh = s.shadows;
      const out = { castsFrom: sh.castsFrom, types: [typeof sh.addLocalCascade, typeof sh.registerHeightField] };
      // a local cascade around the Strat's pod: drawn, and released
      const t = s.tall.find((e) => e.data.id === 'w135457469');
      const before = sh.debug.locals().map((l) => l.renders);
      const release = sh.addLocalCascade(t.mesh, { radiusM: 60 });
      s.invalidate();
      await new Promise((d) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(d))));
      out.local = sh.debug.locals();
      out.localDrawn = out.local.some((l, i) => l.active && l.renders > before[i]);
      release();
      out.released = sh.debug.locals().every((l) => !l.active);
      // a small extra height field joins the far terrain shadow, and leaves it
      const nx = 21, ny = 21, raw = new Uint16Array(nx * ny).fill(7000);
      const hf = { nx, ny, x0: -500, y0: -500, step: 50, scale: 0.1, raw, at: (i, j) => raw[j * nx + i] * 0.1 };
      const fields0 = sh.debug.fields().length;
      const remove = sh.registerHeightField(hf);
      out.fields = [fields0, sh.debug.fields().length];
      remove();
      out.fields.push(sh.debug.fields().length);
      return out;
    });
    expect(r.castsFrom).toBe('sun');
    expect(r.types).toEqual(['function', 'function']);
    expect(r.localDrawn).toBe(true);
    expect(r.released).toBe(true);
    expect(r.fields).toEqual([r.fields[0], r.fields[0] + 1, r.fields[0]]); // two grids on a GPU; the coarse one alone on a software rasterizer
    expect(r.fields[0]).toBeGreaterThan(0);
  });

  test('render counters: paused and still, no shadow pass and no frame; a nudge of the view redraws nothing', async ({ page }) => {
    await boot(page, 'lv');
    await page.evaluate((show) => { const s = window.__skyline; s.attractions.freeze(show); s.setView('strat'); }, SHOW_TIME);
    await settle(page);
    const a = await page.evaluate(() => ({ frames: window.__skyline.perf.frames(), shadows: window.__skyline.perf.shadowRenders() }));
    await sleep(5000);
    const b = await page.evaluate(() => ({ frames: window.__skyline.perf.frames(), shadows: window.__skyline.perf.shadowRenders() }));
    expect(b.frames - a.frames).toBe(0);
    expect(b.shadows - a.shadows).toBe(0);
    // the clock state, paused: the same
    await page.evaluate(() => { const s = window.__skyline; s.env.enterClock(); s.clock.setLocal({ year: 2026, month: 6, day: 21, hour: 9, minute: 0 }); });
    await settle(page);
    const c = await page.evaluate(() => ({ frames: window.__skyline.perf.frames(), shadows: window.__skyline.perf.shadowRenders() }));
    await sleep(5000);
    const d = await page.evaluate(() => ({ frames: window.__skyline.perf.frames(), shadows: window.__skyline.perf.shadowRenders() }));
    expect(d.frames - c.frames).toBe(0);
    expect(d.shadows - c.shadows).toBe(0);
    // a hundredth of a degree of turn: a frame, but no cascade leaves its map
    const r0 = await renders(page);
    await page.evaluate(() => {
      const s = window.__skyline, c = s.controls, off = s.camera.position.clone().sub(c.target);
      off.applyAxisAngle(new s.three.Vector3(0, 1, 0), (0.01 * Math.PI) / 180);
      s.camera.position.copy(c.target).add(off);
      c.update();
      s.invalidate();
    });
    await settle(page);
    expect(await renders(page)).toEqual(r0);
  });

  test('a camera move redraws only the cascades whose map it left', async ({ page }) => {
    await boot(page, 'lv');
    await page.evaluate((show) => { const s = window.__skyline; s.attractions.freeze(show); s.setView('strat'); }, SHOW_TIME);
    await settle(page);
    for (const metres of [3, 40, 400]) {
      const before = await page.evaluate(() => window.__skyline.shadows.debug.cascades());
      await page.evaluate((m) => {
        const s = window.__skyline, c = s.controls, v = new s.three.Vector3(m, 0, 0);
        s.camera.position.add(v); c.target.add(v); c.update(); s.invalidate();
      }, metres);
      await settle(page);
      const after = await page.evaluate(() => window.__skyline.shadows.debug.cascades());
      for (let i = 0; i < after.length; i++) {
        const moved = JSON.stringify(after[i].centre) !== JSON.stringify(before[i].centre);
        expect(after[i].renders - before[i].renders, `${metres} m, cascade ${i}`).toBe(moved ? 1 : 0);
      }
      test.info().annotations.push({ type: `move ${metres} m`, description: JSON.stringify(after.map((c, i) => c.renders - before[i].renders)) });
    }
  });

  test('the view tiles are pictures of their own views wherever the main camera stands, and the main view keeps its shadows', async ({ page }) => {
    await boot(page, 'lv');
    await page.evaluate((show) => window.__skyline.attractions.freeze(show), SHOW_TIME);
    const pixels = () => page.evaluate(async () => {
      const s = window.__skyline;
      const bmp = await createImageBitmap(await s.capture());
      const c = Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height });
      const g = c.getContext('2d');
      g.drawImage(bmp, 0, 0);
      return { main: Array.from(g.getImageData(0, 0, c.width, c.height).data),
        tiles: [...document.querySelectorAll('.views canvas')].map((t) => Array.from(t.getContext('2d').getImageData(0, 0, t.width, t.height).data)) };
    });
    /** The main view and the tiles with the main camera at `view`, before and after the tiles are drawn again. */
    const at = async (view) => {
      await page.evaluate((v) => window.__skyline.setView(v), view);
      await settle(page);
      const before = await pixels();
      // a seek to the same time: the tiles are drawn again 400 ms later (src/app/sim.js) and nothing else changes
      await page.evaluate(() => { const s = window.__skyline; s.clock.set(s.clock.timeMs); });
      await settle(page);
      return { before, after: await pixels() };
    };
    /** Share of pixels whose largest channel difference is over 8 of 255. */
    const share = (x, y) => { let off = 0; for (let i = 0; i < x.length; i += 4) if (Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2])) > 8) off++; return off / (x.length / 4); };
    const aerial = await at('aerial'), east = await at('east'), strat = await at('strat');
    const tiles = aerial.after.tiles.map((t, i) => [share(t, east.after.tiles[i]), share(t, strat.after.tiles[i])]);
    const main = [aerial, east, strat].map((v) => share(v.before.main, v.after.main));
    console.log('tiles, drawn with the main camera elsewhere:', JSON.stringify(tiles.map((p) => p.map((v) => +v.toFixed(4)))), 'main view across a redraw of the tiles:', JSON.stringify(main.map((v) => +v.toFixed(5))));
    // the cascades follow the camera: drawn with the main view's maps, each tile differed by 5.5 to 7.4 % with the
    // main camera elsewhere (25 Nov 2026, both backends); fitted to its own viewpoint, by under 0.5 %
    for (const pair of tiles) for (const v of pair) expect(v).toBeLessThan(0.02);
    // and the main view has its own cascades back in the same frame: left with a tile's, 4.7 % of it lost its shadows
    for (const v of main) expect(v).toBeLessThan(0.001);
  });

  test('the view tiles follow the weather, and show it once it has arrived (the clouds held back two seconds)', async ({ page }) => {
    // Decision 79. Until 28 November 2026 nothing redrew the tiles after a change of weather, and a round owed by
    // anything else was drawn 400 ms later and never again, whatever was still on its way. The clouds' weather maps
    // come from a worker: its script is held back here, so the round drawn 400 ms after the change shows a sky the
    // clouds have not reached, and only the round owed for their arrival shows the overcast.
    await page.route(/\/assets\/mapWorker-[\w-]+\.js/, async (route) => { await sleep(2000); await route.continue(); });
    await boot(page, 'lv');
    await page.evaluate((show) => window.__skyline.attractions.freeze(show), SHOW_TIME);
    // the clock state at noon and the presets, by the controls a visitor uses (a preset tells the 'weather' listeners;
    // env.freeze, the tests' own control, does not)
    await page.locator('#sky-toggle').click();
    await page.locator('#sky .seg label', { hasText: 'Noon' }).click();
    await page.locator('#sky .sky-weather .seg label', { hasText: 'Preset' }).click();
    await page.locator('#sky-preset').selectOption('clear');
    await settle(page);
    const tiles = () => page.evaluate(() => [...document.querySelectorAll('.views canvas')].map((t) => Array.from(t.getContext('2d').getImageData(0, 0, t.width, t.height).data)));
    const rounds = () => page.evaluate(() => window.__skyline.tiles.snaps);
    /** Share of pixels whose largest channel difference is over 8 of 255. */
    const share = (x, y) => { let off = 0; for (let i = 0; i < x.length; i += 4) if (Math.max(Math.abs(x[i] - y[i]), Math.abs(x[i + 1] - y[i + 1]), Math.abs(x[i + 2] - y[i + 2])) > 8) off++; return off / (x.length / 4); };
    const clear = await tiles(), rounds0 = await rounds();
    await page.locator('#sky-preset').selectOption('overcast');
    await settle(page);
    const after = await tiles(), rounds1 = await rounds();
    // what they should show: a round drawn now, from the settled scene (a seek to the same time, as in the test above)
    await page.evaluate(() => { const s = window.__skyline; s.clock.set(s.clock.timeMs); });
    await settle(page);
    const reference = await tiles();
    const moved = clear.map((t, i) => share(t, reference[i])), off = after.map((t, i) => share(t, reference[i]));
    console.log('tiles under an overcast: against the clear sky\'s', JSON.stringify(moved.map((v) => +v.toFixed(3))), 'as drawn after the change against a round from the settled scene', JSON.stringify(off.map((v) => +v.toFixed(4))), 'rounds', rounds0, rounds1);
    expect(rounds1, 'a round of the tiles after the weather changed').toBeGreaterThan(rounds0);
    for (const v of moved) expect(v, 'the overcast is a different picture').toBeGreaterThan(0.2);
    for (const v of off) expect(v, 'the tiles show the overcast, arrived').toBeLessThan(0.02);
  });

  test('an edit redraws only the cascades that hold the building', async ({ page }) => {
    await boot(page, 'lv');
    await page.evaluate((show) => { const s = window.__skyline; s.attractions.freeze(show); s.setView('strat'); }, SHOW_TIME);
    await settle(page);
    // buildings by the cascades whose maps hold them: pick one held by a strict subset
    const pick = await page.evaluate(() => {
      const s = window.__skyline, out = {};
      for (const t of s.tall) {
        const held = s.shadows.debug.holding(t.mesh).join(',');
        if (!(held in out)) out[held] = t.data.id;
      }
      return out;
    });
    test.info().annotations.push({ type: 'holding', description: JSON.stringify(pick) });
    const all = (await renders(page)).map((_, i) => i).join(',');
    const cases = Object.entries(pick).filter(([held]) => held !== all).slice(0, 3);
    expect(cases.length).toBeGreaterThan(0);
    // the counts as the edit's own frame leaves them, read in the page. The view tiles are drawn again 400 ms after it
    // (src/city/views.js refreshSoon), and that redraw fits every cascade to each tile's viewpoint: they are held
    // until the counts are read (on a software rasterizer three frames take seconds, and the tiles' redraw came
    // first: 3 and 5 renders where 0 and 1 were due), then let go
    const afterEdit = (edit, arg) => page.evaluate(async ({ edit, arg }) => {
      const s = window.__skyline, f0 = s.perf.frames();
      s.tiles.hold(true);
      if (edit === 'hide') { s.select(arg); document.querySelector('#card [data-act="hide"]').click(); }
      else dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, ctrlKey: true }));
      const counts = await new Promise((done) => {
        const tick = () => { if (s.perf.frames() > f0) done(s.shadows.debug.cascades().map((c) => c.renders)); else requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
      });
      s.tiles.hold(false);
      return counts;
    }, { edit, arg });
    for (const [held, id] of cases) {
      const r0 = await renders(page);
      // hide by the card, as a click does (an edit: buildings:changed, then renderer.shadowMap.needsUpdate)
      const r1 = await afterEdit('hide', id);
      const want = held ? held.split(',').map(Number) : [];
      expect(r1.map((v, i) => v - r0[i]), `${id} held by [${held}]`).toEqual(r0.map((_, i) => (want.includes(i) ? 1 : 0)));
      await settle(page);
      // the tiles' redraw that followed drew the cascades for the viewpoints, the main view's last
      const t1 = await renders(page);
      expect(t1.reduce((a, v, i) => a + v - r1[i], 0), `the tiles after hiding ${id}`).toBeGreaterThan(0);
      // undo: the same cascades again
      const r2 = await afterEdit('undo');
      expect(r2.map((v, i) => v - t1[i]), `undo ${id}`).toEqual(r0.map((_, i) => (want.includes(i) ? 1 : 0)));
      await settle(page);
    }
    // and renderer.shadowMap.needsUpdate alone still means every cascade
    const r3 = await renders(page);
    await page.evaluate(() => { window.__skyline.renderer.shadowMap.needsUpdate = true; window.__skyline.invalidate(); });
    await settle(page);
    expect((await renders(page)).map((v, i) => v - r3[i])).toEqual(r3.map(() => 1));
  });

  // the Strat (350 m) at 09:00 and 17:00 on both solstices: the tip of its shadow, seen from 200 m above where it should
  // fall, against the projection of its highest point along the light onto whatever lies below. On 21 December the Sun
  // sets at 16:31 in Las Vegas, so the afternoon case is at 15:00 (plan correction, T3.6)
  for (const [month, hour] of [[6, 9], [6, 17], [12, 9], [12, 15]]) {
    test(`the Strat's shadow tip, ${month === 6 ? '21 June' : '21 December'} ${hour}:00`, async ({ page }) => {
      await page.setViewportSize({ width: 800, height: 800 });
      await boot(page, 'lv');
      const setup = await page.evaluate(({ month, hour, show, id }) => {
        const s = window.__skyline, V = s.three.Vector3;
        s.attractions.freeze(show);
        s.env.enterClock();
        s.clock.setLocal({ year: 2026, month, day: 21, hour, minute: 0 });
        s.env.update();
        const L = s.env.state.key.dir.clone();
        const strat = s.tall.find((e) => e.data.id === id);
        strat.mesh.updateMatrixWorld(true);
        const pos = strat.mesh.geometry.attributes.position, p = new V();
        let top = null;
        for (let i = 0; i < pos.count; i++) { p.fromBufferAttribute(pos, i).applyMatrix4(strat.mesh.matrixWorld); if (!top || p.y > top.y) top = p.clone(); }
        // where the top's shadow falls: the first surface (ground or roof) along the light, the Strat excepted
        const ray = new s.three.Raycaster(top.clone().addScaledVector(L, -1), L.clone().negate(), 0, 20000);
        const hits = ray.intersectObjects(s.scene.children, true).filter((h) => h.object.isMesh && h.object.visible && h.object !== strat.mesh
          && (h.object.receiveShadow || h.object.castShadow) && !strat.mesh.children.includes(h.object));
        const tip = hits[0].point;
        const [cx, cy] = strat.data.c;
        const base = new V(cx, 0, -cy);
        const alt = (Math.asin(L.y) * 180) / Math.PI;
        const az = Math.atan2(-L.x, L.z); // anti-solar direction in the ground plane: (-Lx, -Lz)
        // look down on the tip from 200 m, tilted 3 degrees
        s.camera.position.set(tip.x, tip.y + 200, tip.z + 200 * Math.tan((3 * Math.PI) / 180));
        s.controls.target.copy(tip);
        s.controls.update();
        s.invalidate();
        return { L: L.toArray(), top: top.toArray(), tip: tip.toArray(), base: [base.x, base.z], alt, az, hit: hits[0].object.type };
      }, { month, hour, show: SHOW_TIME, id: STRAT });
      await settle(page);
      // one frame with the Strat, one without, each through capture(); the shadow is what the Strat darkens
      const m = await page.evaluate(async ({ id, setup }) => {
        const s = window.__skyline, V = s.three.Vector3;
        const strat = s.tall.find((e) => e.data.id === id);
        const grab = async () => {
          const bmp = await createImageBitmap(await s.capture());
          const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d');
          g.drawImage(bmp, 0, 0);
          return g.getImageData(0, 0, bmp.width, bmp.height);
        };
        const wait = (n) => new Promise((d) => { const st = () => (n-- <= 0 ? d() : requestAnimationFrame(st)); requestAnimationFrame(st); });
        // only the Strat casts while measuring, so no other shadow along the same line hides its tip
        const others = [];
        s.scene.traverse((o) => { if (o.isMesh && o.castShadow && o !== strat.mesh) { others.push(o); o.castShadow = false; } });
        s.renderer.shadowMap.needsUpdate = true; s.invalidate();
        await wait(3); await s.loop.settle();
        const withIt = await grab();
        strat.mesh.visible = false; s.renderer.shadowMap.needsUpdate = true; s.invalidate();
        await wait(3); await s.loop.settle();
        const without = await grab();
        strat.mesh.visible = true;
        for (const o of others) o.castShadow = true;
        s.renderer.shadowMap.needsUpdate = true; s.invalidate();
        const W = withIt.width, H = withIt.height;
        const luma = (d, k) => (0.2126 * d.data[k] + 0.7152 * d.data[k + 1] + 0.0722 * d.data[k + 2]) / 255;
        const dark = (x, y) => {
          if (x < 1 || y < 1 || x >= W - 1 || y >= H - 1) return null;
          const k = (Math.round(y) * W + Math.round(x)) * 4;
          return luma(without, k) - luma(withIt, k) > 0.04;
        };
        // along rays from the base, a little either side of the expected azimuth: how far the shadow reaches
        const [bx, bz] = setup.base, tip = setup.tip;
        const expected = Math.hypot(tip[0] - bx, tip[2] - bz);
        const az0 = Math.atan2(tip[2] - bz, tip[0] - bx);
        const cam = s.camera, p = new V();
        const toScreen = (x, y, z) => { p.set(x, y, z).project(cam); return [((p.x + 1) / 2) * W, ((1 - p.y) / 2) * H, p.z]; };
        let best = { reach: 0, dAz: 0 };
        for (let dAz = -3; dAz <= 3.0001; dAz += 0.05) {
          const a = az0 + (dAz * Math.PI) / 180;
          // the farthest darkened point on the ray (the shadow crosses roofs and streets on its way, so it has gaps)
          let reach = 0;
          for (let r = expected * 0.85; r <= expected * 1.15; r += 0.25) {
            const x = bx + Math.cos(a) * r, z = bz + Math.sin(a) * r;
            const [sx, sy] = toScreen(x, tip[1], z);
            if (dark(sx, sy)) reach = r;
          }
          if (reach > best.reach) best = { reach, dAz };
        }
        const shadowPixels = (() => { let n = 0; for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) if (dark(x, y)) n++; return n; })();
        return { expected, reach: best.reach, dAzDeg: best.dAz, shadowPixels };
      }, { id: STRAT, setup });
      const formula = (setup.top[1] - setup.tip[1]) / Math.tan((setup.alt * Math.PI) / 180);
      const note = JSON.stringify({ ...m, altDeg: setup.alt, hit: setup.hit, heightOverTanAlt: formula });
      test.info().annotations.push({ type: 'tip', description: note });
      console.log(`tip ${month}/${hour}: ${note}`);
      expect(m.shadowPixels).toBeGreaterThan(50);
      expect(Math.abs(m.reach - m.expected) / m.expected).toBeLessThan(0.02);
      expect(Math.abs(m.dAzDeg)).toBeLessThan(0.5);
    });
  }

  for (const backend of ['webgpu', 'webgl2']) test(`${backend}: a material built before a height field is registered receives that field's shadow (the drive corridor's case)`, async ({ page }) => {
    // The ground's and the city's materials are built at the first frames; Drive registers its corridor's heights later.
    // A late field once swapped its slot's texture, which those materials never rebound (the Fly merge, part 2): its
    // shadow reached only materials built after it. Here a synthetic field (a flat floor 40 m under the ground with a
    // pillar 900 m over it) is registered after everything is drawn, under a Sun 20 degrees up in the west, and the
    // ground east of the pillar, drawn by its own materials from the first frame, must darken while beside it nothing
    // changes.
    await boot(page, 'lv', `backend=${backend === 'webgl2' ? 'webgl' : 'webgpu'}`);
    test.skip(await page.evaluate(() => window.__skyline.shadows.debug.software), 'a software rasterizer marches the coarse field alone (TERRAIN.softwareMinStepM)');
    await page.evaluate(() => { const s = window.__skyline; s.setView('aerial'); s.env.freeze({ sunAzAlt: [270, 20] }); });
    await settle(page);
    const where = await page.evaluate(() => {
      const s = window.__skyline, { Raycaster, Vector3 } = s.three, ray = new Raycaster();
      // the ground a little below the middle of the view
      ray.setFromCamera({ x: 0, y: -0.35 }, s.camera);
      const hit = ray.intersectObjects(s.scene.children, true).find((h) => h.object.isMesh && h.object.visible);
      return hit ? [hit.point.x, hit.point.y, hit.point.z] : null;
    });
    expect(where).not.toBeNull();
    const [px, py, pz] = where;
    const shot = async () => page.screenshot();
    const boxes = (o) => page.evaluate(({ px, py, pz }) => {
      const s = window.__skyline, { Vector3 } = s.three;
      const at = (dx, dz) => { const v = new Vector3(px + dx, py, pz + dz).project(s.camera); return [v.x, v.y]; };
      return { strip: at(300, 0), north: at(300, -300), south: at(300, 300) };
    }, o);
    const b = await boxes({ px, py, pz });
    const lumaOf = (png) => page.evaluate(async ({ b64, b }) => {
      const img = new Image(); img.src = `data:image/png;base64,${b64}`; await img.decode();
      const c = new OffscreenCanvas(img.width, img.height), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0);
      const out = {};
      for (const [k, [u, v]] of Object.entries(b)) {
        const cx = Math.round(((u + 1) / 2) * img.width), cy = Math.round(((1 - v) / 2) * img.height), h = 4;
        const d = x.getImageData(cx - h, cy - h, 2 * h + 1, 2 * h + 1).data;
        let sum = 0; for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        out[k] = sum / (d.length / 4);
      }
      return out;
    }, { b64: png.toString('base64'), b });
    const before = await lumaOf(await shot());
    const fields = await page.evaluate(({ px, py, pz }) => {
      const s = window.__skyline, sh = s.shadows;
      const step = 4, n = 201, x0 = px - 400, y0 = -pz - 400, floor = py - 40, top = py + 900;
      const h = new Float32Array(n * n).fill(floor);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (Math.abs(i * step - 400) <= 60 && Math.abs(j * step - 400) <= 60) h[j * n + i] = top;
      window.__lateField = sh.registerHeightField({ nx: n, ny: n, x0, y0, step, scale: 1, worldHeights: h, at: (i, j) => h[j * n + i] });
      s.invalidate();
      return sh.debug.fields().length;
    }, { px, py, pz });
    await settle(page);
    const after = await lumaOf(await shot());
    const probe = await page.evaluate(async ({ px, pz }) => {
      const sh = window.__skyline.shadows;
      const r = { strip: await sh.debug.terrainAt(px + 300, pz), north: await sh.debug.terrainAt(px + 300, pz - 300), fields: sh.debug.fields() };
      window.__lateField();
      return r;
    }, { px, pz });
    test.info().annotations.push({ type: 'late field', description: JSON.stringify({ where, b, before, after, probe, fields }) });
    // the march put the strip in shadow (read through a probe built now) ...
    expect(probe.strip).toBeLessThan(0.2);
    expect(probe.north).toBeGreaterThan(0.8);
    // ... and the ground's own materials, built before the field, show it: darker by 15 % at least (the sky still lights it), beside it the same
    expect(after.strip).toBeLessThan(0.85 * before.strip);
    expect(Math.abs(after.north - before.north)).toBeLessThan(0.05 * before.north + 2);
    expect(Math.abs(after.south - before.south)).toBeLessThan(0.05 * before.south + 2);

    // registered while a march is under way (the Sun just moved, its bands still running between frames): the field is
    // marched too, not marked done with buffers never drawn (which read as full shadow over the whole field)
    await page.evaluate(async ({ px, py, pz }) => {
      const s = window.__skyline, sh = s.shadows;
      s.env.freeze({ sunAzAlt: [280, 20] });
      s.invalidate();
      await new Promise((d) => requestAnimationFrame(() => requestAnimationFrame(d)));
      const step = 4, n = 201, x0 = px - 400, y0 = -pz - 400, floor = py - 40, top = py + 900;
      const h = new Float32Array(n * n).fill(floor);
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (Math.abs(i * step - 400) <= 60 && Math.abs(j * step - 400) <= 60) h[j * n + i] = top;
      window.__lateField = sh.registerHeightField({ nx: n, ny: n, x0, y0, step, scale: 1, worldHeights: h, at: (i, j) => h[j * n + i] });
      s.invalidate();
    }, { px, py, pz });
    await settle(page);
    const probe2 = await page.evaluate(async ({ px, pz }) => {
      const sh = window.__skyline.shadows;
      const r = { strip: await sh.debug.terrainAt(px + 300, pz), north: await sh.debug.terrainAt(px + 300, pz - 300), south: await sh.debug.terrainAt(px + 300, pz + 300) };
      window.__lateField();
      return r;
    }, { px, pz });
    test.info().annotations.push({ type: 'registered during a march', description: JSON.stringify(probe2) });
    expect(probe2.strip).toBeLessThan(0.2);
    expect(probe2.north).toBeGreaterThan(0.8);
    expect(probe2.south).toBeGreaterThan(0.8);
  });

  test('the far terrain shadow: at sunset on 21 June the valley west of the Strip is in shadow before the Strip', async ({ page }) => {
    await boot(page, 'lv');
    const at = async (hour, minute) => {
      await page.evaluate(({ hour, minute }) => {
        const s = window.__skyline;
        s.env.enterClock();
        s.clock.setLocal({ year: 2026, month: 6, day: 21, hour, minute });
        s.invalidate();
      }, { hour, minute });
      await settle(page);
      return page.evaluate(async () => {
        const sh = window.__skyline.shadows.debug;
        return { west: await sh.terrainAt(-9000, 0), strip: await sh.terrainAt(0, 0), alt: window.__skyline.env.state.sun.altDeg };
      });
    };
    const early = await at(18, 30); // 16 degrees up: the Spring Mountains, 3,000 m above the valley 50 km off, shade nothing yet
    const late = await at(19, 40);  // 3 degrees up
    test.info().annotations.push({ type: 'terrain', description: JSON.stringify({ early, late }) });
    expect(early.west).toBeGreaterThan(0.9);
    expect(early.strip).toBeGreaterThan(0.9);
    expect(late.west).toBeLessThan(0.5);
    expect(late.strip).toBeGreaterThan(0.5);
  });

  // the test journey's ends look over empty land in both cities, so each sample stands a box (60 x 120 x 60 m) on the
  // ground halfway to where the camera looks and looks for its shadow: the cascades must cover the view wherever the camera is
  test('along the test journey the cascades cover the view at every sample', async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 400 });
    await page.goto('/?city=lv&journey=test');
    await page.waitForFunction(() => window.__skyline && window.__skyline.attractions, null, { timeout: 90_000 });
    await page.evaluate(() => window.__skyline.attractions.ready);
    const out = [];
    for (const progress of [0, 20, 40, 60, 80, 100, 120]) {
      await page.evaluate((p) => { const h = window.__skyline.timeline.active; h.setTimeOfDay(14, 0); h.seek(p); window.__skyline.invalidate(); }, progress);
      await settle(page); // the journey moves the camera on the next frame
      await page.evaluate(() => {
        const s = window.__skyline, W = s.webgpu;
        // halfway to where the camera looks (the journey looks at the ground a quarter of the track ahead)
        const at = s.camera.position.clone().lerp(s.controls.target, 0.5);
        const groundAt = s.cameraLimits ? s.cameraLimits.groundAt(at.x, at.z) : 0;
        if (!window.__box) {
          const geo = new W.BoxGeometry(60, 120, 60);
          window.__box = new W.Mesh(geo, new W.MeshBasicMaterial());
        }
        const box = window.__box;
        box.position.set(at.x, groundAt + 60, at.z);
        box.castShadow = true;
        s.scene.add(box); box.updateMatrixWorld(true);
        s.renderer.shadowMap.needsUpdate = true;
        s.invalidate();
      });
      await settle(page);
      const r = await page.evaluate(async () => {
        const s = window.__skyline;
        const grab = async () => {
          const bmp = await createImageBitmap(await s.capture());
          const c = new OffscreenCanvas(bmp.width, bmp.height), g = c.getContext('2d');
          g.drawImage(bmp, 0, 0);
          return g.getImageData(0, 0, bmp.width, bmp.height).data;
        };
        const wait = () => new Promise((d) => requestAnimationFrame(() => requestAnimationFrame(d)));
        const withBox = await grab();
        window.__box.visible = false; s.renderer.shadowMap.needsUpdate = true; s.invalidate(); await wait(); await s.loop.settle();
        const without = await grab();
        s.scene.remove(window.__box); window.__box.visible = true;
        let n = 0;
        for (let k = 0; k < withBox.length; k += 4) {
          const l = (d) => 0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2];
          if (l(without) - l(withBox) > 12) n++;
        }
        return { darkened: n, cascades: s.shadows.debug.cascades().filter((c) => c.drawn).length, cam: s.camera.position.toArray().map(Math.round), sunAlt: +s.env.state.sun.altDeg.toFixed(1) };
      });
      out.push({ progress, ...r });
    }
    test.info().annotations.push({ type: 'journey', description: JSON.stringify(out) });
    console.log(`journey: ${JSON.stringify(out)}`);
    for (const o of out) {
      expect(o.cascades, `progress ${o.progress}`).toBeGreaterThan(0);
      expect(o.darkened, `progress ${o.progress}`).toBeGreaterThan(100);
    }
  });

  test('a scrub redraws no cascade on every frame, and draws shadows at most once per 0.1 degree', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 200 });
    await boot(page, 'slc');
    const r = await page.evaluate(async () => {
      const s = window.__skyline, raf = () => new Promise((d) => requestAnimationFrame(d));
      s.setView('aerial');
      s.env.enterClock();
      s.clock.setLocal({ year: 2026, month: 7, day: 14, hour: 10, minute: 0 });
      for (let i = 0; i < 5; i++) await raf();
      await s.loop.settle();
      // the view tiles held during the scrub, as a hand on the scrubber holds them by re-arming their timer: on a
      // software rasterizer the page idles seconds between frames and they were drawn after every step (115 cascade
      // renders in 40 frames)
      s.tiles.hold(true);
      const r0 = s.shadows.debug.cascades().map((c) => c.renders), t0 = s.clock.timeMs, f0 = s.perf.frames(), p0 = s.perf.shadowRenders();
      let motion = 0, prev = s.env.ephemeris.at(t0).sun.dir;
      for (let i = 1; i <= 40; i++) {
        s.clock.set(t0 + i * 12000);
        await raf();
        const d = s.env.ephemeris.at(t0 + i * 12000).sun.dir;
        motion += (Math.acos(Math.min(1, d.dot(prev))) * 180) / Math.PI; prev = d;
      }
      const during = s.shadows.debug.cascades().map((c, i) => c.renders - r0[i]), frames = s.perf.frames() - f0, passes = s.perf.shadowRenders() - p0;
      s.tiles.hold(false);
      // let go: one frame draws what the stagger left behind, then nothing
      await new Promise((d) => setTimeout(d, 600)); await s.loop.settle();
      const lag = s.shadows.debug.cascades().map((c) => c.renders);
      await new Promise((d) => setTimeout(d, 1000));
      return { frames, motion, during, passes, settledRedraws: lag.map((v, i) => v - r0[i] - during[i]), idleAfter: s.shadows.debug.cascades().map((c, i) => c.renders - lag[i]) };
    });
    test.info().annotations.push({ type: 'scrub', description: JSON.stringify(r) });
    console.log(`scrub: ${JSON.stringify(r)}`);
    expect(r.frames).toBeGreaterThanOrEqual(36);
    for (const n of r.during) expect(n).toBeLessThanOrEqual(Math.ceil(r.frames / 2) + 1);
    expect(r.passes).toBeLessThanOrEqual(Math.ceil(r.motion / 0.1) + 1);
    expect(r.idleAfter.every((n) => n === 0)).toBe(true);
  });

  test('the Moon casts the shadows at night when it is up', async ({ page }) => {
    await boot(page, 'lv');
    const r = await page.evaluate(async () => {
      const s = window.__skyline;
      s.env.enterClock();
      s.clock.setLocal({ year: 2026, month: 7, day: 29, hour: 23, minute: 30 }); // full Moon, well up
      s.invalidate();
      await new Promise((d) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(d))));
      await s.loop.settle();
      return { castsFrom: s.shadows.castsFrom, drawn: s.shadows.debug.cascades().filter((c) => c.drawn).length };
    });
    expect(r.castsFrom).toBe('moon');
    expect(r.drawn).toBeGreaterThan(0);
  });

  test('the classic renderer keeps its single shadow map', async ({ page }) => {
    await boot(page, 'slc', 'renderer=legacy');
    const r = await page.evaluate(async () => {
      const s = window.__skyline, n0 = s.perf.shadowRenders();
      s.renderer.shadowMap.needsUpdate = true;
      s.invalidate();
      await new Promise((d) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(d))));
      return { legacy: s.shadows.legacy, castsFrom: s.shadows.castsFrom, redraws: s.perf.shadowRenders() - n0, mapSize: s.sun.shadow.mapSize.x };
    });
    expect(r.legacy).toBe(true);
    expect(r.castsFrom).toBe('sun');
    expect(r.redraws).toBe(1);
    expect(r.mapSize).toBe(4096);
  });
});

test.describe('settle() and the far terrain shadow (the fourth pass)', () => {
  test('settle() waits for the far terrain shadow\'s march and its frame: no frame after it', async ({ page }) => {
    await boot(page, 'slc', 'backend=webgl&nobench=1');
    const r = await page.evaluate(async () => {
      const s = window.__skyline, raf = () => new Promise((d) => requestAnimationFrame(d));
      s.attractions.freeze(47);
      s.env.enterClock();
      s.clock.setLocal({ year: 2026, month: 6, day: 21, hour: 9, minute: 0 });
      s.invalidate();
      await s.shadows.debug.terrainSettled();
      await s.loop.settle();
      // move the Sun two hours: the next frame starts a march of the far terrain shadow, in bands between frames
      const passes = s.shadows.stats.terrainPasses;
      s.clock.set(s.clock.timeMs + 2 * 3600e3);
      s.invalidate();
      await raf(); await raf();
      await s.loop.settle(); // must include the march and the frame that shows it
      const done = s.shadows.stats.terrainPasses - passes;
      // anything drawn in the next 30 frames names its caller (loop.record)
      const f0 = s.perf.frames();
      s.loop.record(true);
      for (let i = 0; i < 30; i++) await raf();
      const rec = s.loop.record(false);
      return { done, frames: s.perf.frames() - f0, rec };
    });
    test.info().annotations.push({ type: 'after settle', description: JSON.stringify(r) });
    expect(r.done, 'a march ran and finished before settle() resolved').toBeGreaterThanOrEqual(1);
    expect(r.frames, `frames after settle(): ${JSON.stringify(r.rec)}`).toBe(0);
  });
});
