// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { applyIdentityNames } from "../src/engine/identity-names.js";
import { loadCase } from "../src/engine/load.js";
import { patch } from "../src/engine/patch-fixture.js";
import { applyProfileChange, profileDifference } from "../src/engine/profile-changes.js";
import { runScenario } from "../src/engine/run.js";
import { settlementWorld } from "../src/engine/settlement.js";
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

it.each([
  ["settlement-ap2", ["payment-receipt", "settlement-key", "settlement-object"]],
  ["identity-did", undefined],
])(
  "records what %s substitutes in the profile",
  async (configuration, kinds) => {
    const { profile, scenario } = loadCase(root, "mortgage-main");
    // The main path alone shows it.
    const paths = await runScenario(
      profile,
      { ...scenario, branches: [] },
      { configuration, compare: false },
    );
    const recorded = required(required(paths[0]).trace).generated.profile;
    const effective = structuredClone(profile);
    if (configuration === "settlement-ap2")
      settlementWorld(structuredClone(scenario), effective, "ap2");
    else {
      const { world } = required(scenario.configurations.find(({ id }) => id === configuration));
      applyIdentityNames(effective, patch(structuredClone(scenario), world));
    }
    expect(effective).not.toEqual(profile);
    expect(recorded?.id).toBe(profile.id);
    expect(required(recorded).changes.reduce(applyProfileChange, profile)).toEqual(effective);
    if (kinds) expect(Object.keys(required(recorded).changes.at(-1)?.claims ?? {})).toEqual(kinds);
  },
  180_000,
);

it("records a renamed or removed entry and a reordered list so that a reader gets the same profile", () => {
  const before = {
    labels: { "urn:a": "A", "urn:b": "B" },
    empty: null,
    claims: [
      { kind: "one", sources: ["urn:a"], maxAgeDays: 1 },
      { kind: "two", sources: ["urn:b"] },
    ],
  };
  expect(profileDifference(before, structuredClone(before))).toBeUndefined();
  const renamed = structuredClone(before) as Record<string, unknown> & typeof before;
  renamed.labels = { "urn:c": "A", "urn:b": "B" } as never;
  renamed.claims[0] = { kind: "one", sources: ["urn:c"] } as never;
  const change = required(profileDifference(before, renamed));
  expect(change).toEqual({
    labels: { "urn:a": null, "urn:c": "A" },
    claims: { one: { maxAgeDays: null, sources: ["urn:c"] } },
  });
  expect(applyProfileChange(before, change)).toEqual(renamed);
  const reordered = { ...before, claims: before.claims.toReversed() };
  const whole = required(profileDifference(before, reordered));
  expect(whole).toEqual({ claims: reordered.claims });
  expect(applyProfileChange(before, whole)).toEqual(reordered);
});
