// The dust wall's GPU parts (plan 01, T7.6), one chunk the cloud system imports the first frame whose weather has a dust
// wall (C1: nothing of it is fetched, compiled or allocated before): the field (field.js), what the drawing stage and
// the cloud shadow map read, and the stage that draws it (sky.js: half resolution, after the scene pass).
import { createDustField } from './field.js';
import { createDustStage } from './sky.js';

export function createDust({ atm, cloudShadow = null, lookup = null, level = 'high' }) {
  const field = createDustField();
  return { field, createStage: (lv) => createDustStage(field, atm, { cloudShadow, lookup, level: lv }) };
}
