#!/usr/bin/env node
// AUTHORED-BY Claude Opus 5.5
// Plans the gate workflow (.github/workflows/gate.yml): which shards have any task to run,
// and whether the native Suite export is affected. A shard whose packages are unaffected
// used to start a runner, install the workspace and run nothing; with about twenty
// runners shared by every lane, those empty jobs delayed real ones.
//
// Each shard's task count comes from `turbo run ... --dry=json` with the same `--affected`
// and filters the shard runs, so a shard is skipped exactly when it would run no task.
// The dry run needs no install: it reads package manifests and the lockfile.
//
// Usage: node scripts/gate-plan.mjs [--full]  (writes `matrix`, `native` and `suite` to
// $GITHUB_OUTPUT when set, and prints them).
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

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

/** Root files Turbo maps to the root package only, but that the native export uses. */
export const NATIVE_ROOT_FILES = [
  ".github/workflows/gate.yml",
  "pnpm-workspace.yaml",
  "pnpm-lock.yaml",
  ".npmrc",
  "package.json",
  "turbo.json",
];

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
  let native = full || suiteBuilds > 0;
  if (!native) {
    const base = process.env.TURBO_SCM_BASE || process.env.EVENT_BEFORE;
    try {
      execFileSync("git", ["cat-file", "-e", `${base}^{commit}`], { stdio: "ignore" });
      execFileSync("git", ["diff", "--quiet", base, "HEAD", "--", ...NATIVE_ROOT_FILES]);
    } catch {
      // A changed root file, or a base outside the shallow clone: run the native checks.
      native = true;
    }
  }
  const matrix = JSON.stringify({ include: plannedShards(SHARDS, counts) });
  // The merged Suite coverage check runs when the Suite shards do.
  const lines = [`matrix=${matrix}`, `native=${native}`, `suite=${suiteBuilds > 0}`];
  for (const [name, count] of counts) console.log(`${name}: ${count} tasks`);
  console.log(lines.join("\n"));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join("\n")}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
