// AUTHORED-BY Codex GPT-6
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { digestBytes, digestOf } from "../src/core/canonical.js";
import { openConversation } from "../src/core/conversation.js";
import { validateMessage } from "../src/core/schema.js";
import { factProvenance, GateMemory, type ItemTerms } from "../src/gates/common.js";
import { OutboundGate } from "../src/gates/outbound.js";
import {
  acceptsOfferedTerms,
  carriesDeletableItem,
  deletionDuties,
  evaluateDerivationTerms,
  evaluateItemTerms,
  termsForForwarding,
} from "../src/gates/quality.js";
import {
  referenceGrant,
  referenceTerms,
  signAccessPointer,
} from "../src/mechanisms/access-pointer.js";
import * as jws from "../src/mechanisms/jws.js";
import { issueSelectiveCredential, presentSelective } from "../src/mechanisms/selective.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { MessageNode } from "../src/model/message-nodes.js";
import { recordEntryDataset, recordEntryFrom, recordGraphIri } from "../src/model/store/record.js";
import { stateDataset, stateFromRdf } from "../src/model/store/state.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { testKey } from "../src/reference/keys.js";
import { craftSigned, mandateOf, signClaim } from "../src/scenarios/common.js";
import { EvidencePod } from "../src/standins/pod-access.js";
import { FictionalSolidStorage } from "../src/standins/storage.js";
import { SnapshotNotSyncedError } from "../src/store/state.js";
import { BASELINE, baselineRegistry } from "../src/suites/baseline.js";
import { type Configuration, profileVersion } from "../src/suites/registry.js";
import { TrustResolver } from "../src/trust/resolver.js";
import {
  ANSWERABLE_CHANGE_CONTEXT,
  ANSWERABLE_CONTEXT,
  ANSWERABLE_REFUSAL_CONTEXT,
} from "../src/wire/contexts.js";
import { readDocument, writeDocument } from "../src/wire/document.js";
import { decodeCompactPayload } from "../src/wire/inspect.js";
import { writeMessagePacket } from "../src/wire/message-packet.js";
import { deferred } from "./helpers/deferred.js";
import {
  controlsFixture,
  operation,
  pausePoint,
  principal,
  required,
  sender,
} from "./helpers/runtime-controls.js";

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
    subject: principal.party,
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
    for (let i = 1; i < inputs; i++) {
      const id = `urn:test:input:${i}`;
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

it("keeps an undecided prohibition on the principal's own item out of approval", async () => {
  const terms: ItemTerms = {
    policy: {
      ...policy,
      prohibitions: [
        {
          type: "prohibition",
          action: "distribute",
          constraints: [{ leftOperand: "count", operator: "lteq", rightOperand: 2 }],
        },
      ],
    },
  };
  expect(await release(current, principal.party, terms)).toMatchObject({
    outcome: "stop",
    decision: { reason: "missing-context" },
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
  // UC-4a makes a readable prohibition decisive under either profile.
  expect(evaluateItemTerms(terms, need)).toMatchObject({
    verdict: "fail",
    reason: "prohibited",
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
  const pinned = required(rt["trust"].keysFor(sender.actor, "actor", at)[0]);
  Object.assign(inbound["deps"], {
    earlierRepresentation: () => ({
      item: { role: "representation", format: "jws-compact", value: f.peer.representationJws },
    }),
  });
  const read = await inbound.admitStatements([{ jws: await signClaim(f.peer.ownerKey, claim) }], {
    task: "credit",
    taskId: conv.id,
    subject: sender.party,
    purpose,
    reference: {
      pointer: { ...pointer, terms: referenceTerms(signedTerms, pointer.terms.grant) },
      conversation: conv.id,
      state: required(rt["state"].conversations[conv.id]),
      delivery: { message, pinned },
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

// AUTHORED-BY OpenAI Codex GPT-6
it("does not substitute the number of inputs for the count of derive or use", () => {
  const count = { leftOperand: "count", operator: "lteq", rightOperand: 1 } as const;
  for (const action of ["http://www.w3.org/ns/odrl/2/derive", "use"] as const) {
    const terms: ItemTerms = {
      policy: { ...policy, permissions: [{ ...use, action, constraints: [count] }] },
    };
    expect(evaluateDerivationTerms(terms, need, 1, current).reason).toBe("missing-context");
    expect(evaluateDerivationTerms(terms, { ...need, count: 1 }, 5, current).verdict).toBe("pass");
    expect(evaluateDerivationTerms(terms, { ...need, count: 2 }, 1, current).verdict).toBe(
      "indeterminate",
    );
  }
});

it("applies a receiver's party and agent to both permissions and prohibitions", () => {
  const check = (terms: ItemTerms) =>
    evaluateItemTerms(terms, { ...need, party: principal.party }, undefined, current);
  for (const assignee of [principal.party, principal.actor]) {
    expect(check({ policy: { ...policy, permissions: [{ ...use, assignee }] } }).verdict).toBe(
      "pass",
    );
    expect(
      check({
        policy: { ...policy, prohibitions: [{ type: "prohibition", action: "use", assignee }] },
      }).verdict,
    ).toBe("fail");
  }
});

it("distinguishes known recipient identities from unknown kinds", () => {
  const broker = "urn:party:broker";
  const reject = (name: string, trusted = false) =>
    evaluateItemTerms(
      {
        policy: {
          ...policy,
          permissions: [share],
          prohibitions: [
            {
              type: "prohibition",
              action: "distribute",
              constraints: [{ leftOperand: "recipient", operator: "eq", rightOperand: name }],
            },
          ],
        },
      },
      {
        ...need,
        action: "distribute",
        recipient: sender.party,
        knownParty: (iri) => trusted && iri === broker,
      },
      undefined,
      current,
    );
  expect(reject("did:example:broker").verdict).toBe("pass");
  expect(reject(broker, true).verdict).toBe("pass");
  expect(reject(sender.party).verdict).toBe("fail");
  expect(reject(broker).reason).toBe("missing-context");
});

it("uses only selected narrower purposes when checking the offered terms", () => {
  const narrow = `${ns}purpose/current-interaction`;
  const wide = `${ns}purpose/service-provision`;
  const terms: ItemTerms = {
    policy: {
      ...policy,
      permissions: [
        { ...use, constraints: [{ leftOperand: "purpose", operator: "eq", rightOperand: narrow }] },
      ],
    },
  };
  expect(acceptsOfferedTerms(terms, [wide], current)).toBe(true);
  expect(acceptsOfferedTerms(terms, [wide], BASELINE)).toBe(false);
  expect(acceptsOfferedTerms(terms, [wide], { ...current, vocabularies: [] })).toBe(false);
});

it("allows use but refuses sharing even with approval when the assigner must be informed", async () => {
  const terms: ItemTerms = {
    policy: { ...policy, permissions: [use, share], obligations: [{ action: "inform" }] },
  };
  expect(evaluateItemTerms(terms, need, undefined, current).verdict).toBe("pass");
  const result = await release(current, principal.party, terms);
  expect(result).toMatchObject({ outcome: "stop", decision: { reason: "terms-not-acceptable" } });
  expect(JSON.stringify(result)).toContain("cannot yet inform the assigner");
});

it("keeps the input's deadline on a derived item", () => {
  const inherited = {
    policy: { id: "urn:derived" },
    inherited: [{ target: need.target, terms: termsForForwarding(limited, at) }],
  };
  expect([...deletionDuties(inherited, "urn:output", "2026-11-14T08:00:00Z")]).toEqual([
    { source: policy.id, due: "2026-11-14T09:00:00.000Z" },
  ]);
});

it.each([
  0, 1, 32,
])("deletes the retained payload after restart with %i days of delay", async (delay) => {
  const f = await controlsFixture();
  const key = await testKey("usage:delete");
  const issuer = "urn:test:bank";
  f.cast.pinIssuer(principal.name, issuer, key);
  f.cast.rule(principal.name, {
    id: "urn:r",
    version: "1",
    source: issuer,
    claimTypes: ["report"],
    subjects: "any",
  });
  const gates = {
    configuration: current,
    purposes: { [purpose]: ["report"] },
    reliance: {
      id: "urn:rel",
      rules: [
        {
          id: "urn:rel:1",
          claimType: "report",
          methods: ["recorded-by-authority"],
          maxAgeDays: 900,
          text: "report",
        },
      ],
    },
  };
  const claim = {
    id: need.target,
    issuer,
    subject: sender.party,
    claimType: "report",
    method: "recorded-by-authority",
    asOf: at,
    value: "SECRET-REPORT",
    terms: {
      policy: {
        ...limited.policy,
        obligations: [{ action: "delete", id: "urn:duty:delete", constraints: [duration] }],
      },
    },
  };
  const jws = await signClaim(key, claim);
  const options = { gates, ...(delay === 32 && { recordPolicy: { period: "P30D" } }) };
  let rt = await f.make(options);
  const arrive = async (n: number) => {
    const m = f.message(n);
    return rt.receive(
      await craftSigned(f.peer, {
        ...m,
        configuration: CONFIG_ED25519,
        body: { ...m.body, operation, purpose },
        evidence: [{ role: "credential", format: "jws-compact", value: jws }],
      }),
    );
  };
  expect((await arrive(1)).disposition).toBe("accepted");
  const work = () => Object.values(f.store.load().duties.work);
  expect(work()).toMatchObject([
    {
      kind: "delete",
      source: "urn:duty:delete",
      itemDigests: [digestOf(claim)],
      status: "pending",
    },
  ]);
  await rt.compact();
  rt.close();
  rt = await f.make(options);
  f.advance((1 + delay) * 86400000);
  if (delay === 32) {
    await rt.closeConversation(f.message(1).conversation, "settled");
    await rt.compact();
    await rt.removeExpiredRecord();
    expect(work()[0]?.status).toBe("pending");
  }
  rt.auditDuties();
  expect(work()[0]?.status).toBe("discharged");
  expect(JSON.stringify(f.store.load().contextItems)).not.toContain(claim.value);
  expect(JSON.stringify(f.store.load().recordMessages)).not.toContain(jws);
  expect(rt["gateMemory"].facts.has(claim.id)).toBe(false);
  const entries = f.ledger.entries().filter(({ record }) => record.itemDigests);
  expect(entries.map(({ record }) => record.type)).toEqual(
    delay
      ? ["duty-created", "duty-missed", "duty-discharged"]
      : ["duty-created", "duty-discharged"],
  );
  for (const entry of entries) {
    const graph = recordGraphIri(entry.hash);
    const data = recordEntryDataset(entry);
    expect(
      data
        .getQuads(null, null, null, graph)
        .some(({ object }) => object.value.endsWith("ItemDeletionDutyRecord")),
    ).toBe(true);
    expect(recordEntryFrom(data, graph).record).toEqual(entry.record);
  }
  expect((await arrive(2)).disposition).toBe("accepted");
  expect(rt["gateMemory"].facts.get(claim.id)?.admittedAt).toBe(f.now().toISOString());
  expect(work().filter(({ status }) => status === "pending")).toHaveLength(1);
  rt.close();
});

it("replaces the deletion schedule only on an unattached source delivery", async () => {
  const f = await controlsFixture();
  f.cast.rule(principal.name, {
    id: "urn:r",
    version: "1",
    source: sender.party,
    claimTypes: ["report"],
    subjects: "any",
  });
  const rt = await f.make({
    gates: {
      configuration: current,
      purposes: { [purpose]: ["report"] },
      reliance: {
        id: "urn:rel",
        rules: [
          {
            id: "urn:rel:1",
            claimType: "report",
            methods: ["self-reported"],
            maxAgeDays: 30,
            text: "report",
          },
        ],
      },
    },
  });
  const claim = {
    id: need.target,
    issuer: sender.party,
    subject: sender.party,
    claimType: "report",
    method: "self-reported",
    asOf: at,
    value: 42,
    terms: limited,
  };
  const signed = await signClaim(f.peer.ownerKey, claim);
  const arrive = async (n: number) => {
    const m = f.message(n);
    return rt.receive(
      await craftSigned(f.peer, {
        ...m,
        configuration: CONFIG_ED25519,
        body: { ...m.body, operation, purpose },
        evidence: [{ role: "credential", format: "jws-compact", value: signed }],
      }),
    );
  };
  expect((await arrive(1)).disposition).toBe("accepted");
  f.advance(3600000);
  expect((await arrive(2)).disposition).toBe("accepted");
  expect(Object.values(f.store.load().duties.work)).toMatchObject([
    { due: "2026-11-14T10:00:00.000Z" },
  ]);
  f.advance(23 * 3600000);
  rt.auditDuties();
  expect(rt["gateMemory"].facts.has(claim.id)).toBe(true);
  f.advance(3600000);
  rt.auditDuties();
  expect(rt["gateMemory"].facts.has(claim.id)).toBe(false);
  rt.close();
});

// AUTHORED-BY Codex GPT-6.2 Sol
async function erasureFixture(
  withApproval = false,
  effects?: import("../src/runtime/agent.js").AgentRuntimeOptions["effects"],
) {
  const f = await controlsFixture(withApproval, !withApproval, [need.target, "urn:test:other"]);
  const bank = "urn:test:bank";
  const key = await testKey("usage:bank");
  f.cast.pinIssuer(principal.name, bank, key);
  for (const source of [bank, sender.party])
    f.cast.rule(principal.name, {
      id: `urn:rule:${source}`,
      version: "1",
      source,
      claimTypes: ["report"],
      subjects: "any",
    });
  const options = {
    effects,
    gates: {
      configuration: current,
      taskId: "urn:test:shared-task",
      purposes: { [purpose]: ["report"] },
      reliance: {
        id: "urn:reliance",
        rules: [
          {
            id: "urn:rule:report",
            claimType: "report",
            methods: ["self-reported" as const, "recorded-by-authority" as const],
            maxAgeDays: 90,
            text: "Report",
          },
        ],
      },
    },
  };
  const rt = await f.make(options);
  const claim = (value: string, id = need.target, issuer = bank, days = 1) => ({
    id,
    issuer,
    subject: sender.party,
    claimType: "report",
    method: "self-reported",
    asOf: at,
    value,
    terms: {
      policy: {
        ...policy,
        permissions: [use, share],
        ...(days && {
          obligations: [
            { action: "delete", constraints: [{ ...duration, rightOperand: `P${days}D` }] },
          ],
        }),
      },
    },
  });
  const sign = (c: ReturnType<typeof claim>) =>
    signClaim(c.issuer === bank ? key : f.peer.ownerKey, c);
  const send = async (n: number, ...claims: ReturnType<typeof claim>[]) => {
    const message = f.message(n);
    const evidence = await Promise.all(
      claims.map(async (c) => ({
        role: "credential" as const,
        format: "jws-compact" as const,
        value: await sign(c),
      })),
    );
    return rt.receive(
      await craftSigned(f.peer, { ...message, body: { ...message.body, purpose }, evidence }),
    );
  };
  return { f, rt, claim, sign, send, options, key };
}

it("erases only the due digest and keeps the other signed statement across restart", async () => {
  const { f, rt, claim, send, sign, options } = await erasureFixture();
  const own = required((await f.start(rt)).outbound[0]);
  const evil = claim("DELETE", principal.actor, sender.party);
  const survivor = claim("KEEP", "urn:test:other", undefined, 0);
  survivor.subject = principal.actor;
  const proof = await sign(survivor);
  expect((await send(1, evil, survivor)).disposition).toBe("accepted");
  const id = f.message(1).id;
  const before = required(f.store.load().recordMessages[id]);
  f.advance(86400000);
  rt.auditDuties();
  const state = f.store.load();
  expect(state.recordMessages[id]).toMatchObject({
    digest: before.digest,
    direction: "in",
    conversation: before.conversation,
    kind: "invoke",
  });
  expect(state.recordMessages[id]?.jws).toBeUndefined();
  expect(state.outbox[own.id]?.wire).toEqual(own.wire);
  expect(state.recordMessages[own.id]).toBeDefined();
  expect(JSON.stringify(state)).not.toContain("DELETE");
  expect(JSON.stringify(state)).not.toContain(await sign(evil));
  expect(rt["gateMemory"].facts.get(survivor.id)?.compactProof).toBe(proof);
  expect(stateFromRdf(stateDataset(state)).recordMessages).toEqual(state.recordMessages);
  rt.close();
  const reopened = await f.make({
    ...options,
    handlers: [
      {
        ...f.handler,
        onInvoke: () => ({
          type: "deliver",
          output: {},
          evidence: [{ role: "credential", format: "jws-compact", value: proof }],
        }),
      },
    ],
  });
  expect(reopened["gateMemory"].facts.get(survivor.id)).toMatchObject({
    statement: survivor,
    compactProof: proof,
  });
  const request = f.message(2);
  const reply = await reopened.receive(
    await craftSigned(f.peer, { ...request, body: { ...request.body, purpose } }),
  );
  expect(reply.outbound[0]?.message.evidence?.[0]?.value, reply.reason).toBe(proof);
  expect(reopened["inbound"]["credentialBytes"].has(digestBytes(proof))).toBe(true);
  reopened.close();
});

it("rejects an audit after a state sync failure before erasing a retained proof", async () => {
  const { f, rt, claim, send } = await erasureFixture();
  try {
    expect((await send(1, claim("RETAINED"))).disposition).toBe("accepted");
    const { id, conversation } = f.message(1);
    const proof = required(f.store.load().recordMessages[id]?.jws);
    const failure = new SnapshotNotSyncedError(new Error("Directory sync failed"));
    using save = vi.spyOn(f.store, "save").mockImplementationOnce(() => {
      throw failure;
    });
    await expect(rt.checkpoint()).rejects.toBe(failure);

    f.advance(86400000);
    expect(() => rt.auditDuties()).toThrow(failure);
    expect(() => rt.notificationDuties()).toThrow(failure);
    const { jws } = await rt.exportRecord(conversation);
    expect(decodeCompactPayload(jws).messages).toContainEqual(
      expect.objectContaining({ direction: "in", jws: proof }),
    );
  } finally {
    rt.close();
  }
});

it("keeps independent deletion dates for two statements with one id", async () => {
  const { f, rt, claim, send } = await erasureFixture();
  const old = claim("FIRST");
  const next = claim("SECOND", old.id, sender.party, 30);
  await send(1, old);
  await send(2, next);
  expect(Object.values(f.store.load().duties.work).map((w) => w.itemDigests)).toEqual([
    [digestOf(old)],
    [digestOf(next)],
  ]);
  f.advance(86400000);
  rt.auditDuties();
  expect(JSON.stringify(f.store.load())).not.toContain("FIRST");
  expect(rt["gateMemory"].facts.get(old.id)?.statement).toEqual(next);
  f.advance(29 * 86400000);
  rt.auditDuties();
  expect(rt["gateMemory"].facts.has(next.id)).toBe(false);
  expect(JSON.stringify(f.store.load())).not.toContain("SECOND");
});

it("resolves an id to all its held versions and leaves a statement that names it", async () => {
  const { f, rt, claim, send } = await erasureFixture();
  const old = claim("FIRST");
  const next = claim("SECOND", old.id, sender.party);
  const other = claim("THIRD", "urn:test:other", undefined, 0);
  other.subject = old.id;
  await send(1, old, other);
  await send(2, next);
  rt["erasePayloads"](new Set([old.id]));
  rt["persist"]();
  expect(rt["gateMemory"].facts.get(other.id)?.statement).toEqual(other);
  expect(JSON.stringify(f.store.load().contextItems)).not.toMatch(/FIRST|SECOND/);
});

it("drops a question that holds the deleted input", async () => {
  const { f, rt, claim, send } = await erasureFixture(true);
  const input = claim("HELD");
  expect((await send(1, input)).disposition).toBe("pending-approval");
  expect(rt.pendingApprovals()).toHaveLength(1);
  f.advance(86400000);
  rt.auditDuties();
  expect(rt.pendingApprovals()).toEqual([]);
  expect(JSON.stringify(f.store.load())).not.toContain("HELD");
});

it("finishes an effect on its full input before an audit erases it", async () => {
  const pause = pausePoint();
  const id = "urn:test:effect";
  const execute = vi.fn(async () => {
    await pause.here();
    expect(rt["gateMemory"].facts.get(input.id)?.statement).toEqual(input);
    return { conclusion: "completed" as const, observed: {} };
  });
  const { f, rt, claim, send } = await erasureFixture(false, [{ id, execute, reconcile: execute }]);
  const input = claim("IN-FLIGHT");
  await send(1, input);
  const action = rt.runTask({
    taskId: id,
    kind: "example",
    plan: {
      adapter: id,
      key: id,
      activityType: "example",
      params: { input },
      intent: {
        action: "use",
        operation: operation.id,
        target: operation.id,
        conversation: id,
        parameters: {},
      },
    },
  });
  await Promise.race([
    pause.during(async () => {
      f.advance(86400000);
      rt.auditDuties();
    }),
    action.then((result) => {
      if (!execute.mock.calls.length) throw new Error(JSON.stringify(result.decisions));
    }),
  ]);
  expect((await action).effect?.conclusion).toBe("completed");
  expect(execute).toHaveBeenCalledOnce();
  expect(rt["gateMemory"].facts.has(input.id)).toBe(false);
  expect(JSON.stringify(f.store.load())).not.toContain("IN-FLIGHT");
});

it("defers a duty audit until the record export finishes signing", async () => {
  const { f, rt, claim, send } = await erasureFixture();
  try {
    expect((await send(1, claim("IN-EXPORT"))).disposition).toBe("accepted");
    const { id, conversation } = f.message(1);
    const proof = required(f.store.load().recordMessages[id]?.jws);
    const started = deferred();
    const resume = deferred();
    const sign = jws.signCompact;
    using signing = vi.spyOn(jws, "signCompact").mockImplementation(async (key, typ, payload) => {
      if (typ === "awp-record-segment+jws") {
        started.resolve();
        await resume.promise;
      }
      return sign(key, typ, payload);
    });
    const exporting = rt.exportRecord(conversation);
    try {
      await started.promise;
      f.advance(86400000);
      rt.auditDuties();
      expect(f.store.load().recordMessages[id]?.jws).toBe(proof);
    } finally {
      resume.resolve();
      await exporting;
    }
    expect(f.store.load().recordMessages[id]?.jws).toBeUndefined();
  } finally {
    rt.close();
  }
});

it("counts one subject for ten inputs regardless of a declared group size", async () => {
  const terms: ItemTerms = {
    policy: {
      ...policy,
      permissions: [
        share,
        {
          type: "permission",
          action: "aggregate",
          constraints: [{ leftOperand: "count", operator: "gteq", rightOperand: 2 }],
        },
      ],
    },
  };
  expect(await release(current, sender.party, terms, false, 10)).toBe(false);
});

it("checks attached and inherited deletion duties only for 0.2 agreement proofs", async () => {
  const { f, message, claim, item } = await evidenceFixture();
  const value = await signClaim(f.peer.ownerKey, { ...claim, terms: { policy } });
  for (const terms of [
    attached,
    { policy, inherited: [{ target: need.target, terms: limited }] },
  ]) {
    const evidence = { ...item, value, terms };
    for (const kind of ["propose", "accept"] as const) {
      const proof = {
        ...message,
        kind,
        evidence: [evidence],
      } as unknown as import("../src/core/types.js").AnyMessage;
      expect(carriesDeletableItem(proof, current)).toBe(true);
      expect(carriesDeletableItem(proof, BASELINE)).toBe(false);
    }
  }
  expect(carriesDeletableItem(message, current)).toBe(false);
});

it("uses the purpose of this request, even with an earlier admission in the same task", async () => {
  const { f, rt, claim, send, sign, options } = await erasureFixture();
  const input = claim("REPLY", need.target, undefined, 0);
  await send(1, input);
  const value = await sign(input);
  const handler: import("../src/runtime/operations.js").OperationHandler = {
    ...f.handler,
    onInvoke: () => ({
      type: "deliver",
      output: {},
      evidence: [{ role: "credential", format: "jws-compact", value }],
    }),
  };
  rt.close();
  const receiver = await f.make({
    gates: { ...options.gates, taskId: "urn:test:shared-task" },
    handlers: [handler],
  });
  const missing = await receiver.receive(await f.signed(2));
  expect(missing).toMatchObject({ reason: "missing-context", outbound: [] });
  const declared = f.message(3);
  const reply = await receiver.receive(
    await craftSigned(f.peer, { ...declared, body: { ...declared.body, purpose } }),
  );
  expect(reply.outbound[0]?.message.evidence?.[0]?.value, reply.reason).toBe(value);
});

it("keeps the 0.1 fact that names a deleted item", async () => {
  const f = await controlsFixture();
  const rt = await f.make();
  const held = (id: string, subject: string) => {
    const statement = { id, subject, issuer: sender.party, claimType: "report", value: 1 };
    rt["gateMemory"].facts.set(id, {
      id,
      subject,
      source: sender.party,
      label: "Report",
      claimType: "report",
      statement,
      digest: digestOf(statement),
    });
    rt["gateMemory"].enter("urn:task", {
      id,
      subject,
      source: sender.party,
      label: "Report",
      claimType: "report",
      statement,
      digest: digestOf(statement),
      kind: "statement",
      accepted: true,
    });
  };
  held("urn:test:item", sender.party);
  held("urn:test:names-it", "urn:test:item");
  rt["erasePayloads"](new Set(["urn:test:item"]));
  expect([...rt["gateMemory"].facts.keys()]).toEqual(["urn:test:names-it"]);
});

it("erases a selective disclosure and keeps its sibling proof and request purpose across restart", async () => {
  const { f, rt, key, claim, options } = await erasureFixture();
  const first = claim("DELETE");
  const other = claim("KEEP", "urn:test:other", undefined, 0);
  const selective = async (item: typeof first) => {
    const issued = await issueSelectiveCredential(
      key,
      {
        id: item.id + ":credential",
        issuer: item.issuer,
        subject: item.subject,
        method: "recorded-by-authority",
        asOf: item.asOf,
      },
      [{ id: item.id, claimType: item.claimType, value: item.value, terms: item.terms }],
    );
    return required(presentSelective(issued, [item.id])[0]);
  };
  const evidence = await Promise.all([selective(first), selective(other)]);
  const message = f.message(1);
  await rt.receive(
    await craftSigned(f.peer, { ...message, body: { ...message.body, purpose }, evidence }),
  );
  expect(rt["gateMemory"].facts.get(first.id)?.compactProof).toBe(evidence[0]?.value);
  f.advance(86400000);
  rt.auditDuties();
  const saved = f.store.load();
  expect(JSON.stringify(saved)).not.toContain(required(evidence[0]).value);
  expect(saved.recordMessages[message.id]).toMatchObject({ requestPurpose: purpose });
  rt.close();
  const restored = await f.make(options);
  expect(restored["purposeOf"](message.conversation, message.id)).toBe(purpose);
  expect(restored["gateMemory"].facts.has(first.id)).toBe(false);
  expect(restored["gateMemory"].facts.get(other.id)?.compactProof).toBe(evidence[1]?.value);
});

it("reconciles an uncertain effect by the digest of the erased parameters", async () => {
  const id = "urn:test:effect";
  const execute = vi.fn(async () => ({ conclusion: "uncertain" as const, reason: "unconfirmed" }));
  const reconcile = vi.fn(async () => ({ conclusion: "completed" as const, observed: {} }));
  const { f, rt, claim, send, options } = await erasureFixture(false, [{ id, execute, reconcile }]);
  const input = claim("ERASE-DURING-RECONCILIATION");
  await send(1, input);
  const params = { input };
  await rt.runTask({
    taskId: id,
    kind: "example",
    plan: {
      adapter: id,
      key: id,
      activityType: "example",
      params,
      intent: {
        action: "use",
        operation: operation.id,
        target: operation.id,
        conversation: id,
        parameters: {},
      },
    },
  });
  expect(f.store.load().effects[id]?.status).toBe("attempting");
  f.advance(86400000);
  rt.auditDuties();
  expect(JSON.stringify(f.store.load())).not.toContain(input.value);
  rt.close();
  const restarted = await f.make(options);
  await restarted.recover();
  expect(reconcile).toHaveBeenCalledWith(id, undefined, digestOf(params));
  expect(f.store.load().effects[id]?.conclusion).toBe("completed");
  expect(execute).toHaveBeenCalledOnce();
});
