// The timing projects that cross-origin isolate their pages (performance.now() at 5 us instead of 0.1 ms): the
// document gets COOP and COEP, and so does every dedicated worker's script, or the worker does not load in an isolated
// page and its work falls back to the main thread (the sky glow's volume, the ground's map, the meshes' BVH: until the
// night's eighth pass every timing test measured that fallback, which no visitor runs). The one place it is done.
export const ISOLATED_PROJECTS = ['gpu', 'software-timing'];

/** A built worker script (Vite names them after their source: skyglow.worker-*.js, mapWorker-*.js, ...). */
export const isWorkerScript = (url) => url.pathname.startsWith('/assets/') && /worker/i.test(url.pathname) && url.pathname.endsWith('.js');

/** Isolate the page if this project's pages are isolated (`testInfo` from the test); true if it did. */
export async function isolateFor(page, testInfo) {
  if (!ISOLATED_PROJECTS.includes(testInfo.project.name)) return false;
  await page.route((url) => url.pathname === '/' || isWorkerScript(url), async (route) => {
    const response = await route.fetch();
    const headers = { ...response.headers(), 'cross-origin-embedder-policy': 'require-corp' };
    if (new URL(route.request().url()).pathname === '/') headers['cross-origin-opener-policy'] = 'same-origin';
    await route.fulfill({ response, headers });
  });
  return true;
}
