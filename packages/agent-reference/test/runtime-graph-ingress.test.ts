// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 2)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f)
import { DataFactory } from "n3";
import { expect, it, vi } from "vitest";
import { digestBytes } from "../src/core/canonical.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import type { VerificationResult } from "../src/core/types.js";
import { GateMemory } from "../src/gates/common.js";
import { InboundGate } from "../src/gates/inbound.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { CoreNode } from "../src/model/core-node.js";
import { EvidenceItemNode } from "../src/model/evidence-item.js";
import { MessageNode } from "../src/model/message-nodes.js";
import { StatementQualityNode } from "../src/model/quality.js";
import {
  CONFIG_ED25519,
  CONFIG_PUBLIC,
  CONFIG_TRANSPORT_EMAIL,
} from "../src/profile/configurations.js";
import { PILOT_PROFILE } from "../src/profile/vocabulary.js";
import { testKey } from "../src/reference/keys.js";
import { AgentRuntime } from "../src/runtime/agent.js";
import { MemoryLedger } from "../src/store/ledger.js";
import { MemoryStateStore } from "../src/store/state.js";
import { TrustResolver } from "../src/trust/resolver.js";
import { writeAttachmentDocument } from "../src/wire/attachments.js";
import { sign } from "../src/wire/authenticity.js";
import { signCompact } from "../src/wire/jws-compact.js";
import { writeMessagePacket } from "../src/wire/message-packet.js";

const at = "2026-11-13T09:00:00.000Z";
const ownListResolver = (trust: TrustStore) =>
  new TrustResolver({ principal: trust.data.owner, trust, name: String, ownList: [] });

async function unsignedRequestFixture() {
  const receiver = "urn:test:receiver";
  const gate = new InboundGate({
    identity: { actor: receiver },
    trust: await TrustStore.load({ version: 1, owner: receiver, keys: [], sourceAuthority: [] }),
    limits: DEFAULT_LIMITS,
    now: () => at,
    record: () => {},
    gate: {},
    memory: new GateMemory(),
    agreementTerms: () => undefined,
  });
  const request = {
    profile: PILOT_PROFILE,
    configuration: CONFIG_PUBLIC,
    id: "urn:test:unsigned-request",
    conversation: "urn:test:conversation",
    kind: "invoke",
    from: {},
    to: { actor: receiver },
    createdAt: at,
    expiresAt: "2026-11-13T10:00:00.000Z",
    body: {
      operation: { id: "urn:test:operation", version: "1" },
      input: {},
      basis: { kind: "public" },
    },
  } as const;
  return { gate, request };
}

// MW-13: a document over a limit is refused for the limit, whatever its bytes say.
it.each([
  ["is too large", { text: "x".repeat(70_000) }, "bounds-exceeded", "too-large"],
  ["holds too long a string", { text: "x".repeat(17_000) }, "bounds-exceeded", "string-too-long"],
  ["holds too long an array", { list: Array(513).fill(1) }, "bounds-exceeded", "array-too-long"],
  [
    "nests too deep",
    { list: JSON.parse(`${"[".repeat(20)}${"]".repeat(20)}`) },
    "bounds-exceeded",
    "too-deep",
  ],
  [
    "holds too many values",
    { list: Array(20).fill(Array(400).fill(1)) },
    "bounds-exceeded",
    "too-many-nodes",
  ],
] as const)("refuses a native document that %s", async (_, extra, reason, detail) => {
  const { gate, request } = await unsignedRequestFixture();
  const packet = await writeMessagePacket(MessageNode.toNode(request), { unsigned: true });
  const jsonld = JSON.stringify({ ...JSON.parse(packet.jsonld), ...extra });
  expect(await gate.verifyIntegrity({ ...packet, jsonld }, {}, () => false)).toMatchObject({
    ok: false,
    reason,
    detail,
  });
});

it.each([
  "native",
  "legacy",
])("refuses an operator-only sender on a %s unsigned request", async (format) => {
  const { gate, request } = await unsignedRequestFixture();
  const verify = async (message: typeof request) => {
    const wire =
      format === "native"
        ? await writeMessagePacket(MessageNode.toNode(message), { unsigned: true })
        : { format: "awp-unsigned-json/0.1", payload: JSON.stringify(message) };
    return gate.verifyIntegrity(wire, {}, () => false);
  };
  expect(await verify(request)).toMatchObject({ ok: true });
  expect(await verify({ ...request, from: { operator: "urn:test:operator" } })).toMatchObject({
    ok: false,
    reason: "unsigned-not-allowed",
  });
});

it.each([
  ["createdAt", "2026-11-13T09:30:00", "not-yet-valid"],
  ["expiresAt", "2026-11-13T08:30:00", "expired"],
] as const)("requires an offset in %s on an unsigned public graph request", async (field, time, reason) => {
  const { gate, request } = await unsignedRequestFixture();
  const verify = async (value: string) => {
    const node = MessageNode.toNode({
      ...request,
      createdAt: "2026-11-13T08:00:00Z",
      [field]: value,
    });
    const wire = await writeMessagePacket(node, { unsigned: true });
    return gate.verifyIntegrity(wire, {}, () => false);
  };
  expect(await verify(`${time}Z`)).toMatchObject({ ok: false, reason });
  expect(await verify(time)).toMatchObject({ ok: false, reason: "malformed" });
});

async function credentialFixture() {
  const actor = await testKey("22d/graph-actor"),
    source = await testKey("22d/graph-source"),
    peer = await testKey("38e/graph-peer");
  const trust = await TrustStore.load({
    version: 1,
    owner: "urn:test:receiver",
    sourceAuthority: [],
    keys: [
      { ...actor, role: "actor", subject: "urn:test:sender" },
      { ...peer, role: "actor", subject: "urn:test:peer" },
      { ...source, role: "issuer", subject: "urn:test:source" },
    ].map(({ kid, alg, publicJwk, role, subject }) => ({
      kid,
      alg,
      publicJwk,
      role: role as "actor" | "issuer",
      subject,
      ...(role === "actor" ? { party: "urn:test:principal" } : {}),
    })),
  });
  const jws = await signCompact(source, "awp-statement+jws", {
    issuer: "urn:test:source",
    claimType: "count",
    subject: "urn:test:sender",
    count: 1,
  });
  const packet = async (node: MessageNode, key = actor) => {
    const prepared = await writeAttachmentDocument(node);
    return {
      format: "awp-jsonld/0.1" as const,
      jsonld: JSON.stringify(
        await sign(prepared.document, {
          suite: "jws",
          key,
          verificationMethod: "urn:awp:key:" + key.kid,
          created: at,
        }),
      ),
      attachments: prepared.attachments,
    };
  };
  return { trust, jws, packet, peer };
}

it("refuses an expired graph message without offsets even when signed by a pinned sender", async () => {
  const { trust, packet } = await credentialFixture();
  const gate = new InboundGate({
    identity: { actor: "urn:test:receiver" },
    trust,
    limits: DEFAULT_LIMITS,
    now: () => at,
    record: () => {},
    gate: {},
    memory: new GateMemory(),
    agreementTerms: () => undefined,
  });
  const verify = async (offset: string) => {
    const node = MessageNode.toNode({
      profile: PILOT_PROFILE,
      configuration: CONFIG_ED25519,
      id: "urn:test:signed-old",
      conversation: "urn:test:conversation",
      kind: "describe",
      from: { actor: "urn:test:sender" },
      to: { actor: "urn:test:receiver" },
      createdAt: `2026-11-12T08:00:00${offset}`,
      expiresAt: `2026-11-12T08:05:00${offset}`,
      body: {},
    });
    return gate.verifyIntegrity(await packet(node), {}, () => false);
  };
  expect(await verify("Z")).toMatchObject({ ok: false, reason: "expired" });
  expect(await verify("")).toMatchObject({ ok: false, reason: "malformed" });
});

it("a profile-refused opener leaves the conversation available to a different pinned peer", async () => {
  const { trust, jws, packet, peer } = await credentialFixture();
  const receiver = await testKey("38e/graph-receiver");
  const store = new MemoryStateStore();
  const open = (store: MemoryStateStore) =>
    AgentRuntime.create({
      identity: { actor: "urn:test:receiver" },
      actorKeys: [receiver],
      accepted: [CONFIG_ED25519],
      handlers: [],
      trust,
      gates: { resolver: ownListResolver(trust) },
      store,
      ledger: new MemoryLedger(),
      now: () => new Date(at),
      newId: () => "urn:test:description-response",
    });
  const opener = {
    profile: PILOT_PROFILE,
    configuration: CONFIG_ED25519,
    id: "urn:test:valid-opener",
    conversation: "urn:test:shared-conversation",
    kind: "describe",
    from: { actor: "urn:test:peer" },
    to: { actor: "urn:test:receiver" },
    createdAt: at,
    expiresAt: "2026-11-13T10:00:00.000Z",
    body: {},
  } as const;
  const refused = MessageNode.toNode({
    ...opener,
    id: "urn:test:profile-refused-opener",
    profile: "urn:test:unsupported-profile",
    from: { actor: "urn:test:sender" },
    evidence: [{ role: "credential", format: "jws-compact", value: jws }],
  });
  const valid = await packet(MessageNode.toNode(opener), peer);
  const control = await open(new MemoryStateStore());
  const expected = await control.receive(valid);
  expect(expected).toMatchObject({ disposition: "accepted", phase: "described" });

  const runtime = await open(store);
  await runtime.compact();
  const before = store.load();
  expect(await runtime.receive(await packet(refused))).toMatchObject({
    reason: "unsupported-profile",
  });
  const afterRefusal = store.load();
  const actual = await runtime.receive(valid);
  expect(actual).toMatchObject({ disposition: expected.disposition, phase: expected.phase });
  expect(actual.outbound.map((out) => out.message)).toEqual(
    expected.outbound.map((out) => out.message),
  );
  // The refused opener passed integrity, so CORE-IN-18 counts it against its verified key.
  // The refusal is recorded, so the saved ledger head moves on; nothing else may change.
  const { senderWindows, ledgerAuditHead: refusalHead, ...afterRest } = afterRefusal;
  const { ledgerAuditHead: beforeHead, ...beforeRest } = before;
  expect(afterRest).toEqual(beforeRest);
  expect(refusalHead?.seq ?? 0).toBeGreaterThanOrEqual(beforeHead?.seq ?? 0);
  expect(Object.values(senderWindows ?? {})).toEqual([[Date.parse(at)]]);

  const admittedState = store.load();
  const conflicting = MessageNode.toNode({ ...opener, profile: "urn:test:unsupported-profile" });
  expect(await runtime.receive(await packet(conflicting, peer))).toMatchObject({
    disposition: "rejected",
    reason: "replay-conflict",
  });
  // A replay is charged to the separate replay quota; nothing else in the state changes.
  const {
    senderWindows: replayWindows,
    ledgerAuditHead: _replayHead,
    ...replayRest
  } = store.load();
  const {
    senderWindows: admittedWindows,
    ledgerAuditHead: _admittedHead,
    ...admittedRest
  } = admittedState;
  expect(replayRest).toEqual(admittedRest);
  expect(
    Object.keys(replayWindows ?? {}).filter((bucket) => !(bucket in (admittedWindows ?? {}))),
  ).toEqual([expect.stringMatching(/^duplicate:/)]);
});

it("admits live wrappers, checks original projections, and explicitly resolves prior credentials", async () => {
  const { trust, jws, packet } = await credentialFixture();
  const records: unknown[] = [];
  const gate = new InboundGate({
    identity: { actor: "urn:test:receiver" },
    trust,
    limits: DEFAULT_LIMITS,
    now: () => at,
    record: (record) => records.push(record),
    gate: {},
    memory: new GateMemory(),
    agreementTerms: () => undefined,
  });
  const make = (id: string) =>
    MessageNode.toNode({
      profile: PILOT_PROFILE,
      configuration: CONFIG_ED25519,
      id: "urn:test:" + id,
      conversation: "urn:test:conversation",
      kind: "invoke",
      from: { actor: "urn:test:sender" },
      to: { actor: "urn:test:receiver" },
      createdAt: at,
      expiresAt: "2026-11-13T10:00:00.000Z",
      body: {
        operation: { id: "urn:test:operation", version: "1" },
        input: { count: 1 },
        basis: { kind: "public" },
      },
    });
  const first = make("first");
  first.evidence = [{ role: "credential", format: "jws-compact", value: jws }];
  const signed = await packet(first);
  const accepted = await gate.verifyIntegrity(signed, {}, () => false);
  expect(accepted.ok).toBe(true);
  if (!accepted.ok) throw new Error(accepted.detail);
  gate.stageCredentials(accepted.message)();
  expect(records).toContainEqual(
    expect.objectContaining({
      type: "verification",
      protectedObject: digestBytes(signed.jsonld),
      outcome: "valid",
      attributedTo: "urn:test:sender",
    }),
  );
  const doc = JSON.parse(signed.jsonld);
  doc.expiresAt = "2026-11-13T09:30:00.000Z";
  const tampered = { ...signed, jsonld: JSON.stringify(doc) };
  expect(await gate.verifyIntegrity(tampered, {}, () => false)).toMatchObject({
    ok: false,
    reason: "bad-signature",
  });
  const refused = records.at(-1) as VerificationResult;
  expect(refused).toMatchObject({
    type: "verification",
    protectedObject: digestBytes(tampered.jsonld),
    outcome: "invalid",
  });
  expect(refused).not.toHaveProperty("attributedTo");
  expect(accepted.message).toBeInstanceOf(MessageNode);
  expect(accepted.message.body).toBeInstanceOf(CoreNode);
  const view = accepted.message as unknown as MessageNode;
  const credential = accepted.message.evidence![0] as unknown as EvidenceItemNode;
  const quality = StatementQualityNode.from(
    credential.credential!.payload as unknown as import("../src/model/quality.js").QualityInput,
  );
  expect(quality.dataset).toBe(view.dataset);
  expect(quality.claimType).toBe("count");
  const claimType = credential.credential!.subjectPayload.entries.find(
    (entry) => entry.name === "claimType",
  )!;
  claimType.domainValue = DataFactory.literal("changed-count");
  expect(quality.claimType).toBe("changed-count");
  claimType.domainValue = DataFactory.literal("count");
  const input = (view.getField("body") as import("../src/model/message-nodes.js").InvokeBodyNode)
    .input;
  input.entries[0]!.domainValue = DataFactory.literal(
    "2",
    DataFactory.namedNode("http://www.w3.org/2001/XMLSchema#integer"),
  );
  expect((accepted.message.body as import("../src/core/types.js").InvokeBody).input.count).toBe(2);
  const second = make("second");
  second.evidence = [
    EvidenceItemNode.byDigest(
      { role: "credential", format: "jws-compact", digest: digestBytes(jws) },
      "urn:test:prior",
      second.dataset,
    ),
  ];
  const prior = await gate.verifyIntegrity(await packet(second), {}, () => false);
  expect(prior.ok).toBe(true);
  if (prior.ok) expect(prior.message.evidence?.[0]?.value).toBe(jws);
  const missing = make("missing");
  missing.evidence = [
    EvidenceItemNode.byDigest(
      { role: "credential", format: "jws-compact", digest: "sha-256:" + "0".repeat(64) },
      "urn:test:missing-prior",
      missing.dataset,
    ),
  ];
  expect(await gate.verifyIntegrity(await packet(missing), {}, () => false)).toMatchObject({
    ok: false,
    reason: "evidence-invalid",
    detail: "prior-credential-missing-or-digest-mismatch",
  });
  const altered = make("altered");
  altered.evidence = [{ role: "credential", format: "jws-compact", value: jws }];
  const claim = altered.evidence![0]!.credential!.subjectPayload.entries.find(
    (entry) => entry.name === "count",
  )!;
  claim.domainValue = DataFactory.literal(
    "99",
    DataFactory.namedNode("http://www.w3.org/2001/XMLSchema#integer"),
  );
  expect(await gate.verifyIntegrity(await packet(altered), {}, () => false)).toMatchObject({
    ok: false,
    reason: "evidence-invalid",
    detail: "original-credential-projection-mismatch",
  });
});

it("leaves credential references unresolved after a refused message and restores older admissions", async () => {
  const { trust, jws, packet } = await credentialFixture();
  const receiver = await testKey("38d/graph-receiver");
  const store = new MemoryStateStore();
  const ledger = new MemoryLedger();
  const open = (
    state = new MemoryStateStore(),
    evidenceLedger = state === store ? ledger : new MemoryLedger(),
  ) =>
    AgentRuntime.create({
      identity: { actor: "urn:test:receiver" },
      actorKeys: [receiver],
      accepted: [CONFIG_ED25519],
      handlers: [],
      trust,
      gates: { resolver: ownListResolver(trust) },
      store: state,
      ledger: evidenceLedger,
      now: () => new Date(at),
    });
  const describe = (
    id: string,
    {
      to = "urn:test:receiver",
      profile = PILOT_PROFILE,
      configuration = CONFIG_ED25519,
    }: { to?: string; profile?: string; configuration?: string } = {},
  ) =>
    MessageNode.toNode({
      profile,
      configuration,
      id: `urn:test:${id}`,
      conversation: `urn:test:conversation:${id}`,
      kind: "describe",
      from: { actor: "urn:test:sender", onBehalfOf: "urn:test:principal" },
      to: { actor: to },
      createdAt: at,
      expiresAt: "2026-11-13T10:00:00.000Z",
      body: {},
    });
  const carrying = describe("carrying");
  carrying.evidence = [{ role: "credential", format: "jws-compact", value: jws }];
  const carryingWire = await packet(carrying);
  const citing = describe("citing");
  citing.evidence = [
    EvidenceItemNode.byDigest(
      { role: "credential", format: "jws-compact", digest: digestBytes(jws) },
      "urn:test:previous",
      citing.dataset,
    ),
  ];
  const citingWire = await packet(citing);
  const control = await open();
  const baseline = await control.receive(citingWire);
  expect(baseline).toMatchObject({
    disposition: "rejected",
    reason: "evidence-invalid",
    detail: "prior-credential-missing-or-digest-mismatch",
  });
  const runtime = await open(store);
  expect(
    await runtime.receive(carryingWire, {
      binding: "email-mime/0.1",
      checkEmailParity: () => "the footer differs",
    }),
  ).toMatchObject({ disposition: "rejected", reason: "human-parity-mismatch" });
  expect(await runtime.receive(citingWire)).toEqual(baseline);
  const misaddressed = describe("misaddressed", { to: "urn:test:other-receiver" });
  misaddressed.evidence = [{ role: "credential", format: "jws-compact", value: jws }];
  expect(await runtime.receive(await packet(misaddressed))).toMatchObject({
    disposition: "rejected",
    reason: "wrong-audience",
  });
  expect(await runtime.receive(citingWire)).toEqual(baseline);
  const unsupported = describe("unsupported", { profile: "urn:test:unsupported-profile" });
  unsupported.evidence = [{ role: "credential", format: "jws-compact", value: jws }];
  expect(await runtime.receive(await packet(unsupported))).toMatchObject({
    reason: "unsupported-profile",
  });
  expect(await runtime.receive(citingWire)).toEqual(baseline);
  const unaccepted = describe("unaccepted", { configuration: CONFIG_TRANSPORT_EMAIL });
  unaccepted.evidence = [{ role: "credential", format: "jws-compact", value: jws }];
  expect(
    await runtime.receive(await packet(unaccepted), { binding: "email-mime/0.1" }),
  ).toMatchObject({
    disposition: "accepted",
    reason: "unsupported-configuration",
  });
  // Older snapshots may say transport accepted even when the inbound gate refused.
  const refusedState = store.load();
  const refusedRecord = refusedState.recordMessages[unaccepted.id];
  if (!refusedRecord) throw new Error("Missing refused message record");
  delete refusedRecord.credentialsAdmitted;
  store.save(refusedState);
  const refusedHead = ledger.head();
  const refusedLedger = MemoryLedger.from(ledger.entries(), { expectedHead: refusedHead });
  const resumed = await open(store);
  expect(await resumed.receive(citingWire)).toEqual(baseline);

  // Changing a recorded refusal without resealing it cannot restore the credential.
  let readingRefusedMessage = false;
  const tampered = refusedLedger.entries().map((entry) => {
    const { record } = entry;
    if (record.type === "message-in") readingRefusedMessage = record.id === unaccepted.id;
    if (
      readingRefusedMessage &&
      record.type === "gate-decision" &&
      record.gate === "inbound-gate"
    ) {
      readingRefusedMessage = false;
      expect(record.outcome).not.toBe("admit");
      return { ...entry, record: { ...record, outcome: "admit" } };
    }
    return entry;
  });
  expect(tampered).not.toEqual(refusedLedger.entries());
  const readTampered = vi.spyOn(refusedLedger, "entries").mockReturnValue(tampered);
  try {
    const tamperedStore = new MemoryStateStore();
    tamperedStore.save(refusedState);
    const tamperedRestart = await open(tamperedStore, refusedLedger);
    expect(await tamperedRestart.receive(citingWire)).toMatchObject({
      disposition: "rejected",
      reason: "record-unavailable",
      detail: "A retained legacy credential has no matching recorded admission.",
    });
  } finally {
    readTampered.mockRestore();
  }

  const admitted = await resumed.receive(carryingWire);
  expect(admitted.disposition, `${admitted.reason}: ${admitted.detail}`).toBe("accepted");
  const oldState = store.load();
  const oldHead = ledger.head();
  const oldEntries = ledger.entries().slice();
  const restart = () =>
    open(MemoryStateStore.from(oldState), MemoryLedger.from(oldEntries, { expectedHead: oldHead }));
  const restarted = await restart();
  for (const rt of [resumed, restarted])
    expect(await rt.receive(citingWire)).toMatchObject({ disposition: "accepted" });

  // Reopen a pre-marker snapshot captured after the first admitted packet.
  const oldRecord = oldState.recordMessages[carrying.id];
  if (!oldRecord) throw new Error("Missing admitted message record");
  delete oldRecord.credentialsAdmitted;
  expect(await (await restart()).receive(citingWire)).toMatchObject({ disposition: "accepted" });

  const entries = oldEntries;
  const messageIndex = entries.findIndex(
    ({ record }) => record.type === "message-in" && record.id === carrying.id,
  );
  const decisionIndex = entries.findIndex(
    ({ record }, index) =>
      index > messageIndex && record.type === "gate-decision" && record.gate === "inbound-gate",
  );
  expect(messageIndex).toBeGreaterThanOrEqual(0);
  expect(decisionIndex).toBeGreaterThan(messageIndex);
  for (const missing of [messageIndex, decisionIndex]) {
    const retained = new MemoryLedger();
    for (const [index, entry] of entries.entries()) {
      if (index !== missing) retained.append(entry.record, entry.at);
    }
    const state = MemoryStateStore.from({ ...oldState, ledgerAuditHead: retained.head() });
    expect(await (await open(state, retained)).receive(citingWire)).toMatchObject({
      disposition: "rejected",
      reason: "record-unavailable",
      detail: "A retained legacy credential has no matching recorded admission.",
    });
  }
});

const legacyNow = "2026-11-13T12:00:00.000Z";
const legacyRecipient = "agent:errand";

async function legacyMessageFixture(initial = legacyNow) {
  let now = initial;
  const senders = await Promise.all(
    ["store:stride", "store:peak"].map(async (subject) => ({
      subject,
      key: await testKey(`legacy-errand/${subject}`),
    })),
  );
  const trust = await TrustStore.load({
    version: 1,
    owner: legacyRecipient,
    keys: senders.map(({ subject, key: { kid, alg, publicJwk } }) => ({
      subject,
      kid,
      alg,
      publicJwk,
      role: "actor",
    })),
    sourceAuthority: [],
  });
  const receiveKey = await testKey("legacy-errand/receiver");
  const receiver = await AgentRuntime.create({
    identity: { actor: legacyRecipient },
    actorKeys: [receiveKey],
    accepted: [CONFIG_ED25519],
    handlers: [],
    trust,
    gates: { resolver: ownListResolver(trust) },
    store: new MemoryStateStore(),
    ledger: new MemoryLedger(),
    now: () => new Date(now),
    limits: { maxClockSkewMs: 0 },
  });
  const gate = new InboundGate({
    identity: { actor: legacyRecipient },
    trust,
    limits: { ...DEFAULT_LIMITS, maxClockSkewMs: 0 },
    now: () => now,
    record: () => {},
    gate: {},
    memory: new GateMemory(),
    agreementTerms: () => undefined,
  });
  return {
    receiver,
    gate,
    setClock: (value: string) => {
      now = value;
    },
    async signed(overrides: Record<string, unknown> = {}, sender = "store:stride", price = 1200) {
      const key = senders.find(({ subject }) => subject === sender)?.key;
      if (!key) throw new Error("Missing pinned sender");
      const jws = await signCompact(key, "awp-message+jws", {
        profile: PILOT_PROFILE,
        configuration: CONFIG_ED25519,
        id: "urn:errand:fixture-message",
        conversation: `urn:errand:fixture:${sender}`,
        kind: "describe",
        from: { actor: sender },
        to: { actor: legacyRecipient },
        createdAt: legacyNow,
        expiresAt: "2026-11-13T12:01:00.000Z",
        body: { want: [String(price)] },
        ...overrides,
      });
      return { format: "awp-jws-compact/0.1" as const, jws };
    },
  };
}

it.each([
  ["expired", { createdAt: "2026-11-13T11:59:00.000Z", expiresAt: legacyNow }],
  ["not-yet-valid", { createdAt: "2026-11-13T12:00:00.001Z" }],
  ["wrong-audience", { to: { actor: "agent:elsewhere" } }],
  ["malformed", { createdAt: "invalid" }],
  ["malformed", { createdAt: "2026-02-29T12:00:00-05:00" }],
  ["malformed", { expiresAt: "2026-11-31T12:00:00.000Z" }],
  ["malformed", { expiresAt: undefined }],
  ["malformed", { id: undefined }],
])("refuses the legacy signed envelope with %s (%j)", async (reason, overrides) => {
  const { gate, signed } = await legacyMessageFixture();
  const fitness = vi.fn(() => false);
  expect(await gate.verifyIntegrity(await signed(overrides), {}, fitness)).toMatchObject({
    ok: false,
    reason,
  });
  expect(fitness).not.toHaveBeenCalled();
});

it("uses the instants of the exact legacy offsets, including fractional expiry", async () => {
  const { gate, signed, setClock } = await legacyMessageFixture("2026-11-13T12:00:00.100Z");
  const wire = await signed({
    createdAt: "2026-11-13T07:00:00-05:00",
    expiresAt: "2026-11-13T13:00:00.1001+01:00",
  });
  expect(await gate.verifyIntegrity(wire, {}, () => false)).toMatchObject({ ok: true });
  setClock("2026-11-13T12:00:00.101Z");
  expect(await gate.verifyIntegrity(wire, {}, () => false)).toMatchObject({
    ok: false,
    reason: "expired",
  });
});

it("deduplicates the legacy delivery and refuses changed signed price content", async () => {
  const { receiver, signed } = await legacyMessageFixture();
  const wire = await signed();
  expect(await receiver.receive(wire)).toMatchObject({ admitted: true });
  const duplicate = await receiver.receive(wire);
  expect(duplicate).toMatchObject({ disposition: "duplicate" });
  expect(duplicate.admitted).toBeUndefined();
  expect(await receiver.receive(await signed({}, "store:stride", 1250))).toMatchObject({
    disposition: "rejected",
    reason: "replay-conflict",
  });
});

it("verifies two pinned senders independently and detects reuse of a protocol message IRI", async () => {
  const { gate, receiver, signed } = await legacyMessageFixture();
  const first = await signed();
  const second = await signed({}, "store:peak");
  for (const [wire, subject] of [
    [first, "store:stride"],
    [second, "store:peak"],
  ] as const) {
    expect(await gate.verifyIntegrity(wire, {}, () => false)).toMatchObject({
      ok: true,
      signedBy: { subject },
    });
  }
  expect(await receiver.receive(first)).toMatchObject({ admitted: true });
  expect(await receiver.receive(second)).toMatchObject({ reason: "replay-conflict" });
  const scoped = await signed({ id: "urn:errand:store:peak:fixture-message" }, "store:peak");
  expect(await receiver.receive(scoped)).toMatchObject({ admitted: true });
  for (const wire of [first, scoped]) {
    const duplicate = await receiver.receive(wire);
    expect(duplicate.disposition).toBe("duplicate");
    expect(duplicate.admitted).toBeUndefined();
  }
});

it("signs fresh message IDs, the exact audience and a 15-minute clock window", async () => {
  const { gate, setClock } = await legacyMessageFixture();
  const key = await testKey("legacy-errand/store:stride");
  const principalKey = await testKey("legacy-errand/receiver");
  const trust = await TrustStore.load({
    version: 1,
    owner: "store:stride",
    keys: [
      {
        role: "actor",
        subject: legacyRecipient,
        kid: principalKey.kid,
        alg: principalKey.alg,
        publicJwk: principalKey.publicJwk,
      },
    ],
    sourceAuthority: [],
  });
  const sender = await AgentRuntime.create({
    identity: { actor: "store:stride" },
    actorKeys: [key],
    accepted: [CONFIG_ED25519],
    handlers: [],
    now: () => new Date(legacyNow),
    messageLifetimeMs: 15 * 60_000,
    trust,
    gates: { resolver: ownListResolver(trust) },
    store: new MemoryStateStore(),
    ledger: new MemoryLedger(),
  });
  const messages = [];
  for (const id of [1, 2]) {
    const jws = await signCompact(principalKey, "awp-message+jws", {
      profile: PILOT_PROFILE,
      configuration: CONFIG_ED25519,
      id: `urn:legacy:description:${id}`,
      conversation: `urn:legacy:conversation:${id}`,
      kind: "describe",
      from: { actor: legacyRecipient },
      to: { actor: "store:stride" },
      createdAt: legacyNow,
      expiresAt: "2026-11-13T12:01:00.000Z",
      body: {},
    });
    messages.push(await sender.receive({ format: "awp-jws-compact/0.1", jws }));
  }
  setClock("2026-11-13T12:00:00.001Z");
  const ids = new Set<string>();
  for (const result of messages) {
    const [out] = result.outbound;
    if (!out) throw new Error("Expected a signed description reply");
    expect(out.message).toMatchObject({
      to: { actor: legacyRecipient },
      createdAt: legacyNow,
      expiresAt: "2026-11-13T12:15:00.000Z",
    });
    expect(await gate.verifyIntegrity(out.wire, {}, () => false)).toMatchObject({ ok: true });
    ids.add(out.id);
  }
  expect(ids.size).toBe(2);
});

// CORE-E-1a, CORE-IN-1 and CORE-IN-2a give one order: the audience, then the time window.
it("refuses a public request for another agent as wrong-audience, even when it has expired", async () => {
  const { gate, request } = await unsignedRequestFixture();
  const verify = async (message: Partial<typeof request> | Record<string, unknown>) =>
    gate.verifyIntegrity(
      await writeMessagePacket(MessageNode.toNode({ ...request, ...message } as typeof request), {
        unsigned: true,
      }),
      {},
      () => false,
    );
  const old = { createdAt: "2026-11-13T07:00:00.000Z", expiresAt: "2026-11-13T08:00:00.000Z" };
  const elsewhere = { to: { actor: "urn:test:someone-else" } };
  expect(await verify(old)).toMatchObject({ ok: false, reason: "expired" });
  expect(await verify(elsewhere)).toMatchObject({ ok: false, reason: "wrong-audience" });
  expect(await verify({ ...old, ...elsewhere })).toMatchObject({
    ok: false,
    reason: "wrong-audience",
  });
  expect(
    await verify({ ...old, ...elsewhere, from: { operator: "urn:test:operator" } }),
  ).toMatchObject({ ok: false, reason: "unsigned-not-allowed" });
});
