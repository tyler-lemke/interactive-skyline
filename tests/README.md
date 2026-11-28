# Tests

Tests run locally. Nothing starts them on a push or a pull request: the `ci` workflow (`.github/workflows/ci.yml`) runs only when it is started by hand. Whoever opens or updates a pull request runs the suites on their own machine and says in the pull request what ran and what passed (`CLAUDE.md`, "Every pull request attests what ran").

| Command | What | Where it runs |
|---|---|---|
| `pnpm test:unit` | Vitest: `src/core`, extrusion, the sky data readers and their committed files, cities.json shape, source hygiene, the landmark tool, upper bounds on hot code; the drive's frame, terrain and patches, road net, routes, journey, rig and cabin, signs, corridor, traffic, lights (beam, retroreflection, lamps, pools), screens, weather and UI formatting; the data credits (`credits.test.js`) | locally |
| `pnpm test:py` | pytest (through [uv](https://docs.astral.sh/uv/), Python 3.12, `tests/python/requirements.txt`) on every data pipeline in `scripts/`, in one folder, `tests/python/`: plan 01's parsers, encoders and committed sky, star, lamp, night-light and aerosol outputs against their sidecars; the drive's Python twins (frame, heights, ground, roads, interchanges, layers, roadside, barriers, routes, terrain patch, traffic, valley traffic, corridor and its overrides, billboards, lamp packing, beam maps). Never the network. About 90 s (the first run also builds the environment) | locally |
| `pnpm test:e2e` | Playwright on SwiftShader, the map's project (`webgl2-software`, below): the goldens, the checks written for a software rasterizer, the benchmark's choice there. About 10 minutes | locally |
| `pnpm test:e2e:software:full` | every map spec on SwiftShader (`software-full`): about 5 hours on two workers. On request: `pnpm test:plan` says when a change needs it | locally |
| `pnpm test:plan` | reads what changed (against the default branch, or `--base <ref>`, or `--files a b c`) and says which suites that needs, each with its command, a rough time and the files that brought it in (`tools/test-plan.mjs`; `--run` runs them in order) | locally |
| `pnpm test:e2e:gpu` | the functional browser specs on this machine's GPU: the map's (`gpu-functional`) and the drive's (`drive-gpu`), everything but the goldens, which are compared only on SwiftShader (`pnpm test:e2e`). About 45 minutes | locally only |
| `pnpm test:e2e:drive` | Drive mode on this machine's GPU (`drive-gpu`), on the WebGPU backend: every drive spec, no goldens. About 20 minutes | locally only |
| `pnpm test:e2e:drive:software` | Drive mode on SwiftShader (`drive-software`), the WebGL2 backend: the goldens, every route, the logarithmic depth buffer. About 30 minutes on a quiet machine (below) | locally |
| `pnpm test` | `test:unit`, then `test:e2e` | |
| `pnpm test:goldens:update` | rewrites the map goldens of this platform (`baseline.spec.js`) | locally |
| `pnpm test:goldens:drive:update` | writes the drive goldens (`drive-*.png`) that differ or are missing, for this platform; never the map's | locally |
| `pnpm test:perf` | timing on this machine's GPU (`gpu` project, one worker) against `tests/reference/perf/timing/<machine id>.json` | locally only |
| `pnpm test:perf:drive` | the drive's own per-frame JavaScript on this machine's GPU (`drive-timing`, one worker): under 4 ms at the 95th percentile, cabin included | locally only |
| `pnpm test:perf:software` | the same timing suite on SwiftShader, gated at 2x | locally |
| `pnpm test:perf:update` | rewrites this machine's timing baseline | locally |
| `pnpm test:perf:budgets:update` | rewrites `tests/reference/perf/budgets.json` | locally |
| `pnpm bench` | micro-benchmarks (`vitest bench`), reported, not gated | locally |

The Playwright projects (`playwright.config.js`; every one serves the production build, `pnpm build && pnpm preview`):

Every run builds the current checkout first, into `SKYLINE_DIST` (default `dist`): pointing `SKYLINE_DIST` at another folder changes where the build goes, not which code is tested. A comparison against another commit needs a checkout of that commit (run Playwright there) or your own preview server of a build of it.


| Project | Specs | Where, and notes |
|---|---|---|
| `webgl2-software` | what only a software rasterizer can say: `baseline` (the goldens, recorded on it), `softwareRenderer` (the checks written for it), `bench` (the benchmark's choice there). 12 tests | SwiftShader, 1280 x 800. locally, about 10 minutes |
| `software-full` | every map spec, as `webgl2-software` ran them until 28 November 2026 (296 tests; a boot alone takes 45 s there and a frame 2 to 5 s) | SwiftShader. On request (`pnpm test:e2e:software:full`), about 5 hours |
| `gpu-functional` | the map's functional specs (all but goldens, timing and the drive's) | this machine's GPU, WebGL2 backend. Locally |
| `drive-gpu` | every drive spec: `drive.spec.js` (motion, seeking, the reveal, an address, hiding a building, Map and back), `routes.spec.js` (each route opened cold, route switching and GPU memory), `drive-ui.spec.js` (route bar, picker, popovers, links, the phone layout), `drive-cabin.spec.js` (the cabin's depth, instruments, inputs, mirrors, rain on the glass), `drive-quality.spec.js` (the quality level held while driving), `drive-depth.spec.js` (a logarithmic depth buffer) | this machine's GPU, WebGPU backend (`drive-depth` asks for WebGL2). No goldens. Locally |
| `drive-software` | `drive.spec.js` (with its canvas goldens), `routes.spec.js`, `drive-depth.spec.js` | SwiftShader, the WebGL2 backend. Locally (about 30 minutes: 6, 17 and 7); `drive-depth` is also a job of the `ci` workflow, for when that is started by hand. See below for what is left to the GPU and why |
| `drive-timing` | `drive.perf.spec.js` (the drive's own per-frame JavaScript) | this machine's GPU, through `pnpm test:perf:drive` |
| `gpu`, `software-timing` | `perf.timing.spec.js` | only through `pnpm test:perf` and `test:perf:software` |
| `gpu-ab`, `webgpu-software` | plan 01's renderer comparisons and its software WebGPU run | see Phase 2 below |

**The GPU projects need a browser that can reach the GPU.** On macOS a browser started from a sandboxed process (an
agent's shell, for one) gets no GPU and falls back to SwiftShader without a word, and the run is then both slow and not
what it claims. The drive's projects check the backend they got (`metadata.backend` in the config,
`tests/helpers/drive.js` `expectBackend`) and fail at once if it is the wrong one.

### What to run, and when

`pnpm test:plan` answers this for the change in hand: it follows the source's own imports from the map's, Drive's and Fly's entry points, so a module only Drive reaches needs Drive's suites and one the map reaches needs every mode's. The tiers it chooses from (times on an Apple M4, 10 cores, a quiet machine, from a shell that can reach the GPU):

| Tier | Commands | About | When |
|---|---|---|---|
| Always | `pnpm test:unit` | 30 s | any change to source, data or tests |
| | `pnpm test:py` | 1.5 minutes (the first run also builds its Python environment) | Python, data and models |
| A regular run | `pnpm test:e2e:gpu` | 45 minutes | what the map reaches (most of `src/sky`, `src/weather`, `src/render`, `src/env`): the map's and Drive's functional specs on the GPU |
| | `pnpm test:flight:gpu` | 7 minutes | Fly, and what the map reaches |
| | `pnpm test:e2e` | 10 minutes | the map's goldens on SwiftShader |
| | `pnpm test:e2e:drive:software` | 70 minutes | Drive's goldens on SwiftShader: what Drive reaches, and what the map reaches |
| | `pnpm test:perf:ab`, `pnpm test:perf`, `pnpm test:perf:drive`, `pnpm test:perf:flight` | 20 minutes together, nothing else running | what the map, Drive or Fly reaches |
| On request | `pnpm test:e2e:software:full`, `pnpm test:e2e:flight`, `pnpm test:webgpu`, `pnpm test:perf:software` | 5 hours, 82, 16 and 24 minutes | how the renderer or its backend is chosen (`src/render/renderer.js`, `setupQuality.js`), a dependency's version |

Why the software matrix is on request (the owner's decision, 28 November 2026): on SwiftShader every test pays 45 s for its boot and 2 to 5 s a frame, and in the last full run every failure seen only there was a test's assumption about how fast frames arrive, not a fault in the app. What a software rasterizer alone can say (the goldens, its own checks) stays in every regular run. The GPU's Drive project runs the WebGPU backend, so it does not prove the WebGL2 fallback that `drive-software` and `software-full` draw with: that is what the on-request tier is for.

A pull request lists what ran on its head commit, and what did not and why (`CLAUDE.md`). Wall-clock limits live in the timing projects only (`perf.timing.spec.js`, `*.perf.spec.js`), which want a quiet machine; a functional spec counts what was built, drawn or asked for.

## Golden images

`tests/e2e/baseline.spec.js` renders every view of every city by day and by night, with the fountain, LED and wheel
clocks held at 47 s and storage fresh per test, and compares the page with `tests/reference/baseline/<platform>/`
within 0.1 % of pixels. `SKYLINE_GOLDEN_STRICT=1` compares every pixel (use it to check a refactor; SwiftShader
itself flickers a few pixels now and then, see the phase 0 notes).

Goldens are per platform: Chromium's text and SwiftShader's output differ between macOS and Linux. Only
`darwin` goldens are committed. Where none exists for the running platform, the spec still renders each scene and
fails on page or console errors, but compares nothing, and says so in an annotation. **A run on Linux therefore has no
golden coverage until Linux goldens are committed.** To make them:

- in GitHub: run the `ci` workflow by hand with "Generate Linux golden images" ticked, download the `linux-goldens`
  artifact and commit it under `tests/reference/baseline/linux/`; or
- locally, in the Playwright image that matches `@playwright/test` (1.65.1):
  `docker run --rm -v "$PWD":/w -w /w mcr.microsoft.com/playwright:v1.65.1-noble sh -c "corepack enable && pnpm install --frozen-lockfile && pnpm test:goldens:update"`

The goldens are full-page, so they include the controls. Phase 1 added `#sky-toggle` under `#night`; the ten goldens
were regenerated for it after checking, pixel by pixel against the phase 0 images, that only the tools column differs.
Do the same whenever a control is added: regenerate on purpose, and confirm where the differing pixels are.
Page screenshots apply `tests/reference/screenshot.css`, which hides what was added to the map's default state after
the goldens were made (the Map/Drive switch, the data credit in the corner label).

`pnpm test:goldens:update` rewrites the goldens of the platform it runs on. Do it only when a change is meant to
change the picture, and say so in the commit.

### Drive goldens

`tests/e2e/drive.spec.js` compares the canvas only (no DOM) at five places on route `i15n` (`drive-km5`, `drive-km33`,
`drive-reveal`, `drive-km62`, `drive-km62-day`) within 0.2 % of pixels, in the same folder and under the same
per-platform rule as the map's, and only in `drive-software` (on the GPU the same steps run and compare nothing).
`pnpm test:goldens:drive:update` writes them; it never touches the map's. Plan 01's renderer keeps no drawing buffer, so
a capture draws the frame once more and reads it in the same task (`window.__skyline.capture`).

**SwiftShader and the drive.** On plan 01's renderer SwiftShader runs the WebGL2 backend with reversed depth (its
ANGLE offers `EXT_clip_control`). On a quiet Apple M4 a settled drive frame takes about 5 s in the clean view and 13 s in
the cabin (a paused cabin frame draws all three mirrors), the first frames 25 to 30 s while programs compile, and
entering Drive about a minute. So `drive-software` takes what needs SwiftShader: the goldens (`drive.spec.js`), the
state checks of every route (`routes.spec.js`), and the logarithmic depth buffer (`drive-depth.spec.js`, about 7 minutes).
The controls (`drive-ui.spec.js`: state and DOM only, dozens of settled frames), the cabin (`drive-cabin.spec.js`: cabin
frames, three captures per check) and the quality hold (`drive-quality.spec.js`: the governor acts only on frames under
250 ms apart) run on the GPU only. Run `drive-software` on a quiet machine: with other software renderers busy on every
core the drive's frames slow several times over.

**A logarithmic depth buffer** is what three falls back to on WebGL2 without `EXT_clip_control`. No machine here lacks
it, so `drive-depth.spec.js` hides the extension in an init script and compares the same places with reversed depth on
the same backend: within 0.1 % of the frame, the upper half (the distance) included, with the cabin neither leaking the
world nor clipped by its 0.1 m near plane.

## Performance (plan 01, section 8.7)

Two tiers.

- **Deterministic** (`tests/e2e/perf.budgets.spec.js`, locally), against `tests/reference/perf/budgets.json`:
  gzipped JS and CSS from `vite build` (total and per chunk), bytes each city downloads before it is ready and in
  all, `renderer.info` counts per scene, and render on demand (a scene held still renders no frame in 5 s; with
  the show clocks running it renders only if something animates in view, at most 30 frames a second). Counts must
  match exactly; sizes may grow 3 %. A change that moves them updates the file in the same commit:
  `pnpm test:perf:budgets:update`.
- **Timing** (`tests/e2e/perf.timing.spec.js`), against a per-machine baseline whose id is the GPU's renderer
  string and the core count (nothing personal): frame time (median and 95th percentile of 120 frames, GPU time from
  timer queries where the browser has them), time to ready, and edit-to-frame latency for hide, undo, move and a
  cutoff rebuild. A scene fails if its median is more than 15 % slower or its 95th percentile more than 25 % on three
  attempts in a row (single-sample timings get one 60 Hz frame of slack, time to ready 100 ms), and the run fails if
  all scenes together are more than 10 % slower; on a software rasterizer only at 2x. A machine with
  no baseline records one and passes. `pnpm test:perf:update` rewrites this machine's baseline. Run it on a quiet
  machine: other GPU or CPU load moves these numbers by more than the gates.

`window.__skyline.perf` is the hook behind both: `renderFrames(n)`, `info()`, `frames()`, `gpu()`.

## Phase 1 (plan 01): the clock, the sky and the journeys

| Spec | What |
|---|---|
| `tests/unit/sim/clock.test.js`, `timeline.test.js` | `SimClock` and `Timeline` against sections 11.2 and 11.3 |
| `tests/unit/sky/ephemeris.test.js` | the ephemeris against the committed JPL Horizons and Naval Observatory fixtures (`tests/fixtures/`, recorded by `scripts/fetch_test_fixtures.py`; no test touches the network) |
| `tests/unit/env/environment.test.js` | every `EnvState` key and type, the stubs, the pinned and clock states |
| `tests/unit/render/frameLoop.test.js` | the four tiers on a fake scheduler |
| `tests/e2e/skyState.spec.js` | the two states in the app, `?t=` |
| `tests/e2e/skyLight.spec.js` | key light against the ephemeris, shadow redraws per 0.1 degree, the dusk scrub, the Moon's phase on screen, the classic afternoon and the reference night against the goldens (slow on SwiftShader: up to 30 minutes for the dusk scrub on a busy machine) |
| `tests/e2e/skyPopover.spec.js`, `transport.spec.js` | `#sky` and the transport bar by real input |

`perf.budgets.spec.js` also counts the frame loop's tiers in the app (paused: no frame; 1x: two a second), and
`perf.timing.spec.js` times a scrub of the time of day (CPU per step, frame rate against the scene's own).

## Data pipelines (plan 01, phase 4 data; plan 02's pipeline)

All Python tests are in `tests/python/` with one dependency list (`tests/python/requirements.txt`) and one command,
`pnpm test:py`. Plan 02's drive pipeline tests joined plan 01's there from `tests/data/`; they hold the
JavaScript twins to the Python ones on shared fixtures (`tests/fixtures/`, `tests/unit/*/fixtures/`), check every
route's built data against the drawn ground (`test_ground.py`, with its exceptions in `ground_known.json`, empty), and
read the committed outputs under `public/data/`.

`pnpm test:py` reads the committed outputs of `scripts/build_stars.py`, `build_sky_textures.py` and
`build_lights.py` and checks them against their sidecars and known sky and street facts. `build_nightlights.py` is
tested on small synthetic VNP46A4 tiles written by the test itself; `tests/unit/sky/nightlights.test.js` checks the
real Las Vegas grid against its landmarks once `public/data/lv/nightlights.json` exists, and skips until then.

## Phase 2 (plan 01): the renderer

| Command / spec | What |
|---|---|
| `pnpm test:perf:ab` (`perf.ab.spec.js`, project `gpu-ab`) | The classic renderer (`?renderer=legacy`) and the new one in the same run, interleaved (A B, B A, six pairs of 60 frames per scene), as throughput on this machine's GPU; prints the median per-pair ratio per scene and their geometric mean, and fails above `SKYLINE_AB_GATE` (default 1.15, the ship gate). `SKYLINE_AB_B='backend=webgpu'` times the WebGPU backend. Throughput, not timer queries: on ANGLE Metal a frame timed alone follows the GPU's clock (see `docs/plans/notes/01-phase2-spike.md`) |
| `pnpm test:webgpu` (project `webgpu-software`) | `renderer`, `hooks` and `webgpu` specs on Chromium's software WebGPU adapter, the app forced to `?backend=webgpu`. In the `ci` workflow (started by hand) as a job that does not block a merge yet (decision 6) |
| `pnpm test:bench` (`bench.spec.js` on `gpu-ab`) | `?bench=1` on both backends; `SKYLINE_BENCH_UPDATE=1` records `tests/reference/bench/<machine id>.json`. The software suite runs it for two seconds |
| `renderer.spec.js` | boot, hide, undo and a captured frame on each renderer and backend (T2.1) |
| `buildingMaterial.spec.js`, `parity.spec.js`, `attractions.spec.js` | the new renderer at the classic display (`?display=classic`: ACES, exposure 1, no bloom) against the classic renderer in the same run: buildings within 3 %, the ten scenes within 2 % (and against the T0.2 goldens), the fountain within 5 %; the show paused renders nothing; an instant shows the same jets after a scrub (T2.2, T2.3, T2.11) |
| `pipeline.spec.js` | the pipeline at the classic display matches the direct render within 1 %; `probe()` within 2 % of known emission; stages; a sunlit roof at noon 20,000 to 35,000 cd/m², a lit window at night 30 to 90 (T2.4, T2.5) |
| `exposure.spec.js` | a noon-midnight-noon scrub without jumps, seeks within 0.3 EV, idle once settled (T2.6); the pan-settling time is in `perf.timing.spec.js` |
| `displaySettings.spec.js` | Quality, Exposure and Reduce flashes in `#settings` by real input (T2.7) |
| `landmarkChecker.spec.js` | the skill's own `check` (integration v7) for the Strat, the High Roller and the fountain, with Playwright's Chromium (T2.9) |
| `webgpu.spec.js` | the WebGPU and WebGL2 backends agree within 4 % on two scenes |

The timing tier (`pnpm test:perf`) runs the new renderer on its WebGL2 backend (`?backend=webgl`), the backend the
ship gate is defined on, so its machine id stays the one recorded in phase 0. Since phase 2 its frame time is
throughput (20 batches of 12 frames submitted back to back; median and 95th percentile over the batches), not
per-frame timer queries: on ANGLE Metal those follow the GPU's clock, and on the new renderer they read about four
times its throughput. The baseline was re-recorded for the new renderer on 22 November 2026.

Changes under `src/render`, `src/sky`, `src/weather` or the materials need a local report from a real GPU in
`tests/reference/reports/` until the `webgpu-software` job is required (decision 6).

## Phase 5 (plan 01): weather data

| Spec | What |
|---|---|
| `tests/unit/weather/*.test.js` | the sample and its validator (fuzzed), presets, overrides, interpolation; the normalizers on the recorded days of section 8.2; `derive.js` (fusion of every recorded day, the medium, `setAtmosphereFromWeather`); the client service with the real handler behind a fake fetch; the chip's wording |
| `tests/unit/api/*.test.js` | `/api/weather`: cache headers, partial responses, the upstream-failure matrix, the User-Agent, hostile input (no request value reaches an upstream URL); the `pnpm dev` middleware |
| `tests/unit/env/weather.test.js` | the weather in `env.state` in the clock state only; `state.medium` |
| `tests/python/test_aerosol_climatology.py` | the monthly aerosol climatology, and Las Vegas' against AERONET |
| `tests/e2e/weather.spec.js` | nothing weather-related at boot; each link of the fallback chain; the preset within two seconds with the network blocked; scrubbing across midnight UTC and a month's end |
| `tests/e2e/weatherRows.spec.js` | the `#sky` weather rows by real input: 14 July 1975, each preset, each slider and "follow data", the credits, the fit at 1280 × 800 and 700 px in both themes |
| `tests/live/weatherContract.test.js` | **not part of `pnpm test`**: the real upstreams, and the deployed function when `SKYLINE_DEPLOY_URL` is set (`pnpm test:live`; daily in `.github/workflows/live.yml`, which opens an issue on failure) |

The weather fixtures (`tests/fixtures/weather/<city>-<day>.rec-<date>.json`) are recorded by
`uv run scripts/fetch_weather_fixtures.py all`. The first set was recorded on 22 November 2026, before Open-Meteo
retires the HRRR and NAM models at the end of November; decision 11 of plan 01 asks for a recording on or after
1 December 2026. Re-record then, delete the older files, and re-run `pnpm test:unit`. No test asserts a value that only
HRRR or NAM provide: values from the historical forecast are read from the fixture itself.

`tests/helpers/app.js`'s `boot()` blocks every weather request unless a spec routes them itself
(`tests/helpers/weatherRoutes.js` answers `/api/weather` with the real handler over the fixtures).
## Manual GPU scripts (`tests/manual/`)

Not part of any suite: they render on this machine's GPU (about a second a frame) for measuring the drive's light and
looking at frames while building. Each serves from a running server (`pnpm exec vite --port <port> --strictPort`, or the
production build with `pnpm preview`), takes an output directory outside the repository where it writes one, and gives
its usage in its header. All of them pin the quality level before entering Drive: a level change on the WebGPU backend
currently breaks every later frame (plan 01's shadow map is destroyed while bound). The probes print one line per
quantity with PASS or FAIL, and their exit code is the verdict; run each on the WebGPU backend and once on the WebGL2
one (`--backend webgl`).

| Script | For |
|---|---|
| `lights-probe.mjs` | the street lamps' pools and sprites, the low and high beam on the road and the guide signs' retroreflection, in cd/m² against the plan's pure functions (section 8.3) |
| `screens-luminance.mjs` | the digital and floodlit billboard faces, the Sphere's light on a card (shown, hidden, moved) and the flash rate |
| `rain-probe.mjs` | the wet road against its rules (dry: nothing added; heavy rain: the asphalt against `wetMirror.js`) |
| `traffic-probe.mjs` | a tail lamp's light at the eye, the pool under an oncoming head lamp, a lane ribbon at 6 km |
| `traffic-determinism.mjs` | a play and a seek to the same instant place the same vehicles |
| `night-display.mjs` | the night look as displayed (the driver's adaptation, decision 13): the road in the beams and under lamps, lit windows, the Sphere, a board, in stops from mid-grey |
| `cabin-dash-sun.mjs` | the dashboard under a midday Sun ahead: its displayed luminance against the road's (at most half), with two controls |
| `drive-shots.mjs` | frames of the drive at chosen routes, places, times, views and rain; the model for the others |
| `cabin-shots.mjs`, `rain-shots.mjs`, `screens-shots.mjs` | frames of the cabin (mirrors, windshield, rain on the glass), of the weather, and of the screens and billboards |
| `traffic-smoke.mjs` | the traffic and valley parts' stats and a frame at a place and time |
| `corridor-budget.mjs`, `cabin-check.mjs`, `vehicles-load.mjs` | in Node, no browser: the corridor's meshing budget over the real terrain; the cabin and vehicle GLBs checked against their sidecars |


## Phase 3 (plan 01): atmosphere and light

| Spec | What |
|---|---|
| `tests/unit/sky/groundMap.test.js` | the ground's fine night-emission map (`src/sky/groundMap.js`): each 500 m cell keeps the grid's total with and without lamps and a photo, the street lamps' light on the lamps, paving lit over roofs, the map's box on the city's light |
| `tests/unit/sky/atmosphere.test.js` | the medium and the CPU reference (`src/sky/atmosphere/cpu.js`): Rayleigh optical depth, the analytic integral, air mass at the horizon, the Sun above the atmosphere, Green's zenith extinction, transmittance's symmetry, each city's clear air, the CPU sky against Bruneton's tables, light at the ground (T3.1, T3.5) |
| `tests/unit/sky/twilight.test.js` | horizontal illuminance from +5 to -18 degrees against `tests/reference/twilight.json`; section 7.4.1's twilight correction fails it and was deleted (T3.8) |
| `tests/unit/sky/naturalSky.test.js` | the moonless zenith (21.6 to 22.0 mag/arcsec2) and the full Moon's against Krisciunas and Schaefer (T3.7) |
| `tests/unit/env/switchOn.test.js` | street lights, signs and windows through dusk, the hour-of-night occupancy (T3.9) |
| `tests/e2e/atmosphereLuts.spec.js` | the GPU tables against the CPU at 200 texels; rebuilt only when the medium changes; no shader for a new aerosol (T3.2) |
| `tests/e2e/sky.spec.js` | the sky against Bruneton's tables at six Sun altitudes, the Moon's orientation and bright limb, Venus in civil twilight, the sky-view tables' rebuild rules (T3.3) |
| `tests/e2e/aerialPerspective.spec.js` | Koschmieder contrast, the horizon's dip from 10,668 m, the volume's rebuild rules (T3.4) |
| `tests/e2e/atmosphereValidation.spec.js` | section 8.2's rows in the running app; the list of where every row is tested (T3.8) |
| `tests/e2e/dusk.spec.js` | windows through dusk, the sky glass reflects (T3.9); near-white at +2° beside the Sun and at it (the phase 3 review) |

The oracle (`tests/helpers/bruneton.js`) reads Bruneton's precomputed tables that `@takram/three-atmosphere` ships (a
dev dependency) and samples them with a port of his runtime lookups. Tools in `tools/atmosphere/`: `compare-oracle.mjs`
(CPU against the oracle), `bakeoff.*` (T3.0's harness), `twilight.mjs`, `prior-scan.mjs` (the exposure prior through
a dusk), `shot.mjs` (one frame on the GPU), `altitudes.mjs` and `altsheet.py` (contact sheets at three heights),
`photoboard.mjs` (section 8.4's boards; the photographs in `tests/reference/photos/photos.json` are not sourced yet),
`meter-offsets.mjs` (Camera mode's settled meter against the exposure prior and against the level grey card, five views
by eight azimuths at eight lights; `offsets.json` is the phase 3 review's run, each row with both offsets).

These specs compare no golden picture: run them on the GPU (`--project=gpu-functional`). `playwright.gpu-dev.config.js`
runs any spec on the GPU against a build already served on 4933, for iterating.

### Clouds (plan 01, phase 6)

| File | What it checks |
|---|---|
| `tests/unit/weather/cloudField.test.js` | the cloud field (T6.1): the maps tile and hold half-float values; realized cover within 0.05 of the request for every genus at eight covers; the column model's fit; a vertical ray's optical depth against its column; advection exact for a turning wind, the same field after any scrub path, continuous across an hourly boundary; storm cells deterministic, as many alive as asked, drifting |
| `tests/unit/weather/cloudLight.test.js` | the light under cloud layers (T6.2): overcast at noon 5 to 25 klx with no direct Sun; cumulus and cirrus let most of the beam through |
| `tests/e2e/clouds.spec.js` | clear means free (no chunk, program or texture); overcast noon (5 to 25 klx, no Sun disc); the cloud shadow's share against the cover and the GPU map against the CPU field; night overcast over the Strip against the clear zenith, falling off outward, dark at lights-out (T6.5); `env.at()` inside a deck and a descent through it (T6.6); nothing drawn while paused; two scrub paths, the same clouds; pictures from below, the side, above and 10,668 m (compared where a golden exists; new in phase 6, recorded at the merge) |

Run on the GPU (`--project=gpu-functional`); the probes use the WebGL2 backend (`pipeline.probe` reads zero on the
WebGPU backend in this harness). Tools in `tools/clouds/`: `cost.mjs` (GPU time per frame clear and under each preset,
the lower envelope of 200 frames a weather, for each backend and level), `firstframe.mjs` (every frame's interval while
the first cloud loads, compiles and fades in), `ab-base.mjs` (two builds, interleaved, on the ten clear scenes: frame
time, or with `--boot` the first frame).

## Phase 4 (plan 01): the honest night

| Spec / tool | What |
|---|---|
| `tests/unit/sky/visibility.test.js` | the limiting magnitude at 16.7, 18, 20 and 22 mag/arcsec² (Schaefer's fit within 0.02, Crumey within 0.3), the glare term, the 0.8-magnitude fade, Bortle's table, the Milky Way criterion (T4.2) |
| `tests/unit/sky/stars.test.js` | `stars.bin` (10-byte octahedral records) against SIMBAD; Sirius, Vega and Betelgeuse within 0.02° of astronomy-engine's `DefineStar` at three dates; a sprite's pixels deliver its flux within 2 %; twinkle's variance near the horizon over five times the zenith's (T4.1, T4.10) |
| `tests/unit/sky/skyglow.test.js` | the sky-glow model (`src/sky/skyglow.cpu.js`): emission conserved, linearity (0.1 %), the Barnes-Hut gather against a brute-force sum (3 %), curvature, emitters added and removed without residue, the tables against the march, the volume against the direct sums at five places (T4.6) |
| `tests/unit/sky/glowToast.test.js` | the toast's wording at 2.4 %, 0.6 % and 0.04 % (decision 8, T4.8) |
| `tests/python/test_calibrate_skyglow.py` | `scripts/calibrate_skyglow.py`'s medium, emission, direct sums and tower sums against the app's (`tests/fixtures/skyglow-twin.json`, written by `node tools/skyglow-twin.mjs`); the committed report's residuals (T4.7) |
| `tests/python/test_nightlights.py` | also the labelled stand-in grid: its layout, its street-lamp share, the region grid keeping the metro grid's light |
| `tests/e2e/night.spec.js` | in the app (GPU project): stars and the limit on the Strip (under its measured sky: the stand-in's 0.33 mag excess there taken out, the raw count annotated) and with the lights out, the slider by real input (no volume rebuilt, no shader compiled), reload back to Real; Salt Lake City's own night; the dome's GPU luminance against the CPU twin at five places; hiding every tower against the CPU's prediction; the dome from 30 km and from 10,668 m; the ground's emission per cell from the aerial view; the registry's conservation, hide and move; the Milky Way's contrast on the Strip and in the dark and the galactic centre's place in July; the Luxor beam seen, hidden and moved; the toast's wording; the twinkle switch in `#sky` and its reduced-motion rule |
| `tools/night-probe.mjs <baseUrl> <query> "<js>"` | boots a city on the GPU, runs code against `window.__skyline` and prints what it returns (`__nightMean(s)` gives a capture's mean luma on the night-look crop) |
| `tools/skyglow-bench.mjs <city> [n] [levels]` | times the sky-glow model in Node (emission, volume, tables) and prints the artificial zenith at the Strip and 1.6 to 40 km out |
| `tools/stability/threesheet.py <base dir> <after dir> <out.png>` | classic, before and after side by side from two `night.mjs` runs, with each scene's mean luma against the classic one |

`window.__skyline.night.ready()` resolves once the city's lights, the sky glow's tables (they come from a worker) and the
stars are in; `tests/helpers/app.js`'s `stage()` waits for it, and so do `tools/stability/night.mjs` and
`tools/atmosphere/meter-offsets.mjs` (`ALTS=night` runs that tool for the night alone).

The sky-glow calibration is rerun with `uv run scripts/calibrate_skyglow.py lv` and `uv run scripts/calibrate_skyglow.py slc --from lv`;
the towers' light it includes is exported from the app to `data/derived/<city>/emitters.json` (see the phase 4 outcome in
plan 01). On the labelled stand-in grid (`public/data/<city>/nightlights.json` `source: "stand-in"`) every fitted constant is
provisional.
