# Plan 01 — Sun, Moon, stars, sky and weather

Status: plan only, no code. Written 10 November 2026 against the working tree as it stood at 00:35 that night: `HEAD` at `c725477` plus uncommitted work up to integration v5 of the landmark skill (`src/attractions.js`, `src/fountain.js`). The tree was still changing; section 3 says exactly what was read. This is the foundation plan: the drive plan and the window-seat plan take all their light, time and weather from the interfaces in section 11.

How to read it: sections 1–4 say what will be built and what the user sees; 5–7 say how; 8–9 say how it is proven and what it may cost; 10 is the work, phase by phase; 11 is the contract with the other two plans; 12–13 are risks, licences and sources. Claims about three.js were checked in the installed r187 source; claims about data services were checked by calling them; anything not checked is marked as such in section 13.

Revised 21 November 2026 after review: the decisions below were applied in place, and phase 0 was implemented the same day (section 10, "Phase 0 outcome"). Phases 1 and 2 followed on 22 and 23 November (their outcomes in section 10); phase 2's corrections to the text are marked "corrected in phase 2" or "as built in phase 2" where they apply.

## Decisions after review (21 November 2026)

Made during the review of 21 November. The owner asked for sensible assumptions rather than a question on each point, so these are the reviewing session's choices under that instruction, not decisions the owner made one by one; any of them can be reversed. They override anything below that conflicts with them; the sections each one names have been edited to match. Section 2.3's decisions of 10 November stand.

1. **Naming.** The future renderer-migration integration of the landmark skill is **v7**. Integration v6 already exists: the four integration files (`src/night.js`, `customModels.js`, `attractions.js`, `fountain.js`) and `skyline_tool.py` (`INTEGRATION = 6`) were at v6 by 21 November. Every "integration v6" in this plan that meant the WebGPU/TSL port now reads v7 (D2, A6, 3.3, 5.6, 7.12, T2.9 to T2.11, R2, Q1).
2. **Skill ownership (Q1, resolved).** The repo owns the four integration files. The skill lives in the repo (`.claude/skills/blender-landmark-model/` and `blender-landmark-refine/`; there is no copy in `~/.claude/skills/`), and its copies under `assets/skyline/` are updated in the same commit whenever those files change. T2.10 is no longer "outside the repo".
3. **Interface (4.2, 4.3, 4.5).** New controls follow the map-style interface that replaced the side panel (commit 27915a0) and reuse only what exists: `.pop` popovers, the `#tools` column and its grouped-button pattern (`.zoom`), the `.field`, `.row`, `.seg` and `.check` rows, the theme tokens in `:root` and `[data-theme="dark"]`, the `#i-…` icon sprite, `#dock` for transient messages, and the existing `@media (max-width: 720px)` rules. No new visual language.
   - `#night` stays a one-click day/night button. Grouped directly under it, like the two `.zoom` buttons, a new `#sky-toggle` (a clock icon added to the sprite, `aria-expanded`, `aria-controls="sky"`) opens `#sky`, a `<form class="pop">` placed like `#settings`. Only one of `#settings`, `#sky` and `#city-menu` is open at a time, with `#settings`'s dismissal rules.
   - Phase 1 puts in `#sky`: play/pause, a readout in the city's local time with its zone abbreviation, and Now; a 24-hour range scrubber whose track is shaded by twilight phase, with sunrise and sunset ticks; quick jumps Sunrise, Noon, Sunset and Night as a segmented row; a date input and a speed choice. Phase 4 adds the City lights slider and the sky-brightness readout, phase 5 the weather chip, source and presets, all as rows of the same popover. Quality, exposure and "Reduce flashes" (phase 2) go into `#settings` under a divider.
   - Two states. **Pinned** (the default): pinned day and pinned night are exactly today's two looks, `#night` switches between them, and `settings.night` stays a persisted boolean, so the landmark checker and the screenshots are unaffected. **Clock**: any time control in `#sky`, or a `?t=` link, enters it; Sun and Moon come from the ephemeris, `settings.night` reads as "Sun more than 6° below the horizon" and is not persisted, `#night` shows the icon for the current Sun, and clicking it returns to the opposite pinned look. From phase 3, when the legacy sky is deleted, the pinned looks become frozen environment states (day: `sunAzAlt [245, 32]`, clear; night: the reference night of 5.6).
   - The transport bar (4.3) is the last child of `#dock`, styled like `#changes`, hidden outside journeys. In explore mode the `T` key toggles `#sky`.
4. **Opening view (Q3, resolved).** The app keeps opening on today's daylight look; real time is one click away (Now). Revisit the default after phase 4 ships the honest night.
5. **Weather cache (6.3).** A response in which any source failed is cached briefly (`s-maxage=300, stale-while-revalidate=3600`) whatever the month's age, and carries `meta.partial: true`. Only complete responses for closed months get the year-long cache.
6. **WebGPU test coverage (8.1, T0.1, T2.0).** T2.0 tries a third Playwright project, `webgpu-software`, on Chromium's software WebGPU adapter with the app forced to `?backend=webgpu`; its browser flags are established by that spike, not assumed here. If it is reliable in CI it becomes a required job from phase 2. If not, a local run on a real GPU, with its report committed, is required before merging any change under `src/render`, `src/sky`, `src/weather` or the materials.
7. **If the T2.0 spike says no (7.1, T2.0, R1).** Phases 0, 1 and 5 stand. The app stays on `WebGLRenderer`; phases 3 and 4 are built on `@takram/three-atmosphere`'s WebGL path with pmndrs `postprocessing`, behind the same `env` and `createAtmosphere` contracts; WebGPU-only features are dropped; clouds are re-planned; the spike is re-run on each new three release. This is the named **WebGL fallback**, and it gets its own planning pass if triggered. The two speed gates: frame time within **25 %** of the classic renderer at the spike (unoptimised), and within **15 %** to ship phase 2.
8. **Toast precision (4.4, T4.8).** The hide-a-building toast never shows more than one significant figure and says "about". Under 1 % it says "less than 1 %"; under 0.1 %, "no measurable change". The reason: calibration constrains the city's total emission, not one building's share of it.
9. **Street-lamp data.** The inventory ingest (plan 02, task D5.3, without its VIIRS fit stage) is pulled forward as a shared data task, **T4.0** in this plan, before T4.5 and T4.7. It writes `lamp-cells.bin`. Plan 02 points to it at D5.3.
10. **Checkpoints (R7).** One phase per branch and pull request. Review checkpoints at the end of phase 1 and at the end of phase 4.
11. **Small fixes.** T3.0 is size M (up to three days). Weather fixtures are recorded on or after 1 December 2026, with the recording date in the file name, because Open-Meteo retires HRRR and NAM at the end of November. (Phase 5 recorded a first set on 22 November on the owner's instruction; it must be recorded again after 1 December.)
12. **Performance tests.** Section 8.7 is rewritten and phase 0 gains T0.8, a performance suite with a deterministic tier (CI) and a timing tier (a real GPU, locally). Section 9's budgets become the suite's budget file as they are measured, and every later task whose acceptance line gives a time or a size gets a test in this suite.
13. **Resolved items.** A5 (the tree is committed), R10 (Node 24.10 is installed), and Salt Lake City is a first-class city: baselines and tests cover both cities from phase 0, and T8.2 shrinks to running the sky data pipelines for `slc`.
14. **Exposure follows the light, not the view (23 November 2026, the stability pass after phase 2).** In the default exposure mode the brightness depends on the light, not on where the camera looks. Eye mode exposes at the prior alone, `exposureFor(priorEv, 'eye', compensation)`: no meter pass is drawn and nothing is read back; the exposure changes only when the light changes (the clock, a pinned look, the night setting, the compensation), continuously while scrubbing or playing and at once on a seek; a camera move, a view button, a glide or an edit never changes it and never asks for frames. Camera mode keeps the metered automatic exposure of section 7.2 for people who choose it (its hint in `#settings` says the brightness then follows the view); the meter exists only while that mode is on. The reason: measured on the shipped look, a frame drawn just after a camera move was 0.79 to 2.05 times as bright as the same view once settled, and a still view kept creeping for seconds. Section 7.2 and T2.6 are read with this decision; T2.6's "a seek lands within 0.3 EV" holds in Eye mode by construction.

15. **T3.0, the bake-off (23 November 2026, phase 3): in-house.** The prototype sky-view table is within 3.3 to 3.7 % (median) of Bruneton's precomputed tables at Sun altitudes of 2° and above, and rebuilding the tables with a new aerosol every frame creates no shader; takram's Bruneton precomputation takes 620 to 716 ms per change. Section 7.4's plan stands. Record: `docs/plans/notes/01-phase3-bakeoff.md`.
16. **The classic renderer keeps the legacy sky (phase 3, the orchestrator's decision).** `?renderer=legacy` stays as the fallback and the yardstick. T3.4's "delete `src/sky/legacySky.js`" means: the new renderer stops using it (no dome, no `scene.fog`, no hemisphere light there), and the file moves into the classic renderer's path (`src/render/legacy/`) so that only that chunk carries it.

17. **Brightness follows the light, not the view (phase 3, the orchestrator's decision; decision 14 stands).** In Eye mode, the default, the exposure is a function of the light only, and its prior now comes from the atmosphere's CPU reference: the key body's illuminance at the ground through the atmosphere and the sky's horizontal illuminance (`src/sky/lighting.js` `createSkyLight`), with the interim city terms of `src/render/photometry.js`. A camera move never changes the exposure and never asks for frames beyond the one it draws. Camera mode keeps its meter.
18. **There is always a medium (phase 3, the orchestrator's decision).** Each city has a named clear-air medium (`src/sky/atmosphere/params.js` `CLEAR_AIR`: Las Vegas τ = 0.06 over a 2.5 km layer, Ångström 1.0; Salt Lake City τ = 0.08 over 1.8 km, Ångström 1.2; g 0.76, albedo 0.93; from section 7.5 and the monthly climatology in `public/data/<city>/aerosol.json`), used whenever no weather applies: the pinned day and night, the tests, the landmark checker, and the clock state until weather loads.
19. **Night still reads as night (phase 3, the orchestrator's decision).** The city's own light stays on phase 2's interim numbers until phase 4. Because a city's night sky is not black and phase 4's sky glow does not exist yet, an interim city glow is drawn in the sky and the haze (0.022 cd/m² at Las Vegas' zenith, 16.7 mag/arcsec² as measured a mile from the Strip; 0.009 in Salt Lake City; twenty times that at the horizon; times the street lights' switch-on, the lights-out factor and the camera's nearness to the city). `tests/e2e/nightLook.spec.js` keeps comparing the shipped night with the classic renderer's.
20. **Far out (phase 3, the orchestrator's decision).** `tests/e2e/farOut.spec.js` checks from the edges of the camera limits that the sky has no wedge and that only ground or haze shows below the horizon. The atmosphere's sky is drawn behind everything at infinity (no wedge can occur), and its virtual ground fills below the horizon; the apron stays where the virtual ground does not cover the same views (see T3.4's outcome).
21. **Seams with the shadows delegate (phase 3, the orchestrator's decision).** T3.6 is built on its own branch and owns `src/render/shadows.js`, `shadowCompat.js`, the `shadows` part of `quality.js`, `tests/e2e/shadows.spec.js` and the line of `src/env/nodes.js` that defines `terrainShadow`. The atmosphere's branch owns `src/sky/`, `src/render/pipeline.js`, `look.js`, `exposure.js`, `photometry.js`, `src/render/materials/`, `src/env/` but for that line, and `package.json`. The key light stays the one `DirectionalLight` at `sky.sun` (since phase 3 a `KeyLight` subclass with its own light node); the atmosphere decides which body it is, its direction, strength and cross-fade, and publishes them in `env.state.key`; the cascades hang on its `shadow`. `env.nodes.terrainShadow(posWorld)` is called in the key light's node and in the froxel march.
22. **Speed is a gate, measured, not assumed (phase 3, the orchestrator's decision).** After phase 3: `pnpm test:perf:ab` at most 1.15 overall and no scene above 1.25 on the WebGL2 backend; the WebGPU backend overall no slower than the classic renderer; the first frame within 600 ms of the classic one on both backends (`tools/stability/boot-ab.mjs`); the tables rebuilt only when what they depend on changes; with the clock paused and the camera still, nothing is drawn. Measured after T3.2 to T3.5 and at the end, each timing beside the machine's load.
23. **Software rendering must not get much slower (phase 3, the orchestrator's decision).** On SwiftShader (CI and the e2e suite) one 1280 × 800 frame takes about 3 s on a quiet machine. Specs that do not compare pictures use a small viewport and few frames; table builds do not run every frame there either.

24. **The exposure prior predicts what a level view holds (25 November 2026, the review of phase 3; decisions 14 and 17 stand).** The level 20 % grey card under-read a low Sun's scene: Camera mode's settled meter stood 1.7 to 2.5 EV above it from 10° to −9° (0.4 at 60°; the table is in the phase 3 review below), so Eye mode opened up and the dusk washed out. The prior (`src/render/photometry.js` `viewPriorEv100`) is now a mix of four terms, all from the light alone and computed only when the light changes: the level card, an upright card averaged over azimuth, the sky 2°, 5° and 9° above the horizon averaged over eight azimuths from the atmosphere's CPU reference (`createSkyLight`'s `skyHorizonCdM2`, about 1 ms a change), and the city's own light; weights 1.285, 0.384, 0.159 and 0.589, fitted to the meter's table. Eye mode's key (`src/render/exposure.js` `VIEW_EYE`) is a set of knots, each with its reason in the code: the night's exposure carried over, held through the end of twilight, the fitted curve from −3° up, the day's 0.18 from a 10° Sun, a gentle roll-off above a 30° Sun, and a 0.822 EV shift; the day and the night are exposed as before (within 0.12 and 0.014 EV). Camera mode's meter is unchanged; it starts from and is clamped around the new prior, so its seeks land nearer (the revisit check of `tests/e2e/exposure.spec.js` now passes). The classic renderer keeps the level card and its curve (`LEGACY_EYE`).

25. **The joined phase 3: one key light, its shadows, its terrain shadow once (25 November 2026, the join of the atmosphere and the shadows).** The cascades hang on the one key light (`sun.shadow.shadowNode`, a `CascadeShadowNode`), and the key light's own node (`src/sky/atmosphere/lightNode.js`) takes the light colour three gives it, which carries that shadow, whichever body is the key. The far terrain shadow is multiplied in once, in the key light's node, so it reaches every lit surface, those that receive no shadow map too (Drive's road and roadside, the wide terrain, the apron); the cascades' node leaves it out (`shadowOptions.terrainInKeyShadow = false`, set by the look); the haze's march samples it on its own. With no key light (a moonless night, the gap between the Sun and the Moon) the cascades close and the key light's node computes nothing. The 4-tap tent filter on High and Ultra while the Sun is the key; one hardware-filtered tap on Low, on a software rasterizer and for the Moon. The sky dome is drawn after everything opaque, depth-tested near the far plane, so the sky is shaded only where it shows.
26. **Fly's exposure terms feed the view prior (25 November 2026, the merge of Fly mode, plan 03, into the joined phase 3).** While a journey is attached, Fly replaces the prior's terms (`look.setPriorTerms`, `src/flight/exposure.js` `flightPriorTerms`: the lamps' light at the aircraft through the glass, the 0.25 lux adaptation floor, the lit-terrain guard on the key, a share of plan 01's city terms near the ground). Under the atmosphere those terms now go through the view prior of decision 24 with the atmosphere's own sky term (`viewPriorEv100`, Eye mode's `VIEW_EYE`); under the classic sky they go through the level card and `LEGACY_EYE` as on Fly's branch; without `setPriorTerms` nothing changes. The sky term rides with the terms (`look.current.priorTerms.skyHorizonCdM2`), so what reads them computes with the prior that set the exposure: the cabin's dusk guard (`src/flight/cabin/cabin.js` `guardEv`) takes back what the guard took from the view prior, not from the level card. Fly's city light (`cityLightLux`) lights the scene while flying under both skies. Measured with Fly's own specs on the merged head (`tests/e2e/flight/exposure.gpu.spec.js`, both backends): the night cruise at k 0.244 (inside 0.181 to 0.362), 60 s out on the night arrival k 0.0714 with 0.77 % of the lower frame clipped (limit 2 %), the orbit at k 0.0318, the map's own prior back exactly after. No constant of Fly's changed.
27. **Fly's lit-terrain guard stays, and under the atmosphere it barely acts (25 November 2026).** The guard (`LIT_TERRAIN_SIN`, sin of 3.4°) was there because the classic sky's Sun on the horizon was nearly full strength: 28,900 lux with the Sun 0.15° up at 10,000 ft on lv-19-dusk, so slopes facing it clipped and the guard lowered the exposure by 1.84 EV. Through the atmosphere the same Sun is 474 lux and the view prior's sky term carries the dusk, so the guard now moves the exposure by 0.012 EV; the slopes do not clip (0 % of the lower frame, median 67 and 53 of 255 for 23F and 23A, against 0 % and 71 and 70 on the classic sky). The guard is kept: it is Fly's, it is harmless, and it still holds under the classic sky. Fly's cabin spec asks for a guard over 1 EV only under the classic sky, and under the atmosphere for one between 0 and 0.25 EV.
28. **The cabin's night setting follows the atmosphere's brighter twilight (25 November 2026).** Fly dims the cabin by the window's luminance (`nightShare`, 400 to 4 cd/m^2). At lv-19-dusk's threshold, the Sun 1.3° down, the atmosphere's twilight gives the window 86.7 cd/m^2 against the classic sky's 33.5, so the crew's setting is 0.26 of the way to night instead of 0.56. That is about the measured clear-sky illuminance at that depression (the window's 86.7 cd/m^2 is 454 lux on the ground, the classic table 175); Fly's thresholds are not moved for it, and the spec's lower bound for "part way into its night setting" goes from 0.3 to 0.2.
29. **Two fixes the merge needed (25 November 2026).** The sky dome takes its own transform back out (`modelWorldMatrixInverse` in its position node): Fly scales `sky.dome` to sit just inside its far plane, as the classic dome needed, and that put this dome, which places itself at 0.98 of the far plane, five times beyond it, so the night final drew a pale clear colour for a sky (the cabin's wall check read 174 of 255; with the fix 46, as on the classic sky). The aerial perspective's view rays are built in the camera's own frame (the inverse projection, then the camera's rotation) instead of from a world point at NDC z = 1, which under reversed depth is the near plane, 2 cm from Fly's eye, 285 km from the origin at cruise, below float32's step there; the pictures changed by at most 1.5 % of pixels.

30. **The far terrain shadow lights what stands above the ground by its own height (25 November 2026).** The march (`src/render/shadows.js`) gave one visibility per ground texel, and `terrainShadowNode` applied it at any height over that texel, so a panel 3 km over the Strip with the Sun 0.5° up took the Strip's shade (alpenglow passed only when it read before the march for the new Sun had finished: 743 cd/m^2 on both panels once it had). The march now also keeps, per texel, the heights where the light begins and is full above the surface (the lift each step needs, less and plus its penumbra, at its worst: a raised point raises its whole ray); the node lights a point by the larger of the surface's visibility and its own height's (`ON_SURFACE_M`, 4 m, counts as on the surface), so the ground keeps exactly the march's value and a tower's top, a summit and the haze above a shaded valley are lit by their height. Measured: alpenglow's summit panel 3,219 cd/m^2 against the valley's 1,268 (×2.54, limit 2) with the march finished; the counts-once check now places its panels in the penumbra at their own height (85 m up, s 0.61 and 0.47, ratios 0.611 and 0.470). The march's buffers and the slots' targets are half float (three channels).
31. **The far terrain shadow's slots hold their targets for the app's life, and a field registered during a march is marched (25 November 2026, part 2 of the Fly merge, item 5).** Each of the three slots shows its field's march from a target it owns (1,024 texels a side, `SLOT_TEXELS`), put in the slot's node once when the shadows start; a field's finished march is copied into its slot. A material built before a late field (Drive's corridor) did receive its shadow on both backends with the per-field targets too (the new check in `tests/e2e/shadows.spec.js` passed on the old code), but a field registered while a march was under way was marked done with buffers never drawn, and the march's end overwrote the request to start again: the whole field read as full shade (3 of 6 runs on the old code, 0 of 10 now). A registration now stops the march under way, and a march marks done only the fields it drew. When the fields in the slots change, the marches' materials are built again (they read every slot's heights).

32. **The haze volume's atlas is made once, at its largest size (26 November 2026, part 2 of the Fly merge, item 8).** A quality change gave the aerial perspective a new atlas for its new resolution and put it in the texture node, disposing the old one; a built material still holding the old one would raise "Destroyed texture used in a submit" on WebGPU on every frame after (found by the clouds work; the pattern Fly fixed for the Sun's shadow map, `src/render/setupQuality.js` `resizeShadowMap`). Now the atlas is made once at Ultra's resolution (`froxels.js` `N_MAX` 64: 4,096 x 64 texels, 2 MB at half float); a lower resolution draws into its corner (the target's viewport and scissor) and the lookup scales its coordinates, so nothing a material samples is ever replaced or disposed; only the volume's own pass material is built again. On this branch the error did not appear before the change in any case tried (High, Low and Ultra both ways, with and without an unlit fogged mesh in view, both backends): a change between High and Low also rebuilds every lit material (the shadows' filter), which hid it. `tests/e2e/qualityChange.spec.js` checks each change for no console error and the picture of a fresh load at that level (0 pixels apart in every case). The rest of `src/sky/atmosphere/` keeps its targets for the app's life: the tables are made once at the profile's size and refilled; the Moon's texture replaces a grey stand-in once, which is never disposed; the sky cube that glass reflects (`src/render/materials/shared.js` `skyCubeTarget`) is one target made when the module loads and only redrawn. (The first report of this said there was no sky cube: wrong, corrected the next day.)

33. **The bloom runs when it has something to do (26 November 2026, the second atmosphere pass).** The bloom has no threshold: it moves a share (0.06) of every pixel's light into a blurred copy (`src/render/pipeline.js`), and what it is for is the halo round a source far brighter than its surroundings. `look.js` `bloomWanted` decides each frame from the light and the view: it runs from sunset (the Sun below the horizon, the Moon or no key), whenever any of the city's lights is on (street, windows, signs), and by day when the Sun's disc is within the view or within 20 degrees of its corner (its glare). Otherwise its nine passes are skipped and its mix weight is 0, with the graph as it is (`pipeline.setBloomActive`: no rebuild, no hitch when it comes back). By day the five default views on both backends skip it except Las Vegas's from the east (looking toward the afternoon Sun); against the bloom always on, the frames differ by 0.7 to 2.0 levels of 255 on average, at most 32, 0.1 to 3.2 % of pixels by more than 8 (the day sheets with and without).
34. **The weather's aerosol ends at the boundary layer, or a broken or overcast deck's top (26 November 2026).** Section 7.5's layer was free to grow so that a report's visibility and the column's optical depth were both kept: on lv-wx (4 SM in mist, optical depth 0.93) that spread the mist up a 2.5 km scale height over an overcast whose top is 850 m above the ground, and from FL180 the deck was beige under a grey sky. Now the medium has a top (`aerosolTopM`: the boundary layer, or the top of the lowest deck at least broken and not ice cloud, when lower), and below it the profile that keeps both the ground's extinction (the reported visibility, unchanged) and the column (`scaleHeightFor`, signed: a layer may grow toward its top, as a humid layer thickening toward its deck does), faded out over 35 % of its height below the top with the square of a smoothstep's complement (a level ray grazes the top for tens of kilometres, and a plainer fade left the horizon hidden until the last 100 m). The atmosphere's density, GPU and CPU, ends there (`mieTop`, `mieTopFade`), and a ray from below the top gives a third of its samples to the stretch up to it (spread over the whole ray, a layer under a kilometre held two or three samples, and the light up 22 degrees wobbled 10 % per 100 m of a climb). Measured: from FL180 and 10,000 ft above the overcast, the sky's chromaticity within 0.01 to 0.03 of the clear air's, the deck within 0.02 (both a little warm, as the clear air's are under a Sun 31 degrees up); a climb on the map every 100 m from 100 m to 2.5 km: the light up changes at most 15 % per 100 m, the level view leaving the haze's top +8, +34, +23 % over 600 to 900 m (no 100 m carries more than 47 % of the change across the top); the visibility at the ground is the report's (`tests/unit/weather/aerosolTop.test.js`). With a top below 10,668 m the haze's own horizon lies above the ground's (2.85 degrees down for a 1.5 km layer), so the aerial-perspective horizon test holds the city's clear air, which has no top.
35. **The aerosol's layer is the residual layer (26 November 2026).** The layer that holds the column was the model's instantaneous boundary layer; at sunset it collapses, and a clear evening's column was packed into the shallow night layer: on 21 June 2026 at 19:40 (CAMS optical depth 0.08, dust 6 micrograms per cubic metre, a clear day) the sample's visibility was 44 km instead of 142 and the default view into the low Sun an orange haze in which the towers were lost. The day's aerosol stays where the day mixed it, so the layer is now the deepest the boundary layer has been over the last twelve hours (`src/weather/derive.js` `residualLayerM`). At 19:40 the towers 10 km away show 0.17 to 0.23 of the sky 6 degrees above them (their own light 0.01 to 0.06 of it, the veil about a sixth): dark under a thin veil, as a photograph into a low Sun shows them; the city's clear-air defaults give 0.20 to 0.28. The far terrain shadow plays no part in that view at that hour: the Strip and the air between it and the camera are still in sunlight (1.0 at every tenth of the way at the ray's height).

36. **The eye adapts to the colour of daylight (26 November 2026, the default day view).** The pipeline renders against D65; daylight at the ground is the Sun's direct light, warmer than D65, plus the sky's, bluer. Against D65 a sunlit white is cream and the haze toward the Sun, sunlight scattered (red above green) with the air's blue, reads lavender: the "pale lavender veil" of the default day frames recorded at `3b5235c`. The atmosphere itself was right (the GPU's sky against the CPU reference in seven directions: luminance within 0.4 %, colour within 0.02; the 10 km veil 0.27 to 0.29 of the sky in Las Vegas's clear air, T 0.76, as the medium predicts; the towers at 0.44 of the sky behind, their own sky-lit faces and that veil). The eye, like a camera's white balance, adapts to the light it is in, as Eye mode's exposure adapts to its level; so the frame is now scaled per channel, before tone mapping, toward the illuminant on level ground (`look.js` `adaptation`: the direct light times sin of the Sun's altitude plus the sky's light, from the sky light module), by a degree of 0.8 by day, fading out between 10 and -2 degrees of the Sun's altitude (a dusk and a night keep the colour of their light), the luminance unchanged (`pipeline.setWhiteBalance`, [atmosphere-2] shared edit). By day the gains are about 0.87, 1.03, 1.10.
37. **Each city pins its own Sun, lighting its default view from behind or the side (26 November 2026).** The pinned day was the classic afternoon for both cities (azimuth 245, 32 degrees up), and Las Vegas's default view looks west into it: the Sun's aureole fills the frame (the sky 23 degrees up 10,460 cd/m^2 there, 4,980 with the Sun behind the camera), the haze is seen in its forward lobe and the towers are backlit. A city now has `pinnedSun` (`data/cities.json`, `environment.js` `pinnedSunOf`, used by the environment, the physical sky and the classic renderer's sky alike, so perf:ab's two sides keep the same light): Las Vegas 110 (a morning Sun behind and to the left of the westward view), Salt Lake City 100 (from the left of the southward view from Ensign Peak), both at 32 degrees, so the day's exposure is the same. Measured on the default views: the sky 25 degrees up blue over green 1.67 (was 1.28) in Las Vegas and 1.50 (1.44) in Salt Lake City, before the adaptation adds 7 %; the Spring Mountains and the Wasatch clear; the towers sunlit and clear of the sky. The sheet (classic, `3b5235c`, now) is the review's scratch. `skyLight` T1.3's clock instants follow (Las Vegas 31 March 2026 16:12:20 UTC, Salt Lake City 26 April 15:28 UTC); the day goldens are to be recorded again.

38. **The night still reads as night (phase 4, the orchestrator's decision).** `tests/e2e/nightLook.spec.js` compares the shipped night with the classic renderer's. Real emission and sky glow may move the picture; where they do, before and after are shown and a range changes only with its reason written beside it, never silently. (As built: one view's two ranges changed, Las Vegas' aerial; see phase 4's outcome.)
39. **Exposure follows the light only (phase 4, the orchestrator's decision; decisions 14, 17 and 24 stand).** The city's term in the prior comes from the light registry and the night-lights grid in place of the interim constants, recomputed when the lights change (an edit, the slider, the hour curve), never per frame and never from the view. The lights-out slider moves it smoothly. No meter pass in Eye mode.
40. **An edit is cheap (phase 4, the orchestrator's decision).** Hiding or moving a building updates the sky glow at most once per 150 ms and never compiles a shader. Dragging the slider is a multiply.
41. **Speed is a gate, measured beside the machine's load (phase 4, the orchestrator's decision).** `pnpm test:perf:ab` at most 1.15 overall and no scene above 1.25 on the WebGL2 backend, night scenes included; the WebGPU backend overall no slower than the classic renderer; the first frame at most 100 ms later than the base on either backend (`tools/stability/boot-ab.mjs`, 8 rounds; the Milky Way loads lazily); with the clock paused and the camera still nothing is drawn (twinkle must not wake an idle loop); stars under 0.2 ms on Low.
42. **Software rendering keeps working (phase 4, the orchestrator's decision).** Every new pass gets a cheap software path if it needs one; `nightLook.spec.js` and one new spec run on `--project=webgl2-software` when the load allows.
43. **No flicker (phase 4, the orchestrator's decision).** Stars and the Milky Way must not swim or pop as the camera turns; star visibility fades over 0.8 magnitude at the limit (T4.2). `tools/stability/poses.mjs` at night with `analyze.py`, nudge flips reported against the base.
44. **Both cities (phase 4, the orchestrator's decision; decision 13).** Nothing reads a Las Vegas constant; where Salt Lake City lacks data, it is built or a labelled stand-in is.
45. **`stars.bin` within its budget (phase 4, the orchestrator's decision).** It was 88.6 kB gzipped against 80 kB (section 9.3): brought under, or the budget raised with the reason. (As built: under, 69.2 kB; decision 52.)
46. **The Luxor beam and the landmark skill (phase 4, the orchestrator's decision).** `src/attractions.js`, `night.js`, `customModels.js` and `fountain.js` belong to the skill: the beam lives in `src/sky/beam.js` with the smallest hook; a change to a skill-owned file is made identically in the skill's copy and keeps `tests/e2e/landmarkChecker.spec.js` passing. (As built: no skill-owned file changed.)
47. **The interface (phase 4, the orchestrator's decision).** The lights-out slider and the readout rows go in the existing `#sky` popover, in the map-style look, checked at phone width.
48. **Hooks (phase 4, the orchestrator's decision).** `window.__skyline` is a tested contract: members are added, never removed or changed; `tests/e2e/hooks.spec.js` and `src/contracts.d.ts` follow.
49. **Drive mode keeps working (phase 4, the orchestrator's decision).** It draws its own lamps (`lamps-drive.bin`) and reads `pipeline`, `sky.apply` and `app.env`; `pnpm test:e2e:drive` passes and a night drive still looks right; `src/drive/` changes only if it must.
50. **No night-lights product, a labelled stand-in (phase 4, the orchestrator's decision and the implementer's).** VNP46A4 needs a NASA Earthdata token the project does not have; none was asked for or downloaded. `scripts/build_nightlights.py <city> --stand-in` (`scripts/lib/nightlights_standin.py`) writes the grids in the real product's files and layout, with `source: "stand-in"` in `nightlights.json`, modelled from what the repository holds: the street-lamp cells (T4.0) as 16.5 % of Las Vegas' emission (its inventory's lumens over Duriscoe, Luginbuhl and Elvidge's 1.5 × 10¹⁰ lm) and, for Salt Lake City, an assumed 3,000 lm per person over the Wasatch Front (31 %); the rest spread over developed land (the lamps' density smoothed over a kilometre) and built area (60 lm per m² of footprint raised with height, from `buildings.json`); the off-nadir ratio from building heights; the sensor's 742 m footprint as a blur; radiance at k = 371. The real run (`uv run scripts/build_nightlights.py <city> --raw <dir>`) replaces it with no other change; every constant `calibrate_skyglow.py` fits on it is marked provisional and must be fitted again then.
51. **Sky glow is built on the CPU, in a worker (phase 4, the implementer's decision; section 7.8 planned GPU passes).** The fluence volume (64 × 64 × 16 voxels over ±100 km, warped dense near the city, 0 to 20 km) and the camera's two tables (the sky 64 × 48 directions; the haze 32 × 32 directions × 16 distances) are computed by `src/sky/skyglow.cpu.js` in `src/sky/skyglow.worker.js`, and the GPU reads three small textures through the atmosphere's one entry point (`atm.setArtificialLight`). Reasons: the GPU and the CPU twin (the readout, the toast, the tests, `calibrate_skyglow.py`'s model) then agree by construction on both backends; a pass that runs for seconds on SwiftShader cannot happen (decision 42); an edit or a camera move never stalls a frame (decision 40). Section 7.8's "rebuild under 4 ms on the GPU" becomes: no main-thread work beyond a texture upload; the worker's full build takes 1.1 s at load 3 and up to 4 s at load 30 (once per city and medium), an edit's update milliseconds (only the moved emitters' light is taken out and put back), new camera tables 25 to 220 ms.
52. **Smaller star records (phase 4, the implementer's decision).** `stars.bin` holds 10-byte records with octahedral directions (two `uint16` in place of three `int16`): 90,960 bytes, 69.2 kB gzipped (budget 80 kB); the largest position error is 0.0035° (T4.1 allows 0.02°).
53. **The light arriving at a point is a one-sided lobe (phase 4, the implementer's decision).** The volume keeps, per channel, the scalar illuminance and the net flux; scattering toward a viewer treats the light as a cosine-power lobe about the flux on the hemisphere it comes from, with the flux's mean cosine, convolved with the phase functions by a numerical table (`skyglow.cpu.js` `phaseTable`). A beam-plus-isotropic split read 1.57 times the direct sums over the city, a two-sided Henyey-Greenstein lobe 3.8 times for the aerosol (it sent light from above into the forward peak); the one-sided lobe is within 0 to 11 % of the direct sums at five places.
54. **The prior's city terms are anchored on each city's own night (phase 4, the implementer's decision; decision 39).** At its own reference night (22:00, every light on, nothing hidden) each city's light-on-itself and emission terms are the phase 2–3 values (1 lux each, the night's exposure was tuned with them); from there they move in proportion to its grid's emission-weighted mean upward emission (street lamps and the rest, each at its switch-on and the hour's curve) and its registry's lumens, times the lights-out factor. On an absolute scale Salt Lake City's darker data pulled its prior 1.4 EV down and, through Eye mode's flat night key, opened its night 2.5 times. A ground term in the prior was tried and taken out: Eye mode holds the night's exposure flat from EV 1.15 to 3 (decision 24), so it changed nothing at night.
55. **The calibration as the app runs it (phase 4, the implementer's decision).** `calibrate_skyglow.py` fits k alone, with the multiple-scattering factor γ = 0.25 and the LED correction 1 held at priors (free, the fit runs along a valley to its bounds: k and γ trade, the LED share hardly varies between sites on the stand-in), the registry's towers in the model with a facade escape fraction of 0.35 (the sky-view factor half way up a facade in a dense core; fitted freely it went to 0, which would leave the towers no part in the sky glow), and Tule Springs reported but left out of the fit (its coordinates are approximate and its 20.7 is 1.3 mag darker than Mt. Charleston Road's 19.4 at about the same distance). `--free` and `--exclude` undo each choice once the real grid and the papers' coordinates are in.
56. **The camera's sky-glow tables are marched on the GPU (phase 4's second pass, the implementer's decision; decision 51 stands for the volume).** Built in the worker per lattice point, the tables arrived frames after the camera moved and moving frames were 3 to 7 % darker. `src/sky/skyglowTables.js` marches the sky table and the haze table through the fluence volume from the camera's exact position in two small fragment passes, drawn in the pipeline's prepare before the atmosphere's haze volume and sky cube read them: the same extent, 48 samples, optical depth and lobe-convolved phase tables as `skyglow.cpu.js` `marchRay` (GPU against CPU within 0.1 % on both backends). Moving and settled frames are now pixel-identical at the 54 poses of the night walk in both cities. The worker still builds the volume; its lattice tables serve the CPU twin only (the star count), and `zenith()` marches the exact camera.
57. **The night's work waits for the boot (phase 4's second pass, the implementer's decision).** The boot's fill-rate benchmark (`src/render/setupQuality.js`) timed its draws with the night's setup in flight and read 4 to 20 ms against the base's 1, dropping the tier to Low one boot in two. `quality.benchDone` now resolves after it; the city's lights, the worker's volume, the stars and the Milky Way wait for it. Above an 8° Sun the glow's weights are 0 (ramping in over 4°): its hundredths of a cd/m² are nothing against the day sky, and so the day's pixels and its idle loop never see the volume arrive.
58. **The ground's light lies where the light is (phase 4's second pass, the implementer's decision; decision 38 stands).** `src/sky/groundMap.js` bakes, in a worker, a 40 km map at 20 m (40 m on Low) about each city's light: the street lamps' share on the lamps themselves (Drive's lamp product, 194,679 lamps in Las Vegas; Salt Lake City has none and uses the photo), the rest on paved ground near lit streets, told from roofs and desert by the aerial photo; each 500 m cell keeps the grid's total exactly. The map has mipmaps, so a cell's mean is what the grid says from any distance. The first version derived the pattern in the shader from the photo's already mip-mapped colour: far away the averaged colour's pattern fell below the pattern's average (the cube of a mean is less than the mean of cubes), and the ground check read 0.81.
59. **The Luxor beam stays physical (phase 4's second pass, the implementer's decision; open for the owner).** Its integration matches its CPU twin (`beam.radianceCpu`), its width keeps the flux, and its inputs are sourced (18 of 39 lamps, 2 × 10¹⁰ cd, 4.4 Mlm; searchlight data put the flux at the generous end). Side-on in the clean air of the pinned night it is 1.5 to 2.4 times the sky beside it, which the night's tone curve shows as 17 to 29 sRGB codes on 2 to 4. Making it "clearly visible" needs either a gain with no physical source or a change to how the night's dark end is tone-mapped; that choice is the owner's.
60. **Low draws on WebGPU (phase 4's second pass; superseded by the sky branch).** Low's 2 samples made the scene pass draw nothing on the WebGPU backend. The night branch first rounded them to 4 there; the sky branch fixed the cause (the pipeline's buffer policy, `tests/e2e/flight/blank.gpu.spec.js`, which expects Low's 2 samples), and after its merge the rounding is gone.
61. **The bloom costs what the merge revived; at a quarter of the frame and four levels on WebGL2 at High (26 November 2026).** perf:ab on the WebGL2 backend went from 1.124 at the join to 1.189 at the Fly merge. Measured on a quiet machine (the timing lock, load 2.5 to 4), in one batch: the join 1.179, the merge 1.278, the merge with the shipped bloom at 0 1.174, the head 1.206, the head with the bloom at 0 1.158. The whole step is the bloom: on the join a quality level's bloomScale disposed it and nothing built it again, so the map ran without one; the merge keeps it (`bloom.setScale`). (A measure of the bloom's "own" time on one page read 0.2 to 0.45 ms and was taken as the bloom's cost; it switched the bloom without letting the frame loop run, so both halves drew the same; withdrawn.) Decision 33's day skip takes most of it by day; at night it costs 1.25 ms in Salt Lake City's Ensign view. On WebGL2 at High the bloom is now a quarter of the frame and four levels (`setupQuality.js` `bloomFor`, `bloom.js` `setMips`, no texture replaced in a built material): 0.3 to 0.6 ms less a frame at night (Ensign 1.25 -> 0.96 ms, Las Vegas from the east 0.94 -> 0.30), the halo within 0.24 levels of 255 on average of the half-frame, five-level one (0.15 % of pixels by more than 8); Ultra and WebGPU at High keep theirs. After it (load 2.8 to 5): perf:ab WebGL2 at High 1.191 overall, Salt Lake City's Ensign day 1.339, night 1.263, aerial day 1.255; WebGPU 0.863 overall, every scene 0.84 to 0.91. The rest of Salt Lake City's cost on WebGL2 was there at the join (Ensign day 1.335 in the same batch): spread over the frame, no single part over the noise when switched off (the haze, the dome, the terrain shadow and the cascades each under 0.4 ms). By the frame's structure (the throughput of the whole frame against the scene drawn alone, and the fragments that pass the depth test per pixel, load 3.7 to 6.4): the cost is all in the scene pass (the post chain within the noise), and it is not overdraw (1.16 fragments shaded per pixel from Ensign, 1.30 from the air over Salt Lake City, 1.28 over Las Vegas, 0.70 from the east); the new renderer's lit fragment costs more than the classic one's, and a frame costs more the more of it is lit surface (Las Vegas from the east is 44 % sky). Open for the owner.
62. **By day the sky glow's key stays put (26 November 2026).** The aerial-perspective volume is rebuilt whenever its key changes, and phase 4 put the sky glow's own key in it (`skyglow.js` `key`: the tables shown, the volume's version, the weights). The glow's volume arrives from its worker some seconds after a scene settles; its version went from 0 to 1 and the volume was rebuilt once: the one-triangle pass in about one plain frame in thirty of `slc-aerial-day` on WebGPU (143 calls for 142, 12 to 18 reads after settling, once a page). By day every weight is 0 and the haze holds no artificial light, so nothing about it can change: the key is now constant then. 900 reads after it: no rebuild, 142 calls each.
63. **perf:ab's gates per backend and level (26 November 2026, the owner's decision; replaces the speed lines of decisions 22 and 41).** The picture stays, and the four-tap filter stays at High on the WebGL2 backend. `pnpm test:perf:ab` measures three configurations against the classic renderer, each in its own interleaved run, and enforces (`tests/helpers/perf.js` `AB_GATES`):

    | Configuration | Overall at most | Any one scene at most |
    |---|---|---|
    | WebGPU at High | 1.00 | 1.00 |
    | WebGL2 at High | 1.25 | 1.40 |
    | WebGL2 at Low | 1.00 | 1.05 |

    Why. WebGPU is the common backend and is faster than the classic renderer everywhere (0.84 to 0.91 a scene). WebGL2 is the fallback and pays for the light: 1.19 overall, up to 1.34 in a scene, 3.5 ms on a 10 ms frame on the M4; the old 1.15 and 1.25 predated the light and were met only under load and with the bloom dead (decision 61). Low on WebGL2 protects slow machines (0.74 at the join, never enforced until now). Each limit sits about 0.05 above today's reading, for the spread between runs. The readings the limits were set from (`fc7b82e`, load 2 to 5, B / A, the median of six pairs):

    | Scene | WebGL2 at High | WebGPU at High |
    |---|---|---|
    | slc-ensign-day | 1.339 | 0.859 |
    | slc-ensign-night | 1.263 | 0.853 |
    | slc-aerial-day | 1.255 | 0.837 |
    | slc-aerial-night | 1.195 | 0.863 |
    | lv-east-day | 1.107 | 0.880 |
    | lv-east-night | 1.137 | 0.913 |
    | lv-strat-day | 1.163 | 0.845 |
    | lv-strat-night | 1.192 | 0.879 |
    | lv-aerial-day | 1.163 | 0.845 |
    | lv-aerial-night | 1.116 | 0.859 |
    | **Overall** | **1.191** | **0.863** |
64. **Eclipses (T8.1, 26 November 2026).** `src/sky/eclipse.js`. *The Sun:* the eclipsed fraction is the overlap of the two discs as the sky node draws them (true, unrefracted directions and the angular radii it uses); the environment recomputes it for a Sun moved by a freeze or the pinned day, so a Sun is eclipsed only where the Moon is drawn over it. It multiplies the Sun's light where the key light, the sky's tables (and through them the haze and the exposure prior) and the horizontal illuminance read it; the disc is no longer dimmed but shows the bite (the Moon's disc tested in the Sun's branch of the sky node, a pixel-wide edge). The fraction is by area, as published obscurations are; the drawn disc's light, weighted by limb darkening, falls a little faster than the area near the centre. *The Moon:* astronomy-engine's shadow (the Earth's radius plus 88 km, as its `SearchLunarEclipse`), looked for only within 4 degrees of full Moon. Per pixel, from the pixel's distance to the shadow's centre seen from the city: the share of the solar disc seen past the Earth in the penumbra (exact for two discs), plus light bent into the umbra, `10^(-4.6 + 1.8 x^2)` of the full Moon at a fraction x of the umbra's radius, fading out across the penumbra, red at the centre to orange at the edge (`UMBRA`, `UMBRA_TINT_*`: a working model for a Danjon 2 to 3 eclipse, not a measurement; no published Danjon value for 14 March 2025 was found). The Moon's key light, its sky table and the prior follow the disc's mean (`moon.eclipse.light`, `rgb`); the sky table takes the mean's luminance, not its colour. Both branches of the sky node run only during an eclipse (`sunEclipse`, `moonEclipse` uniforms): on a day without one the head draws the same pixels as `7b1cb36` (four views, both backends, 0 of 256,000 pixels differ). The classic renderer has no eclipses. *Found on the way:* the penumbra's overlap written as 1 minus the textbook formula leaves about 1e-3 in float32 where the terms cancel (the umbra's edge, and the whole umbra, where t clamps to 0), so at some instants it lit every pixel of the eclipsed Moon (06:55:09 UT, 0.8 magnitude, both backends); it is now written in the penumbra's fraction t with `atan2` and no cancelling terms (`sunVisible`, exactly 0 at the umbra's edge in float32). *Against the published circumstances* (`tests/fixtures/eclipses.json`, read at their sources: F. Espenak's EclipseWise tables, timeanddate.com as a cross-check; NASA's 2017 city page is gone (404) and its 2025 lunar PDF could not be read):

    | Event, city | Obscuration published / drawn | Maximum: ours against the published |
    |---|---|---|
    | 14 Oct 2023, Las Vegas | 0.821 / 0.819 | 25 s earlier (the table gives minutes) |
    | 14 Oct 2023, Salt Lake City | 0.867 / 0.868 | 13 s later (minutes) |
    | 21 Aug 2017, Las Vegas | 0.717 / 0.715 | 5 s earlier |
    | 21 Aug 2017, Salt Lake City | 0.912 / 0.913 | 2 s earlier |

    The lunar eclipse of 14 March 2025: greatest 06:58:42 UT against 06:58:44.5 UT1; umbral magnitude 1.1839 against 1.18038, penumbral 2.2648 against 2.26146; totality from the shadow model alone 06:25:27 to 07:31:57 against 06:25:57.5 to 07:32:01.5. On the GPU (`tests/e2e/eclipse.spec.js`, Las Vegas, both backends): at the maximum against the same UT a day later, the horizontal illuminance, the key light and a probed sunlit ground are 0.183, 0.181 and 0.187 of it in 2023 (1 - obscuration 0.179) and 0.286, 0.285 and 0.285 in 2017 (0.283); the bite's centroid is 2.6 and 0.3 degrees from the side the Moon is drawn on; at greatest the Moon's disc is 1.3e-4 of its light before the penumbra (9.7 magnitudes), red over green 4.1 against 1.4, the half away from the shadow's centre 3.5 times the nearer; half an hour into the partial phase the umbra's bite is 2.7 degrees from the shadow's side. Scrubs through each event (5 and 6 minutes a step): no step or spike in the fraction, the illuminance, the probed disc. The sheets show the Sun as through a filter (the exposure held 31 EV down, no bloom): at the map's own exposure the disc clips and its glare hides the bite, as it does for an unfiltered eye.
65. **The night's data come with the night (phase 4's follow-up, the implementer's decision; decision 57 stands).** By day the boot made the city's lights after its benchmark: in Las Vegas 14 more requests (5.5 MB: the night-lights grids, the lamp cells, Drive's lamps, the beam, the sky-glow tables and their workers), the sky glow's two tables, the ground's emission grid and four 1 × 1 textures of the night's own. The city's lights are now made when the night first comes near (the Sun under the night's prep altitude, after the benchmark) or when `night.ready()` is awaited with the night near, and the sky glow's targets with its first start. The day's ground and sky programs still bind the night's textures (a branch on a uniform skips the reads), so they hold four shared 1 × 1 placeholders, one per sampler (`src/sky/nightPlaceholders.js`): 32 bytes and no request. The night's JavaScript (18.6 kB gzipped of night-only modules, `nightSky.js`, `skyglow.cpu.js` and `skyglow.js` the largest) still loads at boot: the sky glow's node construction reads the CPU twin's tables (`G.SKY_TABLE`, `G.volumeSpec`), so deferring it means splitting that module into its constants and its computation; left for a later change.
66. **The night's dark end: M2, on by default (phase 4's follow-up; the owner's choice in the third pass).** `src/render/darkEnd.js` holds a lift of what lies far under middle grey (`s' = s − D smoothstep(sa, sb, s)` in stops under it, the ACES fit's black offset added back, its strength following the exposure prior from EV 6 down to 3), a stage before the tone map. Of the candidates the owner chose M2 (D 1.5, from 2.5 to 6 stops), the mildest that shows the glow: the Strip's sky a dark red-brown glow, the lit city as it was; M cost more of the dark ground, A and C read as a sodium fog, B blew more highlights and left the sky near black. The beam stays physical. On by default; `?darkend=0` turns the stage and decision 68's ceiling off for comparisons.
67. **The landmark checker's pictures are of the finished page (phase 4's follow-up, the implementer's decision).** Each picture is taken when its virtual-time budget runs out; on SwiftShader under load the compositor's last finished frame lagged the page (the loading cover, the default view). The browser now runs with `--run-all-compositor-stages-before-draw`; the probe ends by putting one magenta pixel in the bottom-right corner and drawing 20 frames; a shot counts as finished when its DOM holds the report and its picture the mark, and is retried once, alone, with twice the budget, failing the check if it is unfinished again.
68. **The eye's dark adaptation has a floor (phase 4's third pass, the implementer's decision on the owner's brief).** With the city's lights out the prior falls to EV −10.8 and Eye mode's exposure opened a thousandfold, drawing the natural sky at code 47, olive, brighter than the lit Strip's sky. Eye mode's exposure now has a ceiling: middle grey never stands for less than 0.012 cd/m², joined softly (1 / exposure = 1 / eye's + 1 / ceiling), and what lies well under middle grey drains toward a blue-grey as much as the ceiling holds the exposure down (rod vision). A slope on the prior's EV was tried and rejected: from 1 % of the lights to none the prior falls 5.4 EV while the sky falls 2.2 stops, so a curve that opens the exposure by more brightens the sky on screen and one that does not leaves the starlit sky black. The lit city keeps its exposure within 0.2 %, Fly's cruise within 1.6 % (0.02 EV); Camera mode and the visibility model (stars, the Milky Way) are untouched. In `src/render/darkEnd.js`, applied by `src/render/exposure.js` in Eye mode and in `expectedFor`. *Outcome (the owner, after the third pass):* at the dark site 40 km west the sky stays black from 100 % of the lights down to 1 % and shows at codes 9 to 12 at 0 %, a step up at the slider's last step; it stays so. Decision 17 keeps Eye mode a function of the light, not of where the camera is; Camera mode covers the dark site. Fly's 1.6 % move in cruise exposure is accepted, and the beam as a faint thread from close by is accepted as physical (18 of 39 lamps, clean air).
69. **The night reads as night, in absolute limits (phase 4's third pass, the owner's brief).** `nightLook.spec.js`'s two ranges against the classic that a visible sky glow cannot keep (the mean, the share under 0.08) became limits on the frame: the median code at most 44 (the owner proposed 40; Las Vegas' aerial view reads 40 with the dark end and without it), at most 2 % of pixels at or above 250, over the Strip the sky 10° above the city between 8 and 24 and darker higher up than 3° up, and the zenith at a dark site at most 4. The classic's numbers stay in the test's log.


### What changed in the tree between 10 and 21 November

Section 3 describes the tree of 10 November and is kept as that snapshot; its line numbers have all moved (`src/main.js` was 1,118 lines before phase 0). These were checked on 21 November:

- The four integration files and `skyline_tool.py` are at integration v6 (see decision 1). The skill and the refine skill live in the repo under `.claude/skills/`.
- The side panel is gone (commit 27915a0). There is no `#panel`, `#browse` or Settings header. The interface is map-style: `#top` and `#bar` (city button and search), `.views` thumbnails bottom left, a `#tools` column bottom right (`#night`, `#options-toggle`, `#compass`, a `.zoom` group), `.pop` popovers (`#settings`, `#city-menu`), `#results`, `#card`, and `#dock` (`#hint`, `#toast`, `#changes`). `resize()` no longer applies a view offset.
- `cities.json` is at `data/cities.json`, imported by the app as a JSON module and read by the Python scripts there. `skyline_tool.py` still read `public/data/cities.json` in three places, and `find`, `locate` and `install --extra` failed with a missing-file error; phase 0 fixed it.
- Models are per city (`public/models/<city>/`, manifest `public/models/models.json`): 131 Las Vegas building models and 76 for Salt Lake City, plus three Las Vegas extras and the Bellagio fountain show.
- `vercel.json` exists and only limits deployments to `main`; it stays. The tree is committed (A5).

---

## 1. Executive summary

### 1.1 What the user will see

- **The real sky, now.** One click (Now) shows Las Vegas as it is at this minute: the Sun or Moon where they really are, the weather from the airport's current observation, the clock running. The app itself still opens on today's daylight look (decision 4 after review). One bar scrubs through the day; a date field reaches back to 1940.
- **A day that behaves like a day.** Shadows sweep, the Spring Mountains throw theirs across the valley before sunset, the sky reddens and darkens through twilight, windows and signs come on one by one, the Moon rises with the right phase and tilt.
- **An honest night.** On the Strip: a glowing dome, the planets, a few dozen stars. Drive toward Primm or climb, and the sky deepens. A **City lights** slider dims the city and the desert sky comes back: thousands of stars, the Milky Way, zodiacal light. A readout states the sky brightness it is showing.
- **Glow that is made of the city.** Sky glow is computed from satellite-measured ground emission plus each tower's own light. Hide Luxor and its beam and its share of the glow go with it; the toast says how much, even when the honest answer is "no measurable change".
- **Weather.** Haze and dust from measured aerosol data; cumulus, cirrus and overcast placed from the observation, lit orange from below at night; rain shafts and virga; wet asphalt mirroring the signs; monsoon cells with lightning and a dust wall. Live, any past date, or presets and sliders.
- **Three quality levels chosen automatically**, on WebGPU where the browser has it and WebGL2 elsewhere. The physics, the data and the honesty are identical on all three.

### 1.2 Key decisions

| # | Decision | One-line reason |
|---|---|---|
| D1 | One renderer for everyone: three's `WebGPURenderer`, which runs on WebGPU or on its own WebGL2 backend. All shading in TSL. | It is the only route in r187 that gives WebGPU with a WebGL2 fallback from one code base; two renderers would mean writing every effect twice. |
| D2 | `night.js` and the fountain's `ShaderMaterial` are ported to TSL node materials; `_GLOW`, `_WINDOWS` and LED surfaces keep their meaning. This is integration v7, shipped together with the landmark skill. | `onBeforeCompile` and `ShaderMaterial` do not run under `WebGPURenderer`; the landmark models and the Blender skills must keep working. |
| D3 | Photometric units end to end, pre-exposure into a 16-bit float target, auto-exposure with a physically predicted prior, AgX tone mapping, bloom. | Day and night differ by more than ten million times in luminance; nothing hand-tuned survives that range. |
| D4 | The atmosphere is our own TSL implementation of Hillaire 2020, adapted from two MIT code bases (`@pmndrs/sky` and Hillaire's reference), with every parameter a uniform and every table filled by a fragment pass. takram's three-geospatial and `@pmndrs/sky` serve as test oracles, not as runtime dependencies. | Moonlight, city glow, airglow, clouds and data-driven aerosols all have to enter the scattering integrals, on both backends. takram compiles its parameters into the shaders and its clouds are WebGL-only; `@pmndrs/sky` needs true WebGPU compute for aerial perspective. |
| D5 | The whole world, terrain, clouds and atmosphere, sits on the one refraction-adjusted sphere the app already uses for terrain. | The haze band, cloud decks and terrain horizon stay aligned from a car and from a window seat. |
| D6 | Positions from `astronomy-engine`; stars from the Yale Bright Star Catalogue; which stars are visible is decided by a published limiting-magnitude relation applied to the modelled sky luminance. | Measured agreement with JPL Horizons is 0.001°; a display cannot reproduce the eye's threshold, so it is modelled. |
| D7 | Sky glow is a 3D field of artificial light computed from NASA Black Marble radiance, the public street-lamp inventories and a registry of building emitters, scattered by the same atmosphere, calibrated against National Park Service and Globe at Night measurements around Las Vegas. | It is the only form in which hiding a building, the lights-out slider, haze, clouds lit from below and the view from a distance can all be right at once. |
| D8 | One normalized weather state; one Vercel function that fuses Open-Meteo with airport observations behind the CDN cache, history served by month; the browser falls back to Open-Meteo directly. | METAR has no CORS; Open-Meteo's terms warn that requests from Vercel's shared addresses are rate-limited early, so the function must send almost nothing upstream. |
| D9 | One cloud field, three renderers: shells (Low), slabs (High), ray-marched volumes (Ultra). | Weather, shadows and lighting must not depend on the preset; only the drawing does. |
| D10 | One UTC simulation clock. Journeys are functions of it; everything random is a function of seed and time. | Play, scrub, reverse, deep links and tests then agree by construction. |
| D11 | Shadows: cascades that follow the camera, a far terrain shadow computed from the height field, a cloud shadow map; all refreshed only on change. | Works on the Strip, 60 km down I-15 and from the air, and keeps render-on-demand. |
| D12 | Tests read physical quantities (luminance, illuminance, magnitudes) through probes; golden images are secondary. | Physics can be checked against JPL, published tables and measurements; pictures cannot. |

---

## 2. Locked decisions & assumptions

### 2.1 Decisions that apply to all three plans (verbatim)

- Hardware: **scalable presets Low / High / Ultra, picked automatically** (user can override). Ultra adds volumetric clouds, light shafts, sharper shadows. **WebGPU where the browser has it, WebGL2 otherwise.**
- Control for drive and flight: **on rails** — the real path; the user controls time (play, pause, scrub, speed) and where they look.
- Las Vegas first; nothing hard-wired to it, so Salt Lake City can follow.
- Simulations are modes inside the existing app; hiding/moving buildings keeps working in every mode.
- Every plan includes tests and realism validation against ground truth.

### 2.2 Decisions for this plan (verbatim)

- **Night sky: honest by default** — sky brightness follows real light-pollution data (the Strip is ~Bortle 9: only the brightest stars, no Milky Way; darker skies appear as you leave the city, e.g. at Primm or at altitude). **Plus a "lights-out" what-if slider** that dims the city's artificial light to reveal the desert sky, and **hidden buildings stop contributing to sky glow** — this must tie into the app's hide/move identity, so city glow has to be a real modeled light source, not a backdrop.
- **Weather coverage:** always clear sky, haze, aerosols/desert dust, humidity; plus **clouds** (cumulus, cirrus, overcast; sunlit by day, lit orange from below by the city at night), **rain & wet surfaces** (rain streaks, wet asphalt mirroring the Strip, puddles; you must expose wetness/rain state so the drive plan can do windshield drops and wipers and the flight plan can do window droplets), and **monsoon storms** (July–Sept thunderstorms: lightning, virga, outflow dust walls/haboobs). **Winter (snow on the Spring Mountains, inversion haze) is OUT of scope** — note it as a future extension only.
- **Weather data sources:** **live now** (Open-Meteo + KLAS METAR) through **a small Vercel serverless function** (caching, CORS, keys in env if any — the app is fully static today, so plan this addition carefully), **any date in history** (hourly ERA5 reanalysis back to 1940 via Open-Meteo's archive + archived KLAS observations, e.g. Iowa Environmental Mesonet), **manual presets & sliders** (also used to pin deterministic test scenes). **Satellite cloud maps (GOES) are OUT of scope.**

### 2.3 Decisions relayed after planning (user, 10 November 2026)

Relayed by the planning coordinator while this plan was being written; the drive plan records the same two under "Decisions after planning". They override anything below that conflicts with them.

1. **Street-light inventories.** The Clark County, City of Las Vegas, Boulder City and Henderson street-light inventories (about 131,000 lamps with wattage and lamp type) are to be treated as public domain and can be shipped as derived data. They may be used freely in the sky-glow model. Section 7.8 uses them to split the satellite's total into street lamps and everything else, to colour the glow, and to correct for what the satellite cannot see.
2. **High-resolution terrain tiles are deferred.** No USGS/NAIP tile pyramid and no Cloudflare R2 hosting for now. Atmosphere and shadows at long range assume the terrain already in `public/data/<city>/` plus a coarse fallback outside it (sections 7.6 and 11.9).

### 2.4 Assumptions this plan adds (each is a recommended decision, flagged where it could be overturned)

| # | Assumption | Why | If wrong |
|---|---|---|---|
| A1 | The project stays non-commercial (no ads, no paid tier). | Open-Meteo's free tier is for non-commercial use, and so is Vercel's Hobby plan (sections 6.1 and 6.3). | Set `OPEN_METEO_API_KEY` in Vercel; the function switches to the paid host. No code change elsewhere. |
| A2 | `three` stays on r187 for the duration of phases 2–4, then moves forward one release at a time. | `WebGPURenderer`, TSL and the addons used here change between releases; r187 is what is installed, is the newest release on npm, and is what every API in this plan was checked against (`node_modules/three`, version 0.187.0). | Re-verify the APIs listed in section 7.1 before upgrading. |
| A3 | One observer for celestial positions: the city origin in `cities.json`. | Lunar parallax changes by 0.045° over 300 km; the Sun's by nothing visible. | Per-camera observer is a one-line change in `sky/ephemeris.js`. |
| A4 | The whole world, geometry and atmosphere, lives on one sphere of radius `EFFECTIVE_RADIUS = 6371 km × 7/6` (the value `main.js:25` already uses for terrain). | A single radius keeps the haze band, the cloud decks and the terrain horizon parallel at any distance from the origin (section 7.4). | The radius is one constant in `src/core/earth.js`. |
| A5 | *Resolved 21 November 2026: the tree was committed (`003b788`, integration v6) before phase 0 started.* The uncommitted work in the tree is committed before phase 0 starts. | Phase 0 moves that code into modules; doing it on a dirty, still-changing tree invites lost work. | Phase 0 cannot start. |
| A6 | The repo owns its four integration files (decision 2 after review); from the renderer migration on (integration v7) the landmark skill is updated in the same change (T2.10). | The skill copies its own versions of those files into `src/` and its checker's import map knows only `three`, `three/addons/` and `three-mesh-bvh` (section 3.3). A build that imports `three/webgpu` cannot load in the checker until the skill learns that specifier. | Phase 2 cannot merge without breaking `skyline_tool.py check`. Phases 0 and 1 are unaffected. |

---

## 3. Current state

The tree was changing while this plan was written. Everything below describes the working tree as of 10 November 2026, 00:35 local time: `HEAD` is `c725477`, with integration v5 of the landmark skill applied but uncommitted. Line numbers are from that snapshot; each is given with the symbol it points to, so a moved line can be found again by name.

> **This section is the 10 November snapshot.** What changed by 21 November (integration v6, the map-style interface, `data/cities.json`, per-city models) is listed under "What changed in the tree between 10 and 21 November" at the top of the plan, and phase 0 has since split `main.js` into the modules of section 5.2. The line numbers below are not re-derived.

### 3.1 What exists

| Area | Where | What it does today |
|---|---|---|
| Renderer | `src/main.js:48-55` | `WebGLRenderer`, MSAA, `preserveDrawingBuffer`, ACES Filmic, exposure fixed at 1.0, one PCF shadow map, `shadowMap.autoUpdate = false`. |
| Day/night look | `src/main.js:57-62` | Two hand-tuned constant sets, `DAY` and `NIGHT` (haze, zenith, hemisphere, sun colour and power, tint, street glow). |
| Fog | `src/main.js:63-64` | `FogExp2(HAZE, 0.000014)`. One colour, one density, no altitude dependence. |
| Camera | `src/main.js:66` | `PerspectiveCamera(27, 1, 5, 150000)`; `resize()` (`:427-438`) holds a 39.6° horizontal field and applies a view offset of 158 px for the panel. |
| Sky | `src/main.js:84-93` | A `BackSide` sphere of radius 120 km with a two-colour `ShaderMaterial` gradient. |
| Lights | `src/main.js:95-109` | `HemisphereLight` plus one `DirectionalLight` fixed at azimuth 245°, elevation 32°. Its shadow camera is a fixed square from `city.shadow` (`cities.json:42`, `:119`). |
| Earth curvature | `src/main.js:25`, `:112` | `EARTH_R = 6371000 * 7/6`; `curveDrop(x, z) = (x² + z²) / (2·EARTH_R)` lowers distant terrain. |
| Terrain material | `src/main.js:162` | `MeshLambertMaterial({ map })`; at night its `emissiveMap` is the aerial photo tinted `STREET_GLOW` (`:880-884`). |
| Building materials | `src/main.js:287`, `:352` | `MeshLambertMaterial` wrapped by `lightAtNight()`. |
| Night shader | `src/night.js` (v5, 171 lines) | Shared uniforms `night` (0 or 1, `:15`) and `clock` (seconds, `:17`). `lightAtNight()` (`:157-171`) injects GLSL through `onBeforeCompile`: lit windows (`nightGlow`, `:75-91`), baked `glow`, animated LED surfaces (`ledGlow`, `:93-118`), and a day façade grid with a Schlick sky reflection that reads `fogColor` as the sky (`facadeDay` and the injected body, `:123-151`). |
| Landmark models | `src/customModels.js:38-62` | GLBs flattened to loose triangles; `_GLOW` and `_WINDOWS` become the `glow` and `windows` attributes, and faces whose material is named `Led…` get `led = 1` (`main.js:254-256`). `public/models/models.json` lists 100 Las Vegas building models at this snapshot (72 an hour earlier). |
| Extras | `src/attractions.js` (v5, 226 lines) | Models that are not buildings, from `models.json` `extras`: the Fremont Street canopy, the High Roller, and a **"Luxor Sky Beam"** mesh drawn additively and only when `settings.night` is true. They are static and cannot be hidden. |
| Fountain show | `src/fountain.js` (v5, 328 lines) | The Fountains of Bellagio as one `InstancedMesh` whose **`ShaderMaterial`** (`:311`) animates every jet in the vertex shader from `clock`, with `fog: true`. A "Fountain show" setting (`DEFAULTS`, `main.js:37`). |
| Night switch | `src/main.js:37`, `:868-886`; `index.html:70` | Boolean `settings.night`, applied by `applyNight()`; a checkbox in Settings. `paint()` reads `NIGHT.tint`/`DAY.tint` (`:468`); `attractions.js` reads it for night-only extras. |
| Frame loops | `src/main.js:79-81`, `:957-963`; `src/attractions.js:175-190` | The app renders only when `dirty` is set. A second `requestAnimationFrame` loop in `attractions.js` advances `clock` from the page-load time and calls `invalidate()` up to 30 times a second while a fountain is within 4 km, or an LED surface within 3 km, and in view. |
| Test hooks | `src/main.js:966-983`; `src/attractions.js:202-224` | `window.__skyline` exposes `tall, renderer, scene, camera, controls, sun, invalidate, settings, setSetting, …`, plus `attractions` (`ready`, `find`, `freeze(seconds)`, `animating`, `summary`). |
| Data pipeline | `scripts/*.py` | Four uv scripts with PEP 723 inline metadata; each takes a city id and reads `data/cities.json`. |
| Deployment | — | Static Vite build on Vercel. No `vite.config.js`, no `vercel.json`, no `api/`, no test runner, no CI. |

Measured from the checked-in data: Las Vegas has 17,861 buildings, 182 of them at or above the 35 m cutoff (the removable set), covering 14.2 km² of footprint. The two ground textures decode to 3,283 × 5,040 and 3,900 × 3,600 pixels (read from the files), 163 MB of GPU memory with mipmaps, before anything in this plan is added.

### 3.2 What must change

| Today | Problem for this plan | Change |
|---|---|---|
| `WebGLRenderer` + `onBeforeCompile` + two `ShaderMaterial`s (sky dome, fountain) | `WebGPURenderer` does not run `onBeforeCompile`, `ShaderMaterial` or `RawShaderMaterial`; it reports `NodeBuilder: Material "…" is not compatible.` (`three/src/nodes/core/NodeBuilder.js:3632`). | One `WebGPURenderer` for every device; `night.js`, the fountain and the sky dome are rewritten in TSL (section 7.1, 7.12). |
| Boolean `night` | Lights cannot fade in at dusk; the sky cannot follow the clock. | A simulation clock drives everything; `night` survives as a compatibility alias (section 5.6). |
| Fixed sun | No time of day, no moon, shadows never move. | Ephemeris-driven sun and moon; shadows that follow the light and the camera (section 7.6). |
| `FogExp2` + gradient dome | Not physical, wrong from altitude, cannot respond to aerosols or light pollution. | Physically based atmosphere with aerial perspective (section 7.4). |
| ACES, exposure 1.0, LDR-tuned light values | Day and night differ by more than ten million times in luminance; nothing adapts. | Photometric units, pre-exposure, auto-exposure, AgX, bloom (section 7.2, 7.3). |
| Street glow = the aerial photo as an emissive map | Lights the desert as much as the Strip; unrelated to real emission. | Emissive ground driven by the VIIRS night-lights grid (section 7.8). |
| The Luxor beam is a static additive mesh | It stays when Luxor is hidden or moved, ignores haze, and adds nothing to sky glow. | A beam of scattered light tied to the building and to the atmosphere (T4.9). |
| `city.shadow` fixed square | Covers the core only; useless along a 60 km drive or from the air. | Cascades that follow the camera, plus a far terrain shadow and a cloud shadow map (section 7.6). |
| Two unrelated frame loops; `clock` counts seconds since page load | A running simulation clock, clouds, rain and eye adaptation also need frames without input; shows are not reproducible. | One frame scheduler in which every subsystem, the fountain included, votes for frames (section 5.5); show time derived from the simulation clock. |
| `main.js` is 986 lines holding everything | Three plans cannot all edit one file. | Phase 0 extracts it into modules with no behaviour change (section 5.2). |
| No tests | Nothing protects the refactor or the physics. | Vitest and Playwright from phase 0 (section 8). |
| Fully static | Live METAR has no CORS (section 6.1) and sources need fusing and caching. | One Vercel function, `api/weather.js` (section 6.3). |

### 3.3 A constraint found while reading: the landmark skill owns part of `src/`

`skyline_tool.py` (integration 5 then, read from `~/.claude/skills/`; now integration 6 and in the repo at `.claude/skills/blender-landmark-model/scripts/`) builds, installs and checks landmark models, extras and fountain shows against this app. Four of its behaviours constrain phases 0 and 2:

1. **It owns four source files.** `ensure_integration` (`:340-383`) copies `night.js`, `attractions.js` and `fountain.js` from the skill's `assets/skyline/` into `src/` whenever a file is missing or its `// skyline-integration: vN` marker is lower than the tool's (`:372-377`); `customModels.js` likewise (`:392-394`). A file whose marker is *higher* than the tool's is left alone.
2. **It reads and edits `src/main.js` by text.** If `main.js` contains `loadCustomModels`, `upgrade_main` (`:239-291`) looks for a line containing `setAttribute('windows'`, a line containing `setAttribute('led'`, a line containing `from './attractions.js'`, and a line that starts with `initAttractions(`. When all are present it changes nothing. When some are missing it inserts them, anchored on the `from './night.js'` import, the `toGeometry` lines and `const DEFAULTS = {`, and it stops with an error if those anchors or top-level declarations of `cityId, scene, camera, renderer, settings, invalidate, groundY, tall` are not found.
3. **Its checker serves `src/` with no bundler.** `check` injects an import map that knows only `three`, `three/addons/` and `three-mesh-bvh` (`:606-618`), from `node_modules` or from jsDelivr. A source file that imports `three/webgpu`, `three/tsl` or any new package, or uses a Vite-only import (`?raw`, `?url`, `import.meta.env`), stops the app from loading there.
4. **It drives `window.__skyline`.** The probe (`:499-590`) uses `settings` (and `'night' in settings`), `setSetting('night' | 'highlight', bool)`, `tall[].data`, `tall[].mesh.geometry` (bounding box, `position.count`, presence of `glow`), `scene.traverse`, `controls`, `camera`, `invalidate()`, and `attractions.freeze(seconds)`, `.ready`, `.summary()`, `.find(name)`; it hides the elements `loading, panel, tip, menu, card, toast` (at integration 6: also `top, tools, dock, hint, changes`; `panel` no longer exists). It screenshots with headless Chrome or Edge under `--enable-unsafe-swiftshader --virtual-time-budget=45000` (`:684-687`).

Consequences, each turned into a task:

- **Phase 0** keeps the tool working on the split layout: the real `import { initAttractions } from './attractions.js'` and the real `initAttractions({...})` call stay in `main.js`, and, because the skill is now in the repo, the tool was taught to find the other hooks across `src/` instead of relying on a marker comment, so `upgrade` checks everything and edits nothing (T0.3, done). The four integration files are not moved or edited in phases 0 and 1.
- Source stays buildless-clean, with a test (T0.6); the hooks, `attractions` included, are a tested contract (T0.5).
- New on-canvas UI goes into the map-style elements the checker already hides (`#top`, `#tools`, `#dock`) or into `.pop` popovers, which are closed by default, so its screenshots stay clean (section 4.2).
- **Phase 2 is integration v7.** The four files are rewritten for the new renderer in the repo and marked v7, which the v6 tool will not overwrite; but its checker cannot load `three/webgpu`, so the skill's import map, probe and assets move to v7 in the same change (T2.9, T2.10). The renderer must also come up correctly on software WebGL2 under a virtual-time budget (T2.9).

---

## 4. Experience spec

### 4.1 What a visitor sees on opening the app

- **Today's daylight look, pinned.** The app opens as it does now: the pinned day of section 4.2, with `#night` switching to the pinned night (decision 4 after review). Nothing about the first view depends on the visitor's clock.
- **The live sky is one click away.** Now in `#sky` (or a `?t=now` link) enters the clock state: the clock follows wall time and the weather is the current KLAS observation fused with the Open-Meteo model. Until the weather request returns (target under one second from the CDN) the scene uses the clear-sky preset, then cross-fades over two seconds so nothing pops. If it is night in Las Vegas, that is an honestly dark sky with the city lit. Whether the app should open on the live sky instead is to be decided again after phase 4.
- **Offline or API failure** (from phase 5): the weather chip reads "Preset: clear (no live data)". Sun, moon and stars are unaffected because they are computed in the browser.
- **Deep links** reproduce a scene exactly: `?t=2025-07-14T19:42-07:00&wx=live&lights=1&q=auto&seed=1`. Any `t` enters the clock state; `t=now` follows the wall clock; with no `t` the app opens pinned. Section 8.6 lists every parameter.
- **`prefers-reduced-motion`:** the clock never runs faster than real time on its own, star twinkle is off, and lightning is drawn as a soft glow with no full-screen flash. Independently of that preference, lightning flashes are capped at three per second and at a bounded screen-luminance step (WCAG 2.3.1).

### 4.2 Controls in the map-style interface

New controls follow the interface that replaced the side panel (decision 3 after review) and reuse only what it has: `.pop` popovers, the `#tools` column and its grouped-button pattern (`.zoom`), the `.field`, `.row`, `.seg` and `.check` rows, the theme tokens in `:root` and `[data-theme="dark"]`, the `#i-…` icon sprite, `#dock` for transient messages, and the existing `@media (max-width: 720px)` rules. No new visual language. The landmark checker hides `#top`, `#tools` and `#dock`, and every popover is closed by default, so its screenshots are unaffected.

**In `#tools`.** `#night` stays a one-click day/night button. Grouped directly under it, as the two `.zoom` buttons are grouped, a new `#sky-toggle` (a clock icon added to the sprite as `#i-clock`; `aria-expanded`, `aria-controls="sky"`) opens `#sky`.

**`#sky`** is a `<form class="pop">` placed like `#settings`. Only one of `#settings`, `#sky` and `#city-menu` is open at a time; a press outside it or `Esc` closes it, as for `#settings`. Its rows, by the phase that adds them:

```
+--------------------------------------+
| [>] 9:42 PM PST . Mon 9 Nov    [Now] |  phase 1   play/pause, the city's local time and zone, Now
| ####=====---.....---=====####        |  phase 1   24-hour range scrubber; track shaded day / civil /
|        ^sunrise         ^sunset      |            nautical / astronomical / night, sunrise and sunset ticks
| [Sunrise][ Noon ][Sunset][ Night ]   |  phase 1   quick jumps, a .seg row
| Date [2026-11-09]   Speed [1x    v]  |  phase 1   date input; speed: paused, 1x, 1 min/s, 10 min/s, 1 h/s
| Clear . 10 mi . 61 F . NW 5 mph      |  phase 5   weather chip with its source; any override shows here
| Source [Live|History|Preset]  [v]    |  phase 5   source .seg and preset choice, sliders below it
| City lights  ==============o 100 %   |  phase 4   lights-out slider (.field), shown when the Sun is below -6 deg
| Zenith 16.7 mag/arcsec2 . Bortle 9   |  phase 4   honest-sky readout, computed, not hard-coded
+--------------------------------------+
```

| Phase | Rows in `#sky` |
|---|---|
| 1 | Play/pause, readout, Now; the scrubber; Sunrise, Noon, Sunset, Night; date (1 Jan 1940 to seven days ahead) and speed. |
| 4 | City lights slider and the sky-brightness readout (zenith mag/arcsec², Bortle class, stars visible). |
| 5 | Weather chip; source (Live, This date in history, Preset); presets Clear, Hazy, Dusty, Fair-weather cumulus, High cirrus, Overcast, Rain, Monsoon storm, Haboob, Virga at sunset; sliders, each with a "follow data" reset: low cloud, high cloud, cloud base, haze, dust, humidity, wind speed, wind direction, rain, lightning. *As built (phase 5):* "Live" follows the clock (the live window near now, the archive for a past date, so a date picked in the date field loads that day); "History" is "this date in history", the clock's day and time of day in a year typed in a field; the ten sliders sit behind an "Adjust the weather" `.check` so the popover fits at 1280 × 800, and `#sky` scrolls inside itself when they are open (and stops below the search bar at 720 px and below). |

**In `#settings`, under a divider (phase 2):** Quality (Auto, showing the detected tier; Low, High, Ultra), Exposure (Eye or Camera, with ±3 EV compensation) and Reduce flashes.

**Two states.**

- **Pinned** (the default). Pinned day and pinned night are exactly today's two looks; `#night` switches between them and `settings.night` stays a persisted boolean, so the landmark checker (`setSetting('night', …)`) and the goldens are unaffected. From phase 3, when the legacy sky is deleted, the pinned looks become frozen environment states: day is `env.freeze({ sunAzAlt: [245, 32], weather: 'clear' })`, night is the reference night of section 5.6.
- **Clock.** Any time control in `#sky`, or a `?t=` link, enters it. The Sun and Moon come from the ephemeris; `settings.night` then reads as "the Sun is more than 6° below the horizon" and is not persisted; `#night` shows the icon for the current Sun, and clicking it returns to the opposite pinned look (from a clock night to pinned day, from a clock day to pinned night).

**Every override is visible.** When a slider or preset departs from data, the weather chip says so ("Preset: Monsoon storm", "City lights 20 %") with a one-click "Back to real". Screenshots therefore describe themselves.

### 4.3 The shared transport bar

`#transport` is the last child of `#dock`, styled like `#changes`, and hidden outside journeys: it appears when a journey is active (drive or flight) and nowhere else. In explore mode the time controls live in `#sky` (4.2), and `T` toggles `#sky`.

| Element | Behaviour |
|---|---|
| Journey scrubber | Present only while a journey is active. 0 to the journey's duration, with the journey's own markers ("Primm", "Jean", "Top of descent"). Dragging it moves the simulation clock (section 5.4). |
| Play / pause, speed | The same clock controls as the first row of `#sky`. Journeys add 2×, 4× and 8×. |
| Depart at | Date and time-of-day for the start of the journey. Changing it keeps the current position along the journey and moves the sky. A recorded flight shows "Real date and time" as the default choice. |
| Now | Returns to the live clock (in a journey: sets the departure so that the current position is "now"). |
| Slot above | An empty container directly above the bar inside `#dock`, where a mode mounts its own controls (the drive plan's route bar). |

### 4.4 The lights-out slider

- **What it is:** a single factor from 0 to 1 on every artificial light in the model: windows, façade and sign glow, the ground's emission, the Luxor beam, the lights the drive plan adds. Sky glow and the glow under clouds are computed from those sources, so they follow without a separate control.
- **Default 100 %, labelled "Real".** It is not persisted; a reload is always honest. Double-click resets it.
- **Readout (the last row of `#sky`), recomputed as the slider moves:** zenith sky brightness in mag/arcsec² at the camera (for scale: readings taken a mile east of the Strip on a clear night in 2011 were 16.6 to 17.0), the approximate Bortle class, the number of catalogue stars currently above the horizon and brighter than the local limiting magnitude, and "Milky Way visible" once the criterion in section 7.7 is met.
- **What the user sees while dragging down:** signs and windows dim, the dome over the Strip sinks, the exposure adapts over three to five seconds, and stars appear in order of brightness. At 0 % the scene is lit by the moon if it is up, otherwise by starlight and airglow, and the Milky Way is visible on a moonless night.
- **Hide and move stay honest too.** Hiding a tower removes its light from the model and the toast reports the computed change, to one significant figure at most and always with "about": "Hidden: Luxor Las Vegas. Sky glow overhead about −0.4 %". Under 1 % it says "less than 1 %"; under 0.1 %, "no measurable change", which is the true answer for most single buildings. More precision would be false: the calibration (T4.7) constrains the city's total emission, not one building's share of it (decision 8 after review).

### 4.5 Keyboard

`Space` play or pause; `,` and `.` step ten minutes back or forward (`Shift`: one hour, `Alt`: one day); `[` and `]` slower or faster; `N` now; `T` opens or closes `#sky` in explore mode. Any of the time keys enters the clock state. All are ignored while typing in an input, and none collides with the existing `Esc`, `/`, `Cmd/Ctrl+Z`, `Delete` and `Backspace` handlers (`src/ui/popovers.js` since phase 0).

### 4.6 What each preset shows

Section 7.14 has the full matrix. In one line each: **Low** shows the same sky, light, weather state and honest night with flat cloud layers, screen-space rain and no screen-space reflections; **High** adds relief-shaded cloud slabs, particle rain, wet reflections and three shadow cascades; **Ultra** adds ray-marched volumetric clouds, light shafts, four sharper cascades and temporal anti-aliasing.

---

## 5. Architecture

### 5.1 Principles

1. **One renderer, one shading language.** `WebGPURenderer` from `three/webgpu` on every device; every custom shader is a TSL node graph, which three compiles to WGSL (WebGPU backend) or GLSL ES 3.0 (WebGL2 backend). No effect is written twice.
2. **Contract first.** The public surface that the drive and flight plans use (section 11) exists from phase 1 with simple implementations behind it, so the three plans can proceed in parallel.
3. **A CPU truth beside every GPU look.** Each physically meaningful quantity (sun illuminance, sky luminance, sky-glow brightness, limiting magnitude, wetness) has a small pure-JS implementation used by the UI, the exposure prior and the unit tests. The GPU path mirrors it and an automated probe compares the two (section 8.5).
4. **Determinism.** Anything random is a pure function of `(seed, simulation time, stable id)`. Reaching a moment by playing, scrubbing or deep link gives the same frame.
5. **Buildless-clean source.** `src/` stays valid browser ESM: bare specifiers only for packages listed in the import map (T0.6), no Vite-only import suffixes, no `import.meta.env`. Workers are created with `new Worker(new URL('./x.js', import.meta.url), { type: 'module' })`.
6. **Pay only for what is on screen.** Night-only modules (stars, Milky Way, sky glow) and storm-only modules (lightning, dust, particles) are dynamic imports, loaded when first needed.

### 5.2 Module map

`(move)` = code extracted from `main.js` in phase 0 with no behaviour change; phase 0 built these on 21 November, and the line ranges are the 10 November ones. Everything else is new. `app/context.js` holds the city, downloads, settings, renderer, scene, camera, controls, frame loop and event bus today; `clock`, `timeline`, `env`, `quality` and `modes` join it in later phases.

```
api/
  weather.js               Vercel function: live and historical weather, normalized (section 6.3)
src/
  main.js                  bootstrap only: pick city, build AppContext, start the loop, call initAttractions (< 150 lines)
  contracts.d.ts           the types in section 11, shared by all three plans (types only, no build step)
  night.js  customModels.js  attractions.js  fountain.js
                           the four integration files, owned by the repo and mirrored in the skill's assets (section 3.3).
                           Not moved or edited in phases 0-1; rewritten for the new renderer as integration v7 in phase 2
  app/
    context.js             createApp(): { city, renderer, scene, camera, controls, events, settings, clock, timeline, env, quality, loop, modes }
    settings.js    (move)  DEFAULTS, load/save, setSetting, change events            main.js:36-46, 915-931
    hooks.js       (move)  window.__skyline                                          main.js:965-983
    modes.js               mode registry: 'explore' (today's app), later 'drive', 'flight'
    events.js              tiny typed emitter
  core/
    earth.js       (move)  EARTH_RADIUS, REFRACTION_K, EFFECTIVE_RADIUS, curveDrop, planetCenter, altitudeOf, local <-> geodetic   main.js:23-25, 112
    units.js               photometry: EV100, mag <-> lux, mag/arcsec2 <-> cd/m2; colour from a temperature and from a spectrum
    rng.js                 counter-based hash RNG: rand(seed, ...keys)
    time.js                UTC <-> zoned wall time through Intl; Julian date
  city/
    terrain.js     (move)  heightField, terrainMesh, groundY                         main.js:111-165, 377
    extrude.js     (move)  ring, extrude, toGeometry                                 main.js:167-258
    buildings.js   (move)  buildCity, groundMarker, tall[] entries                   main.js:287-374
    views.js       (move)  viewpoints, setView, resize                               main.js:376-439
    data.js        (move)  every download for a city, started at once
  interaction/     (move)  edits.js (hide/move/undo, buildings:changed), selection.js, picking.js, focus.js
  ui/              (move)  format.js, list.js, menu.js, card.js, toast.js, popovers.js, settingsPanel.js, cityMenu.js
    skyPopover.js          the #sky popover (section 4.2)
    transport.js           the shared transport bar in #dock and its slot for a mode's own bar (section 4.3)
  sim/
    clock.js               SimClock
    timeline.js            journeys bound to the clock
  render/
    renderer.js            createRenderer(): WebGPURenderer, backend choice, capabilities
    quality.js             presets, auto-detection, dynamic resolution, governor
    frameLoop.js           idle / ambient / animated / continuous scheduler (phase 0: render on demand only)
                           (replaces main.js:79-81, 957-963 and the tick in attractions.js)
    perf.js                window.__skyline.perf, the measuring hook of the performance suite (T0.8)
    pipeline.js            RenderPipeline graph and its stages (section 5.7)
    exposure.js            metering, eye adaptation, prior
    shadows.js             cascades, far terrain shadow, cloud shadow, local cascades
    capture.js             render-to-target screenshot (replaces preserveDrawingBuffer)
    reflections.js         wet-surface reflections (SSR and the Low fallback)
    bench.js               ?bench=1 script and per-pass timings
    materials/
      buildingMaterial.js  TSL port of night.js: windows, glow, LED surfaces, facade grid, sky reflection
      fountainMaterial.js  TSL port of the fountain's ShaderMaterial
      terrainMaterial.js   aerial photo + emission from the night-lights grid
      surfaceLayers.js     shared TSL layers: wetness, cloud shadow, emissive in physical units
  sky/
    ephemeris.js           astronomy-engine wrapper -> CelestialState
    atmosphere/            params.js, transmittanceLut.js, multiScatterLut.js, skyViewLut.js,
                           froxels.js, composite.js, lightNode.js, cpu.js
    sun.js  moon.js  stars.js  planets.js  milkyWay.js  naturalSky.js (airglow, zodiacal light)
    visibility.js          limiting magnitude from background luminance
    nightlights.js         the VIIRS grid and its samplers (section 11.7)
    lightRegistry.js       every artificial emitter, with hide/move and the lights-out factor
    skyglow.js             artificial fluence volume (GPU); skyglow.cpu.js is its CPU twin
    beam.js                the Luxor Sky Beam as scattered light
    lighting.js            key light, ambient SH, sky environment map
    legacySky.js   (move)  today's dome, fog, DAY/NIGHT tables; deleted in phase 3        main.js:57-64, 83-109, 868-886
  weather/                 (as built in phase 5: also sources.js (upstream URL templates, shared with api/), medium.js
                           (section 7.5, re-exported by derive.js), overrides.js, describe.js (the chip's words), index.js
                           (the on-demand loader in the boot bundle) and client.js (the lazily loaded chunk); the #sky rows
                           are ui/weatherRows.js; fixtures come from scripts/fetch_weather_fixtures.py)
    schema.js              WeatherSample, WeatherSeries, validation
    normalize.js           upstream JSON and CSV -> common units and names (pure; also imported by api/weather.js)
    interpolate.js         sampling a series at a time
    service.js             fetch, cache, overrides
    presets.js             named scenes and scripted sequences
    derive.js              AOD -> aerosol coefficients, visibility -> extinction, METAR layers -> cloud layers
    cloudField.js          layers, weather maps, storm cells; shared by all cloud renderers
    clouds/                shells.js (Low), slabs.js (High), volumetric.js (Ultra), noise.js, shadowMap.js
    precipitation.js       rain shafts, virga, particles, screen-space layers
    wetness.js             film and puddle state from the precipitation history
    lightning.js           strike schedule, bolts, flash light
    dust.js                outflow dust wall
  env/
    environment.js         the facade: composes sim, sky and weather into env.state (section 11)
    nodes.js               the TSL nodes other plans' materials import
scripts/
  build_nightlights.py     VIIRS Black Marble -> public/data/<city>/nightlights-*.bin and data/derived/<city>/nightlights.npy
  build_stars.py           Yale BSC5 -> public/data/sky/stars.bin
  build_sky_textures.py    Milky Way and Moon maps -> public/data/sky/
  calibrate_skyglow.py     runs the sky-glow model at reference sites, writes data/skyglow_report-<city>.json
  build_aerosol_climatology.py   monthly aerosol optical depth -> public/data/<city>/aerosol.json
  fetch_test_fixtures.py   JPL Horizons, METAR, IEM and Open-Meteo samples -> tests/fixtures/
tests/
  unit/  e2e/  bench/  helpers/  fixtures/  reference/  (README.md says what runs where)
```

### 5.3 Data flow

```mermaid
flowchart LR
  subgraph Inputs
    WALL["Wall clock"]
    USER["Transport, sliders, hide/move"]
    API["/api/weather"]
    DATA["Static data: stars, night lights, terrain"]
  end
  subgraph CPU["CPU, once per rendered frame"]
    CLK["SimClock (UTC ms)"]
    TL["Timeline (journeys)"]
    EPH["Ephemeris"]
    WX["Weather sample = interpolate(series) + overrides"]
    REG["LightRegistry"]
    ENV["env.state"]
  end
  subgraph GPU["GPU, only when an input changed"]
    LUT["Atmosphere LUTs"]
    GLOW["Artificial fluence volume"]
    CLD["Cloud maps, cloud shadow"]
    SHD["Shadow cascades, far terrain shadow"]
  end
  FRAME["Frame (section 5.7)"]
  WALL --> CLK
  USER --> CLK
  USER --> WX
  USER --> REG
  API --> WX
  CLK --> TL
  CLK --> EPH
  CLK --> WX
  EPH --> ENV
  WX --> ENV
  REG --> ENV
  DATA --> REG
  ENV --> LUT
  ENV --> GLOW
  ENV --> CLD
  ENV --> SHD
  LUT --> FRAME
  GLOW --> FRAME
  CLD --> FRAME
  SHD --> FRAME
  ENV --> FRAME
  FRAME -->|"async readback: exposure, sky luminance"| ENV
```

### 5.4 Internal interfaces

Signatures are written as TypeScript declarations because that is the most compact unambiguous notation; the code is JavaScript with JSDoc types that import from `src/contracts.d.ts`. The public contracts (clock, timeline, `env`, nodes, shadows, quality) are in section 11 and are not repeated here.

```ts
// src/app/context.js
interface AppContext {
  cityId: string; city: CityConfig;
  renderer: WebGPURenderer; scene: Scene; camera: PerspectiveCamera; controls: OrbitControls;
  events: Emitter<AppEvents>; settings: Settings;
  clock: SimClock; timeline: Timeline; env: Environment; quality: Quality; loop: FrameLoop; modes: ModeRegistry;
}
interface AppEvents {
  'buildings:changed': { hidden: ReadonlySet<string>; moved: ReadonlyMap<string, { dx: number; dz: number }> }; // emitted by interaction/edits.js
  'buildings:rebuilt': { tall: TallEntry[] };            // height cutoff changed (rebuild(), main.js:850)
  'settings:changed': { key: string; value: unknown };
  'mode:changed': { from: string; to: string };
}

// every subsystem in sky/, weather/ and render/ implements this
type Demand = 'idle' | 'ambient' | 'animated' | 'continuous';
interface Subsystem {
  init(ctx: AppContext): void | Promise<void>;
  update(f: FrameInfo): void;          // CPU work for this frame; set uniforms; flag LUTs dirty
  demand(): Demand;                    // vote for the next frame (section 5.5)
  setQuality(p: QualityProfile): void;
  dispose(): void;
}

// src/sky/ephemeris.js  (pure: no renderer and no DOM, three.js only for Vector3 and Matrix3; unit-tested against JPL Horizons)
function createEphemeris(observer: { lat: number; lon: number; elevationM: number }): {
  at(timeMs: number): CelestialState;                          // memoised to 1 s of simulation time
  events(dayStartMs: number): DayEvents;                       // sunrise, sunset, twilights, moonrise, moonset for the scrubber
  eqjToScene(timeMs: number): Matrix3;                         // J2000 equatorial -> scene axes, for stars and the Milky Way
};
interface BodyState { dir: Vector3; azDeg: number; altDeg: number; trueAltDeg: number; distanceM: number; angularRadiusRad: number; magnitude: number }
interface CelestialState {
  sun: BodyState & { eclipsedFraction: number };
  moon: BodyState & { phaseFraction: number; phaseAngleDeg: number; libration: { lonDeg: number; latDeg: number };
                      orientation: Matrix3 /* moon-fixed -> scene */; umbra: number /* 0..1 during a lunar eclipse */ };
  planets: Record<'mercury' | 'venus' | 'mars' | 'jupiter' | 'saturn', BodyState>;
}

// src/sky/atmosphere/index.js
function createAtmosphere(ctx: AppContext): Subsystem & {
  uniforms: AtmosphereUniforms;                                // every medium parameter is a uniform (section 7.4)
  luts: { transmittance: Texture; multiScatter: Texture; skyView: Texture; skyViewCloudy: Texture; froxels: Texture };
  nodes: {
    sky(dirWorld: Node): Node;                                 // vec3 luminance toward infinity
    aerialPerspective(posWorld: Node): Node;                   // vec4: rgb in-scattered luminance, a transmittance
    transmittanceToLight(posWorld: Node, lightDir: Node): Node;
    composite(color: Node, depth: Node): Node;                 // the post node
  };
  cpu: { lightAt(altitudeM: number, lightDir: Vector3, e0Lux: number): { illuminanceLux: number; color: Color } };
};

// src/sky/lightRegistry.js  (section 7.8)
type Distribution = 'garstang' | 'facade' | 'upward' | 'beam';
interface Emitter {
  id: string; buildingId?: string;                             // buildingId links the emitter to hide and move
  position: [number, number, number];                          // world metres
  intensityCd: number;                                         // peak luminous intensity
  distribution: Distribution; color?: [number, number, number];
  inSatellite: boolean;                                        // true: subtracted from the VIIRS base so it is not counted twice
}
interface LightRegistry {
  register(e: Emitter | Emitter[]): () => void;
  setBuildingState(buildingId: string, s: { visible: boolean; dx: number; dz: number }): void;
  readonly version: number;                                    // bumps on any change; sky glow recomputes when it moves
  totals(): { lumens: number; byBuilding: Map<string, number> };
}

// src/sky/skyglow.js
function createSkyglow(ctx: AppContext): Subsystem & {
  fluence: Texture;                                            // rgb: flux vector, a: scalar fluence (lux at cityFactor = 1)
  cpu: { luminance(posWorld: Vector3, dir: Vector3): number;   // cd/m2, artificial part only
         zenith(posWorld: Vector3): { cdM2: number; magArcsec2: number } };
};

// src/weather/service.js
interface WeatherService extends Subsystem {
  setSource(s: { kind: 'live' } | { kind: 'history' } | { kind: 'preset'; id: string }): void;
  setOverride(key: OverrideKey, value: number | null): void;   // null = follow data
  sample(timeMs: number): WeatherSample;                       // interpolated, overrides applied (section 6.4)
  readonly status: { kind: string; observedAtMs: number | null; station: string | null; stale: boolean; attribution: string[] };
}

// src/render/pipeline.js
type StageAt = 'beforeScene' | 'afterScene' | 'afterWorld' | 'beforeBloom' | 'afterAA' | 'afterBloom' | 'overlay';
interface Pipeline {
  render(): void;
  setCamera(camera: Camera): void;      // the active view; shadows, atmosphere and exposure follow it
  addStage(s: { id: string; at: StageAt;
                render?: (renderer: WebGPURenderer, f: FrameInfo) => void;      // draw into your own targets, or run a pass of your own
                node?: (input: { color: Node; depth: Node; bloom: Node }) => Node }): () => void;
  readonly sceneColor: Node;  readonly sceneDepth: Node;  readonly bloom: Node;
  probe(ndcX: number, ndcY: number): Promise<{ luminanceCdM2: number; rgb: [number, number, number] }>;  // scene-referred, before exposure
}
```

### 5.5 Frame order and scheduling

Per rendered frame, in this order (the numbers are the `order` argument of `loop.add`):

| Order | Step | Owner |
|---|---|---|
| 0 | `clock.advance(dtWall)` | sim |
| 10 | `timeline.update()` → each journey's `onProgress(progressS)` | sim; the callback belongs to the drive or flight plan |
| 20 | active mode updates the camera and reports its velocity | mode |
| 30 | `controls.update()` (explore mode only) | interaction |
| 40 | `env.update(frame)`: ephemeris, weather sample, light registry, uniforms, dirty flags, exposure prior | env |
| 50 | shadows: choose key light, refit cascades if the light or camera moved | render |
| 60 | `pipeline.render()` | render |
| 70 | queue async readbacks (exposure meter, sky-view LUT) | render, env |

`FrameLoop` replaces both of today's loops, the `dirty` flag (`main.js:79-81`, `:957-963`) and, from integration v7, the tick in `attractions.js` (`:175-190`), with four tiers. Each subsystem votes; the loop uses the highest vote.

| Tier | Meaning | Who asks for it |
|---|---|---|
| idle | Render only on `invalidate()`; exactly today's behaviour. | Everything, when the clock is paused, nothing is animating and the camera is still. |
| ambient | Render twice a second. | Clock running at up to 60×; clouds drifting; a storm in view with no active flash. |
| animated | Render 30 times a second. | A fountain show within 4 km or an LED surface within 3 km, in view (today's rule in `attractions.js`, kept). |
| continuous | Every animation frame. | Scrubbing; clock faster than 60×; a journey playing; rain at the camera; an active lightning flash; eye adaptation not yet settled; temporal anti-aliasing still converging (16 frames after any change); star twinkle on. |

The loop stops completely while `document.hidden`. `loop.settle()` returns a promise that resolves when no LUT, texture, weather request or readback is pending and the tier has fallen back to idle; tests and `capture.js` await it.

### 5.6 How it plugs into `main.js`

**Phase 0** moves code only (the `(move)` rows in 5.2) and adds the event bus. Four seams are introduced then because every later phase needs them:

1. `interaction/edits.js` emits `buildings:changed` from the two places that change what stands where: `apply()` (`main.js:533-548`) and `place()` (`main.js:552-559`), plus `buildings:rebuilt` from `rebuild()` (`main.js:850-860`). The light registry and the shadow system subscribe. The drive plan calls the same seam `whatif.on('change')`; it is one emitter.
2. `sky/legacySky.js` holds today's dome, fog, lights and `applyNight()` behind a three-function interface (`init`, `apply(state)`, `dispose`), so phase 1 can drive it from the clock and phase 3 can delete it in one commit.
3. `app/hooks.js` builds `window.__skyline` from the context and is covered by a Playwright contract test (T0.5).
4. `main.js` keeps the real `initAttractions` import and call; the landmark tool finds the other hooks across `src/` (taught in phase 0, so no marker comment is needed). `attractions.js` keeps its own animation tick, which only calls `invalidate()`, until integration v7 folds it into the scheduler (T2.11).

**Compatibility that is kept on purpose** (rewritten after review, decision 3):

| Kept | How |
|---|---|
| `settings.night` and `setSetting('night', bool)` | **Pinned state** (the default): exactly today's persisted boolean. `false` is pinned day and `true` pinned night, today's two looks through phase 2; from phase 3, frozen environment states (day: `sunAzAlt [245, 32]`, clear; night: the reference night below). Writing it always selects a pinned look and pauses the clock. **Clock state** (entered from `#sky`, the time keys or `?t=`): reading it returns whether the Sun is more than 6° below the horizon, which is what `attractions.js` (night-only extras) and `paint()` use it for, and it is not persisted. The landmark checker writes it, so its shots are always pinned. |
| The reference night | 19 March 2026 05:00 UTC (10 pm PDT on the 18th): new Moon, Sun 37° below the horizon, clear, seed 1. The pinned night from phase 3. |
| "Classic afternoon" | 23 March 2026 23:08 UTC (4:08 pm PDT). astronomy-engine puts the Sun at azimuth 245.00°, altitude 32.05° then, within 0.05° of today's hard-coded light (`main.js:99` then, `src/sky/legacySky.js` now); 19 September at 22:56 UTC is the other solution. A clock-state instant whose frame can be compared with the pinned day (T1.3). |
| `__skyline.sun` | Still the key `DirectionalLight` (in phase 3 the atmosphere-aware light, same class). |
| `__skyline.attractions`, `attractions.freeze(seconds)` | Unchanged. From integration v7 (T2.11) the shared `clock` uniform (`night.js:17`) is computed from the simulation clock (seconds into the show's loop) while time runs at up to real speed, and from wall time above that, so a given instant always shows the same jets and the same LED frame. |
| Every other `__skyline` member | Unchanged; `perf` was added in phase 0. The contract test (T0.5) lists them. |
| `geometry.attributes.glow`, `.windows`, `.led` | Unchanged names and meaning; the TSL materials read the same attributes. |
| The four integration files | Stay at their paths. Their markers stay at v6 through phases 0 and 1 and move to v7 together with the skill (T2.10); the skill's `assets/skyline/` copies change in the same commit as the files. |

### 5.7 Render pipeline

```mermaid
flowchart TD
  subgraph OnChange["Recomputed only when their inputs change"]
    T["Transmittance LUT 256x64"] --> MS["Multiple-scattering LUT 32x32"]
    MS --> SV["Sky-view LUT 192x108 (sun + moon + artificial + airglow)"]
    EM["Emission mips (VIIRS base + registry emitters)"] --> J["Artificial fluence volume"]
    J --> SV
    CF["Cloud field maps"] --> CS["Cloud shadow map"]
    HF["Terrain height fields"] --> FS["Far terrain shadow"]
    SV --> SH["Ambient SH + sky environment map"]
  end
  subgraph Frame["Every rendered frame"]
    B0["stage: beforeScene (mirror and screen targets)"] --> SM["Shadow cascades (refit on demand)"]
    SM --> SC["Scene pass: HDR colour, depth; normal, roughness, velocity as MRT on High and Ultra"]
    SC --> RF["Wet-surface reflections (SSR; High and Ultra)"]
    RF --> AP["Atmosphere composite: froxel aerial perspective on geometry; sky-view LUT, Sun, Moon, planets, stars, Milky Way on far pixels"]
    AP --> CL["Clouds and dust wall (shells / slabs / volumetric)"]
    CL --> PR["Rain shafts, rain particles, lightning bolts"]
    PR --> X0["stage: afterWorld (a cabin or cockpit pass)"]
    X0 --> X1["stage: beforeBloom"]
    X1 --> AA["TRAA (Ultra) or MSAA resolve"]
    AA --> X3["stage: afterAA"]
    X3 --> BL["Bloom"]
    BL --> X2["stage: afterBloom"]
    X2 --> EX["Exposure meter -> eye adaptation"]
    EX --> TM["AgX tone map, sRGB output"]
    TM --> OV["stage: overlay"] --> OUT["Canvas"]
  end
  SV --> AP
  J --> AP
  J --> CL
  CS --> SC
  FS --> SC
  SH --> SC
```

Two rules for anyone writing a pass in this graph:

- **Reconstruct view rays from the camera's inverse projection matrix, never from `fov` and `aspect`.** `resize()` applied a view offset for the side panel on 10 November; it no longer does, but a mode (the window seat, a mirror) may set one, and the inverse projection is right either way.
- **Everything written to the HDR target is luminance in cd/m² multiplied by the current exposure** (pre-exposure, section 7.2). A pass that adds light multiplies by `env.nodes.exposure`; a pass that only attenuates does not.

---

## 6. Data sources and pipelines

"Live call" below means the endpoint was called for Las Vegas while writing this plan (10 November 2026) and the stated fields and headers were observed in the response.

### 6.1 Runtime sources (weather)

| Source | Endpoint | Gives | History | CORS | Limits and terms | Checked |
|---|---|---|---|---|---|---|
| **Open-Meteo Forecast** | `https://api.open-meteo.com/v1/forecast` | `current` and `hourly`: `temperature_2m`, `relative_humidity_2m`, `dew_point_2m`, `surface_pressure`, `cloud_cover`, `cloud_cover_low/mid/high`, `visibility`, `wind_speed_10m`, `wind_direction_10m`, `wind_gusts_10m`, `precipitation`, `rain`, `showers`, `weather_code`, `cape`, `lifted_index`, `convective_inhibition`, `freezing_level_height`, `boundary_layer_height`, `is_day`, pressure-level winds such as `wind_speed_700hPa`. `timeformat=unixtime`, `wind_speed_unit=ms`. | `past_days` up to 92; `forecast_days` up to 16 (this plan uses 7) | `access-control-allow-origin: *` | Free tier: "Less than 10'000 API calls per day, 5'000 per hour and 600 per minute", non-commercial use only, data under CC BY 4.0. Calls are weighted: the response carried `X-RateLimit-Cost: 3.2`, `X-RateLimit-Limit: 600`, `X-RateLimit-Window: 60`. | Live call; terms page |
| **Open-Meteo Historical** | `https://archive-api.open-meteo.com/v1/archive` | The same hourly names. Returned for 1940-01-01, 1955-07-14 and 2023-07-21: temperature, humidity, dew point, pressure, total and low/mid/high cloud cover, wind, gusts, precipitation, `weather_code`, `boundary_layer_height`. **Null on every date tried: `visibility`, `cape`, `lifted_index`, `freezing_level_height` and every pressure-level variable.** `weather_code` never reports a thunderstorm here, and `showers` stays zero in convective rain. | "data dating back to 1940"; ERA5 0.25° "Daily with 5 days delay"; ERA5-Land 0.1° from 1950; ECMWF IFS 9 km from 2017; default "Best Match" blends them | `*` | Same terms. Cost 1.8 per one-day call. | Live calls; docs |
| **Open-Meteo Historical Forecast** | `https://historical-forecast-api.open-meteo.com/v1/forecast` | Archived forecast-model output with the forecast API's variable set. Non-null at Las Vegas: visibility, CAPE, lifted index and freezing level from July 2018; pressure-level winds from July 2021; boundary-layer height only recently (null in 2023, present in 2025). | "Coverage starts around 2022" in the docs; older model runs reach back to 2018 | `*` | Same terms. | Live calls; docs |
| **Open-Meteo Air Quality** | `https://air-quality-api.open-meteo.com/v1/air-quality` | `aerosol_optical_depth` ("at 550 nm of the entire atmosphere"), `dust` (µg/m³ near the surface), `pm10`, `pm2_5` | CAMS global, 0.4°, "August 2022 onwards". Null on dates tried in 2013, 2020 and early 2022; the first non-null hour is 2022-08-04T00:00. Forecast 5 days. | `*` | Same terms; CAMS attribution required. | Live calls; docs |
| **aviationweather.gov Data API** | `https://aviationweather.gov/api/data/metar?ids=KLAS&format=json&hours=N` | Per observation: `obsTime`, `temp`, `dewp`, `wdir`, `wspd` (kt), `wgst`, `visib` (statute miles, `"10+"` when censored), `altim` (hPa), `wxString`, `clouds[{cover, base}]` (ft above ground), `rawOb`, `elev` (662 m). `wdir` can be the string `"VRB"`; `clouds[]` drops the `CB` and `TCU` suffixes, which survive only in `rawOb`. | "up to the previous 30 days" | **None.** "Cross-origin resource sharing is not permitted at this time." No CORS header was returned. | "All requests are rate limited to 100 requests per minute"; a custom User-Agent is requested; at most 400 rows per call; an unknown query parameter is an HTTP 400. `cache-control: max-age=60`. Public domain (US government). | Live call; docs |
| **NWS API** (fallback for live observations) | `https://api.weather.gov/stations/KLAS/observations/latest` | `visibility`, `cloudLayers`, `presentWeather`, `rawMessage`, temperature, wind, pressure | About a week | `access-control-allow-origin: *` | Requires a User-Agent (an empty one is a 403). Decoded fields can stay null for a while after an observation, so `rawMessage` is parsed. `cache-control: public, max-age=282, s-maxage=300` observed. Public domain. | Live call |
| **Iowa Environmental Mesonet ASOS archive** | `https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?station=LAS&data=all&year1=…&tz=Etc/UTC&format=onlycomma&report_type=3&report_type=4` | CSV: `valid, tmpf, dwpf, relh, drct, sknt, p01i, alti, mslp, vsby, gust, skyc1-4, skyl1-4, wxcodes, metar` (the raw report with remarks) | Station LAS, network NV_ASOS: "Archive Begin: 1948-12-18". No rows for July 1940 or July 1948; hourly rows for July 1950, 1960, 1975, 2023. Uneven: three-hourly only in 1965–72, almost nothing in 1988, no cloud heights before 1973, visibility capped at 10 miles from 1996. | `Access-Control-Allow-Origin: *` | "A 1 second per-IP throttle is now in place"; cap of "1,000 station years" per request; scripted use is documented at `asos.py?help`. Its disclaimer calls the data "in the public domain" and says attribution "would be appreciated". | Live calls; station page |

Checked again on 22 November 2026, while recording the phase 5 fixtures: the archive's "best match" returned hours up to the current day (the forecast models fill the gap ERA5 leaves), so a month that has not ended needs no second source; ERA5's first hours (1 January 1940 before 07:00 UTC) have no gusts or accumulations; aviationweather.gov's `rawOb` begins with `METAR `; the NWS API's `rawMessage` was empty for every recent KLAS observation, so its decoded fields are used. From this machine aviationweather.gov timed out at 4 s twice in a dozen calls (it answers in 0.2 s otherwise), and the NWS API stood in.

Seven findings shape the design:

1. **The archive is thin.** For past dates it has no visibility, no convective indices, no freezing level and no winds aloft, and neither history API ever reports a thunderstorm code at Las Vegas. Visibility and thunder therefore come from the archived observation (which before 1996 is not capped at 10 miles: July 1975 reports "35SM"; and whose remarks carry lines such as `TCU DSNT NE-SE`). Winds aloft come from the Historical Forecast API from mid-2021 and are otherwise extrapolated from the surface wind; they only steer cloud drift.
2. **Aerosol optical depth exists only from 4 August 2022.** Earlier dates use a monthly climatology built from the same source (T5.4). Its seasonal means so far are 0.07 in winter, 0.11 in spring, 0.10 in summer and 0.07 in autumn (median 0.07, 90th percentile 0.15); the nearest AERONET site, Frenchman Flat 104 km to the north-west, gives 0.04, 0.08, 0.09 and 0.06 at 500 nm for 2006–2015. The chip labels it "aerosols: climatology".
3. **The aerosol feed does not see dust storms.** Its dust value was zero during the blowing-dust event of 8 September 2022. Dust walls come from observations and presets only.
4. **Observations begin on 18 December 1948 and are uneven.** From 1940 to 1948 the state is reanalysis only, with cloud bases estimated from the model's level fractions; the same applies to any later hour without a report, and the chip says so. *Checked 22 November 2026:* that is Las Vegas. For Salt Lake City the archive also serves hourly reports from January 1940 rebuilt from NOAA's GHCNh (their remarks end `IEM_GHCNH`; `AUTO` and `AO2` in them are not real): temperature, dew point, wind and pressure, now and then visibility and smoke, never the sky. The fusion uses them for the surface and the model for the clouds.
5. **The forecast model changes under the same name.** At Las Vegas "best match" is the HRRR model today; Open-Meteo's docs say "the HRRR and NAM weather models will be discontinued at the end of November 2026", and its replacement reads about 2 °C cooler and 40 % lower in visibility; beyond 48 hours forecast visibility is pinned at 24,140 m. The normalizer therefore never assumes a model, visibility is derived from aerosols whenever no observation gives it, and tests run on recorded fixtures.
6. **Open-Meteo warns about exactly this hosting setup.** Its terms say: "If you are using providers like Vercel, Netlify, Render, or Google Sheets you might be rate-limited earlier then expected", because limits are applied per IP address and a function shares its addresses with other tenants. Section 6.3 is designed around that sentence.
7. **Las Vegas, for presets and defaults.** The Weather Service's south-western offices define the monsoon as 15 June to 30 September, and its Las Vegas office notes that in southern Nevada it "typically begins around early July". The 1971–2000 normals give 12.8 thunderstorm days a year, 3.8 in July and 3.7 in August. Thunderstorm cloud bases at the airport have a median of 8,500 ft above ground and are "most often identified with virga". Summer humidity at 4 pm is 11 to 18 %; the sun shines 85 % of the possible time; and from 1950 to 1995, when observers still reported it, daytime visibility was 30 miles or more in 92 % of reports.

### 6.2 Build-time data (checked in, like today's terrain)

All scripts follow the existing convention: PEP 723 inline dependencies, run with `uv run scripts/<name>.py <city>`, read `data/cities.json`, cache downloads under `data/raw/` (git-ignored), write small binary grids with a JSON sidecar.

| Product | Source and licence | Script → output | Size |
|---|---|---|---|
| **Night lights** | NASA Black Marble **VNP46A4**, "VIIRS/NPP Lunar BRDF-Adjusted Nighttime Lights Yearly L3 Global 15 arc second Linear Lat Lon Grid": yearly, moonlight- and atmosphere-corrected radiance in nW·cm⁻²·sr⁻¹ in the Day/Night Band (0.5–0.9 µm). HDF5, 2,400 × 2,400 cells per 10° tile (about 464 m × 375 m at Las Vegas; the sensor's own footprint is 742 m). Collection 2 (archive set 5200), 2012 to 2025. Layers used: `NearNadir_Composite_Snow_Free` (view zenith 0–20°), `OffNadir_Composite_Snow_Free` (40–60°) and `AllAngle_Composite_Snow_Free`, each with `_Num`, `_Quality` (0 good, 1 poor, 2 gap-filled) and `_Std`, under `HDFEOS/GRIDS/VIIRS_Grid_DNB_2d/Data Fields/`. Fill value −999.9; radiances under 0.5 are stored as zero. Download `https://ladsweb.modaps.eosdis.nasa.gov/archive/allData/5200/VNP46A4/<year>/001/<file>` with an Earthdata bearer token (valid 60 days) in `EARTHDATA_TOKEN`; directory listings are public (append `.json`). Licence CC0; citation requested (doi:10.5067/VIIRS/VNP46A4.002). | `build_nightlights.py` → `nightlights-metro.bin`, `nightlights-region.bin`, `nightlights.json`; and, for the drive plan's pipeline, `data/derived/<city>/nightlights.npy` + `.json` | about 0.3 MB each, gzipped |
| **Street lamps** | The Clark County, City of Las Vegas, Boulder City and Henderson street-light inventories (about 131,000 lamps with wattage and lamp type), treated as public domain by the decision in section 2.3. The drive plan owns their ingest (`scripts/build_lights.py`, its section 6.6). | This plan reads that pipeline's per-cell summary: street-lamp lumens by lamp class on the night-lights grid (section 11.7) | about 50 kB |
| **Stars** | Yale Bright Star Catalogue, 5th revised edition (Hoffleit and Warren 1991; CDS catalogue V/50): "9110 objects, of which 9096 are stars", "brighter than magnitude 6.5"; B1900 and J2000 positions, proper motions, V, B−V; `catalog.gz` is 561 kB. Its ReadMe states no licence or restriction. | `build_stars.py` → `public/data/sky/stars.bin`, `stars.json` | 109 kB |
| **Faint sky** | NASA SVS "Deep Star Maps 2020" (item 4851): the `milkyway` layer (no star brighter than about V 11.5) and the `hiptyc` bright-star layer, celestial coordinates, OpenEXR half float, linear, 4K to 64K (35 MB and 20 MB at 4K). "All of our content is in the public domain (unless otherwise noted)"; credit "NASA/Goddard Space Flight Center Scientific Visualization Studio" and, for the Gaia data inside, ESA/Gaia/DPAC. | `build_sky_textures.py` → `milkyway-2k.jpg`, `milkyway-4k.jpg` (both layers composed, section 7.7), `sky.json` (encoding and calibration scale) | 0.5 MB, 2 MB |
| **Moon** | NASA SVS "CGI Moon Kit" (item 4720): colour map from Lunar Reconnaissance Orbiter data at 2k to 16k, centred on 0° longitude (a new version replaced the 2019 map in December 2025; `lroc_color_2k.jpg` is the 2025 map, checked 22 November 2026). Public domain, credit requested. | `build_sky_textures.py` → `moon-1k.jpg` | 150 kB |
| **Aerosol climatology** | Open-Meteo Air Quality (CAMS), August 2022 onward, fetched once at build time | `build_aerosol_climatology.py` → `public/data/<city>/aerosol.json` | 1 kB |
| **Sky-glow calibration** | Measured zenith brightness around Las Vegas from the National Park Service's night-sky programme (Duriscoe et al. 2007 and 2018) and from Globe at Night (CC BY 4.0), listed in section 8.3. Optional second opinion: the world atlas raster of Falchi et al. 2016 (a 2.9 GB GeoTIFF on a 30″ grid, artificial zenith brightness in mcd/m², CC BY-NC 4.0, obtained by a data request to GFZ; build-time use only, never committed). | `calibrate_skyglow.py` → constants in `lights.json`, report in `data/skyglow_report-<city>.json` | — |
| **Test fixtures** | JPL Horizons API (`https://ssd.jpl.nasa.gov/api/horizons.api`: no key, one request at a time, no browser use), the US Naval Observatory API (`https://aa.usno.navy.mil/api/rstt/oneday`), plus recorded responses from the sources in 6.1 | `fetch_test_fixtures.py` → `tests/fixtures/` | about 1 MB |

**`build_nightlights.py` in detail.**

1. Tiles: `h = floor((lon + 180) / 10)`, `v = floor((90 − lat) / 10)`. Las Vegas (36.11° N, 115.17° W) is in **h06v05**, which spans 120–110° W and 30–40° N and therefore also holds the whole ±420 km region; the 2023 file is `VNP46A4.A2023001.h06v05.002.<production time>.h5`, 115 MB. Salt Lake City (40.77° N) sits near the v04/v05 and h06/h07 boundaries, so the script mosaics up to four tiles.
2. Read `NearNadir_Composite_Snow_Free` as radiance R and `OffNadir_Composite_Snow_Free` as R₄₀₋₆₀, with their `_Quality` layers; where near-nadir quality is poor, fall back to `AllAngle_Composite_Snow_Free`. Take the median of the three most recent full years to suppress construction and outages.
3. Resample from the 15″ grid to local metres with the same transverse Mercator projection string that `terrain.json` records.
4. Encode as `uint16` with a square-root curve, `R = (v / 256)²`. One integer then spans the product's whole range, from its 0.5 floor to far beyond 6,553.5 nW·cm⁻²·sr⁻¹, which collection 2 can hold because it stores floats.
5. Write a second channel, the off-nadir to near-nadir ratio, clipped to 0–4 and stored as `uint8`. It is the satellite's own evidence of how much light leaves at low angles (lit façades, signs) and sets the Garstang parameter F per cell (section 7.8).
6. Sidecar: grid origin, step, encoding, product, years, tiles, overpass time (about 01:30 local), band, citation.
7. For the drive plan's lamp fit, which runs in Python: `data/derived/<city>/nightlights.npy` (float32, rows south to north, 500 m cells, covering at least x −60 to 50 km and y −65 to 50 km for Las Vegas) with a `nightlights.json` carrying the keys that plan reads: `product, year, units, x0, y0, cell, nx, ny, frame, overpassLocal, band`.

### 6.3 The serverless function

**Design goal:** one small function that gives every visitor the same fused, normalized weather, while sending almost nothing upstream from Vercel's shared addresses.

**File and runtime.** `api/weather.js`, a web-standard handler (`export default { fetch(request) { … } }`, the form Vercel's docs recommend for projects without a framework; `"type": "module"`, which the repo's `package.json` already has, is what makes a `.js` function an ES module). Node.js runtime, the default; Vercel now recommends it over Edge. No `vercel.json` is needed. One file is one function, and the Hobby plan allows 12 per deployment; this plan uses one. Hobby's limits (2 GB, 300 s, a 4.5 MB response body, a million invocations a month) are far above what this needs; `export const config = { maxDuration: 15 }`. Hobby is for "non-commercial, personal use only", the same condition as assumption A1.

**Endpoints.**

| Request | Returns | CDN cache |
|---|---|---|
| `GET /api/weather?city=lv&live=1` | Observations for the last 24 hours, model hours from −24 h to +7 days (built: `forecast_days=8`, so the date picker's week ahead has data; the plan first said +48 h and 6 hours of reports), aerosols | `Cache-Control: public, max-age=60, s-maxage=300, stale-while-revalidate=900, stale-if-error=86400` |
| `GET /api/weather?city=lv&month=1975-07` | One calendar month (UTC) of hourly model data and every archived observation | Complete, and the month closed more than 90 days ago: `s-maxage=31536000`. Complete otherwise: `s-maxage=86400` (reanalysis is revised for a few months). |
| Any response in which a source failed | Whatever was fetched, with `meta.partial: true` | `s-maxage=300, stale-while-revalidate=3600`, whatever the month's age (decision 5 after review), so a gap is retried within minutes instead of being cached for a year. |

History is served **by month**, not by day: a visitor scrubbing through a year costs twelve upstream requests, each cached for every later visitor, instead of 365. A month of the fields in 6.4 is an estimated 100 to 150 kB gzipped; the client keeps it in memory. For months from July 2021 the function also asks the Historical Forecast API for what the archive lacks (winds aloft, freezing level, convective indices).

**What it does.**

1. Validate. `city` must be a key of `cities.json` (imported at build time); `month` must match `^\d{4}-\d{2}$` and lie between 1940-01 and the current month. Anything else is a 400. No request value is ever placed in an upstream URL except through that allow-list, which rules out request forgery.
2. Fetch upstreams in parallel, each with a 4-second timeout and its own `try/catch`: Open-Meteo (forecast or archive, and air quality), observations (aviationweather for live, falling back to the NWS API; IEM for history). A descriptive `User-Agent` without personal data is sent to the government APIs. Requests to the Iowa archive are serialized, because it throttles to one a second per address; the aviationweather URL is built from a fixed template, because it rejects any parameter it does not know.
3. Normalize units and names with the shared pure functions in `src/weather/normalize.js` (also used by the browser fallback and the unit tests). The function does **no** fusion or interpretation; that lives in `src/weather/derive.js` so live, history and fallback behave identically.
4. Respond with the envelope the repo's API convention asks for:

```ts
interface WeatherResponse {
  success: boolean;
  data: { city: string; fromMs: number; toMs: number; model: ModelHour[]; observations: Observation[]; aerosol: AerosolHour[] } | null;
  error: string | null;
  meta: { sources: { id: 'open-meteo' | 'open-meteo-air' | 'aviationweather' | 'nws' | 'iem'; ok: boolean; reason?: string; fetchedAtMs: number }[];
          attribution: string[]; generatedAtMs: number; partial: boolean };   // partial: some source failed (short cache)
}
```

**Failure and rate-limit behaviour.**

- Each source fails alone: a missing source sets `ok: false` and `meta.partial: true`, and the rest is still returned with `success: true` under the short cache of the table above. All sources failing returns 502 with `success: false`, which the CDN does not cache; `stale-if-error` keeps serving the last good answer for a day.
- If Open-Meteo answers 429 to the function (the shared-address case its terms warn about), the response says so in `meta`, and **the browser then asks Open-Meteo directly**. That path is open (`access-control-allow-origin: *`), is counted against the visitor's own address, which is the use the free tier is meant for, and runs through the same normalizer. The function remains the first choice because a CDN hit is one fast request that gives all visitors identical data, which shared links and tests need.
- Upstream volume from Vercel, worst case per region with traffic: live, 12 requests per hour per city (weighted cost about 5 each against 5,000 per hour); history, one per city-month ever requested per deployment. The CDN cache is keyed by the request URL within one deployment, and is regional and best-effort ("it may be evicted"), and is cleared by a new deployment, so these are upper bounds per region, not global.
- Secrets: none today. If the project ever becomes commercial, `OPEN_METEO_API_KEY` in Vercel's environment switches the function to the paid host and the browser fallback is disabled so the key never reaches the client.

**Local development.** `vite.config.js` gets a twenty-line dev middleware that routes `/api/weather` to the same handler, so `pnpm dev` works without the Vercel CLI. Tests call the handler directly with a mocked `fetch`.

**As built (phase 5).** The logic is `api/_lib/handler.js`; `api/weather.js` only wires it. "Partial" means a kind of data is missing (model hours, aerosols, observations): aviationweather.gov failing while the NWS API answers is complete. Parameters other than `city`, `live` and `month` are ignored (never used); a parameter given twice is a 400. The User-Agent is `interactive-skyline-weather/1.0`, with `(WEATHER_CONTACT)` appended when the deployment sets that variable; nothing personal is in the code. The browser asks Open-Meteo directly not only on a 429 but whenever the function cannot be reached or answers with something that is not its envelope (as under `vite preview`, which serves the app page for any path). The function has not been deployed from this branch.

### 6.4 The normalized weather state

SI units throughout; times in UTC milliseconds; heights in metres above mean sea level unless suffixed `Agl`.

```ts
interface WeatherSample {               // one instant, after fusion (derive.js) and overrides
  t: number;
  source: { surface: 'metar' | 'model' | 'preset'; clouds: 'metar' | 'model' | 'preset'; aerosol: 'cams' | 'climatology' | 'preset' };
  tempC: number; dewPointC: number; rh: number;            // rh 0..1
  pressureHPa: number;                                     // at the ground (station pressure), not reduced to sea level
  wind: { dirDeg: number; speedMs: number; gustMs: number };          // at 10 m; dirDeg is where the wind comes from
  windAloft: { level: 850 | 700 | 500 | 300; dirDeg: number; speedMs: number }[];
  visibilityM: number; visibilityCensored: boolean;        // true when the report said "10SM" or more
  aerosol: { aod550: number; angstrom: number; dustUgM3: number; pm25UgM3: number; layerHeightM: number };
  clouds: CloudLayer[];                                    // at most four, lowest first
  precip: { rateMmH: number; kind: 'none' | 'drizzle' | 'rain' | 'snow' | 'virga' | 'hail'; convective: boolean; virgaBaseM: number | null };   // snow added in phase 5 (Salt Lake City)
  storm: { thunder: boolean; flashRatePerMin: number; cells: number; capeJKg: number | null };
  dustWall: { active: boolean; bearingDeg: number; distanceM: number; speedMs: number; heightM: number } | null;
  wxCodes: string[];                                       // raw present-weather groups and decoded remarks, for the chip and for debugging
}
interface CloudLayer { genus: 'cu' | 'tcu' | 'cb' | 'sc' | 'st' | 'ac' | 'as' | 'ci' | 'cs'; baseM: number; topM: number; cover: number /* 0..1 */ }
interface WeatherSeries { city: string; fromMs: number; toMs: number; model: ModelHour[]; observations: Observation[]; aerosol: AerosolHour[] }
```

**Fusion rules** (`derive.js`), applied at the sample time:

| Quantity | Rule |
|---|---|
| Temperature, dew point, pressure, wind | Observation if one lies within 40 minutes (within 100 minutes in the three-hourly years), linearly interpolated between observations; else model. A `VRB` wind keeps the previous direction. |
| Winds aloft | Model levels where they exist (forecasts, and history from July 2021); otherwise the surface wind turned 20° clockwise and scaled with height by a power law. Used only for cloud drift. |
| Visibility | Observation when below 10 miles or uncensored; otherwise derived from aerosols (section 7.5), and never less than 10 miles when the report said 10 miles or more. Blowing dust (`DU`, `SS`, `DS`, `BLDU`) with a reported visibility sets the near-surface dust to what that visibility implies. |
| Cloud layers up to 3.7 km above ground | Observation: `FEW` 0.19, `SCT` 0.44, `BKN` 0.75, `OVC` 1.0 at the reported base (bases are in the record from 1973; before that only the amount). Automated stations report `CLR` for "nothing below 12,000 ft", so `CLR` says nothing about higher cloud. |
| Higher cloud | Observation if a staffed report includes it (today's 07:56Z report reads `BKN250`); otherwise the model's mid and high cover as altocumulus near 5 km and cirrus near 10 km. |
| Genus and tops | From base height, cover, season and convective evidence: `TCU` or `CB` in the raw report or its remarks (the decoded layers drop them), thunder, or model `showers` > 0 give convective genera with tops from the freezing level and layer depth, and a base of 2.6 km above ground (the airport's median for thunderstorm reports) when none is reported; stable low layers give stratus or stratocumulus. |
| Aerosols | CAMS when available, else climatology; `layerHeightM` from the model's boundary-layer height, clamped to 300–4,500 m. |
| Rain | Observation code and hourly `p01i` for occurrence and amount; the model's `precipitation` for the rate curve within the hour. `VIRGA` in remarks, or rain aloft with a dew-point depression over 20 °C and no gauge total, gives `kind: 'virga'`. |
| Thunder | `TS`, `VCTS` or `LTG` in the report: flash rate 1 (distant), 6 (at the station) or 20 per minute (`+TSRA`). In forecasts, CAPE over 800 J/kg with precipitation, or `weather_code` 95–99 if it ever appears (the history APIs never report one here). |
| Dust wall | `DS`, `SS`, or `BLDU` with gusts over 18 m/s while thunder is reported nearby; otherwise only from presets. The aerosol feed's dust value is not used for this. |

**Interpolation** between hours: linear for scalars; shortest arc for directions; cloud layers matched by height band and cross-faded; codes held until the next report. **Overrides** are a sparse layer on top (`setOverride('aod550', 0.4)`), never written into the data. **Presets** are complete `WeatherSample`s, optionally with a scripted timeline (the monsoon sequence). **Seed:** everything stochastic downstream (cloud placement, cells, strikes, puddles) derives from `rand(seed, …)`; the seed defaults to a hash of the UTC date so a given day always looks the same, and `?seed=` or `env.freeze` pins it.

---

## 7. Techniques

Each subsection gives the chosen technique, why, what was rejected, and anything an implementer must not miss. The feature matrix by preset is in 7.14.

### 7.1 Renderer: one `WebGPURenderer`, two backends, TSL everywhere

**Chosen.** `WebGPURenderer` from `three/webgpu` for every visitor. It uses its WebGPU backend when `navigator.gpu` yields a hardware adapter and falls back to its own WebGL2 backend otherwise; the fallback is built in (`three/src/renderers/webgpu/WebGPURenderer.js:57-73`, which logs "WebGPU is not available, running under WebGL2 backend"). All custom shading is written once in TSL and compiled by three to WGSL or GLSL.

Checked in the installed r187 source and examples:

| Need | r187 facility | Where |
|---|---|---|
| Force a backend | `new WebGPURenderer({ forceWebGL: true })` | `WebGPURenderer.js:41` |
| HDR by default | `outputBufferType = HalfFloatType` | `renderers/common/Renderer.js:144` |
| Depth precision over 0.1 m to 600 km | `reversedDepthBuffer: true`; on WebGL2 it needs `EXT_clip_control`, else three warns and falls back, and this plan then enables `logarithmicDepthBuffer` | `webgl-fallback/WebGLBackend.js:268-284`; examples `webgpu_reversed_depth_buffer`, `webgpu_camera_logarithmicdepthbuffer` |
| Precision far from the origin | `renderer.highPrecision = true` (CPU-composed model-view matrices) | `Renderer.js:1539-1567` |
| Post-processing graph | `RenderPipeline` (named `PostProcessing` before r183; the old name warns) | `renderers/common/RenderPipeline.js`, `PostProcessing.js:5` |
| Shadows refreshed on demand | per light: `light.shadow.autoUpdate = false`, then `light.shadow.needsUpdate = true`. The global `renderer.shadowMap.autoUpdate` used today (`main.js:55`) does not exist here; `shadowMap` has only `enabled`, `transmitted`, `type` | `nodes/lighting/ShadowNode.js:806-824`; `Renderer.js:807-811` |
| Cascades | `CSMShadowNode` (N cascades; `practical`, `uniform`, `logarithmic` or `custom` splits; fade; texel-snapped centres) | `examples/jsm/csm/CSMShadowNode.js:73-112`, `:566-568` |
| Bloom, TRAA, SSR, light shafts, FXAA/SMAA | `BloomNode`, `TRAANode`, `SSRNode`, `GodraysNode`, `FXAANode`, `SMAANode` | `examples/jsm/tsl/display/` |
| Tone mapping | ACES Filmic, AgX, Neutral as TSL functions | `nodes/display/ToneMappingFunctions.js:86`, `:138`, `:173` |
| GPU readback | `renderer.readRenderTargetPixelsAsync()` | `Renderer.js:3576` |
| Lambert, Basic, Line materials | converted to node materials automatically; `MeshLambertNodeMaterial` etc. for custom nodes | `materials/nodes/` |

**What happens to today's custom shaders.** None of them can run as they are: `onBeforeCompile` is never called by `WebGPURenderer`, and `ShaderMaterial` is rejected (section 3.2). `night.js` (windows, glow, LED surfaces, façade detail) and the fountain's `ShaderMaterial` (`fountain.js:311`) are ported to TSL node materials (7.12). The gradient sky dome (`main.js:84-93`) is replaced, first by a TSL equivalent for parity in phase 2, then by the atmosphere in phase 3.

**Who gets which backend.** WebGPU is on by default in Chrome and Edge since 113 (Windows, macOS, ChromeOS; Android 12+ since 121; Linux only on Intel Gen12+ since 144 and NVIDIA on Wayland since 147), in Safari since 26.0 (macOS 26 and iOS 26), in Firefox on Windows since 141 and on Apple-silicon Macs since 147. Firefox on Linux, Android and Intel Macs has not shipped it. caniuse counts 86.8 % of global use with full support. Everyone else, roughly one visitor in eight, runs the WebGL2 backend, so it is a first-class target and not an afterthought.

**What three itself says.** The r187 manual still describes `WebGPURenderer` as "in an experimental state although its maturity level has been greatly improved", adds that with it "you will encounter missing features or a better performance with `WebGLRenderer`", and calls `WebGLRenderer` "the recommended choice for pure WebGL 2 applications" with "no plans to add larger new features". That is the honest price of the locked decision, and why phase 2 starts with a measured spike (T2.0) and keeps the classic renderer reachable until phase 3.

**Two speed gates.** At the spike, unoptimised, frame time on the WebGL2 backend must be within **25 %** of the classic renderer's on the same machine; to ship phase 2 it must be within **15 %**. Both are measured with the performance suite (8.7). *Corrected in phase 2:* not against the committed baselines, which another session's load can move by more than the gate, but in the same run: `pnpm test:perf:ab` loads both renderers side by side and times them in alternation, as throughput (frames submitted back to back, ended by a wait for the GPU), because GPU timer queries on ANGLE Metal follow the GPU's clock for a frame timed alone (`docs/plans/notes/01-phase2-spike.md`).

**If the spike says no: the WebGL fallback** (decision 7 after review). Phases 0, 1 and 5 stand unchanged. The app stays on `WebGLRenderer`; phases 3 and 4 are built on `@takram/three-atmosphere`'s WebGL path with pmndrs `postprocessing`, behind the same `env` and `createAtmosphere` contracts (section 5.4), so the other plans see no difference in interface; WebGPU-only features (the compute fast paths, timestamp queries) are dropped; clouds are re-planned; the spike is re-run on each new three release. This fallback is named here and not planned in detail: if it is triggered, it gets its own planning pass before phase 3 starts.

**Rejected.**

| Alternative | Why not |
|---|---|
| Keep `WebGLRenderer` for everyone, with its newer `setEffects()` and half-float output (r182), takram's WebGL atmosphere and clouds, and pmndrs `postprocessing` | This is the path three's own `webgl_loader_3dtiles` example takes today and the shortest route to a physically based sky. It is WebGL only, which the locked decision rules out; pmndrs `postprocessing` (6.39.6, Zlib, peer `three >= 0.168.0 < 0.188.0`) has no `WebGPURenderer` path ("will move to WebGPU when the `WebGPURenderer` officially replaces the `WebGLRenderer`", its maintainer); and it keeps the app on `onBeforeCompile` string patching, which breaks silently when three's shader chunks change. |
| Two renderers: `WebGLRenderer` for WebGL2 devices, `WebGPURenderer` for the rest | Two post-processing stacks, so every effect in this plan is written and validated twice. `WebGLNodesHandler` (r184) lets node materials run inside the classic renderer, but its header lists "WebGPU postprocessing stack not supported", "MRT not supported" and "Fog / environment do not automatically update", and the post stack is most of this plan. |

**Backend selection** (`render/renderer.js`), in this order: `?backend=webgl|webgpu` if present; no `navigator.gpu` → WebGL2, decided synchronously; `requestAdapter()` returns null or a fallback (software) adapter → WebGL2; otherwise WebGPU. A device-lost event rebuilds the renderer once on WebGL2 and shows a notice. *As built in phase 2:* it reloads the page once with `?backend=webgl&lost=1` (the scene, its GPU resources and unsaved edits are not carried over); rebuilding in place is left for later.

**Differences between the backends that this plan designs around.** The WebGL2 backend has no storage textures and only transform-feedback "compute", so nothing here requires a compute shader: every LUT, volume and simulation is a fragment pass into a render target, with a 2D atlas wherever a 3D target would be needed (froxels, sky-glow volume). Where a compute path is clearly better (3D noise generation, a luminance histogram) it is an optional WebGPU-only fast path behind the same interface. Timestamp queries exist only on WebGPU with the `timestamp-query` feature; on WebGL2 the bench falls back to frame deltas.

### 7.2 HDR pipeline, light units, exposure

**Chosen.** A scene-referred pipeline in photometric units with pre-exposure.

- **Units.** Illuminance in lux, luminance in cd/m², intensity in candela, flux in lumens. `core/units.js` is the only place conversion constants live. Anchors from the Frostbite notes, used as sanity checks throughout: the Sun's disc about 1.6 × 10⁹ cd/m², a clear sky about 8,000, an overcast sky about 2,000, the Moon's disc about 2,500; sunlight on a perpendicular surface about 123,000 lux and skylight 14,000 to 29,000 lux in their summer measurement.
- **Pre-exposure.** The HDR target is 16-bit float, whose largest value is 65,504, while the Sun's disc is about 1.6 × 10⁹ cd/m² and a moonless sky about 2 × 10⁻⁴: thirteen orders of magnitude. Everything that emits or reflects light is therefore multiplied by the current exposure before it is written (`env.nodes.exposure`; light intensities are scaled on the CPU each frame). The buffer then holds values near 1 for whatever the eye is adapted to, at day or night, and tone mapping runs with exposure 1.
- **Exposure value.** `EV100 = log2(L_avg · 100 / 12.5)`, so `L_avg = 2^(EV100 − 3)` cd/m²; `exposure = 1 / (1.2 · 2^EV100)`. These are equations 67 and 69 and listing 28 of Lagarde and de Rousiers' Frostbite course notes (K = 12.5; `maxLuminance = 1.2 · 2^EV100`), the same relations as behind the ANSI exposure table (sunlit scene EV 15, heavy overcast 12, just after sunset 9 to 11, bright night street 8, distant lit buildings 2, landscape under a full moon −3 to −2, Milky Way −11 to −9).
- **Metering.** After the atmosphere and clouds and before bloom, the frame is reduced to a 64 × 64 log-luminance image with centre weighting and a clamp at eight stops above the mean, so a few signs cannot drag the exposure. Its mean is read back asynchronously (one pixel, one or two frames late, both backends). On WebGPU a 64-bin histogram in a compute pass replaces the mean (optional fast path); Frostbite and Unreal both meter from a histogram.
- **Prior.** The CPU already knows the Sun's and Moon's illuminance, the sky's ambient illuminance, cloud cover and the city's emission at the camera, so it predicts the exposure a meter would choose: `L_prior = 0.2 · (E_key · max(sin(alt), 0) + E_sky + E_city) / π`. The prior is the exposure for the first frame after any seek (no flash, no pumping while scrubbing) and bounds the metered value to within −3 and +2 EV of itself.
- **Adaptation.** Exponential approach to the target: 0.6 s when the scene brightens, 3 s when it darkens; instantaneous when the clock runs faster than 60× or on a seek. Real dark adaptation takes minutes (Pattanaik et al. model time constants of 110 s for cones and 400 s for rods); the short time constant is a deliberate usability choice and is one named constant.
- **Eye and Camera modes.** *Camera* maps the adapted average to middle grey at every light level, which is how a long-exposure photograph looks. *Eye* (default) lowers the key as the scene darkens, from 0.18 at EV 9 and above to about 0.05 at EV −4 and below (*corrected in phase 2* to 0.03 at EV 0 and below: the city at night meters at EV 0 to 2, where the first curve kept the key near 0.1 and drew the night three times brighter than the classic look), and shifts toward blue-grey as luminance falls through the mesopic range (about 4 down to 0.01 cd/m², after Jensen et al.'s night rendering), so that night is rendered as dark as it is perceived. The curve and the scotopic tint are a perceptual model with tunable constants, not a measurement; the default look is checked against the reference photo boards (section 8).

**Rejected.** Fixed exposure tables per time of day (cannot cope with a lit Strip next to a dark desert, or with the lights-out slider). A fixed scene scale without pre-exposure (a half-float target cannot hold both the Sun and starlight). Metering only (pumps when the camera turns from signs to sky; unstable in the first frames after a seek).

### 7.3 Tone mapping, bloom, anti-aliasing

- **Tone mapping: AgX**, with a mild contrast and saturation lift after it so daylight does not look flat. Night Las Vegas is saturated emitters far above white: neon, LED walls, sodium light. ACES Filmic (today's choice, `main.js:51`) skews such colours towards a few hues as they clip; AgX takes them to white smoothly while keeping hue. Khronos PBR Neutral is designed to preserve base colour under ordinary lighting and compresses only the top of the range, which leaves too little room for a scene dominated by emitters. All three are one line to switch (`ToneMappingFunctions.js`), so this is a default, not an architecture.
- **Bloom: three's `BloomNode`**, which mirrors the classic `UnrealBloomPass`: a bright pass, then five mips blurred with separable Gaussians (fixed in the node). It is used with threshold 0 and a small strength, mixed rather than added, so energy is conserved and only truly bright sources (the Sun, signs, lightning, the Moon against a dark sky) show a halo. Presets change its resolution scale, not its mip count. If its cost on Low proves too high, the replacement is the 13-tap downsample and tent upsample chain from Jimenez's 2014 *Call of Duty* talk, behind the same node interface.
- **Anti-aliasing.** Low: MSAA 2× on the scene pass. High: MSAA 4×. Ultra: `TRAANode` with jitter (*not built in phase 2*: Ultra uses MSAA 4× at up to pixel ratio 2 until TRAA and TAAU arrive), which also stabilizes the ray-marched volumes; `TRAANode` requires MSAA off. Building outlines are thin `LineSegments` (`main.js:355`), which temporal methods tend to shimmer, so TRAA stays an Ultra choice that the user can turn off, and High does not depend on it.
- **Upscaling.** On a 4K canvas Ultra renders at up to 2560 × 1440 internally and upscales with three's `TAAUNode` (temporal) or `FSR1Node` (spatial); both ship in r187. This is the "upscaler" the drive plan's budget assumes.

### 7.4 Atmosphere: Hillaire 2020 in TSL, adapted from existing MIT code

**Chosen.** Implement Sébastien Hillaire's "A Scalable and Production Ready Sky and Atmosphere Rendering Technique" (EGSR 2020) in TSL inside this repo, adapting two MIT code bases instead of starting from the paper: `@pmndrs/sky`, which is the same method already written in TSL, and Hillaire's own reference implementation (`sebh/UnrealEngineSkyAtmosphere`); the raw-WebGPU port `JolifantoBambla/webgpu-sky-atmosphere` is a third reading. Four small look-up tables, all filled by fragment passes so they run on both backends, with **every medium parameter a uniform**:

| LUT | Size here | In the paper (Table 2, PC) and the reference code | Rebuilt when |
|---|---|---|---|
| Transmittance (altitude × zenith cosine) | 256 × 64, RGBA16F | 256 × 64, 40 samples, 0.01 ms | a medium parameter changes |
| Multiple scattering | 32 × 32 | 32 × 32, 20 samples, 0.07 ms | a medium parameter changes |
| Sky view (azimuth from the key light × non-linear latitude) | 192 × 108 (Ultra 384 × 216) | 200 × 100 in the paper, 192 × 108 R11G11B10F in the code (`Game.cpp:439-441`), 30 samples, 0.05 ms | light, camera altitude, medium, city light or cloud cover changes |
| Aerial-perspective volume | 32³ as a 256 × 128 atlas (Low 16³, Ultra 64³), slices spaced quadratically to 400 km | 32 × 32 × 32 RGBA16F, 30 samples, 0.04 ms; "32 depth slices over a depth range of 32 kilometers" in the paper, 4 km per slice in the code (`RenderSkyRayMarching.hlsl:270-271`) | the camera or anything above changes |

**Why this method.** It was designed for exactly the requirements here: time of day and atmospheric properties that change continuously, viewpoints from the ground to high altitude, and low-end hardware. The tables are tiny, so the WebGL2 backend and the Low preset run the same code as Ultra. The paper reports 0.31 ms for all four on a GTX 1080 at 1280 × 720 and about 1 ms with volumetric shadows, and on an iPhone 6s a 96 × 50 sky view and a 32 × 32 × 16 volume. By the same paper's measurement, refreshing all of Bruneton's tables costs 250 ms, which is why that method cannot follow a changing atmosphere.

**The medium** (uniforms; defaults are the values in Bruneton's and Hillaire's implementations, as also carried in takram's `AtmosphereParameters.ts`):

| Component | Coefficient at sea level, for 680 / 550 / 440 nm | Vertical profile | Driven by |
|---|---|---|---|
| Rayleigh scattering | 5.802, 13.558, 33.1 × 10⁻⁶ m⁻¹ | exponential, 8 km scale height | fixed |
| Ozone absorption | 0.650, 1.881, 0.085 × 10⁻⁶ m⁻¹ | tent centred at 25 km, ±15 km | fixed |
| Aerosol scattering and extinction | from optical depth, Ångström exponent and single-scattering albedo | exponential from the ground with the mixing-layer height, plus a thin free-troposphere background | weather (7.5) |
| Aerosol phase | Cornette–Shanks, asymmetry g | — | weather (7.5) |
| Ground albedo | 0.3 | — | city config |
| Planet | radius `EFFECTIVE_RADIUS`, atmosphere top 100 km above it | — | `core/earth.js` |

**Absolute units come from the model.** The solar irradiance at the three wavelengths (1.474, 1.8504, 1.91198 W·m⁻²·nm⁻¹) and Bruneton's radiance-to-luminance factors (98,242.8, 69,954.4, 66,475.0 for the Sun) give a top-of-atmosphere illuminance of 0.2126 × 144,808 + 0.7152 × 129,444 + 0.0722 × 127,100 = **132,500 lux** (Darula, Kittler and Gueymard derive 133,334 lux for a solar constant of 1366.1 W/m²). Nothing is normalized away afterwards, so the sky comes out in cd/m² and the ground in lux.

**Additions to the published method** (each is one extra term in the same integrals):

1. **Two lights.** The sky-view and froxel marches sum the Sun and the Moon, each with its own illuminance and transmittance. The Moon is the Sun's spectrum times a reddish lunar reflectance, scaled to its magnitude.
2. **City light.** A source term `β_s(p) · F(p) · P` from the artificial fluence volume (7.8).
3. **Airglow.** A thin emitting shell at 85–100 km; integrating through it yields its brightening toward the horizon without a formula for it.
4. **Local media.** Rain shafts and the dust wall add extinction and scattering inside the froxel march (7.10).
5. **Shadowed in-scattering.** The Sun term is multiplied by the far-terrain shadow and the cloud shadow in the froxel march (7.6), which is what produces mountain shadows in haze and crepuscular rays.
6. **Twilight geometry correction.** Section 7.4.1.

**Limits the paper states, and what is done about them.** "The larger the phase g value, the less accurate it is" (the multiple-scattering term assumes isotropic secondary light): g is kept at or below 0.82, and deep twilight, where the approximation is weakest, is tested against a published illuminance table and against a Bruneton-style oracle (section 8.2). "When using very high scattering coefficients, the hue can be lost": the dust wall and rain are separate local media, not a thickening of the global one. "The sun disk is not rendered as part of that texture": the Sun's disc and innermost aureole are evaluated per pixel. Shadows "cannot represent soft shadows cast by clouds: we must ray march": the froxel march samples the cloud and terrain shadow maps, on a 64³ volume on Ultra, with `GodraysNode` for near shafts. Its loss of accuracy seen from space does not arise at 11 km.

**Decision on existing libraries** (checked on GitHub, npm and their docs, 10 November 2026):

| Library | Facts | Consequence |
|---|---|---|
| `@pmndrs/sky` 0.6.0, MIT | Hillaire's method in TSL for three r186 and later, "checked against his reference code and Bruneton's precomputed scattering": a sky baked to a cube, image-based lighting refiltered "in one compute pass", aerial-perspective haze with optional light shafts, stars and a Milky Way, live atmosphere setters. Published 13 October 2026; the repository is four months old, with breaking changes in 0.4, 0.5 and 0.6. Its docs say it "targets Three.js's WebGPU renderer" and that the aerial-perspective compute pass "specifically needs true WebGPU"; supporting a WebGL fallback means switching aerial perspective off. One sun; brightness is an art-directed `exposure` scale with "sky grades". | The closest thing to what this plan needs and the best reference code for it. Not usable as it stands: aerial perspective on the WebGL2 backend is required here, and moonlight, city light, airglow, clouds and local media have to enter its integrals. |
| `@takram/three-atmosphere` 0.19.1, MIT (with BSD-3, Epic MIT and Apache notices) | Bruneton's 4D table with Hillaire's multiple-scattering term, node-based, `three >= 0.182`, with table generators for both backends. Parameters are compiled into the shaders as constants (`atmosphereParametersStruct({...}).toConst(...)` in `AtmosphereContextBase.ts`); table regeneration is asynchronous over idle callbacks ("TODO: Race condition"); moonlight is "preliminary" (`intensity * 2.5e-6 // TODO: Consider moon phase`). One maintainer, "Beta", breaking changes in 0.18 and 0.19, last push 27 May 2026. | Usable for a clear sky on both backends. Aerosols that follow data while the user scrubs would mean shader rebuilds and stale tables. |
| `@takram/three-clouds` 0.7.6, MIT | Built on pmndrs `postprocessing` and `WebGLRenderer`; "WebGPU is not supported"; the port sits on an unmerged branch (last commit 10 April 2026). | Not usable for clouds here. |

**Adapt, do not depend.** The atmosphere lives in this repo as fragment-pass TSL, taking structure and tested formulas from `@pmndrs/sky` and from Hillaire's reference under their MIT licences, with attribution in the source. Both libraries become dev dependencies used as numerical oracles in T3.0 and T3.8: `@pmndrs/sky` on the WebGPU backend, takram's on both. The foundation of three plans then rests on no young runtime dependency, and nothing that already exists is rewritten blind. The bake-off T3.0 can reverse this if the numbers say so.

**Also rejected.** three's `SkyMesh` (the Preetham model, the only sky in three's own WebGPU examples): ground-level daylight only, and in Bruneton's 2017 evaluation of eight sky models against measurements Preetham's error is the largest (RMSE 88.1, against 41.5 for Hosek–Wilkie and 11 to 15 for Bruneton's own). Bruneton's full method written from scratch: accurate, but too slow to refresh, as above. Hosek–Wilkie and the Prague sky model: fitted data sets (Prague's is 2.4 GB and stops at 15 km altitude and at a Sun 4.2° below the horizon), not a medium that haze, city light and clouds can be added to.

#### 7.4.1 One sphere, and the twilight correction

The app lowers distant terrain by `d² / (2 · R_eff)` with `R_eff = 7/6 × 6,371 km` (`main.js:25`), the standard surveying allowance for terrestrial refraction: light bends, so the Earth looks about one seventh flatter than it is. That is a deliberate realism choice and it stays.

- **Everything shares that sphere.** The atmosphere's planet, the cloud decks and the terrain all use radius `R_eff` and centre `(0, −base − R_eff, 0)`. Altitude is then exact at any distance from the origin, and the haze band and the cloud decks stay parallel to the terrain's horizon. With two different radii they tilt against each other by `d / (7 R)`, 0.39° at 300 km, which would be visible from a window seat. A side effect in our favour: horizontal air mass on the larger sphere is about 37 instead of 34.5, closer to the real refracted value near 38.
- **The cost is twilight.** The Earth's shadow rises to `R θ² / 2` above an observer when the Sun is θ below the horizon, so a sphere that is 7/6 too large would darken the sky about 8 % too early in angle. The Sun direction given to the atmosphere (and only to the atmosphere) therefore has any depression below the horizon multiplied by `√(6/7) = 0.926`. The visible Sun, the lights and the shadows use the true apparent direction. T3.8 tests twilight against the published table with the correction on; if the uncorrected error is within tolerance the correction is deleted.
- **Celestial tilt.** The same mismatch tilts the local vertical far from the origin; section 11.9 gives the one-rotation fix.

### 7.5 From weather to medium

`derive.js` turns the weather sample into the uniforms of 7.4. These are standard relations with stated assumptions; each constant is named and tested.

| Quantity | Relation | Notes |
|---|---|---|
| Aerosol extinction at the surface, 550 nm | `β₀ = (τ − 0.02) / H`, with τ the optical depth and H the mixing-layer height | τ already includes the effect of humidity on particle size, so humidity is not applied again. 0.02 is a free-troposphere background spread over an 8 km scale height. |
| Visibility cross-check | Koschmieder: `V = 3.912 / (β₀ + β_Rayleigh)` | When an observation reports less than 10 miles, β₀ is raised to match it and the layer is thinned to keep τ (built: matched both ways, so an uncensored older report such as 1975's 35SM also holds; the layer then deepens, up to 8 km). τ = 0.05 with H = 2.5 km gives V ≈ 160 km, a clear desert day. Checked on live data while writing: τ = 0.06 with that night's mixing layer of 0.55 to 0.9 km gives 46 to 68 km, and the model's own visibility for the same hours was 46 to 67 km. |
| Spectral slope | `β(λ) = β(550) · (λ / 550)^(−α)`, α from 1.4 (fine urban haze) down to 0.2 as the dust share of PM10 rises | Dust is nearly grey; haze is bluish. |
| Phase asymmetry g | 0.70 (dust) to 0.76 (dry haze) to 0.82 (humidity above 80 %) | Larger wet particles scatter more forward. |
| Single-scattering albedo | 0.93; 0.88 at 440 nm when dust dominates | The brown-yellow cast of a dusty sky is blue absorption. |
| Rain extinction | a power law of rain rate, constants in T7.1 | Checked against observed visibility in the rain fixtures. |

### 7.6 Sun and Moon light, shadows

**Key light.** One shadow-casting directional light at a time: the Sun while its upper limb is above the apparent horizon; the Moon when the Sun is more than 6° down and the Moon is up; neither in between (the sky is then the only light, which is what twilight looks like). The switch cross-fades over 2° of solar altitude so there is no pop.

**Light colour and strength come from the atmosphere, per fragment.** A custom light node (registered with `renderer.library.addLight`, the mechanism three's `SunLight` addon and takram's `AtmosphereLight` both use) multiplies the top-of-atmosphere illuminance by the transmittance LUT at the fragment's altitude. At sunset the valley floor sees the Sun through about 38 air masses and a summit 3 km higher through about 26, so the mountains stay lit and warm after the Strip has gone into shade. That is alpenglow, and it comes from the model without a special case.

**Ambient.** The sky-view LUT (which includes sky glow and moonlight) is read back at low rate and projected onto second-order spherical harmonics on the CPU; a `LightProbe` carries it. A ground-bounce term (ground albedo × horizontal illuminance / π) fills the lower hemisphere. This replaces the `HemisphereLight` (`main.js:95`). For glossy surfaces a small sky-and-cloud environment map is refreshed in slices (7.11).

**Shadows in three ranges.**

| Range | Technique | Notes |
|---|---|---|
| Camera to `maxFarM` (3 to 12 km by preset) | `CSMShadowNode` on the key light, 2 / 3 / 4 cascades, custom split (first split at 250 m so street-level and car-interior shadows are sharp), cascade fade on. | The cascades follow the camera frustum, so they work at the Strip, 60 km down I-15, and from a hilltop alike. `maxFarM = clamp(4 · heightAboveGround + 2 km, 3 km, preset limit)`; above 6 km height the cascades are switched off because no building shadow is resolvable. `city.shadow` in `cities.json` is no longer read. |
| Whole terrain | **Far terrain shadow**: for each registered height field, a fragment pass marches from every texel toward the key light over the height field (with `curveDrop`) and writes a soft occlusion value. One texel per height sample (976 × 901 for Las Vegas). | Recomputed when the light has moved 0.2°, and only when it is below 25° altitude, where mountain shadows matter: the Spring Mountains' shadow crossing the valley at sunset, Frenchman Mountain's at sunrise. Sliced to 2 ms per frame. Height fields are whatever the app has: today's two grids, plus the coarse fallback that covers the ground outside them now that the tile pyramid is deferred (section 2.3). Each is registered with `shadows.registerHeightField(hf)`. Outside the far grid, shadows are only as fine as that fallback, which suits mountain-scale shadows and nothing smaller. |
| Sky to ground | **Cloud shadow map**: optical depth of the cloud field along the light direction, projected to the ground (7.9). | Sampled by every lit material through the light node, and by the froxel march, which is what makes crepuscular rays. |

**On-demand updates.** With the clock paused and the camera still, nothing is redrawn. A cascade is re-rendered only when (a) the key light moved more than 0.05°, (b) the camera moved so that the cascade's snapped centre changed, or (c) `buildings:changed` fired. While the clock runs at up to 60×, far cascades refresh every fourth frame. Each cascade light has `shadow.autoUpdate = false`.

**Rejected.** Three's new two-cascade `SunLight` (`examples/jsm/lights/SunLight.js`): fixed at two cascades, too coarse for an 8 km city seen from the Strat. `TileShadowNode`: tiles one large map and does not follow the view. One huge shadow map (today's 4096² over a 13 km square): 3 m texels, and nothing outside the square. Shadows from city lights: thousands of emitters; emissive only.

### 7.7 Stars, planets, Milky Way, and what the eye can see

**Positions.** `astronomy-engine` 2.1.19 (MIT, no dependencies, 116 kB minified). Checked while writing this plan against JPL Horizons (DE441) for the Sun, the Moon and Jupiter from the city origin at three instants in 1955, 2025 and 2026: every azimuth and altitude agreed within 0.001°, the Moon's illuminated fraction within 0.1 percentage points, its magnitude within 0.05. One `Rotation_EQJ_HOR` matrix per frame carries the star field and the Milky Way; refraction (astronomy-engine's `'normal'` model, 0.48° at a true altitude of 0°) is applied to bodies on the CPU and to stars in the vertex stage. Sun and Moon positions cost 0.07 ms per frame on the CPU, before memoization.

**Catalogue.** The Yale Bright Star Catalogue, fifth revised edition: "9110 objects, of which 9096 are stars", complete to about magnitude 6.5, with J2000 positions, proper motions, V and B−V. That is the naked-eye sky, and its ReadMe states no restriction. Deeper catalogues were rejected for now: the darkest sky this app can show has a limit near 6.6; HYG (119,614 stars) is CC BY-SA 4.0, which would attach to a derived data file; Hipparcos, Tycho-2 and Gaia are distributed under CC BY-NC 3.0 IGO. `stars.bin` leaves room for a larger file if a telescope mode is ever wanted.

**Brightness and colour.** A star of magnitude m delivers `E = 2.54 × 10⁻⁶ × 10^(−0.4 m)` lux outside the atmosphere (Allen's value; Krisciunas and Schaefer's equation 8 gives the same). `pointSource()` spreads that flux over a small Gaussian sprite. Colour from B−V through Ballesteros' black-body formula, `T = 4600 K · (1/(0.92 (B−V) + 1.7) + 1/(0.92 (B−V) + 0.62))` (EPL 97, 34008, equation 14), precomputed. Extinction and reddening from the transmittance LUT along each star's direction.

**Visibility is modelled, because a display cannot do it.** A screen pixel is far smaller than the eye's blur, so drawing stars at true flux over a true sky shows magnitude 5 stars on the Strip, where a person sees magnitude 2 to 3. `visibility.js` therefore computes a limiting magnitude from the sky luminance behind each star and fades stars out around it.

- **Default relation, valid across the whole range:** `m_lim = 7.93 − 5 · log₁₀(10^(4.316 − μ/5) + 1)`, the fit to Schaefer's 1990 threshold model published with Unihedron's sky-quality-meter calculator. μ is the background in mag/arcsec², from `L = 10.8 × 10⁴ × 10^(−0.4 μ)` cd/m² (Garstang's conversion; the constant varies from 1.11 to 1.34 × 10⁵ with the sky's spectrum). It gives 6.6 at 22, 5.5 at 20, 4.0 at 18 and 2.8 at 16.7, the brightness measured a mile from the Strip.
- **Cross-check where it applies:** Crumey (2014) derives `m = 0.3834 μ − 1.44 − 2.5 log₁₀ F` for 20 < μ < 22, with a field factor F of about 2 for a typical observer. His relations hold only for skies no brighter than about 18.9 mag/arcsec², so they are not extrapolated to the city. At μ = 20 the two agree within 0.02 magnitude; at 22 Schaefer's fit is 0.4 more generous.
- **The observer's state matters as much as the sky.** Beside bright signs the eye is not dark-adapted. The limit is lowered by up to one magnitude as the adaptation luminance from the exposure system rises from 0.01 to 10 cd/m². That glare term is a tuned assumption and the About text says so.
- **The Bortle class in the readout is derived, not measured.** It comes from the limiting magnitude through Bortle's own 2001 table (class 9: 4.0 or brighter; 8: 4.5; 7: 5.0; 6: 5.5; 5: 5.6–6.0; 4: 6.1–6.5; 3: 6.6–7.0). Bortle gave no meter values and Crumey calls the scale's reliability "questionable", so the readout leads with mag/arcsec² and shows the class second.

Extended objects need no such model: the Milky Way's surface brightness is drawn in cd/m² and disappears into a bright sky exactly as it does in reality.

**Milky Way and faint stars.** NASA's Deep Star Maps 2020 come as three linear half-float layers: all stars, the Milky Way background, and the bright-star foreground. The background layer "omits the bright (Hipparcos and Tycho) stars", which means every star brighter than about magnitude 11.5, while the catalogue above stops at 6.5. `build_sky_textures.py` therefore composes one faint-sky texture: the background layer plus the bright-star layer with the catalogue's stars masked out, so the stars between magnitude 6.5 and 11.5 are neither lost nor drawn twice. It is scaled to absolute units with a published anchor: integrated starlight near the north galactic pole is about 39 S10 units, where 22 mag/arcsec² is 205 (Leinert et al. 1998). "Milky Way visible" in the readout follows Falchi et al. 2016: lost somewhere between 87 and 688 µcd/m² of artificial zenith brightness; above 3,000 µcd/m² the eye no longer dark-adapts.

**Natural sky.** Airglow (7.4), zodiacal light and the faint-sky texture together must give a moonless zenith of 21.4 to 21.9 mag/arcsec² (0.2 to 0.3 mcd/m²), the "natural starlit night" range in Hänel et al. 2018; Falchi's atlas uses 22.0 (174 µcd/m²). Zodiacal light is an analytic fit to Leinert's table: 60 S10 at the ecliptic pole, about 200 in the ecliptic at 90° from the Sun, rising steeply toward it. Jensen et al. give the same ordering of the sources (zodiacal light 1.2 × 10⁻⁷, airglow 5.1 × 10⁻⁸, integrated starlight 3.0 × 10⁻⁸ W/m²). Without this floor a lights-out sky would be black, and the limiting-magnitude model would have nothing to work with.

**Moon.** A sphere shaded from the Sun's direction with NASA's CGI Moon Kit colour map, oriented by libration and the rotation axis; angular size from the topocentric distance. Its illuminance comes from its magnitude. astronomy-engine uses Allen's phase law, the same `−12.73 + 0.026|α| + 4 × 10⁻⁹ α⁴` that Krisciunas and Schaefer quote, which gives 0.31 lux above the atmosphere at full Moon; an opposition surge of up to 35 % within a few degrees of exactly full is added, as they note. On the ground a full Moon typically gives 0.05 to 0.1 lux and at most about 0.3. Earthshine on the dark limb uses the phase function in Jensen et al. (2001, equation 1). The moonlit sky is then a product of the same atmosphere, checked against Krisciunas and Schaefer's model, whose inputs (phase, the Moon's and the sky point's zenith distances, their separation, extinction) are all available.

**Planets.** Mercury to Saturn, as point sources with `Illumination().mag`; no twinkle. **Twinkle** for stars is justified (it is the first thing people notice near a desert horizon and costs one noise lookup) but needs continuous rendering, so it runs only when the loop is already continuous (T4.10). Its strength follows Dravins et al. (1997): for an aperture as small as the eye the variance grows as (sec z)^(11/6), stars near the horizon twinkle more strongly but more slowly, and a planet wider than about 3 arcseconds hardly twinkles. **Eclipses** fall out of drawing both discs at true size and scaling sunlight by the uncovered fraction; astronomy-engine reports 0.818 obscuration at Las Vegas on 14 October 2023 and 0.714 on 21 August 2017 (T8.1).

### 7.8 City light and sky glow

**Requirement.** Sky brightness follows data; hidden buildings stop contributing; a lights-out slider. Therefore glow cannot be a texture on the sky. It is light, emitted by modelled sources, scattered by the modelled atmosphere.

**Method, following the practice of the light-pollution literature.** Garstang's model (1986) describes a city's upward emission and its scattering; Falchi et al. (2016) built the world atlas by propagating VIIRS radiance with upward emission functions and calibrating against sky-brightness measurements; Buhler et al. (2025, "Otus 3") convolve VIIRS-derived ground emission with distance kernels and calibrate against 139 sites. This plan does the same thing on the GPU, in three dimensions, at interactive rates.

**1. Sources.**

- *The ground, split in two with the lamp inventories (section 2.3).*
  - **Street lamps.** The inventories give each lamp's position, wattage and type, hence its flux and colour. Street luminaires send little directly upward; their light reaches the sky from the pavement. The drive plan's lamp pipeline supplies street-lamp lumens per 500 m cell by class (sodium, LED, other). They burn from dusk to dawn.
  - **Everything else** (commercial and residential lighting, signs, car parks): the satellite's radiance minus the street lamps' share. This is most of the light. Street lights were 13 % of the radiance seen from orbit over Tucson after midnight (Kyba et al. 2020), and in Flagstaff commercial and industrial lighting made up 62 % of uplight against 12 % for roads (Luginbuhl et al. 2009). This part has a higher direct-upward fraction and declines after the evening, so it carries an hour-of-night curve; the satellite passes at about 01:30, so the evening value is the measured one scaled up by that curve.
  - Both parts emit with Garstang's function (1986). With emission `GLE` in lm/m², ground reflectance G and direct-upward fraction F, intensity per unit ground area toward zenith angle ψ is `i(ψ) = GLE · (2G(1 − F) cos ψ + 0.554 F ψ⁴) / 2π` cd/m². The satellite's near-nadir radiance R fixes the scale of the total: `i(0) = R / k`, with `k` in nW·cm⁻²·sr⁻¹ per cd/m². Published values of `k` run from about 260 to 714, and Otus 3 fits 278 and 371; that spread is why calibration is end to end (step 4). Garstang's defaults, which the Park Service's own Las Vegas model run also used, are G = 0.15 and F = 0.10. Here F is 0 to 0.03 for street lamps; for the rest it is set per cell between 0.05 and 0.20 from the satellite's off-nadir to near-nadir ratio.
  - The lamp classes also give each cell a colour (amber sodium against white LED) and a correction: the satellite's band starts at 500 nm, so it under-reports blue-rich LED light. A cell's LED share scales its photopic emission up by a factor fitted in step 4.
- *Buildings.* Every removable building is an emitter computed from the same quantities the night shader draws: façade area × lit-window fraction × window luminance, plus the area integrals of its baked `glow` and of its `led` surfaces, with a façade distribution (strongest toward the horizon). Its near-nadir share is subtracted from the satellite grid under it (`baseRadiance`, section 11.7), so the total with nothing hidden equals the measurement.
- *Special emitters* from `lights.json`: the Luxor Sky Beam (39 xenon lamps of 7 kW; "we estimate we're at 40 billion candlepower", in the words of the hotel's technical manager; about 18 of the 39 are lit on a typical night, so roughly 2 × 10¹⁰ cd), the extras with LED skins (the Sphere's 54,000 m² exosphere of about 1.2 million LED pucks, the Fremont Street canopy), the fountain's lighting, and anything the drive plan registers.

**2. The fluence volume.** A 128 × 128 × 16 grid (as an atlas) covering 300 km square and 0 to 20 km altitude, denser near the camera. Each voxel stores the artificial light arriving there: a scalar fluence (lux) and a net flux vector, computed by gathering from a mip pyramid of the emission field in rings of doubling radius (about 48 taps), each tap weighted by the emission function at that angle, inverse square distance, extinction along the path in the exponential atmosphere, and zero when the Earth's curvature hides the source (`h_voxel < d² / (2 R_eff)`). Building and special emitters are summed exactly. Cost: about 12 million taps, a few milliseconds, only when sources or aerosols change.

**3. Use.** Any march through the atmosphere adds `β_s(p) · fluence(p) · P(view, flux direction)` per unit length: the sky-view LUT (the dome, with the right parallax as the camera approaches the city), the froxels (glowing haze between the camera and a mountain), the clouds (lit from below, 7.9). The ambient light probe is computed from the sky-view LUT, so sky glow also lights the ground, faintly, as it does. A multiple-scattering factor `1 + γ · τ` multiplies the result; γ is fitted.

**4. Calibration and honesty.** `calibrate_skyglow.py` runs the same model in NumPy and fits `k`, the multiple-scattering factor γ and the LED correction to four kinds of evidence, none of which is a single constant:

- **Zenith brightness at the sites in section 8.3:** Park Service camera and all-sky data from 20 to 311 km out (Government Wash 20.1, Tule Springs 20.7, Temple Bar 21.8 mag/arcsec² and others), and Globe at Night meter readings in the city (16.6 to 17.0 a mile east of the Strip on a clear night; a median of 17.5 across the valley outside the core).
- **The fall-off with distance:** the Park Service's published Garstang-model run for Las Vegas (artificial zenith luminance 38.8, 9.62, 2.25 and 0.40 mcd/m² at 5, 10, 20 and 40 km) and its light-dome magnitudes out to 173 km.
- **The total:** summed emission should match the published estimate for the Las Vegas area, 7,680 lumens per person for 1.95 million people, about 1.5 × 10¹⁰ lm (Duriscoe, Luginbuhl and Elvidge 2014), within a factor of 1.5.
- **A second model:** Duriscoe et al. (2018) map VIIRS radiance straight to all-sky brightness with a distance kernel, `Σ rᵢ · dᵢ^(−α)` with `α = 2.3 (d / 350)^0.28` (d in km) over 300 km. The script computes it from the same grid and reports where the two models differ by more than a factor of 1.5.

The readout says "about". The in-city values are citizen-science readings from 2011; a few fresh readings with a hand-held meter would tighten them (open question Q4). Aubé's ILLUMINA (GPL v3: second-order scattering, topography, cloud reflection) is a possible offline check for a handful of scenes; it is neither shipped nor linked.

**Hide, move, lights-out.** Hide removes the building's emitters and marks the volume dirty (recomputed within 150 ms). Move translates them. Lights-out is the uniform `cityFactor` multiplying the fluence at the point of use and every artificial `emissive()`, so dragging it recomputes nothing. Because the model is linear in emission, the toast can state the change exactly ("sky glow overhead −0.4 %").

**Known omissions (v1).** Mountains do not block the glow of sources behind them (Falchi's atlas makes the same simplification). Colour is per cell for street lamps but one warm-white tint for everything else. The hour-of-night curve for non-street lighting is an assumption until a measured curve is found (T4.5).

**Rejected.** A painted or procedural glow dome (cannot respond to hiding, cannot be seen from inside or above). Per-pixel integration over all sources (too slow, and unnecessary: glow is smooth). The world atlas raster as the runtime source (it is zenith brightness, already integrated; it cannot be un-mixed by building, its licence is non-commercial, and the file is released only on request).

### 7.9 Clouds: one field, three renderers

**The field** (`cloudField.js`) is shared by every preset, so the weather, the shadows, the lighting and the answers to `env.at()` are the same whatever draws the clouds:

- Up to four layers, each a spherical shell on the planet sphere (a deck must curve away to the horizon when seen from 10 km up), with base, top, cover, density, genus profile and its own wind.
- Two tileable 512² weather maps generated from the seed; cover is imposed by remapping noise against a threshold, the approach of Schneider and Vos's cloud system for *Horizon Zero Dawn*.
- Storm cells are explicit objects (position, radius, top, age, rain core) advanced deterministically, so rain shafts, lightning and the dust front all refer to the same cell.
- A cloud shadow map and a "cloudy sky-view LUT" for ambient light and reflections are derived from the field, not from the renderer. The shadow map is a 2D transmittance texture projected along the light, as in Frostbite's cloud system.

**The renderers.**

| Preset | Technique | Seen from below | From above | Inside |
|---|---|---|---|---|
| Low: **shells** | One sample per layer at the ray's crossing of the layer's mid-surface; analytic thickness; Beer–Lambert, two-lobe phase function, sky ambient. | Flat but correctly lit and placed | A textured deck with no relief | Fog of the layer's density |
| High: **slabs** | Each layer is a slab between two shells; at most eight steps through the 2D field with a vertical profile; light from a 2D sun-optical-depth map of the layer. Half resolution, depth-aware upsample. | Lit tops, dark bases, parallax | Relief and self-shadow | Fog, with a soft edge |
| Ultra: **volumetric** | The recipe published for *Horizon Zero Dawn* and refined in Nubis and in Frostbite: a 128³ four-channel base noise (Perlin–Worley plus Worley octaves), a 32³ detail noise and a 128² curl texture, all generated on the GPU; 64 to 128 view samples, long in clear air and short in cloud, with six light samples in a cone plus the cloud shadow map; Beer's law, a two-lobe Henyey–Greenstein phase function, the "powder" term and an octave approximation of multiple scattering; half resolution, with one pixel of every 4 × 4 block re-marched per frame and the rest reprojected (the step that took the original from about 20 ms to about 2 ms). | Full volume | Full volume | Fog with detail at the edges |

**Cirrus** is a thin streaked shell at 9–12 km on every preset. **Overcast** is a layer with cover 1: the direct light is multiplied by the cloud's transmittance (no hard shadows), and the ambient probe comes from the cloudy sky-view LUT, so the ground is lit like an overcast day. **At night** every renderer adds light arriving from below, sampled from the fluence volume and attenuated through the cloud above the base, in the city's lamp colour: bright orange-white over the Strip, fading with distance, gone at lights-out. Kyba et al. (2011) measured overcast skies 10.1 times brighter than clear ones inside Berlin and 2.8 times at 32 km; the same order must come out of this model (section 8.2).

**Rejected.** `@takram/three-clouds` (MIT; the same family of technique, with Beer shadow maps and temporal upscaling) is tied to `WebGLRenderer` through pmndrs `postprocessing`; its WebGPU port is unmerged. It stays a reference for the Ultra renderer. three's `webgpu_volume_cloud` example is a single noise volume, not a weather system. Cloud billboards or a photographed sky dome cannot be flown through or lit by the city.

### 7.10 Rain, lightning, dust

**Rain far away** is a medium: below each precipitating cloud, extinction and scattering are added to the froxel and cloud marches, streaked along the fall vector. Extinction follows a power law of rain rate, about 0.11 · R^0.88 km⁻¹ for R in mm/h (a published fit, to be re-read at its source in T7.1), and drops fall at `9.65 − 10.3 · e^(−0.6 D)` m/s for a diameter of D mm (Atlas et al. 1973). **Virga** is the same shaft cut off above the ground when the air below the cloud is dry, which in Las Vegas in July is most of the time. **Rain at the camera** is drawn as streaks. High and Ultra use instanced streak quads in a box that wraps around the camera: velocity is fall speed plus wind minus the camera's own velocity, so a car at speed sees rain slanting toward it; length is speed × exposure time. Low uses three scrolling streak layers tested against depth, the layered screen-space method of Tatarchuk's "Artist-Directable Real-Time Rain Rendering in City Environments" (2006). Streaks are lit by the sky, by the city-light field at the camera, by lightning, and by up to four spot lights supplied by the drive plan. A shelter box supplied by the mode keeps rain out of a cabin.

**Lightning.**

- *Schedule.* A Poisson process at the weather sample's flash rate, placed in the storm cells, generated by the counter-based RNG per ten-second bin: `strikesBetween(t0, t1)` is exact and identical after any scrub. By default three in four flashes stay in the cloud (a constant, with its source recorded in T7.5).
- *Appearance.* In-cloud flashes are a point of light inside the cloud volume (all three renderers add an inverse-square, extinction-attenuated emissive term for up to two active flashes). Cloud-to-ground flashes add a bolt: a branching polyline grown on the CPU from the seed by random midpoint displacement, drawn as ribbons in HDR for the strokes' duration.
- *Light.* One unshadowed point light on the scene and in the froxels, with a multi-stroke envelope. A flash averages about four return strokes (NASA's lightning primer; three to five in the CIGRÉ engineering summary), 20 to 60 ms apart; each is at full brightness for tens of microseconds and carries more than 99 % of the light, and the dart leaders between them are what makes lightning flicker. On screen that is a few single-frame pulses over two or three tenths of a second. Peak luminous intensity is the one number not found in a primary source; it is a tuned constant until T7.5 sources it.
- *Safety.* At most three flashes per second and a bounded frame-to-frame luminance step, enforced after everything else; `prefers-reduced-motion` and "Reduce flashes" turn flashes into a slow glow.
- *Sound* is out of scope; the strike event carries position and time so a mode can schedule thunder.

**Dust wall.** An outflow front from a storm cell: an arc that advances at the gust-front speed with a steep, lobed leading edge about a kilometre high and a long thinning tail. It is a dust medium (tan, strongly forward-scattering, blue-absorbing) in the volumetric pass on Ultra and in the froxels on High and Low; it casts a shadow through the cloud shadow map. Inside it the weather sample's extinction applies. It is triggered by presets and, in data, by dust codes with strong gusts during thunderstorms (section 6.4).

### 7.11 Wet surfaces and reflections

**State.** `wetness.js` gives two numbers anywhere: a film (0–1) that saturates within minutes of rain and dries in tens of minutes in desert heat, and puddles (0–1) that fill more slowly and last hours. Both are closed-form functions of the precipitation history, so they are exact after a scrub. Drying speeds follow temperature, humidity, wind and sunlight.

**Response.** `wetLayer()` follows Lagarde's "Water drop 3b" model, which is a tweak of the dry BRDF rather than a second layer: albedo is multiplied by a factor that falls from 1 to 0.2 with porosity and wetness; gloss moves toward smooth at half that strength; the normal blends toward the flat geometric normal as water accumulates; puddles are flat and dry last. Porosity and the puddle mask come from the caller (the drive plan's roads) or, for the aerial photo, from colour: grey unsaturated pixels are treated as paving, tan as soil.

**Reflections.** Wet asphalt mirroring the Strip is a reflection of bright, small, on-screen things, which is what screen-space reflection is good at: `SSRNode` (in three r187) at half resolution with `reflectNonMetals`, only on wet, near-horizontal pixels, with normals rebuilt from depth and roughness from the wetness, so High needs no extra scene targets. Rays that leave the screen fall back to `skyReflection`. Low mirrors a vertically blurred copy of the bloom buffer below the horizon line, which gives the streaked look at grazing angles for almost nothing. Planar reflection was rejected (the ground is not a plane and it would double the scene cost); a full environment-probe grid was rejected (the lights that matter are local and move).

### 7.12 Building, show and terrain materials (integration v7)

**Chosen.** Port the skill's GLSL to TSL node materials with the same inputs and the same look.

**`render/materials/buildingMaterial.js`** exports `createBuildingMaterial({ variant })`, returning a `MeshLambertNodeMaterial`:

| `night.js` v5 today | TSL port |
|---|---|
| `attribute vec3 glow; attribute float windows; attribute float led;` read for every building, relying on WebGL returning zero for a missing attribute (`night.js:20-22`) | Two variants compiled separately: `'extruded'` has no attribute nodes (windows everywhere, no glow, no LED); `'landmark'` reads `attribute('glow', 'vec3')`, `attribute('windows', 'float')` and `attribute('led', 'float')`. WebGPU validates vertex buffers against the shader, so a missing attribute is an error there, not a zero. |
| `vNightPos = transformed; vNightNormal = objectNormal;` (`:31-36`) | `positionLocal` and `normalLocal` passed as varyings. Geometry is still built in world coordinates and a moved building still only shifts its mesh, so windows stay fixed to the building. |
| `nightHash`, `facadeFacing`, `gridAlong`, `gridCell`, `gridDetail` with `fwidth` (`:48-73`) | The same functions as TSL `Fn`s; `fwidth` exists in TSL. Bay 3.6 m, floor 3.4 m, and windows on slopes up to about 60° for marked glass, all unchanged. |
| `nightGlow()` scaled by `uNight` (`:75-91`) | `emissiveNode = env.nodes.emissive(windowLuminance · lit · pane + glow · glowUnit, { artificial: true })`. `uNight` disappears: light is in cd/m², so by day it is simply invisible against sunlit walls hundreds of times brighter, and what is lit is decided by `env.nodes.switchOn`. |
| `lit = step(1 − busy, hash(id))`, `busy` 5 to 40 % per block (`:83-84`) | The same, with `busy` multiplied by an hour-of-night occupancy curve, and each window given its own dusk threshold (`hash2(id)` against `switchOn.windows`) so windows come on one by one through twilight instead of all at once. |
| `ledGlow()`: colour bands and noise drifting with `uClock`, scaled by `mix(0.05, 1.2, uNight)` (`:93-118`) | The same pattern as a TSL `Fn` driven by the show-time uniform. Its brightness becomes a luminance (default 1,200 cd/m², dimmed at night by `switchOn.signs` as real displays are), so an LED skin is visible by day without a special case and blooms at night. The drive plan may replace the pattern per surface with screen content (its section 7.9); the attribute and the uniform stay. |
| `facadeDay()` reflecting a sky built from `fogColor` (`:123-151`) | `env.nodes.skyReflection(reflectDir)`: the real sky, so glass shows the sunset in the west and the glow of the Strip at night. Mullion grid and pane variation unchanged. |
| `customProgramCacheKey = 'night-v5'` (`:169`) | Not needed; node materials cache by graph. |

**`render/materials/fountainMaterial.js`** ports the fountain's `ShaderMaterial` (`fountain.js:311`). The vertex choreography (ribbons and mist animated from the show clock) becomes a `positionNode` on a `NodeMaterial` used by the same `InstancedMesh`. `uPixel`, which the mesh sets in `onBeforeRender` (`:322`), becomes a node derived from the projection. Its fog uniforms go away, because aerial perspective is applied in post. Its night brightness becomes `emissive()` in cd/m². The jets are translucent, so they are drawn after the atmosphere composite and call `aerialPerspective()` themselves (section 11.5, rule 3).

**Extras** (`attractions.js`). Opaque extras use the landmark variant. Additive extras (today only the Luxor Sky Beam) keep working as an emissive-only material until T4.9 replaces the beam with scattered light.

**Physical values** (in `public/data/<city>/lights.json`, all tunable, all inputs to the sky-glow calibration in 7.8): a lit window averages 60 cd/m², varying ±50 % by hash; 80 % warm (about 2,900 K) and 20 % cool (about 5,000 K), as today's tint mix; one unit of `_GLOW` equals 80 cd/m² (*corrected in phase 2*: 200 lit whole facades of the hand-made models at 20 cd/m² and more; 80 keeps the classic look's ratio, in which a unit of glow was 1/0.75 of a lit window's light). These are working numbers: published window luminances are scarce (the research for this plan found one conference abstract), which is one more reason the calibration is end to end.

**Selection colours.** `paint()` (`main.js:465-473`) sets `material.color` and `emissiveIntensity` from `NIGHT.tint` or `DAY.tint`. The blue "removable" tint becomes a display-referred emissive, one that is not multiplied by exposure, so highlighted towers read the same at noon and at midnight, which is what a UI highlight should do.

**Terrain.** `terrainMaterial.js`: the aerial photo as albedo; emission = `nightlights.upwardLuminance(x, z)` × a unit-mean detail pattern derived from the photo (paved, bright, unsaturated pixels glow; desert and roofs do not) × `switchOn.street` × `cityFactor`. Seen from above, each 500 m cell then has the luminance the satellite measured. The drive plan may mask this layer where it places real lamps (`env.nightlights.setDrawnMask(texture)`, section 11.7), so light is not drawn twice.

**Ownership and compatibility.** `src/night.js` and `src/fountain.js` remain at their paths as thin modules exporting the same names (`night`, `clock`, `lightAtNight`, `createFountain`), so `attractions.js` and the skill's hooks keep working; all four integration files are marked v6, and the skill's own copies are updated in the same change (T2.10). `_GLOW`, `_WINDOWS` and `Led…` materials keep their meaning, so every existing GLB and everything the Blender skills produce works unchanged.

### 7.13 Simulation clock

A single `SimClock` holding UTC milliseconds (section 11.2). Subsystems never integrate over frames what they can compute from the time: cloud drift is the tabulated integral of wind, wetness is a function of rain history, strikes are a function of the time bin. That is what makes play, scrub, reverse and deep links agree, and what makes screenshot tests possible. Display uses the city's IANA zone through `Intl`. Rejected: a per-subsystem clock (drifts), a fixed-step simulation of weather (cannot scrub backward), local time as the base (ambiguous twice a year).

### 7.14 Feature matrix

| | Low | High | Ultra |
|---|---|---|---|
| Chosen automatically for | Integrated GPUs, phones and tablets, software rendering; either backend | Mid-range discrete GPUs and Apple M-series; either backend | Upper discrete GPUs and Apple M-series Pro or Max; WebGPU backend only |
| Sun, Moon, planets, stars, clock, weather state, sky-glow model, lights-out | yes | yes | yes |
| Output | up to 1080p at pixel ratio 1; dynamic scale 0.6–1.0 | up to 1440p, pixel ratio up to 1.5; dynamic scale 0.6–1.0 | up to 4K, pixel ratio up to 2; rendered at up to 1440p and upscaled with `TAAUNode` |
| Anti-aliasing | MSAA 2× | MSAA 4× | TRAA (switchable to MSAA 4×) |
| Sky-view LUT / froxels | 192 × 108 / 16³ | 192 × 108 / 32³ | 384 × 216 / 64³ |
| Shadow cascades / size / range | 2 / 1024 / 3 km | 3 / 2048 / 8 km | 4 / 2048 / 12 km, soft filtering |
| Far terrain shadow, cloud shadow | yes (sliced over more frames) | yes | yes |
| Local cascade for a hero object | 1 | 2 | 2 |
| Clouds | shells | slabs | volumetric |
| Light shafts | no | broad (froxels) | froxels at 64³ and `GodraysNode` |
| Rain at the camera | 3 screen layers | 16,000 streaks | 64,000 streaks, puddle ripples |
| Wet reflections | sky and mirrored bloom | SSR, half resolution | SSR, half resolution, roughness-aware |
| Lightning | flash and glow, simple bolt | bolt, cloud glow, froxel light | the same, finer bolt |
| Dust wall | froxel density | froxel density with self-shadow | volumetric |
| Bloom (five mips, fixed by `BloomNode`) | quarter resolution | half resolution | half resolution |
| Milky Way texture | 2k | 4k | 4k |
| Star twinkle | off | on | on |
| Sky-glow volume | 64 × 64 × 12 | 128 × 128 × 16 | 128 × 128 × 16 |
| Sky environment map for glossy reflections | sky-view lookup only | 64-pixel cube, sliced | 128-pixel cube, sliced |

The hardware class decides the preset, not the API: a strong GPU on the WebGL2 backend gets High. The class names and outputs are the ones the drive plan budgets against. The honest night, the data, the light units and the clock are identical on all three. Presets change how finely things are drawn, never what is true.

---

## 8. Realism validation

### 8.1 Tools

| Tool | Version checked | Used for |
|---|---|---|
| Vitest | 5.1.1, installed in phase 0 (needs Node 22.12+, 24 or 26+; works with Vite 8). Its benchmarks are a test-context `bench` fixture run by `vitest bench`, not a top-level export as in Vitest 4. | Pure code: clock, ephemeris, units, atmosphere CPU reference, sky-glow CPU model, weather normalization and derivation, wetness, strike schedule, the function's handlers. Target 80 % line coverage on `src/core`, `src/sim`, `src/weather`, `src/sky/*.cpu.js`, `api/`. |
| Playwright | 1.65.1, installed in phase 0 | The running app, driven through `window.__skyline`. Projects: `webgl2-software` (SwiftShader; runs in CI and owns the golden images, which are per platform), `gpu` (this machine's GPU, headless, local; timing) and `software-timing` (the timing suite on SwiftShader). From T2.0, a third rendering project, `webgpu-software`, on Chromium's software WebGPU adapter with `?backend=webgpu`, its flags established by the spike (decision 6 after review): a required CI job from phase 2 if it proves reliable; otherwise a committed local report from a real GPU is required before merging changes under `src/render`, `src/sky`, `src/weather` or the materials. |
| pixelmatch | not installed | Playwright's `toHaveScreenshot` does the golden comparison (with pixelmatch inside). Add it when a test needs its own measure, such as T2.2's mean absolute difference. |

**Numbers before pictures.** Golden images break on driver changes and say nothing about physics. Most tests therefore read physical quantities: `pipeline.probe(x, y)` returns scene-referred luminance in cd/m² before exposure; `env.state` and `env.at()` return the CPU values; `__skyline.report()` returns both as JSON. Golden images are kept for layout and for "nothing changed" checks, rendered with `env.freeze(...)` and compared after `loop.settle()`.

### 8.2 Ground truth and tolerances

| Subsystem | Quantity | Ground truth | Tolerance | Task |
|---|---|---|---|---|
| Ephemeris | Azimuth and altitude of the Sun, Moon and five planets, airless, at 500 instants from 1940 to 2040 | JPL Horizons (DE441), observer at the city origin | 0.01° (measured in this research on nine samples: 0.001°; over the 600 fixture instants of phase 1 the worst is 0.0083°, Saturn, so the margin is small) | T1.2 |
| | The same with refraction | Horizons `APPARENT='REFRACTED'` | 0.05° above 2° altitude; 0.2° at the horizon (refraction models differ) | T1.2 |
| | Sunrise, sunset, civil, nautical and astronomical twilight | Derived from the Horizons fixtures at −0.833°, −6°, −12°, −18°; and the US Naval Observatory's API for sunrise, sunset and civil twilight on 24 dates | 60 s | T1.2 |
| | Moon: illuminated fraction, magnitude, angular diameter, sub-observer point | Horizons quantities (Illu%, APmag, Ang-diam, ObsSub-LON/LAT) | 0.5 points; 0.1 mag; 0.5 %; 1.2° (ours is geocentric libration) | T1.2 |
| | Eclipse obscuration at Las Vegas, 14 Oct 2023 and 21 Aug 2017 | NASA's published local circumstances, to be recorded in the fixture | 0.01 and one minute | T8.1 |
| Light | Shadow direction and length of a known roof corner at four pinned times | `height / tan(altitude)`, anti-solar azimuth | 2 % and 0.5° | T3.6 |
| Atmosphere | Vertical Rayleigh optical depth at 550 nm from sea level | 0.097 (standard atmosphere) | ±0.005 | T3.1 |
| | Zenith extinction in V at 620 m, clean dry air | 0.20 to 0.23 magnitudes per air mass (Green 1992) | in range for aerosol optical depth 0.05 to 0.08 (*corrected in phase 3:* the model gives 0.184 at 0.05 and 0.216 at 0.08, inside Green's range from 0.065; see T3.1) | T3.1 |
| | Air mass at the horizon | 38.09 (Kasten and Young 1989) | 36 to 39 on the effective sphere | T3.1 |
| | Top-of-atmosphere solar illuminance | 133.3 klx (Darula et al. 2005, for 1366.1 W/m²); the model's constants give 132.5 | ±2 % | T3.1 |
| | Direct-normal illuminance at the ground, clear sky | 103 to 108 klx with the Sun at the zenith (IESNA clear-sky formula); 123 klx measured on a clear summer day (Frostbite notes) | 95 to 125 klx for a Sun above 60° | T3.5 |
| | Sky luminance at 30 directions × 6 Sun altitudes (60°, 30°, 10°, 2°, −3°, −9°) | The oracle: takram's Bruneton table with the same medium | median error ≤ 10 % for Sun ≥ 2°; ≤ 25 % below (*corrected in phase 3:* ≤ 25 % at −3°, ≤ 40 % at −9°: Hillaire's multiple-scattering approximation, the limit section 7.4 states, draws the twilight arch toward the Sun 2 to 4 times darker than Bruneton's full orders; median 22 to 24 % at −9° from the ground over the CPU's 26 directions, 33 % over the GPU test's 12 sky directions, 37 % from 1,500 m; the horizontal illuminance row below passes at −9°) | T3.8 |
| | Horizontal illuminance from Sun +5° to −18°, clear sky | The *Explanatory Supplement* table (as tabulated by Schlyter): 4,540 lux at +5°, 759 at 0°, 79.1 at −3°, 3.41 at −6°, 0.116 at −9°, 0.00806 at −12°, 0.000645 at −18°. Kishida's 1989 measurements run 1.3 to 1.7 times higher from 0° to −6° (980; 330 at −2°; 51.6 at −4°; 5.2). Both go into `tests/reference/twilight.json`. | ±0.3 in log₁₀ to −12°, which spans the two sources; ±0.5 to −18° | T3.8 |
| | Contrast of a black target at the Koschmieder distance | 0.02 | ±0.01 | T3.4 |
| | Dip of the horizon from 10,668 m; coincidence of the sky's horizon with the terrain's | 3.07° | ±0.03° | T3.4 |
| Exposure | Predicted EV100: sunlit, heavy overcast, landscape under a full Moon | ANSI exposure guide values 15, 12, −3 to −2 | ±1 EV | T2.6 |
| Night sky | Moonless zenith with no artificial light | 21.4–21.9 mag/arcsec² (Hänel et al. 2018, Table 2); 22.0 in Falchi et al. 2016 | inside 21.4–22.0 | T3.7 |
| | Zenith with a full Moon at 60° | Krisciunas and Schaefer 1991, evaluated for the same geometry | ±0.5 mag/arcsec² (their stated accuracy is 8–23 %) | T3.7 |
| | Limiting magnitude at 22, 20, 18 and 16.7 mag/arcsec² | 6.62, 5.49, 3.97 and 2.83 from the Schaefer-based fit; Crumey's relation at 20 and 21 as an independent check | ±0.02 (the same formula; this guards the implementation); within 0.3 of Crumey | T4.2 |
| | Stars drawn on the Strip and at lights-out | 20–150; more than 2,000 | in range | T4.2 |
| Sky glow | Zenith brightness at each site in 8.3 | The measurement listed there | ±0.5 mag/arcsec² per site; median error ≤ 0.3 | T4.7 |
| | Artificial zenith luminance 5, 10, 20 and 40 km from the city centre | 38.8, 9.62, 2.25 and 0.40 mcd/m² (the Park Service's Garstang-model run for Las Vegas) | within a factor of 1.6 at each distance | T4.7 |
| | Total emission of the Las Vegas area | about 1.5 × 10¹⁰ lm (7,680 lm per person, 1.95 million people) | within a factor of 1.5 | T4.7 |
| | All-sky average against Duriscoe's distance-kernel model on the same grid | each other | within a factor of 1.5 at the 8.3 sites | T4.7 |
| | Emission conservation | Σ(base + street lamps + emitters) = satellite grid with nothing hidden | 1 % | T4.5 |
| | Linearity | Doubling emission doubles artificial luminance | 0.1 % | T4.6 |
| | GPU against CPU zenith luminance at five positions | each other | 10 % | T4.6 |
| | Top of the Las Vegas dome seen from Death Valley | "extends to 30° above the horizon" in the Park Service's all-sky image | visible to 20–40° in a moonless clear-air render | T4.7 |
| Clouds | Realized sky cover against requested | the request | ±0.05 | T6.1 |
| | Overcast at noon: horizontal illuminance; visibility of the Sun's disc | 5–25 klx; none | in range | T6.2 |
| | Overcast-to-clear zenith luminance ratio at night in the city, and 30 km out | 10.1 and 2.8 (Kyba et al. 2011, Berlin) | within a factor of 2 (5–20; 1.4–5.6) | T6.5 |
| Weather | Normalization of twelve recorded days (clear; `HZ`; `BLDU`; `-RA BR` with `RAB`/`RAE` remarks, 20 Aug 2023; `+TSRA`; `VCTS` with `VIRGA`; `OVC`; calm; missing fields; `CLR` under high cloud; a 1975 report with "35SM"; a 1940 month with no observations) | Hand-checked expected samples | exact | T5.2 |
| | Derived visibility against reported visibility when below 10 miles | the report | 25 % | T5.4 |
| | Thunderstorm begin and end on three archive days | `TSB`/`TSE` remarks | 10 minutes | T7.7 |
| Rain, wet | Fall speed from streak length | 6–9 m/s | in range | T7.2 |
| | Reflectance at 80° incidence, dry and wet asphalt | under 0.10; over 0.30 (Fresnel for water is 0.35 there) | as stated | T7.3 |
| | Film saturation and drying times | section T7.3 values | as stated | T7.3 |
| Lightning | Flash rate over ten minutes; flashes in any one second | the request; at most 3 | 10 %; hard limit | T7.5 |
| Determinism | Two runs of any pinned scene | each other | image difference under 0.5 % after `settle()` | every e2e spec |

### 8.3 Reference sites for sky glow

`tests/reference/sky_brightness_sites.json` holds each site's coordinates, zenith brightness, date, method and source. Values found during this research, all in mag/arcsec² at the zenith on clear, moonless nights:

| Site | Distance from the Strip | Zenith brightness | Source |
|---|---|---|---|
| A mile east of the Strip | 1.6 km | 16.61, 16.67, 16.96 | Globe at Night, sky-quality meter, 26 March 2011 |
| Las Vegas valley outside the core | 5–20 km | median 17.5 of 79 clear-sky readings | Globe at Night |
| Mt. Charleston Road at US-95 | about 27 km | 19.4 (zenith ratio 10.35) | Park Service, Duriscoe et al. 2018 |
| Tule Springs | about 24 km | 20.7 (ratio 2.22) | Park Service, 2018 paper |
| Government Wash, Lake Mead | 36 km | 20.12; 20.1 (ratio 4.96) | Park Service, 2004–05 and 2018 paper |
| Temple Bar, Lake Mead | about 76 km | 21.76; 21.8 (ratio 0.22) | Park Service, 2004–05 and 2018 paper |
| Sunrise Rock, Mojave National Preserve | about 95 km | 21.53 | Park Service, 2004–05 |
| Furnace Creek, Death Valley | about 157 km | 22.12 | Park Service, 2004–05 |
| Great Basin National Park | 311 km | 21.90, with the Las Vegas dome on the horizon | Park Service |

Distances marked "about" were computed for this table from approximate coordinates and are fixed from the papers' site coordinates in T4.7. Zenith ratios are converted with the Park Service's own reference of 171 µcd/m² for a natural sky.

Shape checks from the same sources: the dome's total brightness falls from magnitude −9.0 at 29 km to −3.2 at 173 km; "one must travel between 100 and 170 km from the city center to arrive at a sky that approximates 'natural' light"; the dome reaches 30° above the horizon from Death Valley and is listed as a light source in the Grand Canyon's night-sky report at 277 km.

What is missing is a peer-reviewed measurement inside the core. The two in-city rows are citizen-science readings from 2011; open question Q4 asks whether fresh ones can be taken.

### 8.4 Photo boards

As the README already does for Ensign Peak (`docs/photo-match.png`), `tests/reference/photos/` holds real photographs of Las Vegas with known place, date and time (to five minutes), each with its licence and the archived KLAS report for that hour. For each, the app is frozen at that instant with that day's weather and the camera matched; the pair goes on a board in `docs/validation/`. Twelve to start: clear noon, golden hour, sunset toward the Spring Mountains, civil twilight with lights coming on, deep night from the Strat, a full-Moon night, haze, a dust day, cumulus, overcast, monsoon rain with wet streets, lightning. Checked by eye and by three numbers per pair: the Sun's or Moon's position in the frame (0.5°), shadow azimuths (2°), and the ratio of horizon to zenith sky luminance where the photo is linear enough to measure. The boards are evidence, not a pass/fail gate.

### 8.5 CPU–GPU agreement

For each quantity with a CPU twin (key-light illuminance and colour, zenith luminance, sky-glow luminance, limiting magnitude, wetness), one e2e spec samples five camera positions and four times and requires the GPU probe and the CPU value to agree within 10 %. This is the test that catches a shader drifting from the model.

### 8.6 Test controls

| URL parameter | Meaning |
|---|---|
| `t` | ISO 8601 instant with offset, or `now` |
| `rate` | clock rate; `0` is paused |
| `wx` | `live`, `history`, or a preset id |
| `lights` | city-light factor 0–1 |
| `seed` | integer |
| `q`, `backend` | `auto` / `low` / `high` / `ultra`; `webgl` / `webgpu` |
| `ev` | fixed EV100 (disables auto-exposure) |
| `view`, `journey` | a viewpoint id; a journey id |
| `bench` | run the benchmark script |

`window.__skyline` gains `clock`, `timeline`, `env` (with `freeze`, `unfreeze`, `at`, `state`), `loop` (with `settle`), `pipeline` (with `probe`), `quality`, `capture()` and `report()`. Everything it has today stays, `perf` (phase 0) included (T0.5).

### 8.7 Performance

A performance suite, built in phase 0 (T0.8) so that every later phase is measured against today's app. Rewritten after review (decision 12).

**The hook.** `window.__skyline.perf`, additive to the hooks contract: `renderFrames(n)` draws the current view `n` times in a synchronous loop and returns each frame's time, not capped by vsync; `info()` returns one frame's `renderer.info` counts (draw calls, triangles, lines, points, geometries, textures, programs); `frames()` counts the frames the app's own loop has rendered; `gpu()` names the GPU and says whether it is a software rasterizer. Frame times are GPU time from `EXT_disjoint_timer_query_webgl2` where the browser has it, otherwise wall time with `gl.finish()` after each frame. (Measured in phase 0: on ANGLE Metal `gl.finish()` does not wait for the GPU, see the phase 0 outcome.)

**Scenes.** The baseline matrix: each city, each view, pinned day and pinned night, with the show clocks held.

**Metrics.** Time to ready (navigation start to the `skyline-ready` mark, when the app is interactive) and to the first frame; frame time median and 95th percentile over 120 frames; the `renderer.info` counts; bytes downloaded per city, before the app is ready and in all; gzipped JS and CSS from `vite build`, in total and per chunk; time from an edit to the frame that shows it, for hide, undo, move and a cutoff rebuild; and render on demand itself: a scene held still renders zero frames in five seconds, and with the show clocks running a scene renders only while something animates in view, at most 30 frames a second.

**Two tiers.**

| Tier | What | Where | Rule |
|---|---|---|---|
| Deterministic | Bundle size, bytes downloaded, `renderer.info` counts, idle-render counts | CI and locally (`pnpm test:e2e`), against `tests/reference/perf/budgets.json` | Counts must match exactly unless the file changes in the same commit; sizes may grow 3 %. |
| Timing | Frame time, time to ready, edit-to-frame latency | A real GPU, locally (`pnpm test:perf`), against a committed per-machine baseline in `tests/reference/perf/timing/`, keyed by a machine id with nothing personal in it (the GPU renderer string and the core count) | A scene fails if its median is more than 15 % slower or its 95th percentile more than 25 % on three attempts in a row (the timing projects retry twice), and the run fails if all scenes together, the geometric mean of their medians over the baseline's, are more than 10 % slower. On software rendering, recorded and gated only at 2×. `pnpm test:perf:update` rewrites the baseline. |

**Micro-benchmarks** with `vitest bench` for hot pure functions (`extrude`/`toGeometry`, terrain height lookups, `curveDrop`), reported; and unit tests with generous upper bounds (about ten times today's time) that catch an algorithmic blow-up on any machine.

**Rules for later tasks.** Section 9's budgets become entries of the budget file as they are measured, and every task whose acceptance line gives a time or a size adds a test to this suite. `?bench=1` (T2.8) remains the per-pass profiler on the reference devices, with GPU timestamp queries on WebGPU; its results go under `tests/reference/bench/`.

---

## 9. Performance and data budgets

These are budgets to design against. None is a measurement of code that does not exist yet; task T2.8 measures the renderer on the reference devices and adjusts the table once, with the reasons recorded. Each row becomes an entry of the performance suite's budget file (8.7) once it is measured.

**Today's app, measured in phase 0** (21 November 2026; `tests/reference/perf/budgets.json`): JavaScript 204.3 kB gzip in the entry chunk plus 47.2 kB for the BVH worker (201.8 kB before `main.js` was split), CSS 3.0 kB; Las Vegas downloads 29.2 MB before the app is ready and 31.2 MB in all (147 requests, most of them building models), Salt Lake City 21.9 and 22.0 MB; a frame draws 273 to 336 calls and 3.80 to 3.85 million triangles in Las Vegas, 140 to 144 calls and 3.33 to 3.34 million triangles in Salt Lake City, depending on the view. GPU frame times on the reference Apple M4 are in the phase 0 outcome (section 10).

### 9.1 Frame time

**Revised once in phase 2 (T2.8), against one device only.** Only the reference Apple M4 (10 cores) was available. The integrated-GPU laptop and the phone this section budgets for were **not measured**, so the Low column below is still a design budget, not a measurement. On the M4 at High, 1280 × 800: the phase 2 renderer's frame costs 1.14 times the classic renderer's on the WebGL2 backend (1.21 to 1.29 in the lighter Salt Lake City scenes, 0.98 to 1.15 in Las Vegas) and 0.87 times on WebGPU, measured interleaved in the same run (`tests/reference/reports/`). In the first quiet recording of `?bench=1` a whole frame took about 14 ms on either backend, of which the scene pass (today's city: terrain, buildings, shadows sampled) 11 to 13 ms; the bloom chain of section 7.3 is within measurement noise, the post chain and output about 1.7 ms, the exposure meter under 1 ms; peak texture memory 310 to 317 MB. Absolute times on this machine moved by half again between recordings with the GPU shared with the desktop; the ratios did not. What the measurement changes in the table: the city alone already takes 11 to 13 ms at 1280 × 800 on the M4, so High's 4.5 ms for the city holds only on a GPU about three times faster, or at a lower render scale; the environment's 4.0 ms on High is consistent with the 2 to 3 ms the post chain and meter cost here. CPU, not GPU, is the new renderer's tight resource: it submits a frame in about 5.4 ms of CPU against 1.1 ms for the classic renderer, and a frame whose shadow map is redrawn (the Sun moving during a scrub) costs about 14 to 20 ms of CPU, which caps a scrub near 30 to 40 fps on this machine. The budgets are otherwise left as they are until the other two devices are measured.


Hardware classes and outputs are the ones the drive plan uses, so the two tables can be read together. **Low** = integrated GPUs, phones and tablets, either backend, up to 1080p. **High** = mid-range discrete GPUs and Apple M-series, up to 1440p. **Ultra** = upper discrete GPUs and Apple M-series Pro or Max on WebGPU, up to 4K through an upscaler. Dynamic resolution (0.6 to 1.0) holds the budget before any feature is switched off.

| Milliseconds per frame | Low (30 fps) | High (60 fps) | Ultra (60 fps) |
|---|---|---|---|
| Frame | 33.3 | 16.7 | 16.7 |
| **Environment, always** (`budgetMs.environment`): atmosphere, shadows amortized, anti-aliasing, bloom, exposure, tone map, CPU | **7.0** | **4.0** | **4.0** |
| City: today's terrain and buildings (`budgetMs.city`) | 11.0 | 4.5 | 3.5 |
| **Left for a mode's own work in clear weather** (`budgetMs.modes`) | **15.3** | **8.1** | **9.2** |
| **Environment, in weather** (`budgetMs.weather`, added only when present): clouds and dust | 1.5 | 2.2 | 3.5 |
| … rain and lightning | 1.0 | 0.8 | 1.0 |
| … wet reflections | 0 | 1.0 | 1.2 |

The High column is the drive plan's own split: it allots 4.0 ms to "sky, shadows, exposure, bloom, tone mapping", 4.5 ms to buildings and terrain, and 8.1 ms to its mirrors, road, traffic, lamps, windshield and cabin. Weather is extra: a storm can add up to 4.0 ms on High. In a mode that is paid for in this order, none of which touches the mode's own features: render scale down to 0.6, then wet reflections off, then the cloud renderer one tier down, then rain particles halved.

Work that is not per-frame has its own limits: a full atmosphere LUT rebuild at most 2 ms; a sky-glow volume rebuild at most 4 ms on the GPU, at most once per 150 ms; a far-terrain-shadow rebuild sliced to at most 2 ms per frame; a sky environment-map refresh sliced to at most 1 ms per frame; no shader compilation after the loading screen on a preset's default feature set (pipelines for rain, lightning and night are pre-warmed during idle time after first paint).

### 9.2 GPU memory

P = render pixels at the typical internal resolution: 1600 × 900 on Low, 1920 × 1080 on High (1440p at scale 0.75), 2560 × 1440 on Ultra (upscaled when the canvas is larger). An HDR colour target costs 8 bytes per pixel (RGBA16F), depth 4. High at a full 1440p adds about 97 MB of scene targets.

| Megabytes | Low (P = 1.44 M) | High (P = 2.07 M) | Ultra (P = 3.69 M) |
|---|---|---|---|
| Already there today: two ground photos with mipmaps (163, measured from the files) and city geometry (roughly 70; not measured in phase 0) | 233 | 233 | 233 |
| Scene targets | MSAA 2×: 35, resolve 17 | MSAA 4×: 99, resolve 25 | colour, depth, normal+roughness, velocity: 74 |
| Temporal history, reflections, bloom, cloud buffers | 8 | 30 | 95 |
| Shadow maps (32-bit depth) | 2 × 1024²: 8 | 3 × 2048²: 50 | 4 × 2048² + one local 2048²: 84 |
| Atmosphere LUTs, froxel atlas, sky-glow volume, emission mips | 4 | 6 | 9 |
| Cloud maps, cloud shadow, far terrain shadow | 4 | 6 | 12 |
| 3D noise (128³ + 32³) | 0 | 8 | 8 |
| Stars, Moon, Milky Way (2k / 4k / 4k, with mipmaps) | 14 | 48 | 48 |
| **New in this plan** | **about 90** | **about 270** | **about 330** |
| **Total** | **about 325** | **about 505** | **about 565** |

The ground photos are half of the Low total. Compressing them to a GPU format (KTX2/Basis, typically a four- to six-fold saving) is the single largest memory win available. The regional tile pyramid is deferred (section 2.3), so these two photos remain the dominant cost; compression is an optional task here (T8.3).

### 9.3 Download

| Asset | When it loads | Budget (transfer size) |
|---|---|---|
| JavaScript | First paint | Today's bundle: 204.3 kB gzip plus a 47.2 kB worker (measured in T0.8). Measure the `three/webgpu` + TSL bundle in T2.1; the increase must stay under 350 kB gzip, or the night and storm modules move behind dynamic imports until it does. For scale, the unminified sources in `node_modules/three/build` are 0.66 MB (`three.module.js`), 1.35 MB (`three.webgpu.js`) and 1.47 MB (`three.core.js`, shared by both). |
| `astronomy-engine` | First paint | 116 kB minified, 47 kB gzipped (`astronomy.browser.min.js` 2.1.19, measured). |
| `stars.bin` | First night frame | 9,096 stars × 10 bytes = 91 kB, 69.2 kB gzipped (phase 4, decision 52: octahedral directions; was 12 bytes, 88.6 kB gzipped); budget 80 kB gzip. |
| Moon map 1024 × 512 | First frame with the Moon up | 150 kB |
| Milky Way 2k / 4k | First dark frame (sky fainter than 19 mag/arcsec²) | 0.5 MB / 2 MB |
| Night-lights grids | First night frame | metro 0.3 MB, region 0.3 MB (mostly zeros; compresses well) |
| 3D cloud noise | — | 0: generated on the GPU, sliced over about 30 frames, High and Ultra only |
| Weather | Start, then every five minutes while live; one request per month of history visited | live window under 30 kB gzip; a month of history under 150 kB gzip |
| **Added to first paint** | | **under 400 kB** |
| **Added in total over a session** | | **under 4 MB** (a Las Vegas session downloads 31.2 MB today, measured in T0.8: terrain, imagery, buildings and 131 building models; the plan's earlier "about 17 MB" counted only `public/data/lv/`) |

---

## 10. Phased roadmap

Sizes: **S** up to one day, **M** two to four days, **L** one to two weeks, for one senior engineer. "∥" marks tasks that can run at the same time as the ones named. Every phase ends in a state that can be deployed. Every task follows the repo rule of tests first: the test named under "Tests" is written before the code and fails first.

```mermaid
flowchart LR
  P0["0 Foundations"] --> P1["1 Real Sun, Moon, time"]
  P1 --> P2["2 Renderer"]
  P2 --> P3["3 Atmosphere and light"]
  P3 --> P4["4 Honest night"]
  P3 --> P6["6 Clouds"]
  P1 --> P5["5 Weather data"]
  P5 --> P6
  P6 --> P7["7 Rain, wet, storms"]
  P4 --> P8["8 Stretch"]
  P7 --> P8
  P0 -.-> D["Data pipelines T4.0, T4.1, T4.3, T4.4 (any time after phase 0)"]
  D -.-> P4
```

The drive and flight plans can start against stubs after phase 1 and get real light after phase 3 (section 11.1).

One phase per branch and pull request. Review checkpoints at the end of phase 1 and at the end of phase 4 (decision 10 after review).

### Phase 0 — Foundations (no visible change; about one week; done 21 November 2026)

| ID | Task | Size | After | ∥ |
|---|---|---|---|---|
| T0.1 | Toolchain: Node pin, Vitest, Playwright, CI | S | A5 | |
| T0.2 | Baseline: golden screenshots and numbers for today's app | S | T0.1 | T0.4 |
| T0.3 | Extract `main.js` into modules | M | T0.2 | |
| T0.4 | `core/` (earth, units, rng, time) and `contracts.d.ts` | S | T0.1 | T0.2, T0.3 |
| T0.5 | `window.__skyline` contract test | S | T0.3 | T0.6 |
| T0.6 | Buildless-ESM guard | S | T0.3 | T0.5 |
| T0.7 | `cities.json`: `tz`, `icao`, `iemStation`, `stationElevationM` | S | T0.1 | any |
| T0.8 | Performance suite: measuring hook, budgets, per-machine timing baseline | M | T0.2 | T0.3 |

**T0.1 Toolchain.** *Goal:* tests can run locally and in CI. *Files:* `package.json`, `.nvmrc`, `vitest.config.js`, `playwright.config.js`, `.github/workflows/ci.yml`. *Steps:* pnpm; require Node `>=22.12` in `engines` and `.nvmrc` (24; this machine has 24.10); add the current stable `vitest` and `@playwright/test` as dev dependencies (5.1.1 and 1.65.1 on 21 November); scripts `test`, `test:unit`, `test:e2e`, `test:goldens:update`, `test:perf`, `test:perf:software`, `test:perf:update`, `test:perf:budgets:update`, `bench` (`test:live` arrives with the weather tests in phase 5); Playwright projects `webgl2-software` (Chromium with `--enable-unsafe-swiftshader --ignore-gpu-blocklist --use-angle=swiftshader`, used for goldens), `gpu` and `software-timing` (T0.8); CI runs unit and `webgl2-software`. *Accept:* `pnpm test` passes on a clean checkout. *Tests:* the suites of T0.2 to T0.8.

**T0.2 Baseline.** *Goal:* a fixed reference for "no behaviour change". *Files:* `tests/e2e/baseline.spec.js`, `tests/helpers/app.js`, `tests/reference/baseline/<platform>/`. *Steps:* for `lv` and `slc`, each view in `cities.json`, pinned day and pinned night: wait for `window.__skyline` and `attractions.ready`, hold the fountain, LED and wheel clocks (`attractions.freeze(47)`), redraw the shadow map, isolate storage (a fresh browser context per test), screenshot at 1280 × 800. Goldens are per platform; a platform with none renders and checks for errors but skips the comparison, and a CI job generates Linux goldens on request. The numbers (bundle size, `renderer.info`, frame time) moved to T0.8. *Accept:* ten goldens committed (about 10 MB). *Tests:* the spec itself, with a 0.1 % pixel tolerance; `SKYLINE_GOLDEN_STRICT=1` compares every pixel.

**T0.3 Extract `main.js`.** *Goal:* the module map of section 5.2, moving code without changing it. *Files:* everything marked `(move)` in 5.2; `src/app/context.js`, `src/app/events.js`; the skill's `skyline_tool.py`. *Steps:* move the code module by module, keeping the order in which objects and materials are created (it decides draw order); replace the module-level `dirty` flag with `loop.invalidate()` behind the same name; add the `buildings:changed` and `buildings:rebuilt` events at `apply()`, `place()` and `rebuild()`; wrap dome, fog, lights and `applyNight()` as `sky/legacySky.js`. Keep in `main.js` the `initAttractions` import and call, and teach `skyline_tool.py` to find the other hooks across `src/` (the skill is in the repo, so this replaces the marker comment once planned); do not move or edit the four integration files. *Accept:* T0.2 goldens unchanged; `skyline_tool.py upgrade` reports nothing to do and `check` passes for one building model in each city, one extra and the fountain; `main.js` under 150 lines; no new file over 400 lines; undo, drag, search, context menu and city switch work. *Tests:* T0.2 suite; unit tests for `extrude()` vertex counts on recorded buildings (flat, courtyard, pyramid, dome, leaning); a unit test that runs `skyline_tool.py upgrade`.

**T0.4 `core/` and contracts.** *Files:* `src/core/earth.js`, `units.js`, `rng.js`, `time.js`, `src/contracts.d.ts`, `tests/unit/core/*.test.js`. *Steps:* `earth.js`: `EARTH_RADIUS`, `REFRACTION_K = 1/7`, `EFFECTIVE_RADIUS`, `curveDrop`, `planetCenter(city)`, `altitudeOf(pos)`, `horizonDistance(h)`, `toGeodetic(x, z)` and `toLocal(lat, lon)` (transverse Mercator about the origin, matching the `+proj=tmerc` string in `terrain.json`); `units.js`: EV100, magnitude ↔ lux, mag/arcsec² ↔ cd/m² (`L = 10.8 × 10⁴ × 10^(−0.4 m)`), colour temperature → linear sRGB and spectrum → linear sRGB (CIE 1931 observer; the drive plan's lamp colours use both); `rng.js`: `rand(seed, ...keys)` returning a float in [0, 1) from a 32-bit integer hash, stateless; `time.js`: zoned conversions through `Intl`. *Accept:* `curveDrop` equals today's to the last bit; `horizonDistance(10668)` = 398.2 km ± 0.1; `toLocal(35.6106, −115.3883)` (Primm) = (−19.525 km, −55.912 km), PROJ's answer for the `+proj=tmerc` of `terrain.json`, to 1 cm (the (−19.4, −56.1) first written here was 0.13 and 0.19 km off); 22.0 mag/arcsec² ↔ 1.71 × 10⁻⁴ cd/m²; `rand` is uniform (chi-square over 10⁵ draws) and identical across runs. *Tests:* as listed.

**T0.5 Hooks contract test.** *Files:* `tests/e2e/hooks.spec.js`. *Steps:* for both cities, assert every member `window.__skyline` has (`tall, renderer, scene, camera, controls, sun, invalidate, settings, setSetting, focusOn, flying, setView, select, selectedId, screen, place, movedIds, hiddenIds, perf, attractions`) exists and behaves, and the `attractions` members the checker's probe uses (`ready, extras, fountains, find, freeze, summary`, plus `animating`); assert the element ids the app and the checker use exist: `scene, top, bar, city, search, city-menu, results, count, toggle-all, list, empty, card, tools, night, options-toggle, compass, zoom-in, zoom-out, settings, cutoff-out, settings-reset, about, tip, menu, dock, hint, toast, changes, reset-all, credit, loading` (the probe also asks for `panel`, which no longer exists). *Accept and tests:* the spec passes now and is required to pass in every later phase; members are added, never removed.

**T0.6 Buildless guard.** *Files:* `tests/e2e/buildless.spec.js`, `tests/helpers/staticServer.js`, `tests/unit/sourceHygiene.test.js`. *Steps:* a static server serves `src/` and `node_modules/` from the repo and everything else from `public/`, with an import map generated from `package.json` (`three`, `three/addons/`, `three/webgpu`, `three/tsl`, and each dependency's ESM entries); JSON imports in app source (`../data/cities.json`) resolve against the repo and are served as `export default …` modules, as the landmark tool's server does; bare imports are rewritten in the served files too, for the BVH worker; the spec boots both cities from it. The hygiene test checks `src/` for `?raw`, `?url`, `?worker`, `import.meta.env` and bare imports not in the map, and allows relative JSON imports. *Accept:* the app boots without Vite. *Tests:* both.

**T0.7 City configuration.** *Files:* `data/cities.json`, the four Python scripts (read-only use), `tests/unit/cities.test.js`. *Steps:* add `"tz": "America/Los_Angeles"`, `"icao": "KLAS"`, `"iemStation": "LAS"`, `"iemNetwork": "NV_ASOS"`, `"stationElevationM": 664.5` for `lv`; `America/Denver`, `KSLC`, `SLC`, `UT_ASOS`, 1288.1 for `slc`; elevations from NOAA's station metadata (`api.weather.gov/stations/<icao>`: 2,180 ft and 4,226 ft), recorded in a `stationNote` beside them. *Accept:* schema test passes for every city; the pipeline scripts still run (they read only the keys they name). *Tests:* a JSON-shape test that fails if a city lacks any field this plan reads.

**T0.8 Performance suite.** *Files:* `src/render/perf.js`, `src/app/hooks.js`, `tests/e2e/perf.budgets.spec.js`, `tests/e2e/perf.timing.spec.js`, `tests/helpers/perf.js`, `tests/reference/perf/budgets.json`, `tests/reference/perf/timing/<machine id>.json`, `tests/bench/hot.bench.js`, `tests/unit/perf/bounds.test.js`. *Steps:* section 8.7: the `window.__skyline.perf` hook; the deterministic tier over the baseline scenes (bundle, bytes per city, `renderer.info`, render on demand) against a committed budget file; the timing tier against a per-machine baseline; micro-benchmarks and upper-bound unit tests; record this machine's baseline. *Accept:* the deterministic tier passes in CI and locally; the timing tier passes against its own baseline on the reference machine; budgets and baseline committed. *Tests:* the suite.

**Phase 0 outcome (21 November 2026).** Done on one branch, one commit per task. Verified: the ten goldens match the refactored app pixel for pixel in a strict run (one earlier strict run showed 7 and 11 differing pixels in two night scenes, and the untouched app also shows a few such pixels now and then on SwiftShader, so a strict run can flake); `upgrade` has nothing to do and `check` passes for the Stratosphere and Astra Tower models, the High Roller and the Bellagio fountain; the hooks, buildless and budget suites pass for both cities. `main.js` is 80 lines; the largest new module is 133. Corrections found on the way: the Primm coordinates (T0.4); `skyline_tool.py` could not find `cities.json` (fixed); a Las Vegas session downloads 31.2 MB, not about 17 (section 9.3); `gl.finish()` does not wait for the GPU on ANGLE Metal, so frame times come from GPU timer queries (8.7); and the 15 % timing gate is narrower than this machine's run-to-run spread, see below. Timing baseline on the reference machine (Apple M4, 10 cores, headless Chromium on ANGLE Metal, 1280 × 800, committed in `tests/reference/perf/timing/apple-metal-renderer-apple-m4-10c.json`): GPU frame-time medians 15.0 to 22.4 ms in Las Vegas and 13.8 to 19.4 ms in Salt Lake City (95th percentiles 18 to 43 ms); ready in 1.46 s (lv) and 0.67 s (slc), first frame at 2.16 s and 1.11 s; hide-to-frame 28 and 25 ms, undo 22 and 19 ms, move 19 ms, a cutoff rebuild 597 and 201 ms. The spread is the caveat: the same build measured 13 to 66 ms for one scene across runs that evening while other sessions shared the machine, and on a quiet run one median in twelve still exceeded the 15 % gate (26.0 ms against 22.3). The review of the phase therefore changed how the gate is applied, not its size: a scene that misses is measured again twice, and a 10 % gate on all scenes together was added, where that noise averages out. With that, on a machine another session was loading heavily (load 15 to 34 on 10 cores), all ten scenes passed and the overall figure was 1.01 times the baseline; the CPU-bound numbers did not hold up under that load (Salt Lake City's time to ready measured 950 to 1,057 ms against 669), and a failure now says when the machine is busy. R12 records the risk. The same review added `tests/e2e/interactions.spec.js`, seven cases of real pointer and keyboard input (search, the list, the card, the undo toast, shortcuts, click, right-click menu, dragging a tower, day and night, map options, the city menu, viewpoints, zoom), because the goldens and the hooks contract go through `window.__skyline` and cannot see a lost listener; all seven pass on the split code.

### Phase 1 — Real Sun, Moon and time, on today's renderer (about one week)

Visible result: Now (or a `?t=` link) shows the live Sun or Moon, while the app still opens on the pinned day (decision 4 after review); in the clock state shadows fall where they really fall, a time bar scrubs the day, building lights fade in through dusk. The hand-tuned look of today is kept and interpolated; phase 3 replaces it.

| ID | Task | Size | After | ∥ |
|---|---|---|---|---|
| T1.1 | `SimClock` | S | T0.4 | T1.2 |
| T1.2 | Ephemeris wrapper and JPL fixtures | M | T0.4 | T1.1 |
| T1.3 | Key light and shadow follow the ephemeris | S | T1.1, T1.2, T0.3 | T1.5 |
| T1.4 | Continuous day–night look; continuous `night` uniform | S | T1.3 | T1.5 |
| T1.5 | `#sky-toggle` and the `#sky` popover's phase 1 rows, quick jumps, keyboard, `?t=` | M | T1.1 | T1.3 |
| T1.6 | Sun and Moon discs on the legacy dome | S | T1.3 | |
| T1.7 | `env` facade with stubs, pinned and clock states | S | T1.1, T1.2 | |
| T1.8 | `Timeline`, transport bar, a built-in test journey | M | T1.1, T1.5 | T1.6 |
| T1.9 | `FrameLoop` tiers | S | T1.1 | |

**T1.1 `SimClock`.** *Files:* `src/sim/clock.js`, `tests/unit/sim/clock.test.js`. *Steps:* implement section 11.2; live mode reads an injected `now()`; `?t=` parsing (ISO 8601 with offset, or `now`). *Accept:* the guarantees of 11.2. *Tests:* rate and pause; `seek` threshold; `setLocal` across both 2026 daylight-saving changes in `America/Los_Angeles` (8 March, 1 November) and for a 1955 date; negative rate; `step` exactness.

**T1.2 Ephemeris.** *Files:* `src/sky/ephemeris.js`, `scripts/fetch_test_fixtures.py`, `tests/fixtures/horizons/*.json`, `tests/unit/sky/ephemeris.test.js`; dependency `astronomy-engine@^2.1.19`. *Steps:* `at(timeMs)` → `CelestialState` (section 5.4) using `Equator(body, time, observer, true, true)` and `Horizon(..., 'normal')`; angular radius from the topocentric distance (not `Libration().diam_deg`, which is geocentric and 1.2 % off when the Moon is low); the Moon's phase from the topocentric airless directions of Sun and Moon (`Illumination()` is geocentric and differs from Horizons' Illu% by up to 0.8 points, outside the 0.5 tolerance; the topocentric fraction agrees to 0.004); Moon orientation from `Libration` and `RotationAxis`; `eqjToScene` from `Rotation_EQJ_HOR`, whose horizontal axes are x north, y west, z up (so scene x = −y, y = z, z = −x); `events(day)` from `SearchRiseSet` and `SearchAltitude` (−0.833°, −6°, −12°, −18°); scene mapping `x = sin(az)·cos(alt)`, `y = sin(alt)`, `z = −cos(az)·cos(alt)` (the formula at `main.js:103`). The fixture script queries JPL Horizons for the Sun, Moon and five planets from the city origin at 500 instants between 1940 and 2040, airless and refracted (one request at a time with a pause between them and a generic User-Agent, `interactive-skyline-fixtures/1.0`, with nothing about the person running it; the API does not allow browser use, so it is build-time only), plus sunrise, sunset and civil twilight from the Naval Observatory's API for 24 dates. *Accept:* section 8.2 ephemeris rows. *Tests:* against the fixtures; direction mapping (azimuth 90° → +x, 0° → −z); the eclipse of 14 October 2023 reports obscuration 0.82 ± 0.01 at 16:26 UTC ± 1 min.

**T1.3 Light follows the ephemeris.** *Files:* `src/sky/legacySky.js`, `src/sky/lighting.js`. *Steps:* each frame set the directional light from `env.state.key`; keep today's shadow square but re-aim it; set `renderer.shadowMap.needsUpdate` when the light has moved more than 0.1° (not every frame); intensity 0 when `key.body` is `'none'`. *Accept:* at the "Classic afternoon" instant the T0.2 day goldens match within 1 % (that instant is Las Vegas'; Salt Lake City's Sun is nearest 245°, 32° at 31 March 2026 22:53:20 UTC, 0.18° away, and its goldens are compared there); scrubbing a day at 60 fps re-renders the shadow map at most once per 0.1° of solar motion. *Tests:* e2e: two pinned times, light direction equals the ephemeris within 0.01°; shadow-map render count over a scripted scrub.

**T1.4 Continuous look.** *Files:* `src/sky/legacySky.js` (it sets the shared `night` uniform; `src/night.js` itself is not edited). *Steps:* replace the two tables at `main.js:59-60` with five keyframes by solar altitude (+10°, 0°, −6°, −12°, −18°) interpolated smoothly; the `night` uniform becomes `smoothstep(+2°, −6°)` of solar altitude. Marked in code as interim. *Accept:* no visible step anywhere in a dusk scrub; at the reference night the T0.2 night goldens match within 2 %. *Tests:* e2e: frame-to-frame mean luminance change under 3 % across a 400-frame dusk scrub.

**T1.5 The `#sky` popover.** *Files:* `index.html` (`#sky-toggle` in `#tools`, the `#i-clock` icon, `#sky`), `src/style.css`, `src/ui/skyPopover.js`, `src/ui/popovers.js`, `tests/e2e/skyPopover.spec.js`. *Steps:* the phase 1 rows of section 4.2 with the existing `.pop`, `.field`, `.row` and `.seg` styles (the scrubber track is a CSS gradient built from `ephemeris.events()`); `#sky` joins the popover list so only one of `#settings`, `#sky` and `#city-menu` is open; quick jumps; keys of section 4.5, `T` toggling `#sky`; any time control enters the clock state; `?t=` round-trips to the address bar on pause. *Accept:* keyboard-operable with visible focus; works at 720 px and below with the existing media rules; scrubbing is 60 fps on the reference High device (corrected in phase 1: no scene renders at 60 fps on the reference M4 even standing still, 13.8 to 22.4 ms of GPU time in the phase 0 baseline, so the timing test gates a scrub step's CPU cost at 4 ms and the scrub's frame rate at 85 % of what the scene itself renders, capped at 60); the readout shows the city's local time and zone abbreviation, not the visitor's; with `#sky` closed and the app pinned, the T0.2 goldens are unchanged except for `#sky-toggle` itself (corrected in phase 1: the goldens are full-page and include `#tools`, so a visible new button there cannot leave them unchanged; they were regenerated in the review of the phase, after checking that only the tools column differs). *Tests:* drag to sunset → clock within one minute of `events().sunset`; `N` returns to live; typing in the search box does not trigger shortcuts; opening `#sky` closes `#settings` and the reverse.

**T1.6 Sun and Moon discs.** *Files:* `src/sky/legacySky.js`. *Steps:* two camera-facing quads at 110 km with correct angular size; the Moon quad's fragment shades a sphere lit from the Sun's direction, so its phase and tilt are right. Interim; replaced in T3.3. *Accept:* the Moon's lit fraction on screen matches `phaseFraction` within 5 % at four phases. *Tests:* e2e pixel-count of lit Moon pixels at four pinned dates.

**T1.7 `env` facade and compatibility.** *Files:* `src/env/environment.js`, `src/env/nodes.js` (stubs), `src/app/settings.js`, `src/app/hooks.js`, `src/ui/settingsPanel.js`. *Steps:* build `env.state` from clock and ephemeris; every other field of section 11.4 present with the stub values of 11.1; `freeze` and `unfreeze`; the pinned and clock states of sections 4.2 and 5.6 (`settings.night` persisted in the pinned state, derived and not persisted in the clock state; `#night` stays a one-click button and returns to the opposite pinned look); `__skyline` gains `clock`, `env`, `loop`. *Accept:* T0.5 passes; `setSetting('night', true | false)` gives today's pinned night and day, goldens unchanged; entering the clock state from `#sky` and leaving it with `#night` works. *Tests:* contract test asserting every key of `EnvState` exists and has the right type; the two-state transitions.

**T1.8 Timeline and transport bar.** *Files:* `src/sim/timeline.js`, `src/ui/transport.js`, `tests/unit/sim/timeline.test.js`, `tests/e2e/transport.spec.js`. *Steps:* section 11.3; the bar of section 4.3; a 120-second test journey (`?journey=test`, a straight camera track across the valley) that exists only to exercise the contract. *Accept:* scrubbing the journey moves the clock and the Sun; "Depart at" moves the Sun and not the camera; `frozen-sky` holds the clock. *Tests:* unit: progress ↔ time mapping, `setStart`, `setTimeOfDay`, end behaviours; e2e: the three acceptance statements.

**T1.9 Frame loop tiers.** *Files:* `src/render/frameLoop.js`, `tests/unit/render/frameLoop.test.js`. *Steps:* section 5.5 with injected `requestAnimationFrame` and clock; `settle()`. *Accept:* paused and still, with no show or LED surface in view → zero renders in ten seconds; clock at 1× → two per second; a fountain in view → thirty per second (still driven by the tick in `attractions.js`, through `invalidate()`); scrubbing → every frame. *Tests:* unit with a fake scheduler.

**Phase 1 outcome (22 November 2026).** Done on one branch on top of phase 0: T1.1, T1.2, T1.7, T1.9, T1.5 and T1.8 one commit each, and T1.3, T1.4 and T1.6 in one commit because they share the legacy sky's update path. The app still opens pinned, and with `#sky` closed it draws exactly what it drew at the end of phase 0: with `#sky-toggle` hidden all ten phase 0 goldens passed, and every scene's `renderer.info` and idle counts in the budget file are unchanged. With the button visible the five day goldens failed on the tools column alone (about 1,350 pixels, 0.13 %, against a 0.1 % gate), and the five night goldens passed because the dark button stays under it. The button is what decision 3 asks for, so the review of the phase regenerated the ten goldens on purpose and compared each with its phase 0 version pixel by pixel: every differing pixel lies in the tools column, around the day/night and clock buttons and their shadows (x 1192 to 1279, y 480 to 627 of 1280 × 800), and nothing in the scene moved. The diagnostic switch that hid the button was removed with that. Measured: the ephemeris against JPL Horizons at 500 Las Vegas and 100 Salt Lake City instants from 1940 to 2040 is within 0.0083° airless (Saturn; the Sun and Moon within 0.005°), refracted altitudes within 0.003°, rise, set and twilights within 27 s of the times derived from Horizons and 51 s of the Naval Observatory's minute-rounded times, and the 14 October 2023 eclipse peaks at 16:26 UTC with obscuration 0.82. The key light matches the ephemeris within 0.01°, the shadow map is redrawn at most once per 0.1° of solar motion, a 400-frame dusk scrub moves mean luminance less than 3 % a frame, the Moon's lit fraction on screen matches the phase within 0.05 at four phases, the classic afternoon matches the day goldens within 1 % (Salt Lake City at its own instant, 31 March 2026 22:53:20 UTC), and the reference night matches the night goldens within 2 %. Corrections found on the way: astronomy-engine's `Illumination()` phase is geocentric, 0.8 points off Horizons, so the Moon's phase is computed from the topocentric directions (T1.2); the fixture script sends a generic User-Agent, not an identifying one (T1.2); the ephemeris uses three.js's Vector3 and Matrix3 (5.4 said "no three.js"); no scene renders at 60 fps on the reference M4 even standing still, so T1.5's scrub test gates the CPU per step (4 ms) and the frame rate against the scene's own; the popovers at 720 px and below now sit beside the tools column, which `#sky-toggle` made taller than their old 240 px offset; `env.freeze()` enters the clock state; in the pinned night the key light is still today's stand-in moon at 245°, 32°. Two bugs were found by the new tests and fixed: the first scrubber move from the pinned state was lost (entering the clock state re-rendered the slider before it was read), and the ambient tier fell to about one frame a second when animation frames arrived irregularly (its next frame is now due on a steady cadence). The bundle grew by 39.8 kB of gzipped JavaScript (251.7 to 291.5 kB: astronomy-engine, tree-shaken, and the new modules) and 0.6 kB of CSS. The timing tier was run once on a machine other sessions were loading (load 9 to 22 on 10 cores): time to ready, edit latency and the scrub tests passed; three scenes' GPU frame-time medians and the all-scenes figure (1.12 against 1.1) did not, on scenes whose draw calls and triangles had not changed, so it needs a quiet re-run before it says anything about phase 1. The e2e suite on SwiftShader took about an hour under that load; the light spec's dusk scrub alone about 28 minutes. **Review of the phase (22 November 2026).** Re-run by the reviewing session on the merged branch: unit tests 186 passed and 4 skipped (the night-lights landmark checks, which wait for the real tiles); Python tests 66 passed; the timing tier on a quieter machine passed all ten frame-time scenes at 1.03 times the phase 0 baseline overall (0.90 to 1.11 by scene), so the frame-time misses in the phase's own run were load; Las Vegas's time to ready and cutoff rebuild missed in that run (2,462 ms against 1,458; 764 ms against 597) after another session's tests started, and had passed in the phase's own run, so no timing gate failed twice but no single run was clean. The full software suite ran 50.7 minutes at load 17 to 23: 86 passed, 1 skipped, and the 4 that failed (timeouts) passed when re-run alone; the software project now retries once. The Sun and Moon discs were checked by eye with the camera aimed at each. Fixed in review: Space resumed a journey at 1× whatever its speed. The data pipelines branch (T4.0, the data halves of T4.1, T4.3 and T4.4, the Moon map) was merged in here; the real night-lights run still waits for an Earthdata token.

### Phase 2 — Renderer foundation (about two and a half weeks)

Visible result: the same scene on WebGPU where the browser has it, with real HDR: bloom on signs and the Sun, exposure that adapts when the user scrubs into night, a quality selector.

| ID | Task | Size | After | ∥ |
|---|---|---|---|---|
| T2.0 | Spike and go/no-go; the `webgpu-software` test project | S | phase 1 | |
| T2.1 | `createRenderer`, async boot, backend choice, capture | M | T2.0 | T2.2 |
| T2.2 | TSL building material (port of `night.js`) | M | T2.0 | T2.1, T2.3 |
| T2.3 | TSL terrain material, legacy dome and fog in TSL, material audit | S | T2.0 | T2.2 |
| T2.4 | `RenderPipeline`: scene pass, bloom, tone map, stages, `probe` | M | T2.1 | T2.5 |
| T2.5 | Photometric units and pre-exposure; `emissive()`, `pointSource()` | M | T2.1 | T2.4 |
| T2.6 | Auto-exposure: meter, prior, adaptation, Eye and Camera | M | T2.4, T2.5 | T2.7 |
| T2.7 | Quality presets, auto-detection, governor, display controls in `#settings` | M | T2.4 | T2.6 |
| T2.8 | Bench mode, performance HUD, budget review | S | T2.7 | |
| T2.9 | Landmark-checker compatibility test | S | T2.2 | T2.10 |
| T2.10 | Skill integration v7 (in the repo) | S | T2.9 | T2.11 |
| T2.11 | Fountain and extras on the new renderer; the show joins the scheduler and the simulation clock | M | T2.2 | T2.9 |

**T2.0 Spike.** *Goal:* know the cost before paying it. *Steps:* on a branch, boot the phase-1 app with `WebGPURenderer` (both `forceWebGL: true` and WebGPU), buildings in plain Lambert; list everything that breaks; measure frame time and load time with the performance suite (8.7) against the committed baselines on the same machine; run the landmark checker's browser flags; try a third Playwright project, `webgpu-software`, on Chromium's software WebGPU adapter with `?backend=webgpu`, and establish its flags (decision 6 after review). *Accept:* a short decision note in the PR: proceed if frame time on the WebGL2 backend is within 25 % of the classic renderer at this stage (unoptimised; phase 2 ships only within 15 %) and no blocker is found; otherwise stop, report, and take the WebGL fallback of section 7.1, which then gets its own planning pass. The note also says whether `webgpu-software` is reliable enough to be a required CI job from phase 2; if not, a committed local report from a real GPU is required before merging changes under `src/render`, `src/sky`, `src/weather` or the materials. *Tests:* none for the spike (throwaway); the `webgpu-software` project if adopted.

**T2.1 Renderer.** *Files:* `src/render/renderer.js`, `src/render/capture.js`, `src/main.js`, `index.html` (loading text). *Steps:* options `{ antialias, reversedDepthBuffer: true, forceWebGL }`, `logarithmicDepthBuffer` when reversed depth is refused; `await renderer.init()`; backend choice of 7.1; `renderer.highPrecision = true`; replace `renderer.capabilities.getMaxAnisotropy()` (`main.js:280`) with `renderer.getMaxAnisotropy()`; per-light `shadow.autoUpdate = false`; `capture()` renders one frame to a target and returns a PNG blob (the classic renderer's `preserveDrawingBuffer` has no WebGPU equivalent); `?renderer=legacy` keeps the classic path until phase 3. *Accept:* boots on Chrome (WebGPU), on Chrome with `?backend=webgl`, on Firefox and on Safari; T0.5 and T0.6 pass; picking, drag and undo work. *Tests:* e2e per backend: boot, hide a building, undo.

**T2.2 Building material.** *Files:* `src/render/materials/buildingMaterial.js`, `src/night.js` (re-export), `src/city/buildings.js`, `tests/e2e/buildingMaterial.spec.js`. *Steps:* the table in 7.12, LED surfaces included; two variants; keep the `uNight` behaviour for this phase by feeding `switchOn` from T1.4's ramp. *Accept:* at the reference night and Classic afternoon, the Strat, the Sphere and a block of low buildings match the classic renderer's image within 3 % mean absolute difference on the WebGL2 backend. *Tests:* that comparison, against goldens rendered by `?renderer=legacy` in the same run.

**T2.3 Terrain material and audit.** *Files:* `src/render/materials/terrainMaterial.js`, `src/sky/legacySky.js`. *Steps:* terrain as a node material with the photo as emissive (unchanged look); the gradient dome as a TSL `NodeMaterial`; exponential fog through `scene.fogNode`; confirm `LineSegments`, the transparent ground markers (`depthWrite: false`, `fog: false`) and `EdgesGeometry` render identically. *Accept:* T0.2 goldens within 2 % on the WebGL2 backend. *Tests:* the golden suite. *Found in phase 2:* three's classic shaders apply fog after tone mapping and sRGB encoding (`fog_fragment` follows `colorspace_fragment`), mixing the encoded colour with the fog colour's linear value, so the classic city has much less haze than the exponential-squared formula gives (a black surface 15 km away shows 11 of 255 instead of 44). The new renderer reproduces that mix in the classic display (`legacyFogNode`) and mixes in linear light in the shipped look.

**T2.4 Pipeline.** *Files:* `src/render/pipeline.js`, `tests/e2e/pipeline.spec.js`. *Steps:* `pass(scene, camera)` in half float; bloom (`BloomNode`); tone map; the stages of sections 5.4 and 5.7 (`addStage`, `setCamera`, and the `sceneColor`, `sceneDepth` and `bloom` nodes); `probe()` reads the pre-exposure HDR value at a pixel through a 1 × 1 copy and `readRenderTargetPixelsAsync`. *Accept:* with bloom strength 0 and ACES selected, output matches T2.3 within 1 %; `probe()` returns the luminance of a test quad of known emission within 2 %. *Tests:* both statements.

**T2.5 Units and pre-exposure.** *Files:* `src/core/units.js`, `src/env/nodes.js`, `src/sky/lighting.js`, materials. *Steps:* give the legacy look physical values (Sun 100,000 lux at high altitude falling with the T1.4 keyframes, sky ambient 15,000 lux, full Moon 0.25 lux, windows and glow per 7.12); implement `exposure`, `emissive()`, `pointSource()`; exposure chosen from a table by solar altitude for now. *Accept:* `probe()` on a sunlit white roof at noon reads 20,000 to 35,000 cd/m²; on a lit window at night 30 to 90 cd/m². *Tests:* those probes; a unit test that `pointSource` conserves flux across sprite sizes.

**T2.6 Auto-exposure.** *Files:* `src/render/exposure.js`, `tests/unit/render/exposure.test.js`, `tests/e2e/exposure.spec.js`. *Steps:* section 7.2: meter, prior, clamp, adaptation, the two modes, compensation. *Accept:* scrubbing noon → midnight → noon shows no frame brighter than 1.5× or darker than 0.67× its neighbours' mean luminance; a seek lands within 0.3 EV of the settled exposure on the first frame; panning from the Strip to the dark west settles in under four seconds. *Tests:* unit tests of the prior against the ANSI table (sunlit 15 ± 1, overcast 12 ± 1, full-moon landscape −2.5 ± 1); the three e2e statements. *As built in phase 2:* "settles" is taken as within 0.5 EV of the target (the 3 s darkening constant cannot reach 0.03 EV in four seconds from more than half a stop away); a seek lands on the prior plus the meter's last offset at a similar light level, then takes the first fresh meter reading at once; the prior's E_city counts the city's own emission seen by the camera (an interim 12 lux at full switch-on) besides 3 lux of ambient city light; the pan timing runs in the timing tier on a real GPU.

**T2.7 Quality.** *Files:* `src/render/quality.js`, `src/ui/settingsPanel.js` and `index.html` (Quality, Exposure and Reduce flashes in `#settings`, under a divider), `tests/unit/render/quality.test.js`. *Steps:* profiles of 7.14; detection: backend, adapter info, `deviceMemory`, `hardwareConcurrency`, canvas pixels, then a 30-frame fill-rate micro-benchmark (a full-screen 32-step ray-march into a half-float target); governor: if the 95th-percentile frame time exceeds budget for two seconds, lower render scale in steps of 0.1 to 0.6, then drop one tier; never raise a tier automatically; the user's choice is stored. *Accept:* the detected tier is shown in the UI; forcing each tier works on both backends; Ultra on the WebGL2 backend is refused with an explanation. *Tests:* unit tests of the decision table with recorded adapter-info samples; governor hysteresis with synthetic frame times.

**T2.8 Bench and review.** *Files:* `src/render/bench.js`, `tests/reference/bench/*.json`. *Steps:* `?bench=1` plays a fixed 20-second camera and clock script and prints per-pass GPU times (timestamp queries on WebGPU, frame deltas elsewhere) and peak texture memory. *Accept:* results for the three reference devices are committed, and section 9 is revised once against them. *Tests:* the bench runs headless without error. *As built in phase 2:* three r187 sums every pass's timestamps per frame and does not split them, so per-pass times are measured by difference with throughput (whole pipeline; scene pass alone; without bloom; with the meter) on both backends. Only the reference Apple M4 was available: the integrated-GPU laptop and the phone are not measured, and section 9 was revised against one device only.

**T2.9 Checker compatibility.** *Files:* `tests/e2e/landmarkChecker.spec.js`. *Steps:* reproduce the landmark checker in a test: serve `src/` without a bundler through an import map, run Chromium with `--headless=new --enable-unsafe-swiftshader --ignore-gpu-blocklist --virtual-time-budget=45000 --screenshot`, and make the probe's exact calls (section 3.3, point 4), by day and by night, for one building model, one extra and the fountain. The test's import map includes `three/webgpu` and `three/tsl`, the one thing the v6 tool lacks. *Accept:* a non-blank image with the model loaded in every case; the backend is chosen synchronously as WebGL2 and the app is ready inside the virtual-time budget. *Tests:* the spec.

**T2.10 Skill integration v7 (in the repo; same change as T2.1, T2.2 and T2.11).** *Files:* `.claude/skills/blender-landmark-model/scripts/skyline_tool.py`, `assets/skyline/{night,customModels,attractions,fountain}.js`, `assets/skyline/skyline-main.patch`, `references/interactive-skyline.md`; the refine skill's notes. *Steps:* `INTEGRATION = 7`; the import map gains `three/webgpu` and `three/tsl` and is otherwise built from `package.json`; the assets become the repo's v7 files, copied in the same commit (the repo owns them, decision 2 after review; note that on 21 November the assets still differed from `src/` in `customModels.placeModel` and in the Settings checkboxes `attractions.js` adds, because `skyline-main.patch` targets the older API, so the patch moves too); the tool already reads the split layout (phase 0); the probe adds `backend=webgl&q=low` and uses `env.freeze` for day and night when present, keeping `setSetting('night')` for older checkouts. *Accept:* `install`, `upgrade` and `check` pass on this repo and still pass on a checkout at integration v6. *Tests:* the skill's own evals; `tests/unit/landmarkTool.test.js`. *As built in phase 2:* the v7 integration files need the app's `src/render/`, so the tool keeps the v6 files in `assets/skyline/v6/` and installs v7 only where `src/render/materials/buildingMaterial.js` exists; an older checkout stays at v6. The checker needs installed Chrome or Edge: Playwright's Chrome for Testing does not exit after `--screenshot` in this mode.

**T2.11 Fountain, extras and the scheduler.** *Files:* `src/render/materials/fountainMaterial.js`, `src/fountain.js`, `src/attractions.js`, `tests/e2e/attractions.spec.js`. *Steps:* 7.12: port the fountain's `ShaderMaterial` to a node material on the same `InstancedMesh`; extras on the landmark variant, additive extras as emissive-only; replace the private `requestAnimationFrame` tick with a subsystem that votes `animated` under today's distance and frustum rule; compute the shared `clock` from the simulation clock at rates up to 1× and from wall time above; replace `renderer.shadowMap.needsUpdate` with the shadow system's invalidation; keep `__skyline.attractions` as it is. *Accept:* at `attractions.freeze(47)` the fountain matches the classic renderer's image within 5 % mean absolute difference on the WebGL2 backend; with the clock paused nothing animates and zero frames are rendered; the same instant gives the same jets after any scrub. *Tests:* the image comparison; render counters; a scrub-and-return determinism check. *As built in phase 2:* the show time is the simulated time in seconds since 1970 wrapped on the CPU at 80,000 s (a whole number of loops; float32 cannot hold the raw seconds closer than about 128 s); in the pinned looks, where the clock is paused by design, the show keeps running on wall time as before.

**Phase 2 outcome (22 to 23 November 2026).** Done on one branch on top of phase 1. T2.0 first, as a gate (`docs/plans/notes/01-phase2-spike.md`): the phase 1 app on `WebGPURenderer` with plain Lambert buildings drew the ten scenes at 0.82 times the classic renderer's frame time on the WebGL2 backend (0.96 with both on plain Lambert; WebGPU 0.77), no blocker; proceed. Then T2.1 to T2.11, committed in four code commits by group (the tree builds from the fourth; the modules depend on each other across tasks) and a series of fixes. **The ship gate**, measured interleaved in one run at fixed High quality (`pnpm test:perf:ab`, `tests/reference/reports/`): **1.139** overall on the WebGL2 backend (gate 1.15), but **the four Salt Lake City scenes miss one by one at 1.21 to 1.29** (their lighter scene makes the new fixed costs weigh more: a half-float MSAA target and its resolve, the output pass, the bloom chain); **0.872** on WebGPU, faster in every scene. **Parity before polish** (each against the classic renderer in the same run, WebGL2 backend on SwiftShader, `?display=classic`): buildings at the reference night and the classic afternoon 0.12 to 0.34 % (limit 3 %); the ten scenes 0.29 to 0.90 % from the classic renderer and 0.28 to 0.88 % from the T0.2 goldens (limit 2 %), before the goldens were regenerated; the pipeline at the classic display against a direct render under 0.0001 % (limit 1 %); the fountain 3.0 % by day and 4.5 % at night (limit 5 %). Then the shipped look: AgX with a small contrast and saturation lift, a little bloom mixed in, physical light (the Sun 100,000 lux scaled by the T1.4 keyframes, sky ambient from the clear-sky table, a full Moon 0.25 lux, 3 lux of interim city light, windows 60 cd/m², `_GLOW` 80 cd/m² a unit, LED skins 1,200 cd/m² dimmed at night), pre-exposure and automatic exposure; the goldens were regenerated on purpose for it, twice (the second time for the new bloom); contact sheets were made for review. Probes: a sunlit roof at solstice noon 24,488 cd/m² (20,000 to 35,000), lit windows at the reference night 77 cd/m² (30 to 90); `probe()` within 2 % of known emission. Exposure: a pan from the Strip to the dark west settles in 1.8 s (four); seeks back to a light level already metered land within 0.15 EV; **a first seek into a new light level does not meet the 0.3 EV line**: going from day into a Las Vegas night it lands 0.6 to 1.2 EV off and snaps to the meter a few frames later (the meter's offset from the prior is −0.8 EV in Las Vegas at night and +0.25 in Salt Lake City; no single prior term fits both). (Since decision 14, after the stability pass, Eye mode exposes at the prior alone, so in the default mode this line holds by construction; the metered behaviour, and this miss, belong to Camera mode.) Download: a default visitor fetches 394.7 kB of gzipped JavaScript (was 291.5: +103.2 kB, within the 350 kB allowed); the classic renderer is an 89.7 kB chunk fetched only with `?renderer=legacy`. Firefox (WebGL2 backend) and WebKit (WebGPU backend) boot both cities, hide and undo, by Playwright on this machine. The landmark skill is at integration v7 (`upgrade` has nothing to do; `check` passes for a building in each city, the High Roller and the fountain; an export of `6d91328` stays at v6, `upgrade` changes nothing there and `check` passes). **Found and fixed on the way:** TSL compiled a hash with a mutable temporary into two branches and hashed twice (no lit windows in the physical look); the classic renderer fogs after tone mapping, so the classic city has far less haze than its formula (reproduced exactly in the classic display); `PassNode` and `BloomNode` draw once per animation frame, so view tiles, `probe()`, `capture()` and timing loops reused one scene pass, and bloom then drew the scene twice; three's `BloomNode` cost 3.5 ms (replaced by section 7.3's named alternative); the show time in seconds since 1970 does not fit a float32 uniform (wrapped at 80,000 s); the display-referred highlight fed back into the exposure meter and the exposure chased itself; a frame drawn while a readback was in flight was never metered; the quality governor lowered the render scale on slow start-up frames (which also flattered an earlier gate figure, 1.033, not used); a retried timing test deleted the baseline being recorded; `?q=` was undone by the stored choice; GPU timer queries read the new renderer at about four times its throughput, so the timing tier now measures throughput. **Not verified or not met:** the integrated-GPU laptop and the phone (only the reference M4 exists here; section 9 revised against one device); `webgpu-software` as a CI job (15 passed, 5 flaky, 6 failed on timeouts at load 50 locally; added as a non-blocking job, decision 6's local report committed instead); TRAA and TAAU for Ultra (MSAA 4× until then); the device-lost path rebuilds by reloading; the scrub at 34 to 39 fps against a 51 fps floor under load (the new renderer submits a frame in 5.4 ms of CPU against 1.1); the timing baseline was re-recorded with the GPU shared with the desktop, and its CPU-bound numbers (time to ready 4.1 and 2.9 s, cutoff rebuild 3.4 and 1.7 s) are far above phase 0's. The night of the shipped look is brighter and whiter than the classic one; phase 4's honest night and the photo boards should settle it. **Test runs at the end of the phase:** unit 241 passed and 4 skipped (on a busy machine the two CPU-heavy core tests, the `rng` chi-square and the `time` round-trip, exceed Vitest's 5 s in the parallel run and pass alone); Python 66 passed; the software suite (`pnpm test:e2e`) in its last full run 85 passed, 21 failed, 5 flaky and 3 skipped in 5.6 hours, on a day when SwiftShader drew a frame in about 5.5 s on this machine for the classic renderer and the new one alike (Salt Lake City at 640 × 400: 5.4 and 5.7 s); the failures read were timeouts (waits for frames, clicks and screenshots), except two budget checks (an idle scene drew one extra frame; the Strip's LED skins were culled with the wrong depth convention), fixed after that run and re-checked in the budget spec alone (11 passed, 2 flaky, 1 failed: the Strip at night read the show's frozen state before a seconds-long frame had stepped it; `attractions.animating()` now evaluates when asked, and both Strip scenes then passed). Every new spec has passed at least once on its own: the parity specs, the probes, the exposure seek and pan, the settings, the checker, the bench. The software suite needs a quieter machine, or CI, before this phase is merged.

**Stability pass (23 November 2026, after phase 2).** The owner asked for the app to be run and checked for flicker and other anomalies while panning and zooming. Measured on the Apple M4 with the tools in `tools/stability/` (pose path, per-building survey, real input), then fixed, one commit per finding. *Exposure:* a frame drawn just after a camera move was 0.79 to 2.05 times as bright as the same view once settled (one Salt Lake City frame a pale wash), and a nudge of a hundredth of a degree changed 99.7 % of the pixels where the 3 s adaptation was still creeping. Decision 14: Eye mode, the default, now exposes at the prior alone (no meter pass, no readback; the meter exists only in Camera mode). After, on the 54-pose path by day and by night in both cities on both backends: the moving and settled frames have the same exposure at every pose and a brightness ratio of 1.000; a nudged frame differs in under 0.5 % of pixels except at grazing poses near the ground, where the "hair" moves nearby buildings by several pixels (window edges, parallax, not flicker); after a camera move the frame loop draws its frame and goes idle (e2e, `exposure.spec.js`). T2.6's "a first seek into a new light level lands within 0.3 EV" now holds in Eye mode by construction; the metered seek and pan tests run in Camera mode. The day views' brightness now follows the light rather than each view's meter: on the GPU the five day scenes moved by −13.6 to +16.6 % in mean luma against phase 2's (the meter's former per-view offsets). *Far out:* the sky dome (120 km, centred on the origin) was clipped by the 150 km far plane from the edge of the camera limits, showing flat wedges of the clear colour, and the terrain ended in a cliff with the sky below. The dome is now centred on the camera on every render (the discs already were), and an apron of ground continues the far grid 180 km outward, from the grid's border heights, falling with `curveDrop`, coloured from the photo's edge (about 2,100 triangles, no shadows, not picked; `groundY`, the limits and the hooks unchanged); `farOut.spec.js` checks the corners and edge midpoints of the bounds looking in and out, in both cities, on the new and classic renderers. *Flicker:* ray-casting the flipping blocks named the surfaces: the merged low buildings against landmark models (Caesars' Octavius and Augustus towers, Park MGM, Main Street Station), an extruded tall footprint against a model (The Venetian and Venezia Tower). Extruded footprints are now drawn a hair inside their outline and under their top by class (models never, tall extruded 6 cm, low 12 cm), so the more detailed surface wins on every backend and depth buffer. Survey, buildings above 40 flipping blocks (none above 150 anywhere): Las Vegas 60 → 3 (WebGL2), 2 (WebGPU), 3 (classic renderer); Salt Lake City 5 → 4 (WebGL2), 3 (WebGPU). What remains is inside single models: two faces of one model in one plane (Salt Lake City's Clift Building and 560 East South Temple, the Cosmopolitan's Boulevard Tower roof edge in the Vanderpump view), which a per-class inset cannot separate; the models themselves need it (a check in the landmark skill would find them). *Night:* the shipped night was 1.7 to 3 times the classic one's mean luma, walls beige, the Sphere and LED skins white. Eye mode's key now falls to 0.005 at EV 1 (evenly in stops from 0.18 at EV 9; days unchanged), and the interim photometry changed: city light 1 lux (was 3), `_GLOW` 30 cd/m² a unit (was 80), LED skins dimmed to 3 % at night (36 cd/m², was 300), street glow 2.2 cd/m² (was 1); windows stay 60 cd/m². Against the classic renderer in the same run (GPU, the goldens' crop): mean luma 1.09, 0.82, 1.09, 1.04 and 1.06 times the classic for lv-aerial, lv-east, lv-strat, slc-aerial, slc-ensign; pixels above 0.85 at most 1.4 % (classic up to 0.2 %); pixels below 0.08 1.03 to 1.34 times the classic share; lv-strat's saturation 1.3 times the classic; a dusk sequence (Sun at +10, +2, −3, −9, −18°) falls smoothly in both cities, the day scenes unchanged by these numbers (`nightLook.spec.js`). Still open: the shipped look at a sunset (+2°) is brighter than the classic one (as in phase 2); the apron is a smooth tone where the photo's detail stops, a visible change of texture though not of colour, until phase 3's atmosphere replaces the dome and fills the ground beyond the terrain. The goldens, the budgets and the timing baselines are recorded again after this pass is merged with the speed work.

**Speed pass (23 November 2026, after phase 2).** A review of phase 2 on the merged tree, alternating renderers in one browser (`tools/stability/boot-ab.mjs`), found the first frame 2.0 to 2.8 s later than the classic renderer's in Las Vegas (0.75 to 1.6 s in Salt Lake City) although the app was ready at the same moment, a height-cutoff change 2.5 s slower to show (1.2 s), and Salt Lake City's four scenes 18 to 26 % slower in frame time. Three causes, three changes, the picture bit-identical after each (twelve cases compared on the GPU): **one node graph per building variant** (`WebGPURenderer` keys its node builds on the graph's node ids, and every building made its own graph: 344 node builds, about 3.5 s, before Las Vegas' first frame and as many after each rebuild; now 13, and none to two after a rebuild); **no full refresh per frame** (`renderer.highPrecision` put the model-view matrices in every material's build context, so the material observer refreshed every object in full on every frame; `src/render/materials/steady.js` keeps the observer's comparison and adds the camera's view matrix); **parallel program linking under the loading cover** on the WebGL2 backend (`src/render/warmup.js`; the backend otherwise links a program and asks for its status at once, one after another), and a scene pass that no longer stores its multisampled buffers when no stage reads them. Measured by the orchestrator on the merged tree, machine quiet (load 4): first frame 1,680 ms (WebGL2) and 1,314 ms (WebGPU) against the classic renderer's 1,639 ms in Las Vegas, 1,119 and 863 against 1,189 in Salt Lake City; cutoff rebuild to frame 654 against 583 ms and 261 against 205 ms; hide, undo and move within 10 ms of the classic renderer; frame time (`pnpm test:perf:ab`, WebGL2, High) **0.982 overall, no scene above 1.074** (Salt Lake City 0.98 to 1.07); CPU per submitted frame 1.0 to 2.0 times the classic renderer's on WebGL2 (worst: slc-ensign-day 4.2 against 2.1 ms) and below it on WebGPU in six of ten scenes. The speed delegate's run was cut off by an app restart before its own write-up; its last change was committed as it stood after its bit-for-bit check. The earlier figures in the phase 2 outcome (time to ready 4.1 s, rebuild 3.4 s, 5.4 ms of CPU a frame) were taken at load 50 and before these changes. Not re-measured after the pass: the scrub's frame rate in the timing tier, and `pnpm test:perf:ab` on the WebGPU backend.

**After the two passes (23 November 2026).** Checked again by the orchestrator on the merged tree with the same tools: the exposure is identical between the moving and the settled frame at all 54 poses by day and night on both backends; the far views show no wedge and no cliff; the survey counts 3 Las Vegas buildings above 40 flipping blocks on WebGL2 and 2 on WebGPU (60 before), 4 in Salt Lake City (5 before), none above 150, and `pair.mjs` names what is left: two faces in one plane inside single models (560 East South Temple's roofs, the Clift Building, The Cosmopolitan Boulevard Tower) and one case at Park MGM still to be explained, given to a third pass; the night goldens' mean luma is 0.83 to 1.10 times the classic one. The goldens were recorded again on purpose (the three night scenes that ran out of time in the batch at load 30, one at a time). A sunset (Sun at +2°) is still much brighter than the classic look; phase 3's atmosphere replaces that light. Unit tests: 448 passed, 4 skipped. On SwiftShader one 1280 × 800 frame takes about 3 s on a quiet machine for the classic renderer and the new one alike; sampling the browser's GPU process (`tools/stability/sw-sample.mjs`) shows the rasterizer's ten worker threads shading about 30 % of the time and yielding or waiting the rest, so the suite's hours are the frame count times that, and worse under load.

**Third stability pass (23 to 24 November 2026).** `pair.mjs` named what was left: faces of two meshes of one model in one plane, facing the same way (a glass box whose top is the roof cap's plane at 560 East South Temple, a plinth whose walls are the wall's at the Clift Building, a top band over the glass at The Cosmopolitan Boulevard Tower); 115 of the 210 models have such faces, 77 once buried bottoms are left out. When a city's models load, `src/city/coplanar.js` moves the earlier of two such faces that look different 5 cm back along its normal, so the detail laid on the volume wins on every depth buffer; the faces to move come from a table worked out ahead of time (`public/models/coplanar.json`, `node tools/stability/model-faces.mjs --write`; 3 to 6 ms for Las Vegas at load, a model not in the table is worked out then), and `tests/unit/city/modelFaces.test.js` counts the affected models from the GLB files and fails when the table no longer fits them. Checked by the orchestrator on the merged tree: the six views that still flickered show no two-face fight (560 East South Temple 72 flipping blocks to 8, the Clift Building's view 53 to 1, the Vanderpump view 246 to 63); the survey counts **1 Las Vegas building above 40 blocks and none in Salt Lake City, on both backends, none above 150** (60 and 5 before the passes). The one left, and the single-surface flips in the other views, are high-contrast window edges of a building close to the camera moving by a pixel under the survey's nudge: image motion, not flicker. The delegate's run was cut off by a restart of the machine while it was checking its own test; its commits were merged as they stood after these checks. Unit tests: 462 passed, 4 skipped.

### Phase 3 — Atmosphere and light (about two and a half weeks)

Visible result: a physically based sky from dawn to deep night, haze that thickens with distance and thins with altitude, correct twilight colours, sunlight and moonlight in real units, shadows that follow the light and the camera, mountain shadows at sunset.

| ID | Task | Size | After | ∥ |
|---|---|---|---|---|
| T3.0 | Bake-off: in-house sky-view LUT against takram's atmosphere | M | phase 2 | |
| T3.1 | Atmosphere parameters and CPU reference | S | T3.0 | T3.6 |
| T3.2 | Transmittance and multiple-scattering LUTs | M | T3.1 | T3.6 |
| T3.3 | Sky-view LUT, sky node, Sun, Moon, planets | M | T3.2 | T3.6 |
| T3.4 | Froxel aerial perspective and composite; delete `legacySky.js` | M | T3.2 | T3.3 |
| T3.5 | Atmosphere-aware key light, ambient SH, sky environment map | M | T3.3 | T3.6 |
| T3.6 | Shadows: cascades, key-light switch, far terrain shadow, local cascades | L | phase 2 | T3.1–T3.5 |
| T3.7 | Natural night sky: moonlit scattering, airglow, zodiacal light | S | T3.3 | T3.8 |
| T3.8 | Atmosphere validation suite | M | T3.4, T3.5 | T3.7 |
| T3.9 | Dusk switch-on per window; façades reflect the real sky | S | T3.5 | T3.8 |

**T3.0 Bake-off.** *Goal:* confirm the decision in 7.4 with numbers, in three days at most. *Steps:* add `@pmndrs/sky` (0.6.0) and `@takram/three-atmosphere` (0.19.1) as dev dependencies; prototype only the transmittance and sky-view tables as fragment-pass TSL, starting from `@pmndrs/sky`'s code; render the same Sun positions with all three; compare luminance along the solar meridian and the horizon at six Sun altitudes; time ours and takram's on the WebGL2 backend; change the aerosol optical depth every frame and record hitches. *Accept:* a decision record in the PR. Default: proceed in-house if the prototype is within 15 % of both libraries at Sun altitudes above 2° and aerosol changes cost no recompilation. Otherwise fork `@pmndrs/sky`'s atmosphere core into the repo (replacing its compute passes) or, failing that, adopt takram's atmosphere behind `createAtmosphere` for clear sky, and re-plan T3.2–T3.4 as an integration. *Tests:* the comparison harness is kept as the oracle for T3.8.

**T3.1 Parameters and CPU reference.** *Files:* `src/sky/atmosphere/params.js`, `cpu.js`, `tests/unit/sky/atmosphere.test.js`. *Steps:* uniforms for every quantity in 7.4; `cpu.js` integrates optical depth and single scattering on the CPU with the same formulas (used for light colour, the exposure prior and tests); planet centre and radius from `core/earth.js`. *Accept:* vertical Rayleigh optical depth at 550 nm from sea level = 0.097 ± 0.005; ozone-free and aerosol-free zenith transmittance matches the analytic exponential integral to 0.5 %. *Tests:* those, plus transmittance symmetry and monotonicity in altitude and zenith angle. *Corrected in phase 3:* Bruneton's Rayleigh coefficients over an 8 km scale height (7.4's table) give a vertical optical depth of 0.108 at 550 nm, outside this task's own 0.097 ± 0.005; the medium takes the standard atmosphere's 1.16 × 10⁻⁵ m⁻¹ at 550 nm over 8,434 m (Bucholtz 1995, as `src/weather/medium.js` already carried it), 0.0978, with the other two wavelengths in Bruneton's ratio. Green's zenith extinction row of 8.2: with that and 300 DU of ozone the model gives 0.184 mag per air mass from 620 m at optical depth 0.05 and 0.216 at 0.08; Green's 0.20 is reached from 0.065, and the test checks the range so (`tests/unit/sky/atmosphere.test.js`).

**T3.2 LUTs.** *Files:* `transmittanceLut.js`, `multiScatterLut.js`, `tests/e2e/atmosphereLuts.spec.js`. *Steps:* fragment passes into half-float targets: transmittance 256 × 64 (altitude, cosine of zenith angle; 40 samples), multiple scattering 32 × 32 (64 directions × 20 samples); rebuilt when a medium uniform changes, never otherwise. *Accept:* GPU LUT equals `cpu.js` within 1 % at 200 random texels; rebuild under 2 ms on the Low reference device; changing aerosol optical depth every frame causes no shader compilation. *Tests:* readback comparison; a frame-time trace while animating the aerosol slider. *Corrected in phase 3:* the transmittance table takes 64 samples (40 left grazing rays 0.7 to 0.9 % off the exact integral); the multiple-scattering table's sun axis is stretched around the horizon (x = 0.5 + 0.5 sign(μs) √|μs|: Hillaire's linear axis put 3.6° between texels, and a coarse table was off by up to 14 times at −9°), and the GPU stores its values times 1,000 so deep-twilight texels keep their precision in half floats. The 2 ms rebuild on the Low reference device was not measured (no such device here); on the M4 a rebuild of all three tables took 3.5 ms median on WebGPU with a read-back wait.

**T3.3 Sky.** *Files:* `skyViewLut.js`, `composite.js` (sky part), `src/sky/sun.js`, `moon.js`, `planets.js`, `scripts/build_sky_textures.py` (Moon map), `tests/e2e/sky.spec.js`. *Steps:* sky-view LUT 192 × 108, azimuth relative to the key light, latitude stretched around the horizon, summing Sun and Moon (7.4); Sun disc with limb darkening (Hestroffer and Magnan's law: intensity μ^α with α = 0.43, 0.51, 0.63 for red, green, blue), drawn through inverse refraction so it flattens at the horizon; Moon as a lit sphere with albedo map, libration, opposition surge and Jensen's earthshine; five planets as point sources with `Illumination().mag`; all attenuated by the transmittance LUT along the view ray. *Accept:* section 8.2 atmosphere rows for clear sky; the Moon's bright limb points at the Sun within 2°; Venus at magnitude −4.6 is visible in civil twilight. *Tests:* probes of zenith and horizon luminance at six Sun altitudes against the oracle; Moon orientation against a Horizons fixture. *Corrected in phase 3:* the sky-view tables store pre-exposed luminance (per unit irradiance underflowed half floats in deep twilight), one table for the Sun and one for the Moon (each in its own light's azimuth frame), and the sky is drawn on a camera-centred dome mesh drawn first without a depth test (not as the scene's background node, which hid the clear colour that Drive's cabin checks draw over). Earthshine uses Danjon's ratio (1/5,000 of the full Moon's surface brightness at new Moon, times Earth's lit fraction) in place of Jensen et al.'s equation 1. Venus's visibility is checked at the app's own pixel size (1280 × 800, 27°): 1.7 times the sky beside it.

**T3.4 Aerial perspective.** *Files:* `froxels.js`, `composite.js`, `src/render/pipeline.js`; delete `src/sky/legacySky.js`, `scene.fog`, the dome. *Steps:* a camera-frustum volume stored as a 2D atlas (32 × 32 × 32 on High; depth slices spaced quadratically to `min(camera.far, 400 km)`); each texel integrates in-scattering and transmittance from the camera, sampling the far terrain shadow so valleys in mountain shade scatter less; the composite node rebuilds world position from depth with the inverse projection matrix, applies the volume to geometry and the sky-view LUT to far pixels; the atmosphere's virtual ground fills below the terrain's edge. *Accept:* a black target at the Koschmieder distance for the configured extinction has contrast 0.02 ± 0.01 against the horizon sky; from 10,668 m the LUT's horizon and the terrain's horizon coincide within 0.03°; no banding visible in a slow pan at dusk. *Tests:* contrast probe; horizon-dip probe; golden frames at three altitudes (2 m, 2,300 m, 10,668 m). *Corrected in phase 3:* there is no separate composite pass: the volume is read per fragment by the scene's fog node (positionWorld projected into the volume), which needs no depth reconstruction and treats MSAA edges, reversed and logarithmic depth alike; the sky's far pixels are the dome's. The volume stores a grey transmittance (Hillaire's choice), integrates 12 samples per texel and follows the quality profile's size (Low 16³, High 32³, Ultra 64³). The golden frames at three altitudes are contact sheets for now; the goldens are recorded after the phase 3 branches merge.

**T3.5 Light.** *Files:* `src/sky/atmosphere/lightNode.js`, `src/sky/lighting.js`. *Steps:* 7.6: light node with per-fragment transmittance; low-rate readback of the sky-view LUT → SH on the CPU → `LightProbe`, plus `env.state.sky.ambientLux` and `zenithCdM2`; a 64-pixel-face sky cube refreshed in slices and prefiltered for `skyReflection`; remove `HemisphereLight`. *Accept:* direct-normal illuminance at the ground for a clear sky (optical depth 0.05) and Sun at 60°: 95 to 115 klx; horizontal diffuse 8 to 20 klx; a summit 3 km above the valley is at least twice as bright as the valley floor when the Sun is at 0.5°. *Tests:* CPU values in unit tests; the summit/valley ratio by probe. *Corrected in phase 3:* the ambient light's spherical harmonics come from the atmosphere's CPU reference (`src/sky/lighting.js`), not a read-back of the sky-view table: the same model the exposure prior uses (decision 17), deterministic, and the same on software rendering. The sky cube (64 pixels a face, `src/render/materials/shared.js`) is drawn whole when the sky's tables or scales change (six small renders), not in slices, and is not prefiltered (only glass reads it).

**T3.6 Shadows.** *Files:* `src/render/shadows.js`, `tests/e2e/shadows.spec.js`. *Steps:* 7.6: `CSMShadowNode` with custom splits, fade, per-preset cascade count; `maxFarM` from height above ground; key-light switch with cross-fade; refit triggers; far terrain shadow pass over the registered height fields (today's two grids and the coarse fallback outside them); `addLocalCascade`; `buildings:changed` invalidates the cascades that contain the building. *Accept:* at 09:00 and 17:00 on the solstices, the Strat's shadow tip lies within 2 % of `height / tan(altitude)` from its base and within 0.5° of the anti-solar azimuth; with the clock paused and camera still, zero shadow renders; along the test journey shadows are present at every sample; at 18:30 local on 21 June the valley floor west of the Strip is in terrain shadow before the Strip is. *Tests:* shadow-tip measurement by projecting a known roof corner; render counters; a far-shadow probe on two ground points at a pinned sunset.

*Corrected in phase 3 (T3.6):* (1) **18:30 is too early.** On 21 June at 18:30 the Sun is 16° up over Las Vegas, and the Spring Mountains, about 3,000 m above the valley 50 km west, subtend only about 3.5° from the Strip: nothing in the valley is in terrain shadow yet (the CPU twin over the committed grids, `tests/unit/render/shadowMath.test.js`). The valley floor 9 km west of the Strip goes into shadow at about 19:40 (Sun 3°) while the Strip is still lit; the probe is at 19:40, with 18:30 kept as the "nothing shaded yet" check. (2) **17:00 on 21 December is after sunset** in Las Vegas (16:31); the key light is then the Moon. The December afternoon case is at 15:00 (Sun 14°). (3) The tip is measured against the projection of the Strat's highest point along the light onto whatever surface lies below (a ray cast), not `height / tan(altitude)`, which assumes flat ground; both are reported, and they differ by up to 0.7 %. While measuring, only the Strat casts, because at 15:00 in December its tip falls inside another building's shadow along the same line. (4) The test journey's two ends look over empty land in both cities, so "shadows at every sample" is tested with a 60 × 120 × 60 m box stood halfway to where the camera looks. (5) **Light-motion thresholds: 0.1° for the first cascade and 0.4° for the others, not 0.05°.** 0.05° would draw a shadow pass on nearly every frame of a scrub and break phase 1's bound (T1.3: at most one shadow frame per 0.1°). While the light moves, at most one far cascade is drawn per frame, and only on a frame that already draws the first. When the light stops, one frame draws whatever lags. (6) The far terrain shadow is recomputed after 0.2° of motion below 25° of altitude, and also after 1° above 25°, because a 1,000 m ridge still casts a 1.6 km shadow at 32°. Clearing it above 25° would pop at that altitude. (7) **The coarse fallback outside the grids does not exist** (the tile pyramid is deferred): the march treats ground beyond the far grid as flat at the grid's border height (clamp-to-edge sampling of the heights), and the terrain shadow is 1 outside every registered field. (8) Built as its own node (`CascadeShadowNode` in `src/render/shadows.js`) on three's `ShadowBaseNode` and `ShadowNode`, not `CSMShadowNode`. The addon fits every cascade on every render, cannot redraw them one at a time, and fits each cascade to its whole frustum slice. Ours fits each cascade to the part of its slice between the lowest caster and the highest roof (or the ground around the camera plus 150 m), starts the depth range at the roofs when the camera is high, keeps the local cascades' slots in the same node, and multiplies the far terrain shadow in (`shadowOptions.terrainInKeyShadow`; a light node that multiplies `terrainShadow()` in itself must set it false). (9) **The far terrain grid now receives shadows** (`src/city/terrain.js`). Before, only the fine grid did; the one map covered little more than it, and mountain shadows fall mostly on the far grid.

**T3.7 Natural night sky.** *Files:* `src/sky/naturalSky.js`, `skyViewLut.js`. *Steps:* the Moon as a second light in the LUT with illuminance from its magnitude (`E = 2.54 × 10⁻⁶ × 10^(−0.4 m)` lux); an airglow emission layer at 85 to 100 km in the LUT march, which yields the brightening toward the horizon on its own; zodiacal light as an analytic fit to Leinert's table over ecliptic latitude and elongation; all in cd/m². *Accept:* moonless zenith with no artificial light: 21.6 to 22.0 mag/arcsec²; full Moon at 60° altitude: the zenith matches Krisciunas and Schaefer's formula for that geometry within 0.5 mag/arcsec². *Tests:* probes at the reference night with `lights: 0`, and on 25 November 2026 06:00 UTC (full Moon at 62°). *Corrected in phase 3:* until phase 4's stars and faint-sky texture, integrated starlight is a uniform 39 S10 (Leinert's value near the galactic pole), and an interim city glow stands in for phase 4's sky glow (decision 19). Built as CPU functions with their tests (`tests/unit/sky/naturalSky.test.js`) and the same terms in the sky node.

**T3.8 Validation suite.** *Files:* `tests/e2e/atmosphereValidation.spec.js`, `tests/reference/twilight.json`, `tests/reference/photos/`. *Steps:* automate every atmosphere row of section 8.2; assemble the first photo board (section 8.4). *Accept:* all rows inside tolerance, or the tolerance and the reason are changed in section 8 in the same PR. *Tests:* the suite. *Corrected in phase 3:* the rows are tested beside their tasks (unit and e2e); `tests/e2e/atmosphereValidation.spec.js` adds the app's own numbers and lists where each row lives. Section 7.4.1's twilight correction was deleted by its own rule (`tests/unit/sky/twilight.test.js`). The photo board's tooling exists (`tools/atmosphere/photoboard.mjs`, `tests/reference/photos/photos.json`); none of the twelve photographs has been sourced.

**T3.9 Dusk and reflections.** *Files:* `buildingMaterial.js`, `src/env/environment.js`. *Steps:* `switchOn.windows / street / signs` from solar altitude and local hour (street lights on at −1°, signs at +2°, windows ramping from 0° to −8° with per-window thresholds, then the hour-of-night occupancy curve); `skyReflection` from the sky cube. *Accept:* scrubbing dusk shows windows appearing over about 40 minutes, not at once; west-facing glass shows the sunset. *Tests:* count of lit window texels at −2°, −5°, −9° increases monotonically; a reflection probe on a west façade at sunset is at least three times brighter than on an east façade.

**Phase 3 outcome (atmosphere and light; 23 to 25 November 2026).** Built on `t3/sky-weather-atmosphere` beside T3.6 (shadows, another branch; the seams are decision 21), on the Apple M4, mostly at load averages of 10 to 40 with stretches above 100 from other work on the machine; Drive mode and upstream's drag fix arrived by merge mid-phase and Drive was kept working (below). **T3.0:** in-house (decision 15, `docs/plans/notes/01-phase3-bakeoff.md`): the prototype sky-view table within 3.3 to 3.7 % (median) of Bruneton's precomputed tables at Sun altitudes of 2° and above, no shader created over 60 frames of a new aerosol each frame, takram's precomputation 620 to 716 ms a change. **T3.1:** the medium in km with every quantity a uniform, the CPU reference (`src/sky/atmosphere/cpu.js`), each city's named clear air (decision 18); vertical Rayleigh optical depth 0.0978 at 550 nm, the analytic integral within 0.5 % at three ground heights, air mass 37 at the horizon, the Sun 132.5 klx above the atmosphere (Rayleigh coefficients and Green's row corrected, see T3.1). **T3.2:** transmittance (64 samples) and multiple-scattering tables as fragment passes; the GPU equals the CPU within 1 % at 200 random texels and within 0.13 % everywhere for transmittance; rebuilt only for a new medium, no shader for a new aerosol. **T3.3:** two sky-view tables (Sun, Moon) of pre-exposed luminance, the sky on a camera-centred dome drawn first (the scene's background node hid the clear colour Drive's cabin checks draw over); against Bruneton from the ground: 2.2 to 3.2 % median at 60°, 30°, 10° and 2°, 5.2 % at −3°, 33 % at −9° (tolerance changed to 40 % with the reason, section 8.2: the multiple-scattering approximation's stated limit; on the GPU the sky equals the CPU model within 1 to 2 % in every direction); the Sun's disc with Hestroffer and Magnan limb darkening flattened by refraction; the Moon from the CGI Moon Kit map, oriented by libration (sub-observer point within 0.5° of the ephemeris), its bright limb within 0.25° of the Sun's direction, Lommel-Seeliger with Danjon's earthshine and the opposition surge; planets as point sources (Venus at −4.6 in civil twilight 1.28 to 1.40 times the sky beside it). **T3.4:** the froxel volume read by the scene's fog node (no composite pass), its size from the quality profile (Low 16³, High 32³, Ultra 64³), the far terrain shadow called in its march; a black target at the Koschmieder distance at contrast 0.0225 (0.02 ± 0.01); from 10,668 m the horizon at −3.082° (−3.068° expected, ± 0.03); the classic sky in its own 6 kB chunk (decision 16), the new renderer with no dome, `scene.fog` or hemisphere light; the apron kept (decision 20), far-out checked with rules for the new sky. **T3.5:** the key light a `KeyLight` (still the one `DirectionalLight`, `window.__skyline.sun`) whose node multiplies the top-of-atmosphere light by the transmittance at each fragment and `env.nodes.terrainShadow`; direct-normal 109 klx and diffuse 14.6 klx for a Sun at 60° and optical depth 0.05; a summit 3 km up more than twice the valley's light at 0.5°; ambient light as second-order harmonics from the CPU reference with the natural sky in it; the exposure prior from the same light (decision 17); the 64-pixel sky cube that glass reflects. **T3.7:** airglow from its shell, zodiacal light, an interim 39 S10 of starlight: the reference night's zenith 21.82 mag/arcsec², the full Moon of 25 November 2026 at the zenith 17.77 against Krisciunas and Schaefer's 18.01; an interim city glow until phase 4 (decision 19). **T3.8:** twilight illuminance in the app +0.18, +0.13, −0.20 and +0.07 in log10 at −6°, −9°, −12° and −18° (Kishida's values within 0.3 too); section 7.4.1's twilight correction failed the table at −6° and −9° and was deleted by its own rule; the photo board's tooling exists but none of the twelve photographs has been sourced. **T3.9:** street lights at −1°, signs at +2°, windows from 0° to −8° one by one (on over 40 minutes in a June dusk) times the hour-of-night occupancy; lit-window pixels in the Strat view 1,041, 10,496 and 128,328 at −2°, −5° and −9°; west glass at sunset reflects the sky cube's sunset (1.14 × 10⁶ against 1,304 cd/m² east, the Sun's disc in it). **Night (decision 19):** against the classic renderer, mean luma 1.09, 0.61, 1.07, 0.97 and 0.84 times for lv-aerial, lv-east, lv-strat, slc-aerial and slc-ensign; pixels above 0.85 at most 1.4 %; dark shares 1.03 to 1.33 times; the Strat's saturation 1.57 times; lv-east's range lowered to 0.6 with its reason (its sky, painted navy by the classic renderer, is now physically dark with a warm glow at the horizon). **Speed (decision 22):** `pnpm test:perf:ab`, WebGL2 backend 0.995 overall, worst scene 1.141 (slc-ensign-night), at load 13; WebGPU 0.738, every scene faster than the classic renderer, at load 9; first frame (`boot-ab.mjs`, four rounds, load 9 to 19), classic / WebGPU / WebGL2, Las Vegas 1,926 / 1,811 / 2,319 ms and Salt Lake City 1,511 / 1,491 / 1,951 ms: within 600 ms on both backends, but the WebGL2 backend's margin grew from 41 ms to about 400 (the CPU tables, 193 ms, and the atmosphere's first compilation); with the clock paused and the camera still nothing is drawn and no table is rebuilt. **Poses:** exposure identical moving and settled at all 162 poses (two cities, three lights, both backends), no flicker beyond the grazing poses' window edges, no frame mostly black by day. **Drive:** two changes on the atmosphere's side, none in `src/drive/`: the sky follows whichever camera draws (Drive's own through `pipeline.setCamera`), and `sky.dome` is the sky's dome mesh again; `pnpm test:e2e:drive` 13 of 14, the one failure a two-pixel difference in one of three runs after the weather switches from rain to dry (the base passes 3 of 3; found and fixed in the review, below); day, dusk and night drives look right. **Not done or open:** the 2 ms rebuild on the Low reference device and the integrated-GPU laptop (none here); the Ultra sky-view table (384 × 216; every level uses 192 × 108); the sky cube is not prefiltered and not sliced; the photo board's photographs; the software-rendered acceptance runs of the new specs (the machine's load; every new spec passed on the GPU project); the dusk from +10° to −3° is brighter and hazier than the classic look toward the Sun (1.4 to 2.4 times its mean luma; already noted at +2° after phase 2), for review against photographs; the goldens and the budgets change on purpose (one draw call and one geometry more for the dome, five or six more programs, textures 7 to 15, a new chunk) and are recorded after the phase 3 branches merge. Of the GPU project's failures, the exposure scrub, Camera mode's revisit seek, one frame while paused, a camera-limits clearance at 30 km and the three phase 1 specs that read GL pixels on the WebGPU backend fail the same way on the base.

**Phase 3 review (25 November 2026): the low Sun's exposure.** The review found the dusk from +10° to −3° overexposed and asked for the cause by measurement. `tools/atmosphere/meter-offsets.mjs` freezes the light (the reference night's new Moon; the Sun at azimuth 245°), turns each of five standard views (Las Vegas east, Strat, aerial; Salt Lake City Ensign, aerial) to eight azimuths, lets Camera mode's meter settle and records its reading against the exposure prior; each row carries the offset against the level grey card (the prior before the review) and against the new prior, so one run gives both (`tools/atmosphere/offsets.json`; the meter's reading does not depend on the prior). A first run's night rows were the −9° light again (`env.freeze` merges its options; the tool now drops the Sun's override first).

| Sun | card: mean (min, max) | view prior: mean (min, max) |
|---|---|---|
| 60° | +0.40 (−0.28, +1.02) | −0.31 (−0.98, +0.32) |
| 30° | +0.85 (−0.42, +1.53) | −0.09 (−1.36, +0.59) |
| 10° | +1.79 (−0.17, +3.53) | +0.22 (−1.73, +1.96) |
| 2° | +2.47 (+0.09, +4.85) | +0.31 (−2.10, +2.69) |
| −3° | +1.67 (−0.50, +3.75) | −0.31 (−2.51, +1.77) |
| −6° | +2.20 (+0.62, +4.49) | −0.25 (−1.85, +2.06) |
| −9° | +1.89 (+0.01, +4.69) | +0.31 (−1.58, +3.11) |
| night | +1.28 (−0.33, +4.78) | +0.10 (−1.50, +3.60) |

Offsets in EV, meter minus prior, over 40 view-azimuths per light. Per view, the card's means at 60° … night: lv east 0.46, 0.92, 1.81, 2.43, 1.79, 2.12, 1.52, 1.00; lv Strat 0.26, 0.85, 1.80, 2.44, 1.84, 2.56, 2.44, 1.98; lv aerial 0.45, 1.03, 2.23, 3.18, 2.30, 2.70, 2.06, 1.21; slc Ensign 0.50, 0.77, 1.41, 1.87, 1.10, 1.87, 2.18, 1.90; slc aerial 0.30, 0.68, 1.69, 2.44, 1.35, 1.75, 1.26, 0.30. The hypothesis held: the level card under-read the low Sun by up to 2.5 EV, so Eye mode opened up. The fix is decision 24 (the view prior and Eye's knots): the averaged offsets are within ±0.31 EV at every light (limit ±0.5), their spread 0.62 (limit 0.7). The weights were fitted twice: first on the Node harness's terms (spread 0.74 measured in the app: the app's horizon sky reads 5 to 12 % above the harness's, its medium being the weather's clear air), then on the app's own terms (`tools/atmosphere/meter-offsets.mjs`'s run above). No linear mix of these terms keeps both the offsets and the day from 30° to 90° within their limits (the horizon sky hardly changes over the day while the card grows): the day is held by Eye's roll-off above the 30° Sun instead (decision 24), which the prior and Camera mode do not see.

Acceptance, measured on the Apple M4 against the branch before the review (`1c20987`, built beside it):
- the day: Eye's exposure at the Sun's 30°, 45°, 60°, 75° and 90° within −0.12 to −0.04 EV of before (limit 0.15), the pinned day −0.09; the five day scenes of `tools/stability/night.mjs` within −2.0 to −2.4 % mean luma (`daycheck.py`, limit 3 %)
- the night: exposure −0.014 EV; the five night scenes −0.6 to −1.2 % mean luma (limit 5 %); `tests/e2e/nightLook.spec.js` passes unchanged
- the dusk (night.mjs's Strat and Ensign, and `tools/atmosphere/altitudes.mjs` from 2 m, 2,300 m and 10,668 m in both cities): mean luma falls from +10° through +2°, −3°, −9° to −18° in all eight sequences (before: it rose from +10° to +2° in all eight); −3° at 0.44 to 0.65 of +10° (limits 0.3 and 0.8); pixels with every channel at 245 or more at most 0.8 % (before: up to 12.9 %, in Las Vegas at +2° from 10,668 m looking west, the Sun at the frame's edge); the closest pair, Las Vegas from 10,668 m looking west, 0.629 at +10° and 0.628 at +2°
- `tests/e2e/dusk.spec.js` gains near-white at +2° beside the Sun and at it: 6.3 %, 11.6 % and 22.7 % before (fails), 0.03 %, 0.03 % and 0.25 % after
- `tests/e2e/exposure.spec.js` passes whole on the GPU project: the noon-to-midnight scrub has no flagged frame (before: steps 29 and 43, 21:40 in Salt Lake City, ratio 0.57; with the first knots, a dip at −6° below −9°, 0.208, 0.101, 0.112, which the knot at EV 3 removed); Camera mode's revisit check passed in that run (revisits 0.00 to 0.01 EV, first visits 0.50, 1.25 and 0.06, recorded, not gated), but the fault behind it is not fixed (it failed again in the full GPU run at the review's head): see Camera mode below
- exposure identical moving and settled at all 162 poses (`tools/stability/poses.mjs`, both backends, three lights); the night's mostly dark frames to the north and west as before
- speed: `pnpm test:perf:ab` 1.011 overall, worst scene 1.115 (slc-aerial-day), at load 24 on the WebGL2 backend; WebGPU 0.644 at load 26. First frame (`boot-ab.mjs`, six rounds, load 3 to 8): Las Vegas classic 2,072, WebGPU 2,036, WebGL2 2,455 ms; Salt Lake City 1,133, 1,062, 1,403 ms. Two earlier boot-ab runs at loads of 6 to 35 put Salt Lake City 0.7 to 1.5 s behind the classic renderer, but so did the branch before the review in one of them (+221/+414) and not in the other; timed directly, the two builds alternating in one browser, Salt Lake City's first frame is the same (WebGL2 median 1,679 and 1,680 ms over six rounds). The prior's new term costs about 1 ms per change of light.

**Phase 3 review: Drive's dry glass.** `tests/e2e/drive-cabin.spec.js`'s "dry: … the rain layer leaves the glass's pixels as they were" failed in 6 of 10 runs at `1c20987` and 7 of 10 after the exposure work, with no retries; the base (`03bfa90`) passed 10 of 10. The failures were three pixels at the edges of street lamps' glows a level apart (and in 2 of 10, the heavy-rain step's frame without its drops). Captured again and again with nothing changing, the same frame came out in two versions. Every uniform of the atmosphere, the key light and the exposure was the same at every draw; `env.state.sky` was not: its ambient, horizontal and zenith values switched between the environment's own table (0.0145 lux, 0.00025 cd/m²) and the atmosphere's (0.0180 lux, 0.0029 cd/m²). The look wrote the atmosphere's values at frame step 44, and every `env.update()` between frames (Drive's seeks and weather changes, a freeze) rebuilt the state from the table, so a draw that followed one (a capture) gave Drive's lamps and wet road, which read these in their `beforeRender`, the other numbers. The fix is in plan 01's code, none in `src/drive/` or the spec: the environment calls a sky provider each time it builds a state (`env.setSkyProvider`, `src/env/environment.js`), and the look gives it the atmosphere's light (`src/render/look.js`), so no state ever holds the table's numbers; `state.exposure.ev100` stays the environment's. After: 10 of 10, and 10 of 10 again; captured eight more times, the dry frame is the same every time. (Hiding the sky dome had also stopped the alternation, but only because the glows then had black behind them; a change to the dome tried on the way was taken back.)

**Phase 3 review: Camera mode's seeks (open).** `tests/e2e/exposure.spec.js`'s "Camera mode: a seek lands within 0.3 EV" fails on the base and failed here going back to 10 h (0.82 to 0.96 EV). It passed in one run after the view prior, but replaying its sequence in a script outside the spec (Las Vegas, the east view, 21 June), the revisits still land 1.21 (10 h), 1.16 (19.5 h) and 0.79 EV (21 h) off on this branch, 0.39 and 1.00 at `1c20987`: the result depends on timing. A seek's first frame is meant to land on the prior plus the offset remembered nearest that prior (`src/render/exposure.js`, `state.biases`), but it does not: back at 10 h, prior 16.37, the nearest remembered offset was −0.15 and the first frame stood at 17.43, the prior plus the offset remembered at 19.5 h (+1.08). So either a meter reading taken before the seek arrives after it (readings come one to three frames late) and is filed under the new prior, or the first frame is drawn with the previous light's offset. Finding which needs the seek's frames traced against the readings' timestamps; more than a small fix, left for review.

**Phase 3 outcome (shadows, T3.6; 23 to 25 November 2026).** Built on its own branch beside the atmosphere work, in `src/render/shadows.js` (the cascades, the far terrain shadow, local cascades and the 11.6 contract, reachable as `app.shadows` and `window.__skyline.shadows`), `shadowMath.js` (the pure arithmetic, unit-tested), `terrainShadowNode.js` (the fixed node graph behind `env.nodes.terrainShadow`), `shadowCompat.js` (`renderer.shadowMap.needsUpdate` now reaches the cascades) and the `shadows` entries of the profiles; the corrections are beside T3.6 above. **The classic renderer** keeps its single map (`shadows.spec.js`). **Acceptance, on the reference Apple M4:**
- **The Strat's shadow tip** lies within 0.02 %, 0.14 %, 0.01 % and 0.23 % of the projection of its top along the light, and within 0.1° of the anti-solar azimuth, on 21 June at 09:00 and 17:00 and on 21 December at 09:00 and 15:00.
- **Render counters.** With the clock paused and the camera still, the view draws no frame and no shadow pass in 5 s, pinned or in the clock state. A 0.01° turn redraws nothing. Moves of 3, 40 and 400 m redraw exactly the cascades whose map they left. Hiding a building and undoing it redraws exactly the cascades whose map holds it; `needsUpdate` alone redraws all.
- **The test journey.** Its ends look over empty land, so each of seven samples stands a box halfway to the view's target; its shadow is there at every sample (3,100 to 5,000 darkened pixels).
- **The far terrain shadow.** At 19:40 on 21 June (Sun 3°) the probe 9 km west of the Strip reads 0.00 and the Strip 1.00; at 18:30 both read 1.00.
- **A scrub** of 1.86° draws 14 shadow frames in 40, one settling frame when it stops, and then nothing.

Ray-cast ground truth over a 1 km view agrees at 189 of 195 points (the phase 2 map at 185); building faces and shadows on GPU and software are in the contact sheets.

**Stability:**
- **Pose path** (24 November, on WebGPU, at a load of 200 to 300 just after a reboot). The median nudge flip is 0.000 % as before. The worst pose (12, grazing) flips 3.12 % against 2.57 % before in Las Vegas, and 1.43 % against 1.42 % in Salt Lake City; the extra flips are the parallax of the small houses' shadows, which the 3 m-texel map never resolved.
- **Survey.** Las Vegas has 2 buildings above 40 flipping blocks against 2 before (476 blocks against 490 over the listed ones). Salt Lake City has 6 against 3 (795 against 724); `pair.mjs` finds 0 flipping blocks for two of the buildings that rose, on both builds.
- **The filter.** Three's PCF rotates its taps by screen-space noise; it was replaced by a 4-tap filter locked to the map.

**Speed**, against the base build (`03bfa90`) on the same machine:

| Measure | New against base | Load |
|---|---|---|
| Frame, WebGL2 at High, interleaved (direct throughput) | 1.035 overall, worst scene 1.081 | 12 |
| Frame, WebGPU at High, interleaved | 0.986 overall, worst scene 1.022 | 8.5 |
| `pnpm test:perf:ab` (new renderer against the classic one) | 0.935 overall, worst scene 1.099 (gate 1.10 / 1.20) | 29 |
| CPU per submitted frame (`boot-ab --cpu`), WebGL2 | 3.75 to 8.20 ms against 3.75 to 7.60 ms; no scene more than 0.6 ms above | 8 to 30 |
| First frame (8 alternating rounds), WebGL2, Las Vegas / Salt Lake City | +24 / +126 ms | 8 to 12 |
| First frame, WebGPU, Las Vegas / Salt Lake City | +61 / −6 ms | 8 to 12 |

The far terrain shadow is never drawn inside a frame. It runs in bands of 24 million texel-steps between frames, double-buffered, and its first pass starts while the app is still loading. A whole recompute of Las Vegas' two grids (14 bands) takes 1.9 to 3.3 ms on the WebGL2 backend and 6.9 to 8.8 ms on WebGPU, each with a readback to finish it (load 23), so one band is well under the 2 ms of section 9.1.

**Software rendering** (SwiftShader) uses at most Low's 2 cascades, one hardware-filtered tap, and a far terrain march over the coarse field only (an eighth of its texels, 64 steps from 200 m, bands of 1e5 texel-steps). Two things were found and fixed on the way:
- the full march took 20 to 27 s to compile there;
- a `compileAsync` pre-compile kept the renderer in its precompilation state across frames, and every frame came out empty.

A third problem showed only there: frames seconds apart made every frame of a scrub look like a seek, so both cascades were redrawn on 39 of 40 frames. Motion is now a change on consecutive frames, and the software scrub redraws each cascade on 14 of 40. `shadows.spec.js` on SwiftShader: 13 passed and the scrub test failed (37.6 min, load 19 to 45); after the fix, the scrub test passed alone.

Las Vegas at 1280 × 800, 25 November, load 13 to 19, timed with a readback: a still frame takes 2.2 to 4.0 s against 2.2 to 4.5 s for the base, and a frame of a time-of-day scrub (shadow passes) about 1.3 to 1.4 times the base's (7 to 28 s against 12.5 to 22 s; very noisy).

**Drive.**
- **Camera.** The cascades follow `pipeline.setCamera`: the drive camera while driving, the map camera again after `drive.exit()`. Over 126 m at 70 mph (241 frames) the road 30 m ahead stayed inside the first cascade, with its centre on its texel grid; the first cascade was redrawn 14 times and the others 4 (`drive-shadows.spec.js`).
- **Cost.** While driving at a low Sun, `pipeline.render()` costs 4.30 ms of CPU against 3.90 (p95 9.0 against 8.2 ms), at 60 fps on both, and the paused GPU frame 8.3 against 10.1 ms. Drive's own per-frame JavaScript (`pnpm test:perf:drive`) read 4.0 and 3.7 ms on this build against 3.3 and 5.3 ms on the base, at a load of 6 to 9; that is noise around the 4 ms line, and the shadows do not run in it.
- **The one Drive test changed.** The route round trip in `routes.spec.js` now measures GPU memory after one warm-up trip. The cascades draw only what is near the view, so geometries upload when first seen, and the first visit counted 21 fewer (419 against 440, ending at 441 on both).

**Budget counts** (`renderer.info` on the WebGL2 backend, the ten scenes, 23 November, before the merge with Drive). Draw calls, programs and triangles are unchanged. Textures go from 7 to 21 (the cascade, local and terrain maps and the heights). Geometries go from 371 or 372 to 337 or 338 in Las Vegas and from 152 to 149 in Salt Lake City. Every day picture changes on purpose: sharper and more shadows, mountain shadows near sunset, the far grid receiving.

**Not done or not met:**
- The software run of the whole e2e suite and the budget file (recorded by the orchestrator after the merge).
- Ultra's soft filtering is untested: no Pro or Max GPU here.
- Local cascades are unused by Drive, whose cabin lights itself.
- Salt Lake City's survey count is up (above).
- `skyLight.spec.js`'s pixel tests cannot run on the WebGPU backend (`gl.readPixels`, as on the base), and its reference-night golden now differs by more than 2 % on the GPU because the Moon's shadows come from the cascades.

**Phase 3 join (25 November 2026): the atmosphere and the shadows on one branch.** `t3/sky-weather-integration` at `b13320d` (T3.6) merged into the atmosphere's branch (`d60bead`; conflicts in `hooks.js`, `env/nodes.js`, `main.js` and here, both sides kept), then decision 25. On the Apple M4:
- **The key light.** The cascades' node is the key light node's shadow for the Sun at noon, the Sun at weight 0.45, the Moon at weight 0.47 and the full Moon (`atmosphereValidation.spec.js`); the points of a 864-point grid the cascades darken by more than half, the key light alone: 25, 279 (looking away from the Sun), 0 and 7 (at 5.6 degrees the Moon is under the street glow; recorded, not gated).
- **The terrain shadow once.** In the Spring Mountains' penumbra at 19:40 on 21 June, a white panel's key-light term with the terrain shadow over the same without it: 0.368 against s = 0.369 on a surface that receives shadows, 0.378 against 0.376 on one that does not (on the merge as it was, 0.135: s squared).
- **The terrain shadow on the city.** It reached materials built after its first march and not the city's own (built at load): the shader's slot texture was swapped, and three rebinds a built material's textures only on a full refresh. Each field now has a display target its slot holds for the field's life, the march copied into it (`shadows.js`); the valley's ground at Salt Lake City's sunrise, without the terrain shadow and with it: 26.1 and 107.7 cd/m², 7.7 and 7.6 (WebGPU and WebGL2 alike). Open: a field registered after the city's materials are built (Drive's corridor, into an empty slot) still swaps that slot's texture.
- **Speed.** Joined, perf:ab on the WebGL2 backend was 1.219 to 1.226 overall, Salt Lake City's scenes 1.31 to 1.34. Measured by switching parts off: the cascades' lookups (2.4 ms of 3.1 on the far terrain grid), the haze, the dome drawn on every pixel, and on the pinned night the key light's work for a light of strength 0. Changes: the dome drawn after the opaque scene, depth-tested; the key light's terrain samples skipped above 30 degrees; no cascades and no key-light work with no key light; the sky node's discs and planets only near them; the tent for the Sun only. One tap on the WebGL2 backend at High was measured and then taken back: it stair-stepped the long shadow edges seen from the Strat and changed 0.89 % of their pixels per 0.05 degrees of a moving Sun against 0.35 % for the tent (crops in the review's sheets), so the tent stays on High and Ultra and one tap is Low's (at Low, perf:ab 0.739 overall, worst scene 0.83). After: perf:ab WebGL2 at High 0.955 and 0.967 overall, worst scenes 1.103 and 1.204 (load 11); WebGPU 0.673 (load 8). Salt Lake City's Ensign night, ten runs of its own: 1.105 to 1.215 (median 1.15; loads 5.7 to 10; before the no-key change 1.29 to 1.375). First frame (`boot-ab.mjs`, eight rounds, load 8 to 13 rising to 221 at the end): Las Vegas classic 1,981, WebGPU 2,057 (+76), WebGL2 2,556 ms (+575); Salt Lake City 1,887, 1,984 (+97), 2,328 (+441). With the clock paused and the camera still, nothing is drawn and no shadow pass runs (`shadows.spec.js`).
- **Software.** On SwiftShader (`webgl2-software`), `shadows.spec.js` and `dusk.spec.js`: 13 passed, 4 flaky (passed on their retry), none failed, 24.4 minutes at loads 10 to 28: the joined build draws there.
- **T3.6's acceptance** holds joined: the Strat's shadow tip and the far terrain probe at 19:40 (`shadows.spec.js`), the drive's cascades (`drive-shadows.spec.js`). **T3.5's alpenglow**: at 19:48 on 21 June, from 6 km west of the Strip, the valley floor and the Strip's low buildings are in the Spring Mountains' shadow while the eastern ridges stay lit (with and without the terrain shadow in the review's sheets); the terrain shadow was then a two-dimensional field, so a tower's top was shaded as its base was, though a 350 m top would still catch the Sun (since the Fly merge it lights what stands above the ground by its height, decision 30).
- **Sheets** (the review's scratch, not committed): the dusk sequence before and after the join (the day scenes within 0.2 %, the nights identical, every sequence falling from +10 to -18 degrees, -3/+10 0.45 to 0.65, no near-white), the altitude sheets (light shafts in the haze beside the Wasatch from 10,668 m), `ensign-sunrise` and `aerial-0700` with the atmosphere (at a Sun of 0.88 degrees the dawn sky lights the city about as much as the Sun: 9.7 % of the pixels at least 10 levels darker with the terrain shadow).
- **`skyLight.spec.js`'s pixel tests** read through the app's capture, on both backends: the dusk scrub's worst step 2.9 % (limit 3 %), the lunar phase within 0.002 at four phases in both cities.
- **A step in the dusk scrub, found by the final run and fixed** (`a47815c`): the key light's node skipped its work when the ground's illuminance was 0, which just below the horizon it is while the Sun's weight, and so the light the node is given, is not yet; the light passed at full strength for those frames (21.6 % in T1.4's scrub at the Sun's -0.28 degrees). It now follows the light above the atmosphere: the scrub's worst step 2.9 %, as before the join.
- **The final GPU run** (`4f81177`, load 3 rising to 25, 39.2 minutes): 180 passed, 15 failed, 2 flaky, 2 skipped. The failures: Camera mode's seeks (open, above), the eleven budget checks (the budgets change on purpose; not recorded), `skyLight.spec.js`'s T1.3 east golden (fails on the branch before the join too), T1.4's scrub (the step above, fixed and passing after), `drive-ui.spec.js`'s address (the time written with an offset instead of Z; passes alone). `pnpm test:e2e:drive`: 14 of 15, the restored Sphere's frame (passes alone, 4 of 4).
- **Changed in the shadows' files**, each for a reason above: `shadows.js` (the tent on High and Ultra for the Sun, one tap otherwise; no cascades with no key light; the terrain display targets), and nothing else of theirs. `terrainShadowNode.js` was tried (its textures in the render group) and left as it was.

**Fly mode merged into the joined phase 3 (25 and 26 November 2026).** `t3/sky-weather-integration` at `2a98168` (plan 03's Fly mode) and then at `a27c823` (the view tiles' own shadows, `loop.settle()` waiting for the tiles' timers), with decisions 26 to 32. On the Apple M4:

- **Fly under the atmosphere.** Fly's exposure terms go through the view prior (26); its lit-terrain guard is kept and barely acts, because the atmosphere's grazing Sun is 474 lux where the classic sky's was 28,900 (27); the cabin's night setting follows the brighter twilight (28); the sky dome takes its own transform out and the haze's rays are built in the camera's frame (29). Sheets against `2a98168` on the classic sky (the review's scratch): the day cruise reads with haze toward a deep blue zenith; at dusk the sky grades to an orange horizon and the slopes at 10,000 ft do not clip, toward the Sun or away from it, with no white haze toward the low Sun; the night final is the classic sky's with a darker night above (the cabin wall 46 of 255 on both). Checked from the code and the specs: the far plane reaches every summit (`flight/farplane.gpu.spec.js`), the dome at 0.98 of it; the sky and the haze are part of the outside picture that the cabin and the pane, drawn in the cabin's own scene at `afterBloom`, are composed over; the haze reaches min(far, 400 km), covering terrain 100 km and more out from 9 to 12 km; `createShadowSizer` and `flight/blank.gpu.spec.js` pass with the atmosphere.
- **Open: the weather flight above an overcast.** On `lv-wx` (4 SM in mist, overcast at 500 ft) plan 01's medium carries the surface's aerosol (optical depth 0.93) up an exponential 2.5 km scale height, one column for the whole scene, so from FL180 the deck 4 km below is washed beige and the sky above is greyed, where Fly's classic frame showed a white deck under a blue sky; and the prior's key and sky are the ground's (19,700 and 23,700 lux). A medium capped at a broken or overcast layer's top (the mist under the inversion) is section 7.5's to decide; not changed here.
- **Open: perf:ab over its gate.** 1.187 to 1.198 overall at loads 1.5 to 2.6 (gate 1.15); the join at `bbb5228` measured 1.124 and the merge at `7ca6b4c` 1.189 the same evening. The difference is the bloom: on `bbb5228` a quality level's `bloomScale` disposed it and nothing built it again (`src/drive/mapPipeline.js` `bloomDead`), so the map ran without it; the merge's `bloom.setScale` keeps it. With the shipped display's bloom at 0 the head measures 1.07 and 1.135; High's bloom at a quarter of the frame instead of a half, 1.176. `pnpm test:perf:flight` is no worse than on `2a98168` (playing p95 0.8 to 1.7 against 0.8 to 0.9 ms; seeks' mean 0.44 to 0.52 against 1.63 to 1.69, the base having one 118 ms seek in each run).
- **Part 2.** Camera mode's seek: a seek within 500 ms of the last is a scrub (`exposure.js`), and a revisit that settles on its first frame put the next seek 0.4 s later; the spec spaces its seeks and waits for the far terrain march before its still window (the march draws one frame when it is done); 5 of 5. `skyLight` T1.3 east: its golden is from before the atmosphere (11 % of the pixels against 1 %), to be recorded. The far terrain shadow by height (30) and its slots (31), and the haze atlas (32). `shadows.spec.js` twenty times: 300 passed, 0 failed (the Strat's 17:00 tip 0.5 to 0.7 m from its expected reach). The Moon's specs measure the disc with bloom 0 (the revived bloom's halo moved the lit centroid 6 degrees). The view tiles give the main camera back exactly instead of aiming it at the orbit target (`views.js`; a probe after a tile redraw read the wrong view once in a full run).
- **The final runs** (`8e47adb`, 26 November): unit 2,644 passed, 4 skipped; map and Drive on the GPU 194 passed, 12 failed (the 11 budgets and T1.3 east's golden), 2 skipped, none flaky, 32.3 minutes at loads 2 to 17; Fly 53 of 53, 9.5 minutes.

### Phase 4 — The honest night (about two and a half weeks)

Visible result: on the Strip, a handful of stars and the planets; at Primm or with the lights-out slider, thousands, and the Milky Way. Sky glow is a volumetric dome that changes when buildings are hidden.

| ID | Task | Size | After | ∥ |
|---|---|---|---|---|
| T4.0 | Street-lamp inventory ingest (plan 02's D5.3 without its VIIRS fit), `lamp-cells.bin` | M | phase 0 | T4.1, T4.3, T4.4 |
| T4.1 | `build_stars.py` and the star renderer | M | phase 0 (data), T3.3 (render) | T4.3, T4.4 |
| T4.2 | Limiting magnitude and the readout | S | T4.1, T4.6 | |
| T4.3 | Milky Way texture and renderer | S | phase 0 (data), T3.3 | T4.1, T4.4 |
| T4.4 | `build_nightlights.py`, `NightLights`, terrain emission | M | phase 0 (data), T2.3 | T4.1, T4.3 |
| T4.5 | `LightRegistry`, per-building emission, hide/move wiring | M | T4.0, T4.4 | T4.6 |
| T4.6 | Sky-glow fluence volume, CPU twin, coupling to sky and froxels | L | T3.4, T4.4 | T4.5 |
| T4.7 | `calibrate_skyglow.py`, reference sites, report | M | T4.0, T4.6 | T4.8 |
| T4.8 | Lights-out slider, readout row, toast delta | S | T4.6 | T4.7 |
| T4.9 | Luxor beam | S | T4.5, T3.4 | T4.8 |
| T4.10 | Star twinkle (High, Ultra) | S | T4.1 | any |

**T4.1 Stars.** *Files:* `scripts/build_stars.py`, `public/data/sky/stars.bin`, `stars.json`, `src/sky/stars.js`, `tests/unit/sky/stars.test.js`. *Steps:* parse the Yale Bright Star Catalogue (9,110 entries, 9,096 of them stars; the others are dropped); per star 12 bytes: J2000 unit vector (3 × int16), V magnitude (int16, millimagnitudes), linear-sRGB colour from B−V through Ballesteros' formula (3 × uint8), flags; render as instanced points through `pointSource()` rotated by `eqjToScene`, lifted by refraction and dimmed and reddened by the transmittance LUT in the vertex stage. *Accept:* Polaris stands within 0.8° of the celestial pole; Sirius, Vega and Betelgeuse land within 0.02° of their astronomy-engine `DefineStar` positions at three dates; one draw call; under 0.2 ms on Low. *Tests:* positions; colour of Betelgeuse redder than Rigel; point flux equals magnitude within 2 %.

**T4.0 Street-lamp inventories.** *Goal:* one shared lamp dataset for this plan's sky glow and the drive plan's lamps (decision 9 after review). *Files:* `scripts/build_lights.py`, `scripts/lib/lamps.py`, `data/lamp_types.json`, `public/data/<city>/lamp-cells.bin` and its JSON sidecar, `data/derived/<city>/lights_report.json`. *Steps:* plan 02's task D5.3 as written there (collect every inventory and OSM, de-duplicate within 5 m, assign lamp types, fill gaps by rule, write the `lamps` layer and the report), without the VIIRS fit, which stays in plan 02 (D7.1); then sum lumens per 500 m cell by class (sodium, LED, other) into `lamp-cells.bin` in the `LampCells` layout of section 11.7. *Accept:* plan 02's D5.3 acceptance; cell totals equal the sum of the lamps to 0.1 %. *Tests:* plan 02's D5.3 tests; a unit test of the cell sums.

**T4.2 Visibility.** *Files:* `src/sky/visibility.js`, `src/ui/skyPopover.js`. *Steps:* 7.7: `limitingMagnitude(backgroundCdM2, adaptationCdM2)` (the Schaefer-based fit, with Crumey's relation as a unit-test cross-check); the Bortle class from Bortle's own table; per-star background from the sky-view LUT in the vertex stage; fade over 0.8 magnitude around the limit; readout row 5. *Accept:* at the reference night on the Strip the limit is 2.0 to 3.5 and 20 to 150 stars are drawn; with `lights: 0` the limit is 6.0 to 6.8 and more than 2,000 are drawn. *Tests:* unit tests of the function at 16, 18, 20, 22 mag/arcsec²; e2e star counts.

**T4.3 Milky Way.** *Files:* `scripts/build_sky_textures.py`, `public/data/sky/milkyway-{2k,4k}.jpg`, `src/sky/milkyWay.js`. *Steps:* compose the faint-sky texture of 7.7 from NASA's Milky Way layer and its bright-star layer with the catalogue stars masked out (the maps are centred on 0 h right ascension, which increases to the left), encode with a square-root curve, and record the scale that reproduces the published starlight near the north galactic pole; draw additively behind stars, extinguished by the transmittance LUT; lazy-load when the zenith is darker than 19 mag/arcsec². *Accept:* invisible on the Strip (contrast under 2 % of the background), plainly visible at `lights: 0` on a moonless night, with Sagittarius in the south in July. *Tests:* contrast probes in both states; orientation by the pixel position of the galactic centre.

**T4.4 Night lights.** *Files:* `scripts/build_nightlights.py`, `public/data/<city>/nightlights-*.bin`, `nightlights.json`, `src/sky/nightlights.js`, `terrainMaterial.js`, `cities.json` (`nightlights` block), `tests/unit/sky/nightlights.test.js`. *Steps:* section 6.2; the `NightLights` interface of 11.7; terrain emission per 7.12, replacing the photo-as-emissive glow. *Accept:* the grids load; the brightest cells are on the Strip; from the Aerial view at night, the mean luminance of the ground over a cell (by probe) equals `upwardLuminance` within 20 %; the desert outside the city is dark. *Tests:* grid orientation against three known landmarks (the Strip, downtown, the airport apron); the probe comparison.

**T4.5 Light registry.** *Files:* `src/sky/lightRegistry.js`, `public/data/<city>/lights.json`, `src/city/buildings.js`, `tests/unit/sky/lightRegistry.test.js`. *Steps:* at city build, compute each tall building's emitters from its geometry: façade area × lit fraction × window luminance, plus the area integrals of `glow` and of `led` surfaces; the same for extras and the fountain's lighting; read the street-lamp cells T4.0 writes (section 11.7) and split the base into street lamps and the rest, with an hour-of-night curve on the rest (its source recorded here); special emitters from `lights.json` (the Luxor beam, the Sphere); subscribe to `buildings:changed`; `baseRadiance = radiance − Σ inSatellite shares`, each share spread with a 350 m Gaussian and capped at 80 % of the local value. *Accept:* with nothing hidden, base plus emitters reproduces the satellite's grid within 1 %; hiding every tall building lowers total modelled emission by the registry's sum and nothing else; a moved building's emitter moves with it. *Tests:* conservation; hide and move; determinism of emission across reloads.

**T4.6 Sky glow.** *Files:* `src/sky/skyglow.js`, `src/sky/skyglow.cpu.js`, `skyViewLut.js`, `froxels.js`, `tests/unit/sky/skyglow.test.js`, `tests/e2e/skyglow.spec.js`. *Steps:* 7.8: emission mip pyramid from `baseRadiance` and the registry; the fluence volume (128 × 128 × 16 as an atlas) by a ring gather over the pyramid with the Garstang emission function, extinction, and Earth-curvature cut-off; a source term in the sky-view LUT and froxel marches; the same model on the CPU for `zenith()` and tests; recompute on registry change, aerosol change, or camera movement beyond a quarter of a cell, at most once per 150 ms. *Accept:* GPU and CPU zenith luminance agree within 10 % at five positions; doubling all emission doubles the artificial part exactly; the dome is visibly anchored over the city as the test journey approaches from 60 km (parallax, not a painted backdrop), and is seen from above as a pool of lit haze from 10,668 m; rebuild under 4 ms. *Tests:* linearity; GPU/CPU agreement; hide-all changes the Strip zenith by the amount the CPU model predicts.

**T4.7 Calibration.** *Files:* `scripts/calibrate_skyglow.py`, `data/skyglow_report-<city>.json`, `tests/reference/sky_brightness_sites.json`. *Steps:* a NumPy port of the model; the reference sites and shape checks of section 8.3, each with coordinates taken from its paper; fit `k`, the multiple-scattering factor and the LED correction by least squares in magnitudes; compute Duriscoe's distance-kernel model on the same grid as a second opinion; write the constants to `lights.json` and the residuals to the report (as `build_buildings.py` writes its height report). The world atlas raster is an optional extra check if its data request is granted. *Accept:* the sky-glow rows of section 8.2. *Tests:* a unit test loads the report and fails if any residual exceeds tolerance.

**T4.8 Lights-out.** *Files:* `src/ui/skyPopover.js`, `src/interaction/edits.js` (toast text), `src/env/environment.js`. *Steps:* section 4.4; `cityFactor` uniform; the toast's sky-glow delta from `skyglow.cpu.zenith` before and after, written to at most one significant figure with "about", "less than 1 %" under 1 % and "no measurable change" under 0.1 % (decision 8 after review). *Accept:* dragging the slider never recompiles or rebuilds a volume (it is a multiply); the readout moves smoothly from the city value to 21.6–22.0; a reload returns to 100 %; no toast ever shows two significant figures. *Tests:* e2e: slider to 0 → star count over 2,000 within five seconds; hide Luxor → the toast says "about" with one significant figure, or one of the two fixed phrases; unit tests of the wording at 2.4 %, 0.6 % and 0.04 %.

**T4.9 Luxor beam.** *Files:* `src/sky/beam.js`, `lights.json`, `src/attractions.js`. *Steps:* today the beam is a static additive mesh (`luxor_beam.glb`, a night-only extra) that stays when Luxor is hidden. Replace it with an analytic integral of in-scattering along the view ray through a narrow vertical cone with a Gaussian profile, using the atmosphere's scattering coefficients at each height, so the beam brightens in haze, fades with altitude and lights cloud above it; intensity from section 7.8; tie it to Luxor's building id so it hides and moves with the pyramid (the drive plan plans the same link for extras; whichever lands first provides it); keep the mesh as the Low preset's stand-in, tinted by the same scattering. *Accept:* visible from the Strat deck on a clear night, brighter in haze, absent when Luxor is hidden, standing on the pyramid's apex when Luxor is dragged; drawn correctly from 10,668 m at 100 km. *Tests:* probe on and off the beam; hide; move.

**T4.10 Twinkle.** *Files:* `src/sky/stars.js`. *Steps:* per-star intensity noise whose variance grows as (sec z)^(11/6) and whose rate falls toward the horizon (Dravins et al. 1997), none for planets wider than 3 arcseconds; active only while the loop is already continuous or the user turns it on; off under reduced motion. *Accept:* no twinkle at the zenith worth noticing, clear twinkle within 15° of the horizon; an idle scene still renders zero frames. *Tests:* variance of a horizon star's intensity over 120 frames exceeds a zenith star's by a factor of five; idle render count.

**Phase 4 outcome (the honest night; 25 November 2026).** Built on `t3/sky-weather-night` from the atmosphere branch's reviewed commit `48c6eee`, on the Apple M4, at loads from 3 to 90 from other work on the machine (each timing below carries its load). Decisions 38 to 55 record what was decided on the way. **Everything that rests on the night-lights grid is provisional:** no VNP46A4 tile could be had (an Earthdata token), so the grids are a labelled stand-in (decision 50); k, the facade escape fraction and the Salt Lake City stand-in total must be fitted again on the real grid.

- **T4.0** (verified, not rebuilt): `lamp-cells.bin` exists for both cities (Las Vegas 193,532 lamps from four inventories and OSM; Salt Lake City 199,755 from OSM and the rule); the cell sums equal the lamp layer and the hold-out passes (`tests/python/test_lamps.py`).
- **T4.1:** `stars.bin` in 10-byte octahedral records, 69.2 kB gzipped (budget 80; decision 52). Sirius, Vega and Betelgeuse within 0.02° of astronomy-engine's `DefineStar` at dates in 1955, 2025 and 2026; Polaris's altitude within 0.8° of the latitude; a sprite delivers its flux within 2 % at any sub-pixel offset; one draw call. *Not measured:* under 0.2 ms on Low (no Low device here; on the M4 the timing noise is larger than that).
- **T4.2:** the limit at 16.7, 18, 20 and 22 mag/arcsec² within 0.02 of 2.83, 3.97, 5.49, 6.62, within 0.3 of Crumey at 20 and 21; the fade over 0.8 magnitude has no step. At the reference night from the Strat deck the limit is **2.11** (accept 2.0–3.5) and **17 stars** are drawn (accept 20–150: **missed**); at Las Vegas Boulevard and Flamingo the zenith reads 16.0 mag/arcsec², limit 1.91, 10 stars (missed). The model reads 0.33 mag brighter than the readings a mile east of the Strip (the calibration's residual there) and the glare term takes 0.3 magnitude; both rest on the stand-in. With the lights out: limit **6.43** (6.0–6.8), **2,897 stars** (over 2,000). Glare counts only adaptation brighter than the sky itself (Schaefer's observer is adapted to the background).
- **T4.3:** the faint sky in the dome through the atmosphere's entry point, taking back the uniform 39 S10; loaded lazily (2k on Low, 4k above) once the zenith is darker than 19 mag/arcsec². On the Strip its contrast toward the galactic centre is 0.4 % (under 2 %); with the lights out 156 % (over 20 %); on 15 July 2026 at 23:00 the galactic centre stands within 30° of south and more than 10° up (`tests/e2e/night.spec.js`). The level of detail comes from the pixel's angle, so the seam at 0 h draws no line.
- **T4.4:** `build_nightlights.py --stand-in` (decision 50) in the real layout; the ground emits the grid's upward luminance (base radiance / k) per cell times a unit-mean pattern from the photo (cubed, so the light sits in the lit pavement; per-cell means measured from the photos at idle), the switch-on states and the lights-out factor. From the aerial view the ground's own emission (its uniform switched off and on, everything else held) over 51 cells has a median of 0.81 times the grid (within 20 %, barely; 0.32 to 2.07 per cell): the photo's mip levels average a far pixel's colour before the cubed pattern is applied, which lowers its mean; the Strip is the brightest cell; the open desert dark.
- **T4.5:** every removable building (183 in Las Vegas, 76 in Salt Lake City) is a facade emitter from its own geometry with the material's numbers (`src/sky/lightRegistry.js`); base plus emitters reproduces the grid within 1 % (1.0003; the 80 % cap held in 2 cells); a moved building carries its emitter (300 m checked); hiding every tower lowers the glow overhead by the share the CPU model predicts (26.0 % against 26.6 %). Hour-of-night curve for the rest: 1.35 to 22:00, 1.0 at the 01:30 overpass, 0.85 from 03:30 (an assumption, Dobler et al. 2015 and Kyba et al. 2020). *Not done:* the fountain's lighting as an emitter.
- **T4.6:** built on the CPU in a worker (decision 51) with the one-sided lobe (decision 53). Linearity within 0.1 %; the gather within 3 % of brute force; the volume within 0 to 11 % of the direct sums at five places; **GPU against the CPU twin within 10 % at five places** (night spec; at the Strip 1.0004); from 30 km the sky 5° up toward the city 54 times the sky away from it; from 10,668 m the haze over the city 0.12 cd/m2. Tables kept per lattice point (a quarter of a voxel, at least 150 m) and cached, so a camera that comes back draws the same pixels. The haze's share is added per texel of the aerial-perspective volume, not per pixel. Full build 1.1 s at load 3, up to 4.8 s at load 30; camera tables 25 to 510 ms; an edit moves only the emitters that changed. Interim glow of decision 19 removed. *Not met as written:* "rebuild under 4 ms on the GPU" (no GPU rebuild exists; decision 51).
- **T4.7:** `scripts/calibrate_skyglow.py`, its JS twin held by `tests/fixtures/skyglow-twin.json` (agreement 1e-4), `tests/reference/sky_brightness_sites.json` (coordinates **approximate**, not yet the papers'), report `data/skyglow_report-lv.json`. **k = 531** (published 260–714), γ = 0.25 and LED 1 held, facade escape 0.35 (decision 55). The eight fitted sites within ±0.5 mag (worst +0.49, Mt. Charleston Road), median 0.17 (limit 0.3); Tule Springs, left out, −2.57. **Missed:** the Park Service's fall-off (0.46, 1.36, 1.97, 1.17 of 38.8, 9.62, 2.25, 0.40 mcd/m² at 5, 10, 20, 40 km; limit ×1.6); the total emission 0.59 of 1.5 × 10¹⁰ lm (limit ×1.5; with the stand-in not independent anyway); Duriscoe's kernel, scaled, 0.3 to 1.0 of the model at the sites. The dome from Death Valley reaches **30°** (20–40). Salt Lake City takes Las Vegas' constants (no measured sites).
- **T4.8:** the City lights slider and the readout in `#sky` (map-style rows; fits at 700 px); dragging it rebuilds no volume and draws no new tables; the readout falls step by step to 21.6 mag/arcsec²; a reload returns to Real, a double-click too; the toast says "about" with one significant figure or a fixed phrase (unit tests at 2.4, 0.6, 0.04 %; hiding Luxor in the night spec). Exposure follows the light through the prior's city terms (decision 54); since Eye mode holds the night's exposure flat from EV 1.15 to 3, the picture at 50 % looks like 100 % and only the readout and the stars change until the prior falls below 1.15.
- **T4.9:** `src/sky/beam.js`: in-scattering along each view ray through a Gaussian cone (σ = 0.34° from 2 × 10¹⁰ cd and 4.4 × 10⁶ lm), the atmosphere's own coefficients, widened to a pixel far away keeping its flux; on High and Ultra the extra's mesh material is turned off, on Low it stays. Seen from the Strat deck (on the beam 1.9 times beside it), gone with Luxor hidden, on the apex when Luxor is dragged 400 m. No skill-owned file changed. *Not tested:* brighter in haze, from 10,668 m at 100 km. The physical beam is much fainter than the classic stand-in.
- **T4.10:** variance near the horizon over five times the zenith's (unit); twinkle runs on simulation time while the clock plays at up to 10×, on High and Ultra, not under reduced motion; a paused night with stars, glow and the beam draws no frame in 3 s. *Not built:* a switch for the visitor to turn it on.

**The night against the classic one** (`tests/e2e/nightLook.spec.js`, mean luma, GPU, the branch's head): Las Vegas aerial 1.53, east 1.10, Strat 1.12, Salt Lake City aerial 1.27, Ensign 1.14 (the base 1.08, 0.60, 1.06, 0.96, 0.83). Las Vegas' aerial view got two ranges changed with their reasons (mean up to 1.7, dark share at least 0.5): the ground now emits the satellite's light and the haze above it carries it. **Speed** (`pnpm test:perf:ab`): WebGL2 backend **1.111** overall at load 34 (gate 1.15) but **Salt Lake City Ensign at night 1.29** (limit 1.25: **missed**; the base in the same session 1.078 overall, that scene 1.153), the cost being the ground's emission; WebGPU **0.782** at load 38 (every scene but Ensign at night faster than the classic renderer). First frame (`boot-ab.mjs`, 8 rounds; base at load 18, this branch at load 22 to 27, medians): Las Vegas WebGPU 2,168 → 2,403 ms, WebGL2 2,619 → 3,707; Salt Lake City 1,443 → 1,389 and 1,959 → 1,661; Las Vegas' rounds were bimodal at that load (fastest 1,537 and 1,961 against the base's 2,084 and 2,567), so the 100 ms gate is **not established** either way. **Poses** at night (Las Vegas, WebGL2): exposure the same moving and settled at all 54; nudge flips at the same grazing poses as the base (worst 4.5 % against 3.4 %); moving frames 3 to 7 % darker at some poses while the tables follow the camera (near-black far poses swing more). **Drive:** a part in `src/drive/parts.js` waits for the sky glow when the drive settles; twinkle no longer depends on the loop's tier; no frame is asked for while Drive settles; a settled pose rebuilds the atmosphere's tables (its half-float history showed through the night's light); the map's address writer leaves `?t=` to Drive. `drive.spec.js`, `drive-ui.spec.js`, routes, depth and quality pass; **`drive-cabin.spec.js`'s rain on the glass fails** after a seek forward and back (0.307 of the glass differs, every run; with the sky glow off it passes; the base passes at low load and fails its "bare" step at high load); not resolved.

**Phase 4, tests at the end** (Apple M4, 25 November 2026, loads 3 to 38): unit 1,830 passed, 2 failed (the two wall-clock Drive ephemeris tests, at 34 to 39 s), 1.6 min; Python 354 passed, 5 skipped, 2.8 min; the map's GPU project 151 passed, 24 failed, 3 flaky, 1 skipped in 24 min at load about 20 to 27: the eleven `perf.budgets.spec.js` checks (counts and bundle size change on purpose: four more draw calls and programs by day, five at night, JavaScript 740 kB against a 697 kB budget; recorded after the merge), the four night goldens of `skyLight.spec.js` T1.4 (the night changed on purpose), the same failures as on the base re-run beside it (attractions while paused, Camera mode's seek, the three GL read-back checks, T1.3's day golden), the star count on the Strip (17 against 20), and dusk, Eye mode, the fountain check and the WebGPU boot check, which passed when re-run after the city terms were taken from the state (b058faf); the night spec then failed only the star count. Drive's GPU project 12 of 14 at load about 10 (the rain on the glass, open; drive-ui fixed afterwards and passing). On `webgl2-software`: `nightLook.spec.js` 5 and the idle night 1, all passed, 17.8 min at load 14 to 25. Not run: the full software suite (`pnpm test:e2e`, hours) and Drive's software goldens (recorded after the merge).

**Phase 4, second pass (the owner's review; 25 and 26 November 2026).** On the same branch, Apple M4, timing under the shared lock (each number beside its load).

- **The join.** `t3/sky-weather-atmosphere` at `bbb5228` merged (`ddacc73`): conflicts in `hooks.js`, `main.js` (both kept), `skyNode.js` (the artificial light's entry point in the var-and-`addAssign` form) and this plan (the join's decision 25; the night's became 26 to 43). The stars are depth-tested just inside the far plane after the dome (which is now drawn after everything opaque).
- **Low drew nothing on WebGPU** (decision 60; the sky branch's own fix kept after its merge): found behind the shadows' journey check, which failed whenever the boot's benchmark chose Low; it chose Low when the night's setup ran beside it (decision 57).
- **The sky branch with Fly** (`t3/sky-weather-integration` at `10c6158`, merged as `13f6bf6`; conflicts in `sim.js` (the sky branch's address guard), `main.js`, `look.js` (Fly's `cityLightLux` with the city factor; the physical look's own city terms already carry it), `setupQuality.js` (the WebGPU sample rounding kept), `style.css`; the sky branch's decisions 26 to 32 kept, the night's renumbered 33 to 55). **The bloom alone** (the merge revived it), the five night scenes' mean against the classic renderer, before and after: Las Vegas aerial 1.471 -> 1.575, east 1.024 -> 1.150, Strat 1.141 -> 1.243; Salt Lake City aerial 1.075 -> 1.163, Ensign 0.981 -> 1.124 (7 to 15 %; the dark shares stay within their ranges); the star counts, the exposure prior (EV 1.208 at the Strat) and the beam's contrast unchanged. `nightLook.spec.js` allows Las Vegas' aerial 1.6 for it. **Fly's night:** Fly darkens the map ground's emissive while flying, so the ground's emission cannot double its lamps; its exposure terms read the night's city terms through its own ground share, within 0.15 EV of the sky branch on the night final (threshold 0.087 against 0.079 pre-exposure) and the same at cruise and 60 s out; the frames' mean within 1 to 3 %, the sky toward the city redder (the sky glow's sodium colour in place of the interim glow).
- **The speed gate.** Quiet run (load 1.8 to 2.6), before the stars' draw range: WebGL2 1.153 overall (gate 1.15) with Ensign 1.295 by day and 1.282 at night; `bbb5228` beside it 1.112, Ensign 1.28 and 1.174 (the join's own Ensign day is over 1.25). WebGPU 0.794. Ensign at night, ten runs: 9 of 10 over 1.25 (1.248 to 1.309, load 2 to 4). The stars then run their vertex work only for the brightest that any part of the sky can show (412 of 9,096 on the Strip, 2,920 at Ensign; pixel-identical frames). Ten runs after, under the lock but at load 7 to 39 (the classic side itself slowed from 10 to 15 to 17 ms): 0 of 10 over 1.25 (0.99 to 1.24); the gate 0.99 on WebGL2 and 0.636 on WebGPU at load 13 to 28. A quiet repeat is still owed.
- **The speed gate against the sky branch** (`af760ec` as the base, the bloom alive in both; under the lock at load 2 to 3, the two builds alternated, two runs each): WebGL2 overall 1.211 and 1.240 here, 1.209 and 1.206 for the base (both over 1.15; the sky branch's own open item), so about 1.5 % over the base; this branch over the base per scene, mean of the two: Ensign day 1.026, night 0.981; Salt Lake City aerial day 0.985, night 1.013; east day 1.069, night 1.003; Strat day 1.000, night 1.007; Las Vegas aerial day 1.038, night 1.033. WebGPU 0.871 (gate 1.15). Ensign at night, ten runs at load 2.4 to 4.6: 1.336 to 1.395 against the classic renderer, all over 1.25, as is the base itself (1.318 and 1.336): the night costs that scene nothing over the base. (Earlier, against `10c6158` at load 7 to 17: 1.249 against 1.179.)
- **The sky branch at `161c5ee` and `af760ec`** (merged as `874ed7f` and `0a2c3be`; one conflict in `look.js`, both kept; the sky branch's decisions 33 to 37 kept, the night's now 38 to 60). The pinned night's five scenes are identical after `af760ec` (the day look's Sun and white balance do not reach them: the adaptation fades out below a -2 degree Sun). Low's samples are the sky branch's again (its pipeline fix draws 2 on WebGPU). The stand-in's region grids moved to `data/derived/` (only the metro's light, nothing reads them; `public/` was 95 MB against the flight's 92 MB guard, now 91). The ground's bake asks only for the lamp product `lights.json` names (Salt Lake City has none; its 404 failed the no-bundler boot).
- **The sky branch's residual layer** (its decisions 34 and 35) reached the glow's air as a negative scale height with a top at 2.5 km, which the glow medium read as aerosol growing without end; it now takes the top and fade as the atmosphere does (CPU, the GPU table pass and the beam alike). Clock state, 21 June 21:00, against the pinned night's clear air: the Strip's zenith 16.17 against 16.25 mag/arcsec² (the artificial part unchanged, 0.034 cd/m²), the east view's 17.12 against 17.31, and the horizon toward the city 0.3 up that frame 0.61 against 0.23 cd/m² (the aerosol aloft scatters more light toward a low line of sight; the Sun is only about 10° down, so part of it is twilight). Camera mode's seek check now waits for the night before it meters (its first seeks came before the glow existed).
- **Faults the merges uncovered:** the sky glow's `pending` cleared on the first of two coalesced results (Drive's rain on the glass read 0.403, an idle night drew a frame in the attractions' and Camera mode's windows); requests now carry a sequence number, and the night's pending work is registered with `loop.pending`. The fountain counted in the hide-all prediction.
- **Brightness under motion** (decision 56): moving and settled frames identical at all 54 night poses in both cities (largest channel difference 0).
- **Drive's rain on the glass:** the mirrors' fine ground patch, built in budgeted steps, was half built after a seek (the base shows the race at 0.0014 of the opening, under the limit); a paused frame now finishes it (`src/drive/vehicle/mirrors.js`). 4 of 4 passes. The sky provider also computes a state's light with the state's own medium.
- **The Luxor beam** (decision 59): integration checked against its CPU twin; side-on 2.4 times the sky from the Strat deck, 1.5 to 1.9 from the east view, 1.06 to 1.10 from 10,668 m at 100 km; in haze brighter (1.3 against 0.69 cd/m² at the Strat) but the sky brightens more. Not "clearly visible" at the night's tone curve; left physical, for the owner.
- **The look from the air** (decision 58): Salt Lake City's aerial 1.08 times the classic mean (was 1.27), Las Vegas' 1.47 (was 1.53; the spec allows 1.5 for it with the reason, the dark-share range is back at 0.7). The ground check now holds each cell's mean at every distance.
- **Smaller items.** Stars on the Strip: 17 as the stand-in has it, 24 with its 0.33 mag excess a mile east of the Strip taken out (the spec checks the latter, the raw count annotated). Star counts at 100, 50, 25, 0 % of the city's lights: 17, 37, 88, 2,897 from the Strat deck; 99, 213, 430, 2,852 from Ensign Peak. The lights-out horizon band is the natural sky (airglow, zodiacal light, starlight; 4.2 × 10⁻⁴ cd/m² high, 1.1 × 10⁻⁴ near the horizon, reddened by the long path), unchanged with every city light removed, shown because Eye mode exposes a moonless, lightless night at EV −10.8; not city light. First frame against `af760ec` (`boot-ab.mjs`, 8 rounds, the median, under the lock at load 3.3 to 4.5): Las Vegas WebGPU 1,621 ms (base 1,589), WebGL2 2,053 (2,041); Salt Lake City WebGPU 1,153 (1,104), WebGL2 1,473 (1,466): +7 to +49 ms, within the base + 100 ms. Earlier, against `bbb5228` (this branch at load 6.8 to 4.2, `bbb5228` at 4.2 to 11): Las Vegas WebGPU 1,604 ms (base 2,293), WebGL2 2,042 (2,531); Salt Lake City WebGPU 1,141 (1,593), WebGL2 1,468 (1,922): within the base + 100 ms on all four (the base ran under more load; against the classic renderer in the same run Las Vegas on WebGPU is 0.99 times it here, 1.17 there). JavaScript: the boot download 420 kB gzipped against `bbb5228`'s 399, all 739 against 706 (the GPU table passes, the beam, the night-lights and lamp decoders now load with the night). A twinkle switch in `#sky`, off under reduced motion. The fountain as a registry emitter (1.5 Mlm, assumed), no skill-owned file changed. T4.7's fall-off and total-emission misses stay provisional.

**Phase 4, second pass, tests** (Apple M4, 26 November 2026; long runs under the shared lock). On `5051a00` (the head's code): unit 2,714 passed (33 s, load 3); Python 720 passed, 5 skipped, 1 xfailed (1.2 min); the build; the night, night-look, exposure, hooks, attractions, Drive and Drive-cabin specs 47 passed (5.1 min, load 3 to 5); Fly's night spec 4 passed. On `4656c6a` (the same code but the residual-layer fix, `7fb7d1f`): the map's and Drive's GPU projects 205 passed, 12 failed, 2 flaky, 2 skipped (23.9 min, load 2 to 11): the eleven `perf.budgets.spec.js` checks (the bundle and the ten scenes: the sky branch's budgets are recorded for its own build; this branch adds JavaScript and draw calls on purpose; not recorded here, as asked), and Camera mode's revisit of 21 h (fixed by `7fb7d1f`, passing since); flaky (passed on the retry): the landmark checker's fountain, the bytes downloaded by Las Vegas. On `0a2c3be`: Fly's GPU project 53 of 53 (7.3 min, load 5 to 7). Drive's software project, on `88f0e8f` before the last merges (1.1 h at load 29 to 60): 5 passed, 3 failed: the goldens (the night and the bloom change them; to be recorded after the merge) and two timeouts at that load (the logarithmic depth check, the route switching). Not run: the map's software suite and Drive's software suite again (the owner runs the software suites at the end).

**Phase 4, follow-up (the owner's review of the merge; 26 November 2026).** On `t3/sky-weather-night-2` from `2088ac8`, Apple M4, WebGL2 backend, short jobs and long runs under the shared lock.

*The night's dark end.* At the shipped night exposure (0.0318, EV 1.21) middle grey falls on 5.66 cd/m². Measured (luminance by probe before exposure, the sRGB code by capture), `lv-strat-night` / `lv-east-night` / a dark site 40 km west looking east: the zenith 0.034 / 0.013 / 0.0007 cd/m² on code 0 / 0 / 0; the sky 10° above the city 0.149 / 0.141 / 0.035 on 1 / 1 / 0; the beam (east view) 0.285 against 0.171 beside it on 6 against 1; facades (median, bright) 1.93 and 16.7 / 3.45 and 5.73 on 81 and 159 / 100 and 131; a lit street 10.6 / 1.75 on 158 / 67; the brightest pixel code 240 / 255. three's ACES fit is exactly black under 0.00195 display-linear (0.061 cd/m² at this exposure) with a slope near 0.1 above it, which is why the sky glow over the Strip came out black. Candidates (decision 66; `?darkend=1` and its parameters): lifts M2 (D 1.5, 2.5 to 6 stops under middle grey), M (D 1.25, 2 to 5.5) and A (D 2.5, 1.5 to 5.5), each with the fit's floor added back; B, Eye mode's night exposure +0.5 EV; C, a lift (D 2, 1.5 to 5) and +0.5 EV. The sky 10° above the Strip on codes 12 / 10 / 36 / 3 / 36 (today 1); the beam from the east on 21 against 14 / 23 against 13 / 49 against 40 / 14 against 4 / 49 against 40 (today 6 against 1); from the Strat deck, 400 m above the apex, 32 against 19 / 36 against 21 / 53 against 47 / 41 against 11 / 56 against 47 (today 28 against 4), and with three times the aerosol 39 / 24, 42 / 28, 55 / 50, 51 / 25, 59 / 50 (today 38 / 15): every candidate is brighter in haze, a lift narrows the beam's step over the sky beside it (the darker sky is raised more), the boost widens it. Facades and streets do not move under a lift (81, 159, 158 at the Strat deck) and move up under the boost (96, 175, 175); pixels above 0.85 at the Strat deck 1.42 % today and under the lifts, 1.94 % under B and C. Star counts are the same in every candidate (17 on the Strip, 2,897 with the lights out) and stars stay points. Camera mode meters the scene before the stage: the same exposure (0.1276) under every candidate, settled, idle. Fly's cruise exposure moves only with the boost (0.244 to 0.345). Against the classic night (`nightLook.spec.js`'s statistics on its crop): today holds every range; every candidate fails the mean (M2 1.41 to 1.74 times the classic, lv-aerial 1.65) and in the aerial views the dark share (M2 0.065 against 0.27 in lv-aerial). With the lights out the exposure rises and the natural sky shows on codes 46 / 32 / 3 (top, middle, horizon) today against 1 for the lit Strip's sky; it is the lit sky that a candidate raises (12 under M2), so the two frames stay apart. The sheet: classic, today and the six candidates over the five night scenes, the lights-out frame and Fly's cruise and threshold.

*The red-orange glare on the Strip's glass.* Not an emitter: the landmark glass reflects the sky cube, and the cube held the Sun's disc spread over the western sky (29,890 pre-exposed, up to 1,390 cd/m² on Encore's glass in `lv-east-night`, rgb 5510, 302, 6). three's `CubeCamera` draws with fov −90 and the sky node's pixel angle, 2 / max(P[1][1] × height, 1), came out at 2 rad. With |P[1][1]| the cube's brightest texel is the city's glow at the horizon (0.64 cd/m²); bright red pixels in `lv-east-night` 737 → 14. By day the same glass lost the spread Sun (114 pixels of `lv-east` by more than 32 codes). Encore's registry entry was right (facade peak 150,191 cd, 1.48 Mlm). `night.spec.js` checks the cube.

*What daylight paid for* (decision 65): By day (WebGL2, q=high) Las Vegas' requests 191 → 177, bytes in all 34.39 → 31.62 MB, textures 46 → 43; Salt Lake City's 126 → 117, 23.36 → 22.36 MB, 45 → 43. Both cities stay two requests above the sky branch's 175 and 115: the boot chunks `skyglowTargets.js` and `skyglow.cpu.js`, the night's JavaScript of decision 65. `night.ready()` now waits for the Luxor beam: the three Las Vegas night budget scenes, 30 runs each on the GPU (28.1 min with the bytes test, load 3 to 9), read the same counts in every run, 344 geometries, 51 textures and 25 programs (calls 305, 349 and 287 for aerial, east and Strat), where the record says 343, 52 and 24: the record was taken before the beam's mesh and program had landed, the state 29 runs in 30 then gave; the one texture fewer is the shared placeholders. Not recorded here. *The bytes test:* its `beforeReady` moved when the night's requests, made by day once the boot's benchmark ended, began before `skyline-ready` (with the benchmark ended at once, `nobench=1`, the old build started three of them before it in three runs of three); the new build makes none by day: 30 runs of the test, and 7 of the boot measurement, all 29,625,099 bytes before ready, 31,621,490 in all, 177 requests.

*The landmark checker's fountain* (decision 67): six checks, two at a time at load 10 to 20, gave one picture of the loading cover and four at other stages; after the fix, six at load 8 to 25 gave 30 pictures of the finished page.

**Phase 4, follow-up, tests** (Apple M4, 26 November 2026; long runs under the shared lock). Unit 2,716 passed (80 s, load 15 to 21; on the source of `d97b695`, before the test-only commits). On `9e439c1`: Python 720 passed, 5 skipped, 1 xfailed (77 s, load 4 to 5); the build; the map's and Drive's GPU projects 209 passed, 11 failed, 2 skipped (19.4 min, load 5 to 9): the ten budget scenes, on purpose and not recorded here (by day textures 39 → 35, the shared placeholders; at night 52 → 51, and in Las Vegas geometries 343 → 344 and programs 24 → 25, the beam always in), and `dusk.spec.js`'s sunset mirrors, whose "three times" held only through the spread Sun (fixed in `54f50d0`; the dusk spec then 3 of 3, 12.5 s, load 2); Fly's GPU project 53 passed (5.3 min, load 3 to 6); the Las Vegas night budget scenes and the bytes test 30 times each (above); the landmark checker's fountain six times before and after (above). Drive's own JavaScript per frame (`pnpm test:perf:drive`) 1 passed (25.4 s, load 2 to 3). Not run: the map's software suite and Drive's software suite (hours and half an hour on SwiftShader; the owner runs them at the end). The glass fix changes day pictures where landmark glass reflects the western sky (`lv-east`: 114 pixels by more than 32 codes), which software goldens with such glass may show.

**Phase 4, third pass (the owner's choices; 26 November 2026).** On `t3/sky-weather-night-3` from `59cfe08`, Apple M4, WebGL2 backend.

*M2 on by default* (decision 66). `nightLook.spec.js` restated (decision 69), the shipped look against each limit (classic in brackets, for the log): median code lv-aerial 40 (26), lv-east 19 (9), lv-strat 27 (18), slc-aerial 36 (37), slc-ensign 21 (10), limit 44; pixels at or above 250 none anywhere, limit 2 %; the sky 10° above the city 11 (east) and 12 (Strat), limits 8 to 24, the higher sky 10 and 12 against 19 and 19 three degrees up; the dark site's zenith 0, limit 4; kept against the classic: the mean 1.26 to 1.74 times it (at least 0.8, east 0.6), pixels above 0.85 at most 1.41 % (classic 0.17 % plus 1.5 points), the Strat view's saturation 0.66 (classic 0.47). On the final build: star counts unchanged at every slider position (17 on the Strip, 2,897 with the lights out; stars drawn as points), Camera mode meters 0.1276 as before, Fly's cruise exposure 0.244 → 0.240 (the ceiling, 1.6 %).

*Lights out* (decision 68). The Strat deck's sky at 100, 50, 25, 10, 3, 1 and 0 % of the lights (the top of the frame, sRGB code): before 1, 1, 1, 1, 1, 1, 47; now 12, 11, 11, 11, 12, 11, 10. With the lights out the brightest sky band is 10 on the Strip and 12 at the dark site (before 49 and 52), its chroma 3 and 4 (before 51 and 41), the July Milky Way 21 on the band against 13 beside it (before 84 against 56), 2,861 stars counted (unchanged). **The dark site does not meet "never brighter":** its sky is black (code 0) from 100 % down to 1 % and 9 to 12 at 0 %. Eye mode's adaptation is the city's wherever the camera is (the prior's city light does not fall with distance), so 40 km away the eye is adapted to the Strip until the last step; from 1 % to none the dark site's own sky changes by 0.02 mag while the prior falls 5.4 EV. Making it monotonic there needs the prior's city light to fall with the camera's distance from the city, which would also move Fly's exposures: left for the owner.

*The dusk mirror's retry* (`dusk.spec.js:56`): the probes render with the light the last loop frame set, and `atSun` waited a fixed 800 ms, not always a frame on a loaded machine; probing before that frame reproduces the failure every time (the west mirror 7,978 cd/m², the boot's afternoon sky in the cube, against the sunset's 3,684: 2.17 times). `atSun` now awaits `loop.settle()` and checks the staged time is drawn: 20 runs on two workers, all 0.95 and 0.74.

*The beam from close by.* From 1 km at street level, 300 / 1,000 / 2,500 m above the apex: 0.84 / 0.44 / 0.32 cd/m² against 0.089 / 0.048 / 0.035 beside it (codes 39 / 26 / 23 against 4 / 0 / 0); from 2 km at 500 m, 300 and 1,000 m above it: 0.94 and 0.26 against 0.36 and 0.07 (44 and 20 against 26 and 3); with three times the aerosol 1.02 against 0.135 at street level (46 against 10). It is a plain column ten times the sky beside it but 3 to 4 stops under the street's middle grey and 3 to 7 pixels wide: a faint grey thread, not a bright column. The drawing is what its inputs give: the shader against its CPU twin 0.75 / 0.39 / 0.28 against 0.86 / 0.42 / 0.31 (the twin leaves out the haze's transmittance, about 0.9 at 1 km), and both against an estimate from the atmosphere's scattering (molecules and the clean desert aerosol at about 135°, the column I0 √(2π) σ / r): about 0.5 to 1 cd/m². The inputs that set it: 18 of the 39 lamps (2 × 10¹⁰ cd; all 39 would be 2.2 times), an aerosol optical depth of 0.06 (very clean), and the street's exposure (middle grey 5.7 cd/m²), under which the beam lies outside the dark end's lift.

**Phase 4, third pass, tests** (Apple M4, 26 November 2026; long runs under the shared lock). On `51f17ab`: the map's and Drive's GPU projects 219 passed, 0 failed, 2 flaky, 2 skipped (26.8 min, load 7 to 11; the budgets recorded in `59cfe08` hold, night scenes included); flaky, passed on the retry: `skyLight.spec.js` T1.4 in Salt Lake City (the dusk scrub's largest step 3.05 % at frame 200 against 3 %; it sits at its limit with the dark end off too, 2.95 % at frame 200 and 3.14 % at frame 235 against 2.86 % with it on, the steep part at EV 6.8 to 5.8 where the night's lights come in) and `cameraLimits.spec.js`'s settling after a gesture in Salt Lake City (one idle frame after a turn; 5 of 5 when looped at load 14 to 16, no cause found); Fly's GPU project 51 passed, 2 failed (the night spec's dark airport ground at the threshold on both backends, the dark end's lift: fixed in `556601e`, the spec then 4 of 4). On `556601e` (the same app code): Drive's own JavaScript per frame 1 passed (`pnpm test:perf:drive`, 27 s, load 6 to 8); unit 2,722 passed (36 s, load 11 to 15); Python 720 passed, 5 skipped, 1 xfailed (1.9 min); the build. Focused runs on the way: `nightLook.spec.js` 6 of 6 (42 s), the dusk mirror 20 times and the dusk spec 3 of 3. Not run: the map's software suite and Drive's software suite (the owner runs them at the end); the dark end changes the night goldens there.

**Phase 4, fourth pass (three flaky or wrong things, each to its cause; 26 November 2026).** On `t3/sky-weather-night-4` from `d9845e4`, Apple M4. Each was reproduced by a loop first, one thing changed, and a regression test left.

*T1.4's dusk scrub* (`skyLight.spec.js`, Salt Lake City, 3.05 % against 3 %). T1.4 is not the pinned-against-clock comparison (that is `matchesPinned`, the reference night against the goldens, 10 of 10 passing): it is the change from each frame of a 400-frame scrub to the next. The steepest frame was deterministic (2.86 % at frame 200, the Sun at −5.39°, in 10 of 10 runs of the test; 3.05 % when the frame's async parts landed at another frame, as in the owner's run), the change spread over the whole frame and largest in the sky (frame 199 against 200: 2 codes on average, 20 at most), no lit windows, stars, haze or view tiles standing out. The sky's own luminance before exposure fell 11 to 13 % a frame and then 6 to 7 % within two frames, and the CPU reference did the same at the same Sun: single scattering falls smoothly, the multiple-scattering table (32 texels along the Sun's cosine, linear) made the twilight sky piecewise linear, its rate of fall jumping at each texel centre. The table is now 64 along the Sun (and 256 directions a texel: finer texels showed that 64 undersample a texel with the Sun below the horizon; Bruneton's oracle at −9° then 79 % off, at 256 directions 24.9 %, the converged value, every row above it closer than before). After: 10 of 10, the steepest frame 2.18 % (frame 175). `tests/unit/sky/twilight.test.js` bounds the jumps (5 points; 32 texels give 3.7 to 10.6, 64 give 0.8 to 3.5). T1.4's limit stays 3 %. The step at frame 209 (2.1 %) is the key light moving from the set Sun to the Moon at −6°.

*The stray frame in cameraLimits' idle check* (Salt Lake City, after a turn). 30 repeats on a quiet machine (load 3 to 5) showed none. The frame loop's recorder (`loop.record`, taken from the clouds branch, `c955e5b`) named the kind of caller: a frame drawn from idle in Salt Lake City is followed by an invalidate from `tick` in `src/render/shadows.js`, the far terrain shadow's march, which runs in bands on timers between frames and asks for its frame when done, and was not registered with `loop.pending`, so `settle()` could resolve while a march ran. It is now pending while it runs. `shadows.spec.js` reproduces it on purpose (the Sun moved two hours, settle, 30 frames recorded): 2 of 10 runs drew a frame after `settle()` before, 0 of 10 after. The idle check keeps the recorder, so a frame drawn there names its caller.

*The Bellagio fountain with the lights out.* Its material never read `cityFactor`; at night its light (its own lights) is now times `mix(1, cityFactor, night)`, by day it is left alone, in the app's material (`src/render/materials/fountainMaterial.js`), not the skill's generated `src/fountain.js`. `night.spec.js` checks the show's own light before the tone map at 0 % against 100 %: before 1.93 against 1.93, now 0. `skyline_tool.py check` of the fountain OK; `landmarkChecker.spec.js`'s fountain passes.

**Phase 4, fourth pass, tests** (Apple M4, 26 November 2026). On `eedaa92`: the map's and Drive's GPU projects 229 passed, 1 failed, 2 skipped, no flaky (20.7 min, load 3 to 15): `atmosphereLuts.spec.js`'s "no shader compiled for a new aerosol" on both tries (3 programs: the boot's benchmark switched the level mid-test under load; it boots with `q=high` since `94b1f16`, then 20 of 20); the camera limits' idle test 30 of 30 after the fix (30 of 30 before, on a quiet machine); Fly's GPU project 53 of 53 (5.6 min). T1.4 10 of 10 before (2.86 %) and 10 of 10 after (2.18 %). On `b441a5a`: unit 2,752 passed; Python 720 passed, 5 skipped, 1 xfailed; the build. Not run: `pnpm test:perf:drive` (its timing lock was held by other sessions for over 40 minutes; this pass does not touch Drive's code), and the software suites (the owner runs them at the end).




### Phase 5 — Weather data (about two weeks; can start as soon as phase 1 is merged)

Visible result: the chip shows the real weather; haze, visibility and wind follow it; any date since 1940 can be loaded; presets and sliders override it.

| ID | Task | Size | After | ∥ |
|---|---|---|---|---|
| T5.1 | Schema, presets, overrides, interpolation | M | T0.4 | T5.2 |
| T5.2 | `api/weather.js`, normalizers, cache headers, dev middleware | M | T0.7 | T5.1 |
| T5.3 | Client service, fallback chain, status chip | S | T5.1, T5.2 | T5.4 |
| T5.4 | `derive.js`: aerosols, visibility, cloud layers, storm parameters | M | T5.1; atmosphere coupling needs T3.2 | T5.3 |
| T5.5 | `#sky` weather rows: chip, source, presets, sliders | M | T5.3 | T5.4 |
| T5.6 | Attribution, terms, daily live contract test | S | T5.2 | any |

**T5.1 Schema and state.** *Files:* `src/weather/schema.js`, `presets.js`, `interpolate.js`, `tests/unit/weather/*.test.js`. *Steps:* section 6.4; a hand-written validator (no dependency) that rejects out-of-range or missing fields; presets as complete samples; overrides as a sparse layer; interpolation: linear for scalars, shortest-arc for directions, cross-fade for cloud layers matched by level, step for present-weather codes. *Accept:* every preset validates; interpolation is continuous across hour boundaries; applying then clearing an override returns the data value exactly. *Tests:* validator fuzz; continuity; wind 350° → 10° passes through 0°.

**T5.2 The function.** *Files:* `api/weather.js`, `api/_lib/*.js`, `vite.config.js` (dev middleware), `tests/unit/api/*.test.js`, `tests/fixtures/weather/*`. *Steps:* section 6.3. *Accept:* fixtures normalize to the expected series; a failing upstream yields a partial, labelled result, not an error; cache headers match 6.3; `pnpm dev` serves `/api/weather` without the Vercel CLI; no request parameter reaches an upstream URL unvalidated. *Tests:* normalizers on twelve recorded days (section 8.2); header assertions, a partial response included (short cache, `meta.partial`); upstream-failure matrix with mocked `fetch`. Fixtures are recorded on or after 1 December 2026, once Open-Meteo has retired HRRR and NAM, with the recording date in each file name (decision 11 after review). *Phase 5 recorded the first set on 22 November 2026, before the retirement, on the owner's instruction to record now; they must be recorded again after 1 December (`uv run scripts/fetch_weather_fixtures.py all`, then delete the older files). No test asserts a value only HRRR or NAM provide.*

**T5.3 Client service.** *Files:* `src/weather/service.js`, `src/ui/skyPopover.js` (the weather chip). *Steps:* request the UTC days around the clock; keep an in-memory series; refresh live data every five minutes while the tab is visible; fallback chain function → Open-Meteo direct → preset; `status` for the chip. *Accept:* scrubbing across midnight UTC loads the next day without a visible jump; with the network blocked the app still starts within two seconds on the preset. *Tests:* e2e with request interception for each link of the chain.

**T5.4 Derivations.** *Files:* `src/weather/derive.js`, `scripts/build_aerosol_climatology.py`, `public/data/<city>/aerosol.json`, `tests/unit/weather/derive.test.js`. *Steps:* build the monthly aerosol climatology (section 6.1, finding 2) and check it against the AERONET seasonal means quoted there; section 7.5: optical depth, boundary-layer height and visibility → aerosol coefficients, scale height, Ångström exponent, phase asymmetry; METAR layers and model cloud cover → cloud layers; present weather and convective indices → rain, storm and dust parameters; set the atmosphere uniforms (phase 5 delivers the values as `env.state.medium` and the one function phase 3 calls with its uniforms, `setAtmosphereFromWeather(uniforms, medium)` in `src/weather/medium.js`; the atmosphere itself is phase 3's). *Accept:* optical depth 0.05 with a 2.5 km layer gives a visual range of 150 to 220 km; a METAR of `HZ` with 5 SM gives 8 km ± 25 %; the derived state for each fixture day matches the expected sample. *Tests:* those; property tests that more optical depth never increases visibility.

**T5.5 Weather UI.** *Files:* `src/ui/skyPopover.js`, `index.html`, `src/style.css`. *Steps:* the phase 5 rows of `#sky` (section 4.2); date picker bounded to 1 January 1940 through today plus seven days; override chips. *Accept:* choosing 14 July 1975 loads that day's reanalysis and observations and says which sources answered; every slider has a visible "follow data" state. *Tests:* e2e: load a historical day from fixtures; override and reset.

**T5.6 Compliance.** *Files:* `index.html` (About footer), `README.md` (credits), `tests/live/weatherContract.test.js`, `.github/workflows/live.yml`. *Steps:* attribution strings of section 12.2; the daily job calls the deployed function and the upstreams and validates shapes. *Accept:* credits visible in the app; the job runs daily and opens an issue on failure. *Tests:* the live test (not part of the PR gate).

**Phase 5 outcome (22 November 2026).** Built on one branch on top of phase 1 while phase 2 was being built elsewhere, so it changes nothing that draws: the weather reaches `env.state` (`weather`, `wind`, `visibilityM`, and a new `medium`) and `#sky`, and haze, visibility and clouds reach the picture in phases 3 and 6. One commit per task in the order T5.1, T5.2, T5.4, T5.3, T5.5, T5.6, then fixes. **The pinned app does not change and fetches nothing:** no weather code is in the boot bundle beyond a small loader (`src/weather/index.js`); the weather chunk (`client.js`, 12.4 kB gzipped) loads the first time the clock state needs weather or `#sky` opens, and the pinned looks keep the clear stub. The entry grew 1.1 kB gzipped (244,332 to 245,446 bytes: the loader, the facade's weather path and Vite's dynamic-import helper) and the CSS 0.27 kB; bytes and requests before ready are otherwise unchanged and their budgets were not rewritten (a first build split `src/weather/medium.js` into a third chunk preloaded at boot; the provider now computes `env.state.medium`, which is null until the weather code has loaded). **Data:** the function (`api/weather.js` over `api/_lib/handler.js`) was exercised through the dev middleware, the unit tests and the live upstreams; it has **not been deployed**, so the deployed half of the contract test has never run. Fixtures for the twelve days of 8.2 (Las Vegas), four Salt Lake City days and a live window per city were recorded on 22 November 2026, before Open-Meteo retires HRRR and NAM, and must be recorded again after 1 December (decision 11); no test asserts a value only those models give. The aerosol climatology came out 0.069, 0.110, 0.101 and 0.066 by season for Las Vegas (the figures quoted in 6.1), each within 0.04 of AERONET at Frenchman Flat; Salt Lake City 0.095, 0.183, 0.160, 0.097. Measured: optical depth 0.05 over 2.5 km gives 166 to 178 km of visual range from sea level to 1,300 m; every report below 10 miles in the fixtures (more than 40) is matched within 25 % (exactly, by construction of the medium); opening `#sky` with the weather network blocked showed the preset 191 ms after the click by hand and within 2 s in the test; scrubbing minute by minute from 30 July to 1 August 2025 fetched August ahead and moved the temperature less than 0.05 °C a minute. Weather adds about 6 µs to `env.update()`. **Deviations:** the live window reaches a week ahead (the date picker's limit) and keeps a day of reports; "History" in the source row is "this date in history" with a year field, and "Live" follows the clock into the archive; the sliders sit behind an "Adjust the weather" check; `precip.kind` gains `snow`; `pressureHPa` is at the ground; the medium matches an observed visibility both ways; the browser asks Open-Meteo itself whenever the function is unreachable, not only on a 429; `loop.settle()` does not wait for weather requests (`src/render/` was phase 2's to change). **Found on the way** (corrected in 6.1 and 6.3): the archive now fills recent days itself; Salt Lake City's archive has GHCNh-rebuilt reports from 1940 with no sky; ERA5 has no gusts in its first hours; the NWS API's raw message was empty; aviationweather.gov timed out from this machine twice in a dozen calls. In the tests, blocking weather with a `page.route` slowed every boot by about ten seconds on SwiftShader and pushed a skyState test past its timeout; the test browser now cannot resolve the weather hosts instead. **Tests, at load 17 to 49 from other sessions:** unit 349 passed, 4 skipped; Python 72 passed; the live upstream half 10 passed (the deployed half, 3, skipped); the landmark checker loads `w238255654` and says OK; the full software suite (1.5 h) 104 passed, 3 failed, 1 flaky, 1 skipped, the failures being the skyState regression above (fixed, then passing) and the Las Vegas shadow-scrub test reaching its 15-minute limit, which it reached again alone at load 43 to 49 while Salt Lake City's passed. **Review of the phase (22 November 2026).** Re-run by the reviewing session: unit tests 349 passed and 4 skipped, Python tests 72 passed; through the dev middleware the function answered a live request for Las Vegas and July 1975 for Salt Lake City with the cache headers of 6.3, and refused a path in the city name, a month in 2999 and a repeated parameter with a 400 and `no-store`. A targeted software run (goldens, weather, weather rows, budgets, hooks, buildless) at load about 40 gave 53 passed, 1 flaky and 6 failed, all six the idle count of the scene budget test reading 1: the test slept a fixed second for the staged frame, which a software frame outlasts on a loaded machine. It now waits for `loop.settle()`, and the scene test has a five-minute limit; after that all ten scenes passed. Fixed in review: the pause icon was invisible while the clock played (a phase 1 rule set `stroke: none` on a stroked icon). Left for a later pass: with the clock on a past date the `Live` tab stays selected while the source line reads `History`. The full software suite has not been run on the final commit of this branch; it runs on the merge with phase 2.

### Phase 6 — Clouds (about three weeks)

Visible result: cumulus, cirrus and overcast that match the observation, sunlit by day, orange underneath at night, casting shadows, seen from below, from above and from inside.

| ID | Task | Size | After | ∥ |
|---|---|---|---|---|
| T6.1 | Cloud field: layers, maps, storm cells, advection, CPU queries | M | T5.4 | T6.2 |
| T6.2 | Low renderer (shells), cirrus, cloud shadow map, overcast lighting | M | T6.1, T3.5 | T6.3 |
| T6.3 | High renderer (slabs) | M | T6.2 | T6.4 |
| T6.4 | Ultra renderer (volumetric) | L | T6.2 | T6.3 |
| T6.5 | Night lighting: Moon and the city from below | S | T6.2, T4.6 | T6.3, T6.4 |
| T6.6 | From above and through: spherical decks to the horizon, in-cloud | M | T6.3 | T6.4 |
| T6.7 | Light shafts (Ultra) | M | T6.4, T3.4 | T6.6 |
| T6.8 | Cloud validation scenes and photo board | S | T6.3 | any |

**T6.1 Cloud field.** *Files:* `src/weather/cloudField.js`, `tests/unit/weather/cloudField.test.js`. *Steps:* 7.9: up to four layers, each a spherical shell (base and top above the planet sphere), genus profile, coverage, density, wind; two tileable 512² weather maps generated from the seed and remapped by coverage; storm cells as an explicit deterministic list (position, radius, top, age, rain core) from `seed` and time, drifting with the 700 hPa wind; displacement = the integral of wind over the weather series, tabulated, so scrubbing is exact; `densityAt(pos)` and `coverAbove(pos)` on the CPU. *Accept:* realized sky cover measured on the map equals the requested cover within 0.05; the same `(seed, time)` gives the same field after any scrub path. *Tests:* cover; determinism; continuity across an hourly boundary.

**T6.2 Low renderer and shared pieces.** *Files:* `src/weather/clouds/shells.js`, `shadowMap.js`, `src/sky/atmosphere/skyViewLut.js` (cloudy variant), `src/sky/lighting.js`. *Steps:* per layer, intersect the view ray with the shell's mid-surface, evaluate coverage and an analytic thickness, shade with Beer–Lambert, a two-lobe phase function and sky ambient; cirrus as a streaked thin shell; cloud shadow map (optical depth along the key light, 1024² over 80 km, plus a coarse outer ring); the "cloudy sky-view LUT" used for ambient light and reflections, so an overcast sky lights the ground like an overcast sky; direct light multiplied by cloud transmittance, which removes hard shadows under overcast. *Accept:* overcast preset at noon: horizontal illuminance 5 to 25 klx and no visible Sun disc; broken cumulus: moving shadow patches on the valley whose area fraction equals cover within 0.1; under 1.5 ms on Low. *Tests:* illuminance and shadow-fraction probes; frame time.

**T6.3 High renderer.** *Files:* `src/weather/clouds/slabs.js`. *Steps:* each layer as a slab between two shells; up to eight steps through the 2D field with a vertical profile; light from a 2D sun-optical-depth map of the layer; relief and self-shadowing without 3D textures; half resolution with depth-aware upsampling. *Accept:* cumulus have lit tops and dark bases; from above, a deck shows relief; under 2.2 ms on High. *Tests:* golden frames from below, the side and above; frame time.

**T6.4 Ultra renderer.** *Files:* `src/weather/clouds/volumetric.js`, `noise.js`. *Steps:* 7.9: Perlin–Worley base and Worley detail noise generated on the GPU in slices; ray-march between the layer shells with long steps in clear air and short steps inside cloud; cone light samples plus the cloud shadow map for distant shadowing; Beer–Lambert, a two-lobe Henyey–Greenstein phase function and an octave approximation of multiple scattering; aerial perspective from the froxel volume at front, mean and back depth; half resolution, one sixteenth of pixels re-marched per frame with reprojection, resolved by TRAA. *Accept:* cumulus read as volumes with soft, detailed edges at 2 km and at 40 km; no visible noise crawl with the clock paused after `settle()`; under 3.5 ms on Ultra at 2560 × 1440. *Tests:* golden frames; a temporal-stability metric (mean absolute difference between two settled frames under 0.5 %); frame time.

**T6.5 Night clouds.** *Files:* all three renderers, `skyglow.js`. *Steps:* a term for light arriving from below: the fluence volume sampled at the sample point, attenuated by the cloud between the sample and the base, tinted with the city's lamp colour; moonlight through the ordinary key-light path. *Accept:* overcast at 2 km over the Strip at night: the base is brightest above the Strip and falls off toward the suburbs; zenith luminance under that overcast is 5 to 20 times the clear-sky value at the same place (section 8.2); at `lights: 0` the base is dark. *Tests:* probes above the Strip and 15 km away; the overcast/clear ratio; lights-out.

**T6.6 From above and through.** *Files:* renderers, `cloudField.js`. *Steps:* beyond the detailed domain (100 km) fade to a single-sample far shell out to the horizon, so a deck seen from 10,668 m reaches the 398 km horizon; inside a layer, fog with the local density (which is what the inside of a cloud looks like) and a smooth transition over the last 200 m; `env.at(pos).inCloud` and `cloudDensity` for the flight plan. *Accept:* a flight-altitude golden frame shows a continuous deck to the horizon with correct curvature; descending through a 500 m layer goes clear → white-out → clear with no popping. *Tests:* golden frames at 10,668 m; a scripted descent sampling luminance variance.

**T6.7 Light shafts.** *Files:* `froxels.js`, `src/render/pipeline.js`. *Steps:* the froxel march multiplies the Sun's in-scattering by cloud and far-terrain shadow (crepuscular rays through broken cloud and mountain shadows in haze), on a 64³ volume; `GodraysNode` at half resolution for shafts between towers in dusty air. *Accept:* with broken cumulus, a low Sun and optical depth 0.3, rays are visible and radiate from the Sun; with a clear sky and optical depth 0.05 nothing is visible. *Tests:* a contrast probe across a ray in the first scene; none in the second.

**T6.8 Validation.** *Files:* `tests/e2e/clouds.spec.js`, `tests/reference/photos/clouds/`. *Steps:* pinned scenes per genus and per preset; photo board (section 8.4). *Accept:* section 8.2 cloud rows. *Tests:* the spec.

### Phase 7 — Rain, wet surfaces, storms (about three weeks)

Visible result: rain shafts and virga under cells, streaks at the camera, the Strip mirrored in wet asphalt, lightning that lights the clouds and the city, a dust wall rolling up the valley.

| ID | Task | Size | After | ∥ |
|---|---|---|---|---|
| T7.1 | Precipitation field; rain shafts and virga | M | T6.1, T3.4 | T7.3 |
| T7.2 | Rain at the camera: particles, screen layers, shelter, illuminators | M | T7.1 | T7.3, T7.5 |
| T7.3 | Wetness state and `wetLayer()` | M | T5.1, T2.2 | T7.1 |
| T7.4 | Wet reflections | M | T7.3, T2.4 | T7.5 |
| T7.5 | Lightning: schedule, bolts, flash light, safety cap | M | T6.1 | T7.2, T7.4 |
| T7.6 | Dust wall | M | T6.2, T3.4 | T7.5 |
| T7.7 | Monsoon sequence and archive case days | S | T7.1–T7.6 | |
| T7.8 | Storm validation | S | T7.7 | |

**T7.1 Precipitation field.** *Files:* `src/weather/precipitation.js`, `froxels.js`. *Steps:* stratiform rain uniform under the precipitating layer; convective rain confined to cell cores; a rain medium below cloud base in the froxel and cloud marches (extinction from rain rate, streaked by noise aligned with the fall vector); virga: the shaft fades out above the ground when the sub-cloud air is dry (large dew-point depression), with the fade height from the weather sample; `env.at(pos).rainRateMmH`. *Accept:* a cell 15 km away shows a grey shaft that reaches the ground; the virga preset shows shafts ending in mid-air, orange when the Sun is low; visibility inside moderate rain follows the rate (section 8.2). *Tests:* probes through and beside a shaft; visibility in rain.

**T7.2 Rain at the camera.** *Files:* `precipitation.js`, `tests/e2e/rain.spec.js`. *Steps:* High and Ultra: instanced streak quads in a box that wraps around the camera; velocity = terminal fall speed plus wind minus camera velocity, so a moving car sees slanted rain; streak length = speed × 1/60 s; lit by ambient, by `artificialLight` at the camera, by the lightning flash, and by up to four spot illuminators; nothing drawn inside the shelter box. Low: three scrolling streak layers tested against scene depth. *Accept:* fall speed 6 to 9 m/s by measurement of streak length; rain density scales with rate; no streak inside the shelter; streaks brighten under a street light at night. *Tests:* streak-length measurement; shelter; an illuminator probe.

**T7.3 Wetness.** *Files:* `src/weather/wetness.js`, `src/render/materials/surfaceLayers.js`, terrain and building materials, `tests/unit/weather/wetness.test.js`. *Steps:* 7.11: film and puddle levels as a closed-form function of the precipitation history in the series (so scrubbing is exact), with drying rates from temperature, humidity, wind and sunlight; `wetLayer()`: darker albedo by porosity, lower roughness, water's normal-incidence reflectance, flat normals in puddles, a noise-based puddle mask by default; material response estimated from the aerial photo (grey and unsaturated = paving, glossy when wet; tan = soil, darkens, stays matt). *Accept:* ten minutes of 5 mm/h rain saturates the film; in July afternoon conditions the film is gone 15 to 30 minutes after rain stops and puddles outlast it; dry asphalt reflects under 10 % at 80° incidence and wet asphalt over 30 %. *Tests:* unit tests of the state function on synthetic histories; reflectance probes.

**T7.4 Reflections.** *Files:* `src/render/reflections.js`, `pipeline.js`. *Steps:* High and Ultra: `SSRNode` at half resolution with `reflectNonMetals`, restricted to wet, near-horizontal pixels, normals reconstructed from depth and roughness from `wetness()` so no extra scene target is needed on High; fallback to `skyReflection` where the ray leaves the screen. Low: the sky reflection plus a vertically mirrored, vertically blurred copy of the bloom buffer below the horizon line, which reads as streaked sign reflections at grazing angles. *Accept:* at night on a wet Strip, the signs appear as vertical streaks on the road; turning wetness to 0 removes them; under 1.2 ms. *Tests:* a probe on the road below a sign, wet against dry (ratio over 5); frame time.

**T7.5 Lightning.** *Files:* `src/weather/lightning.js`, `tests/unit/weather/lightning.test.js`. *Steps:* 7.10: strike times and places from the counter-based RNG and the storm cells, so `strikesBetween()` is exact and scrub-safe; in-cloud flashes light the cloud from inside; cloud-to-ground flashes add a branching bolt (generated on the CPU from the seed, drawn as bright ribbons for the strokes' duration) and a point light on the scene and on the froxel volume; the multi-stroke flicker envelope; the cap of three flashes per second and the bounded luminance step; reduced-motion glow. *Accept:* the measured flash rate equals the requested rate within 10 % over ten minutes; no ten-frame window exceeds the cap; a strike 5 km away at night lights the mountains for under half a second and the exposure recovers in under two. *Tests:* schedule statistics; the cap, by scanning frame luminance; determinism of bolt geometry.

**T7.6 Dust wall.** *Files:* `src/weather/dust.js`, cloud renderers, `froxels.js`. *Steps:* 7.10: a moving front (arc or line) with a height profile, a steep leading edge and a long tail, lobed by rolling noise; rendered as a dust medium in the volumetric pass on Ultra and as froxel density on High and Low; inside it, extinction from the weather sample, a dim orange Sun, gusts; `env.at(pos).dustExtinctionPerM`. *Accept:* the haboob preset shows a wall approaching at the configured speed, about a kilometre tall; visibility inside matches the configured value within 30 %; it casts a shadow. *Tests:* front position over time; visibility inside; a shadow probe.

**T7.7 Monsoon sequence.** *Files:* `src/weather/presets.js`, `tests/reference/case_days.json`. *Steps:* a 40-minute scripted preset: towering cumulus, distant lightning, outflow dust, heavy rain, clearing with virga at sunset; archive days stored as fixtures: 24 July 2003 (`TSRA BLDU`, visibility a quarter mile), 8 September 2022 (`BLDU`, 1.25 miles), 1 July 2025 (a Dust Storm Warning for the valley), and one more thunderstorm day chosen from the Iowa archive. *Accept:* the preset plays through without a discontinuity; on each case day the model's thunderstorm begin and end times are within ten minutes of the METAR remarks. *Tests:* continuity; case-day timing.

**T7.8 Storm validation.** *Files:* `tests/e2e/storm.spec.js`, photo board. *Accept:* section 8.2 storm rows. *Tests:* the spec.

### Phase 8 — Stretch and hardening

| ID | Task | Size | After |
|---|---|---|---|
| T8.1 | Eclipses: the Sun dims by the uncovered fraction and shows the Moon's bite (14 October 2023, 82 %; 21 August 2017, 71 %); the Moon reddens in the Earth's umbra (14 March 2025) | M | T3.3 |
| T8.2 | Salt Lake City: run the three sky pipelines for `slc` (night-lights tiles span two rows and two columns there), confirm nothing reads a Las Vegas constant | S | phase 5 |
| T8.3 | Texture compression for ground imagery (recommendation in section 9.2), if no other plan has done it | M | phase 2 |
| T8.4 | Star and planet labels; "what am I looking at" on hover | S | T4.1 |

**T8.1 Eclipses.** *(Done 26 November 2026: decision 64.)* *Files:* `src/sky/ephemeris.js`, `sun.js`, `moon.js`, `tests/unit/sky/eclipse.test.js`. *Steps:* `eclipsedFraction` from the overlap of the two discs (already drawn at true size and position), multiplying the Sun's illuminance; for the Moon, a per-pixel umbra and penumbra factor from angular distance to the anti-solar point, with a red tint; timings checked with `SearchLocalSolarEclipse` and `SearchLunarEclipse`. *Accept:* the 8.2 eclipse row; at 16:26 UTC on 14 October 2023 the ground illuminance is 18 % ± 3 of its uneclipsed value and the Sun shows the Moon's bite on the correct side. *Tests:* unit tests of the overlap function at 0, 0.5 and 1; an e2e probe at the 2023 maximum.

**T8.2 Salt Lake City.** *Files:* `public/data/slc/*`. *Steps:* run `build_nightlights.py`, `build_aerosol_climatology.py` and `calibrate_skyglow.py` for `slc`. Salt Lake City is already a first-class city (decision 13 after review): its `cities.json` fields arrived in T0.7 and every suite covers it from phase 0. *Accept:* the sky data and calibration report for `slc` exist and pass their tests. *Tests:* the calibration report test for `slc`.

**T8.3 Ground-texture compression** and **T8.4 Labels** are described by their table rows; each gets a short plan of its own when scheduled.

**Hardening list (kept by the orchestrating session; each item is an observation, not yet a diagnosis).**

**Open before the pull request, as of 26 November 2026 (sky branch `d9845e4`: phases 0 to 4 with the night's three passes, the eclipses; phase 6's clouds branch about to land, phase 7 in work).** The user's instruction: every suite passes before the pull request, and a flaky test has its cause found and fixed.
- *Closed since the last list:* the speed gate (decision 63: per backend and level; measured inside it), the night's dark end (decision 66, M2 by default; decisions 68 and 69), the extra one-triangle pass in one plain frame of thirty (decision 62: the sky glow's key moved by day).
- *Budgets:* recorded on the GPU at `d89ad75`, keyed by renderer, and passing unchanged at `d9845e4` (14 of 14). The software renderer's scene budgets, every golden (the map's, Drive's) and the full software suites wait for one pass at the end. `lv-aerial-night` read one geometry and one program more about once in thirty runs before decision 65 (the night's data come with the night); not seen since, not yet counted over thirty runs.
- *Flaky, with the night delegate (branch `t3/sky-weather-night-4`):* `skyLight.spec.js` T1.4, Salt Lake City's dusk scrub, at 3.05 % against 3 % (two pictures of one state should differ by far less: the difference itself is the finding); `cameraLimits.spec.js`, Salt Lake City, one stray frame in the idle check (seen twice, never on purpose). Also the Bellagio fountain still lit with the city's lights at 0 %.
- *The software renderer (the atmosphere delegate, branch `t3/sky-weather-software`):* the Sun's and the Moon's discs were not drawn on SwiftShader (its `acos` near 1; now found by chords), the sky kept under the half-float limit; the suites are being run in chunks under the lock.
- *Provisional until the real VIIRS tiles:* everything resting on the night-lights grid (needs the user's Earthdata token).
- *Not met and moved to phase 8:* light shafts (T6.7).
- *The machine:* three delegates and their browsers overload it. One long job at a time, by a lock in the orchestrator's scratch folder (`timing/take.sh <name> [suite]`, `release.sh`, `busy.sh`): timing holds wait for a load under 8, runs over five minutes take it as `suite`, the last holder waits five minutes before retaking. Nothing on SwiftShader for more than a few minutes without asking. Measurements taken under load before this (25 November) are not comparable with those after: the join's `perf:ab` read 0.96 under load and 1.18 on a quiet machine.

- *Intermittent, 25 November 2026:* `tests/e2e/shadows.spec.js` "the Strat's shadow tip, 21 June 17:00" counted no darkened pixels once on `gpu-functional` (two workers, load 20 to 40) and passed on the retry; alone it passed 8 of 8 with identical numbers. Ruled out: `window.__skyline.capture()` returning a black picture (0 of 840 captures on the WebGPU backend, alone and with two browsers at once, and 0 of 120 on WebGL2). Not ruled out: a cascade redraw that had not happened when the first picture was taken.
- *Intermittent, 25 November 2026:* `tests/e2e/cameraLimits.spec.js` "tilting to the limit, mountain" in Las Vegas at 30 km, bearing 270: the camera stood 5 cm under its 300 m clearance once (the test allows 1 cm); passed when repeated. Either the limiter's two lifts leave a second-order remainder when a lift changes the distance, or the tolerance should scale with the distance. A unit test over random terrain would settle which. *That test now exists and rules the first out* (`tests/unit/interaction/cameraLimits.relief.test.js`, three's own OrbitControls, 900 random spots on smooth analytic ground with slopes to 1 in 1, eight drags down each at 300 m, 3 km and the 30 km zoom limit): the camera is never under its clearance, the nearest it comes is 2 mm above the line. Not reproduced, so not fixed. What the app has and that ground lacks, to look at next in the browser: the seam between the fine and the coarse height grids (the failing camera stood 30 km west of the Spring Mountains' flank, outside the fine grid), the pivot's smoothed ground against the drawn ground, and whether the test's own ground sampler is the limiter's.
- *The atmosphere delegate's report, not reproduced by the orchestrator:* a page screenshot was needed in place of `capture()` in `tests/e2e/dusk.spec.js` because `capture()` "came back black" on the WebGPU backend in its first version of that test.
- *The atmosphere delegate's full GPU run, 25 November 2026, not yet looked at by the orchestrator:* the landmark checker's Strat test failed 3 of 5 on the base as well as on its branch; one Drive step ("a restored Sphere reappearing") failed once and then passed 4 of 4 alone; Camera mode's seek back to a light level it has metered lands 0.8 to 1.2 EV off on the GPU (`tests/e2e/exposure.spec.js`, its notes are with decision 24).
- *The clouds delegate's report, 25 November 2026, a second sighting of the item above:* "headless Chromium sometimes never shows the WebGPU canvas for a whole session, on the base too". Two delegates have now seen a blank WebGPU picture that the orchestrator's 840 captures did not; the difference to look at first is the session (a whole browser session blank, not one capture), so a reproduction should start many fresh browsers, not many captures in one.
- *Explained, 25 November 2026 (the two blank-picture items above):* reproduced by the orchestrator in a browser at a load of 34 with the joined phase 3 build before Fly's merge (`bbb5228`): quality `low`, `renderer.samples` 2, WebGPU backend, three frames drawn, a blank canvas and no console error; `quality.set('high')` (4 samples) drew the picture at once. WebGPU has 1 or 4 samples only, so Low's 2 draws nothing, and the fill-rate benchmark picks Low when the machine is busy: that is why it came with the load, lasted the whole session, and never showed in 840 captures on a quiet machine. Fixed on the sky branch by Fly's merge (`tests/e2e/flight/blank.gpu.spec.js`, "webgpu: Low from the first frame draws the map and Fly") and again on the clouds branch (`tests/e2e/lowWebgpu.spec.js`); one of the two tests goes when the branches meet.
- *Fixed, 25 November 2026: the view tiles took the main view's shadows.* Found through `tests/e2e/flight/orbit.spec.js` ("map before and after an orbit": 0.102 % of the pixels against 0.1 %, the same 1,049 pixels in 4 runs of 4, all in the three tiles and a few on far ridges). The cascades follow the camera, and the tiles were drawn from their own viewpoints with whatever maps the main camera had last fitted: no shadows, or a band of the main view's, depending on what the visitor had done before (5.5 to 7.4 % of each tile's pixels with the main camera elsewhere, both backends). Now each tile's draw fits the cascades to its viewpoint and the main view's are fitted again in the same frame (`shadows.fitNow`, `src/city/views.js`); with the shows frozen the tiles are identical wherever the main camera stands. Three things that follow from it:
  - three draws a shadow map once per camera per animation frame (`ShadowNode.updateBefore`, a private `_cameraFrameId` in 0.187), and the tiles and the main view share a frame and a camera, so `fitNow` clears that entry; without it the main view kept the first tile's maps and lost its shadows (4.7 % of the picture). `tests/e2e/shadows.spec.js` "the view tiles…" fails if an upgrade of three moves the field.
  - the frame that draws the tiles costs 5 to 10 ms more on the WebGL2 backend and 10 to 40 ms more on WebGPU (35 to 45 ms before). So after an edit the tiles are drawn 400 ms later (`views.refreshSoon`), as after a seek, and not in the frame that answers the click; a run of edits draws them once.
  - `loop.settle()` now waits for a tile redraw that is still on its timer (`loop.pending`): a test that settled after a seek and then counted frames or took a picture raced that timer (the attractions frame count earlier, and on 25 November Eye mode's "a move draws one frame", 4 for 3, and `skyLight` T1.3 against its golden, 3 % for 1 %; both passed on a retry).
- *Fixed, 25 November 2026: `tests/e2e/flight/enter-exit.spec.js` on a busy machine.* The governor lowered the render scale to 0.9 during the flight and the idle map never draws the ten fast frames that raise it, so "the map is as it was" saw 14.8 % of the pixels changed (2 runs of 4 at a load of 21 to 25, `renderScale` 0.9 in both). The test now chooses its level as `orbit.spec.js` does (8 of 8 after). Not looked at: whether a map that comes back from a flight at 0.9 should recover on its own; `farplane.gpu`, `links`, `seat`, `whatif` and `window.gpu` also compare pictures without choosing the level and have not failed.
- *The disk filled on 25 November 2026* (under 2 GB free of 460, with about 18 GB of swap from three plan threads' browser runs) and stopped the phase 3 join part-way. Nothing committed was damaged. Delegates now check free space before a step that writes more than 100 MB and keep no spare builds; a run that fails with odd file errors on this machine should check `df` first.
- `tests/unit/roadnet/interchange.test.js` "within the worker budget" and `tests/unit/drive/env.test.js` "timeOfSunElevation" are wall-clock tests of Drive mode: they fail when the machine is loaded (load above about 30) and pass alone.

**Future extensions, not planned:** winter (snow on the Spring Mountains, inversion haze, which the boundary-layer coupling in 7.5 already half-models); halos and sundogs in cirrostratus; rainbows; aurora; satellite cloud maps.

---

## 11. Contracts for the drive and flight plans

These are the only things the other two plans may import: `src/env/`, `src/sim/`, `src/core/`, `src/render/quality.js`, `src/render/shadows.js`, the `Pipeline` stages, and the types in `src/contracts.d.ts`. Everything else under `sky/`, `weather/` and `render/` is private and may change without notice. `contracts.d.ts` exports `CONTRACT_VERSION`; a breaking change bumps it and is announced in `docs/plans/`.

### 11.1 When each contract becomes real

Every interface below exists from the end of **phase 1**. Before its real implementation lands it returns the stub in the right-hand column, so dependent code runs from day one.

| Contract | Real after | Stub until then |
|---|---|---|
| `SimClock`, `Timeline`, transport bar | Phase 1 | — |
| `env.state.sun / moon / key` directions and altitudes | Phase 1 | — |
| `Quality`, `FrameLoop`, `Pipeline.addStage`, `env.nodes.exposure`, `emissive()`, `pointSource()` | Phase 2 | exposure = 1; `emissive()` multiplies by a day/night constant |
| Illuminance, colours, `ambient()`, `skyReflection()`, `aerialPerspective()`, `Shadows` | Phase 3 | today's hand-tuned light values; `aerialPerspective()` returns the old exponential fog |
| `lights` registry, `nightlights`, `cityFactor`, `switchOn`, `artificialLight()`, sky brightness fields | Phase 4 | `cityFactor` = 1; `nightlights.radiance()` = 0; `artificialLight()` = 0 |
| `weather`, `wind`, `visibilityM`, `env.at()` | Phase 5 | clear preset, calm |
| `cloudShadow()`, `env.at().cloudDensity / inCloud` | Phase 6 | 1, 0, false |
| `rain`, `wetness`, `wetLayer()`, `lightning`, `precipitation.*`, dust | Phase 7 | dry, no strikes; `wetLayer()` returns its input |

### 11.2 The clock

```ts
interface SimClock {
  readonly timeMs: number;      // UTC epoch milliseconds. The only time base in the app.
  readonly rate: number;        // simulation seconds per wall second. 1 = real time. May be negative.
  readonly playing: boolean;
  readonly live: boolean;       // following the wall clock
  readonly zone: string;        // IANA zone of the city, from cities.json `tz` ('America/Los_Angeles')
  set(timeMs: number): void;    // jump; leaves live mode; emits 'seek'
  setLocal(p: { year: number; month: number; day: number; hour: number; minute: number; second?: number }): void;
  setTimeOfDay(hour: number, minute?: number): void;       // keeps the local date
  play(): void;  pause(): void;  setRate(rate: number): void;  goLive(): void;
  local(timeMs?: number): { year: number; month: number; day: number; hour: number; minute: number; second: number;
                            weekday: number; zoneAbbr: string; offsetMin: number };
  format(timeMs?: number, style?: 'time' | 'date' | 'full'): string;
  on(type: 'tick' | 'seek' | 'rate' | 'state', fn: (e: { clock: SimClock; simMs: number; dtSimMs: number }) => void): () => void;
  step(dtSimMs: number): void;  // tests: advance by an exact amount with no wall clock involved
}
```

Guarantees:

- `timeMs` changes only inside frame step 0 (`advance`) or through `set*`, `goLive` and `step`. Reading it anywhere later in the frame gives one consistent value.
- `tick` fires once per rendered frame while playing. `seek` fires for every `set*` call and for any single-frame change larger than two simulated seconds; subsystems treat `seek` as "recompute, do not integrate".
- Zone conversion uses `Intl.DateTimeFormat` with the city's zone, so historical daylight-saving rules apply. An ambiguous local time (autumn) resolves to the first occurrence; a non-existent one (spring) rolls forward.
- Range: the sky works for any date astronomy-engine supports; data-driven weather exists from 1 January 1940 to seven days ahead. Outside that range the weather source falls back to the month's preset and the chip says so.

### 11.3 Journeys

A journey is a path with a duration. Its progress is **a pure function of the clock**:

`progressS = clamp((clock.timeMs − startMs) / 1000, 0, durationS)`

```ts
interface Journey {
  id: string;  label: string;
  durationS: number;                    // seconds of real travel along the path
  recordedStartMs?: number;             // the real start of a recorded track (ADS-B); absent for a computed drive
  markers?: { progressS: number; label: string }[];
  onProgress?(progressS: number, info: { seek: boolean; dtS: number }): void;  // place the camera and the vehicle here, or read the clock yourself
  rebase?(startMs: number): void;       // called when the departure moves, for a journey that keeps its own time mapping
  atEnd?: 'pause' | 'hold' | 'loop';    // default 'pause'
}
interface JourneyHandle {
  readonly progressS: number;  readonly startMs: number;
  seek(progressS: number): void;        // clock.set(startMs + progressS * 1000)
  setStart(startMs: number): void;      // keep the position on the path, move the sky
  setTimeOfDay(hour: number, minute?: number): void;   // setStart so that the present moment has that local time
  useRecordedStart(): void;
  end(): void;
}
interface Timeline {
  begin(j: Journey, o?: { startMs?: number; coupling?: 'clock' | 'frozen-sky' }): JourneyHandle;
  readonly active: JourneyHandle | null;
  on(type: 'begin' | 'end', fn: (h: JourneyHandle) => void): () => void;
}
interface Transport {
  attachJourney(j: Journey | null): JourneyHandle | null;   // the same as timeline.begin(j) and handle.end()
  readonly slotAbove: HTMLElement;      // where a mode mounts its own bar, directly above the transport
}
```

How the two questions in the brief are answered:

- **Scrubbing a journey moves the clock.** The journey scrubber calls `handle.seek()`, which is `clock.set()`. A 35-minute drive that spans sunset therefore shows the Sun going down as the user scrubs through it, and scrubbing the day bar instead moves the car. There is one timeline, shown two ways.
- **Choosing the time of day re-anchors the journey.** "Depart at" calls `handle.setStart()` or `setTimeOfDay()`. Progress along the path is kept; `startMs` moves; the clock jumps to `startMs + progressS · 1000`. For a recorded flight the default `startMs` is `recordedStartMs`, so the real arrival is ridden under the real sky and that day's archived weather; any other departure time is one control away.
- **`coupling: 'frozen-sky'`** is the one exception: the clock is held and progress advances from wall time. It exists for photography-style looks and for tests.

Guarantees: `onProgress` is called at frame step 10, before any mode or environment update, on every frame in which the clock moved; with `seek: true` after a jump. Before `startMs` it receives 0; after the end it follows `atEnd`. Only one journey is active at a time.

### 11.4 The environment snapshot

```ts
interface Environment {
  readonly state: EnvState;             // rebuilt at frame step 40; treat as read-only
  readonly nodes: EnvNodes;             // 11.5
  readonly lights: LightRegistry;       // section 5.4; register emitters so they feed sky glow and obey hide, move and lights-out
  readonly nightlights: NightLights;    // 11.7
  readonly ephemeris: { at(timeMs: number): CelestialState;             // any instant, not only now
                        timeOfSunAltitude(altDeg: number, dayMs: number, which: 'rising' | 'setting'): number | null };
  readonly exposure: { setMeteringMask(mask: Texture | null): void };   // meter through the windscreen, not the dashboard
  at(posWorld: Vector3): LocalEnv;      // CPU query anywhere in the world, valid after step 40
  lightAt(posWorld: Vector3): { sunLux: number; sunColor: Color; moonLux: number; moonColor: Color; ambientLux: number };
  lightning: { strikesBetween(t0Ms: number, t1Ms: number): Strike[];        // deterministic; safe to call ahead of time
               on(type: 'strike', fn: (s: Strike) => void): () => void };
  precipitation: { setShelter(v: { matrixWorld: Matrix4; halfSize: Vector3 } | null): void;   // no rain drawn inside this box (car, cabin)
                   setIlluminators(spots: { position: Vector3; direction: Vector3; coneDeg: number; candela: number; color: Color }[]): void };  // up to 4; lights rain in headlights
  freeze(o: { time?: string | number; weather?: string | WeatherSample; seed?: number; ev100?: number;
              lights?: number; sunAzAlt?: [number, number] }): void;       // pin anything for tests and screenshots
  unfreeze(): void;
  on(type: 'weather' | 'lights' | 'quality', fn: () => void): () => void;
}

interface EnvState {
  timeMs: number;  seed: number;
  sun: LightBody;
  moon: LightBody & { phaseFraction: number };
  key: { body: 'sun' | 'moon' | 'none'; dir: Vector3; illuminanceLux: number; color: Color };   // the light that casts shadows
  sky: { ambientLux: number; horizontalLux: number; zenithCdM2: number; magArcsec2: number; bortle: number; limitingMag: number;
         phase: 'day' | 'civil' | 'nautical' | 'astronomical' | 'night' };
  exposure: { ev100: number; scale: number };   // scale converts cd/m2 to HDR-buffer units
  lights: { cityFactor: number;                 // the lights-out slider, 0..1
            windows: number; street: number; signs: number };   // 0..1 switch-on state from dusk and hour of night
  weather: WeatherSample;                       // section 6.4; interpolated, overrides applied
  medium: AtmosphereMedium | null;              // section 7.5 from the weather (src/weather/medium.js); null until the weather code has loaded
  wind: Vector3;                                // m/s at 10 m, world axes
  visibilityM: number;                          // meteorological range at the camera
  rain: { rateMmH: number; fallSpeedMs: number; streakM: number };   // at the camera
  wetness: { film: number; puddles: number };   // 0..1 at the camera
  lightning: { flash: number; last: Strike | null };                 // flash = current 0..1 envelope of the brightest active flash
}
interface LightBody { dir: Vector3; azDeg: number; altDeg: number; illuminanceLux: number; color: Color;
                      angularRadiusRad: number; aboveHorizon: boolean }
interface LocalEnv { rainRateMmH: number; wetness: { film: number; puddles: number }; cloudDensity: number; inCloud: boolean;
                     dustExtinctionPerM: number; visibilityM: number; artificialLux: number;
                     tempC: number; wind: Vector3 }   // air temperature and wind at that position's height, not at 10 m
interface Strike { timeMs: number; position: Vector3; kind: 'cloud-ground' | 'in-cloud'; peakCandela: number;
                   strokeOffsetsMs: number[] }
```

Conventions:

- Directions are unit vectors **toward** the body, in world axes (+x east, +y up, −z north), apparent (refraction included). `azDeg` is clockwise from north.
- `illuminanceLux` is on a surface facing the body, at the camera, after the atmosphere and after cloud cover averaged over the Sun's disc. `color` is linear sRGB with luminance 1. `sky.ambientLux` is the diffuse light from the sky on a horizontal surface; `sky.horizontalLux` adds the direct Sun or Moon, and is what a lamp's photocell or a dimming screen should follow.
- `env.at()` is where the drive plan reads rain for the windscreen and spray, and where the flight plan reads `inCloud` and `cloudDensity` for window streaks and white-out. A thunder cue is `strike.position.distanceTo(camera) / 343` seconds after `strike.timeMs`.

### 11.5 Shader nodes

```ts
interface EnvNodes {
  exposure: Node;                                       // float
  cityFactor: Node;                                     // float, the lights-out slider
  switchOn: { windows: Node; street: Node; signs: Node };
  emissive(cdM2: Node | number, o?: { artificial?: boolean }): Node;      // cd/m2 -> HDR units; x cityFactor when artificial
  pointSource(candela: Node | number, o?: { artificial?: boolean; minPixels?: number }): { color: Node; sizePx: Node };
  keyLightDir: Node;
  keyLight(posWorld: Node): Node;                       // vec3 illuminance x colour at that point; terrain and cloud shadow included
  ambient(normalWorld: Node, posWorld?: Node): Node;    // vec3 irradiance: sky (natural and artificial) plus ground bounce
  skyReflection(dirWorld: Node, roughness?: Node): Node;   // vec3 luminance of sky and clouds, for glass, paint and water
  artificialLight(posWorld: Node): Node;                // vec3 lux arriving from the city (lights an aircraft belly, a cabin ceiling)
  aerialPerspective(posWorld: Node): Node;              // vec4: rgb in-scattered luminance, a transmittance
  transmittance(posWorld: Node): Node;                  // vec3 from the camera to that point; for sprites, which have no depth
  cloudShadow(posWorld: Node): Node;                    // float 0..1
  terrainShadow(posWorld: Node): Node;                  // float 0..1: the far terrain shadow of the key light (T3.6); 1 until then
  wetness(posWorld: Node): Node;                        // vec2: film, puddles
  wetLayer(s: SurfaceNodes, o?: { porosity?: Node; puddleMask?: Node }): SurfaceNodes;
  applyWetSurface(material: NodeMaterial, o: { porosity: number; puddleMask?: Node }): void;   // wetLayer() wired into a standard node material
}
interface SurfaceNodes { albedo: Node; roughness: Node; normal: Node; f0: Node }
```

Rules:

1. **Light is authored in physical units.** Surfaces that glow call `emissive(cd/m²)`. Lamps smaller than a pixel (street lights from the air, distant headlights) call `pointSource(candela)`, which returns a sprite colour and size that conserve flux; it is the same code that draws stars. Nothing multiplies by a hand-picked brightness.
2. **Every artificial light passes `artificial: true`**, which applies `cityFactor`. That is what makes the lights-out slider and the honest readout cover the other plans' lights too.
3. **Opaque geometry needs no atmosphere code.** Aerial perspective is applied after the scene pass from depth. Only things drawn after that composite (droplets on glass, particles, light sprites, cockpit glass) call `aerialPerspective()`.
4. **Lit materials are ordinary three node materials.** The key light and ambient are scene lights; `keyLight()` and `ambient()` are for custom lighting models only.
5. **`wetLayer()` is the one wet-surface model** for roads, roofs, terrain and vehicles (section 7.11). The drive plan passes its own `puddleMask` (road crown and ruts); without one a noise-based mask is used.

### 11.6 Shadows

```ts
interface Shadows {
  readonly castsFrom: 'sun' | 'moon' | 'none';
  addLocalCascade(target: Object3D, o: { radiusM: number; mapSize?: number }): () => void;
  registerHeightField(hf: HeightField): () => void;     // extra terrain (the drive corridor, the flight region) joins the far terrain shadow
}
```

Guarantees: any mesh with `castShadow` or `receiveShadow` within `quality.profile.shadows.maxFarM` of the camera is covered by cascades that follow the camera, at any distance from the city origin. Beyond that range surfaces still receive terrain shadow and cloud shadow. `addLocalCascade` gives one hero object (the car, the aircraft) a tight cascade of its own so that a dashboard or a wing gets a sharp shadow: one on Low, two on High and Ultra. Cascades are refitted only when the key light, the camera or the casters moved.

### 11.7 The night-lights product

Built by `scripts/build_nightlights.py` (section 6.2). The drive plan calibrates its ground lights against it; the sky-glow model consumes it.

| File | Content |
|---|---|
| `public/data/<city>/nightlights-metro.bin` | `uint16` little-endian, radiance `R = (v / 256)²` in nW·cm⁻²·sr⁻¹, row 0 = south, on a local-metre grid like the terrain grids: 500 m cells covering at least x −60 to 50 km and y −65 to 50 km for Las Vegas (the extent the drive plan asks for). A second `uint8` plane holds the off-nadir to near-nadir ratio. |
| `public/data/<city>/nightlights-region.bin` | Same encoding, 1 km over ±420 km, for the flight plan and for distant glow. (Phase 4's stand-in writes it to `data/derived/<city>/` instead, unserved: it holds only the metro's light and nothing reads it yet, and its 2.1 MB a city put `public/` past the flight's 92 MB guard; the real product's run serves it here.) |
| `public/data/<city>/nightlights.json` | Grid origins and steps, product id and years, overpass time, band, the calibration constants `k`, `F`, `G` (section 7.8), citation. |
| `data/derived/<city>/nightlights.npy`, `nightlights.json` | The metro grid again for build-time use by the drive plan's lamp fit, in the form that plan specifies: float32, rows south to north, with the keys `product, year, units, x0, y0, cell, nx, ny, frame, overpassLocal, band`. |
| `public/data/<city>/lamp-cells.bin` (an input, from T4.0) | Street-lamp lumens per 500 m cell by lamp class, from the public inventories (section 2.3): three float32 planes (sodium, LED, other), row 0 = south, on the metro grid of `cities.json` `nightlights.metro`, with `lamp-cells.json` beside it; lamps under bridges and in tunnels are left out. Written by T4.0 (the drive plan's `build_lights.py`, pulled forward); loaded by the sky-glow model. The same data may arrive at runtime through `setLampCells()` from that plan's emission inventory. |

```ts
interface NightLights {
  radiance(x: number, z: number): number;        // nW cm-2 sr-1; the satellite's annual near-nadir composite
  baseRadiance(x: number, z: number): number;    // the same with registered `inSatellite` emitters removed
  upwardLuminance(x: number, z: number): number; // cd/m2 toward the zenith, area-averaged: baseRadiance / k
  groundEmission(x: number, z: number): number;  // lm per m2 of ground (Garstang inversion)
  readonly texture: Texture;  toUV(posWorld: Node): Node;   // for shaders
  setDrawnMask(mask: Texture | null): void;      // where a plan draws real lamps, the terrain's own emission is suppressed
  setLampCells(cells: LampCells | null): void;   // street-lamp lumens per cell by class; splits the base (section 7.8)
}
interface LampCells { x0: number; z0: number; step: number; nx: number; nz: number;
                      sodiumLm: Float32Array; ledLm: Float32Array; otherLm: Float32Array }
```

The rule that prevents counting light twice:

- **Sky glow is computed from `baseRadiance` plus the registry's emitters, never from drawn lamps.** The street-lamp cells divide the base into street lamps and everything else; they are not added on top of it.
- Street lights, signs and traffic the drive plan draws are the *visible form* of `baseRadiance`. They are not registered, with one exception: a specific bright object that should respond to hide and move (a stadium, a sign tower) is registered with `inSatellite: true`, and the base is reduced by its near-nadir share.
- Calibration target for drawn lamps: in each 500 m cell, the lamps' summed intensity toward the zenith (direct plus ground-reflected) divided by the cell area equals `upwardLuminance` within ±30 %.

**Fluence at a world position (phase 4; for T6.5, clouds lit from the city below).** The sky glow's volume is public through two functions with the same numbers (`src/sky/skyglow.js`, `window.__skyline.night.skyglow`):

```ts
// TSL: the city's light arriving at a world position, vec4(net flux x, y, z, scalar illuminance), lux, with the
// lights-out factor, the switch-on states and the hour's curve applied; NOT pre-exposed (multiply by
// env.nodes.exposure for HDR units); vec4(0) outside the volume (|x|, |z| > 100 km, y < 0 or > 20 km above the city's base)
skyglow.nodes.fluence(posWorld: Node): Node;
// CPU twin: the same, trilinear in the same volume; null before the first volume exists
skyglow.fluence(pos: Vector3 | [number, number, number], weights?: [street, rest, buildings]): { E: number; F: [number, number, number] } | null;
```

The volume is three 64 × 64 × 16 half-float 3D textures (street lamps, everything else, the registry's buildings), warped horizontally (x = 100 km × u|u|, u in −1..1) and vertically (y = 20 km × w²), rebuilt in a worker when the sources or the medium change (decision 51). A cloud base lit from below takes the upward component F.y (the irradiance on a downward-facing surface is about (E + F.y) / 2 for this lobe); the scalar E is for in-scattering inside a cloud. The light is single-scattered from the ground and the towers, times (1 + γ τ) along each path (γ from `lights.json`); cloud cover does not yet reflect it back down (T6.5's term).

### 11.8 Quality, frame budget, extension points

```ts
interface Quality {
  readonly level: 'low' | 'high' | 'ultra';
  readonly backend: 'webgpu' | 'webgl2';
  readonly profile: QualityProfile;              // section 7.14; other plans read it to scale their own detail
  readonly caps: { webgpu: boolean; compute: boolean; reversedDepth: boolean; floatTargets: boolean; maxTextureSize: number };
  readonly renderScale: number;                  // current dynamic resolution, 0.6 to 1.0
  readonly budgetMs: { frame: number; environment: number; weather: number; city: number; modes: number };   // section 9.1
  set(level: 'auto' | 'low' | 'high' | 'ultra'): void;
  on(type: 'change', fn: (q: Quality) => void): () => void;
}
```

- `Pipeline.addStage({ id, at, render?, node? })` (section 5.4) adds work to the frame, and `Pipeline.setCamera(camera)` names the active view. The stages:

  | `at` | Runs | Use it for |
  |---|---|---|
  | `beforeScene` | before the shadow and scene passes | mirror render targets, screen content targets |
  | `afterScene` | after the opaque scene pass, before the atmosphere | world geometry that should receive aerial perspective but needs its own pass |
  | `afterWorld` | after atmosphere, clouds and precipitation, before bloom | a cabin or cockpit pass with its own camera range and cleared depth (the drive plan calls this slot `afterScene`) |
  | `beforeBloom` | on scene-referred HDR colour and depth | droplets that refract the scene |
  | `afterAA` | after anti-aliasing, before bloom | camera-attached geometry that must not be reprojected and brings its own edge smoothing |
  | `afterBloom` | with the bloom chain available as a node | a windscreen dirt veil built from bloom; wiper streaks |
  | `overlay` | on display-referred colour after tone mapping | HUD-like elements |

  A `render` callback at `afterWorld` draws into the scene's own colour, depth and velocity targets. A cabin or a window frame can therefore write zero motion and near depth for the pixels it covers, which keeps temporal anti-aliasing from smearing it as the ground moves past.

- `loop.add(subsystem, order)` registers per-frame work; orders 20 to 29 are reserved for modes.
- A mode asks for frames by returning `'continuous'` from `demand()` while its journey plays.

### 11.9 World and camera guarantees

| Guarantee | Value |
|---|---|
| Units and axes | 1 unit = 1 m; +x east, +y up, −z north; origin at the city origin; y = elevation − `city.base` − `curveDrop`. |
| Terrain | High-resolution tiles are deferred (section 2.3). Height comes from the app's terrain provider: today's two grids per city plus a coarse fallback outside them. The atmosphere needs only depth. The far terrain shadow uses whatever height fields are registered, so outside the far grid it is as coarse as the fallback. Beyond the last height field the atmosphere's virtual ground takes over, coloured from the mean colour of the outermost terrain grid (published in `terrain.json`) so that the seam does not show. |
| The planet | One sphere of radius `EFFECTIVE_RADIUS` (7,432.8 km), centre `(0, −city.base − EFFECTIVE_RADIUS, 0)`. `core/earth.js` exports `curveDrop(x, z)`, `altitudeOf(pos)` and `horizonDistance(altitudeM)`. Terrain, cloud decks and the atmosphere all use it. From 10,668 m the horizon is 398 km away and dips 3.07° (369 km and 3.32° on a true-radius sphere, which is not what the app draws). Beyond any terrain the atmosphere draws a virtual ground, so there is never a hole at the horizon. |
| Depth | Reversed floating-point depth on WebGPU and on WebGL2 with `EXT_clip_control`; logarithmic depth otherwise. Near plane down to 0.1 m and far plane up to 600 km without z-fighting between surfaces 1 m apart at 100 km. |
| Precision far from the origin | `renderer.highPrecision = true`: model-view matrices are composed on the CPU in double precision. An object with small local coordinates renders without jitter anywhere within 500 km of the origin. Geometry with world coordinates baked into its vertices (today's buildings) should stay within 100 km. |
| Celestial tilt | Sun, Moon and stars are computed for the city origin and then rotated by `d / (7 · R)` about the horizontal axis perpendicular to the camera's bearing from the origin (0.08° at 60 km, 0.39° at 300 km), so that their altitude above the local horizon matches the real one at the camera's true location. |
| Determinism | With `env.freeze({ time, weather, seed })` and a fixed camera, two runs on the same backend and preset produce the same image up to temporal-accumulation noise; `loop.settle()` resolves when that has converged. |

### 11.10 Where the drive plan's requests are answered

The drive plan (`docs/plans/02-vegas-drive.md`, section 11.1) lists what it needs under its own names and adapts to ours in one file, `src/drive/env.js`. The mapping, so that file can be written once:

| The drive plan asks for | Here |
|---|---|
| `clock.now()`, `seek(ms)`, events with `{ simMs, dtSimMs }` | `SimClock.timeMs`, `set(ms)`, `on(...)` (11.2) |
| `transport.attachJourney(journey)`, `transport.slotAbove`; a journey with `poseAt(simMs)`, `timeAt(u)`, `rebase` | `Transport` and `Journey.rebase` (11.3). A journey that computes its own pose from the clock simply omits `onProgress`. |
| `quality.preset`, `caps`, `renderScale`, `onChange` | `Quality.level`, `caps`, `renderScale`, `on('change')` (11.8) |
| `ephemeris.sun(simMs)`, `timeOfSunElevation(...)` | `env.ephemeris.at(timeMs).sun`, `env.ephemeris.timeOfSunAltitude(...)` (11.4) |
| `lighting.units` (scene value per nit, candela, lux) | One number, `env.state.exposure.scale`, for all three; in shaders `emissive()` and `pointSource()` (11.5) |
| `lighting.ambientLux()` for switching lamps | `env.state.sky.horizontalLux` (11.4) |
| `lighting.setShadowFocus(focus, radius)` | Not needed: cascades follow the camera given to `Pipeline.setCamera`; `Shadows.addLocalCascade` covers the car (11.6) |
| `colorFromCCT`, `colorFromSpectrum` | `core/units.js` (T0.4) |
| `exposure.ev100()`, `setMeteringMask(mask)` | `env.state.exposure.ev100`, `env.exposure.setMeteringMask` (11.4) |
| `atmosphere.transmittance(worldPosition)`, optional `apply`, `visibilityMeters()` | `env.nodes.transmittance`, `aerialPerspective` for objects drawn after the composite, `env.state.visibilityM` (11.5, 11.4) |
| `weather.state()`, `applyWetSurface(material, o)`, `on('lightning')` | `env.state` (`rain`, `wetness`, `wind`, `weather`), `env.nodes.applyWetSurface`, `env.lightning.on('strike')` (11.4, 11.5) |
| `pipeline.addStage`, `sceneColor`, `sceneDepth`, `bloom`, `setActiveCamera` | `Pipeline.addStage`, the same three nodes, `setCamera` (5.4, 11.8) |
| `renderer.highPrecision`, reversed depth | Both guaranteed (11.9) |
| `data/derived/<city>/nightlights.npy` and its JSON | Written by `build_nightlights.py` (6.2, 11.7) |

In the other direction this plan uses two things the drive plan offers: its `whatif` change events (the same emitter as `buildings:changed`), and its per-cell emission inventory of street lamps (11.7). Both are optional: without them shadows still update from this app's own events, and the sky-glow model falls back to one emission function per cell.

### 11.11 Where the flight plan's requests are answered

The flight plan (`docs/plans/03-window-seat-flight.md`, section 11.1) was written against a draft of this section. Two names changed since: `Pipeline.addPass(slot, build)` is now `Pipeline.addStage({ id, at, render?, node? })`, and `budgetMs` gained a `weather` member (`budgetMs.modes` is now larger, not smaller: section 9.1). Its additional requests:

| Request | Answer |
|---|---|
| P1-a: a cabin pass must not be smeared by temporal anti-aliasing | Granted both ways: a `render` callback at `afterWorld` writes its own depth and motion into the scene targets, and an `afterAA` stage exists (11.8). |
| P1-b: `exposure.setMeteringMask(texture)` | Granted (11.4); the drive plan uses the same call. |
| P1-c: `env.at(position)` returns air temperature, and wind at that height | Granted: `LocalEnv.tempC` and `wind`, from the model's levels where they exist and a standard lapse rate and wind profile where they do not (section 6.4). |
| P1-d: a camera velocity of 250 m/s, relative to the air | No change needed: rain streaks use fall speed plus wind minus the reported velocity, whatever its size (7.10). |
| P1-e: the Luxor beam, the sky glow and cloud tops from any height and distance inside the far plane | By design: all three are integrals through the atmosphere or shells on the planet sphere, with no ground-level assumption. T4.6, T4.9 and T6.6 each carry an acceptance check from 10,668 m. |
| P1-f: the virtual ground takes its colour from the terrain's outer edge | Granted (11.9). |
| P1-g (stretch): a brief local light that the cloud renderer scatters | The cloud renderers already scatter up to two lightning flashes as local lights (7.10); a mode-supplied flash can use the same path. Offered as a stretch with T7.5, not promised. |

---

## 12. Risks, licensing, open questions

### 12.1 Risks and mitigations

| # | Risk | Likelihood / impact | Mitigation |
|---|---|---|---|
| R1 | **The renderer migration regresses the app.** three's own r187 manual still calls `WebGPURenderer` experimental and says some things are faster or more complete on `WebGLRenderer`; anything written with `onBeforeCompile` or `ShaderMaterial` stops working; initialization becomes asynchronous. | Medium / high | A one-day spike (T2.0) before any commitment, with a written go/no-go at 25 % (unoptimised). Phase 2 ships visual parity first and is gated on golden screenshots and on frame times within 15 % of today's on the same machine, measured by the performance suite. The classic renderer stays reachable behind `?renderer=legacy` until phase 3 merges, then is deleted. If the spike says no, the named WebGL fallback of section 7.1 applies (phases 0, 1 and 5 stand; phases 3 and 4 on takram's WebGL atmosphere and pmndrs `postprocessing` behind the same contracts) and gets its own planning pass. |
| R2 | **The landmark skill and the app drift apart.** The skill copies four files into `src/`, edits `main.js` by text, and its checker serves `src/` without a bundler through an import map that knows only `three` (section 3.3). | Certain if ignored / medium | The repo owns the four files and the skill lives in the repo; its asset copies change in the same commit as the files (decision 2 after review). Phases 0 and 1 leave the four files alone; phase 0 taught the tool the split layout, with tests (T0.3, T0.5, T0.6). Phase 2 is integration v7: repo and skill change together (T2.9, T2.10, T2.11). The renderer picks WebGL2 synchronously when `navigator.gpu` is missing, the adapter is a software fallback, or `?backend=webgl` is given, and T2.9 reproduces the checker's exact browser flags, virtual-time budget included. |
| R3 | **An atmosphere and three cloud renderers are a lot of graphics code to get right.** | Medium / high | The atmosphere is adapted from two working MIT implementations of the same paper, not written from the paper alone; two libraries serve as numerical oracles (T3.0, T3.8); published tables check twilight. If the port is behind after five working days, T3.0's fallback applies: fork `@pmndrs/sky`'s core or adopt takram's atmosphere for clear sky; the `createAtmosphere` interface (section 5.4) fits either. Clouds ship in order of cost: shells, slabs, volumetric, each usable alone. |
| R4 | **"Honest" sky glow is only as good as its calibration.** The satellite does not see light below 500 nm, sees façades poorly from above, passes at 01:30 rather than in the evening, and the radiance-to-lumen factor spans 260 to 714 in the literature. | High / medium | Calibrate end to end against measured sky brightness at nine sites, a published distance profile, the published city total and a second model (section 7.8, T4.7). The lamp inventories supply the LED share and the dusk-to-dawn part directly. Every constant lives in `lights.json`; the readout says "about"; the About text states the method and that the in-city anchors are citizen-science readings. Acceptance is ±0.5 mag/arcsec², the honest size of the error bar. |
| R5 | **Memory and fill rate on Low.** The app already holds about 230 MB on the GPU before this plan; HDR targets and post-processing add to it. | Medium / medium | Budgets in section 9.2; dynamic resolution; Low keeps MSAA at 2× and skips every optional buffer; ground-texture compression is flagged as the big win (T8.3). A device that cannot hold 30 fps at 0.6 scale gets a "Lite" switch that turns off bloom and clouds. |
| R6 | **Upstream data services change or throttle.** Open-Meteo's terms warn that requests from Vercel's shared addresses are rate-limited early, and its "best match" forecast changes model at the end of November 2026. | Medium / low | CDN caching bounds upstream calls to one per city per five minutes for live data and one per city-month for history, whatever the traffic; on a 429 the browser asks Open-Meteo directly (section 6.3). Every source fails independently; the last resort is a preset. A daily contract test (`test:live`) catches schema drift. |
| R7 | **Scope.** Eight phases is three to four months for one engineer. | High / medium | Every phase ships on its own and leaves the app better than before, one phase per branch and pull request, with review checkpoints at the end of phase 1 and of phase 4 (decision 10 after review); phase 5 and the data pipelines of phase 4 run in parallel with the rendering track; the contract stubs (section 11.1) keep the drive and flight plans unblocked whatever the order. |
| R12 | **Timing gates narrower than the machine's own noise.** On the reference Apple M4, GPU frame-time medians varied by up to about 30 % between runs of the same build in phase 0, more with other work on the machine, so the 15 % median gate can fail with nothing changed. | Medium / low | A scene that misses its gate is measured again twice, and all scenes together are gated at 10 %, where single-scene noise averages out (section 8.7). Frame times come from GPU timer queries and held under heavy CPU load in phase 0; time to ready and a cutoff rebuild are CPU-bound and did not, so those are measured on a quiet machine, and a failure says when the machine is busy. The timing tier is local only; see the phase 0 outcome. |
| R8 | **three.js moves.** TSL and the addons used here (`CSMShadowNode`, `BloomNode`, `TRAANode`, `TAAUNode`, `SSRNode`, `GodraysNode`) have changed between recent releases. | Medium / medium | Pin `three` exactly (`0.187.0`, not `^0.187.0`) during phases 2 to 4; wrap each addon in one module of ours; upgrade one release at a time with the golden suite. |
| R9 | **Photosensitivity.** Lightning is a full-screen flash. | Low / high | A hard cap of three flashes per second and a bounded luminance step, enforced in `lightning.js` and tested (T7.5); `prefers-reduced-motion` and a "Reduce flashes" setting replace flashes with a soft glow. |
| R10 | *Resolved 21 November 2026: Node 24.10 is installed and phase 0 pinned it.* This machine could not run the toolchain on 10 November (Node 21.7.3; Vite 8 needs 20.19+ or 22.12+, Vitest 5 needs 22.12+, 24 or 26+). | Resolved | T0.1 pins Node in `.nvmrc` (24) and `package.json` `engines` (`>=22.12`). |
| R11 | **The tree is moving under the plan.** While this was written, the model count went from 72 to 100 and integration v5 added two source files. Line numbers and the "current state" will be stale again by the time phase 0 starts. | Certain / low | Section 3 names every symbol beside its line number and is kept as the 10 November snapshot; the changes up to 21 November are listed at the top of the plan. The tree was committed before phase 0 (A5); nothing in the plan depends on a line number being right. |

### 12.2 Licensing and attribution

| Item | Licence or terms | What the app must do |
|---|---|---|
| three.js 0.187.0 and its addons | MIT | Nothing new. |
| astronomy-engine 2.1.19 | MIT | Keep the licence in the bundle's notices. |
| `@pmndrs/sky`, Hillaire's reference code, `webgpu-sky-atmosphere` | MIT | Code adapted from them carries their copyright notices in `src/sky/atmosphere/`; credit in the README. `@pmndrs/sky` itself is a dev dependency only. |
| Bruneton's constants and formulas | BSD-3-Clause | Keep the copyright notice in the file that carries them. |
| `@takram/three-atmosphere` | MIT, bundling BSD-3, MIT (Epic) and Apache-2.0 notices | Dev dependency only; not shipped to users. |
| Open-Meteo | Data under CC BY 4.0; free tier for non-commercial use | Its licence page asks for a link beside the data: "Weather data by Open-Meteo.com", linked to https://open-meteo.com/. Stay non-commercial or buy a plan (A1); history then needs the Professional plan. |
| ERA5 via Open-Meteo | Copernicus licence | "Generated using Copernicus Climate Change Service information"; cite Hersbach et al. (2023), doi:10.24381/cds.adbb2d47. |
| CAMS via Open-Meteo | Copernicus licence | "Generated using Copernicus Atmosphere Monitoring Service information". |
| aviationweather.gov, api.weather.gov | US government, public domain | Credit NOAA / National Weather Service; send an identifying User-Agent; respect 100 requests per minute. |
| Iowa Environmental Mesonet | "In the public domain"; attribution "would be appreciated" (its disclaimer page) | Credit "Iowa Environmental Mesonet of Iowa State University"; one request a second at most, one station-month per request. |
| Vercel Hobby plan | "Non-commercial, personal use only" | Covered by A1; a commercial turn needs the Pro plan. |
| NASA Black Marble VNP46A4 | CC0 ("data provided from a NASA-led mission are licensed as Creative Commons Zero"); users "very strongly urged to cite the data" | Cite doi:10.5067/VIIRS/VNP46A4.002 in the README and in `nightlights.json`. The Earthdata token stays in the developer's environment, never in the repo. |
| Street-light inventories of Clark County, the City of Las Vegas, Boulder City and Henderson | Treated as public domain by the user's decision of 10 November 2026 (section 2.3). The layers themselves name no licence (drive plan, section 6.6). | A credit line in the About text; each layer's URL and retrieval date in the build report. |
| National Park Service night-sky measurements | US government work; the values are cited from published papers | Cite Duriscoe et al. 2007 and 2018 beside the values in `sky_brightness_sites.json`. |
| Globe at Night readings | CC BY 4.0 | Credit Globe at Night, with the observation ids, beside the values. |
| Yale Bright Star Catalogue | No licence or restriction stated in its ReadMe | Cite Hoffleit and Warren (1991), CDS V/50. |
| NASA SVS Deep Star Maps 2020; CGI Moon Kit | "All of our content is in the public domain (unless otherwise noted)" | Credit "NASA/Goddard Space Flight Center Scientific Visualization Studio"; "Gaia DR2: ESA/Gaia/DPAC". |
| Falchi et al. world atlas raster (optional) | CC BY-NC 4.0; released on request by GFZ | Build-time check only; never committed or served. Cite the paper and doi:10.5880/GFZ.1.4.2016.001. |
| JPL Horizons, US Naval Observatory APIs | Free; Horizons asks for one request at a time and forbids embedding in a website | Build-time fixtures only, never called from the app. |
| Reference photographs | Per photo | Record author, licence and source next to each file, as the README does for the Ensign Peak photo. |

The README's "Credits" section and the in-app About footer (`#about`, filled in `src/ui/settingsPanel.js` since phase 0) gain these lines in T5.6 and T4.4.

### 12.3 Open questions

None of these blocks phase 0 or 1. Each has a recommended answer that the plan assumes.

| # | Question | Recommended answer | Needed by |
|---|---|---|---|
| Q1 | At integration v7, who owns `night.js`, `customModels.js`, `attractions.js` and `fountain.js`? | *Resolved 21 November 2026 (decision 2):* the repo. The skill lives in the repo and its `assets/skyline/` copies are updated in the same commit whenever the files change; its import map and probe change in the same release as the renderer (T2.10). | Resolved |
| Q2 | Is the app non-commercial for the purposes of Open-Meteo's free tier (no advertising, no subscription)? | Yes (A1). | Phase 5 |
| Q3 | Should a first-time visitor at night see the honest night, or daylight with an invitation to switch? | *Resolved 21 November 2026 (decision 4):* the app keeps opening on today's daylight look, with real time one click away (Now). Revisit after phase 4 ships the honest night; a single default in `settings.js` changes it. | Resolved; revisit after phase 4 |
| Q4 | Can a few sky-quality-meter readings be taken on and near the Strip? | Worth doing but not blocking: the in-city anchors are citizen-science readings from 2011, and no peer-reviewed measurement of the core was found. | T4.7 |
| Q5 | Which machines are the three reference devices for section 9? | The development PC for High or Ultra, one integrated-GPU laptop, one recent phone. | T2.8 |

---

## 13. References

All URLs were requested on 9 or 10 November 2026. **Read** means the content was opened during this research, by the author or by one of the research assistants working on this plan, and the statement cited here was confirmed in it. **Located** means the page exists and is the standard source, but a number taken from it must be confirmed by the task that uses it. Two sources could not be opened and are marked.

### Rendering foundation

- three.js r187 as installed in `node_modules/three` (0.187.0, the newest release on npm). Read: `src/renderers/webgpu/WebGPURenderer.js`, `src/renderers/common/{Renderer,RenderPipeline,PostProcessing}.js`, `src/renderers/webgl-fallback/WebGLBackend.js`, `src/nodes/lighting/ShadowNode.js`, `src/nodes/display/ToneMappingFunctions.js`, `src/nodes/accessors/ModelNode.js`, `src/nodes/core/NodeBuilder.js`, `examples/jsm/csm/CSMShadowNode.js`, `examples/jsm/lights/SunLight*.js`, `examples/jsm/tsl/WebGLNodesHandler.js`, `examples/jsm/tsl/display/{BloomNode,TRAANode,TAAUNode,FSR1Node,SSRNode,GodraysNode}.js`, `examples/jsm/objects/SkyMesh.js`; the r187 example list from https://github.com/mrdoob/three.js/tree/r187/examples
- three.js manual, "WebGPURenderer": https://threejs.org/manual/#en/webgpurenderer (read: experimental status, the recommendation for pure WebGL 2 applications, unsupported custom shaders); migration guide: https://github.com/mrdoob/three.js/wiki/Migration-Guide (read: `PostProcessing` renamed `RenderPipeline` in r183; `WebGLRenderer.setEffects` in r182; `WebGLNodesHandler` in r184, pull request https://github.com/mrdoob/three.js/pull/32851)
- WebGPU availability: https://caniuse.com/webgpu (read: 86.83 % full support); https://github.com/gpuweb/gpuweb/wiki/Implementation-Status (read); https://developer.chrome.com/blog/webgpu-release, https://developer.chrome.com/blog/new-in-webgpu-121, https://developer.chrome.com/blog/new-in-webgpu-144 (read); https://webkit.org/blog/17333/webkit-features-in-safari-26-0/ (read); https://www.firefox.com/en-US/firefox/141.0/releasenotes/ and https://www.firefox.com/en-US/firefox/147.0/releasenotes/ (read)
- pmndrs `postprocessing` 6.39.6, Zlib, peer `three >= 0.168.0 < 0.188.0` (read from npm); maintainer's statements on WebGPU: https://github.com/pmndrs/postprocessing/issues/643 and https://github.com/pmndrs/postprocessing/issues/700 (read)
- Lagarde and de Rousiers, "Moving Frostbite to Physically Based Rendering", SIGGRAPH 2014 course notes v3: https://seblagarde.wordpress.com/wp-content/uploads/2015/07/course_notes_moving_frostbite_to_pbr_v32.pdf (read: equations 67 and 69, listing 28, table 11)
- Exposure value and the ANSI exposure guide table: https://en.wikipedia.org/wiki/Exposure_value (read)
- Unreal Engine, "Auto Exposure": https://dev.epicgames.com/documentation/en-us/unreal-engine/auto-exposure-in-unreal-engine (read); Pattanaik et al., "Time-Dependent Visual Adaptation for Fast Realistic Image Display", SIGGRAPH 2000: https://www.cs.ucf.edu/~sumant/publications/sig00.pdf (read); Jensen et al., "Night Rendering", 2000: http://www.cs.utah.edu/docs/techreports/2000/pdf/UUCS-00-016.pdf (read)
- Khronos PBR Neutral tone mapper: https://www.khronos.org/news/press/khronos-pbr-neutral-tone-mapper-released-for-true-to-life-color-rendering-of-3d-products and https://github.com/KhronosGroup/ToneMapping/blob/main/PBR_Neutral/README.md (read); AgX in Blender 4.0: https://developer.blender.org/docs/release_notes/4.0/color_management/ (read)
- Jimenez, "Next Generation Post Processing in Call of Duty: Advanced Warfare", SIGGRAPH 2014: https://www.iryoku.com/next-generation-post-processing-in-call-of-duty-advanced-warfare/ (read)
- Cascaded shadow maps and texel snapping: https://learn.microsoft.com/en-us/windows/win32/dxtecharts/cascaded-shadow-maps and https://learn.microsoft.com/en-us/windows/win32/dxtecharts/common-techniques-to-improve-shadow-depth-maps (read); practical split scheme, GPU Gems 3, chapter 10: https://developer.nvidia.com/gpugems/gpugems3/part-ii-light-and-shadows/chapter-10-parallel-split-shadow-maps-programmable-gpus (read)

### Atmosphere and clouds

- Hillaire, "A Scalable and Production Ready Sky and Atmosphere Rendering Technique", EGSR 2020, doi:10.1111/cgf.14050: https://sebh.github.io/publications/egsr2020.pdf (read: table 2, stated limits). Reference implementation, MIT: https://github.com/sebh/UnrealEngineSkyAtmosphere (read: LUT sizes and formats in `Application/Game.cpp` and `Resources/RenderSkyRayMarching.hlsl`)
- `@pmndrs/sky` 0.6.0, MIT: https://github.com/pmndrs/sky and https://sky.docs.pmnd.rs/getting-started/installation (read: README, renderer requirements, npm metadata)
- `webgpu-sky-atmosphere`, MIT: https://github.com/JolifantoBambla/webgpu-sky-atmosphere (read: repository metadata)
- Bruneton and Neyret, "Precomputed Atmospheric Scattering", Computer Graphics Forum 27(4), 2008: https://inria.hal.science/inria-00288758 (located); Bruneton's 2017 implementation, BSD-3: https://ebruneton.github.io/precomputed_atmospheric_scattering/ and https://github.com/ebruneton/precomputed_atmospheric_scattering (read: constants, documented limits)
- Bruneton, "A Qualitative and Quantitative Evaluation of 8 Clear Sky Models", 2017: https://arxiv.org/abs/1612.04336 (read)
- Wilkie et al., "A fitted radiance and attenuation model for realistic atmospheres" (the Prague sky model), 2021: https://cgg.mff.cuni.cz/wp-content/uploads/2021/05/atmo_model.pdf (read)
- takram three-geospatial: https://github.com/takram-design-engineering/three-geospatial (read: root README, `packages/atmosphere/WEBGPU.md`, `CHANGELOG.md`, `LICENSE`, `src/webgpu/{AtmosphereParameters,AtmosphereContext,AtmosphereContextBase,AtmosphereLUTNode,AtmosphereLightNode}.ts`, `packages/clouds/README.md`; npm metadata for `@takram/three-atmosphere` 0.19.1, `@takram/three-clouds` 0.7.6, `@takram/three-geospatial` 0.9.1)
- Schneider and Vos, "The Real-time Volumetric Cloudscapes of Horizon Zero Dawn", SIGGRAPH 2015: https://advances.realtimerendering.com/s2015/The%20Real-time%20Volumetric%20Cloudscapes%20of%20Horizon%20-%20Zero%20Dawn%20-%20ARTR.pdf (read: speaker notes)
- Schneider, "Nubis: Authoring Real-Time Volumetric Cloudscapes with the Decima Engine", 2017: https://www.guerrilla-games.com/read/nubis-authoring-real-time-volumetric-cloudscapes-with-the-decima-engine (read); "Nubis, Evolved", 2022: https://www.guerrilla-games.com/read/nubis-evolved; "Nubis³", 2023: https://www.guerrilla-games.com/read/nubis-cubed (slides read; they carry no speaker notes)
- Hillaire, "Physically Based Sky, Atmosphere and Cloud Rendering in Frostbite", SIGGRAPH 2016: https://media.contentapi.ea.com/content/dam/eacom/frostbite/files/s2016-pbs-frostbite-sky-clouds-new.pdf (read)

### Celestial

- astronomy-engine: https://github.com/cosinekitty/astronomy (read: README, type definitions, source; package 2.1.19 run locally and compared with JPL Horizons)
- JPL Horizons API: https://ssd.jpl.nasa.gov/api/horizons.api, documentation https://ssd-api.jpl.nasa.gov/doc/horizons.html, usage policy https://ssd-api.jpl.nasa.gov/ (read; observer-table queries run for the Sun, Moon and Jupiter)
- US Naval Observatory API: https://aa.usno.navy.mil/data/api (read; one query run); rise, set and twilight definitions: https://aa.usno.navy.mil/faq/RST_defs (read)
- Yale Bright Star Catalogue, Hoffleit and Warren 1991, CDS V/50: https://vizier.cfa.harvard.edu/ftp/cats/V/50/ReadMe and https://heasarc.gsfc.nasa.gov/W3Browse/star-catalog/bsc5p.html (read)
- HYG database v4.4: https://codeberg.org/astronexus/hyg (read); Hipparcos, Tycho-2 and Gaia licence statements: https://www.cosmos.esa.int/web/gaia-users/license and the CDS ReadMe files I/239, I/259, I/355 (read)
- NASA SVS, "Deep Star Maps 2020": https://svs.gsfc.nasa.gov/4851 (read); "CGI Moon Kit": https://svs.gsfc.nasa.gov/4720 (read); usage policy: https://svs.gsfc.nasa.gov/help/ (read)
- Ballesteros, "New insights into black bodies", EPL 97 (2012) 34008: https://arxiv.org/abs/1201.1809 (read: equation 14)
- Jensen et al., "A Physically-Based Night Sky Model", SIGGRAPH 2001, doi:10.1145/383259.383306: https://graphics.stanford.edu/~henrik/papers/nightsky/nightsky.pdf (read: figure 2, equation 1)
- Krisciunas and Schaefer, "A model of the brightness of moonlight", PASP 103 (1991) 1033, doi:10.1086/132921: https://articles.adsabs.harvard.edu/pdf/1991PASP..103.1033K (read from a scan; re-check the exponents against the PDF when implementing)
- Leinert et al., "The 1997 reference of diffuse night sky brightness", A&AS 127 (1998) 1: https://aas.aanda.org/articles/aas/full/1998/01/ds1449/ds1449.html (read: tables 13 and 16; table 4 did not extract)
- Kyba, Mohar and Posch, "How bright is moonlight?", Astronomy & Geophysics 58 (2017): https://academic.oup.com/astrogeo/article/58/1/1.31/2938119 (read)
- Solar constants: Kopp and Lean 2011, doi:10.1029/2010GL045777; Darula, Kittler and Gueymard 2005: https://www.sciencedirect.com/science/article/abs/pii/S0038092X05000320 (read: abstracts); limb darkening, Hestroffer and Magnan 1998: https://articles.adsabs.harvard.edu/pdf/1998A%26A...333..338H (read)
- Twilight illuminance, stellar illuminance and refraction formulas as tabulated by Schlyter from the *Explanatory Supplement to the Astronomical Almanac* (1992) and Allen: https://www.stjarnhimlen.se/comp/radfaq.html (read; the books themselves were not opened); Kishida, "Changes in light intensity at twilight", JARQ 22 (1989): https://www.jircas.go.jp/sites/default/files/publication/jarq/22-4-247-252_0.pdf (read)
- Extinction: Green 1992, ICQ 14, 55: http://www.icq.eps.harvard.edu/ICQExtinct.html (read); air mass, Kasten and Young 1989: https://opg.optica.org/ao/abstract.cfm?uri=ao-28-22-4735 (abstract and tabulated value read); scintillation, Dravins et al. 1997: https://articles.adsabs.harvard.edu/pdf/1997PASP..109..173D (read)

### Night sky brightness and light pollution

- NASA Black Marble User Guide, Collection 2.0: https://www.earthdata.nasa.gov/s3fs-public/2025-05/BlackMarbleUserGuide_Collection2.0.pdf (read: grid, layers, quality flags); product page https://ladsweb.modaps.eosdis.nasa.gov/missions-and-measurements/products/VNP46A4/ and https://doi.org/10.5067/VIIRS/VNP46A4.002 (read); archive listing https://ladsweb.modaps.eosdis.nasa.gov/archive/allData/5200/VNP46A4.json (read); NASA data-use guidance https://www.earthdata.nasa.gov/engage/open-data-services-software-policies/data-use-guidance (read); Román et al. 2018, doi:10.1016/j.rse.2018.03.017 (located)
- Duriscoe, Luginbuhl and Moore, "Measuring Night-Sky Brightness with a Wide-Field CCD Camera", PASP 119 (2007) 192: https://arxiv.org/pdf/astro-ph/0702721 (read)
- Duriscoe et al., "A simplified model of all-sky artificial sky glow derived from VIIRS Day/Night band data", JQSRT 214 (2018) 133: https://repository.library.noaa.gov/view/noaa/21007 (read)
- Duriscoe, Luginbuhl and Elvidge, "The relation of outdoor lighting characteristics to sky glow from distant cities", Lighting Research & Technology 46 (2014) 35: https://flagstaffdarkskies.org/wp-content/uploads/2013/10/Duriscoe.Luginbuhl.Elvidge.2013.LRT_.v46.p35.Therelation-of-outdoor-lighting-characteristics.pdf (read)
- Globe at Night data, CC BY 4.0: https://globeatnight.org/maps-data/ (read: the 2011 file, observation ids 78398, 78400, 78401, 71452)
- Falchi et al., "The new world atlas of artificial night sky brightness", Science Advances 2 (2016) e1600377: https://pmc.ncbi.nlm.nih.gov/articles/PMC4928945/ (read); data: https://doi.org/10.5880/GFZ.1.4.2016.001 (read: metadata and licence)
- Hänel et al., "Measuring night sky brightness: methods and challenges", JQSRT (2018), doi:10.1016/j.jqsrt.2017.09.008: https://arxiv.org/abs/1709.09558 (read)
- Crumey, "Human contrast threshold and astronomical visibility", MNRAS 442 (2014), doi:10.1093/mnras/stu992: https://arxiv.org/abs/1405.4209 (read)
- Schaefer, "Telescopic limiting magnitudes", PASP 102 (1990) 212: https://articles.adsabs.harvard.edu/pdf/1990PASP..102..212S (located); the fitted relation used here: http://unihedron.com/projects/darksky/NELM2BCalc.html (read)
- Bortle, "Gauging Light Pollution: The Bortle Dark-Sky Scale", Sky & Telescope, February 2001: https://skyandtelescope.org/astronomy-resources/light-pollution-and-astronomy-the-bortle-dark-sky-scale/ (read)
- Garstang, "Model for artificial night-sky illumination", PASP 98 (1986) 364: https://articles.adsabs.harvard.edu/pdf/1986PASP...98..364G (read); Walker 1977, PASP 89, 405 (read); Cinzano and Falchi 2012, https://arxiv.org/pdf/1209.2031 (read); Kocifaj 2007, Applied Optics 46, 3013 (abstract read); Aubé et al., ILLUMINA: https://arxiv.org/pdf/2005.14160 (read)
- Buhler, Deverchère, Plotard and Vauclair, "Multi-faceted light pollution modelling and its application to the decline of artificial illuminance in France" (Otus 3), 2025: https://arxiv.org/abs/2510.02977 (read)
- Kyba et al., "Cloud Coverage Acts as an Amplifier for Ecological Light Pollution in Urban Ecosystems", PLoS ONE 6(3) (2011) e17307: https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0017307 (read)
- Kyba et al., "Direct measurement of the contribution of street lighting to satellite observations of nighttime light emissions from urban areas", 2020, doi:10.1177/1477153520958463 (read); Luginbuhl et al. 2009, PASP 121, 185: https://iopscience.iop.org/article/10.1086/597625 (read)
- Luxor Sky Beam: https://digital-release.krqe.com/home/sky-beam-secrets-inside-the-luxor-light-in-las-vegas/amp/ (read: the technical manager's figures); https://en.wikipedia.org/wiki/Luxor_Las_Vegas (read); Sphere: Sphere Entertainment release of 20 June 2024 (read)
- Birriel, Walker and Thornsberry, "Analysis of Seven Years of Globe at Night Data", JAAVSO 42 (2014): https://app.aavso.org/jaavso/article/2976/ (**not read**: the site refuses automated access; not relied on)

### Weather data and hosting

- Open-Meteo: forecast https://open-meteo.com/en/docs (read and called), model notice https://open-meteo.com/en/docs/gfs-api (read), historical https://open-meteo.com/en/docs/historical-weather-api (read and called), historical forecast https://open-meteo.com/en/docs/historical-forecast-api (read and called), air quality https://open-meteo.com/en/docs/air-quality-api (read and called), terms https://open-meteo.com/en/terms, licence https://open-meteo.com/en/licence and pricing https://open-meteo.com/en/pricing (read)
- aviationweather.gov Data API: https://aviationweather.gov/data/api/ (read and called)
- National Weather Service API: https://www.weather.gov/documentation/services-web-api (located; `/stations/KLAS/observations/latest` called)
- Iowa Environmental Mesonet: disclaimer https://mesonet.agron.iastate.edu/disclaimer.php, download page https://mesonet.agron.iastate.edu/request/download.phtml, backend help https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?help, station page https://mesonet.agron.iastate.edu/sites/site.php?station=LAS&network=NV_ASOS (read and called)
- Vercel: functions https://vercel.com/docs/functions and https://vercel.com/docs/functions/functions-api-reference, limits https://vercel.com/docs/functions/limitations, runtimes https://vercel.com/docs/functions/runtimes, CDN cache https://vercel.com/docs/caching/cdn-cache and its cache keys https://vercel.com/docs/caching/cdn-cache/purge, cache headers https://vercel.com/docs/caching/cache-control-headers, Hobby plan https://vercel.com/docs/plans/hobby (read)
- Las Vegas climate: the monsoon's definition, https://www.weather.gov/twc/monsoonsafety (read); NWS Las Vegas spotter newsletter, summer 2020, https://www.weather.gov/media/vef/Summer2020_Spotter%20Newsletter.pdf (read); climate normals, NOAA Technical Memorandum NWS WR-271, https://www.weather.gov/media/wrh/online_publications/TMs/TM-271.pdf (read); convective cloud bases, NOAA Technical Memorandum NWS WR-207, https://www.weather.gov/media/wrh/online_publications/TMs/TM-207.pdf (read); AERONET, https://aeronet.gsfc.nasa.gov (seasonal means derived from the Frenchman Flat level 2.0 record); the 1 July 2025 Dust Storm Warning, https://mesonet.agron.iastate.edu/vtec/?year=2025&wfo=KVEF&phenomena=DS&significance=W&eventid=0002 (read). Figures quoted as medians or shares of airport reports were derived from the Iowa archive during this research.

### Rain, wet surfaces, lightning

- Lagarde, "Water drop 3b – Physically based wet surfaces": https://seblagarde.wordpress.com/2013/04/14/water-drop-3b-physically-based-wet-surfaces/ (read)
- Tatarchuk, "Artist-Directable Real-Time Rain Rendering in City Environments", SIGGRAPH 2006 course: https://advances.realtimerendering.com/s2006/Chapter3-Artist-Directable_Real-Time_Rain_Rendering_in_City_Environments.pdf (read)
- Rain: Marshall and Palmer 1948 (transcription read); terminal velocity fit of Atlas et al. 1973 (second-hand); extinction against rain rate, Montero-Martínez and García-García, Atmósfera 39: https://www.revistascca.unam.mx/atm/index.php/atm/article/view/53491 (read through a summary only)
- Lightning: NOAA JetStream, https://www.noaa.gov/jetstream/lightning/how-lightning-is-created/jetstream-max-lightning-process-keeping-in-step (read); NASA lightning primer, https://lightning.nsstc.nasa.gov/primer/primer2.html (read); CIGRÉ TB 549 summary, https://peg.atis.org/wp-content/uploads/2018/09/Lightning-Parameters-for-Engineering-Applications-1.pdf (read, second-hand)

### This project

- The drive plan, `docs/plans/02-vegas-drive.md`: its "Decisions after planning", section 9.1 and section 11 were read to align contracts and budgets.
- The landmark skill, `skyline_tool.py` (integration 5 in `~/.claude/skills/` on 10 November; integration 6 in the repo at `.claude/skills/blender-landmark-model/` on 21 November) and `references/interactive-skyline.md` (read).

### Research left for the tasks that need it

Stated plainly, so nobody mistakes a working number for a verified one: the peak luminous intensity of a lightning stroke (T7.5); the rain-rate-to-extinction law at its source (T7.1); the hour-of-night curve of non-street lighting and the satellite's LED correction factor (T4.5, T4.7); published window luminances (T4.5); a peer-reviewed sky-brightness measurement inside the city core (T4.7); NASA's local circumstances for the two solar eclipses (T8.1); Krisciunas and Schaefer's exponents against the original PDF (T3.7).
