// AUTHORED-BY Claude Opus 5.5
// How CI splits this package's tests across runners (AGENT_REFERENCE_SHARD=<index>/<count>,
// Vitest --shard), shared by vitest.sequencer.ts, vitest.shard-setup.ts and
// scripts/traces.mjs.
//
// Regenerating the traces (generate-traces.mjs, then run-scenarios.mjs) takes about six
// minutes of a runner and used to run on every shard. Most test files never read what it
// writes (the generated directories and the run manifest), so the plan puts every file
// that does on a few "regenerating" shards and the other shards skip the regeneration.
//
// Which files read them is derived from the source, never listed by hand. A package module
// (a test helper, a script, an eval module) reads them when its text names one as a path
// (GENERATED below), or names the file of a module that does; a test file reads them on the
// same terms. Package source (src/) names none of
// them (test/test-shards.test.ts pins that), so a test reaches them only through its own
// text or a package module. Every match counts, comments included: a false positive costs
// only balance.
//
// A shard that skips the regeneration also withholds the artefacts while its tests run
// (vitest.shard-setup.ts moves them aside and puts them back afterwards), so a test that
// reads them there fails with ENOENT instead of passing on the committed copies.
//
// The split is longest-processing-time first over test/durations.json, over the files of
// all three Vitest runs together (a shard runs them one after another): files sorted by
// duration (longest first, ties by path), each given to the shard with the least total so
// far. The first k shards start with the regeneration's cost and only they take reading
// files; k is the count that gives the smallest longest shard.
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { existsSync, globSync, mkdirSync, readFileSync, renameSync, rmdirSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { basename, join } from "path";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";

export const root = fileURLToPath(new URL("../", import.meta.url));
const UNKNOWN_SECONDS = 10;

/** The three Vitest runs of `pnpm test`, each sharded on its own. Their configs import
 * these globs, so this plan sees the same files Vitest does. */
export const SUITES = {
  main: { include: ["test/**/*.test.ts"], exclude: ["test/platform/scenarios.browser.test.ts"] },
  e0: { include: ["src/eval/**/*.test.ts"], exclude: [] },
  browser: { include: ["test/platform/scenarios.browser.test.ts"], exclude: [] },
};

const durationsFile = JSON.parse(readFileSync(join(root, "test/durations.json"), "utf8"));
/** Measured seconds per test file. */
export const durations = durationsFile.files;
/** The regeneration's cost in the same units (see its note in test/durations.json). */
export const REGENERATION_SECONDS = durationsFile.regeneration;

/** What the regeneration writes, relative to the package root. */
// The committed outlines are reviewed expectations that ordinary runs only read (H11), so
// they are not withheld: a library run of an alternative compares with them on any shard.
export const ARTEFACTS = ["traces", "scenario-runs.json"];
// A path segment that names one of them, or a script that writes them (run-scenarios
// writes all three): the name after a quote or slash, then a quote, slash or extension.
// Code names a path in a string or template literal, so this finds `join(root, "traces")`,
// `traces/${name}` and "../traces/"; a name computed from parts would escape it, and the
// withholding then makes the read fail instead. The pattern is assembled so that this
// module's own text does not match it.
const NAMES = ["trace", "scenario-run"].map((word) => `${word}s`);
const GENERATED = new RegExp(
  `["'\`/](?:${[...NAMES, `run-${"scenarios"}`, `generate-${NAMES[0]}`].join("|")})["'\`/.]`,
);
/** Whether a text names a generated artefact (or a script that writes them) as a path. */
export function namesGenerated(content) {
  return GENERATED.test(content);
}
/** Planner modules: they name the artefacts to plan or withhold them, never to read them. */
const PLANNERS = new Set(["scripts/test-shards.mjs", "scripts/test-shards.d.mts"]);

const slash = (path) => path.split("\\").join("/");
const text = (path) => readFileSync(join(root, path), "utf8");

/** Test files, as package-relative paths with forward slashes. */
function isTest(path) {
  return /\.test\.ts$/.test(path);
}

let readers;
/** Package modules (not test files) that read a generated artefact, directly or through
 * another such module, as package-relative paths. */
export function readerModules() {
  if (readers) return readers;
  const modules = globSync("{test,scripts,eval}/**/*.{ts,mts,cts,js,mjs,cjs}", { cwd: root })
    .map(slash)
    .filter((path) => !isTest(path) && !PLANNERS.has(path) && !path.includes("node_modules/"))
    .sort();
  const texts = new Map(modules.map((path) => [path, text(path)]));
  const found = new Set(modules.filter((path) => namesGenerated(texts.get(path))));
  // A module names another by its file name: an import, a fork, a path joined from parts.
  for (let grew = true; grew; ) {
    grew = false;
    const known = [...found];
    for (const path of modules)
      if (!found.has(path) && namesAny(texts.get(path), known)) {
        found.add(path);
        grew = true;
      }
  }
  readers = [...found].sort();
  return readers;
}

// Whether a text names the file of one of these modules: a string or template literal whose
// last path segment, less any extension, is a module's file name (an import, a fork, a path
// joined from parts). A literal that points into src/ or dist/ names package source, which
// reads no artefact, so `../src/engine/run.js` is not taken for eval/e0/run.mjs.
function namesAny(content, modules) {
  const stems = new Set(modules.map((path) => basename(path).replace(/\.[^.]+$/, "")));
  for (const [, , literal] of content.matchAll(/(["'`])([^"'`\n]*)\1/g)) {
    if (/(?:^|\/)(?:src|dist)\//.test(literal)) continue;
    const last = literal.split("/").pop() ?? "";
    if (stems.has(last.replace(/\.(?:d\.)?[mc]?[jt]s$/, ""))) return true;
  }
  return false;
}

const cache = new Map();
/** Whether a test file (package-relative) reads a generated artefact. */
export function readsGenerated(file) {
  if (!cache.has(file)) {
    const content = text(file);
    cache.set(file, namesGenerated(content) || namesAny(content, readerModules()));
  }
  return cache.get(file);
}

/** The files of one suite, as package-relative paths with forward slashes. */
export function suiteFiles(suite) {
  const { include, exclude } = SUITES[suite];
  const excluded = new Set(exclude);
  return [...new Set(include.flatMap((pattern) => globSync(pattern, { cwd: root })))]
    .map(slash)
    .filter((path) => !excluded.has(path) && !path.split("/").includes("node_modules"))
    .sort();
}

function lpt(weighted, count, regenerating) {
  const totals = new Array(count).fill(0);
  for (let shard = 0; shard < regenerating; shard++) totals[shard] = REGENERATION_SECONDS;
  const shardOf = new Map();
  for (const file of weighted) {
    const last = file.reads ? regenerating : count;
    let target = 0;
    for (let shard = 1; shard < last; shard++) if (totals[shard] < totals[target]) target = shard;
    totals[target] += file.seconds;
    shardOf.set(file.path, target);
  }
  return { shardOf, totals, regenerating };
}

const plans = new Map();
/** The plan for `count` shards over every suite's files: each file's shard (0-based), the
 * planned totals and how many shards (the first ones) regenerate. */
export function plan(count) {
  if (!plans.has(count)) {
    const weighted = Object.keys(SUITES)
      .flatMap(suiteFiles)
      .map((path) => ({
        path,
        seconds: durations[path] ?? UNKNOWN_SECONDS,
        reads: readsGenerated(path),
      }))
      .sort((a, b) => b.seconds - a.seconds || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    let best = lpt(weighted, count, 0);
    if (weighted.some((file) => file.reads)) {
      best = undefined;
      for (let regenerating = 1; regenerating <= count; regenerating++) {
        const candidate = lpt(weighted, count, regenerating);
        if (!best || Math.max(...candidate.totals) < Math.max(...best.totals)) best = candidate;
      }
    }
    plans.set(count, best);
  }
  return plans.get(count);
}

/** Parses `<index>/<count>` (1-based index); undefined when unset. */
export function parseShard(value) {
  if (value === undefined || value === "") return undefined;
  const match = /^(\d+)\/(\d+)$/.exec(value);
  const index = Number(match?.[1]);
  const count = Number(match?.[2]);
  if (!match || index < 1 || index > count) throw new Error(`Invalid shard ${value}`);
  return { index, count };
}

/** Whether a shard (1-based) regenerates the artefacts. */
export function regenerates({ index, count }) {
  return index <= plan(count).regenerating;
}

/** The files a shard runs that read a generated artefact. */
export function generatedReaders({ index, count }) {
  const { shardOf } = plan(count);
  return [...shardOf.keys()].filter(
    (path) => shardOf.get(path) === index - 1 && readsGenerated(path),
  );
}

/** Where a skipping shard keeps the artefacts while its tests run. */
export const WITHHELD = ".withheld-generated";

/** Puts back artefacts a previous run withheld (and did not restore, e.g. when killed). */
export function restoreGenerated(directory = root) {
  const aside = join(directory, WITHHELD);
  if (!existsSync(aside)) return;
  // A run interrupted before outlines became read-only inputs may have moved them too.
  for (const name of [...ARTEFACTS, "outlines"])
    if (existsSync(join(aside, name))) {
      if (existsSync(join(directory, name)))
        throw new Error(`Both ${name} and ${WITHHELD}/${name} exist; resolve by hand`);
      renameSync(join(aside, name), join(directory, name));
    }
  rmdirSync(aside);
}

/** Moves the artefacts aside (a rename) so that no test can read them; returns the undo. */
export function withholdGenerated(directory = root) {
  restoreGenerated(directory);
  const aside = join(directory, WITHHELD);
  mkdirSync(aside);
  for (const name of ARTEFACTS)
    if (existsSync(join(directory, name))) renameSync(join(directory, name), join(aside, name));
  return () => restoreGenerated(directory);
}
