// The steady observer's epoch (src/render/materials/steady.js bumpSteady): a texture node a steady material reads given
// a new value is none of the things the observer watches; after bumpSteady() every object refreshes in full exactly
// once, and with nothing moved after that, none does (an idle scene stays idle: one comparison an object a frame).
import { describe, it, expect } from 'vitest';
import { RenderObjectRefreshType } from 'three/webgpu';
import { steadyRefresh, bumpSteady, steadyEpoch } from '../../../src/render/materials/steady.js';

const view = { equals: (o) => o.k === 1, clone: () => ({ k: 1, equals: (o) => o.k === 1, copy() {} }), k: 1 };
function observerOf(highPrecision) {
  const base = { hasNode: true, hasAnimation: false, needsRefresh: () => RenderObjectRefreshType.NONE };
  return steadyRefresh(base, { context: highPrecision ? { modelViewMatrix: true } : {} });
}
const objects = (n) => Array.from({ length: n }, () => ({ camera: { matrixWorldInverse: view } }));

describe("the steady observer's epoch", () => {
  for (const hp of [true, false]) {
    it(`${hp ? 'high precision' : 'plain'}: after bumpSteady() every object refreshes in full once, then none`, () => {
      const obs = observerOf(hp), objs = objects(5);
      objs.forEach((o) => obs.needsRefresh(o, {})); // first sight: full
      expect(objs.map((o) => obs.needsRefresh(o, {}))).toEqual(objs.map(() => RenderObjectRefreshType.NONE));
      const e = steadyEpoch();
      bumpSteady();
      expect(steadyEpoch()).toBe(e + 1);
      expect(objs.map((o) => obs.needsRefresh(o, {}))).toEqual(objs.map(() => RenderObjectRefreshType.FULL));
      expect(objs.map((o) => obs.needsRefresh(o, {}))).toEqual(objs.map(() => RenderObjectRefreshType.NONE));
      expect(objs.map((o) => obs.needsRefresh(o, {}))).toEqual(objs.map(() => RenderObjectRefreshType.NONE));
    });
  }
});
