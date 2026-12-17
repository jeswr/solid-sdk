// AUTHORED-BY GPT 6.2 Sol (OpenAI Codex)
import { readFileSync } from "node:fs";
import { matchesGlob } from "node:path";
import { load } from "js-yaml";
import { expect, it } from "vitest";

it("publishes Explorer when only the reference engine changes on main", () => {
  const workflow = load(
    readFileSync(new URL("../.github/workflows/answerable-explorer.yml", import.meta.url), "utf8"),
  );
  const { branches, paths } = workflow.on.push;
  expect(branches).toContain("main");
  for (const path of [
    "packages/agent-reference/src/runtime/agent.ts",
    "packages/agent-reference/conformance/01-core.json",
  ])
    expect(
      paths.some((pattern) => matchesGlob(path, pattern)),
      path,
    ).toBe(true);
});
