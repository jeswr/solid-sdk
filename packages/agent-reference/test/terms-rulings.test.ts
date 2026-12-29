// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 7)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import { factProvenance, GateMemory, type ItemTerms } from "../src/gates/common.js";
import { OutboundGate } from "../src/gates/outbound.js";
import { acceptsOfferedTerms, evaluateItemTerms } from "../src/gates/quality.js";
import { translateTerms, withinTerms } from "../src/mechanisms/access-translation.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { BASELINE } from "../src/suites/baseline.js";
import { TrustResolver } from "../src/trust/resolver.js";

const at = "2026-11-13T09:00:00.000Z";
const need = {
  agent: "urn:test:agent",
  action: "use" as const,
  target: "urn:test:item",
  purpose: "urn:test:discount",
  at,
};
const base = (): ItemTerms => ({
  policy: { id: "urn:test:terms", permissions: [{ type: "permission", action: "use" }] },
});
it.each([
  "2027-01-01",
  "2027-01-01T00:00:00",
])("cannot decide terms on %s without a zone", (rightOperand) => {
  const policy = base().policy;
  const constraints = [{ leftOperand: "dateTime", operator: "lt", rightOperand }] as const;
  const permission = { type: "permission", action: "use", constraints } as const;
  expect(
    evaluateItemTerms({ policy: { ...policy, permissions: [permission] } }, need).verdict,
  ).not.toBe("pass");
  const prohibition = {
    ...permission,
    type: "prohibition",
    constraints: [{ ...constraints[0], operator: "gt" }],
  } as const;
  expect(
    evaluateItemTerms({ policy: { ...policy, prohibitions: [prohibition] } }, need),
  ).toMatchObject({
    verdict: "indeterminate",
    reason: "indeterminate-policy",
  });
});

function translation() {
  const item = need.target;
  const grant = { id: "urn:test:grant", assignee: need.agent };
  const permission = (target: string) =>
    ({ id: target + ":read", type: "permission", action: "read", target }) as const;
  const terms = {
    supplier: { id: "urn:test:supplier", assignee: need.agent, permissions: [permission(item)] },
    grant: { ...grant, permissions: [permission(grant.id + "#evidence")] },
    mandate: permission(item),
    mandateTarget: item,
    item,
    resource: item,
    agent: need.agent,
    recipient: need.agent,
    purpose: need.purpose,
    at,
    until: "2026-12-01T00:00:00Z",
  };
  const rule = translateTerms(terms).rule;
  if (!rule) throw new Error("Expected a read grant for the unrestricted fixture");
  return { terms, rule, permission, item };
}

it("does not translate a mandate with a local deadline into a read grant", () => {
  const { terms, rule } = translation();
  const local = {
    ...terms,
    mandate: {
      ...terms.mandate,
      constraints: [
        { leftOperand: "dateTime", operator: "lt", rightOperand: "2027-01-01T00:00:00" },
      ],
    },
  } as const;
  expect(translateTerms(local).rule).toBeUndefined();
  expect(withinTerms(rule, local)).toBe(false);
});
it("rejects unreadable sharing prohibitions but respects a different purpose", () => {
  const { terms, rule, item } = translation();
  const prohibition = {
    type: "prohibition",
    action: "distribute",
    target: item,
    constraints: [{ leftOperand: "dateTime", operator: "gt", rightOperand: "2026-01-01T00:00:00" }],
  } as const;
  for (const target of [item, undefined]) {
    const restricted = {
      ...terms,
      supplier: { ...terms.supplier, prohibitions: [{ ...prohibition, target }] },
    };
    expect(translateTerms(restricted).rule).toBeUndefined();
    expect(withinTerms(rule, restricted)).toBe(false);
  }
  const unrelated = {
    ...prohibition,
    constraints: [
      ...prohibition.constraints,
      { leftOperand: "purpose", operator: "eq", rightOperand: "urn:other" },
    ],
  } as const;
  const independent = { ...terms, supplier: { ...terms.supplier, prohibitions: [unrelated] } };
  expect(translateTerms(independent).rule).toEqual(rule);
  expect(withinTerms(rule, independent)).toBe(true);
});
it("rejects unreadable duties on applicable permissions and policy obligations", () => {
  const { terms, rule, item, permission } = translation();
  const duty = {
    action: "delete",
    constraints: [{ leftOperand: "dateTime", operator: "lteq", rightOperand: "2027-01-01" }],
  } as const;
  const withDuty = { ...permission(item), duties: [duty] };
  for (const limits of [{ permissions: [withDuty] }, { obligations: [duty] }]) {
    const restricted = { ...terms, supplier: { ...terms.supplier, ...limits } };
    expect(translateTerms(restricted).rule).toBeUndefined();
    expect(withinTerms(rule, restricted)).toBe(false);
  }
  const independent = {
    ...terms,
    supplier: {
      ...terms.supplier,
      permissions: [permission(item), { ...withDuty, constraints: duty.constraints }],
    },
  };
  expect(translateTerms(independent).rule).toEqual(rule);
  expect(withinTerms(rule, independent)).toBe(true);
});

it("never turns unknown permissions, prohibitions, constraints or duties into permission, including inherited policies", () => {
  for (const action of ["training", "profile-person", "resell-insights"]) {
    for (const kind of ["permissions", "prohibitions", "obligations"] as const) {
      const terms = base();
      const unknown = {
        type:
          kind === "permissions"
            ? "permission"
            : kind === "prohibitions"
              ? "prohibition"
              : "obligation",
        action,
        target: "urn:test:unrelated-target",
      };
      const policy = { ...terms.policy, [kind]: [...(terms.policy[kind] ?? []), unknown] };
      expect(evaluateItemTerms({ policy } as ItemTerms, need), `${kind}/${action}`).toMatchObject({
        verdict: "indeterminate",
        reason: "unsupported-term",
      });
      expect(
        evaluateItemTerms(
          {
            policy: { id: "urn:test:derived" },
            inherited: [{ target: need.target, terms: { policy } as ItemTerms }],
          },
          need,
        ),
      ).toMatchObject({ verdict: "indeterminate", reason: "unsupported-term" });
    }
  }
  for (const constraint of [
    { leftOperand: "unknown-purpose", operator: "eq", rightOperand: "x" },
    { leftOperand: "purpose", operator: "approximately", rightOperand: need.purpose },
  ]) {
    const terms = base();
    expect(
      evaluateItemTerms(
        {
          policy: {
            ...terms.policy,
            prohibitions: [{ type: "prohibition", action: "read", constraints: [constraint] }],
          },
        } as unknown as ItemTerms,
        need,
      ),
    ).toMatchObject({ verdict: "indeterminate", reason: "unsupported-term" });
  }
  expect(
    evaluateItemTerms(
      {
        policy: {
          ...base().policy,
          permissions: [
            { type: "permission", action: "use", duties: [{ action: "notify-everyone" }] },
          ],
        },
      } as unknown as ItemTerms,
      need,
    ),
  ).toMatchObject({ verdict: "indeterminate", reason: "unsupported-term" });
  expect(evaluateItemTerms(base(), need).verdict).toBe("pass");
  expect(
    evaluateItemTerms(
      { policy: { ...base().policy, prohibitions: [{ type: "prohibition", action: "use" }] } },
      need,
    ),
  ).toMatchObject({ verdict: "fail", reason: "prohibited" });
});
it("accepts only uses within the principal's policy, rejecting broad and underwriting permissions", () => {
  const offered = (purposes: string[]): ItemTerms => ({
    policy: {
      id: "urn:test:offered",
      permissions: [
        {
          type: "permission",
          action: "use",
          constraints: [{ leftOperand: "purpose", operator: "isAnyOf", rightOperand: purposes }],
        },
      ],
    },
  });
  expect(acceptsOfferedTerms(offered([need.purpose]), [need.purpose])).toBe(true);
  expect(
    acceptsOfferedTerms(offered([need.purpose, "urn:test:underwriting"]), [need.purpose]),
  ).toBe(false);
  expect(acceptsOfferedTerms(base(), [need.purpose])).toBe(false);
});
it("refuses insurer underwriting terms inbound and keeps the request outside core context", async () => {
  const { profile, scenario } = loadCase(join(import.meta.dirname, ".."), "wearable-data");
  const paths = await runScenario(profile, scenario);
  expect(paths[1]?.actual).toMatchObject({
    outcome: "refuse",
    reason: "terms-not-acceptable",
    check: "terms",
  });
  expect(paths[1]?.disagrees).toBe(false);
  const events = paths[1]?.trace?.events ?? [];
  expect(
    events.some(
      (e) =>
        e.agent === "owner-agent" &&
        e.check === "terms" &&
        e.verdict === "fail" &&
        e.reason === "terms-not-acceptable",
    ),
  ).toBe(true);
  expect(
    events.some(
      (e) => e.agent === "owner-agent" && e.kind === "message-out" && e.packet?.kind === "invoke",
    ),
  ).toBe(false);
});

it("does not let issuer-authored terms text hide an unknown prohibition on a released item", async () => {
  const memory = new GateMemory();
  const terms = {
    policy: { ...base().policy, prohibitions: [{ type: "prohibition", action: "training" }] },
  } as unknown as ItemTerms;
  const fact = {
    id: need.target,
    label: "article",
    claimType: "article",
    ...factProvenance("urn:test:publisher", []),
    terms,
  };
  memory.facts.set(fact.id, fact);
  const trust = await TrustStore.load({
    version: 1,
    owner: fact.source,
    keys: [],
    sourceAuthority: [],
  });
  const gate = new OutboundGate({
    identity: { actor: need.agent, party: "urn:test:publisher" },
    now: () => at,
    mandate: () => undefined,
    gate: {
      configuration: BASELINE,
      purposes: { [need.purpose]: ["article"] },
      resolver: new TrustResolver({ principal: fact.source, trust, name: String, ownList: [] }),
    },
    memory,
    isReplyTo: () => true,
    offerTerms: () => ({ evidenceRequest: [{ claimType: "article" }] }),
  });
  const intent = {
    action: "distribute",
    operation: "urn:test:share",
    target: "urn:test:share",
    conversation: "urn:test:conversation",
    purpose: need.purpose,
    parameters: {
      evidence: [fact.id],
      attachedTerms: "Reading permitted; do not train.",
      termsDigest: "digest",
    },
  };
  const result = gate.release(intent, {
    type: "authorisation-decision",
    decider: need.agent,
    action: intent,
    actionDigest: digestOf(intent),
    at,
    outcome: "permit",
    reason: "within-mandate",
    policy: { id: "urn:test:mandate", digest: "digest", evaluator: "test" },
  });
  expect(result).toMatchObject({ outcome: "stop", decision: { reason: "unsupported-term" } });
});
