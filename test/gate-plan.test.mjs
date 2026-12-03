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
    });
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

  it("is the only place the gate's shard list lives", () => {
    const workflow = readFileSync(
      new URL("../.github/workflows/gate.yml", import.meta.url),
      "utf8",
    );
    expect(workflow).toContain("fromJSON(needs.plan.outputs.matrix)");
    expect(workflow).not.toMatch(/- name: agent-reference-\d/);
  });
});
