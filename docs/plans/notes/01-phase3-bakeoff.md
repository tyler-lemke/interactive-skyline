# Plan 01, T3.0: the atmosphere bake-off and its decision

23 November 2026, on `t3/sky-weather-atmosphere` from `d3fdfe8`, three `0.187.0`, `@pmndrs/sky` 0.6.0 and
`@takram/three-atmosphere` 0.19.1 as dev dependencies, on the reference machine (Apple M4, 10 cores, headless Chromium
on ANGLE Metal or Dawn Metal). The machine was busy with other work: load averages 15 to 25 throughout, so the
timings below are upper bounds; the ratios and the error figures do not depend on load.

**Verdict: proceed in-house** (section 7.4's default). The prototype is within 15 % of the oracle at every Sun altitude
above 2° (median error 3.3 to 3.7 %, worst direction 8.4 %), and changing the aerosol every frame compiles nothing.

## What was built

- `src/sky/atmosphere/params.js`: the medium of section 7.4 in kilometres, every quantity a number (a uniform on the
  GPU), a clear-air medium per city, Bruneton's demo atmosphere for the oracle.
- `src/sky/atmosphere/cpu.js`: the CPU reference (T3.1's file): optical depth, Bruneton's transmittance layout,
  Hillaire's integrator with his multiple-scattering term, the sky-view layout, illuminance.
- `src/sky/atmosphere/nodes.js` and `luts.js`: the same formulas in TSL, the transmittance (256 x 64, 40 samples),
  multiple-scattering (32 x 32, 64 directions x 20 samples) and sky-view (192 x 108, 30 samples) tables as fragment
  passes into half-float targets, started from `@pmndrs/sky`'s code (its `integrateScatteredLuminance`, the LUT
  layouts and their sub-texel corrections) and Hillaire's reference.
- `tests/helpers/bruneton.js`: the oracle. `@takram/three-atmosphere` ships Bruneton's precomputed tables for his demo
  atmosphere (`assets/*.bin`, half floats); a port of Bruneton's runtime lookups (`GetSkyRadiance` and the texture
  layouts) reads them on the CPU. Same medium as `brunetonParams()`, so the comparison is like for like.
- `tools/atmosphere/compare-oracle.mjs` (CPU against the oracle), `bakeoff.html`, `bakeoff.js`, `bakeoff.mjs` (the GPU
  tables on both backends against the CPU and the oracle, timings, compilation count, takram's generator). Kept as the
  oracle harness for T3.8.

## Numbers

Sky luminance against Bruneton's tables, 49 directions (seven view altitudes from 3° to 89° by seven azimuths from the
Sun to the anti-Sun), viewer on the ground, Bruneton's medium:

| Sun altitude | 60° | 30° | 10° | 2° | −3° | −9° |
|---|---|---|---|---|---|---|
| CPU reference, median / worst (26 directions) | 5.6 / 8.3 % | 4.8 / 6.4 % | 5.3 / 6.6 % | 4.6 / 6.7 % | 7.5 / 31 % | 22 / 70 % |
| GPU sky-view table (WebGPU and WebGL2 alike), median / worst | 3.7 / 8.4 % | 3.3 / 6.5 % | 3.4 / 6.7 % | 3.3 / 6.9 % | 5.9 / 31 % | 34 / 77 % |

Below the horizon the remaining error is the multiple-scattering approximation in deep twilight (section 7.4's
stated limit) and, for the GPU at −9°, half-float underflow of a table stored per unit irradiance: values near
10^-8 lose their precision. The tables as shipped store pre-exposed luminance instead (T3.3), and T3.8 tests twilight
against the published illuminance table.

GPU against CPU, texel by texel: transmittance within 0.13 % (WebGPU) and 0.10 % (WebGL2) everywhere; multiple
scattering within 4.7 % at worst, at a high, unlit texel (T3.2's 1 % line is tested on its spec's sample).

Changing the aerosol optical depth on every one of 60 frames, rebuilding all three tables each time: **0 shader
programs or pipelines created** after the first build (both backends, counted by wrapping the backend's
`createProgram`, `createRenderPipeline` and `createComputePipeline`); a frame with the three rebuilds and a read-back
wait took 3.5 ms median (12 ms worst) on WebGPU and 16.6 ms median on WebGL2, where the read-back waits for the next
frame.

`@takram/three-atmosphere`'s table generator (`PrecomputedTexturesGenerator`, its classic WebGL path, Bruneton's full
precomputation with higher orders): **620 to 716 ms** of wall time per parameter change, time-sliced over idle
callbacks, after a first build of 5.1 s with its compilation. Its WebGPU path compiles the parameters into the shaders
as constants (`atmosphereParametersStruct(...).toConst()`), so there a change would also recompile. Both confirm
section 7.4's reading: usable for a fixed clear sky, not for aerosols that follow the data while the user scrubs.

## What was not done

- `@pmndrs/sky` was not run side by side. Its table passes are WGSL strings and its aerial perspective "specifically
  needs true WebGPU", so on the WebGL2 backend it cannot run at all; the prototype is built from its code, and its own
  audit puts it within 3 % of the same Bruneton tables. The 15 % line is therefore met against the oracle and, by
  that audit, against `@pmndrs/sky` only transitively.
- Timing on the Low reference device (none exists here; section 9.1).
