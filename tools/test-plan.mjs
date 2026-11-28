// Which test suites a change needs (node tools/test-plan.mjs [--base <ref>] [--files <path>...] [--json] [--run]).
//
// The suites take from 30 s (unit) to about 7 hours (the full software matrix), and nothing runs them for us: whoever
// opens a pull request runs them on their own machine and lists what ran (CLAUDE.md). This reads what changed and
// says which suites that needs, each with its command, a rough duration and the changed files that brought it in,
// then what it leaves out and why. A partial run where that is enough, the full one only where it is needed.
//
//   --base <ref>   compare the working tree (uncommitted and untracked files included) with <ref>. Default: the merge
//                  base with the upstream default branch (upstream/HEAD, else origin/HEAD, else their main or master,
//                  else a local main or master; failing all of those, HEAD, so only uncommitted work counts)
//   --files a b c  plan for these paths instead of asking git
//   --json         the plan as JSON
//   --run          run the planned commands in order, stopping at the first failure
//   --help
//
// How it decides: the rule table (RULES, below) maps each changed path to suites; the first rule that matches wins.
// For source under src/ it follows the source's own imports (static, import(), new URL(..., import.meta.url) and
// import.meta.glob) from the three modes' entry points: a module the map reaches needs every mode's suites (Drive and
// Fly run on the map's page, renderer, sky and weather), one only Drive reaches needs Drive's, one only Fly reaches
// Fly's. A path no rule knows is planned as a shared change and named, so the table can be extended: this never
// answers "nothing to run" for a path it does not understand. Where it is unsure it runs more, and says so.
//
// The decision is a pure function, planTests(paths, repo); loadRepo() and changedFiles() do the reading.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// ---------------------------------------------------------------------------------------------------------------------
// The suites, in the order a plan runs them: quick feedback first, the GPU's functional suites before the long software
// ones, the timing projects together (they want a quiet machine), the opt-in software matrix last. Minutes are rough,
// from an Apple M4 on a quiet machine.
export const SUITES = [
  { id: 'unit', title: 'Unit tests (Vitest)', command: 'pnpm test:unit', minutes: 0.5,
    whenNeeded: 'source, api, unit tests, data, and tools unit tests import' },
  { id: 'python', title: 'Python pipelines (pytest)', command: 'pnpm test:py', minutes: 1.25,
    whenNeeded: 'Python, its tests, and the committed data and models it checks' },
  { id: 'fly-gpu', title: 'Fly on the GPU', command: 'pnpm test:flight:gpu', minutes: 7,
    whenNeeded: 'what Fly reaches (and the map, which Fly runs on), and its data' },
  { id: 'drive-gpu', title: 'Drive on the GPU', command: 'pnpm test:e2e:drive', minutes: 10,
    whenNeeded: 'what Drive reaches (and the map, which Drive runs on), and its data' },
  { id: 'map-software', title: 'Map reference pictures, software renderer', command: 'pnpm test:e2e', minutes: 10,
    whenNeeded: "what the map reaches, city data and models, and the map's reference pictures" },
  { id: 'map-gpu', title: 'Map on the GPU', command: 'pnpm exec playwright test --project=gpu-functional', minutes: 35,
    whenNeeded: 'what the map reaches, and city data and models' },
  { id: 'perf-ab', title: 'Performance: classic against new renderer', command: 'pnpm test:perf:ab', minutes: 8, quiet: true,
    whenNeeded: 'what the map reaches' },
  { id: 'perf-map', title: 'Performance: map timing', command: 'pnpm test:perf', minutes: 7, quiet: true,
    whenNeeded: 'what the map reaches, and its timing baseline' },
  { id: 'perf-drive', title: "Performance: Drive's per-frame JavaScript", command: 'pnpm test:perf:drive', minutes: 2, quiet: true,
    whenNeeded: 'what Drive reaches (and the map)' },
  { id: 'perf-flight', title: "Performance: Fly's per-frame JavaScript", command: 'pnpm test:perf:flight', minutes: 3, quiet: true,
    whenNeeded: 'what Fly reaches (and the map)' },
  { id: 'drive-software', title: "Drive's reference pictures, software renderer", command: 'pnpm test:e2e:drive:software', minutes: 70,
    whenNeeded: "what Drive reaches (and the map), Drive's data, and its reference pictures" },
  // the full software matrix: opt-in
  { id: 'full-software', title: 'Full software matrix: every map spec on SwiftShader', command: 'pnpm test:e2e:software:full', minutes: 300, optIn: true,
    whenNeeded: OPT_IN() },
  { id: 'fly-software', title: 'Fly on the software renderer', command: 'pnpm test:e2e:flight', minutes: 82, optIn: true, whenNeeded: OPT_IN() },
  { id: 'webgpu-software', title: 'Software WebGPU', command: 'pnpm test:webgpu', minutes: 16, optIn: true, whenNeeded: OPT_IN() },
  { id: 'perf-software', title: 'Timing on the software renderer', command: 'pnpm test:perf:software', minutes: 24, optIn: true, quiet: true,
    whenNeeded: OPT_IN() },
];
function OPT_IN() {
  return 'how the renderer and its backends are chosen, and dependency versions (opt-in)';
}

const SHARED = ['unit', 'map-gpu', 'drive-gpu', 'fly-gpu', 'map-software', 'drive-software',
  'perf-ab', 'perf-map', 'perf-drive', 'perf-flight'];
const FULL = [...SHARED, 'full-software', 'fly-software', 'webgpu-software', 'perf-software'];
const DRIVE = ['unit', 'drive-gpu', 'drive-software', 'perf-drive'];
const FLY = ['unit', 'fly-gpu', 'perf-flight'];
const MAP_DATA = ['unit', 'python', 'map-software', 'map-gpu'];
const DRIVE_DATA = ['unit', 'python', 'drive-gpu', 'drive-software'];
const FLY_DATA = ['unit', 'python', 'fly-gpu'];

// Where the three modes start. The map's closure does not follow the import() calls made inside src/drive or
// src/flight: those load a mode on first entry, and what they reach belongs to that mode.
export const MODES = {
  map: { entries: ['index.html', 'src/main.js'], lazyInside: ['src/drive/', 'src/flight/'] },
  drive: { entries: ['src/drive/index.js'] },
  fly: { entries: ['src/flight/index.js'] },
};

// ---------------------------------------------------------------------------------------------------------------------
// The rules. The first whose pattern matches a path decides for it. Patterns are globs: ** any depth, * within one
// folder, {a,b} either. A rule names its suites, or how to work them out:
//   graph        follow the imports (src/)
//   spec         the changed spec alone, on the projects that run it (tests/e2e/)
//   asSpec       a named spec, on the projects that run it
//   golden       a reference picture: the suite or spec that compares it
//   packageJson  dependencies → the full matrix; only scripts → the suites whose script changed
// and may add to them:
//   importers    the unit tests and browser specs whose imports reach the file
//   mentions     the tests that name the file (a fixture, a Python tool started by a test)
//   alsoGraph    what the graph says too, when source imports the file (data/cities.json, Fly's procedure files)
export const RULES = [
  // Nothing reads documentation when the tests run. (Checked: no test opens a .md file.)
  { match: ['docs/**', '**/*.md', 'LICENSE', '**/LICENSE', '**/LICENSE.*'], suites: [],
    why: 'documentation: no test reads it' },

  // How the renderer and its backend (WebGPU or WebGL2) and quality level are chosen: only the full matrix runs every
  // backend in every mode, on the GPU and in software.
  { match: ['src/render/renderer.js', 'src/render/setupQuality.js'], suites: FULL,
    why: 'chooses the renderer, its backend and the quality level: every backend on every project' },
  // Which specs each project runs, how its browser starts, and what every browser spec is written with. The projects
  // of a regular run use the same configuration and helpers on the GPU and on SwiftShader (the reference pictures), so
  // they show a mistake in either; the opt-in matrix would repeat that for seven hours (the owner's call, 28 November
  // 2026: full runs for what only they can show). Run it by hand after a change to the software projects' own flags
  // or timeouts.
  { match: ['playwright.config.js'], suites: SHARED, why: 'decides what every Playwright project runs and how' },
  { match: ['tests/helpers/**'], suites: SHARED, why: 'a helper of the browser specs of every project' },
  // A dependency (three, Vite, Playwright and its browser) or Node itself can change behaviour anywhere.
  { match: ['pnpm-lock.yaml', '.nvmrc'], suites: FULL, why: 'a dependency or Node version' },
  { match: ['package.json'], how: 'packageJson', why: 'package.json' },

  // Configuration of single tools.
  { match: ['playwright.gpu-dev.config.js'], suites: [],
    why: 'runs one spec against a build already served, for iterating; no suite uses it' },
  { match: ['vitest.config.js'], suites: ['unit'], why: "Vitest's configuration" },
  // vite.config.js only adds a dev middleware today, but the production build every browser suite serves reads it.
  { match: ['vite.config.js', 'index.html'], suites: SHARED,
    why: 'the build and the page every browser suite serves' },
  { match: ['.gitignore', '.github/**', 'vercel.json', '.claude/settings*.json'], suites: [],
    why: 'repository, deployment or agent settings: no local suite reads them (the ci workflow is started by hand)' },

  // Tests.
  { match: ['tests/unit/**'], suites: ['unit'], why: 'a unit test or its fixture' },
  { match: ['tests/e2e/**'], how: 'spec', why: 'a browser spec' },
  { match: ['tests/reference/baseline/**'], how: 'golden', why: 'a reference picture' },
  { match: ['tests/reference/screenshot.css'], suites: ['map-software'], why: "styles the map's page reference pictures" },
  { match: ['tests/reference/perf/budgets.json'], how: 'asSpec', spec: 'tests/e2e/perf.budgets.spec.js',
    why: 'the performance budgets perf.budgets.spec.js checks' },
  { match: ['tests/reference/perf/timing/**'], suites: ['perf-map'], why: "this machine's timing baseline" },
  { match: ['tests/reference/bench/**'], how: 'asSpec', spec: 'tests/e2e/bench.spec.js', why: "bench.spec.js's records" },
  // Fixtures and references are read by unit, Python and some browser specs: those that name the file are added.
  { match: ['tests/fixtures/**', 'tests/reference/**'], suites: ['unit', 'python'], mentions: true,
    why: 'a fixture or reference the unit and Python tests read' },
  { match: ['tests/python/**'], suites: ['python'], why: 'a Python test' },
  { match: ['tests/bench/**'], suites: [], why: 'a micro-benchmark, reported and not gated (`pnpm bench`)' },
  { match: ['tests/live/**'], suites: [], why: 'calls the real weather services (`pnpm test:live`, by hand or daily on GitHub)' },
  { match: ['tests/manual/**'], suites: [], why: 'a hand-run GPU script, not part of any suite' },

  // The weather function: its unit tests, and the browser specs that load its handler (tests/helpers/weatherRoutes.js).
  { match: ['api/**'], suites: ['unit'], importers: true, why: 'the weather function' },

  // Source.
  { match: ['src/**/*.d.ts'], suites: ['unit'], why: 'types only: nothing loads them at run time' },
  { match: ['src/**'], how: 'graph', why: 'source' },

  // Blender sources of the building models: the app loads the GLBs built from them, under public/models.
  { match: ['landmarks/**'], suites: [], why: 'a Blender source of a model; the GLB built from it has its own rule' },

  // Python tooling: the pipelines, the model builders, the landmark skill. Tests that start the file are added
  // (tests/unit/landmarkTool.test.js and landmarkChecker.spec.js start the skill's skyline_tool.py).
  { match: ['**/*.py', 'scripts/**', 'tests/python/requirements.txt'], suites: ['python'], mentions: true,
    why: 'Python tooling' },
  // The landmark skill's other files: what imports or names them.
  { match: ['.claude/**'], suites: [], importers: true, mentions: true, why: "an agent skill's file" },

  // Data and models. Drive's own data first, then Fly's, then the city's.
  { match: ['public/data/*/corridor/**', 'public/data/*/traffic/**', 'public/data/*/billboards*', 'public/textures/billboards/**'],
    suites: [...DRIVE_DATA, 'fly-gpu'], alsoGraph: true, why: "Drive's roadside data, which Fly also draws" },
  { match: ['public/data/drive/**', 'public/models/drive/**', 'models/drive/**', 'public/data/*/roadnet*',
    'public/data/*/routes*', 'public/data/*/signs-*', 'public/data/*/barriers*', 'public/data/*/lamps-drive*',
    'public/data/*/lamp-cells*', 'data/corridor_overrides.json', 'data/sign_denylist.txt', 'data/lamp_types.json',
    'data/derived/*/{roads,roadside,corridor,traffic,valley_traffic,billboards}_report*', 'data/derived/*/terrain_patch*'],
  suites: DRIVE_DATA, alsoGraph: true, why: "Drive's data or models" },
  { match: ['public/models/aircraft/**', 'models/aircraft/**', 'data/flights/**', 'public/data/*/flights/**',
    'public/data/*/airport*', 'public/textures/pane/**'],
  suites: FLY_DATA, alsoGraph: true, why: "Fly's data or models" },
  // The city: buildings, terrain, imagery, lights, sky data. Drive and Fly draw it too, but the map's suites load
  // every one of these files and compare its pictures.
  { match: ['data/**', 'models/**', 'public/**'], suites: MAP_DATA, alsoGraph: true, why: 'city data or models' },

  // Hand-run tools: only what a test imports from them matters.
  { match: ['tools/**'], suites: [], importers: true, mentions: true, why: 'a hand-run tool' },
];

// ---------------------------------------------------------------------------------------------------------------------
// The decision: changed paths and a description of the repository (loadRepo) → a plan.

/**
 * @param {string[]} changed repository-relative paths
 * @param {object} repo from loadRepo(): files, imports, texts, projects, scripts, packageJson, deleted
 */
export function planTests(changed, repo) {
  const files = [...new Set(changed.map(norm).filter(Boolean))].sort();
  const suites = describeSuites(repo);
  const ctx = makeContext(repo, suites);
  const want = new Map(); // suite id → reasons
  const specWant = new Map(); // project → Map(spec → reasons)
  const alsoOn = new Map(); // opt-in project → changed specs it would also run
  const unrecognised = [];
  const decisions = [];
  for (const file of files) {
    const rule = RULES.find((r) => r.match.some((m) => globRe(m).test(file)));
    const parts = rule ? decide(file, rule, ctx) : [{ suites: SHARED, caution: true,
      why: 'no rule knows this path: planned as a shared change, out of caution' }];
    if (!rule) unrecognised.push(file);
    decisions.push({ file, rule: rule ? rule.match[0] : null, parts });
    for (const p of parts) {
      const reason = { file, why: p.why, ...(p.via ? { via: p.via } : {}), ...(p.caution ? { caution: true } : {}) };
      for (const id of p.suites || []) add(want, id, reason);
      for (const s of p.specs || []) {
        const runs = s.projects ? { run: s.projects, also: [] } : ctx.projectsFor(s.spec);
        if (!runs.run.length) continue;
        for (const project of runs.run) {
          if (!specWant.has(project)) specWant.set(project, new Map());
          add(specWant.get(project), s.spec, { ...reason, ...(runs.unknown?.includes(project) ? { caution: true } : {}) });
        }
        for (const project of runs.also) add(alsoOn, project, s.spec);
      }
    }
  }

  // the plan: whole suites, then the changed specs on projects no planned suite already covers
  const plan = [];
  suites.forEach((s, i) => { if (want.has(s.id)) plan.push(entry(s, want.get(s.id), i)); });
  for (const [project, specs] of specWant) {
    const owner = ctx.suiteOf(project);
    const ownerIndex = owner ? suites.indexOf(owner) : suites.length;
    for (const [spec, reasons] of specs) {
      const cover = plan.find((e) => !e.specs && e.projects.includes(project) &&
        (!e.filters.length || e.filters.some((f) => new RegExp(f).test(spec))));
      if (cover) { specs.delete(spec); cover.reasons.push(...reasons.map((r) => ({ ...r, why: `${r.why} (${spec})` }))); }
    }
    if (!specs.size) continue;
    const list = [...specs.keys()].sort();
    const flags = owner ? owner.flags : [];
    const total = ctx.specsOn(project).length || list.length;
    const minutes = owner ? Math.max(1, Math.ceil(owner.minutes * list.length / total)) : null;
    plan.push({
      id: `${project}:specs`, title: `${project}, the changed spec${list.length > 1 ? 's' : ''} only`,
      command: ['pnpm exec playwright test', `--project=${project}`, ...flags, ...list].join(' '),
      minutes, quiet: !!owner?.quiet, projects: [project], filters: [], specs: list,
      reasons: [...specs.values()].flat(), order: ownerIndex + 0.5,
    });
  }
  plan.sort((a, b) => a.order - b.order);
  for (const e of plan) e.caution = e.reasons.every((r) => r.caution);

  const skipped = suites.filter((s) => !want.has(s.id)).map((s) => {
    const partial = s.projects.filter((p) => specWant.get(p)?.size);
    const why = partial.length ? `only the changed spec(s) run on ${partial.join(', ')}; the whole suite is for ${s.whenNeeded}`
      : `for ${s.whenNeeded}; nothing here is`;
    return { id: s.id, title: s.title, command: s.command, minutes: s.minutes, why };
  });
  for (const [project, specs] of alsoOn) {
    const owner = ctx.suiteOf(project);
    if (owner && want.has(owner.id)) continue;
    const list = [...new Set(specs)].sort();
    ctx.notes.add(`also run on ${project} (${owner ? `${owner.command}, ` : ''}opt-in), left out: ${short(list)}`);
  }
  const warnings = [];
  for (const e of plan) {
    const s = suites.find((x) => x.id === e.id);
    if (s?.missingScript) warnings.push(`${e.id}: package.json has no script "${s.missingScript}" (being added?); its command will fail until it exists`);
  }
  const minutes = plan.reduce((t, e) => t + (e.minutes || 0), 0);
  const allNothing = files.length && !plan.length;
  return {
    files, plan: plan.map(({ order, filters, projects, ...e }) => e), skipped, unrecognised, minutes,
    nothingToRun: !plan.length,
    summary: !files.length ? 'No changed files: nothing to run.'
      : allNothing ? `Nothing needs to run: ${describeNothing(decisions)}.`
        : `${plan.length} suite${plan.length > 1 ? 's' : ''} to run, about ${fmtMinutes(minutes)}` +
          (plan.some((e) => e.quiet) ? ' (the performance ones on a quiet machine)' : '') + '.',
    notes: [...ctx.notes], warnings, decisions,
  };
}

function entry(s, reasons, i) {
  return { id: s.id, title: s.title, command: s.command, minutes: s.minutes, quiet: !!s.quiet, optIn: !!s.optIn,
    projects: s.projects, filters: s.filters, reasons, order: i };
}

function describeNothing(decisions) {
  const whys = [...new Set(decisions.flatMap((d) => d.parts.map((p) => p.why)))];
  return whys.length === 1 && whys[0].startsWith('documentation') ? 'every changed file is documentation'
    : `every changed file is ${whys.join('; ')}`;
}

function add(map, key, reason) {
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(reason);
}

// One rule applied to one file → parts: { suites, specs, why, caution }
function decide(file, rule, ctx) {
  const parts = [];
  const deleted = ctx.repo.deleted?.has(file);
  switch (rule.how) {
    case 'graph': parts.push(...ctx.graphVerdict(file, true)); break;
    case 'spec': parts.push(...specVerdict(file, ctx, deleted)); break;
    case 'asSpec': parts.push({ specs: [{ spec: rule.spec }], why: rule.why }); break;
    case 'golden': {
      // the drive's goldens (drive-*.png) are compared by drive.spec.js on drive-software only; the rest by the map's
      // software project (baseline, skyLight, clouds and others compare where a golden exists)
      if (/^drive[-.]/.test(path.basename(file))) parts.push({ specs: [{ spec: 'tests/e2e/drive.spec.js', projects: ['drive-software'] }], why: "a Drive reference picture" });
      else parts.push({ suites: ['map-software'], why: "a map reference picture" });
      break;
    }
    case 'packageJson': parts.push(...packageVerdict(ctx)); break;
    default: parts.push({ suites: rule.suites, why: rule.why });
  }
  if (rule.importers) parts.push(...ctx.graphVerdict(file, false));
  if (rule.alsoGraph) parts.push(...ctx.graphVerdict(file, false).filter((p) => !p.caution));
  if (rule.mentions) {
    const m = ctx.mentionVerdict(file);
    if (m.length) parts.push(...m);
    else if (rule.suites?.length && /^tests\/(fixtures|reference)\//.test(file)) {
      parts[0] = { ...parts[0], caution: true, why: `${rule.why}; no test names it, so unit and Python run out of caution` };
    }
  }
  return parts.filter((p) => p.suites?.length || p.specs?.length || parts.length === 1);
}

function specVerdict(file, ctx, deleted) {
  if (ctx.isSpec(file)) {
    if (deleted) return [{ suites: [], why: 'a deleted browser spec: nothing left to run for it' }];
    return [{ specs: [{ spec: file }], why: 'a changed browser spec' }];
  }
  // a module beside the specs: the specs that import it
  const v = ctx.graphVerdict(file, false);
  if (v.length) return v;
  return [{ suites: SHARED, caution: true, why: 'a file beside the browser specs that no project runs and no spec imports: out of caution' }];
}

function packageVerdict(ctx) {
  const { current, base } = ctx.repo.packageJson || {};
  if (!current || base === undefined) return [{ suites: FULL, caution: true, why: 'package.json changed and the tool cannot tell whether a dependency did: out of caution' }];
  if (base === null) return [{ suites: FULL, why: 'package.json is new' }];
  const keys = new Set([...Object.keys(current), ...Object.keys(base)]);
  const changed = [...keys].filter((k) => JSON.stringify(current[k]) !== JSON.stringify(base[k]));
  if (!changed.length) return [{ suites: [], why: 'no field changed (formatting only)' }];
  if (changed.some((k) => k !== 'scripts')) {
    return [{ suites: FULL, why: `its ${changed.join(', ')} changed (dependencies, or how the project runs)` }];
  }
  const names = [...new Set([...Object.keys(current.scripts || {}), ...Object.keys(base.scripts || {})])]
    .filter((n) => (current.scripts || {})[n] !== (base.scripts || {})[n]);
  const parts = [];
  for (const n of names) {
    // a regular suite whose command changed is run; an opt-in one (hours on SwiftShader) is not planned for its
    // command's sake: its listing shows the command starts
    const mine = ctx.suites.filter((s) => s.script === n);
    const ids = mine.filter((s) => !s.optIn).map((s) => s.id);
    if (ids.length) parts.push({ suites: ids, why: `its package.json script "${n}" changed` });
    for (const o of mine.filter((s) => s.optIn)) ctx.notes.add(`package.json script "${n}" changed: an opt-in suite, not planned for that alone; \`${o.command} --list\` shows it starts`);
    if (!mine.length) ctx.notes.add(`package.json script "${n}" changed; no planned suite runs it (run it by hand if it matters)`);
  }
  return parts.length ? parts : [{ suites: [], why: `only scripts no suite runs changed (${names.join(', ')})` }];
}

// ---------------------------------------------------------------------------------------------------------------------
// The suites as this checkout defines them: which Playwright projects each command runs (read from package.json's
// scripts, so a project renamed or added there is followed), its extra flags and positional filters.
function describeSuites(repo) {
  const scripts = repo.scripts || {};
  return SUITES.map((s) => {
    let cmd = s.command, script = null, missingScript = null;
    const m = /^pnpm (?:run )?([\w:.-]+)$/.exec(cmd);
    if (m) {
      script = m[1];
      if (scripts[script] != null) cmd = scripts[script];
      else missingScript = script;
    }
    const pw = parsePlaywright(cmd);
    return { ...s, script, missingScript: repo.scripts ? missingScript : null,
      projects: pw?.projects || [], filters: pw?.filters || [], flags: pw?.flags || [] };
  });
}

export function parsePlaywright(cmd) {
  const m = /(?:^|\s)playwright test(?:\s+(.*))?$/.exec(cmd.trim());
  if (!m) return null;
  const out = { projects: [], filters: [], flags: [] };
  for (const t of (m[1] || '').split(/\s+/).filter(Boolean)) {
    if (t.startsWith('--project=')) out.projects.push(t.slice(10));
    else if (/^--(workers|retries|repeat-each|max-failures)=/.test(t)) out.flags.push(t);
    else if (t.startsWith('-')) continue;
    else out.filters.push(t);
  }
  return out;
}

function makeContext(repo, suites) {
  const notes = new Set();
  const projects = repo.projects || [];
  const e2e = (repo.files || []).filter((f) => f.startsWith('tests/e2e/'));
  const matches = (p, file) => {
    const abs = '/' + file;
    const tm = p.testMatch?.length ? p.testMatch : [/\.(spec|test)\.[cm]?[jt]sx?$/];
    return file.startsWith((repo.testDir || 'tests/e2e') + '/') && tm.some((r) => r.test(abs)) && !(p.testIgnore || []).some((r) => r.test(abs));
  };
  const suiteOf = (project) => suites.find((s) => s.projects.includes(project) && !s.filters.length) ||
    suites.find((s) => s.projects.includes(project));
  const isSpec = (file) => projects.some((p) => matches(p, file));
  const specsOn = (project) => { const p = projects.find((x) => x.name === project); return p ? e2e.filter((f) => matches(p, f)) : []; };
  // a spec runs on every project of the default plan that matches it; on an opt-in project only when no default one
  // does; on a project no suite knows, out of caution
  const projectsFor = (spec) => {
    const all = projects.filter((p) => matches(p, spec)).map((p) => p.name);
    const unknown = all.filter((p) => !suiteOf(p));
    const regular = all.filter((p) => suiteOf(p) && !suiteOf(p).optIn);
    const optIn = all.filter((p) => suiteOf(p)?.optIn);
    if (regular.length) return { run: [...regular, ...unknown], also: optIn, unknown };
    return { run: [...optIn, ...unknown], also: [], unknown };
  };
  if (!graphs.has(repo)) graphs.set(repo, buildGraph(repo, isSpec));
  const g = graphs.get(repo);

  // what the imports say about one file. forSource: a src/ file reached by nothing is a cautious shared change
  const graphVerdict = (file, forSource) => {
    const labels = g.labels.get(file) || new Set();
    const chain = (mode) => g.chain(mode, file).join(' → ');
    if (labels.has('map')) {
      return [{ suites: SHARED, why: "the map reaches it, and Drive and Fly run on the map's page", via: chain('map') }];
    }
    const parts = [];
    if (labels.has('drive')) parts.push({ suites: DRIVE, why: 'only Drive reaches it', via: chain('drive') });
    if (labels.has('fly')) parts.push({ suites: FLY, why: 'only Fly reaches it', via: chain('fly') });
    if (parts.length) return parts;
    const specs = [...labels].filter((l) => l.startsWith('spec:')).map((l) => l.slice(5));
    if (labels.has('unit')) parts.push({ suites: ['unit'], why: 'unit tests import it' });
    if (specs.length) parts.push({ specs: specs.map((spec) => ({ spec })), why: 'browser specs import it' });
    if (parts.length) return forSource ? [{ suites: ['unit'], why: 'source no mode reaches' }, ...parts] : parts;
    if (!forSource) return [];
    if (repo.deleted?.has(file)) return [{ suites: SHARED, caution: true, why: 'deleted source: the current imports cannot say who used it, out of caution' }];
    return [{ suites: SHARED, caution: true, why: 'source that no mode, test or spec imports: out of caution' }];
  };

  // the tests that name the file
  const mentionVerdict = (file) => {
    const base = path.basename(file);
    if (base.length < 5) return [];
    const parts = [];
    const unit = [], python = [], specs = new Set();
    for (const [f, text] of Object.entries(repo.texts || {})) {
      if (f === file || f === SELF_TEST || !text.includes(base)) continue;
      if (f.startsWith('tests/python/')) python.push(f);
      const labels = g.labels.get(f) || new Set();
      if (labels.has('unit') || f.startsWith('tests/unit/')) unit.push(f);
      for (const l of labels) if (l.startsWith('spec:')) specs.add(l.slice(5));
    }
    if (unit.length) parts.push({ suites: ['unit'], why: `named by ${short(unit)}` });
    if (python.length) parts.push({ suites: ['python'], why: `named by ${short(python)}` });
    if (specs.size) parts.push({ specs: [...specs].map((spec) => ({ spec })), why: `named by ${short([...specs])}` });
    return parts;
  };
  return { repo, suites, notes, projectsFor, suiteOf, isSpec, specsOn, graphVerdict, mentionVerdict };
}

// this tool's own test names many paths as cases; that is not a test reading them
const SELF_TEST = 'tests/unit/testPlan.test.js';
const graphs = new WeakMap(); // repo → its import graph, built once

const short = (list) => list.length > 2 ? `${list.slice(0, 2).join(', ')} and ${list.length - 2} more` : list.join(' and ');

// Labels per file: map, drive, fly (the modes that reach it), unit (a unit test reaches it), spec:<path>.
function buildGraph(repo, isSpec) {
  const imports = repo.imports || {};
  const files = repo.files || [];
  const labels = new Map();
  const parents = {};
  const walk = (label, roots, follow) => {
    const parent = new Map(roots.map((r) => [r, null]));
    const queue = [...roots];
    while (queue.length) {
      const f = queue.shift();
      if (!labels.has(f)) labels.set(f, new Set());
      labels.get(f).add(label);
      for (const edge of imports[f] || []) {
        if (parent.has(edge.to) || !follow(f, edge)) continue;
        parent.set(edge.to, f);
        queue.push(edge.to);
      }
    }
    return parent;
  };
  for (const [mode, def] of Object.entries(MODES)) {
    const roots = def.entries.filter((e) => imports[e] || files.includes(e));
    const lazy = def.lazyInside || [];
    parents[mode] = walk(mode, roots, (from, edge) => !(edge.dynamic && lazy.some((p) => from.startsWith(p))));
  }
  walk('unit', files.filter((f) => /^tests\/unit\/.*\.test\.[cm]?js$/.test(f)), () => true);
  for (const spec of files.filter(isSpec)) walk(`spec:${spec}`, [spec], () => true);
  const chain = (mode, file) => {
    const p = parents[mode];
    const out = [];
    for (let f = file; f != null && out.length < 12; f = p.get(f)) out.unshift(f);
    return out;
  };
  return { labels, chain };
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading the repository.

const SCAN = /\.(m?js|cjs|html)$/;
const TEXTS = /^tests\/.*\.(m?js|cjs|py)$/;

/** The description planTests needs, read from a checkout. `base` (a commit) lets package.json be compared. */
export async function loadRepo(root, { base } = {}) {
  const files = listFiles(root);
  const fileSet = new Set(files);
  const imports = {}, texts = {};
  for (const f of files) {
    const scan = SCAN.test(f) && !f.startsWith('public/') && !f.startsWith('docs/');
    const text = TEXTS.test(f);
    if (!scan && !text) continue;
    let src;
    try { src = fs.readFileSync(path.join(root, f), 'utf8'); } catch { continue; }
    // what a test names in its code, not in its comments (a helper that cites a tool in a comment does not run it)
    if (text) texts[f] = f.endsWith('.py') ? src : src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[\s;{}])\/\/.*$/gm, '$1');
    if (scan) imports[f] = parseImports(f, src, fileSet, files);
  }
  const pkg = readJson(path.join(root, 'package.json'));
  let baseJson;
  if (base) {
    try { baseJson = JSON.parse(git(root, ['show', `${base}:package.json`])); } catch { baseJson = null; }
  }
  const { projects, testDir, source } = await loadProjects(root);
  const deleted = new Set();
  return { root, files, imports, texts, projects, testDir, projectSource: source, scripts: pkg?.scripts || {},
    packageJson: { current: pkg, base: baseJson }, deleted };
}

/** Imports of one file: [{ to, dynamic }], resolved to repository paths (bare packages are left out). */
export function parseImports(file, src, fileSet, files = [...fileSet]) {
  const out = [];
  const dir = path.posix.dirname(file);
  const push = (spec, dynamic) => {
    const to = resolve(dir, spec, fileSet);
    if (to && !out.some((e) => e.to === to && e.dynamic === dynamic)) out.push({ to, dynamic });
  };
  const patterns = [
    [/\b(?:import|export)\s+(?:type\s+)?[\w*${}\s,]*?\s*from\s*['"]([^'"]+)['"]/g, false],
    [/\bimport\s*['"]([^'"]+)['"]/g, false],
    [/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g, true],
    [/new\s+URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g, false],
    [/<script[^>]*\ssrc=["']([^"']+)["']/g, false],
    [/<link[^>]*\shref=["']([^"']+\.css)["']/g, false],
  ];
  for (const [re, dynamic] of patterns) for (const m of src.matchAll(re)) push(m[1], dynamic);
  // import(`./x/${name}.js`) and import.meta.glob('...'): every file the pattern can name
  const globs = [];
  for (const m of src.matchAll(/\bimport\s*\(\s*`([^`]+)`\s*\)/g)) globs.push([m[1].replace(/\$\{[^}]*\}/g, '*'), true]);
  for (const m of src.matchAll(/import\.meta\.glob\(\s*(\[[^\]]*\]|['"][^'"]+['"])/g)) {
    for (const g of m[1].matchAll(/['"]([^'"]+)['"]/g)) globs.push([g[1], false]);
  }
  for (const [g, dynamic] of globs) {
    if (!g.startsWith('.') && !g.startsWith('/')) continue;
    const re = globRe(g.startsWith('/') ? g.slice(1) : path.posix.normalize(path.posix.join(dir, g)));
    for (const f of files) if (re.test(f) && !out.some((e) => e.to === f)) out.push({ to: f, dynamic });
  }
  return out;
}

function resolve(dir, spec, fileSet) {
  spec = spec.split('?')[0];
  if (!spec.startsWith('.') && !spec.startsWith('/')) return null;
  const p = spec.startsWith('/') ? spec.slice(1) : path.posix.normalize(path.posix.join(dir, spec));
  for (const c of [p, `${p}.js`, `${p}.mjs`, `${p}/index.js`]) if (fileSet.has(c)) return c;
  // a public file served at the root (/textures/x.png → public/textures/x.png)
  if (spec.startsWith('/') && fileSet.has(`public/${p}`)) return `public/${p}`;
  return null;
}

// The Playwright projects: the config itself when @playwright/test is installed, else its text.
async function loadProjects(root) {
  const file = path.join(root, 'playwright.config.js');
  try {
    const cfg = (await import(pathToFileURL(file).href)).default;
    const toList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]).map((x) => (x instanceof RegExp ? x : globRe(String(x).replace(/^\*\*\//, '**/'))));
    return {
      source: 'config',
      testDir: norm(cfg.testDir || 'tests/e2e'),
      projects: (cfg.projects || []).map((p) => ({ name: p.name, testMatch: toList(p.testMatch ?? cfg.testMatch), testIgnore: toList(p.testIgnore ?? cfg.testIgnore) })),
    };
  } catch {
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { return { source: 'none', testDir: 'tests/e2e', projects: [] }; }
    return { source: 'text', testDir: (/testDir:\s*['"]([^'"]+)['"]/.exec(text) || [])[1] || 'tests/e2e', projects: parseProjectsText(text) };
  }
}

/** The projects from playwright.config.js's text: each name with the regular expressions of its testMatch and testIgnore. */
export function parseProjectsText(text) {
  const start = text.indexOf('projects:');
  if (start < 0) return [];
  const body = text.slice(start);
  const chunks = body.split(/\bname:\s*/).slice(1);
  // a regular expression literal, its character classes and escapes included
  const literal = /\/((?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\\n[])+)\/([a-z]*)/y;
  return chunks.map((c) => {
    const name = (/^['"]([^'"]+)['"]/.exec(c) || [])[1];
    // key: /re/  or  key: [/re/, /re/]
    const field = (key) => {
      const m = new RegExp(`\\b${key}:\\s*`).exec(c);
      if (!m) return [];
      let i = m.index + m[0].length;
      const list = c[i] === '[';
      if (list) i++;
      const out = [];
      for (;;) {
        while (/[\s,]/.test(c[i] || '')) i++;
        literal.lastIndex = i;
        const r = literal.exec(c);
        if (!r) break;
        out.push(new RegExp(r[1], r[2]));
        i = literal.lastIndex;
        if (!list) break;
      }
      return out;
    };
    return { name, testMatch: field('testMatch'), testIgnore: field('testIgnore') };
  }).filter((p) => p.name);
}

function listFiles(root) {
  try {
    return git(root, ['ls-files', '-co', '--exclude-standard', '-z']).split('\0').filter(Boolean).map(norm)
      .filter((f) => fs.existsSync(path.join(root, f)));
  } catch {
    const out = [];
    const walk = (d) => {
      for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) {
        if (['node_modules', '.git'].includes(e.name) || e.name.startsWith('dist')) continue;
        const rel = d ? `${d}/${e.name}` : e.name;
        if (e.isDirectory()) walk(rel); else out.push(rel);
      }
    };
    walk('');
    return out;
  }
}

/** The base to compare with: --base, else the merge base with the upstream default branch, else HEAD. */
export function resolveBase(root, ref) {
  const verify = (r) => { try { return git(root, ['rev-parse', '--verify', '--quiet', `${r}^{commit}`]).trim(); } catch { return null; } };
  if (ref) {
    const sha = verify(ref);
    if (!sha) throw new Error(`--base ${ref}: no such commit`);
    return { ref, sha, how: 'as given' };
  }
  const remotes = (() => { try { return git(root, ['remote']).split('\n').filter(Boolean); } catch { return []; } })();
  const candidates = [];
  for (const r of ['upstream', 'origin'].filter((x) => remotes.includes(x))) {
    try { candidates.push(git(root, ['symbolic-ref', '--short', `refs/remotes/${r}/HEAD`]).trim()); } catch { /* not set */ }
    candidates.push(`${r}/main`, `${r}/master`);
  }
  candidates.push('main', 'master');
  for (const c of candidates) {
    if (!verify(c)) continue;
    try {
      const sha = git(root, ['merge-base', 'HEAD', c]).trim();
      return { ref: c, sha, how: 'merge base' };
    } catch { /* unrelated histories */ }
  }
  return { ref: 'HEAD', sha: verify('HEAD'), how: 'no upstream branch found: uncommitted work only' };
}

/** Paths that differ between `base` and the working tree, uncommitted and untracked files included. */
export function changedFiles(root, base) {
  const diff = git(root, ['diff', '--name-only', '--no-renames', '-z', base]).split('\0');
  const untracked = git(root, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0');
  return [...new Set([...diff, ...untracked].filter(Boolean).map(norm))].sort();
}

function git(root, args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function norm(p) {
  return String(p).trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

const globCache = new Map();
/** A glob as a regular expression over a whole repository path. */
export function globRe(glob) {
  if (globCache.has(glob)) return globCache.get(glob);
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i += 1; }
    } else if (c === '*') re += '[^/]*';
    else if (c === '?') re += '[^/]';
    else if (c === '{') {
      const end = glob.indexOf('}', i);
      re += `(?:${glob.slice(i + 1, end).split(',').map((s) => s.replace(/[.+^$()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('|')})`;
      i = end;
    } else re += c.replace(/[.+^$()|[\]\\]/g, '\\$&');
  }
  const out = new RegExp(`^${re}$`);
  globCache.set(glob, out);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Output.

export function fmtMinutes(m) {
  if (m == null) return '?';
  if (m < 1) return `${Math.round(m * 60)} s`;
  if (m < 60) return `${Math.round(m)} min`;
  const h = Math.floor(m / 60), r = Math.round(m - h * 60);
  return r ? `${h} h ${r} min` : `${h} h`;
}

export function formatPlan(p, { base } = {}) {
  const lines = [];
  const head = base ? (base.how === 'files' ? 'the paths given'
    : `the working tree against ${base.ref} (${base.how}${base.sha ? `, ${base.sha.slice(0, 7)}` : ''}), uncommitted and untracked files included`) : null;
  lines.push(`Test plan for ${p.files.length} changed file${p.files.length === 1 ? '' : 's'}${head ? `: ${head}` : ''}`);
  lines.push('');
  lines.push(p.summary);
  // the reasons behind the longest suites first
  const cost = (x) => (x.suites || []).reduce((t, id) => t + (SUITES.find((s) => s.id === id)?.minutes || 0), 0) + (x.specs?.length || 0);
  const why = groupReasons(p.decisions.flatMap((d) => d.parts.map((x) => ({ file: d.file, why: x.why, via: x.via, weight: cost(x) }))));
  if (why.length) {
    lines.push('');
    lines.push('Why:');
    for (const r of why.slice(0, 12)) lines.push(`  - ${r}`);
    if (why.length > 12) lines.push(`  - and ${why.length - 12} more (--json lists every file)`);
  }
  if (p.plan.length) {
    lines.push('');
    lines.push('Run, in this order:');
    p.plan.forEach((e, i) => {
      const tags = [fmtMinutes(e.minutes) === '?' ? null : `about ${fmtMinutes(e.minutes)}`, e.quiet ? 'quiet machine' : null,
        e.optIn ? 'opt-in matrix' : null, e.caution ? 'out of caution' : null].filter(Boolean);
      const files = [...new Set(e.reasons.map((r) => r.file))];
      lines.push(`  ${i + 1}. ${e.title} [${tags.join(', ')}]`);
      lines.push(`     ${e.command}`);
      lines.push(`     for ${files.length > 4 ? `${files.slice(0, 4).join(', ')} and ${files.length - 4} more` : files.join(', ')}`);
    });
  }
  if (p.skipped.length) {
    lines.push('');
    lines.push('Not in the plan:');
    for (const s of p.skipped) lines.push(`  - ${s.title} (${s.command}, about ${fmtMinutes(s.minutes)}): ${s.why}`);
  }
  if (p.unrecognised.length) {
    lines.push('');
    lines.push('Unrecognised (no rule knows these; planned as shared changes. Add a rule to tools/test-plan.mjs):');
    for (const f of p.unrecognised.slice(0, 20)) lines.push(`  - ${f}`);
    if (p.unrecognised.length > 20) lines.push(`  - and ${p.unrecognised.length - 20} more`);
  }
  const extra = [...p.notes, ...p.warnings];
  if (extra.length) {
    lines.push('');
    lines.push('Notes:');
    for (const n of extra) lines.push(`  - ${n}`);
  }
  return lines.join('\n');
}

// "a reason: file, file and N more", one line per distinct reason
function groupReasons(reasons) {
  const by = new Map();
  for (const r of reasons) {
    const key = r.why;
    if (!by.has(key)) by.set(key, { files: [], weight: 0, via: r.via });
    const g = by.get(key);
    if (!g.files.includes(r.file)) g.files.push(r.file);
    g.weight = Math.max(g.weight, r.weight || 0);
  }
  return [...by].sort((a, b) => b[1].weight - a[1].weight || b[1].files.length - a[1].files.length)
    .map(([why, { files, via }]) => `${files.length > 3 ? `${files.slice(0, 3).join(', ')} and ${files.length - 3} more` : files.join(', ')}: ${why}` +
      (files.length === 1 && via ? ` (${via})` : ''));
}

/** Runs the plan's commands in order and stops at the first that fails; returns its exit code (0 when all pass). */
export function runPlan(p, { stdio = 'inherit', log = console.log } = {}) {
  const done = [];
  for (const [i, e] of p.plan.entries()) {
    log(`\n=== ${i + 1}/${p.plan.length} ${e.title}\n=== ${e.command}\n`);
    const t0 = Date.now();
    const r = spawnSync(e.command, { shell: true, stdio });
    const secs = Math.round((Date.now() - t0) / 1000);
    done.push(`${r.status === 0 ? 'passed' : 'FAILED'}  ${e.command}  (${fmtMinutes(secs / 60)})`);
    if (r.status !== 0) {
      log(`\n${done.join('\n')}\nStopped at the first failure; not run: ${p.plan.slice(i + 1).map((x) => x.id).join(', ') || 'nothing'}.`);
      return r.status ?? 1;
    }
  }
  log(`\n${done.join('\n') || 'Nothing to run.'}`);
  return 0;
}

const HELP = `Which test suites a change needs.

  node tools/test-plan.mjs                      the working tree against the merge base with the upstream branch
  node tools/test-plan.mjs --base <ref>         against <ref> (uncommitted and untracked files count)
  node tools/test-plan.mjs --files a.js b.js    for these paths
  node tools/test-plan.mjs ... --json           as JSON
  node tools/test-plan.mjs ... --run            run the plan in order, stopping at the first failure

The rules are the RULES table at the top of tools/test-plan.mjs.`;

export function parseArgs(argv) {
  const a = { files: null, base: null, json: false, run: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === '--json') a.json = true;
    else if (t === '--run') a.run = true;
    else if (t === '--help' || t === '-h') a.help = true;
    else if (t === '--base') { a.base = argv[++i]; if (!a.base) throw new Error('--base needs a ref'); }
    else if (t.startsWith('--base=')) a.base = t.slice(7);
    else if (t === '--files') { a.files = []; while (argv[i + 1] != null && !argv[i + 1].startsWith('--')) a.files.push(argv[++i]); }
    else throw new Error(`unknown argument: ${t} (see --help)`);
  }
  return a;
}

async function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (e) { console.error(e.message); return 2; }
  if (args.help) { console.log(HELP); return 0; }
  const here = path.dirname(fileURLToPath(import.meta.url));
  let root;
  try { root = git(here, ['rev-parse', '--show-toplevel']).trim(); } catch { root = path.resolve(here, '..'); }
  let base, files;
  try {
    if (args.files) {
      base = args.base ? resolveBase(root, args.base) : { how: 'files' };
      files = args.files.map((f) => norm(path.isAbsolute(f) ? path.relative(root, f) : path.relative(root, path.resolve(f))));
    } else {
      base = resolveBase(root, args.base);
      files = changedFiles(root, base.sha);
    }
  } catch (e) { console.error(e.message); return 2; }
  const repo = await loadRepo(root, { base: base.sha });
  for (const f of files) if (!fs.existsSync(path.join(root, f))) repo.deleted.add(f);
  const p = planTests(files, repo);
  if (repo.projectSource !== 'config') p.warnings.push(`Playwright projects read from playwright.config.js's text (${repo.projectSource}); install dependencies for an exact reading`);
  if (args.json) {
    const { decisions, ...rest } = p;
    console.log(JSON.stringify({ base, ...rest, decisions }, null, 2));
  } else console.log(formatPlan(p, { base }));
  if (args.run) return runPlan(p);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = await main();
}
