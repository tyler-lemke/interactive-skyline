// tools/test-plan.mjs: which suites a change needs. The decision (planTests) runs on this checkout's own import graph,
// Playwright projects and package.json scripts, so these cases follow the repository as it changes.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  planTests, loadRepo, parseImports, parseProjectsText, parsePlaywright, globRe, parseArgs, runPlan, formatPlan, RULES,
} from '../../tools/test-plan.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHARED = ['unit', 'map-gpu', 'drive-gpu', 'fly-gpu', 'map-software', 'drive-software', 'perf-ab', 'perf-map', 'perf-drive', 'perf-flight'];
const FULL = [...SHARED, 'full-software', 'fly-software', 'webgpu-software', 'perf-software'];

let repo;
beforeAll(async () => { repo = await loadRepo(ROOT); });

const plan = (...files) => planTests(files, repo);
const ids = (p) => p.plan.map((e) => e.id).sort();
const same = (p, list) => expect(ids(p)).toEqual([...list].sort());

describe('the acceptance cases', () => {
  it('1. documentation only: nothing to run, and it says so', () => {
    const p = plan('docs/plans/01-sky.md', 'README.md', 'tests/README.md', 'src/sky/atmosphere/LICENSES.md');
    expect(p.plan).toEqual([]);
    expect(p.nothingToRun).toBe(true);
    expect(p.summary).toMatch(/Nothing needs to run: every changed file is documentation/);
  });

  it('2. unit tests only: unit', () => {
    same(plan('tests/unit/sky/stars.test.js', 'tests/unit/traffic/routes.js'), ['unit']);
  });

  it('3. one browser spec: that spec alone, on the projects that run it, as a file filter', () => {
    const p = plan('tests/e2e/night.spec.js');
    expect(p.plan.length).toBeGreaterThan(0);
    for (const e of p.plan) {
      expect(e.id).toMatch(/:specs$/);
      expect(e.command).toMatch(/^pnpm exec playwright test --project=[\w-]+ .*tests\/e2e\/night\.spec\.js$/);
      expect(e.specs).toEqual(['tests/e2e/night.spec.js']);
    }
    expect(p.plan.map((e) => e.id)).toContain('gpu-functional:specs');
    // a flight spec runs on Fly's GPU project, one worker, as that project's script does; its software project is opt-in
    const f = plan('tests/e2e/flight/about.spec.js');
    expect(f.plan.map((e) => e.command)).toEqual(['pnpm exec playwright test --project=flight-gpu --workers=1 tests/e2e/flight/about.spec.js']);
    expect(f.notes.join(' ')).toMatch(/flight-software/);
  });

  it('4. a module only Drive reaches: unit, Drive on the GPU, its reference pictures, its performance project', () => {
    const p = plan('src/drive/session.js');
    same(p, ['unit', 'drive-gpu', 'drive-software', 'perf-drive']);
    expect(p.decisions[0].parts[0].via).toBe('src/drive/index.js → src/drive/session.js');
  });

  it('5. a module only Fly reaches: unit, Fly on the GPU, its performance project', () => {
    same(plan('src/flight/mode.js'), ['unit', 'fly-gpu', 'perf-flight']);
    same(plan('src/flight/window/paneOptics.js'), ['unit', 'fly-gpu', 'perf-flight']);
  });

  it('6. a shared rendering module: every mode on the GPU, both sets of reference pictures, the performance projects', () => {
    const p = plan('src/sky/atmosphere/froxels.js');
    same(p, SHARED);
    expect(p.decisions[0].parts[0].via).toMatch(/^src\/main\.js → .*src\/sky\/atmosphere\/froxels\.js$/);
  });

  it('7. how the renderer is chosen, a dependency: the full matrix too; the Playwright configuration and the helpers: a regular run', () => {
    for (const f of ['src/render/renderer.js', 'src/render/setupQuality.js', 'pnpm-lock.yaml']) same(plan(f), FULL);
    // (the regular run's projects use the same configuration and helpers on the GPU and on SwiftShader)
    for (const f of ['playwright.config.js', 'tests/helpers/app.js']) same(plan(f), SHARED);
    const pkg = repo.packageJson.current;
    const withBase = (current) => planTests(['package.json'], { ...repo, packageJson: { current, base: pkg } });
    same(withBase({ ...pkg, dependencies: { ...pkg.dependencies, three: '0.188.0' } }), FULL);
    same(withBase({ ...pkg, devDependencies: { ...pkg.devDependencies, '@playwright/test': '^1.66.0' } }), FULL);
    // only a script changed: the suites that run it
    same(withBase({ ...pkg, scripts: { ...pkg.scripts, 'test:perf:drive': `${pkg.scripts['test:perf:drive']} --retries=1` } }), ['perf-drive']);
    const other = withBase({ ...pkg, scripts: { ...pkg.scripts, bench: 'vitest bench' } });
    expect(other.plan).toEqual([]);
    expect(other.notes.join(' ')).toMatch(/"bench" changed/);
    // no base to compare with: a dependency may have changed
    // an opt-in suite's own script: a note, not five hours on SwiftShader
    const optIn = withBase({ ...pkg, scripts: { ...pkg.scripts, 'test:e2e:software:full': 'playwright test --project=software-full --workers=1' } });
    expect(optIn.plan.map((e) => e.id)).not.toContain('full-software');
    expect(optIn.notes.join(' ')).toMatch(/test:e2e:software:full.*opt-in/);
    const unknown = planTests(['package.json'], { ...repo, packageJson: { current: pkg, base: undefined } });
    same(unknown, FULL);
    expect(unknown.plan.every((e) => e.caution)).toBe(true);
  });

  it('8. Python tooling: python', () => {
    for (const f of ['scripts/build_stars.py', 'tests/python/test_stars.py', 'tests/python/requirements.txt']) {
      const p = plan(f);
      expect(ids(p)).toContain('python');
      expect(ids(p).filter((id) => /gpu|software|perf/.test(id))).toEqual([]);
    }
    // the landmark skill's tool: python, and the tests that start it
    const skill = plan('.claude/skills/blender-landmark-model/scripts/skyline_tool.py');
    expect(ids(skill)).toEqual(expect.arrayContaining(['python', 'unit']));
    expect(skill.plan.flatMap((e) => e.specs || [])).toContain('tests/e2e/landmarkChecker.spec.js');
  });

  it("9. city data or models: the map's reference pictures and the map on the GPU", () => {
    for (const f of ['data/overrides.json', 'public/data/slc/buildings.json', 'public/data/sky/stars.bin', 'public/models/lv/bellagio.glb']) {
      const p = plan(f);
      expect(ids(p)).toEqual(expect.arrayContaining(['map-software', 'map-gpu']));
      expect(ids(p).filter((id) => /drive|fly|full|perf/.test(id))).toEqual([]);
    }
    // Drive's own data brings in Drive's suites; Fly's, Fly's
    expect(ids(plan('public/data/lv/roadnet-us93.bin'))).toEqual(expect.arrayContaining(['drive-gpu', 'drive-software']));
    expect(ids(plan('public/models/aircraft/airframe.glb'))).toContain('fly-gpu');
    // a data file the source imports: what the graph says too
    same(plan('data/cities.json'), [...SHARED, 'python']);
  });

  it('10. api: unit', () => {
    same(plan('api/weather.js'), ['unit']);
  });

  it('11. an unknown path: a shared change, named as unrecognised, never "nothing to run"', () => {
    const p = plan('somewhere/new.thing');
    same(p, SHARED);
    expect(p.unrecognised).toEqual(['somewhere/new.thing']);
    expect(p.nothingToRun).toBe(false);
    expect(p.plan.every((e) => e.caution)).toBe(true);
    expect(formatPlan(p)).toMatch(/Unrecognised[\s\S]*somewhere\/new\.thing/);
  });

  it('several files: the union, each suite once with all its reasons', () => {
    const p = plan('src/sky/atmosphere/froxels.js', 'src/drive/session.js', 'docs/x.md', 'tests/e2e/night.spec.js');
    same(p, SHARED);
    expect(new Set(p.plan.map((e) => e.id)).size).toBe(p.plan.length);
    const drive = p.plan.find((e) => e.id === 'drive-software');
    expect(drive.reasons.map((r) => r.file).sort()).toEqual(['src/drive/session.js', 'src/sky/atmosphere/froxels.js']);
    // the changed spec is covered by the whole suites already planned
    expect(p.plan.find((e) => e.id === 'map-gpu').reasons.map((r) => r.file)).toContain('tests/e2e/night.spec.js');
  });
});

describe('the rest of the rules', () => {
  it('runs the suites in order: quick ones first, the opt-in matrix last', () => {
    const order = plan('src/render/renderer.js').plan.map((e) => e.id);
    expect(order[0]).toBe('unit');
    expect(order.indexOf('drive-gpu')).toBeLessThan(order.indexOf('drive-software'));
    expect(order.slice(-4).sort()).toEqual(['fly-software', 'full-software', 'perf-software', 'webgpu-software']);
  });

  it('the seam modules the map loads at boot count as the map', () => {
    same(plan('src/drive/index.js'), SHARED);
    same(plan('src/flight/index.js'), SHARED);
    // index.html loads src/ui/credits.js itself
    same(plan('src/ui/credits.js'), SHARED);
  });

  it('a Drive module that Fly also reaches needs both', () => {
    same(plan('src/drive/timing.js'), ['unit', 'drive-gpu', 'drive-software', 'perf-drive', 'fly-gpu', 'perf-flight']);
  });

  it('source only the tests import: those tests', () => {
    same(plan('src/drive/screens/flash.js'), ['unit']);
    same(plan('src/contracts.d.ts'), ['unit']);
  });

  it('reference pictures: the project that compares them', () => {
    const d = plan('tests/reference/baseline/darwin/drive-km5.png');
    expect(d.plan.map((e) => e.command)).toEqual(['pnpm exec playwright test --project=drive-software tests/e2e/drive.spec.js']);
    same(plan('tests/reference/baseline/darwin/lv-strat-night.png'), ['map-software']);
  });

  it('fixtures: unit, python and the specs that name them', () => {
    const p = plan('tests/fixtures/eclipses.json');
    expect(ids(p)).toEqual(expect.arrayContaining(['unit', 'python']));
    expect(p.plan.flatMap((e) => e.specs || [])).toContain('tests/e2e/eclipse.spec.js');
  });

  it('a deleted spec runs nothing; a deleted source file is a cautious shared change', () => {
    const gone = { ...repo, deleted: new Set(['tests/e2e/gone.spec.js', 'src/sky/gone.js']) };
    expect(planTests(['tests/e2e/gone.spec.js'], gone).plan).toEqual([]);
    const src = planTests(['src/sky/gone.js'], gone);
    same(src, SHARED);
    expect(src.plan.every((e) => e.caution)).toBe(true);
  });

  it('tools: nothing unless a test imports them', () => {
    expect(plan('tools/night-probe.mjs').plan).toEqual([]);
    same(plan('tools/atmosphere/compare-oracle.mjs'), ['unit']);
  });

  it('never "nothing to run" for a source file, a spec or a path no rule knows', () => {
    const quiet = RULES.filter((r) => r.suites && !r.suites.length && !r.importers && !r.mentions);
    const deliberate = (f) => quiet.some((r) => r.match.some((m) => globRe(m).test(f)));
    for (const f of repo.files) {
      if (deliberate(f) || /^(tools|\.claude)\//.test(f)) continue;
      expect(planTests([f], repo).plan.length, f).toBeGreaterThan(0);
    }
  });

  it('warns when a suite\'s script is missing from package.json', () => {
    const p = planTests(['pnpm-lock.yaml'], { ...repo, scripts: { ...repo.scripts, 'test:webgpu': undefined } });
    expect(p.warnings.join(' ')).toMatch(/no script "test:webgpu"/);
  });
});

describe('the pieces', () => {
  it('reads static, dynamic, worker and glob imports', () => {
    const files = ['src/a.js', 'src/b.js', 'src/c.js', 'src/w.worker.js', 'data/flights/lv/cifp-1.json', 'src/d/index.js'];
    const src = `import { x } from './b.js';\nimport {\n  y,\n} from "./d";\nconst c = await import('./c.js');\n` +
      `new Worker(new URL('./w.worker.js', import.meta.url));\nimport.meta.glob('../data/flights/*/cifp-*.json');\nimport * as THREE from 'three';`;
    expect(parseImports('src/a.js', src, new Set(files), files)).toEqual([
      { to: 'src/b.js', dynamic: false }, { to: 'src/d/index.js', dynamic: false }, { to: 'src/c.js', dynamic: true },
      { to: 'src/w.worker.js', dynamic: false }, { to: 'data/flights/lv/cifp-1.json', dynamic: false },
    ]);
  });

  it("reads the Playwright projects from the config's text as from the config", () => {
    const text = parseProjectsText(fs.readFileSync(path.join(ROOT, 'playwright.config.js'), 'utf8'));
    expect(text.map((p) => p.name)).toEqual(repo.projects.map((p) => p.name));
    for (const p of repo.projects) {
      const t = text.find((x) => x.name === p.name);
      expect(t.testMatch.map(String), p.name).toEqual(p.testMatch.map(String));
      expect(t.testIgnore.map(String), p.name).toEqual(p.testIgnore.map(String));
    }
  });

  it('parses a playwright command', () => {
    expect(parsePlaywright('playwright test --project=gpu-ab perf.ab --workers=1')).toEqual({ projects: ['gpu-ab'], filters: ['perf.ab'], flags: ['--workers=1'] });
    expect(parsePlaywright('vitest run')).toBe(null);
  });

  it('globs', () => {
    expect(globRe('docs/**').test('docs/a/b.md')).toBe(true);
    expect(globRe('**/*.md').test('README.md')).toBe(true);
    expect(globRe('**/*.md').test('a/b/c.md')).toBe(true);
    expect(globRe('public/data/*/roadnet*').test('public/data/lv/roadnet-us93.bin')).toBe(true);
    expect(globRe('public/data/*/roadnet*').test('public/data/lv/x/roadnet.bin')).toBe(false);
    expect(globRe('data/derived/*/{roads,traffic}_report*').test('data/derived/lv/traffic_report.json')).toBe(true);
  });

  it('parses its arguments', () => {
    expect(parseArgs(['--files', 'a', 'b', '--json'])).toMatchObject({ files: ['a', 'b'], json: true });
    expect(parseArgs(['--base', 'main', '--run'])).toMatchObject({ base: 'main', run: true });
    expect(() => parseArgs(['--nope'])).toThrow(/unknown/);
  });

  it('--run stops at the first failure', () => {
    const lines = [];
    const p = { plan: [
      { id: 'a', title: 'a', command: 'node -e "process.exit(0)"' },
      { id: 'b', title: 'b', command: 'node -e "process.exit(3)"' },
      { id: 'c', title: 'c', command: 'node -e "process.exit(0)"' },
    ] };
    expect(runPlan(p, { stdio: 'ignore', log: (s) => lines.push(s) })).toBe(3);
    expect(lines.join('\n')).toMatch(/FAILED[\s\S]*not run: c/);
  });
});
