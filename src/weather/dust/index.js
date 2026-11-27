// The dust wall's GPU parts (plan 01, T7.6), one chunk the cloud system imports the first frame whose weather has a dust
// wall (C1: nothing of it is fetched, compiled or allocated before): the field (field.js), what the haze march, the
// cloud shadow map and the sky pass read, and the sky pass (sky.js).
import { createDustField } from './field.js';
import { createDustSky } from './sky.js';

export function createDust({ atm, cn, cloudShadow = null, level = 'high' }) {
  const field = createDustField();
  const sky = createDustSky(field, atm, cn, { cloudShadow, level });
  return {
    field, sky, createSky: (lv) => createDustSky(field, atm, cn, { cloudShadow, level: lv }),
    dispose() { sky.dispose(); },
  };
}
