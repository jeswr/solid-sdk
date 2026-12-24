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
  const specs = globSync("e2e/**/*.spec.ts", { cwd: suite })
    .map(slashes)
    .filter((path) => !OTHER_CONFIGS.test(path))
    .sort();
  const selected = new Set();
  const touched = new Set();
  let all = false;

  const changedPackages = new Set();
  let packages;
  for (const file of files) {
    const inPackage = /^packages\/[^/]+/.exec(file)?.[0];
    if (inPackage) {
      packages ??= dependants(root);
      if (!IRRELEVANT.test(file))
        for (const name of packages.get(inPackage) ?? []) changedPackages.add(name);
      continue;
    }
    if (["pnpm-lock.yaml", "pnpm-workspace.yaml", "tsconfig.base.json"].includes(file)) all = true;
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
    if (area) touched.add(area);
    else all = true;
  }

  if (changedPackages.size > 0) {
    const imported = /from "(@jeswr\/[^/"]+)|import\("(@jeswr\/[^/"]+)|import "(@jeswr\/[^/"]+)/g;
    for (const path of globSync("src/**/*.{ts,tsx,css}", { cwd: suite }).map(slashes)) {
      const text = readFileSync(join(suite, path), "utf8");
      if (!text.includes("@jeswr/")) continue;
      const names = [...text.matchAll(imported)].map((match) => match[1] ?? match[2] ?? match[3]);
      if (!names.some((name) => changedPackages.has(name))) continue;
      const area = areaOf(`${SUITE}/${path}`, areas);
      if (area) touched.add(area);
      else all = true;
    }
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
