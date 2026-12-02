// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43c)
import { expect, it, vi } from "vitest";
import { SPARQ_DECIDE_API, sparqPolicyEngine } from "../src/mechanisms/sparq-policy.js";

vi.mock("child_process", () => ({
  spawnSync: () => ({
    status: 0,
    stdout: JSON.stringify({
      api: SPARQ_DECIDE_API,
      evaluator: { crate: "sparq-policy", function: "decide", version: "test" },
      effect: "permit",
      matchedRules: ["urn:rule:permit"],
    }),
  }),
}));

it("permits only when the evaluator's rule ID identifies one permission in the evaluated policy", () => {
  const engine = sparqPolicyEngine({ binary: "/fictional/sparq-policy-decide" });
  const request = {
    agent: "urn:actor",
    action: "use",
    target: "urn:target",
    at: "2026-11-13T09:00:00Z",
  };
  const permission = { id: "urn:rule:permit", type: "permission", action: "use" } as const;
  const policy = {
    id: "urn:policy",
    type: "Set",
    assigner: "urn:owner",
    assignee: request.agent,
  } as const;
  expect(engine.evaluate({ ...policy, permissions: [permission] }, request)).toMatchObject({
    effect: "permit",
    matchedPermission: permission,
  });
  for (const permissions of [[], [permission, { ...permission, target: "urn:target" }]]) {
    expect(engine.evaluate({ ...policy, permissions }, request)).toMatchObject({
      effect: "indeterminate",
      reason: expect.stringContaining("unique permission"),
    });
  }
  expect(
    engine.evaluate(
      {
        ...policy,
        permissions: [permission],
        prohibitions: [{ ...permission, type: "prohibition" }],
      },
      request,
    ),
  ).toMatchObject({ effect: "indeterminate" });
});
