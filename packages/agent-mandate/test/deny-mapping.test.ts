// AUTHORED-BY Claude Opus 5.5
// The solid-odrl engine maps a deny without a matched prohibition to `indeterminate`
// (bead sst-8xm.21). This file pins that half of the fix on its own: the policy is
// inside the mandate profile, and solid-odrl's `evaluate` is mocked to return the
// shape an unresolvable prohibition produces, so only the deny mapping stands between
// it and an autonomous permit (review dec16-L5-pr896-A finding 6).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { evaluateIntent, solidOdrlEngine, supportedPolicy } from "../src/policy.js";
import type { Mandate, Policy } from "../src/types.js";
import { ACTOR, intent, NOW } from "./helpers.js";

// vi.mock is hoisted above the imports, so policy.js sees the mocked evaluate.
const evaluate = vi.hoisted(() => vi.fn());
vi.mock("@jeswr/solid-odrl", async (original) => ({
  ...(await original<typeof import("@jeswr/solid-odrl")>()),
  evaluate,
}));

const RECIPIENT = "https://bob.example/profile/card#me";
const q = intent({ action: "distribute", attributes: { recipient: RECIPIENT } });
const prohibition: Policy = {
  id: "urn:p",
  prohibitions: [
    {
      type: "prohibition",
      action: "distribute",
      constraints: [{ leftOperand: "recipient", operator: "eq", rightOperand: RECIPIENT }],
    },
  ],
};
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();
const mandate: Mandate = {
  id: "urn:mandate",
  issuer: "https://owner.example/profile#me",
  limits: [],
  subject: ACTOR,
  validFrom: at(-86_400_000),
  validUntil: at(86_400_000),
  autonomous: { id: "urn:autonomous", permissions: [{ type: "permission", action: "distribute" }] },
  withApproval: { id: "urn:approval" },
  prohibitions: prohibition.prohibitions ?? [],
};
const result = (decision: "permit" | "deny" | "notApplicable", matched: string[] = []) => ({
  decision,
  matchedPermissions: [],
  matchedProhibitions: matched.map((id) => ({ id, type: "prohibition", action: "use" })),
  unmetDuties: [],
});

describe("solid-odrl deny mapping, with the profile check out of the way", () => {
  beforeEach(() => {
    evaluate.mockReset();
  });

  it("keeps the policy inside the profile", () => {
    expect(supportedPolicy(prohibition)).toBe(true);
  });

  it("reads a deny with no matched prohibition as indeterminate", async () => {
    evaluate.mockReturnValue(result("deny"));
    expect(await solidOdrlEngine.evaluate(prohibition, q)).toEqual({ effect: "indeterminate" });
    expect(evaluate).toHaveBeenCalled();
  });

  it("never lets that deny through to an autonomous permit", async () => {
    // The autonomous set permits; the prohibitions set denies without a matched rule.
    evaluate.mockImplementation((policy: { prohibitions?: unknown[] }) =>
      (policy.prohibitions ?? []).length > 0 ? result("deny") : result("permit"),
    );
    expect(await evaluateIntent(mandate, q, solidOdrlEngine)).toEqual({
      decision: "confirm-required",
      reason: "indeterminate",
    });
    // Control: with the prohibition reading as not applicable the same mandate permits.
    evaluate.mockImplementation((policy: { prohibitions?: unknown[] }) =>
      (policy.prohibitions ?? []).length > 0 ? result("notApplicable") : result("permit"),
    );
    expect((await evaluateIntent(mandate, q, solidOdrlEngine)).decision).toBe("permit");
  });

  it("still reads a matched prohibition as prohibited and a non-match as not-applicable", async () => {
    evaluate.mockReturnValue(result("deny", ["urn:deny"]));
    expect(await solidOdrlEngine.evaluate(prohibition, q)).toEqual({ effect: "prohibited" });
    evaluate.mockReturnValue(result("notApplicable"));
    expect(await solidOdrlEngine.evaluate(prohibition, q)).toEqual({ effect: "not-applicable" });
  });
});
