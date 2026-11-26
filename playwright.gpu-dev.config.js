// Local iteration only (not part of the suites): the e2e specs on this machine's GPU against an already running
// build (`pnpm preview --port 4933`). `pnpm exec playwright test -c playwright.gpu-dev.config.js <spec>`.
import { defineConfig, devices } from '@playwright/test';
const NO_WEATHER = '--host-resolver-rules=MAP *.open-meteo.com ~NOTFOUND, MAP aviationweather.gov ~NOTFOUND, MAP api.weather.gov ~NOTFOUND, MAP mesonet.agron.iastate.edu ~NOTFOUND';
export default defineConfig({
  testDir: 'tests/e2e', outputDir: 'test-results-gpu-dev', timeout: 600_000, workers: 1, retries: 0, reporter: 'line',
  use: { baseURL: `http://127.0.0.1:${process.env.SKYLINE_PORT || 4933}`, ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1,
    launchOptions: { args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal', '--enable-unsafe-webgpu', NO_WEATHER] } },
  projects: [{ name: 'gpu-dev' }],
});
