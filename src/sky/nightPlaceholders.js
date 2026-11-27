// phase 4 (daylight pays for nothing at night): the 1 x 1 textures the night's nodes hold until the night's own
// textures arrive. The day's materials and the sky's dome bind them (a branch on a uniform skips their reads, but the
// binding is there), so they are shared: one per kind of sampler, since a texture node keeps the sampler of the texture
// it was built with (the ground map's mipmaps were read without filtering when its placeholder had none).
import { DataTexture, RGBAFormat, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, ClampToEdgeWrapping } from 'three';

function placeholder({ mip = false, repeatS = false } = {}) {
  const t = new DataTexture(new Uint16Array(4), 1, 1, RGBAFormat, HalfFloatType);
  t.magFilter = LinearFilter;
  t.minFilter = mip ? LinearMipmapLinearFilter : LinearFilter;
  t.generateMipmaps = mip;
  t.wrapS = repeatS ? RepeatWrapping : ClampToEdgeWrapping;
  t.wrapT = ClampToEdgeWrapping;
  t.name = `night placeholder${mip ? ' (mip)' : ''}${repeatS ? ' (repeat)' : ''}`;
  t.needsUpdate = true;
  return t;
}

/** linear, clamped: the ground's emission grid and drawn-lamp mask, the haze's table */
export const LINEAR_CLAMP = placeholder();
/** linear, repeating in u: the sky's table */
export const LINEAR_REPEAT = placeholder({ repeatS: true });
/** mipmapped, clamped: the ground's fine map */
export const MIP_CLAMP = placeholder({ mip: true });
/** mipmapped, repeating in u: the Milky Way */
export const MIP_REPEAT = placeholder({ mip: true, repeatS: true });
