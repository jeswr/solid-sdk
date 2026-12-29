// AUTHORED-BY Claude Opus 5.5
// The mandate profile has no PartyCollection membership seam, so `recipient
// isPartOf` must never let an autonomous permit through (bead sst-8xm.21).
import { describe, expect, it, vi } from "vitest";
import { evaluateIntent, solidOdrlEngine, supportedPolicy } from "../src/policy.js";
import { SPARQ_DECIDE_API, sparqPolicyEngine } from "../src/sparq.js";
import type { Constraint, Mandate, Policy, PolicyEngine } from "../src/types.js";
import { ACTOR, intent, NOW } from "./helpers.js";

const COLLECTION = "https://owner.example/parties/organisation";
const RECIPIENT = "https://bob.example/profile/card#me";
const IS_PART_OF: Constraint = {
  leftOperand: "recipient",
  operator: "isPartOf",
  rightOperand: COLLECTION,
};
const q = intent({ action: "distribute", attributes: { recipient: RECIPIENT } });
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
const mandate = (extra: Pick<Mandate, "autonomous"> | Pick<Mandate, "prohibitions">): Mandate => ({
  id: "urn:mandate",
  issuer: "https://owner.example/profile#me",
  limits: [],
  subject: ACTOR,
  validFrom: at(-86_400_000),
  validUntil: at(86_400_000),
  autonomous: { id: "urn:autonomous", permissions: [{ type: "permission", action: "distribute" }] },
  withApproval: { id: "urn:approval" },
  prohibitions: [],
  ...extra,
});
const sparq = () => {
  const run = vi.fn(() => ({
    stdout: JSON.stringify({
      api: SPARQ_DECIDE_API,
      evaluator: { crate: "sparq-policy", version: "0.1.0", function: "decide" },
      effect: "permit",
      matchedRules: [],
    }),
    status: 0,
  }));
  return { run, engine: sparqPolicyEngine({ binary: "test", run }) };
};

describe("recipient isPartOf in mandates", () => {
  it("is outside the mandate profile in rules and duties", () => {
    for (const p of [
      {
        id: "urn:p",
        permissions: [{ type: "permission", action: "distribute", constraints: [IS_PART_OF] }],
      },
      {
        id: "urn:p",
        prohibitions: [{ type: "prohibition", action: "distribute", constraints: [IS_PART_OF] }],
      },
      { id: "urn:p", obligations: [{ action: "inform", constraints: [IS_PART_OF] }] },
      {
        id: "urn:p",
        permissions: [
          {
            type: "permission",
            action: "distribute",
            duties: [{ action: "inform", constraints: [IS_PART_OF] }],
          },
        ],
      },
    ] as Policy[])
      expect(supportedPolicy(p)).toBe(false);
    // Existing operators stay in the profile.
    expect(
      supportedPolicy({
        id: "urn:p",
        permissions: [
          {
            type: "permission",
            action: "distribute",
            constraints: [
              { leftOperand: "recipient", operator: "isAnyOf", rightOperand: [RECIPIENT] },
            ],
          },
        ],
      }),
    ).toBe(true);
  });

  it("never reads an unresolved membership prohibition as not-applicable", async () => {
    const p: Policy = {
      id: "urn:p",
      prohibitions: [{ type: "prohibition", action: "distribute", constraints: [IS_PART_OF] }],
    };
    expect(await solidOdrlEngine.evaluate(p, q)).toEqual({ effect: "indeterminate" });
    const { run, engine } = sparq();
    expect(await engine.evaluate(p, q)).toEqual({ effect: "indeterminate" });
    expect(run).not.toHaveBeenCalled();
  });

  it.each([
    ["solid-odrl", () => solidOdrlEngine],
    ["sparq", () => sparq().engine],
  ] as const)("a membership prohibition blocks an autonomous permit (%s)", async (_, make) => {
    const engine: PolicyEngine = make();
    const m = mandate({
      prohibitions: [{ type: "prohibition", action: "distribute", constraints: [IS_PART_OF] }],
    });
    expect(await evaluateIntent(m, q, engine)).toEqual({
      decision: "confirm-required",
      reason: "indeterminate",
    });
  });

  it("a membership-scoped autonomous permission never permits", async () => {
    const m = mandate({
      autonomous: {
        id: "urn:autonomous",
        permissions: [{ type: "permission", action: "distribute", constraints: [IS_PART_OF] }],
      },
    });
    for (const engine of [solidOdrlEngine, sparq().engine])
      expect((await evaluateIntent(m, q, engine)).decision).toBe("confirm-required");
  });

  it("a definite prohibition still wins beside an unresolved membership one", async () => {
    const m = mandate({
      prohibitions: [
        { type: "prohibition", action: "distribute", constraints: [IS_PART_OF] },
        { type: "prohibition", action: "distribute" },
      ],
    });
    expect(await evaluateIntent(m, q)).toEqual({ decision: "prohibited", reason: "prohibition" });
  });
});
