#!/usr/bin/env node
// AUTHORED-BY Claude Opus 5.6
// Plans what a pull request runs (.github/workflows/checks.yml): the checks that its change
// can break, nearest first, up to what a few runners do in a few minutes. Everything runs
// every night (.github/workflows/gate.yml), and so does what a plan leaves out.
//
// Usage: TURBO_SCM_BASE=<commit> node scripts/check-plan.mjs  (writes the outputs that
// checks.yml reads to $GITHUB_OUTPUT, and what it left out to $GITHUB_STEP_SUMMARY).
import { execFileSync } from "node:child_process";
import { appendFileSync, globSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { browserSpecs, everySpec } from "./browser-specs.mjs";
import { SMOKE, VISUAL_INPUTS } from "./gate-plan.mjs";
import { suiteTests } from "./suite-tests.mjs";

const SUITE = "@jeswr/app-suite";
const REFERENCE = "@jeswr/agent-reference";
const EXPLORER = "@jeswr/app-agent-explorer";
/** Its tests read the recorded traces, which only its own workflow (answerable-spec.yml) checks out. */
const SPEC_TOOL = "@jeswr/answerable-spec";
/** Tested in whole parts of gate.yml or in a workflow of its own instead. */
const ELSEWHERE = new Set([SUITE, REFERENCE, EXPLORER, SPEC_TOOL]);
/** Documents and pictures that no check but the root ones reads. Some apps' tests read others. */
const UNCHECKED =
  /(^|\/)(README|CHANGELOG|SKILL|AGENTS|CLAUDE)\.md$|^(?!packages\/|apps\/(?!suite\/)).*\.mdx?$|\/__screenshots__\/|\/screenshots\//;
/** Root files that every package is installed, built or checked with. */
const EVERY_PACKAGE = [
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "tsconfig.base.json",
  "turbo.json",
  ".npmrc",
  ".github/workflows/checks.yml",
  ".github/actions/setup/action.yml",
];

/** Seconds of tests a runner takes. Machines start in about a minute, so less is not faster. */
const SECONDS_PER_RUNNER = 110;
const UNIT_RUNNERS = 6;
const PACKAGE_RUNNERS = 6;
const BROWSER_RUNNERS = 3;
/** Spec files per runner: about three minutes of scenarios. */
const SPECS_PER_RUNNER = 12;

/** Test seconds of the slowest packages, from the nightly run; the others take under 30. */
const PACKAGE_SECONDS = {
  "@jeswr/pod-connectors": 200,
  "@jeswr/app-mcp-server": 150,
  "@jeswr/personal-agent": 140,
  "@jeswr/app-agent-chat": 240,
  "@jeswr/app-agent-daemon": 100,
  "@jeswr/app-pod-migrator": 65,
  "@jeswr/suite-ui": 50,
};
const packageSeconds = (name) => PACKAGE_SECONDS[name] ?? 15;

/** Every workspace package: its folder and the workspace packages it needs, for tests too. */
export function workspace(root = process.cwd()) {
  const found = [
    "package.json",
    ...["packages/*", "apps/*", "apps/*/web", "tools/*"].flatMap((folder) =>
      globSync(`${folder}/package.json`, { cwd: root }),
    ),
  ]
    .map((path) => path.split("\\").join("/"))
    .filter((path) => path !== "package.json")
    .map((path) => {
      const manifest = JSON.parse(readFileSync(join(root, path), "utf8"));
      return {
        name: manifest.name,
        folder: posix.dirname(path),
        needs: Object.keys({
          ...manifest.dependencies,
          ...manifest.devDependencies,
          ...manifest.peerDependencies,
        }),
      };
    });
  // The deepest folder first: apps/x/web is a package inside another one's folder.
  return found.sort((a, b) => b.folder.length - a.folder.length);
}

/** The packages that a change is in, and those that use one of them directly. */
export function touchedPackages(files, packages) {
  const changed = new Set();
  for (const file of files) {
    if (UNCHECKED.test(file)) continue;
    const owner = packages.find(({ folder }) => file.startsWith(`${folder}/`));
    if (owner) changed.add(owner.name);
  }
  const users = packages.filter(
    ({ name, needs }) => !changed.has(name) && needs.some((need) => changed.has(need)),
  );
  return { changed, users: new Set(users.map(({ name }) => name)) };
}

/** Every package that needs one of `names`, directly or through others, and those themselves. */
export function reachedPackages(names, packages) {
  const reached = new Set(names);
  for (let before = -1; before !== reached.size; ) {
    before = reached.size;
    for (const { name, needs } of packages)
      if (needs.some((need) => reached.has(need))) reached.add(name);
  }
  return reached;
}

/** One spec of each app in turn, so that the first few cover as many apps as possible. */
function acrossApps(specs) {
  const turns = new Map();
  const turn = (spec) => {
    const app = /^e2e\/([a-z]+)/.exec(spec)?.[1] ?? "";
    turns.set(app, (turns.get(app) ?? 0) + 1);
    return turns.get(app);
  };
  return specs
    .map((spec) => ({ spec, turn: turn(spec) }))
    .sort((a, b) => a.turn - b.turn)
    .map(({ spec }) => spec);
}

/** `items` in at most `runners` groups of about equal `seconds`, the slowest placed first. */
export function share(items, seconds, runners, perRunner = SECONDS_PER_RUNNER) {
  const total = items.reduce((sum, item) => sum + seconds(item), 0);
  const count = Math.min(runners, items.length, Math.max(1, Math.ceil(total / perRunner)));
  const groups = Array.from({ length: count }, () => ({ items: [], seconds: 0 }));
  for (const item of [...items].sort((a, b) => seconds(b) - seconds(a))) {
    const least = groups.reduce((low, group) => (group.seconds < low.seconds ? group : low));
    least.items.push(item);
    least.seconds += seconds(item);
  }
  return groups.map((group) => group.items);
}

/** The nearest of the tests, as many as the runners have time for. */
function withinBudget({ tests, steps }, seconds) {
  const nearest = [...tests].sort(
    (a, b) => (steps?.get(a) ?? 9) - (steps?.get(b) ?? 9) || seconds(a) - seconds(b),
  );
  let left = UNIT_RUNNERS * SECONDS_PER_RUNNER;
  return nearest.filter((test) => {
    left -= seconds(test);
    return left >= 0;
  });
}

const KINDS = ["dependencies", "devDependencies", "optionalDependencies"];

/** A lock file's projects with their entries, and the text that all of them share. */
function lockedProjects(text) {
  // Top-level keys start a line; under `importers:` each project is indented by two spaces,
  // its kinds of dependencies by four, their names by six and what each is locked to by eight.
  const [head, rest, ...more] = text.split(/^importers:\n/m);
  const end = rest?.search(/^\S/m) ?? -1;
  if (end < 0 || more.length > 0 || !head.startsWith("lockfileVersion: '9.0'\n")) return undefined;
  const projects = new Map();
  let entries;
  let kinds;
  let kind;
  let entry;
  for (const line of rest.slice(0, end).split("\n")) {
    if (line === "") continue;
    const [, indent, key, value] = /^( +)(\S.*?):(?: (.*))?$/.exec(line) ?? [];
    if (indent?.length === 2 && !/^['"]/.test(key) && (value ?? "{}") === "{}") {
      if (projects.has(key)) return undefined;
      entries = new Map();
      projects.set(key, entries);
      kinds = new Set();
      kind = undefined;
    } else if (indent?.length === 4 && entries && KINDS.includes(key) && value === undefined) {
      if (kinds.has(key)) return undefined;
      kinds.add(key);
      kind = key;
      entry = undefined;
    } else if (indent?.length === 6 && kind && value === undefined) {
      if (entries.has(`${kind} ${key}`)) return undefined;
      entry = { name: key.replaceAll("'", ""), text: "" };
      entries.set(`${kind} ${key}`, entry);
    } else if (indent?.length === 8 && entry && value !== undefined) {
      entry.text += `${key}: ${value}\n`;
      if (key === "version") entry.version = value;
    } else return undefined;
  }
  for (const all of projects.values())
    for (const { text } of all.values())
      if (!/^specifier: .+\nversion: [^'"].*\n$/.test(text)) return undefined;
  return { shared: head + rest.slice(end), projects };
}

/** The project that a `link:` leads to from another one, or undefined for any other version. */
const linkedFrom = (folder, version) =>
  version.startsWith("link:") ? posix.join(folder, version.slice("link:".length)) : undefined;

/**
 * The manifests of the tools that a new lock file gives something, when that is all it does and
 * nothing else can notice. Otherwise undefined, and the lock file counts as a change to everything.
 *
 * It has to leave every earlier entry as it was, and may only give something to projects in
 * `tools/` that no project of the workspace depends on. Packages and apps are left out: others use
 * them in ways that the plan of a small change follows only in part. What is new has to be a
 * project of the workspace, or a version that an earlier project depends on directly, and a new
 * project may not have the name of an installed package. That makes it unlikely that pnpm puts
 * another version where packages find what they don't declare. It can still happen, for example in
 * an install of some projects only, and then the nightly run shows it.
 */
export function manifestsLockedAnew(before, after, nameOf) {
  const [old, now] = [lockedProjects(before), lockedProjects(after)];
  if (!old || !now || old.shared !== now.shared) return undefined;
  for (const [folder, entries] of old.projects)
    for (const [key, { text }] of entries)
      if (now.projects.get(folder)?.get(key)?.text !== text) return undefined;
  if ([...old.projects.keys()].some((folder) => !now.projects.has(folder))) return undefined;

  const given = new Set();
  const used = new Set();
  const met = new Set();
  for (const [folder, entries] of now.projects) {
    const had = old.projects.get(folder);
    if (!had) {
      const name = nameOf(folder);
      if (!name || now.shared.includes(`\n  ${name}@`) || now.shared.includes(`\n  '${name}@`))
        return undefined;
      given.add(folder);
    }
    for (const [key, { name, version }] of entries) {
      const linked = linkedFrom(folder, version);
      if (linked) used.add(linked);
      if (had?.has(key)) continue;
      if (linked ? !now.projects.has(linked) : !met.has(`${name}@${version}`)) return undefined;
      given.add(folder);
    }
    for (const { name, version } of entries.values()) met.add(`${name}@${version}`);
  }
  if (given.size === 0) return undefined;
  if ([...given].some((folder) => !folder.startsWith("tools/") || used.has(folder)))
    return undefined;
  return [...given].map((folder) => `${folder}/package.json`);
}

/** The files that a change is planned by: a lock file that only adds stands for its tools. */
export function plannedFiles(files, read) {
  const lock = "pnpm-lock.yaml";
  if (!files.includes(lock)) return files;
  const [before, after] = read(lock);
  const nameOf = (folder) => {
    const manifest = read(`${folder}/package.json`)[1];
    return manifest && JSON.parse(manifest).name;
  };
  const manifests = before && after && manifestsLockedAnew(before, after, nameOf);
  if (!manifests) return files;
  return [...new Set([...files.filter((file) => file !== lock), ...manifests])];
}

export function plan(files, root = process.cwd()) {
  const packages = workspace(root);
  const checked = files.filter((file) => !UNCHECKED.test(file));
  const { changed, users } = touchedPackages(files, packages);
  const everyPackage = checked.some((file) => EVERY_PACKAGE.includes(file));
  const affected = everyPackage
    ? new Set(packages.map(({ name }) => name))
    : reachedPackages(changed, packages);
  // The Suite's tests also read files of projects that it does not depend on.
  // A file that everything is built with reaches all of them, as the shared TypeScript settings do.
  const reaching = everyPackage ? [...checked, "tsconfig.base.json"] : checked;
  const reached = reaching.length > 0 ? suiteTests(reaching, root) : { tests: [] };
  const browser = reaching.length > 0 ? browserSpecs(reaching, root) : { all: false, specs: [] };
  const pages = affected.has(SUITE) || browser.all || browser.specs.length > 0;
  const suite = pages || reached.tests.length > 0;

  // Unit tests of the Suite.
  const { files: recorded } = JSON.parse(
    readFileSync(join(root, "apps/suite/test/durations.json"), "utf8"),
  );
  // Four workers share a runner; loading a test's modules takes longer than most tests.
  const seconds = (test) => ((recorded[test] ?? 3) * 1.5 + 4) / 3.5;
  let tests = withinBudget(reached, seconds);
  const whole = tests.length === reached.tests.length;
  // Every test that reaches a changed file runs, so its coverage is complete.
  const sources = checked.filter((file) => /^apps\/suite\/src\/.*\.tsx?$/.test(file));
  const covered = whole ? sources : [];
  // The coverage of a file that no test reaches still has to be looked at: any test will do.
  if (covered.length > 0 && tests.length === 0) tests = ["test/drive-container-versions.test.ts"];
  const unit = (tests.length > 0 ? share(tests, seconds, UNIT_RUNNERS) : []).map(
    (group, index, all) => ({
      name: `${index + 1}`,
      tests: group.join(" "),
      ...(all.length > 1 ? { shard: `${index + 1}/${all.length}` } : {}),
    }),
  );

  // Packages and other apps: the changed ones and their direct users, then a few of the rest
  // when a file that all of them are built with changed.
  const near = [...changed, ...users].filter((name) => !ELSEWHERE.has(name));
  let room = PACKAGE_RUNNERS * SECONDS_PER_RUNNER;
  const sample = everyPackage
    ? [...affected].filter((name) => {
        if (ELSEWHERE.has(name) || near.includes(name)) return false;
        room -= packageSeconds(name);
        return room >= 0;
      })
    : [];
  const other = [...near, ...sample];
  const packageRows = (other.length > 0 ? share(other, packageSeconds, PACKAGE_RUNNERS) : []).map(
    (group, index) => ({
      name: `${index + 1}`,
      filter: group.map((name) => `--filter=${name}`).join(" "),
      browser: group.includes("@jeswr/app-agent-daemon"),
    }),
  );

  // Browser scenarios of the apps that changed, and the smoke files.
  const named = new Set(
    checked.map((file) => /^apps\/suite\/(e2e\/.*\.spec\.ts)$/.exec(file)?.[1]).filter(Boolean),
  );
  const own = browser.specs.filter((spec) => named.has(spec));
  const specs = pages
    ? [
        ...new Set([
          ...own,
          ...SMOKE,
          ...browser.specs,
          ...(browser.all ? acrossApps(everySpec(root)) : []),
        ]),
      ]
    : [];
  const run = specs.slice(0, BROWSER_RUNNERS * SPECS_PER_RUNNER);
  const browserRows = (
    run.length > 0 ? share(run, () => 1, BROWSER_RUNNERS, SPECS_PER_RUNNER) : []
  ).map((group, index) => ({
    name: `${index + 1}`,
    project: "1280-light",
    specs: group.join(" "),
  }));
  // The apps that changed on a phone too; when everything did, the nightly run does that.
  const phones = [...new Set([...own, ...(browser.all ? [] : browser.specs)])];
  const phone = phones.slice(0, SPECS_PER_RUNNER);
  if (run.length > 0 && phone.length > 0)
    browserRows.push({ name: "phone", project: "375-light", specs: phone.join(" ") });

  // Parts of the nightly run that a change to their own files needs before it merges.
  const under = (...folders) => checked.some((file) => folders.some((f) => file.startsWith(f)));
  const parts = [
    changed.has(REFERENCE) && "agent-reference-",
    // Its tests read the traces that the other jobs do not check out.
    changed.has(EXPLORER) && "rest$",
    changed.has("@jeswr/app-notification-relay") && "relay-",
    changed.has("@jeswr/app-pod-migrator") && "migrator-live$",
    under(...VISUAL_INPUTS) && "suite-visual$",
    under("apps/suite/e2e/live/", "apps/suite/playwright.live.") && "suite-live-[123]$",
    under("apps/suite/e2e/shell-css/", "apps/suite/playwright.css.") && "shell-css-1280-light$",
    under("scripts/test-tasks-css.mjs") && "tasks-css$",
    under(
      "apps/suite/scripts/",
      "apps/suite/src/lib/native/",
      "apps/suite/next.config.",
      "apps/suite/e2e/phone/",
      "apps/suite/playwright.phone.",
    ) && "suite-native$",
  ].filter(Boolean);

  const later = [...affected].filter(
    (name) =>
      name !== SUITE &&
      !other.includes(name) &&
      !(name === REFERENCE && changed.has(name)) &&
      !(name === EXPLORER && changed.has(name)) &&
      !(name === SPEC_TOOL && changed.has(name)),
  );

  return {
    unit,
    covered,
    packages: packageRows,
    browser: browserRows,
    suite,
    parts: parts.length > 0 ? `^(${parts.join("|")})` : "",
    left: [
      ...(whole
        ? []
        : [
            `${reached.tests.length - tests.length} of the Suite's unit test files that it reaches`,
          ]),
      ...(sources.length > covered.length
        ? [`the full coverage that some files must have, for ${sources.length} changed files`]
        : []),
      ...(specs.length > run.length
        ? [`${specs.length - run.length} of the Suite's browser spec files that it reaches`]
        : []),
      ...(browser.all
        ? ["every browser spec file at phone size"]
        : phones.length > phone.length
          ? [`${phones.length - phone.length} browser spec files at phone size`]
          : []),
      ...(suite
        ? ["the Suite's other sizes and themes, its journeys on real servers and its phone build"]
        : []),
      ...(later.length > 0
        ? [
            `${later.length} packages and apps that use the change through others: ${later.sort().join(", ")}`,
          ]
        : []),
    ],
    counts: { tests: tests.length, specs: run.length, packages: other.length },
  };
}

function main() {
  const base = process.env.TURBO_SCM_BASE;
  if (!base) throw new Error("TURBO_SCM_BASE names the commit to compare with");
  const git = (...args) =>
    execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const at = (commit, path) => {
    try {
      return git("show", `${commit}:${path}`);
    } catch {
      return undefined; // Added or deleted.
    }
  };
  const files = plannedFiles(
    git("diff", "--name-only", "--no-renames", base, "HEAD").split("\n").filter(Boolean),
    (path) => [at(base, path), at("HEAD", path)],
  );
  const { unit, covered, packages, browser, suite, parts, left, counts } = plan(files);
  const outputs = [
    `unit=${JSON.stringify(unit)}`,
    `merge=${unit.length > 1 && covered.length > 0}`,
    `covered=${covered.join(" ")}`,
    `packages=${JSON.stringify(packages)}`,
    `browser=${JSON.stringify(browser)}`,
    `suite=${suite}`,
    `parts=${parts}`,
  ];
  console.log(outputs.join("\n"));
  const summary = [
    `${files.length} files changed: ${counts.tests} unit test files and ${counts.specs} browser spec files of the Suite, ${counts.packages} packages.`,
    ...left.map((what) => `Left to the nightly run: ${what}.`),
  ].join("\n\n");
  console.log(summary);
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, `${outputs.join("\n")}\n`);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
