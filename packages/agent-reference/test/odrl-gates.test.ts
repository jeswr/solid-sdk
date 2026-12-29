// AUTHORED-BY Codex GPT-6
import { expect, it } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { factProvenance, GateMemory, type ItemTerms } from "../src/gates/common.js";
import { OutboundGate } from "../src/gates/outbound.js";
import { evaluateItemTerms } from "../src/gates/quality.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { craftSigned, mandateOf } from "../src/scenarios/common.js";
import { BASELINE, baselineRegistry } from "../src/suites/baseline.js";
import { type Configuration, profileVersion } from "../src/suites/registry.js";
import { TrustResolver } from "../src/trust/resolver.js";
import { controlsFixture, principal, sender } from "./helpers/runtime-controls.js";

const ns = "https://answerableagents.org/ns/";
const purpose = `${ns}purpose/marketing`;
const vocabularies = ["uses", "purposes"].map((s) => `${ns}vocab/${s}/0.1`);
const current: Configuration = {
  ...BASELINE,
  id: "urn:test:configuration/0.2",
  versions: { "usage-control": "0.2" },
  vocabularies,
};
const at = "2026-11-13T09:00:00.000Z";
const need = { agent: principal.actor, target: "urn:test:item", action: "use" as const, at };
const use = { type: "permission", action: "use" } as const;
const share = { type: "permission", action: "distribute" } as const;
const policy = { id: "urn:test:policy", permissions: [use] };
const duration = {
  leftOperand: "elapsedTime",
  operator: "lteq",
  rightOperand: "P1D",
  datatype: "http://www.w3.org/2001/XMLSchema#duration",
} as const;
const limited: ItemTerms = {
  policy: {
    ...policy,
    permissions: [share, use],
    obligations: [{ action: "delete", constraints: [duration] }],
  },
};

it("selects only implemented versions and fixes the vocabulary list at configuration time", () => {
  const registry = baselineRegistry();
  expect(profileVersion(BASELINE, "usage-control")).toBe("0.1");
  const versions = { "usage-control": "0.2" };
  const selected = registry.configure({ ...current, versions, vocabularies: [...vocabularies] });
  versions["usage-control"] = "0.1";
  expect(profileVersion(selected, "usage-control")).toBe("0.2");
  expect(profileVersion(selected, "meaning")).toBe("0.1");
  expect(Object.isFrozen(selected.vocabularies)).toBe(true);
  for (const invalid of [{ "usage-control": "0.3" }, { meaning: "0.2" }])
    expect(registry.check({ ...current, versions: invalid })).toContainEqual(
      expect.objectContaining({ problem: "constraint" }),
    );
});

it("uses the selected scheme and checks storage for the full retention period", () => {
  const terms: ItemTerms = {
    policy: {
      ...policy,
      permissions: [use],
      prohibitions: [{ type: "prohibition", action: "archive" }],
    },
  };
  const keeping = { ...need, retentionDays: 7, purpose };
  expect(evaluateItemTerms(terms, keeping)).toMatchObject({ reason: "unsupported-term" });
  expect(evaluateItemTerms(terms, keeping, undefined, current)).toMatchObject({
    verdict: "fail",
    reason: "terms-not-acceptable",
  });
  expect(
    evaluateItemTerms({ policy }, keeping, undefined, {
      ...current,
      vocabularies: vocabularies.slice(0, 1),
    }),
  ).toMatchObject({ verdict: "indeterminate", reason: "unsupported-term" });
});

async function release(
  configuration: Configuration,
  source: string,
  terms: ItemTerms,
  approval = true,
) {
  const memory = new GateMemory();
  const intent = {
    action: "distribute",
    operation: "urn:test:share",
    target: "urn:test:share",
    conversation: "urn:test:conversation",
    recipient: sender.party,
    purpose,
    parameters: { evidence: [need.target], termsDigest: "offer" },
  };
  memory.facts.set(need.target, {
    id: need.target,
    label: "report",
    claimType: "report",
    ...factProvenance(source, []),
    terms,
    admittedAt: at,
  });
  const permission = { ...share, target: intent.target };
  const mandate = mandateOf(
    "share",
    approval ? [] : [permission],
    approval ? [permission] : [],
  )({
    actor: principal.actor,
    owner: principal.party,
    validFrom: at,
    validUntil: "2027-01-01T00:00:00Z",
  });
  const trust = await TrustStore.load({
    version: 1,
    owner: principal.party,
    keys: [],
    sourceAuthority: [],
  });
  const gate = new OutboundGate({
    identity: principal,
    memory,
    now: () => at,
    mandate: () => mandate,
    gate: {
      configuration,
      resolver: new TrustResolver({ principal: principal.party, trust, name: String, ownList: [] }),
      purposes: { [purpose]: ["report"] },
    },
    isReplyTo: () => true,
    offerTerms: () => ({ evidenceRequest: [{ claimType: "report" }] }),
  });
  return gate.release(intent, {
    type: "authorisation-decision",
    decider: principal.actor,
    action: intent,
    actionDigest: digestOf(intent),
    at,
    outcome: approval ? "approval-required" : "permit",
    reason: approval ? "approval-required" : "within-mandate",
    policy: { id: mandate.id, digest: digestOf(mandate), evaluator: "test" },
  });
}

it("asks only for an undecided own item under a mandate that allows approval", async () => {
  expect(await release(current, principal.party, { policy })).toMatchObject({
    verdicts: expect.arrayContaining([
      expect.objectContaining({
        check: "data-terms",
        verdict: "ask-principal",
        reason: "indeterminate-policy",
      }),
    ]),
    outcome: "ask-principal",
  });
  expect(await release(current, principal.party, { policy }, false)).toMatchObject({
    outcome: "stop",
  });
  expect(await release(current, sender.party, { policy })).toMatchObject({
    outcome: "stop",
    decision: { reason: "indeterminate-policy" },
  });
  expect(await release(BASELINE, principal.party, { policy })).toMatchObject({
    outcome: "stop",
    decision: { reason: "not-authorised" },
  });
  expect(await release(BASELINE, sender.party, { policy })).toMatchObject({ outcome: "stop" });
  const prohibited: ItemTerms = {
    policy: { ...policy, prohibitions: [{ type: "prohibition", action: "use" }] },
  };
  expect(await release(current, principal.party, prohibited)).toMatchObject({
    outcome: "stop",
    decision: { reason: "terms-not-acceptable" },
  });
});

it("stops a signed elapsed limit from starting over, but allows an absolute limit", async () => {
  const incompatible: ItemTerms = {
    policy: {
      ...policy,
      permissions: [
        use,
        {
          ...share,
          constraints: [
            duration,
            {
              leftOperand: "dateTime",
              operator: "gteq",
              rightOperand: at,
              datatype: "http://www.w3.org/2001/XMLSchema#dateTime",
            },
          ],
        },
      ],
    },
  };
  expect(await release(current, sender.party, incompatible, false)).toMatchObject({
    outcome: "stop",
    decision: { reason: "terms-not-acceptable" },
  });
  expect(await release(current, sender.party, limited, false)).toMatchObject({
    outcome: "stop",
    decision: { reason: "terms-not-acceptable" },
  });
  const absolute: ItemTerms = {
    policy: {
      ...limited.policy,
      obligations: [
        {
          action: "delete",
          constraints: [
            {
              ...duration,
              leftOperand: "dateTime",
              rightOperand: "2026-11-14T09:00:00Z",
              datatype: "http://www.w3.org/2001/XMLSchema#dateTime",
            },
          ],
        },
      ],
    },
  };
  expect(await release(current, sender.party, absolute, false)).toMatchObject({ outcome: "go" });
  expect(await release(BASELINE, sender.party, absolute, false)).toMatchObject({ outcome: "stop" });
});

it.each([
  current,
  BASELINE,
])("keeps the selected request decision across restart and replay under $id", async (configuration) => {
  const f = await controlsFixture();
  const make = () => f.make({ gates: { configuration, sink: f.trace.sink("receiver") } });
  const signed = async (i: number) => {
    const message = f.message(i);
    return craftSigned(f.peer, {
      ...message,
      body: {
        ...message.body,
        input: {
          terms: {
            policy: {
              ...policy,
              permissions: [
                {
                  ...use,
                  constraints: [{ leftOperand: "purpose", operator: "eq", rightOperand: purpose }],
                },
              ],
            },
          },
        },
      },
    } as never);
  };
  const wire = await signed(1);
  const first = await (await make()).receive(wire);
  if (configuration === current) {
    await expect(f.make({ gates: { configuration: BASELINE } })).rejects.toThrow("usage-control");
  }
  const restarted = await make();
  const count = () =>
    f.trace.events().filter((e) => e.check === "terms" && e.part === "inbound-gate").length;
  const before = count();
  const replay = await restarted.receive(wire);
  expect(count()).toBe(before);
  expect(replay.disposition).toBe("duplicate");
  const next = await restarted.receive(await signed(2));
  if (configuration === current) {
    expect(first.reason).toBe("missing-context");
    expect(next.reason).toBe("missing-context");
    expect(JSON.stringify(f.ledger.entries())).toContain("missing-context");
  } else {
    expect(first.disposition).toBe("accepted");
    expect(next.disposition).toBe("accepted");
  }
});

it("keeps a matching prohibition ahead of an unreadable duty and refuses unsupported purposes", () => {
  const terms = {
    policy: {
      ...policy,
      prohibitions: [{ type: "prohibition", action: "use" }],
      obligations: [{ action: "unsupported" }],
    },
  } as unknown as ItemTerms;
  expect(evaluateItemTerms(terms, need, undefined, current)).toMatchObject({
    verdict: "fail",
    reason: "terms-not-acceptable",
  });
  expect(evaluateItemTerms(terms, need)).toMatchObject({
    verdict: "indeterminate",
    reason: "unsupported-term",
  });
  expect(
    evaluateItemTerms({ policy }, { ...need, purpose: "urn:test:unknown" }, undefined, current),
  ).toMatchObject({ verdict: "indeterminate", reason: "unsupported-term" });
});
