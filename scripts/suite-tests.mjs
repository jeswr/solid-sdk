// AUTHORED-BY Claude Opus 5.6
// Which of the Suite's unit tests (apps/suite/test) a change can break, for the pull request
// rows of scripts/gate-plan.mjs. The nightly run runs every test.
//
// It follows what each test imports, at run time, down to the changed files:
// - Named imports are followed through files that only pass a name on (an index), to the file
//   that defines it. A change to one part of a package then selects that part's users.
// - `import type` is left out: the type check, which always covers everything, sees those.
// - A path in quotes that a test names (it reads the source as text) counts as an import.
// What this cannot see, such as a file found by listing a folder, is why `ALWAYS` and the
// nightly run exist.
import { existsSync, globSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

const SUITE = "apps/suite";
const CODE = /\.[cm]?[jt]sx?$/;
const TEST = /^apps\/suite\/test\/.*\.test\.(ts|mjs|tsx)$/;

/** Files that every test runs with. */
const EVERYTHING = [
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "tsconfig.base.json",
  `${SUITE}/package.json`,
  `${SUITE}/tsconfig.json`,
  `${SUITE}/turbo.json`,
];
const everything = (path) =>
  EVERYTHING.includes(path) ||
  /^apps\/suite\/vitest\.[^/]+$/.test(path) ||
  /^apps\/suite\/test\/[^/]*setup[^/]*\.ts$/.test(path);

const slashes = (path) => path.split("\\").join("/");
const strip = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const FROM =
  /\b(import|export)\s+(type\s+)?((?:[\w$]+\s*,\s*)?(?:\{[^}]*\}|\*(?:\s+as\s+[\w$]+)?)|[\w$]+)\s*from\s*["']([^"'\n]+)["']/g;
/** An import for its effect, one made later, a worker's address, a mock or a `require`. */
const WHOLE =
  /(?:\bimport\s*\(?\s*|\bnew URL\(\s*|\brequire\(\s*|\bvi\.\w+(?:<[^(]*>)?\(\s*(?:import\(\s*)?)["'`]([^"'`\n]+)["'`]/g;
const QUOTED = /["'`]([^"'`\n$\s]*\/[^"'`\n$\s]*\.\w+)["'`]/g;

/** `{ a, type B, c as d }` as pairs of the name there and the name here, without the types. */
function names(clause) {
  const braces = /\{([^}]*)\}/.exec(clause)?.[1] ?? "";
  return braces
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part && !/^type\s+[^a]/.test(part) && !/^type\s+a(?!s\s)/.test(part))
    .map((part) => {
      const [there, here] = part.split(/\s+as\s+/);
      return [there.trim(), (here ?? there).trim()];
    });
}

/** The files of the Suite and of the packages, read once, with what each one imports. */
function readGraph(root) {
  const paths = [
    ...globSync(`${SUITE}/{src,test,e2e,scripts}/**/*.{ts,tsx,mjs,js,mts}`, { cwd: root }),
    ...globSync(`${SUITE}/*.{ts,mjs}`, { cwd: root }),
    ...globSync("packages/*/src/**/*.{ts,tsx,mjs,js,mts}", {
      cwd: root,
      exclude: (path) => String(path).includes("agent-reference"),
    }),
  ].map(slashes);
  const known = new Set(paths);
  const packages = new Map();
  for (const manifest of globSync("packages/*/package.json", { cwd: root }).map(slashes)) {
    const { name, exports, main } = JSON.parse(readFileSync(join(root, manifest), "utf8"));
    packages.set(name, { folder: posix.dirname(manifest), exports: exports ?? main });
  }

  const find = (base) =>
    [
      base,
      ...[".ts", ".tsx", ".mjs", ".js", "/index.ts", "/index.tsx"].map((end) => base + end),
      ...[".ts", ".tsx", ".mts"].map((end) => base.replace(/\.m?js$/, end)),
    ].find((path) => known.has(path));

  const built = (entry) => {
    if (typeof entry === "string") return entry;
    if (!entry || typeof entry !== "object") return undefined;
    for (const key of ["import", "browser", "default", "node", "types"]) {
      const path = built(entry[key]);
      if (path) return path;
    }
    return undefined;
  };
  const ofPackage = (target) => {
    const [, name, rest] = /^(@jeswr\/[^/]+)(\/.*)?$/.exec(target) ?? [];
    const found = packages.get(name);
    if (!found) return undefined;
    const { exports: map, folder } = found;
    const entry =
      typeof map === "object" && Object.keys(map).some((key) => key.startsWith("."))
        ? map[rest ? `.${rest}` : "."]
        : map;
    const file = built(entry)?.replace(/^\.\//, "");
    const source =
      file && find(posix.join(folder, file.replace(/^dist\//, "src/").replace(/\.d\.ts$/, ".ts")));
    // An entry with no source of its own name: anything in the package may be behind it.
    return source ?? `${folder}/`;
  };
  const resolve = (target, from) => {
    const path = target.replace(/[?#].*$/, "");
    if (path.startsWith("@jeswr/")) return ofPackage(path);
    if (path.startsWith("@/")) return find(posix.join(SUITE, "src", path.slice(2)));
    if (path.startsWith(".")) {
      const base = posix.join(posix.dirname(from), path);
      // Another project's file is not in the graph, only named by it.
      const beside = [".ts", ".tsx", ".mjs", ".js"].map((end) => base + end);
      return find(base) ?? beside.find((file) => existsSync(join(root, file))) ?? base;
    }
    return undefined;
  };

  const files = new Map();
  for (const path of paths) {
    const text = strip(readFileSync(join(root, path), "utf8"));
    const named = [];
    const whole = new Set();
    const passed = new Map();
    const stars = [];
    const add = (target) => target && whole.add(target);
    for (const [, verb, type, clause, target] of text.matchAll(FROM)) {
      if (type) continue;
      const to = resolve(target, path);
      if (!to) continue;
      if (verb === "export") {
        if (/^\*$/.test(clause.trim())) stars.push(to);
        else if (clause.includes("*")) add(to);
        else for (const [there, here] of names(clause)) passed.set(here, { to, name: there });
        continue;
      }
      if (clause.includes("*")) add(to);
      else {
        const first = /^[\w$]+/.exec(clause)?.[0];
        if (first) named.push({ to, name: "default" });
        for (const [there] of names(clause)) named.push({ to, name: there });
      }
    }
    for (const [, target] of text.matchAll(WHOLE)) add(resolve(target, path));
    if (path.startsWith(`${SUITE}/test/`))
      for (const [, quoted] of text.matchAll(QUOTED)) {
        const local = quoted.replace(/^(?:\.\.?\/)+/, "");
        for (const base of [
          posix.join(SUITE, local),
          local,
          posix.join(SUITE, "test", local),
          posix.join(posix.dirname(path), quoted),
          posix.join(SUITE, quoted),
        ])
          if (existsSync(join(root, base))) add(base);
      }
    // A name imported and then exported again is also passed on.
    files.set(path, { named, whole, passed, stars });
  }
  return files;
}

/** The files that a name exported by `file` comes from; `file` itself if it defines it. */
function origins(files, file, name, seen = new Set()) {
  if (seen.has(file)) return [];
  seen.add(file);
  const module = files.get(file);
  if (!module) return [file];
  const passed = module.passed.get(name);
  if (passed) return origins(files, passed.to, passed.name, seen);
  // Which `export *` holds the name is not known without parsing, so all of them count.
  return [file, ...module.stars.flatMap((star) => origins(files, star, name, seen))];
}

/** Everything one file needs at run time. A file ending in "*" stands for all it passes on. */
function users(files) {
  const reverse = new Map();
  const link = (needed, user) => {
    if (!reverse.has(needed)) reverse.set(needed, new Set());
    reverse.get(needed).add(user);
  };
  for (const [path, { named, whole, passed, stars }] of files) {
    for (const { to, name } of named) for (const from of origins(files, to, name)) link(from, path);
    for (const to of whole) link(`${to}*`, path);
    link(path, `${path}*`);
    for (const { to } of passed.values()) link(`${to}*`, `${path}*`);
    for (const to of stars) link(`${to}*`, `${path}*`);
  }
  return reverse;
}

/** The demo pod and the drafts sign-out clears take a little from every app. Their own tests run. */
const GATHERS = /^apps\/suite\/src\/lib\/(demo-pod|session\/app-draft-cleanup)/;

/**
 * `{ all, tests, sources }` for the changed paths, relative to the repository root. `tests`
 * are paths relative to apps/suite; `all` says that the change reaches every test.
 */
export function suiteTests(changed, root = process.cwd()) {
  const files = readGraph(root);
  const every = [...files.keys()].filter((path) => TEST.test(path));
  const local = (paths) => paths.map((path) => path.slice(SUITE.length + 1)).sort();
  if (changed.some(everything)) return { all: true, tests: local(every) };

  const reverse = users(files);
  const reached = new Map();
  const queue = [];
  const reach = (path, steps = 0) => {
    if (reached.has(path)) return;
    reached.set(path, steps);
    queue.push(path);
  };
  for (const path of changed) {
    reach(path);
    reach(`${path}*`);
    const [folder] = /^packages\/[^/]+\//.exec(path) ?? [];
    if (folder && (/^packages\/[^/]+\/src\//.test(path) || !CODE.test(path))) {
      reach(folder);
      reach(`${folder}*`);
    }
    // A package's manifest or build settings can change anything it holds.
    if (/^packages\/[^/]+\/[^/]+$/.test(path))
      for (const source of files.keys()) if (source.startsWith(`${folder}src/`)) reach(source);
  }
  // Nearest first, so that `steps` counts the imports between a test and the change.
  for (let next = 0; next < queue.length; next++) {
    const path = queue[next];
    const steps = reached.get(path);
    for (const user of reverse.get(path) ?? []) {
      const gathers = GATHERS.test(user) && !GATHERS.test(path);
      if (!gathers) reach(user, user === `${path}*` ? steps : steps + 1);
    }
  }
  const selected = every.filter((path) => reached.has(path));
  return {
    all: false,
    tests: local(selected),
    steps: new Map(selected.map((path) => [path.slice(SUITE.length + 1), reached.get(path)])),
  };
}
