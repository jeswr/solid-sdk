// AUTHORED-BY Claude Opus 5.5
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { plannedShards, SHARDS, taskCount } from "../scripts/gate-plan.mjs";

describe("gate plan", () => {
  it("keeps shards with tasks and always the root shard", () => {
    const counts = new Map(SHARDS.map(({ name }) => [name, 0]));
    counts.set("agent-chat", 3);
    expect(plannedShards(SHARDS, counts).map(({ name }) => name)).toEqual(["agent-chat", "rest"]);
  });

  it("runs every shard whose count is unknown or positive, with its filter and shard", () => {
    const rows = plannedShards(SHARDS, new Map());
    expect(rows.map(({ name }) => name)).toEqual(SHARDS.map(({ name }) => name));
    expect(rows.find(({ name }) => name === "agent-reference-2")).toEqual({
      name: "agent-reference-2",
      filter: "--filter=@jeswr/agent-reference",
      shard: "2/4",
    });
    expect(rows.find(({ name }) => name === "rest")?.root).toBe(true);
    expect(rows.find(({ name }) => name === "suite-3")).toEqual({
      name: "suite-3",
      filter: "--filter=@jeswr/app-suite",
      suiteShard: "3/3",
      only: "test",
    });
    expect(rows.find(({ name }) => name === "suite-build")).toEqual({
      name: "suite-build",
      filter: "--filter=@jeswr/app-suite",
      only: "build",
    });
  });

  // AUTHORED-BY Claude Opus 5.5
  it("builds and typechecks every package whose tests a row runs alone", () => {
    const testOnly = SHARDS.filter(({ only }) => only === "test");
    expect(testOnly.length).toBeGreaterThan(0);
    for (const { filter } of testOnly)
      expect(
        SHARDS.some((row) => row.only === "build" && row.filter.join(" ") === filter.join(" ")),
      ).toBe(true);
  });

  // The Suite's tests skip its own build only because its turbo.json says so; without
  // that the test rows would run the Next build again through `test -> typecheck -> build`.
  it("lets a test-only row's package test without its own build", () => {
    const turbo = readFileSync(new URL("../apps/suite/turbo.json", import.meta.url), "utf8");
    const config = JSON.parse(turbo.replace(/^\s*\/\/.*$/gm, ""));
    expect(config.tasks.test.dependsOn).toEqual(["^build"]);
  });

  it("excludes every heavy shard's packages from rest", () => {
    const heavy = SHARDS.filter(({ root }) => !root).flatMap(({ filter }) => filter);
    const rest = SHARDS.find(({ root }) => root)?.filter ?? [];
    for (const filter of new Set(heavy))
      expect(rest).toContain(filter.replace("--filter=", "--filter=!"));
  });

  it("counts dry-run tasks after any preamble and rejects output without a task list", () => {
    expect(taskCount('turbo 2.10.4\n{"tasks":[{"taskId":"a#build"},{"taskId":"a#test"}]}')).toBe(2);
    expect(taskCount('{"tasks":[]}')).toBe(0);
    expect(() => taskCount('{"packages":[]}')).toThrow("no task list");
  });

  // AUTHORED-BY Claude Opus 5.5
  it("checks out every workspace manifest and turbo.json for the plan", () => {
    const workflow = readFileSync(
      new URL("../.github/workflows/gate.yml", import.meta.url),
      "utf8",
    );
    const plan = workflow.slice(workflow.indexOf("  plan:"), workflow.indexOf("  shard:"));
    const patterns = /sparse-checkout: \|\n((?: {12}\S.*\n)+)/.exec(plan)?.[1].split("\n");
    const globs = readFileSync(new URL("../pnpm-workspace.yaml", import.meta.url), "utf8")
      .split("\n")
      .flatMap((line) => /^\s+- "([^"]+)"$/.exec(line)?.[1] ?? []);
    expect(globs.length).toBeGreaterThan(0);
    for (const glob of globs)
      for (const file of ["package.json", "turbo.json"])
        expect(patterns?.map((line) => line.trim())).toContain(`/${glob}/${file}`);
    expect(plan).toContain("sparse-checkout-cone-mode: false");
    // The plan step runs a script; `!/*/` drops every top-level directory, so the script
    // needs its own pattern (a missing one once failed every plan job).
    const script = /run: node (scripts\/\S+\.mjs)/.exec(plan)?.[1];
    expect(script).toBeDefined();
    expect(patterns?.map((line) => line.trim())).toContain(`/${script}`);
  });

  it("is the only place the gate's shard list lives", () => {
    const workflow = readFileSync(
      new URL("../.github/workflows/gate.yml", import.meta.url),
      "utf8",
    );
    expect(workflow).toContain("fromJSON(needs.plan.outputs.matrix)");
    expect(workflow).not.toMatch(/- name: agent-reference-\d/);
    expect(workflow).toContain("if: matrix.only != 'test'");
    expect(workflow).toContain("if: matrix.only != 'build'");
  });
});
