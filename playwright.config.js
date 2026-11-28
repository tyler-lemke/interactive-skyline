// Playwright: the running app, driven through window.__skyline (plan 01, section 8.1).
//
// Projects
//   webgl2-software  Chromium on SwiftShader (software WebGL2). Deterministic enough for goldens; the one CI runs.
//                    What only a software rasterizer can say, in about ten minutes (pnpm test:e2e): the map's
//                    reference pictures, the checks written for it, the benchmark's choice there.
//   software-full    Every map spec on SwiftShader, about five hours on two workers (pnpm test:e2e:software:full).
//                    On request: `node tools/test-plan.mjs` says when a change needs it.
//   gpu              Chromium on this machine's GPU. Local only: timing budgets (pnpm test:perf).
//   gpu-functional   The map's functional specs on this machine's GPU. Local only: a fast run of everything but the goldens.
//   software-timing  The timing suite on SwiftShader, gated at 2x (pnpm test:perf:software).
//   drive-gpu        Drive mode (drive*.spec.js, routes.spec.js) on this machine's GPU, on the WebGPU backend, the one
//                    a visitor with a GPU gets (pnpm test:e2e:drive). No goldens. Local only.
//   drive-software   Drive mode on SwiftShader (the WebGL2 backend): the goldens, every route, a logarithmic depth
//                    buffer (pnpm test:e2e:drive:software): a drive frame takes 5 to 13 s there. Local only.
//   drive-timing     The drive's own per-frame JavaScript (*.perf.spec.js) on this machine's GPU (pnpm test:perf:drive).
//   flight-software  Fly mode (tests/e2e/flight/) on SwiftShader, on its own (pnpm test:e2e:flight). Local only.
//   flight-gpu       The same specs, and the ones named *.gpu.spec.js, on this machine's GPU (pnpm test:flight:gpu).
//
// Several runs at once in one checkout (the plans are built by agents working side by side): give each its own
// build folder, port and results folder, SKYLINE_DIST=dist-<name> SKYLINE_PORT=<port> and --output=test-results-<name>
// (a run empties its results folder when it starts: a second run started on the default one deleted the traces of
// the tests the first had under way, and they failed on closing, 28 November 2026).
//
// The GPU projects need a browser that can reach the GPU: on macOS one started from a sandboxed process (an agent's
// shell, for one) silently gets SwiftShader instead. The drive's projects check their backend (tests/helpers/drive.js).
//
// Golden images are per platform (Chromium's text and SwiftShader output differ between macOS and Linux), so
// the snapshot path carries {platform}. A spec compares only when a snapshot for the running platform exists;
// `pnpm test:goldens:update` (or the Linux recipe in tests/README.md) creates them.
import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.SKYLINE_PORT || 4791);
const DIST = process.env.SKYLINE_DIST || 'dist';
// No test reaches a real weather service (plan 01, phase 5): their hosts do not resolve in the test browser. A spec
// that wants weather routes it itself (tests/helpers/weatherRoutes.js). This costs nothing, unlike a page.route on
// every request, which slowed each boot by about ten seconds on SwiftShader.
const NO_WEATHER = '--host-resolver-rules=MAP *.open-meteo.com ~NOTFOUND, MAP aviationweather.gov ~NOTFOUND, MAP api.weather.gov ~NOTFOUND, MAP mesonet.agron.iastate.edu ~NOTFOUND';
const SOFTWARE = ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-angle=swiftshader', '--use-gl=angle', NO_WEATHER];
const GPU = ['--ignore-gpu-blocklist', '--enable-gpu', ...(process.platform === 'darwin' ? ['--use-angle=metal'] : []), NO_WEATHER];
// WebGPU in headless Chromium, with timestamp queries for the performance hook (src/render/perf.js)
const WEBGPU = ['--enable-unsafe-webgpu', '--enable-webgpu-developer-features'];

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 120_000,
  expect: { timeout: 30_000, toHaveScreenshot: { maxDiffPixelRatio: 0.001, animations: 'disabled', caret: 'hide',
    // the map goldens predate Drive mode's Map/Drive switch; it is hidden in page screenshots (see the file)
    stylePath: 'tests/reference/screenshot.css' } },
  fullyParallel: true,
  workers: process.env.CI ? 1 : 2,
  retries: 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  snapshotPathTemplate: 'tests/reference/baseline/{platform}/{arg}{ext}',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    trace: 'retain-on-failure',
  },
  webServer: {
    // the production build, as it is deployed
    command: `pnpm build --outDir ${DIST} && pnpm preview --outDir ${DIST} --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: false,
    timeout: 180_000,
  },
  projects: [
    {
      // What only a software rasterizer can say: the map's reference pictures (recorded on it, per platform), the checks
      // written for it (softwareRenderer.spec.js), and the fill-rate benchmark's choice there (bench.spec.js runs here,
      // briefly, on purpose). Until 28 November 2026 this project ran every map spec: 293 tests, five hours on two
      // workers, a boot alone 45 s and a frame 2 to 5 s. Those run on the GPU (gpu-functional) and, on request, here
      // (software-full, below).
      name: 'webgl2-software',
      testMatch: /(baseline|softwareRenderer|bench)\.spec\.js$/,
      testIgnore: /bloom\.bench\.spec\.js$/,
      // software frames take seconds, and under load from other work a test can run out of time: one more try, and
      // the report then lists it as flaky. A wrong image or count fails both tries.
      retries: 1,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
        launchOptions: { args: SOFTWARE } },
    },
    {
      // Every map spec on SwiftShader, as webgl2-software ran them until 28 November 2026 (pnpm test:e2e:software:full).
      // For a change to how the renderer or its backend is chosen, or to a dependency (tools/test-plan.mjs names them).
      // bloom.bench is a GPU timing comparison (gpu-ab's).
      name: 'software-full',
      testIgnore: [/perf\.(timing|ab)\.spec\.js|webgpu\.spec\.js|bloom\.bench\.spec\.js/, /\.perf\.spec\.js$/, /(drive[\w.-]*|routes)\.spec\.js$/, /e2e\/flight\//],
      retries: 1,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
        launchOptions: { args: SOFTWARE } },
    },
    {
      // The functional specs on this machine's GPU (pnpm test:e2e:gpu): the same checks in minutes where SwiftShader
      // takes hours (one software frame of this app is about 3 s on a quiet machine, far more on a busy one). For
      // local runs. Pictures are compared with the goldens only on SwiftShader, so baseline.spec.js stays with
      // webgl2-software, which is also what CI runs (it has no GPU).
      name: 'gpu-functional',
      // the drive's specs are drive-gpu's, on the WebGPU backend
      // Fly's specs run in flight-gpu, one worker at a time (pnpm test:flight:gpu), as Drive's run in drive-gpu
      testIgnore: [/perf\.(timing|ab)\.spec\.js|webgpu\.spec\.js|baseline\.spec\.js|bench\.spec\.js/, /\.perf\.spec\.js$/, /(drive[\w.-]*|routes)\.spec\.js$/, /e2e\/flight\//],
      retries: 1,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
        launchOptions: { args: GPU } },
    },
    {
      // this machine's GPU, headless (on macOS through Metal); timing only, one worker
      name: 'gpu',
      testMatch: /perf\.timing\.spec\.js|00-timing-workers\.check\.js/,
      retries: 2, // a noisy measurement passes when taken again; a real slowdown does not (helpers/perf.js, GATES)
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
        launchOptions: { args: GPU } },
    },
    {
      // the classic renderer against the new one, interleaved in one run, on this machine's GPU (pnpm test:perf:ab)
      name: 'gpu-ab',
      testMatch: /perf\.ab\.spec\.js|bench\.spec\.js|webgpu\.spec\.js|00-timing-workers\.check\.js/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
        launchOptions: { args: [...GPU, ...WEBGPU] } },
    },
    {
      // Chromium's software WebGPU adapter (Dawn on SwiftShader), the app forced to ?backend=webgpu: the flags
      // established by T2.0 (docs/plans/notes/01-phase2-spike.md). Boot, edit, the hooks and the materials on the
      // WebGPU backend without a GPU. Not yet a required CI job (decision 6).
      name: 'webgpu-software',
      testMatch: /renderer\.spec\.js|hooks\.spec\.js|webgpu\.spec\.js/,
      retries: 1,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
        launchOptions: { args: ['--enable-unsafe-webgpu', ...SOFTWARE] } },
    },
    {
      // the timing suite on SwiftShader: recorded, and gated only at 2x
      name: 'software-timing',
      testMatch: /perf\.timing\.spec\.js|00-timing-workers\.check\.js/,
      retries: 2, // a noisy measurement passes when taken again; a real slowdown does not (helpers/perf.js, GATES)
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
        launchOptions: { args: SOFTWARE } },
    },
    {
      // Drive mode on this machine's GPU (pnpm test:e2e:drive), on the WebGPU backend: every drive spec in minutes,
      // goldens excepted. The WebGL2 backend is drive-software's, and drive-depth.spec.js's on both projects.
      name: 'drive-gpu',
      testMatch: /(drive[\w.-]*|routes)\.spec\.js$/,
      testIgnore: /\.perf\.spec\.js$/,
      metadata: { backend: 'webgpu' },
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
        launchOptions: { args: [...GPU, ...WEBGPU] } },
    },
    {
      // Drive mode on SwiftShader, the WebGL2 backend, with the drive's canvas goldens (pnpm test:e2e:drive:software).
      // Run on its own: a drive frame takes 5 to 13 s here and beside the map suite it starves the budgets' timing.
      // What needs SwiftShader: the goldens, every route's state, the logarithmic depth buffer. The controls, the cabin
      // and the quality hold are drive-gpu's only (tests/README.md, "SwiftShader and the drive").
      name: 'drive-software',
      testMatch: /(drive|routes|drive-depth)\.spec\.js$/,
      metadata: { backend: 'webgl2', goldens: true },
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
        launchOptions: { args: SOFTWARE } },
    },
    {
      // the drive's own per-frame JavaScript, on this machine's GPU like the other timing (pnpm test:perf:drive):
      // on SwiftShader a settled cabin frame draws the world four times and the test does not finish
      name: 'drive-timing',
      testMatch: /\.perf\.spec\.js$|00-timing-workers\.check\.js$/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
        launchOptions: { args: GPU } },
    },
    {
      // Fly mode on SwiftShader (plan 03), on its own like the drive: a flight frame takes seconds there
      name: 'flight-software',
      testMatch: /e2e\/flight\/.*\.spec\.js$/,
      testIgnore: /\.gpu\.spec\.js$/,
      retries: 1,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
        launchOptions: { args: SOFTWARE } },
    },
    {
      // Fly mode on this machine's GPU: every flight spec, and the timing ones (*.gpu.spec.js)
      name: 'flight-gpu',
      testMatch: /e2e\/flight\/.*\.spec\.js$/,
      testIgnore: /timing\.gpu\.spec\.js$/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
        launchOptions: { args: [...GPU, ...WEBGPU] } },
    },
    {
      // Fly's own per-frame JavaScript, a frame's counts and the flight chunk's size, on this machine's GPU, alone
      name: 'flight-timing',
      testMatch: /e2e\/flight\/timing\.gpu\.spec\.js$|00-timing-workers\.check\.js$/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
        launchOptions: { args: [...GPU, ...WEBGPU] } },
    },
  ],
});
