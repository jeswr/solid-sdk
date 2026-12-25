// AUTHORED-BY Claude Opus 5.6
// Which of the Suite's browser specs (apps/suite/e2e) a change can break, for the pull request
// rows of scripts/gate-plan.mjs. The nightly run covers every spec at every size and theme;
// before this, pull requests ran ten fixed files and the rest went stale unseen.
//
// A spec belongs to an area of the Suite (a folder of src/app/(suite): docs, tasks, settings...)
// when its path names the area or it opens the area's address, so new specs are found without a
// list to keep. Code that every app uses selects every spec.
import { globSync, readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

const SUITE = "apps/suite";
const AREAS = `${SUITE}/src/app/(suite)`;
/** These have Playwright configs, and rows in the plan, of their own. */
const OTHER_CONFIGS = /^e2e\/(visual|live|shell-css|phone)\//;
/** Neither the pages nor the specs read these. */
const IRRELEVANT = /(^|\/)(test|__screenshots__|screenshots)\/|\.md$/;

/** Root files that every page is built or every spec is run with, this selection included. */
const EVERYTHING = [
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "tsconfig.base.json",
  "scripts/browser-specs.mjs",
  "scripts/gate-plan.mjs",
];

const slashes = (path) => path.split("\\").join("/");

/** Each workspace package, with the packages that depend on it directly or through others. */
function dependants(root) {
  const manifests = globSync("packages/*/package.json", { cwd: root }).map((file) => ({
    path: posix.dirname(slashes(file)),
    ...JSON.parse(readFileSync(join(root, file), "utf8")),
  }));
  const users = new Map(manifests.map(({ name }) => [name, new Set([name])]));
  for (let grew = true; grew; ) {
    grew = false;
    for (const { name, dependencies, peerDependencies } of manifests)
      for (const needed of Object.keys({ ...dependencies, ...peerDependencies }))
        for (const user of users.get(name))
          if (users.has(needed) && !users.get(needed).has(user)) {
            users.get(needed).add(user);
            grew = true;
          }
  }
  return new Map(manifests.map(({ path, name }) => [path, users.get(name)]));
}

/** The area a source file belongs to, or undefined for code that the areas share. */
function areaOf(path, areas) {
  const [, area] =
    /^apps\/suite\/src\/(?:apps|app\/\(suite\))\/([^/]+)\//.exec(path) ??
    /^apps\/suite\/src\/(?:app\/\()?(welcome)[/)]/.exec(path) ??
    [];
  return areas.includes(area) ? area : undefined;
}

/** What a file imports, statically, dynamically or as a worker's address. */
const IMPORTS = /(?:\bfrom\s*|\bimport\s*\(?\s*|new URL\(\s*)["']([^"'\n]+)["']/g;
const importsOf = (text) => [...text.matchAll(IMPORTS)].map(([, target]) => target);
/** What a file passes on as its own, so that its importers depend on that file too. */
const PASSED_ON =
  /\bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+\w+)?|\{[^}]*\})\s*from\s*["']([^"'\n]+)["']/g;
const passedOnBy = (text) => [...text.matchAll(PASSED_ON)].map(([, target]) => target);
/** A module's path without its extension or `/index`, as other files may name it. */
const moduleOf = (path) => path.replace(/\.[cm]?[jt]sx?$/, "").replace(/\/index$/, "");
/** The repository path that `target`, imported by `from`, names, or undefined for a package. */
function targetOf(target, from) {
  if (target.startsWith("@/")) return moduleOf(posix.join(SUITE, "src", target.slice(2)));
  if (target.startsWith(".")) return moduleOf(posix.join(posix.dirname(from), target));
  return undefined;
}
const packageOf = (target) => /^@jeswr\/[^/]+/.exec(target)?.[0];

/** The demo pod and the drafts sign-out clears take a little from every app; its specs cover it. */
const GATHERS = /^apps\/suite\/src\/lib\/(demo-pod|session\/app-draft-cleanup)/;

/** Every spec, but for those with a Playwright config of their own, relative to apps/suite. */
export const everySpec = (root = process.cwd()) =>
  globSync("e2e/**/*.spec.ts", { cwd: join(root, SUITE) })
    .map(slashes)
    .filter((path) => !OTHER_CONFIGS.test(path))
    .sort();

/**
 * `{ all, specs }` for the changed paths, relative to the repository root. `specs` are paths
 * relative to apps/suite, of the areas the change touches; `all` says it reaches every spec.
 */
export function browserSpecs(files, root = process.cwd()) {
  const suite = join(root, SUITE);
  const areas = [
    ...readdirSync(join(root, AREAS), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map(({ name }) => name),
    "welcome",
  ];
  const specs = everySpec(root);
  const specImports = new Map(
    specs.map((spec) => {
      const from = `${SUITE}/${spec}`;
      return [spec, importsOf(readFileSync(join(root, from), "utf8")).map((to) => [to, from])];
    }),
  );
  const selected = new Set();
  const touched = new Set();
  let all = false;

  const changedPackages = new Set();
  let packages;
  const changedSources = new Set();
  for (const file of files) {
    // A spec may read another project's files, even its tests' fixtures.
    const module = moduleOf(file);
    for (const [spec, imports] of specImports)
      if (imports.some(([target, from]) => targetOf(target, from) === module)) selected.add(spec);
    const inPackage = /^packages\/[^/]+/.exec(file)?.[0];
    if (inPackage) {
      packages ??= dependants(root);
      if (!IRRELEVANT.test(file))
        for (const name of packages.get(inPackage) ?? []) changedPackages.add(name);
      continue;
    }
    if (EVERYTHING.includes(file)) all = true;
    if (!file.startsWith(`${SUITE}/`) || IRRELEVANT.test(file)) continue;
    const local = file.slice(SUITE.length + 1);
    if (local.startsWith("e2e/")) {
      if (OTHER_CONFIGS.test(local)) continue;
      if (specs.includes(local)) selected.add(local);
      else if (/\.spec\.ts$/.test(local))
        continue; // Deleted.
      else {
        // A helper or fixture: the specs beside it, or all of them for one at the top.
        const folder = /^e2e\/([^/]+)\//.exec(local)?.[1];
        const beside = specs.filter((spec) => spec.startsWith(`e2e/${folder}/`));
        if (beside.length > 0) for (const spec of beside) selected.add(spec);
        else all = true;
      }
      continue;
    }
    if (/^playwright\.(?!config\.ts$)/.test(local)) continue;
    const area = areaOf(file, areas);
    if (area) {
      touched.add(area);
      changedSources.add(moduleOf(file));
    } else all = true;
  }

  if (changedPackages.size > 0 || changedSources.size > 0) {
    // Apps borrow from each other, and the shell from them: follow each file that imports a
    // changed one, one step. An index that only passes the file on is not a step. An importer
    // that every app uses is code that every app uses.
    const sources = globSync("src/**/*.{ts,tsx,css}", { cwd: suite }).map((path) => {
      const from = `${SUITE}/${slashes(path)}`;
      return { from, text: readFileSync(join(root, from), "utf8") };
    });
    const reaches = (target, from) =>
      packageOf(target)
        ? changedPackages.has(packageOf(target))
        : changedSources.has(targetOf(target, from)) && !GATHERS.test(from);
    for (let grew = true; grew; ) {
      grew = false;
      for (const { from, text } of sources) {
        const module = moduleOf(from);
        if (changedSources.has(module)) continue;
        if (!passedOnBy(text).some((target) => reaches(target, from))) continue;
        changedSources.add(module);
        grew = true;
      }
    }
    for (const { from, text } of sources) {
      if (!importsOf(text).some((target) => reaches(target, from))) continue;
      const area = areaOf(from, areas);
      if (area) touched.add(area);
      else all = true;
    }
    const paths = [...(packages ?? [])]
      // The first of a package's users is the package.
      .filter(([, [name]]) => changedPackages.has(name))
      .map(([path]) => `${path}/`);
    for (const [spec, imports] of specImports)
      if (
        imports.some(
          ([target, from]) =>
            changedPackages.has(packageOf(target)) ||
            paths.some((path) => targetOf(target, from)?.startsWith(path)),
        )
      )
        selected.add(spec);
  }

  for (const spec of specs) {
    if (selected.has(spec) || touched.size === 0) continue;
    const text = readFileSync(join(suite, spec), "utf8");
    for (const area of touched)
      if (
        new RegExp(`^e2e/${area}[/.-]`).test(spec) ||
        new RegExp(`["'\`(]/${area}(?=[/"'\`?#)])`).test(text)
      ) {
        selected.add(spec);
        break;
      }
  }
  return { all, specs: [...selected].sort() };
}
