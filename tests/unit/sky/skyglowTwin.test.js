// The sky glow's CPU twin shows the tables of the place the camera is at, whatever else was asked for meanwhile
// (src/sky/skyglow.js). A round of the view cards draws other viewpoints and then the main view again, in one frame;
// their answers land later. Until 28 November 2026 every answer became the twin's sky table, so the stars' draw bound
// (darkestSky) was that of whichever viewpoint answered last: 31 to 855 stars more or fewer in the main view, and
// three triangle counts for one settled scene (perf.budgets.spec.js, lv-aerial-night).
import { describe, it, expect } from 'vitest';
import * as G from '../../../src/sky/skyglow.cpu.js';
import { createSkyglow } from '../../../src/sky/skyglow.js';
import { atmosphereParams, defaultMedium } from '../../../src/sky/atmosphere/params.js';

const medium = G.glowMedium(atmosphereParams({ medium: defaultMedium('lv'), groundAltitudeM: 620 }));
const grid = { x0: -4000, y0: -4000, step: 500, nx: 16, ny: 16 };
const N = grid.nx * grid.ny;
const rad = new Float32Array(N), ratio = new Float32Array(N).fill(1);
for (let j = 0; j < grid.ny; j++) for (let i = 0; i < grid.nx; i++) {
  const x = grid.x0 + (i + 0.5) * grid.step, y = grid.y0 + (j + 0.5) * grid.step;
  rad[j * grid.nx + i] = 400 * Math.exp(-(x * x + y * y) / (2 * 1500 ** 2));
}
const emission = G.buildEmission({ grid, radiance: rad, ratio, lamps: null, k: 371 });
const spec = G.volumeSpec({ n: 24, levels: 8, halfM: 40000, topM: 15000 });
const OVER_THE_CITY = { x: 0, y: 300, z: 0 }, FAR_OUT = { x: 30000, y: 300, z: 0 };

function glowAt(camera) {
  const glow = createSkyglow({ useWorker: false, spec });
  glow.setSources({ emission, medium });
  glow.setWeights(1, 1, 1); // the lights on: the engine starts
  glow.prepare(camera);
  return glow;
}

describe('the sky glow\'s twin', () => {
  it('keeps the table of the place the camera is at when another place\'s answer lands', async () => {
    const alone = glowAt(OVER_THE_CITY), far = glowAt(FAR_OUT);
    await alone.settled(); await far.settled();
    const overCity = alone.darkestSky(), farOut = far.darkestSky();
    expect(overCity).toBeGreaterThan(0);
    expect(farOut).toBeLessThan(overCity * 0.5); // the two places differ: the check below can tell them apart

    const glow = glowAt(OVER_THE_CITY);
    await glow.settled();
    // one frame of a round of the view cards: a card's viewpoint, then the main view again
    glow.prepare(FAR_OUT);
    glow.prepare(OVER_THE_CITY);
    await glow.settled(); // the card's answer has landed
    expect(glow.stats.tables).toBe(2);
    expect(glow.darkestSky()).toBe(overCity);
  });
});
