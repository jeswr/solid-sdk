// AUTHORED-BY Codex GPT-6
import { expect, it } from "vitest";
import { z } from "zod";
import { digestOf } from "../src/core/canonical.js";
import { openConversation } from "../src/core/conversation.js";
import { validateMessage } from "../src/core/schema.js";
import { factProvenance, GateMemory, type ItemTerms } from "../src/gates/common.js";
import { OutboundGate } from "../src/gates/outbound.js";
import { evaluateDerivationTerms, evaluateItemTerms } from "../src/gates/quality.js";
import {
  referenceGrant,
  referenceTerms,
  signAccessPointer,
} from "../src/mechanisms/access-pointer.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { MessageNode } from "../src/model/message-nodes.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { craftSigned, mandateOf, signClaim } from "../src/scenarios/common.js";
import { EvidencePod } from "../src/standins/pod-access.js";
import { FictionalSolidStorage } from "../src/standins/storage.js";
import { BASELINE, baselineRegistry } from "../src/suites/baseline.js";
import { type Configuration, profileVersion } from "../src/suites/registry.js";
import { TrustResolver } from "../src/trust/resolver.js";
import {
  ANSWERABLE_CHANGE_CONTEXT,
  ANSWERABLE_CONTEXT,
  ANSWERABLE_REFUSAL_CONTEXT,
} from "../src/wire/contexts.js";
import { readDocument, writeDocument } from "../src/wire/document.js";
import { writeMessagePacket } from "../src/wire/message-packet.js";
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
  for (const retentionDays of [undefined, 0])
    expect(evaluateItemTerms(terms, { ...need, retentionDays }, undefined, current).verdict).toBe(
      "pass",
    );
  expect(
    evaluateItemTerms(
      limited,
      { ...need, admittedAt: at, at: "2026-11-15T09:00:00Z" },
      undefined,
      current,
    ).verdict,
  ).toBe("fail");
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
  inputs = 0,
  reference = false,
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
  const f = await controlsFixture();
  const resource = "https://pod.example/report";
  const pod = new EvidencePod(
    new FictionalSolidStorage(
      "https://pod.example",
      principal.actor,
      f.receiver.actorKey,
      () => at,
    ),
    principal.party,
    principal.actor,
    f.receiver.actorKey,
  );
  if (reference) {
    Object.assign(intent.parameters, {
      access: [{ item: need.target, resource, reader: sender.actor, retentionDays: 1 }],
    });
    pod.stored = () => ({
      id: need.target,
      resource,
      issuer: source,
      claimType: "report",
      digest: "digest",
    });
  }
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
      ...(reference && { accessPod: pod }),
      resolver: new TrustResolver({ principal: principal.party, trust, name: String, ownList: [] }),
      purposes: { [purpose]: ["report"] },
    },
    isReplyTo: () => true,
    referencePeer: () => sender,
    referenceAgreementId: () => "urn:test:agreement",
    offerTerms: () => ({
      evidenceRequest: [{ claimType: "report", currency: "GBP" }],
      ...(reference && {
        purpose,
        retentionDays: 1,
        application: { applicant: principal.party },
        onward: [],
        prohibitedPurposes: [],
      }),
    }),
  });
  if (inputs) {
    const ids = [need.target];
    if (inputs > 1) {
      const id = "urn:test:second";
      ids.push(id);
      memory.facts.set(id, { ...memory.facts.get(need.target)!, id });
    }
    return gate.checkDerivationRelease({
      subject: principal.party,
      purpose,
      recipient: sender.party,
      inputs: ids,
      way: "proof",
    });
  }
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

it("checks both derivation actions for multiple inputs and keeps the 0.1 use check", async () => {
  for (const action of ["http://www.w3.org/ns/odrl/2/derive", "aggregate"] as const) {
    const terms: ItemTerms = {
      policy: {
        ...policy,
        permissions: [use, share],
        prohibitions: [{ type: "prohibition", action }],
      },
    };
    expect(await release(current, sender.party, terms, false, 2)).toBe(false);
    expect(await release(current, sender.party, terms, false, 1)).toBe(action === "aggregate");
    expect(
      await release(
        BASELINE,
        sender.party,
        { policy: { ...policy, permissions: [use, share] } },
        false,
        2,
      ),
    ).toBe(true);
    const permission: ItemTerms = {
      policy: { ...policy, permissions: [{ ...use, action }, share] },
    };
    expect(await release(current, sender.party, permission, false, 2)).toBe(true);
  }
});

it("uses the input count and the first UC-4a reason when neither action permits", () => {
  const terms: ItemTerms = {
    policy: {
      ...policy,
      permissions: [
        {
          ...use,
          action: "aggregate",
          constraints: [
            {
              leftOperand: "count",
              operator: "gteq",
              rightOperand: 2,
              datatype: "http://www.w3.org/2001/XMLSchema#integer",
            },
          ],
        },
      ],
    },
  };
  expect(evaluateDerivationTerms(terms, need, 2, current).verdict).toBe("pass");
  const conditional: ItemTerms = {
    policy: {
      ...policy,
      permissions: [
        {
          ...use,
          action: "aggregate",
          constraints: [{ leftOperand: "purpose", operator: "eq", rightOperand: purpose }],
        },
      ],
    },
  };
  expect(evaluateDerivationTerms(conditional, need, 2, current).reason).toBe("missing-context");
  expect(
    evaluateDerivationTerms(conditional, { ...need, purpose: "urn:test:unknown" }, 2, current)
      .reason,
  ).toBe("unsupported-term");
});

it("allows a changed profile after replay expiry and skew", async () => {
  const f = await controlsFixture();
  const make = (configuration: Configuration) => f.make({ gates: { configuration } });
  await (await make(current)).receive(await f.signed(1));
  f.advance(2 * 3600_000);
  await expect(make(BASELINE)).resolves.toBeDefined();
});

const signedTerms = {
  policy: {
    ...policy,
    permissions: [use, share],
    obligations: [
      { action: "delete" as const, constraints: [{ ...duration, rightOperand: "P90D" }] },
    ],
  },
};
const attached = {
  policy: {
    ...signedTerms.policy,
    obligations: [
      {
        action: "delete",
        constraints: [
          {
            ...duration,
            leftOperand: "dateTime",
            rightOperand: "2027-02-11T09:00:00.000Z",
            datatype: "http://www.w3.org/2001/XMLSchema#dateTime",
          },
        ],
      },
    ],
  },
};
async function evidenceFixture() {
  const f = await controlsFixture();
  const claim = {
    id: need.target,
    issuer: sender.party,
    subject: sender.party,
    claimType: "report",
    method: "self-reported",
    asOf: at,
    value: 42,
    terms: signedTerms,
  };
  const item = {
    role: "credential",
    format: "jws-compact",
    value: await signClaim(f.peer.ownerKey, claim),
    terms: attached,
  } as const;
  const message = {
    ...f.message(1),
    kind: "invoke" as const,
    evidence: [item],
    body: { ...f.message(1).body, basis: { kind: "public" as const }, purpose },
  };
  return { f, claim, item, message };
}

it("requires v1.2 for holder terms and keeps ordinary evidence on v1", async () => {
  const { message, item } = await evidenceFixture();
  const doc = await writeDocument(MessageNode.toNode(message));
  expect(doc["@context"]).toBe(ANSWERABLE_CHANGE_CONTEXT);
  for (const context of [ANSWERABLE_CONTEXT, ANSWERABLE_REFUSAL_CONTEXT])
    expect(
      await readDocument(JSON.stringify({ ...doc, "@context": context }), "application/ld+json"),
    ).toMatchObject({ ok: false });
  const ordinary = await writeDocument(
    MessageNode.toNode({ ...message, evidence: [{ ...item, terms: undefined }] }),
  );
  expect(ordinary["@context"]).toBe(ANSWERABLE_CONTEXT);
});

it("checks the holder terms in a signed RDF packet and refuses it under 0.1", async () => {
  const { f, message, item } = await evidenceFixture();
  const packet = (terms?: typeof item.terms) =>
    writeMessagePacket(
      MessageNode.toNode({
        ...message,
        evidence: [{ ...item, terms }],
      }),
      {
        suite: "jws",
        key: f.peer.actorKey,
        verificationMethod: "urn:awp:key:" + f.peer.actorKey.kid,
        created: at,
      },
    );
  const original = await packet(item.terms);
  const legacy = await f.make({ gates: { configuration: BASELINE } });
  const refusal = await legacy.receive(original);
  expect(refusal, JSON.stringify(refusal)).toMatchObject({ reason: "unsupported-term" });
  expect(JSON.stringify(f.ledger.entries())).toContain("Unrecognized key");
  const rt = await f.make({ gates: { configuration: current } });
  for (const terms of [
    undefined,
    { ...item.terms, policy: { ...item.terms.policy, id: "urn:test:different" } },
  ]) {
    const changed = await packet(terms);
    const jsonld = JSON.stringify({
      ...JSON.parse(changed.jsonld),
      proof: JSON.parse(original.jsonld).proof,
    });
    expect(await rt.receive({ ...changed, jsonld })).toMatchObject({ reason: "bad-signature" });
  }
  expect(await rt.receive(original)).toMatchObject({ disposition: "accepted" });
});

it("round trips holder terms in JSON and the RDF evidence item", async () => {
  const { message } = await evidenceFixture();
  expect(validateMessage(message)).toMatchObject({ ok: true, message });
  expect(MessageNode.toNode(message).live).toMatchObject(message);
  expect(
    validateMessage({ ...message, evidence: [{ ...message.evidence[0], role: "grant" }] }).ok,
  ).toBe(false);
});

it("refuses holder terms under 0.1 with the original unknown-field detail", async () => {
  const { f, message } = await evidenceFixture();
  const runtime = await f.make({
    gates: { configuration: current, configurations: { [CONFIG_ED25519]: BASELINE } },
  });
  const result = await runtime.receive(await craftSigned(f.peer, message));
  expect(result).toMatchObject({ reason: "unsupported-term" });
  expect(JSON.stringify(f.ledger.entries())).toContain("Unrecognized key");
});

it("binds both the presence and the contents of holder terms to the message proof", async () => {
  const { f, item, message } = await evidenceFixture();
  f.cast.rule(principal.name, {
    id: "urn:test:source",
    version: "1",
    source: sender.party,
    claimTypes: ["report"],
    subjects: "any",
  });
  const runtime = await f.make({ gates: { configuration: current } });
  const wire = await craftSigned(f.peer, message);
  for (const terms of [undefined, { policy }]) {
    const [header, , signature] = wire.jws.split(".");
    const bytes = Buffer.from(
      JSON.stringify({ ...message, evidence: [{ ...item, terms }] }),
    ).toString("base64url");
    expect(
      await runtime.receive({ ...wire, jws: [header, bytes, signature].join(".") }),
    ).toMatchObject({ reason: "bad-signature" });
  }
  expect(await runtime.receive(wire)).toMatchObject({ disposition: "accepted" });
});

it("allows only copy deadlines that can express the supplier's elapsed limits", async () => {
  const check = (terms: ItemTerms) => release(current, sender.party, terms, false, 0, true);
  expect(await check(limited)).toMatchObject({ outcome: "go" });
  const withLimit = (action: "archive" | "read", rightOperand = "P1D"): ItemTerms => ({
    policy: {
      ...policy,
      permissions: [share, { ...use, action, constraints: [{ ...duration, rightOperand }] }],
    },
  });
  expect(await check(withLimit("archive"))).toMatchObject({ outcome: "go" });
  expect(await check(withLimit("archive", "P0D"))).toMatchObject({ outcome: "stop" });
  expect(await check(withLimit("read"))).toMatchObject({ outcome: "stop" });
});

it("refuses a reference with the specific reason for undecided terms", async () => {
  const f = await controlsFixture();
  const agreement = "urn:test:agreement";
  const offer = {
    purpose,
    retentionDays: 1,
    application: { applicant: sender.party },
    evidenceRequest: [{ claimType: "report", currency: "GBP" }],
    onward: [],
    prohibitedPurposes: [],
  };
  const pod = new EvidencePod(
    new FictionalSolidStorage("https://pod.example", sender.actor, f.peer.actorKey, () => at),
    sender.party,
    sender.actor,
    f.peer.actorKey,
  );
  f.cast.rule(principal.name, {
    id: "urn:test:source",
    version: "1",
    source: sender.party,
    claimTypes: ["report"],
    subjects: "any",
  });
  const rt = await f.make({
    gates: {
      configuration: current,
      accessPod: pod,
      reliance: {
        id: "urn:test:reliance",
        rules: [
          {
            id: "urn:test:rule",
            claimType: "report",
            methods: ["self-reported"],
            maxAgeDays: 10,
            text: "Recent report",
          },
        ],
      },
    },
  });
  const inbound = rt["inbound"];
  const base = f.message(1);
  const conv = {
    ...openConversation({ id: base.conversation, role: "initiator", peer: sender, at }),
    agreement,
    phase: "agreed" as const,
  };
  Object.assign(inbound["deps"], { agreementTerms: () => offer });
  const pointer = {
    id: "urn:test:reference",
    issuer: sender.actor,
    owner: sender.party,
    resource: "https://pod.example/report",
    digest: "digest",
    item: { id: need.target, issuer: sender.party, claimType: "report" },
    reader: principal,
    modes: ["Read"] as ["Read"],
    validFrom: at,
    validUntil: base.expiresAt,
    purpose,
    agreement,
    terms: referenceTerms(
      { policy: { ...policy, permissions: [share] } },
      referenceGrant(agreement, offer, sender.party, principal.party).policy,
    ),
    copy: { permitted: true as const, deleteBy: "2026-11-14T09:00:00.000Z" },
  };
  const message = MessageNode.toNode({
    ...base,
    kind: "deliver",
    body: {
      operation: base.body.operation,
      basis: { kind: "agreement", agreement },
      output: {},
      ref: "urn:test:request",
    },
    evidence: [
      {
        role: "grant",
        format: "jws-compact",
        value: await signAccessPointer(f.peer.actorKey, {
          ...pointer,
          reader: { actor: principal.actor, party: principal.party },
        }),
      },
    ],
  }).live;
  rt["state"].conversations[conv.id] = {
    ...conv,
    configuration: CONFIG_ED25519,
    operation: base.body.operation,
    requests: {
      "urn:test:request": {
        operation: base.body.operation,
        basis: { kind: "agreement", agreement },
        by: "self",
      },
    },
  };
  const result = await rt.receive(await craftSigned(f.peer, message));
  expect(result, JSON.stringify(result)).toMatchObject({
    reason: "indeterminate-policy",
    outbound: [{ message: { kind: "refuse", body: { reason: "indeterminate-policy" } } }],
  });
  const claim = {
    ...pointer.item,
    subject: sender.party,
    currency: "GBP",
    method: "self-reported",
    asOf: at,
    value: 42,
    terms: signedTerms,
  };
  inbound["authorityByConversation"].set(conv.id, {
    id: "urn:test:representation",
    party: sender.party,
  });
  const read = await inbound.admitStatements([{ jws: await signClaim(f.peer.ownerKey, claim) }], {
    task: "credit",
    taskId: conv.id,
    subject: sender.party,
    purpose,
    reference: {
      pointer: { ...pointer, terms: referenceTerms(signedTerms, pointer.terms.grant) },
      conversation: conv.id,
      expired: false,
      status: 200,
      receiptValid: true,
      digestMatches: true,
      readOnly: true,
      evidenceSchema: z.object({ id: z.string() }),
    },
  });
  expect(read, JSON.stringify(read)).toMatchObject({ admitted: 1 });
  const fact = rt["gateMemory"].facts.get(need.target)!;
  expect(
    evaluateItemTerms(
      fact.terms,
      { ...need, admittedAt: fact.admittedAt, retentionDays: 2 },
      undefined,
      current,
    ).verdict,
  ).toBe("fail");
});
