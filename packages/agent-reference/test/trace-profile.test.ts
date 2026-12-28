// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import { required } from "./helpers/runtime-controls.js";

const root = new URL("../", import.meta.url).pathname;

it("records the changes to the published profile that a run was judged against", async () => {
  const { profile, scenario } = loadCase(root, "onward-leak");
  const paths = await runScenario(profile, scenario, { compare: false });
  const changed = paths.filter((path) => path.trace?.generated.profile);
  expect(changed.length).toBeGreaterThan(0);
  for (const { path, trace } of paths) {
    const branch = scenario.branches.find(({ id }) => id === path)?.profileChange;
    const changes = [scenario.profileChange, branch].filter((change) => change !== undefined);
    expect(required(trace).generated.profile, path).toEqual(
      changes.length ? { id: profile.id, changes } : undefined,
    );
  }
});
