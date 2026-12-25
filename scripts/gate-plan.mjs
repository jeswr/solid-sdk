#!/usr/bin/env node
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// Plans the gate workflow (.github/workflows/gate.yml): which shards have any task to run,
// and whether the native Suite export is affected. A shard whose packages are unaffected
// used to start a runner, install the workspace and run nothing; with about twenty
// runners shared by every lane, those empty jobs delayed real ones.
//
// Each shard's task count comes from `turbo run ... --dry=json` with the same `--affected`
// and filters the shard runs, so a shard is skipped exactly when it would run no task.
// The dry run needs no install: it reads package manifests and the lockfile.
//
// Usage: node scripts/gate-plan.mjs [--full]  (writes `matrix`, `shards`, `native`, `suite` and
// `delivery` to $GITHUB_OUTPUT when set, and prints them). ONLY_JOBS, a regular expression, keeps
// the jobs whose name it matches: a manual run of one part of the nightly set.
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { browserSpecs } from "./browser-specs.mjs";

/** The gate's shards. `root` runs the root checks, so it always runs. Keep `rest`'s
 * exclusions in step with the heavy shards' filters. */
export const SHARDS = [
  // The Suite's 1,078 test files ran 21 minutes on one runner; three runners each take a
  // third (balanced by measured duration, apps/suite/vitest.sequencer.ts) and the
  // suite-coverage job merges their coverage. Its tests need only its dependencies' builds
  // (apps/suite/turbo.json), so the test rows skip the build step (`only: "test"`) and
  // `suite-build` runs the Next build and typecheck once, beside them, instead of each
  // test row spending five minutes on them first.
  ...[1, 2, 3].map((index) => ({
    name: `suite-${index}`,
    filter: ["--filter=@jeswr/app-suite"],
    suiteShard: `${index}/3`,
    only: "test",
  })),
  { name: "suite-build", filter: ["--filter=@jeswr/app-suite"], only: "build" },
  // agent-reference: six runners. Only the first few regenerate the traces, and the test
  // files that read them run there (packages/agent-reference/scripts/test-shards.mjs);
  // six shards plan about a quarter less work on the longest one than four.
  ...[1, 2, 3, 4, 5, 6].map((index) => ({
    name: `agent-reference-${index}`,
    filter: ["--filter=@jeswr/agent-reference"],
    shard: `${index}/6`,
  })),
  { name: "agent-chat", filter: ["--filter=@jeswr/app-agent-chat"] },
  {
    name: "agents",
    filter: [
      "--filter=@jeswr/personal-agent",
      "--filter=@jeswr/app-agent-daemon",
      "--filter=@jeswr/agent-gate-adapter",
    ],
  },
  {
    name: "rest",
    root: true,
    filter: [
      "--filter=!@jeswr/app-suite",
      "--filter=!@jeswr/agent-reference",
      "--filter=!@jeswr/app-agent-chat",
      "--filter=!@jeswr/personal-agent",
      "--filter=!@jeswr/app-agent-daemon",
      "--filter=!@jeswr/agent-gate-adapter",
    ],
  },
];

const SUITE_SHARDS = SHARDS.filter(({ suiteShard }) => suiteShard).map(({ name }) => name);

/** Root files Turbo maps to the root package only, but that the native export uses. */
export const NATIVE_ROOT_FILES = [
  ".github/workflows/gate.yml",
  "pnpm-workspace.yaml",
  "pnpm-lock.yaml",
  ".npmrc",
  "package.json",
  "turbo.json",
];

const TASKS_CSS_INPUTS = [
  "tools/storage-conformance/package.json",
  "packages/agent-audit/test/css-process.mjs",
  "scripts/test-tasks-css.mjs",
];

/** What the comparison pictures of e2e/visual show: the shared components and their pages. */
export const VISUAL_INPUTS = [
  "packages/suite-ui/src",
  "apps/suite/src/app/dev",
  "apps/suite/src/app/globals.css",
  "apps/suite/src/app/layout.tsx",
  "apps/suite/src/components",
  "apps/suite/src/shell",
  "apps/suite/e2e/visual",
  "apps/suite/playwright.visual.config.ts",
];

// The browser and live jobs use the same affected graph as the shards, plus a few
// inputs outside that graph (including the two CSS harnesses' pinned servers).
export function deliveryJobs({ full, suite, relay, migrator, changed, browser }) {
  const common =
    full ||
    changed([
      ...NATIVE_ROOT_FILES,
      "scripts/gate-plan.mjs",
      "scripts/browser-specs.mjs",
      "scripts/delivery-report.mjs",
    ]);
  const rows = [];
  if (migrator) rows.push({ name: "migrator-live" });
  if (common || relay) rows.push({ name: "relay-redis" }, { name: "relay-e2e" });
  const config = "playwright.config.ts";
  if (!common) {
    const harness = changed(TASKS_CSS_INPUTS);
    // The Suite depends on agent-audit, so even a change to its CSS test helper
    // can set `suite`. Keep smoke coverage if the diff also touches other files.
    const harnessOnly = harness && !changed(TASKS_CSS_INPUTS.map((path) => `:(exclude)${path}`));
    if (!suite || harnessOnly) {
      // Some specs read a package that no page uses, so Turbo does not call the Suite affected.
      if (!suite && browser?.specs.length > 0) rows.push(...browserRows(config, browser));
      if (harness) rows.push({ name: "tasks-css" });
      return rows;
    }
  }

  const css = "playwright.css.config.ts";
  const live = "playwright.live.config.ts";
  const visual = { name: "suite-visual", config: "playwright.visual.config.ts" };
  // Half an hour of work each, so a pull request that changes the journeys waits for half of it.
  const liveJourneys = [1, 2].map((half) => ({
    name: `suite-live-${half}`,
    config: live,
    shard: `${half}/2`,
  }));
  if (full) {
    // A fresh server per project keeps CSS account state local to one viewport and theme.
    for (const width of [375, 768, 1280]) {
      for (const theme of ["light", "dark"]) {
        const project = `${width}-${theme}`;
        // Over a thousand scenarios each: one runner takes more than an hour.
        for (const half of [1, 2])
          rows.push({ name: `suite-${project}-${half}`, config, project, shard: `${half}/2` });
        rows.push({ name: `shell-css-${project}`, config: css, project });
      }
    }
    // The same journeys on the other servers people keep pods on (e2e/live/known-gaps.ts lists
    // what is expected to fail where).
    rows.push(
      ...liveJourneys,
      // On a phone's screen with touch, which many people use for everything.
      { name: "suite-live-phone", config: live, phone: "1" },
      { name: "suite-live-acp", config: live, access: "acp" },
      { name: "suite-live-subdomain", config: live, pods: "subdomain" },
      { name: "suite-live-css8", config: live, css: "8" },
      { name: "suite-live-css8-acp", config: live, css: "8", access: "acp" },
      // And in the other browsers people have. Safari is WebKit.
      { name: "suite-live-firefox", config: live, browser: "firefox" },
      { name: "suite-live-webkit", config: live, browser: "webkit" },
    );
    rows.push(visual);
    // The default matrix exercises Home with requests on and no expiry. These two builds
    // cover requests switched off, and expiry, in all six projects.
    for (const grantExpiry of [false, true]) {
      rows.push({
        name: grantExpiry ? "home-expiry" : "home-requests-off",
        config,
        specs: "e2e/home/requests.spec.ts",
        caps: JSON.stringify({ accessRequests: grantExpiry, ...(grantExpiry && { grantExpiry }) }),
      });
    }
  } else {
    rows.push(
      ...browserRows(config, browser),
      // Pictures to look at and accept with the change that alters them
      // (.github/workflows/visual-baselines.yml), not in a red nightly run days later.
      ...(changed(VISUAL_INPUTS) ? [visual] : []),
      // Every app's journey, sign-up and sharing on a real server. The shell-css scenarios run
      // nightly: they need `next dev`, so they are slower and prove less about a deployment.
      // Then the other access-control system, over the ways an account can be set up.
      // One runner needs its whole half hour for them, so two share both sets.
      ...liveJourneys.map((half) => ({
        ...half,
        second: {
          name: "suite-live-acp",
          access: "acp",
          specs: "e2e/live/accounts.spec.ts e2e/live/chat-access.spec.ts",
        },
      })),
    );
  }
  rows.push({ name: "tasks-css" });
  return rows;
}

// Keep the entire sst-2tz4 regression files in smoke, including intermittent cases.
export const SMOKE = [
  "e2e/tasks/tasks-complete.spec.ts",
  "e2e/tasks/tasks-frame.spec.ts",
  "e2e/tasks/tasks-reminders.spec.ts",
  "e2e/calendar/views.spec.ts",
  "e2e/health/knowledge.spec.ts",
  "e2e/shell/page-policy.spec.ts",
  "e2e/shell/sign-in.spec.ts",
  "e2e/welcome/welcome.spec.ts",
  "e2e/groups.spec.ts",
  // Every app must stay quick to open: a budget on the pod requests it waits for.
  "e2e/open-speed.spec.ts",
];
/** More files than this take one runner longer than the gate's other jobs. */
const ONE_RUNNER_SPECS = 45;
const BROWSER_SHARDS = 6;
/** Up to this many run on the phone after the desktop run, on the same runner and build. */
const SHARED_RUNNER_SPECS = 15;

// AUTHORED-BY Claude Opus 5.6
// A pull request runs the specs of the apps it touches on a desktop and on a phone, and the
// smoke files whatever it touches. One that changes code every app uses runs every spec on a
// desktop, split between runners. A push to main runs the smoke files: its pull request ran
// the rest, and the nightly run covers every spec at every size and theme.
function browserRows(config, browser = { all: false, specs: [] }) {
  const runners = Math.min(BROWSER_SHARDS, Math.ceil(browser.specs.length / ONE_RUNNER_SPECS));
  const rows =
    browser.all || runners > 1
      ? Array.from({ length: BROWSER_SHARDS }, (_, index) => ({
          name: `suite-browser-${index + 1}`,
          config,
          project: "1280-light",
          shard: `${index + 1}/${BROWSER_SHARDS}`,
        }))
      : [
          {
            name: "suite-smoke",
            config,
            project: "1280-light",
            specs: [...new Set([...SMOKE, ...browser.specs])].join(" "),
          },
        ];
  // Building the Suite takes longer than a few specs do, and runners are scarce.
  if (rows.length === 1 && runners === 1 && browser.specs.length <= SHARED_RUNNER_SPECS)
    rows[0].second = {
      name: "suite-phone",
      project: "375-light",
      specs: browser.specs.join(" "),
    };
  else if (!browser.all || runners === 1)
    for (let index = 1; index <= runners; index++)
      rows.push({
        name: runners > 1 ? `suite-phone-${index}` : "suite-phone",
        config,
        project: "375-light",
        specs: browser.specs.join(" "),
        ...(runners > 1 ? { shard: `${index}/${runners}` } : {}),
      });
  return rows;
}

function changedFiles(base) {
  return execFileSync("git", ["diff", "--name-only", "--no-renames", base, "HEAD"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  })
    .split("\n")
    .filter(Boolean);
}

function changed(paths) {
  const base = process.env.TURBO_SCM_BASE || process.env.EVENT_BEFORE;
  try {
    execFileSync("git", ["cat-file", "-e", `${base}^{commit}`], { stdio: "ignore" });
    execFileSync("git", ["diff", "--quiet", "--no-renames", base, "HEAD", "--", ...paths]);
    return false;
  } catch {
    // A changed file or an unavailable base in a shallow clone requires the checks.
    return true;
  }
}

/** The matrix rows for shards with tasks; root shards always run. `only` limits a row to
 * the workflow's build-and-typecheck step ("build") or its test step ("test"). */
export function plannedShards(shards, taskCounts) {
  return shards
    .filter((shard) => shard.root || (taskCounts.get(shard.name) ?? 1) > 0)
    .map(({ name, filter, root, shard, suiteShard, only }) => ({
      name,
      filter: filter.join(" "),
      ...(root ? { root: true } : {}),
      ...(shard ? { shard } : {}),
      ...(suiteShard ? { suiteShard } : {}),
      ...(only ? { only } : {}),
    }));
}

/** Count the tasks in a `turbo --dry=json` output; anything unreadable throws. */
export function taskCount(output) {
  const tasks = JSON.parse(output.slice(output.indexOf("{"))).tasks;
  if (!Array.isArray(tasks)) throw new Error("turbo dry run has no task list");
  return tasks.length;
}

function lockedTurboVersion(lockfile) {
  const match = /\n {6}turbo:\n {8}specifier: [^\n]+\n {8}version: ([0-9][^\s(]*)/.exec(lockfile);
  if (!match) throw new Error("turbo is not a locked root dependency");
  return match[1];
}

function main() {
  const full = process.argv.includes("--full");
  const turbo = `turbo@${lockedTurboVersion(readFileSync("pnpm-lock.yaml", "utf8"))}`;
  const dry = (args) =>
    execFileSync("npx", ["-y", turbo, "run", ...args, "--dry=json"], {
      encoding: "utf8",
      env: { ...process.env, TURBO_TELEMETRY_DISABLED: "1" },
      maxBuffer: 256 * 1024 * 1024,
    });
  const affected = full ? [] : ["--affected"];
  const counts = new Map();
  const byFilter = new Map();
  for (const shard of SHARDS) {
    const key = shard.filter.join(" ");
    if (!byFilter.has(key))
      byFilter.set(
        key,
        taskCount(dry(["build", "typecheck", "test", ...affected, ...shard.filter])),
      );
    counts.set(shard.name, byFilter.get(key));
  }
  const suiteBuilds = counts.get("suite-1") ?? 1;
  const only = new RegExp(process.env.ONLY_JOBS || "");
  const native =
    only.test("suite-native") && (full || suiteBuilds > 0 || changed(NATIVE_ROOT_FILES));
  const delivery = deliveryJobs({
    full,
    suite: suiteBuilds > 0,
    relay:
      full || taskCount(dry(["test", ...affected, "--filter=@jeswr/app-notification-relay"])) > 0,
    // Leaving PodSpaces: the Pod Migrator's journeys, also when the packages it uses change.
    migrator: full || taskCount(dry(["test", ...affected, "--filter=@jeswr/app-pod-migrator"])) > 0,
    changed,
    // Set for pull requests only (see gate.yml).
    ...(process.env.TURBO_SCM_BASE && !full
      ? { browser: browserSpecs(changedFiles(process.env.TURBO_SCM_BASE)) }
      : {}),
  }).filter(({ name }) => only.test(name));
  const shards = plannedShards(SHARDS, counts).filter(({ name }) => only.test(name));
  // A manual run that ran nothing must not come out green.
  if (process.env.ONLY_JOBS && !native && delivery.length === 0 && shards.length === 0)
    throw new Error(`No job's name matches ${process.env.ONLY_JOBS}`);
  const matrix = JSON.stringify({ include: shards });
  // The merged Suite coverage check runs when the Suite shards do.
  const lines = [
    `matrix=${matrix}`,
    `shards=${shards.length > 0}`,
    `native=${native}`,
    // Coverage needs the reports of every Suite shard.
    `suite=${SUITE_SHARDS.every((name) => shards.some((row) => row.name === name))}`,
    `delivery=${JSON.stringify(delivery)}`,
  ];
  for (const [name, count] of counts) console.log(`${name}: ${count} tasks`);
  console.log(lines.join("\n"));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join("\n")}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
