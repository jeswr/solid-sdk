// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38e)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-03-c)
import { parseRdf } from "@jeswr/fetch-rdf";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readFileSync } from "fs";
import { DataFactory, Store } from "n3";
import ShaclValidator from "rdf-validate-shacl";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";
import { expect, it } from "vitest";
import { digestBytes, digestOf } from "../src/core/canonical.js";
import type { JsonObject } from "../src/core/types.js";
import { GateMemory } from "../src/gates/common.js";
import { OutboundGate } from "../src/gates/outbound.js";
import { entities } from "../src/generated/model.js";
import { NamedValuesNode, scopedId } from "../src/model/named-values.js";
import { StoreNode } from "../src/model/store/common.js";
import {
  REQUIRED_TYPED_RECORDS,
  rangeEntryDataset,
  recordEntryDataset,
  recordEntryFrom,
  recordGraphIri,
} from "../src/model/store/record.js";
import {
  CONFIG_ED25519,
  CONFIG_P256,
  CONFIG_PAYMENT,
  CONFIG_PUBLIC,
  CONFIGURATION_NONE_SELECTED,
} from "../src/profile/configurations.js";
import { craftSigned } from "../src/scenarios/common.js";
import {
  FileLedger,
  LEDGER_GENESIS,
  legacyApprovalRedaction,
  MemoryLedger,
  readLedgerSegment,
  verifyLedger,
  verifyLedgerAtHead,
  verifyLedgerRange,
} from "../src/store/ledger.js";
import {
  ACTION_DIGEST_BASES,
  attemptSubject,
  DIGEST_BASES,
  MESSAGE_DIGEST_BASES,
} from "../src/trace/gate-subject.js";
import { TraceRecorder } from "../src/trace/recorder.js";
import type { TraceEventInput } from "../src/trace/types.js";
import { storeDocumentLoader } from "../src/wire/store-contexts.js";
import { linkedView, linkedViewOfProjection, storeProjection } from "../src/wire/store-document.js";
import { readNQuads, writeNQuads } from "../src/wire/store-quads.js";
import { controlsFixture } from "./helpers/runtime-controls.js";

const at = "2026-11-20T09:00:00Z";
const digest = digestOf("fixture");
const awp = "https://w3id.org/jeswr/awp#";
const rdfType = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const { namedNode, literal } = DataFactory;
const gateCheck = {
  type: "gate-check",
  agent: "urn:actor",
  gate: "inbound-gate",
  check: "integrity",
  verdict: "pass",
  messageId: "urn:message:fixture",
  messageDigest: digest,
  digestBasis: "message-object",
  rule: "CORE-IN-1",
  configuration: CONFIG_ED25519,
  reason: "intact",
  at,
};
const formation = {
  type: "agreement",
  id: "urn:agreement",
  conversation: "urn:conversation",
  operation: { id: "urn:operation", version: "0.1" },
  offer: "urn:offer",
  acceptance: "urn:acceptance",
  termsDigest: digest,
  terms: { replaces: [digest], purpose: "urn:purpose" },
  selection: { option: 1 },
  offeror: { actor: "urn:offeror", onBehalfOf: "urn:party:one" },
  acceptor: { actor: "urn:acceptor", onBehalfOf: "urn:party:two" },
  formedAt: at,
  commitmentsVersion: "0.2",
  expiresAt: at,
};
const records = [
  gateCheck,
  {
    type: "message-out",
    id: "urn:message:reply",
    kind: "deliver",
    conversation: "urn:conversation",
    digest,
    approvalBinding: {
      type: "approval-message-binding",
      message: "urn:message:reply",
      messageDigest: digest,
      replyContext: { request: "urn:message:request", requestPurpose: "urn:purpose:request" },
    },
    at,
  },
  {
    type: "gate-decision",
    agent: "urn:actor",
    gate: "outbound-gate",
    outcome: "go",
    checks: [digest, digestOf("second"), digest],
    actionId: `urn:awp:action:${digest}`,
    actionDigest: digest,
    digestBasis: "action-intent",
    rule: "CORE-OUT-9",
    appliedRule: "urn:policy:fixture",
    configuration: CONFIG_ED25519,
    reason: "evidence-complete",
    at,
  },
  {
    type: "verification",
    protectedObject: digest,
    property: "none-unsigned",
    mechanism: "fixture",
    verifier: "urn:verifier",
    outcome: "not-applicable",
    limitations: ["two", "one", "two"],
    at,
  },
  {
    type: "representation-assessment",
    evaluator: "urn:evaluator",
    actor: "urn:actor",
    party: "urn:party",
    outcome: "accepted",
    at,
  },
  {
    type: "authorisation-decision",
    decider: "urn:actor",
    actionDigest: digest,
    action: { z: { z: 1e-30, a: false }, a: ["a", null] },
    policy: { id: "urn:policy", digest, evaluator: "fixture" },
    outcome: "permit",
    reason: "ok",
    originalDigests: [digest, digestOf("other original"), digest],
    at,
  },
  {
    type: "grant",
    id: "urn:grant",
    kind: "owner-mandate",
    grantor: "urn:issuer",
    grantee: "urn:actor",
    digest,
    at,
  },
  ...["message-in", "message-out"].map((type) => ({
    type,
    id: "urn:message",
    kind: "describe",
    conversation: "urn:conversation",
    digest,
    at,
  })),
  ...["item-received", "item-released"].map((type) => ({
    type,
    item: "urn:item",
    digest,
    subject: type === "item-received" ? "Raw subject text" : "urn:subject",
    to: { actor: "urn:recipient", party: "urn:recipient-party" },
    duties: [{ kind: "delete", items: ["urn:item"] }],
    at,
  })),
  formation,
  ...["agreement-pending", "agreement-settled"].map((type) => ({
    type,
    agreement: "urn:agreement",
    conversation: "urn:conversation",
    acceptDigest: digest,
    replaces: [digest, digestOf("other")],
    replacedConversations: ["urn:old", "urn:other"],
    nothingFurtherDue: true,
    ...(type === "agreement-settled" && { effectiveAt: at }),
  })),
  {
    type: "agreement-settled",
    agreement: "urn:agreement",
    conversation: "urn:conversation",
    acceptDigest: digest,
    replaces: [digest],
    effectiveAt: at,
  },
  {
    type: "agreement-condition-terms",
    agreement: "urn:agreement",
    claim: "claim:one",
    reason: "purpose-not-permitted",
    verdict: "fail",
  },
  {
    type: "query-refusal",
    gateRun: 1,
    reason: "purpose-not-permitted",
    publicReason: "not-authorised",
  },
  {
    type: "subject-query-consent",
    grant: digest,
    consent: digest,
    reason: "purpose-not-permitted",
    publicReason: "not-authorised",
  },
  {
    type: "question-dropped",
    conversation: "urn:conversation",
    actionDigest: digest,
    reason: "expired",
    expiresAt: at,
    at,
  },
  {
    type: "agreement-voided",
    agreement: "urn:agreement",
    conversation: "urn:conversation",
    withdrawal: "urn:withdrawal",
    effects: [{ activity: "urn:activity", key: "urn:key", attempts: 1, outcome: "completed" }],
    duties: [{ id: "urn:duty", status: "discharged" }],
    released: ["urn:acceptance", "urn:delivery"],
    at,
  },
  { type: "approval-requested", actionDigest: digest, conversation: "urn:conversation", at },
  { type: "approval", jws: "exact.compact.jws" },
  { type: "approval", decision: "approve", actionDigest: digest, late: true, at },
  {
    type: "approval-refused",
    reason: "expired",
    conversation: "urn:conversation",
    signer: "urn:signer",
    at,
  },
  {
    type: "items-deleted",
    items: ["urn:item:2", "urn:item:1"],
    conversation: "urn:conversation",
    at,
  },
  {
    type: "question-dropped",
    conversation: "urn:conversation",
    actionDigest: digest,
    reason: "expired",
    at,
    expiresAt: at,
  },
  {
    type: "question-dropped",
    conversation: "urn:conversation",
    messageDigest: digest,
    reason: "Closed by the operator",
    at,
  },
  {
    type: "ledger-checkpoint",
    prunedSegments: ["record.seg-2", "record.seg-1"],
    lastPrunedSeq: 2,
    lastPrunedHash: digest,
    note: "retention",
  },
  { type: "private-extension", z: { z: 0, a: ["two", null, "two"] }, a: "urn:value" },
];

const shapes = async () =>
  new ShaclValidator(
    (await parseRdf(
      readFileSync(new URL("../vocab/answerable-stores.shacl.ttl", import.meta.url), "utf8"),
      "text/turtle",
    )) as never,
  );

it.each(records)("round-trips and shape-validates $type", async (record) => {
  const entry = new MemoryLedger().append(record, at);
  const graph = recordGraphIri(entry.hash);
  const dataset = recordEntryDataset(entry);
  expect(dataset.getGraphs(null, null, null).map((term) => term.value)).toEqual([graph]);
  const payloadType =
    record.type === "agreement"
      ? awp + "AgreementRecord"
      : (REQUIRED_TYPED_RECORDS.get(record.type) ?? awp + "UntypedRecord");
  const payload = dataset.getObjects(graph, awp + "record", graph)[0]!;
  expect(dataset.countQuads(payload, rdfType, payloadType, graph)).toBe(1);
  const decoded = recordEntryFrom(readNQuads(writeNQuads(dataset)), graph);
  expect(recordEntryFrom(dataset, graph)).toEqual(decoded);
  expect(digestOf(decoded)).toBe(digestOf(entry));
  expect(JSON.stringify(decoded.record)).toBe(JSON.stringify(entry.record));
  expect(verifyLedger([decoded as typeof entry]).ok).toBe(true);
  const report = await (await shapes()).validate(storeProjection(dataset, graph) as never);
  expect(
    report.conforms,
    report.results.map((result) => result.message.map((term) => term.value).join(" ")).join("\n"),
  ).toBe(true);
});

it("round-trips a checkpointed flood as an ordered list with typed bounds", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({ limits: { maxMessagesPerSenderWindow: 1 } });
  const mail = { from: "fictional@example.invalid", text: "Hello", purpose: "urn:purpose:test" };
  await runtime.receiveEmail(mail);
  const firstAt = f.now().toISOString();
  await runtime.receiveEmail(mail);
  f.advance(1);
  const lastAt = f.now().toISOString();
  await runtime.receiveEmail({ ...mail, text: "x".repeat(32_769) });
  f.advance(1);
  await runtime.checkpoint();

  const entry = f.ledger.entries().at(-1)!;
  const graph = recordGraphIri(entry.hash);
  const dataset = recordEntryDataset(entry);
  const projection = storeProjection(dataset, graph);
  const report = await (await shapes()).validate(projection as never);
  expect(report.conforms).toBe(true);
  expect(recordEntryFrom(readNQuads(writeNQuads(dataset)), graph)).toEqual(entry);
  expect(entry.record).toMatchObject({
    type: "rejection",
    count: 2,
    dropped: 1,
    firstAt,
    lastAt,
    sizeCount: 1,
    refusals: [{ wireDigest: digestBytes(mail.text), at: firstAt }],
    at: f.now().toISOString(),
  });
  const view = await linkedViewOfProjection(projection, "record");
  expect(view.context).toBe("https://w3id.org/jeswr/awp/context/store/v1.2");
  expect(view.jsonld).toContain('"rejectionFirstAt"');
  const restored = await parseRdf(view.jsonld, "application/ld+json", {
    documentLoader: storeDocumentLoader,
  });
  expect(restored.size).toBe(projection.size);
  for (const quad of restored) expect(projection.has(quad)).toBe(true);
});

it("reconstructs an inbound decision and its checks from the stored record alone", async () => {
  const fixture = await controlsFixture();
  const runtime = await fixture.make({ gates: {} });
  expect((await runtime.receive(await fixture.signed(1))).disposition).not.toBe("rejected");

  const ledger = fixture.ledger.entries().map((entry) => {
    const graph = recordGraphIri(entry.hash);
    return recordEntryFrom(
      readNQuads(writeNQuads(recordEntryDataset(entry))),
      graph,
    ) as typeof entry;
  });
  expect(verifyLedger(ledger).ok).toBe(true);
  const message = fixture.message(1);
  const inbound = ledger.find(
    ({ record }) => record.type === "gate-decision" && record.gate === "inbound-gate",
  )?.record;
  const subject = {
    messageId: message.id,
    messageDigest: digestOf(message),
    digestBasis: "message-object",
    configuration: message.configuration,
  };
  expect(inbound).toMatchObject({
    ...subject,
    gateRun: expect.any(Number),
    rule: "CORE-IN-16",
    outcome: "admit",
    reason: "fit-for-use",
  });
  if (!Array.isArray(inbound?.checks)) throw new Error("Missing recorded decision checks");
  const checks = inbound.checks.map(
    (digest) => ledger.find(({ record }) => digestOf(record) === digest)?.record,
  );
  expect(checks[0]).toMatchObject({
    ...subject,
    type: "gate-check",
    check: "integrity",
    verdict: "pass",
    rule: "CORE-IN-1",
  });
  expect(checks[0]).not.toHaveProperty("appliedRule");
  expect(checks.every((check) => check?.messageId === message.id)).toBe(true);
  expect(checks.every((check) => check?.gateRun === inbound.gateRun)).toBe(true);
  await fixture.start(runtime);
  const action = fixture.ledger
    .entries()
    .find(({ record }) => record.type === "gate-check" && typeof record.actionDigest === "string");
  expect(action?.record).toMatchObject({
    actionId: `urn:awp:action:${action?.record.actionDigest}`,
    configuration: CONFIG_ED25519,
  });
});

it("requires complete gate attribution in SHACL while preserving older sealed rows", async () => {
  const { messageId, messageDigest, digestBasis, rule, configuration, reason, ...old } = gateCheck;
  const validator = await shapes();
  const full = { ...old, messageId, messageDigest, digestBasis, rule, configuration, reason };
  for (const missing of [
    old,
    { ...old, rule, configuration, reason, messageId, digestBasis },
    { ...old, rule, configuration, reason, messageDigest, digestBasis },
    { ...old, rule, reason, messageId, messageDigest, digestBasis },
    { ...old, configuration, reason, messageId, messageDigest, digestBasis },
    { ...old, rule, configuration, messageId, messageDigest, digestBasis },
    { ...old, rule, configuration, reason, messageId, messageDigest },
    { ...full, digestBasis: "action-intent" },
    { ...full, actionId: "urn:awp:action:fixture", actionDigest: digest },
    { ...full, appliedRule: "urn:policy:fixture", appliedRuleId: "fixture" },
    { ...full, gateRun: 0 },
  ]) {
    const entry = new MemoryLedger().append(missing, at);
    const graph = recordGraphIri(entry.hash);
    const dataset = recordEntryDataset(entry);
    expect((await validator.validate(storeProjection(dataset, graph) as never)).conforms).toBe(
      false,
    );
    expect(recordEntryFrom(readNQuads(writeNQuads(dataset)), graph)).toEqual(entry);
  }
});

it("writes gate reasons using the concept IRIs published in both reason schemes", async () => {
  const registry = await parseRdf(
    readFileSync(new URL("../vocab/answerable-registries.ttl", import.meta.url), "utf8"),
    "text/turtle",
  );
  const skos = "http://www.w3.org/2004/02/skos/core#";
  const scheme = "https://answerableagents.org/ns/reason-codes";
  const concepts = [scheme, scheme + "/reference"].flatMap((id) =>
    registry.getSubjects(skos + "inScheme", id, null),
  );
  let checked = 0;
  for (const concept of concepts) {
    const [notation] = registry.getObjects(concept, skos + "notation", null);
    if (!notation) continue;
    const entry = new MemoryLedger().append({ ...gateCheck, reason: notation.value }, at);
    const graph = recordGraphIri(entry.hash);
    const dataset = recordEntryDataset(entry);
    const [payload] = dataset.getObjects(graph, awp + "record", graph);
    if (!payload) throw new Error("Missing record payload");
    expect(dataset.getObjects(payload, awp + "reason", graph), notation.value).toEqual([concept]);
    checked++;
  }
  expect(checked).toBeGreaterThan(60);
});

it.each([
  "intact",
  "source-accepted",
  "no-claims",
])("reads legacy reason IRIs for %s without changing the seal", (reason) => {
  const entry = new MemoryLedger().append({ ...gateCheck, reason }, at);
  const graph = recordGraphIri(entry.hash);
  const canonical = writeNQuads(recordEntryDataset(entry));
  const legacy = canonical.replace(`<${awp}result/${reason}>`, `<${awp}reason/${reason}>`);
  expect(legacy).not.toBe(canonical);
  const decoded = recordEntryFrom(readNQuads(legacy), graph) as typeof entry;
  expect(decoded).toEqual(entry);
  expect(verifyLedger([decoded]).ok).toBe(true);
});

it.each([
  undefined,
  "urn:configuration:previous",
])("writes configuration memory evictions as typed RDF with floor %s", async (configuration) => {
  const record = {
    type: "configuration-memory-evicted",
    party: "urn:party:fictional",
    ...(configuration ? { configuration } : {}),
    lastSeenAt: "2026-11-18T08:00:00.000Z",
    at,
  };
  const entry = new MemoryLedger().append(record, at);
  const graph = recordGraphIri(entry.hash);
  const dataset = recordEntryDataset(entry);
  const payload = dataset.getObjects(graph, awp + "record", graph)[0]!;
  expect(dataset.getObjects(payload, rdfType, graph)).toEqual([
    namedNode(awp + "ConfigurationMemoryEviction"),
  ]);
  expect(dataset.getObjects(payload, awp + "party", graph)).toEqual([namedNode(record.party)]);
  expect(dataset.getObjects(payload, awp + "evictedConfiguration", graph)).toEqual(
    configuration ? [namedNode(configuration)] : [],
  );
  expect(dataset.getObjects(payload, awp + "configurationLastSeenAt", graph)).toEqual([
    literal(record.lastSeenAt, namedNode("http://www.w3.org/2001/XMLSchema#dateTime")),
  ]);
  expect(dataset.getObjects(payload, awp + "at", graph)).toEqual([
    literal(record.at, namedNode("http://www.w3.org/2001/XMLSchema#dateTime")),
  ]);
  expect(recordEntryFrom(readNQuads(writeNQuads(dataset)), graph)).toEqual(entry);
  const projection = storeProjection(dataset, graph);
  expect(entities.ConfigurationMemoryEviction.parse(payload.value, projection)).toEqual({
    party: record.party,
    ...(configuration ? { configuration } : {}),
    lastSeenAt: new Date(record.lastSeenAt),
    at: new Date(record.at),
  });
  expect((await (await shapes()).validate(projection as never)).conforms).toBe(true);
});

it.each([
  { rule: "urn:rule:mortgage:income-annual", outcome: "completed", reason: "fit-for-use" },
  { rule: "income-annual", outcome: "refused", reason: "rule-not-accepted" },
])("round-trips a $outcome derivation as a typed ledger payload", async (fields) => {
  const record = { type: "derivation", ...fields, at };
  const entry = new MemoryLedger().append(record, at);
  const graph = recordGraphIri(entry.hash);
  const dataset = recordEntryDataset(entry);
  const [payload] = dataset.getObjects(graph, awp + "record", graph);
  if (!payload) throw new Error("Missing record payload");
  expect(dataset.getObjects(payload, rdfType, graph)).toEqual([
    namedNode(awp + "DerivationRecord"),
  ]);
  expect(dataset.getObjects(payload, awp + "outcome", graph)).toEqual([
    namedNode(awp + "derivation-outcome/" + record.outcome),
  ]);
  const decoded = recordEntryFrom(readNQuads(writeNQuads(dataset)), graph) as typeof entry;
  expect(decoded).toEqual(entry);
  expect(JSON.stringify(decoded.record)).toBe(JSON.stringify(entry.record));
  expect(verifyLedger([decoded]).ok).toBe(true);
  expect((await (await shapes()).validate(storeProjection(dataset, graph) as never)).conforms).toBe(
    true,
  );
});

it("re-verifies a sealed segment with a legacy untyped derivation", () => {
  const file = new URL("fixtures/legacy/derivation-record.nq", import.meta.url);
  const head = {
    seq: 1,
    hash: "sha-256:2be93f5a19de5dd10f5dcf91c976fcf2540a4e94c2bc329cf352bbb03cccb7f5",
  };
  const dataset = readNQuads(readFileSync(file, "utf8"));
  expect(dataset.countQuads(null, rdfType, awp + "UntypedRecord", recordGraphIri(head.hash))).toBe(
    1,
  );
  const entries = readLedgerSegment(fileURLToPath(file));
  expect(entries.map(({ record }) => record)).toEqual([
    {
      type: "derivation",
      rule: "income-annual",
      outcome: "refused",
      reason: "rule-not-accepted",
      at,
    },
  ]);
  expect(verifyLedgerAtHead(entries, head).ok).toBe(true);
});

it("opens a ledger whose approval uses were written before they had a type", () => {
  const file = new URL("fixtures/legacy/approval-consumed-record.nq", import.meta.url);
  const text = readFileSync(file, "utf8");
  expect(readNQuads(text).countQuads(null, rdfType, awp + "UntypedRecord", null)).toBe(2);
  const entries = readLedgerSegment(fileURLToPath(file));
  const actionDigest = `sha-256:${"a".repeat(64)}`;
  expect(entries.map(({ record }) => record)).toEqual([
    {
      type: "approval-consumed",
      conversation: "urn:conversation",
      id: "urn:approval:1",
      actionDigest,
    },
    { type: "approval-consumed", id: "urn:approval:2", actionDigest },
  ]);
  const head = {
    seq: 2,
    hash: "sha-256:d621320610a5075104dc8a47e62c67773b2691c26f9c630b0d4d5519ad7dc878",
  };
  expect(verifyLedgerAtHead(entries, head).ok).toBe(true);
  expect(new FileLedger(fileURLToPath(file)).entries()).toHaveLength(2);
});

it("falls back to a shape-valid untyped record when the payload timestamp is invalid", async () => {
  const entry = new MemoryLedger().append({ type: "approval", at: "invalid" }, at);
  const graph = recordGraphIri(entry.hash);
  const dataset = recordEntryDataset(entry);
  const [payload] = dataset.getObjects(graph, `${awp}record`, graph);
  if (!payload) throw new Error("Missing record payload");
  expect(dataset.getObjects(payload, rdfType, graph)).toEqual([namedNode(`${awp}UntypedRecord`)]);
  expect(recordEntryFrom(readNQuads(writeNQuads(dataset)), graph)).toEqual(entry);
  expect((await (await shapes()).validate(storeProjection(dataset, graph) as never)).conforms).toBe(
    true,
  );
});

const withdrawal = {
  type: "offer-withdrawn",
  conversation: "urn:conversation",
  offer: "urn:offer",
  termsDigest: digest,
  by: "self",
  withdrawal: "urn:withdrawal",
  at,
};

it.each([
  ["OfferWithdrawnRecord", withdrawal],
  ["DuplicateRecord", { type: "duplicate", message: "urn:message", interrupted: false, at }],
  [
    "RejectionRecord",
    {
      type: "rejection",
      reason: "bounds-exceeded",
      count: 2,
      dropped: 1,
      refusals: [{ wireDigest: null, at }],
      at,
    },
  ],
  [
    "PrincipalInstructionRecord",
    {
      type: "principal-instruction",
      action: "stop",
      outcome: "applied",
      issuer: "urn:principal",
      digest,
      sequence: 1,
      at,
    },
  ],
  [
    "ActionStoppedRecord",
    {
      type: "action-stopped",
      subject: "outbound invocation",
      conversation: "urn:conversation",
      reason: "stopped-by-principal",
      at,
    },
  ],
  [
    "ApprovalRefusedRecord",
    {
      type: "approval-refused",
      reason: "stopped-by-principal",
      id: "urn:approval",
      actionDigest: digest,
      at,
    },
  ],
  [
    "ApprovalRefusedRecord",
    {
      type: "approval-refused",
      reason: "expired",
      id: "urn:approval",
      issuer: "urn:principal",
      decision: "deny",
      actionDigest: digest,
      at,
    },
  ],
  [
    "MandateRevokedRecord",
    { type: "mandate-revoked", mandate: "urn:mandate", version: 1, digest, at },
  ],
  [
    "MandateStatusAnswerRecord",
    {
      type: "mandate-status-answer",
      place: "https://status.example/mandate",
      statement: digest,
      mandate: digest,
      withdrawn: false,
      madeAt: at,
      validUntil: at,
      at,
    },
  ],
] as const)("encodes %s as a typed ledger payload", async (className, record) => {
  const entry = new MemoryLedger().append(record, at);
  const graph = recordGraphIri(entry.hash);
  const dataset = recordEntryDataset(entry);
  const payload = dataset.getObjects(graph, awp + "record", graph)[0]!;
  expect(dataset.getObjects(payload, rdfType, graph)).toEqual([namedNode(awp + className)]);
  const decoded = recordEntryFrom(readNQuads(writeNQuads(dataset)), graph) as typeof entry;
  expect(JSON.stringify(decoded.record)).toBe(JSON.stringify(entry.record));
  expect(verifyLedger([decoded]).ok).toBe(true);
  expect((await (await shapes()).validate(storeProjection(dataset, graph) as never)).conforms).toBe(
    true,
  );
});

const legacyRecords: (JsonObject & { type: string })[] = [
  formation,
  { type: "duplicate", message: "urn:message", interrupted: false, at },
  { type: "items-deleted", items: ["urn:item:1"], at },
  { ...gateCheck, conversation: "urn:conversation" },
  { type: "approval", decision: "approve", actionDigest: digest, late: true, at },
  { type: "approval-consumed", id: "urn:approval", actionDigest: digest },
  withdrawal,
];
it.each(legacyRecords)("still reads the canonical legacy untyped encoding of $type", (record) => {
  const entry = new MemoryLedger().append(record, at);
  const graph = recordGraphIri(entry.hash);
  const encoded = recordEntryDataset(entry);
  const legacy = new Store(encoded.getQuads(graph, null, null, graph));
  const [payload] = legacy.getObjects(graph, `${awp}record`, graph);
  if (payload?.termType !== "NamedNode") throw new Error("Missing record payload node");
  const collection = new Store();
  const values = NamedValuesNode.from(
    record,
    scopedId(payload.value, awp + "recordValues"),
    collection,
  );
  legacy.addQuad(payload, namedNode(rdfType), namedNode(awp + "UntypedRecord"), namedNode(graph));
  legacy.addQuad(payload, namedNode(awp + "recordValues"), namedNode(values.id), namedNode(graph));
  for (const { subject, predicate, object } of collection)
    legacy.addQuad(DataFactory.quad(subject, predicate, object, namedNode(graph)));

  const decoded = recordEntryFrom(readNQuads(writeNQuads(legacy)), graph) as typeof entry;
  expect(decoded).toEqual(entry);
  expect(JSON.stringify(decoded.record)).toBe(JSON.stringify(entry.record));
  expect(verifyLedger([decoded]).ok).toBe(true);
  legacy.addQuad(
    payload,
    namedNode(awp + "reason"),
    namedNode(awp + "reason/prohibited"),
    namedNode(graph),
  );
  expect(() => recordEntryFrom(legacy, graph)).toThrow("Malformed record entry graph");
});

it("round-trips committed and legacy withheld entries without exposing payload terms", async () => {
  for (const committed of [true, false]) {
    const ledger = new MemoryLedger();
    if (committed) ledger.enableRangeCommitments();
    const entry = ledger.append(
      { type: "approval", jws: "unique.exact.jws", id: "urn:private:id" },
      at,
    );
    const withheld = legacyApprovalRedaction(entry)!;
    const graph = recordGraphIri(entry.hash);
    expect(
      verifyLedger([recordEntryFrom(recordEntryDataset(entry), graph) as typeof entry]).ok,
    ).toBe(true);
    const dataset = rangeEntryDataset(withheld);
    const decoded = recordEntryFrom(readNQuads(writeNQuads(dataset)), graph);
    expect(digestOf(decoded)).toBe(digestOf(withheld));
    expect(
      verifyLedgerRange(
        [decoded],
        LEDGER_GENESIS,
        ledger.head(),
        committed ? undefined : new Set([digestOf(withheld)]),
      ).ok,
    ).toBe(true);
    expect(dataset.getSubjects(null, null, null).map((term) => term.value)).toEqual([graph]);
    expect(dataset.countQuads(graph, rdfType, awp + "WithheldRecordEntry", graph)).toBe(1);
    const full = recordEntryDataset(entry);
    const payload = full.getObjects(graph, awp + "record", graph)[0]!;
    const privateTerms = [...full.match(payload, null, null, null)].flatMap((quad) => [
      quad.subject.value,
      quad.object.value,
    ]);
    const visibleTerms = [...dataset].flatMap((quad) => [quad.subject.value, quad.object.value]);
    for (const term of privateTerms) expect(visibleTerms).not.toContain(term);
    expect(
      (await (await shapes()).validate(storeProjection(dataset, graph) as never)).conforms,
    ).toBe(true);
    dataset.addQuad(
      namedNode(graph),
      namedNode(awp + "recordType"),
      literal("approval"),
      namedNode(graph),
    );
    expect(() => recordEntryFrom(dataset, graph)).toThrow();
  }
});

it("rejects non-output graphs and preserves seal verification after a valid one-quad mutation", () => {
  const entry = new MemoryLedger().append(records[0]!, at);
  const graph = recordGraphIri(entry.hash);
  const dataset = recordEntryDataset(entry);
  const verdict = dataset.getQuads(null, awp + "verdict", null, graph)[0]!;
  dataset.removeQuad(verdict);
  expect(() => recordEntryFrom(dataset, graph)).toThrow();
  dataset.addQuad(
    verdict.subject,
    verdict.predicate,
    namedNode(awp + "verdict/fail"),
    verdict.graph,
  );
  const decoded = recordEntryFrom(readNQuads(writeNQuads(dataset)), graph) as typeof entry;
  expect(verifyLedger([decoded])).toMatchObject({ ok: false, problem: "hash mismatch" });
  dataset.addQuad(verdict);
  expect(() => recordEntryFrom(dataset, graph)).toThrow();
  expect(() => recordEntryFrom(new Store(), graph)).toThrow();
});

it("projects only reachable subjects and renders the same RDF via Turtle and JSON-LD", async () => {
  const entry = new MemoryLedger().append(records[0]!, at);
  const root = recordGraphIri(entry.hash);
  const dataset = recordEntryDataset(entry);
  const projection = storeProjection(dataset, root);
  expect(projection.size).toBe(dataset.size);
  for (const quad of projection) {
    expect(quad.graph.termType).toBe("DefaultGraph");
    expect(dataset.countQuads(quad.subject, quad.predicate, quad.object, root)).toBe(1);
  }
  const subject = dataset.getObjects(root, awp + "record", root)[0]!;
  const p = namedNode(awp + "related");
  const issuer = namedNode("https://www.w3.org/2018/credentials#issuer");
  const child = namedNode("urn:child");
  dataset.addQuad(subject, p, child, namedNode("urn:other-graph"));
  dataset.addQuad(child, issuer, namedNode(root));
  dataset.addQuad(namedNode("urn:unreachable"), p, child);
  const json = { z: "\ud800", a: { z: "\udfff", a: true } };
  const jsonPredicate = `${awp}exactValue`;
  new StoreNode(child, dataset, "fixture").putValue(jsonPredicate, json);
  const expected = storeProjection(dataset, root);
  expect(expected.size).toBe(projection.size + 3);
  expect(expected.getObjects(child, jsonPredicate, null)).toEqual([
    literal(JSON.stringify(json), namedNode("http://www.w3.org/1999/02/22-rdf-syntax-ns#JSON")),
  ]);
  const view = await linkedView(dataset, root, "record");
  const reordered = await linkedView(new Store([...dataset].reverse()), root, "record");
  expect(reordered).toEqual(view);
  expect(view.what).toBe("record");
  expect(JSON.parse(view.jsonld)["@context"]).toEqual(view.context);
  for (const graph of [
    await parseRdf(view.turtle, "text/turtle"),
    await parseRdf(view.jsonld, "application/ld+json", { documentLoader: storeDocumentLoader }),
  ]) {
    expect(graph.size).toBe(expected.size);
    for (const quad of graph) {
      expect(quad.graph.termType).toBe("DefaultGraph");
      expect([quad.subject, quad.object].every((term) => term.termType !== "BlankNode")).toBe(true);
      expect(expected.has(quad)).toBe(true);
    }
  }

  const namedView = await linkedViewOfProjection(dataset, "record");
  const reorderedNamed = await linkedViewOfProjection(new Store([...dataset].reverse()), "record");
  expect(reorderedNamed).toEqual(namedView);
  for (const graph of [
    await parseRdf(namedView.turtle, "application/trig"),
    await parseRdf(namedView.jsonld, "application/ld+json", {
      documentLoader: storeDocumentLoader,
    }),
  ]) {
    expect(graph.size).toBe(dataset.size);
    for (const quad of graph) expect(dataset.has(quad)).toBe(true);
  }
});

it("keeps fragment escapes distinct across views and recorder keys", async () => {
  const recorder = new TraceRecorder(undefined, true);
  const sink = recorder.sink("agent");
  for (const root of ["urn:fixture#entry#two", "urn:fixture#entry%23two"]) {
    const dataset = new Store();
    dataset.addQuad(namedNode(root), namedNode(rdfType), namedNode(`${awp}RecordEntry`));
    sink.emit({
      part: "record",
      kind: "record",
      caption: "A recorded entry.",
      linkedInputs: [{ what: "record-entry", root, dataset }],
    });
  }
  await recorder.complete();
  const keys = recorder.events().flatMap((event) => event.linked ?? []);
  const views = keys.map((key) => {
    const view = recorder.linkedViews()?.[key];
    if (!view) throw new Error(`Missing linked view ${key}`);
    expect(digestBytes(view.jsonld)).toBe(key);
    return view;
  });
  expect(new Set(keys).size).toBe(2);
  expect(Object.keys(recorder.linkedViews() ?? {})).toEqual(keys);
  expect(views[0]?.jsonld).not.toBe(views[1]?.jsonld);
  expect(views[0]?.turtle).not.toBe(views[1]?.turtle);
});

// PR 885 review H1: the configuration "in force" is the receiver's, never the message's claim.
const gateRows = (ledger: { entries(): readonly { record: Record<string, unknown> }[] }) =>
  ledger
    .entries()
    .map(({ record }) => record)
    .filter(({ type }) => type === "gate-check" || type === "gate-decision");
const resign = (jws: string, payload: object) => {
  const [header, , signature] = jws.split(".");
  return {
    format: "awp-jws-compact/0.1",
    jws: [header, Buffer.from(JSON.stringify(payload)).toString("base64url"), signature].join("."),
  };
};

it.each([
  ["a bad signature claiming payment-local", CONFIG_PAYMENT, false],
  ["a bad signature claiming signed-p256", CONFIG_P256, false],
  ["a valid signature claiming an unknown configuration", "urn:not-a-config", true],
])("records the receiver's configuration, not the claim, for %s", async (_, claim, valid) => {
  const fixture = await controlsFixture();
  const runtime = await fixture.make({ gates: {}, accepted: [CONFIG_ED25519, CONFIG_PUBLIC] });
  const claimed = { ...fixture.message(1), configuration: claim };
  const wire = valid
    ? await craftSigned(fixture.peer, claimed)
    : resign((await fixture.signed(1)).jws, claimed);
  await runtime.receive(wire).catch(() => undefined);
  const rows = gateRows(fixture.ledger);
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) {
    // A reply the receiver sends is under its own choice; the inbound rows have none.
    if (row.gate === "inbound-gate") expect(row.configuration).toBe(CONFIGURATION_NONE_SELECTED);
    else expect([CONFIG_ED25519, CONFIG_PUBLIC]).toContain(row.configuration);
    expect(JSON.stringify(row)).not.toContain(claim);
  }
  expect(rows.find(({ type }) => type === "gate-check")).toMatchObject({
    check: "integrity",
    verdict: valid ? "pass" : "fail",
    rule: "CORE-IN-1",
  });
});

it("records a verified, accepted configuration and the receiver's sole configuration", async () => {
  const fixture = await controlsFixture();
  const runtime = await fixture.make({ gates: {}, accepted: [CONFIG_ED25519] });
  const tampered = resign((await fixture.signed(1)).jws, {
    ...fixture.message(1),
    configuration: CONFIG_PAYMENT,
  });
  await runtime.receive(tampered).catch(() => undefined);
  for (const row of gateRows(fixture.ledger)) expect(row.configuration).toBe(CONFIG_ED25519);
});

// PR 885 review M2 and M4: the digest says what it digests; the clause and applied rule differ.
it("marks each gate row's digest basis and keeps clauses apart from applied rules", async () => {
  const fixture = await controlsFixture();
  const runtime = await fixture.make({ gates: {} });
  await runtime.receive(await fixture.signed(1));
  await fixture.start(runtime);
  const rows = gateRows(fixture.ledger);
  const clause = /^(?:[A-Z]+-)+\d+[a-z]?$/;
  for (const row of rows) {
    expect(row.rule, JSON.stringify(row)).toMatch(clause);
    expect(DIGEST_BASES).toContain(row.digestBasis);
    expect("messageDigest" in row ? MESSAGE_DIGEST_BASES : ACTION_DIGEST_BASES).toContain(
      row.digestBasis,
    );
  }
  const integrity = rows.find(({ check }) => check === "integrity");
  expect(integrity).toMatchObject({ digestBasis: "message-object", rule: "CORE-IN-1" });
  expect(integrity).not.toHaveProperty("appliedRule");
  expect(rows.some(({ digestBasis }) => digestBasis === "action-intent")).toBe(true);
  const entry = fixture.ledger.entries().find(({ record }) => record === integrity)!;
  const graph = recordGraphIri(entry.hash);
  const dataset = recordEntryDataset(entry);
  const [payload] = dataset.getObjects(graph, awp + "record", graph);
  expect(dataset.getObjects(payload!, awp + "recordDigestBasis", graph)).toEqual([
    namedNode(`${awp}digest-basis/message-object`),
  ]);
  const report = await (await shapes()).validate(storeProjection(dataset, graph) as never);
  expect(report.conforms).toBe(true);
});

it("writes an applied rule as an IRI when it is one and as an identifier otherwise", async () => {
  const validator = await shapes();
  for (const [applied, property] of [
    [{ appliedRule: "urn:policy:fixture" }, "recordAppliedRule"],
    [{ appliedRuleId: "default-terms" }, "recordAppliedRuleId"],
  ] as const) {
    const entry = new MemoryLedger().append(
      { ...gateCheck, digestBasis: "message-object", ...applied },
      at,
    );
    const graph = recordGraphIri(entry.hash);
    const dataset = recordEntryDataset(entry);
    const [payload] = dataset.getObjects(graph, awp + "record", graph);
    const [value] = dataset.getObjects(payload!, awp + property, graph);
    expect(value?.termType).toBe(property === "recordAppliedRule" ? "NamedNode" : "Literal");
    expect(recordEntryFrom(readNQuads(writeNQuads(dataset)), graph)).toEqual(entry);
    expect((await validator.validate(storeProjection(dataset, graph) as never)).conforms).toBe(
      true,
    );
  }
  const bad = new MemoryLedger().append(
    { ...gateCheck, digestBasis: "message-object", rule: CONFIG_ED25519 },
    at,
  );
  const graph = recordGraphIri(bad.hash);
  expect(
    (await validator.validate(storeProjection(recordEntryDataset(bad), graph) as never)).conforms,
  ).toBe(false);
});

it("writes the one statement that a check is about, and only a digest", async () => {
  const validator = await shapes();
  for (const [statementDigest, conforms] of [
    [digest, true],
    ["the income statement", false],
  ] as const) {
    const entry = new MemoryLedger().append(
      { ...gateCheck, digestBasis: "message-object", statementDigest },
      at,
    );
    const graph = recordGraphIri(entry.hash);
    const dataset = recordEntryDataset(entry);
    const [payload] = dataset.getObjects(graph, awp + "record", graph);
    expect(dataset.getObjects(payload!, `${awp}recordStatementDigest`, graph)).toHaveLength(1);
    expect(recordEntryFrom(readNQuads(writeNQuads(dataset)), graph)).toEqual(entry);
    expect((await validator.validate(storeProjection(dataset, graph) as never)).conforms).toBe(
      conforms,
    );
  }
});

// PR 885 review M3: a stop helper attributes its record to the subject it was given.
it("attributes a stop to the helper's own subject, not the subject bound before it", () => {
  const events: TraceEventInput[] = [];
  const gate = new OutboundGate({
    identity: { actor: "urn:actor", party: "urn:party" },
    now: () => at,
    mandate: () => undefined,
    memory: new GateMemory(),
    gate: { sink: { agent: "urn:actor", emit: (event: TraceEventInput) => events.push(event) } },
    isReplyTo: () => true,
    offerTerms: () => undefined,
  } as unknown as ConstructorParameters<typeof OutboundGate>[0]);
  const message = { id: "urn:message:bound", configuration: CONFIG_ED25519 } as never;
  const stops = [
    (subject: string) => gate.stopDisclosure(subject),
    (subject: string) => gate.stopEvidence(subject),
    (subject: string) => gate.stopLimit(subject, "round-limit"),
    (subject: string) => gate.stopPurposeConflict(subject),
    (subject: string) => gate.stopForPrincipal(subject),
    (subject: string) => gate.stopAgreementCredential(subject, "evidence-invalid"),
  ];
  for (const stop of stops) {
    gate.bindMessage(message, digest);
    events.length = 0;
    stop("urn:message:other");
    expect(events.length).toBeGreaterThan(0);
    for (const event of events)
      expect(event.recordSubject).toEqual(attemptSubject("evaluate-release", "urn:message:other"));
    gate.bindMessage(message, digest);
    events.length = 0;
    stop("urn:message:bound");
    for (const event of events)
      expect(event.recordSubject).toMatchObject({
        messageId: "urn:message:bound",
        messageDigest: digest,
        digestBasis: "message-object",
      });
  }
});

it("compacts every gate attribution term in a record's linked view", async () => {
  for (const record of [records[0]!, records[1]!]) {
    const entry = new MemoryLedger().append(record, at);
    const view = await linkedView(recordEntryDataset(entry), recordGraphIri(entry.hash), "record");
    expect(view.jsonld).not.toMatch(/"https:\/\/w3id\.org\/jeswr\/awp#record[A-Za-z]*"\s*:/);
  }
});

it("round-trips the released and stopped actions and approval links in store/v1.3", async () => {
  const entry = new MemoryLedger().append(
    {
      type: "message-out",
      id: "urn:test:refusal",
      kind: "refuse",
      conversation: "urn:test:conversation",
      digest: digestOf("message"),
      at: "2026-11-13T09:00:00.000Z",
      actionId: "urn:test:action",
      actionDigest: digestOf("action"),
      releaseDecision: 1,
      stoppedActionId: "urn:test:stopped",
      stoppedActionDigest: digestOf("stopped"),
      approvalBinding: {
        links: [{ id: "urn:test:approval", decision: "approve", actionDigest: digestOf("action") }],
      },
    },
    "2026-11-13T09:00:00.000Z",
  );
  const graph = recordGraphIri(entry.hash);
  const dataset = recordEntryDataset(entry);
  const projection = storeProjection(dataset, graph);
  expect((await (await shapes()).validate(projection as never)).conforms).toBe(true);
  expect(recordEntryFrom(readNQuads(writeNQuads(dataset)), graph)).toEqual(entry);
  const view = await linkedViewOfProjection(projection, "record");
  expect(JSON.parse(view.jsonld)["@graph"]).toContainEqual(
    expect.objectContaining({
      type: "MessageRecord",
      releaseDecision: "1",
      stoppedActionId: "urn:test:stopped",
      stoppedActionDigest: digestOf("stopped"),
    }),
  );
  expect(view.context).toBe("https://w3id.org/jeswr/awp/context/store/v1.3");
});
