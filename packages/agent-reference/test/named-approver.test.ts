// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43f)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43d)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43)
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { readFileSync } from "fs";
import { expect, it, vi } from "vitest";
import { DirectBus } from "../src/bindings/direct.js";
import {
  DirectHttpBinding,
  DirectHttpTransportError,
  directHttpRequest,
} from "../src/bindings/direct-http.js";
import { digestBytes, digestOf } from "../src/core/canonical.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import { validateMessage } from "../src/core/schema.js";
import type { ActionIntent, EvidenceItem, JsonObject } from "../src/core/types.js";
import {
  buildMeetingTerms,
  CalendarHoldAdapter,
  MEETING_MODEL,
  SCHEDULE_OP,
  SchedulingHandler,
  SyntheticCalendar,
} from "../src/domains/scheduling.js";
import { verifyCoreRecord } from "../src/engine/core-record.js";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { loadCase } from "../src/engine/load.js";
import { runScenario } from "../src/engine/run.js";
import {
  approvalsRuleSchema,
  ORGANISATION_APPROVAL_TYP,
  organisationApprovalSchema,
} from "../src/gates/approvals.js";
import { factProvenance, type GateContext } from "../src/gates/common.js";
import { claimSchema } from "../src/gates/inbound.js";
import { schedulingMandate } from "../src/mandates.js";
import * as jws from "../src/mechanisms/jws.js";
import {
  actionDigest,
  evaluateIntent,
  loadMandate,
  type MandateRule,
  mandateSchema,
  type OwnerMandate,
  signMandate,
} from "../src/mechanisms/mandate.js";
import { LocalDocumentResolver } from "../src/mechanisms/organizations.js";
import { signStatement } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { ActionIntentNode, MessageNode } from "../src/model/message-nodes.js";
import { policyDataset, policyFromStore } from "../src/model/store/policy.js";
import { recordEntryDataset } from "../src/model/store/record.js";
import {
  CONFIG_AUTHENTICITY_DI,
  CONFIG_ED25519,
  CONFIG_WEBID,
} from "../src/profile/configurations.js";
import { PILOT_PROFILE } from "../src/profile/vocabulary.js";
import { testKey } from "../src/reference/keys.js";
import {
  AgentRuntime,
  type AgentRuntimeOptions,
  type NamedApprovalRequest,
} from "../src/runtime/agent.js";
import type { EffectAdapter, HandlerContext, OperationHandler } from "../src/runtime/operations.js";
import { wireDigest } from "../src/runtime/transmission.js";
import { Cast, craftSigned, mandateOf, signClaim } from "../src/scenarios/common.js";
import { FictionalWebIdDirectory } from "../src/standins/webid.js";
import { MemoryLedger } from "../src/store/ledger.js";
import { MemoryStateStore, type WireMessage } from "../src/store/state.js";
import { BASELINE } from "../src/suites/baseline.js";
import { TraceRecorder } from "../src/trace/recorder.js";
import { recordWait, type TraceEvent } from "../src/trace/types.js";
import { TrustResolver } from "../src/trust/resolver.js";
import { carriageBytes } from "../src/wire/carriage.js";
import { readDocument, writeDocument } from "../src/wire/document.js";
import { decodeCompactPayload } from "../src/wire/inspect.js";
import { isMessagePacket } from "../src/wire/message-packet.js";
import { readNQuads, writeNQuads } from "../src/wire/store-quads.js";
import { meetingQuestion } from "./helpers/meeting.js";
import { required } from "./helpers/runtime-controls.js";

const at = "2026-11-13T09:00:00.000Z";
const end = "2026-11-13T10:00:00.000Z";
const later = (instant: string) => new Date(Date.parse(instant) + 3600_000).toISOString();
const person = "https://reviewer.example/profile#me";
const reviewerActor = "urn:reviewer:agent";
const org = "urn:publisher";
const roleHolder = "urn:role-holder";
const directory = "urn:directory";
const operation = "urn:op:publish-note";
const conversation = "urn:task:publish-note";
const adapter = "urn:adapter:publish-note";
const namedRule = { count: 1, people: [person], distinctFromRequester: true };
const permission = {
  id: "urn:rule:publish-note",
  action: "use",
  type: "permission",
  target: operation,
} satisfies MandateRule;

async function fixture({
  peopleRule = namedRule,
  actorOnly = false,
  rules,
  autonomousRules = [],
  routeUntil,
  personDecisions,
  endpoint = true,
  block,
  requester = "urn:requester",
  role = false,
  roleSigner = roleHolder,
  roleFrom = at,
  roleUntil = end,
  recordMirror,
  recordPolicy,
  uncertain = false,
  reconcileUncertain = false,
  support,
  adapterInput,
  webId = false,
  invoke = false,
  reply = false,
  manualReply = false,
  carriedReply = false,
  usage,
  trackHandOff = false,
  organization = false,
  task = conversation,
  segmentMaxEntries,
  configuration = webId ? CONFIG_WEBID : CONFIG_ED25519,
}: {
  peopleRule?: MandateRule["approvals"];
  actorOnly?: boolean;
  rules?: MandateRule[];
  autonomousRules?: MandateRule[];
  routeUntil?: string;
  personDecisions?: GateContext["personDecisions"];
  endpoint?: boolean;
  block?: "party" | "key" | "actor";
  requester?: string;
  role?: boolean;
  roleSigner?: string;
  roleFrom?: string;
  roleUntil?: string;
  recordMirror?: GateContext["recordMirror"];
  recordPolicy?: { period: string };
  uncertain?: boolean;
  reconcileUncertain?: boolean;
  support?: readonly string[];
  adapterInput?: JsonObject;
  webId?: boolean;
  invoke?: boolean;
  reply?: boolean;
  manualReply?: boolean;
  carriedReply?: boolean;
  usage?: { current: boolean; timed?: boolean };
  trackHandOff?: boolean;
  organization?: boolean;
  task?: string;
  segmentMaxEntries?: number;
  configuration?: string;
} = {}) {
  const selected = {
    ...BASELINE,
    versions: { "usage-control": "0.2" },
    vocabularies: ["uses", "purposes"].map((v) => `https://answerableagents.org/ns/vocab/${v}/0.1`),
  };
  const purpose = usage?.current
    ? "https://answerableagents.org/ns/purpose/marketing"
    : "urn:test:local-purpose";
  const item = "urn:test:note";
  const offer = { evidenceRequest: [{ claimType: "note" }] };
  let now = at;
  const cast = new Cast(() => new Date(now));
  const publisher = await cast.add(
    { name: "publisher", party: org, actor: "urn:publisher:agent" },
    mandateOf(
      "named-approver",
      autonomousRules,
      rules ?? [personDecisions ? permission : { ...permission, approvals: peopleRule }],
    ),
    [operation],
  );
  const reviewer = await cast.add(
    {
      name: "reviewer",
      party: person,
      actor: webId ? "https://reviewer.example/agent#id" : reviewerActor,
      ...(endpoint ? { email: "agent@reviewer.example" } : {}),
    },
    mandateOf("reviewer", [], []),
    [],
  );
  const other = await cast.add(
    {
      name: "other",
      party: webId ? "https://other.example/profile#me" : "urn:other",
      actor: webId ? "https://other.example/agent#id" : "urn:other:agent",
    },
    mandateOf("other", [], []),
    [],
  );
  cast.pin("publisher", "reviewer");
  cast.pin("reviewer", "publisher");
  cast.pin("publisher", "other");
  const roleKey = await testKey("named-approver-role");
  const directoryKey = await testKey("named-approver-directory");
  cast.pinIssuer("publisher", roleSigner, roleKey);
  cast.pinIssuer("publisher", directory, directoryKey);
  cast.rule("publisher", {
    id: "urn:directory:rule",
    version: "1",
    source: directory,
    claimTypes: ["organization.role"],
    subjects: "any",
  });

  const trust = cast.trust.get("publisher")!;
  cast.trust.set("publisher", {
    ...trust,
    keys: trust.keys
      .filter(
        ({ subject, role }) => roleSigner !== person || subject !== person || role !== "party",
      )
      .map((key) => {
        if (key.kid !== reviewer.actorKey.kid) return key;
        return {
          ...key,
          ...(routeUntil ? { validUntil: routeUntil } : {}),
          ...(actorOnly ? { party: undefined } : {}),
        };
      }),
    ...(block === "key" ? { blockedKeys: [{ kid: reviewer.actorKey.kid, from: at }] } : {}),
  });
  const resolver = new TrustResolver({
    principal: org,
    name: (id) => id ?? "unknown",
    trust: await TrustStore.load(cast.trust.get("publisher")),
    ownList: [
      { party: org, tasks: [operation] },
      { party: other.identity.party, tasks: [operation] },
      ...(block === "party" || block === "actor"
        ? [{ party: block === "party" ? person : reviewer.identity.actor, tasks: [], block: true }]
        : []),
    ],
  });
  const profiles = webId
    ? new FictionalWebIdDirectory(
        {
          identity: "https://issuer.example/#provider",
          key: await testKey("approver-webid-provider"),
        },
        { identity: "https://issuer.example/#register", key: directoryKey },
        [reviewer, other].map(({ identity, actorKey, ownerKey }) => ({
          actor: identity.actor,
          party: identity.party,
          actorKey,
          partyKey: ownerKey,
        })),
        () => now,
        { from: at, until: end },
      )
    : undefined;
  await profiles?.setup();
  const organizations = organization
    ? {
        policy: { registrar: directory, maxStatusAgeSeconds: 3600, requiredRoles: {} },
        resolver: new LocalDocumentResolver(
          Object.fromEntries(
            await Promise.all(
              [publisher, reviewer, other].map(async ({ identity, actorKey, ownerKey }) => [
                identity.party,
                await signStatement(directoryKey, "awp-organization-identifier+jws", {
                  type: "OrganizationIdentifier",
                  id: `${identity.party}:document`,
                  issuer: directory,
                  subject: identity.party,
                  validFrom: at,
                  validUntil: end,
                  keys: [
                    { kid: actorKey.kid, subject: identity.actor, role: "actor" },
                    { kid: ownerKey.kid, subject: identity.party, role: "party" },
                  ],
                }),
              ]),
            ),
          ),
        ),
      }
    : undefined;
  let released = 0;
  const executed: JsonObject[] = [];
  const trace = new TraceRecorder();
  const ledger = new MemoryLedger({ segmentMaxEntries });
  const noteIntent: NonNullable<OperationHandler["intentForInvoke"]> = (
    { conversation, peer },
    input,
  ) => ({
    action: usage || carriedReply ? "distribute" : "use",
    operation,
    target: operation,
    conversation: conversation.id,
    recipient: peer.party,
    parameters: usage ? { evidence: [item], termsDigest: digestOf(offer) } : input,
    ...(usage && { purpose }),
  });
  const handlesInvocation = invoke || reply;
  const carried = carriedReply
    ? [
        {
          role: "membership" as const,
          format: "jws-compact",
          value: await signStatement(publisher.ownerKey, "awp-statement+jws", {
            id: operation,
            issuer: org,
            subject: org,
          }),
        },
      ]
    : undefined;
  const handlers: OperationHandler[] = handlesInvocation
    ? [
        {
          description: {
            id: operation,
            version: "0.1",
            label: "Publish a note",
            pattern: "invoke",
            access: "public",
            roles: [reply ? "responder" : "initiator"],
            models: [],
            effects: [],
            outcomes: [],
          },
          requiresRepresentation: false,
          ...(reply && {
            onInvoke: (ctx) =>
              manualReply
                ? { type: "none" as const }
                : {
                    type: "deliver" as const,
                    output: {},
                    intent: noteIntent(ctx, {}),
                    evidence: carried,
                  },
          }),
          intentForInvoke: noteIntent,
        },
      ]
    : [];
  const effects: EffectAdapter[] = [
    {
      id: adapter,
      async execute(_key, params) {
        released++;
        executed.push(params);
        return uncertain
          ? { conclusion: "uncertain", reason: "response lost" }
          : { conclusion: "completed", observed: {} };
      },
      async reconcile() {
        return reconcileUncertain
          ? { conclusion: "uncertain", reason: "still unknown" }
          : { conclusion: "not-executed", reason: "nothing submitted" };
      },
    },
  ];
  const store = new MemoryStateStore();
  const open = async (
    state = store,
    extra: Pick<
      AgentRuntimeOptions,
      "recordPolicy" | "earlierClaims" | "limits" | "retainApprovalPrompts"
    > = {},
  ) =>
    AgentRuntime.create({
      identity: publisher.identity,
      actorKeys: [publisher.actorKey],
      trust: await TrustStore.load(cast.trust.get("publisher")),
      mandateJws: publisher.mandateJws,
      representationJws: publisher.representationJws,
      accepted: [configuration],
      handlers,
      effects,
      ledger,
      recordPolicy,
      store: state,
      ...extra,
      now: () => new Date(now),
      trackHandOff,
      gates: {
        sink: trace.sink("publisher"),
        ...(usage && {
          configuration: usage.current ? BASELINE : selected,
          configurations: { [CONFIG_ED25519]: usage.current ? selected : BASELINE },
          purposes: { [purpose]: ["note"] },
        }),
        webId: profiles,
        organizations,
        recordMirror,
        personDecisions,
        requester,
        resolver,
        reliance: {
          id: "urn:profile:review",
          rules: [
            {
              id: "urn:profile:review:role",
              claimType: "organization.role",
              methods: ["recorded-by-authority"],
              maxAgeDays: 1,
              text: "Use current directory role statements.",
            },
          ],
        },
      },
    });
  const runtime = await open();
  if (role) {
    const jws = await signClaim(directoryKey, {
      id: "urn:directory:role",
      issuer: directory,
      subject: roleSigner,
      claimType: "organization.role",
      method: "recorded-by-authority",
      asOf: at,
      organization: org,
      role: "controller",
      subjectKey: roleKey.kid,
      status: "active",
      validFrom: roleFrom,
      validUntil: roleUntil,
    });
    const admission = await runtime.admitStatements([{ jws }], {
      task: conversation,
      taskId: conversation,
      operation,
    });
    expect(admission, JSON.stringify(ledger.entries().slice(-12))).toMatchObject({ admitted: 1 });
  }
  const parameters = { language: "en", text: "private text from the core" };
  const propose = (
    task = conversation,
    on = runtime,
    params = adapterInput ?? parameters,
    about = conversation,
    key = `${task}:effect`,
  ) =>
    on.runTask({
      taskId: task,
      kind: "publish-note",
      plan: {
        key,
        adapter,
        activityType: "urn:activity:publish-note",
        intent: {
          action: "use",
          operation,
          target: operation,
          recipient: org,
          conversation: about,
          parameters: { ...parameters, ...(support ? { support: [...support] } : {}) },
        },
        params,
      },
    });
  const claim = {
    id: item,
    issuer: org,
    subject: org,
    claimType: "note",
    value: 42,
    terms: {
      policy: {
        id: "urn:test:terms",
        permissions: usage?.current
          ? [{ type: "permission", action: "use" }]
          : [
              {
                type: "permission",
                action: "distribute",
                constraints: [{ leftOperand: "purpose", operator: "eq", rightOperand: purpose }],
              },
            ],
        ...(usage?.timed && {
          obligations: [
            {
              action: "delete",
              constraints: [
                {
                  leftOperand: "elapsedTime",
                  operator: "lteq",
                  rightOperand: "P90D",
                  datatype: "http://www.w3.org/2001/XMLSchema#duration",
                },
              ],
            },
          ],
        }),
      },
    },
  };
  if (usage)
    runtime["gateMemory"].enter(conversation, {
      id: item,
      label: "note",
      claimType: "note",
      ...factProvenance(org, []),
      subject: org,
      kind: "statement",
      accepted: true,
      statement: claim,
      terms: claim.terms as never,
      digest: digestOf(claim),
      admittedAt: at,
    });
  if (usage) {
    runtime["gateMemory"].restoreFacts();
    runtime["setDomain"]("_offer:urn:test:offer", offer, conversation);
  }
  const incoming = reply
    ? await craftSigned(other, {
        id: "urn:msg:note-request",
        conversation,
        profile: PILOT_PROFILE,
        configuration,
        kind: "invoke",
        from: { actor: other.identity.actor, onBehalfOf: other.identity.party },
        to: { actor: publisher.identity.actor, party: publisher.identity.party },
        createdAt: at,
        expiresAt: end,
        body: {
          operation: { id: operation, version: "0.1" },
          input: {},
          basis: { kind: "public" },
        },
      })
    : undefined;
  const start = async () =>
    runtime.startInvocation({
      peer: other.identity,
      operation: { id: operation, version: "0.1" },
      conversation,
      configuration,
      ...(usage && {
        purpose,
        evidence: [
          {
            role: "credential" as const,
            format: "jws-compact",
            value: await signClaim(publisher.ownerKey, claim),
            ...(usage.timed && { terms: { policy: { id: "urn:test:untrusted" } } }),
          },
        ],
      }),
      discover: false,
      input: {},
      basis: { kind: "public" },
      models: [],
    });
  const held = await (incoming ? runtime.receive(incoming) : invoke ? start() : propose(task));
  const pending = runtime.pendingApprovals()[0]!;
  if (!autonomousRules.length && !usage && !manualReply)
    expect(held.pendingApproval, JSON.stringify(held)).toBeDefined();
  const payload = {
    type: "OrganisationApproval",
    id: "urn:approval:note",
    signer: person,
    actor: publisher.identity.actor,
    actionDigest: pending?.actionDigest ?? "",
    conversation: pending?.conversation ?? conversation,
    issuedAt: at,
    validUntil: end,
  };
  const sign = (change: Partial<typeof payload> = {}, key = reviewer.actorKey) =>
    signStatement(key, ORGANISATION_APPROVAL_TYP, { ...payload, ...change });
  const submit = async (change: Partial<typeof payload> = {}, key = reviewer.actorKey) =>
    runtime.submitOrganisationApproval(await sign(change, key));
  const reload = async (
    version: number,
    withApproval: MandateRule[],
    autonomous: MandateRule[] = [],
  ) => {
    const original = mandateSchema.parse(
      decodeCompactPayload(required(publisher.mandateJws)),
    ) as OwnerMandate;
    expect(
      await runtime.reloadMandate(
        await signMandate(publisher.ownerKey, {
          ...original,
          version,
          withApproval: { ...original.withApproval, permissions: withApproval },
          autonomous: { ...original.autonomous, permissions: autonomous },
        }),
      ),
    ).toMatchObject({ ok: true });
  };
  return {
    held,
    incoming,
    runtime,
    publisher,
    ledger,
    pending,
    reviewer,
    openReviewer: async (
      saved = { store: new MemoryStateStore(), ledger: new MemoryLedger() },
      keys = cast.trust.get("reviewer")?.keys ?? [],
    ) => {
      cast.trust.set("reviewer", { ...required(cast.trust.get("reviewer")), keys });
      return (await cast.runtime("reviewer", [], [], [configuration], saved)).runtime;
    },
    other,
    roleKey,
    profiles,
    sign,
    submit,
    propose,
    store,
    open,
    advance: (at: string) => {
      now = at;
    },
    reload,
    ownerApproval: (question = pending) =>
      cast.approval("publisher", question.actionDigest, question.conversation),
    released: () => released,
    executed: () => executed,
    trace,
  };
}

it.each([
  { role: false, id: "urn:same" },
  { role: false, id: "urn:other-id" },
  { role: true, id: "urn:same" },
  { role: true, id: "urn:other-id" },
])("keeps an open question usable after a stranger (role: $role, eligible id: $id)", async ({
  role,
  id,
}) => {
  const f = await fixture({ recordPolicy: { period: "P30D" }, role });
  const before = f.store.load();
  const start = f.ledger.entries().length;
  const stranger = role
    ? await f.submit({ signer: roleHolder, id: "urn:same" }, f.roleKey)
    : await f.submit({ signer: f.other.identity.party, id: "urn:same" }, f.other.actorKey);
  expect(stranger.disposition).toBe("rejected");
  expect(
    f.ledger
      .entries()
      .slice(start)
      .map(({ record }) => record.type),
  ).toEqual(["verification"]);
  expect(f.store.load()).toEqual({ ...before, ledgerAuditHead: f.ledger.head() });
  expect((await f.submit({ id })).disposition).toBe("accepted");
  expect(f.released()).toBe(1);
  expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([]);
});

it("checks the original designation before a late signature can spend an id", async () => {
  const f = await fixture({ recordPolicy: { period: "P30D" } });
  await f.runtime.closeConversation(f.pending.conversation, "withdrawn");
  const id = "urn:approval:next";
  const before = f.store.load().usedApprovals;
  const start = f.ledger.entries().length;
  const foreign = await f.sign({ id }, f.other.actorKey);
  for (const jws of [
    foreign,
    foreign,
    await f.sign({ id, signer: f.other.identity.party }, f.other.actorKey),
    await f.sign({ id, signer: roleHolder }, f.roleKey),
    await f.sign({ id, conversation: "urn:wrong" }),
    await f.sign({ id, validUntil: at }),
    await f.sign({ id, issuedAt: end }),
  ]) {
    expect(await f.runtime.submitOrganisationApproval(jws)).toMatchObject({
      disposition: "rejected",
    });
  }
  expect(f.store.load().usedApprovals).toEqual(before);
  expect(
    f.ledger
      .entries()
      .slice(start)
      .map(({ record }) => record.type),
  ).toEqual(Array(7).fill("verification"));
  await f.propose("urn:task:again");
  const { conversation } = required(f.runtime.pendingApprovals()[0]);
  expect((await f.submit({ id, conversation })).disposition).toBe("accepted");
  expect(f.released()).toBe(1);
});

it("spends a second countersignature once after the question was answered, including after restart", async () => {
  const f = await fixture({ recordPolicy: { period: "P30D" } });
  expect((await f.submit()).disposition).toBe("accepted");
  const late = await f.sign({ id: "urn:approval:late" });
  f.runtime.close();
  const runtime = await f.open(MemoryStateStore.from(f.store.snapshot()));
  const start = f.ledger.entries().length;
  for (let i = 0; i < 2; i++)
    expect(await runtime.submitOrganisationApproval(late)).toMatchObject({
      reason: "approval-denied",
    });
  expect(
    f.ledger
      .entries()
      .slice(start)
      .map(({ record }) => record),
  ).toEqual([expect.objectContaining({ type: "approval-refused", id: "urn:approval:late" })]);
  expect(writeNQuads(recordEntryDataset(required(f.ledger.entries().at(-1))))).not.toContain(
    "UntypedRecord",
  );
  expect((await f.propose("urn:task:again", runtime)).pendingApproval).toBe(f.pending.actionDigest);
  const before = f.ledger.head();
  expect((await runtime.submitOrganisationApproval(late)).disposition).toBe("rejected");
  expect(f.ledger.head()).toEqual(before);
  // The mark is not among the handlers' own entries, which have a limit.
  const saved = runtime["state"];
  expect(saved.refusedApprovals).toEqual({ "urn:approval:late": end });
  expect(Object.keys(saved.domain).filter((key) => key.includes("urn:approval:late"))).toEqual([]);
  expect(f.released()).toBe(1);
});

it.each([
  false,
  true,
])("keeps an ID spent on policy adoption (retained approval: %s)", async (retained) => {
  const f = await fixture();
  const validUntil = "2027-06-13T10:00:00.000Z";
  expect((await f.submit({ validUntil })).disposition).toBe("accepted");
  f.runtime.close();
  const state = f.store.load();
  if (!retained) state.organisationApprovals = {};
  const runtime = await f.open(MemoryStateStore.from(state), {
    recordPolicy: { period: "P30D" },
    earlierClaims: [],
  });
  expect(runtime.description().recordPolicy).toBeDefined();
  expect((await f.propose("urn:task:again", runtime)).pendingApproval).toBe(f.pending.actionDigest);
  const { conversation } = required(runtime.pendingApprovals()[0]);
  const replay = await f.sign({ conversation, validUntil });
  expect((await runtime.submitOrganisationApproval(replay)).disposition).toBe("rejected");
  expect(f.released()).toBe(1);
});

it.each([
  false,
  true,
])("refuses a shared ID across designated people (pruned: %s)", async (pruned) => {
  const f = await fixture({
    recordPolicy: { period: "P30D" },
    segmentMaxEntries: 2,
    peopleRule: { ...namedRule, count: 2, people: [person, "urn:other"] },
  });
  let timing = {};
  if (pruned) {
    await f.runtime.closeConversation(f.pending.conversation, "withdrawn");
    const issuedAt = "2026-12-14T10:00:00.000Z";
    f.advance(issuedAt);
    await f.runtime.removeExpiredRecord();
    expect(
      f.ledger.entries().some(({ record }) => record.type === "implementation-statement"),
    ).toBe(false);
    await f.propose("urn:task:again");
    timing = { issuedAt, validUntil: "2026-12-15T10:00:00.000Z" };
  }
  const { conversation } = required(f.runtime.pendingApprovals()[0]);
  expect((await f.submit({ ...timing, conversation })).disposition).toBe("pending-approval");
  const second = { ...timing, conversation, signer: "urn:other" };
  expect((await f.submit(second, f.other.actorKey)).disposition).toBe("rejected");
  expect(f.released()).toBe(0);
  expect(
    (await f.submit({ ...second, id: "urn:approval:other" }, f.other.actorKey)).disposition,
  ).toBe("accepted");
  expect(f.released()).toBe(1);
  expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([]);
});

it("uses the intent's role evidence when the task and conversation differ", async () => {
  const f = await fixture({
    recordPolicy: { period: "P30D" },
    task: "urn:task:first",
    peopleRule: { count: 1, roles: ["controller"], distinctFromRequester: true },
    role: true,
  });
  expect(f.pending.conversation).not.toBe(f.pending.intent.conversation);
  expect((await f.submit({ signer: roleHolder }, f.roleKey)).disposition).toBe("accepted");
  expect(f.released()).toBe(1);
  expect(verifyCoreRecord(f.ledger.entries(), f.ledger.head()).findings).toEqual([]);
});

it.each([
  "close",
  "expire",
])("discards a partial quorum on %s and requires a fresh signature", async (how) => {
  const validUntil = "2027-06-13T10:00:00.000Z";
  const f = await fixture({
    recordPolicy: { period: "P30D" },
    peopleRule: { ...namedRule, roles: ["controller"], count: 2 },
    role: true,
    roleUntil: validUntil,
  });
  expect((await f.submit({ id: "urn:a:1", validUntil })).disposition).toBe("pending-approval");
  if (how === "close") await f.runtime.closeConversation(f.pending.conversation, "withdrawn");
  else {
    f.advance("2026-12-14T09:00:00.000Z");
    await f.runtime.removeExpiredRecord();
  }
  const late = await f.sign({ id: "urn:a:late", validUntil });
  const before = f.ledger.entries().length;
  expect((await f.runtime.submitOrganisationApproval(late)).disposition).toBe("rejected");
  expect(
    f.ledger
      .entries()
      .slice(before)
      .map((e) => e.record.type),
  ).toEqual(["approval-refused"]);
  expect((await f.propose("urn:task:again")).pendingApproval).toBe(f.pending.actionDigest);
  const { conversation } = required(f.runtime.pendingApprovals()[0]);
  expect(
    (await f.submit({ signer: roleHolder, id: "urn:a:2", conversation, validUntil }, f.roleKey))
      .disposition,
  ).toBe("pending-approval");
  expect(f.released()).toBe(0);
  expect((await f.submit({ id: "urn:a:3", conversation, validUntil })).disposition).toBe(
    "accepted",
  );
  expect(f.released()).toBe(1);
});

async function sendRequest(runtime: AgentRuntime, request: NamedApprovalRequest) {
  const send = vi.fn<import("../src/runtime/transmission.js").TransmissionIo["send"]>(async () => ({
    outcome: "accepted",
    providerRef: "named-approval-test",
  }));
  const result = await runtime.transmit(request, { send });
  return { result, send };
}

it("signs an approval request with the proof form of its configuration", async () => {
  const f = await fixture({ configuration: CONFIG_AUTHENTICITY_DI });
  const reviewer = await f.openReviewer();
  const [request] = await f.runtime.pendingNamedApprovalRequests();
  const { wire } = required(f.store.load().outbox[required(request).messageId]);
  if (!isMessagePacket(wire)) throw new Error("the request is no signed document");
  expect(JSON.parse(wire.jsonld).proof).toMatchObject({ cryptosuite: "eddsa-rdfc-2022" });
  const send = async (sent: { wire: WireMessage }) => {
    expect(await reviewer.receive(sent.wire)).toMatchObject({
      disposition: "accepted",
      admitted: true,
    });
    return { outcome: "accepted" as const, providerRef: "named-approval-test" };
  };
  expect((await f.runtime.transmit(required(request), { send })).status).toBe("sent");
  expect(reviewer.pendingIncomingNamedApprovals()).toHaveLength(1);
});

/** The saved request as a compact JWS, whatever its configuration requires. */
const compactForm = async (f: Awaited<ReturnType<typeof fixture>>, messageId: string) => {
  const message = required(required(f.store.load().outbox[messageId]).message);
  return craftSigned(f.publisher, message);
};

it.each([
  ["never sent", undefined, "replaced"],
  ["surely not sent", "not-sent", "replaced"],
  ["perhaps sent", "uncertain", "kept"],
  ["sent", "sent", "waits"],
] as const)("makes a saved compact request again only when it was not sent (%s)", async (_, status, result) => {
  const f = await fixture({ configuration: CONFIG_AUTHENTICITY_DI });
  const [first] = await f.runtime.pendingNamedApprovalRequests();
  const { messageId } = required(first);
  const wire = await compactForm(f, messageId);
  const state = f.store.load();
  state.outbox[messageId] = { ...required(state.outbox[messageId]), wire };
  if (status)
    state.transmissions[messageId] = {
      messageId,
      binding: "named-approval",
      externalId: messageId,
      wireDigest: wireDigest(wire),
      status,
      attempts: 1,
      createdAt: at,
      updatedAt: at,
    };
  f.store.save(state);
  const runtime = await f.open();
  const saved = { ...required(first), wireDigest: wireDigest(wire) };
  if (!status) {
    const { result: refused, send } = await sendRequest(runtime, saved);
    expect(refused).toMatchObject({ status: "refused", reason: "configuration-mismatch" });
    expect(send).not.toHaveBeenCalled();
  }
  const requests = await runtime.pendingNamedApprovalRequests();
  if (result === "waits") return expect(requests).toEqual([]);
  expect(requests).toHaveLength(1);
  if (result === "kept") return expect(requests).toMatchObject([{ messageId }]);
  const [next] = requests;
  expect(required(next).messageId).not.toBe(messageId);
  expect(isMessagePacket(required(f.store.load().outbox[required(next).messageId]).wire)).toBe(
    true,
  );
  expect((await sendRequest(runtime, required(next))).result.status).toBe("sent");
});

it("keeps a saved compact request where the configuration allows it", async () => {
  const f = await fixture();
  const requests = await f.runtime.pendingNamedApprovalRequests();
  expect(await (await f.open()).pendingNamedApprovalRequests()).toEqual(requests);
});

it.each([
  ["its signed document", false, false],
  ["a compact JWS", true, false],
  ["a compact JWS and an answer", true, true],
])("asks a saved question only with a request in the form it requires: %s", async (_, compact, answered) => {
  const f = await fixture({ configuration: CONFIG_AUTHENTICITY_DI });
  const saved = { store: new MemoryStateStore(), ledger: new MemoryLedger() };
  const { store } = saved;
  const reviewer = await f.openReviewer(saved);
  const { messageId } = required((await f.runtime.pendingNamedApprovalRequests())[0]);
  await reviewer.receive(required(f.store.load().outbox[messageId]).wire);
  if (answered) expect(await reviewer.approveNamedApproval(messageId)).toBeDefined();
  if (compact) {
    const state = store.load();
    const { jws } = await compactForm(f, messageId);
    state.recordMessages[messageId] = { ...required(state.recordMessages[messageId]), jws };
    const { documentDigest: _document, ...seen } = required(state.seen[messageId]);
    state.seen[messageId] = seen;
    store.save(state);
  }
  const later = await f.openReviewer(saved);
  expect(later.pendingIncomingNamedApprovals()).toHaveLength(compact ? 0 : 1);
  const answer = await later.approveNamedApproval(messageId);
  if (compact) expect(answer).toBeUndefined();
  else expect(answer).toBeDefined();
});

it.each([
  ["before the answer", CONFIG_AUTHENTICITY_DI, false],
  ["after the answer", CONFIG_AUTHENTICITY_DI, true],
  ["before the answer", CONFIG_ED25519, false],
  ["after the answer", CONFIG_ED25519, true],
])("keeps a question whose sender has no local key after a restart %s (%s)", async (_, configuration, answered) => {
  const f = await fixture({ configuration });
  const saved = { store: new MemoryStateStore(), ledger: new MemoryLedger() };
  const reviewer = await f.openReviewer(saved);
  const { messageId } = required((await f.runtime.pendingNamedApprovalRequests())[0]);
  const { wire } = required(f.store.load().outbox[messageId]);
  await reviewer.receive(wire);
  const first = answered ? await reviewer.approveNamedApproval(messageId) : undefined;
  const later = await f.openReviewer(saved, []);
  expect(later.pendingIncomingNamedApprovals()).toHaveLength(answered ? 0 : 1);
  const answer = required(await later.approveNamedApproval(messageId));
  if (answered) expect(answer).toBe(first);
  expect(await later.approveNamedApproval(messageId)).toBe(answer);
});

it("looks up an interrupted compact request and then sends it in the required form", async () => {
  const f = await fixture({ configuration: CONFIG_AUTHENTICITY_DI });
  const [first] = await f.runtime.pendingNamedApprovalRequests();
  const { messageId } = required(first);
  const wire = await compactForm(f, messageId);
  const state = f.store.load();
  state.outbox[messageId] = { ...required(state.outbox[messageId]), wire };
  f.store.save(state);
  const request = { ...required(first), wireDigest: wireDigest(wire) };
  expect(await (await f.open()).checkTransmission(request)).toMatchObject({
    status: "refused",
    reason: "configuration-mismatch",
  });
  state.transmissions[messageId] = {
    messageId,
    binding: "named-approval",
    externalId: messageId,
    wireDigest: request.wireDigest,
    status: "attempting",
    attempts: 1,
    createdAt: at,
    updatedAt: at,
  };
  f.store.save(state);
  const runtime = await f.open();
  const io = {
    send: vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "unused" })),
    lookup: vi.fn(async () => ({ outcome: "absent" as const })),
    finalAbsence: true as const,
    idempotentResend: true as const,
  };
  expect(await runtime.transmit(request, io)).toMatchObject({ status: "refused" });
  expect(io.lookup).toHaveBeenCalledOnce();
  expect(io.send).not.toHaveBeenCalled();
  const next = required((await runtime.pendingNamedApprovalRequests())[0]);
  expect(next.messageId).not.toBe(messageId);
  expect((await sendRequest(runtime, next)).result.status).toBe("sent");
});

it("refuses only the request that is larger than the document limit", async () => {
  const f = await fixture({ configuration: CONFIG_AUTHENTICITY_DI });
  const { messageId } = required((await f.runtime.pendingNamedApprovalRequests())[0]);
  const state = f.store.load();
  const { wire } = required(state.outbox[messageId]);
  if (!isMessagePacket(wire)) throw new Error("the request is no signed document");
  delete state.outbox[messageId];
  f.store.save(state);
  const { proof: _proof, ...document } = JSON.parse(wire.jsonld);
  const maxEnvelopeBytes = Buffer.byteLength(JSON.stringify(document)) - 1;
  const runtime = await f.open(f.store, { limits: { maxEnvelopeBytes } });
  expect(await runtime.pendingNamedApprovalRequests()).toEqual([]);
  expect(
    f.ledger
      .entries()
      .map(({ record }) => record)
      .filter(({ type }) => type === "approval-handoff-held"),
  ).toMatchObject([{ detail: "The approval request was not released: bounds-exceeded." }]);
});

it("delivers a typed approval request to the named person's runtime and releases once", async () => {
  const f = await fixture();
  const reviewer = await f.openReviewer();
  expect(reviewer.pendingIncomingNamedApprovals()).toEqual([]);
  const requests = await f.runtime.pendingNamedApprovalRequests();
  expect(requests).toEqual([
    expect.objectContaining({
      party: person,
      toActor: f.reviewer.identity.actor,
      conversation,
      actionDigest: f.pending.actionDigest,
    }),
  ]);
  const [request] = requests;
  expect(f.store.load().outbox[request!.messageId]).toBeDefined();
  // The request is a message like any other: the record shows its go, that it left, and the result.
  const { messageId } = request!;
  expect(
    f.ledger
      .entries()
      .map(({ record }) => record)
      .filter((row) => [row.messageId, row.id, row.activity].includes(messageId))
      .filter(({ type }) => type !== "gate-check")
      .map(({ type, outcome, status, conclusion }) => [type, outcome ?? status ?? conclusion]),
  ).toEqual([
    ["gate-decision", "go"],
    ["activity", "started"],
    ["outcome", "queued"],
  ]);
  const send = vi.fn<import("../src/runtime/transmission.js").TransmissionIo["send"]>(
    async ({ wire, endpoints, message }) => {
      expect(endpoints).toEqual(["mailto:agent@reviewer.example"]);
      expect(message.to).toEqual({ actor: f.reviewer.identity.actor, party: person });
      expect(await reviewer.receive(wire)).toMatchObject({
        disposition: "accepted",
        admitted: true,
        outbound: [],
      });
      expect(await reviewer.receive(wire)).toMatchObject({ disposition: "duplicate" });
      return { outcome: "accepted", providerRef: "named-approval-test" };
    },
  );
  expect((await f.runtime.transmit(request!, { send })).status).toBe("sent");
  expect(send).toHaveBeenCalledTimes(1);
  expect(await f.runtime.pendingNamedApprovalRequests()).toEqual([]);
  expect(reviewer.pendingIncomingNamedApprovals()).toEqual([
    {
      requestId: request!.messageId,
      requester: "urn:publisher:agent",
      conversation,
      expiresAt: expect.any(String),
      action: "use",
      actionDigest: f.pending.actionDigest,
      count: 1,
    },
  ]);
  expect(f.released()).toBe(0);
  const jws = await reviewer.approveNamedApproval(request!.messageId);
  expect(jws).toEqual(expect.any(String));
  expect(reviewer.pendingIncomingNamedApprovals()).toEqual([]);
  expect(await reviewer.approveNamedApproval(request!.messageId)).toBe(jws);
  expect((await f.runtime.submitOrganisationApproval(jws!)).disposition).toBe("accepted");
  expect(f.released()).toBe(1);
  expect(await f.runtime.pendingNamedApprovalRequests()).toEqual([]);
  // Re-park the same intent on a different local task. The valid digest alone cannot
  // make an already consumed approval usable again.
  expect((await f.propose("urn:task:retry-note")).pendingApproval).toBe(f.pending.actionDigest);
  expect(await f.runtime.submitOrganisationApproval(jws!)).toMatchObject({
    disposition: "rejected",
    reason: "approval-denied",
    outbound: [],
  });
  expect(f.released()).toBe(1);
});

it.each([
  { person },
  { role: "controller" },
])("refuses a profile-appointed approver %j", async (decider) => {
  // Legacy or untyped host configuration can still carry an obsolete field at runtime.
  const personDecisions = [{ action: "use", decider }];
  const f = await fixture({ personDecisions, role: true });
  const isPerson = "person" in decider;
  expect(
    await f.submit(
      isPerson ? {} : { signer: roleHolder },
      isPerson ? f.reviewer.ownerKey : f.roleKey,
    ),
  ).toMatchObject({ disposition: "rejected" });
  expect(f.released()).toBe(0);
  expect(await f.runtime.pendingNamedApprovalRequests()).toEqual([]);
  expect((await f.runtime.submitApproval(await f.ownerApproval())).disposition).toBe("accepted");
  expect(f.released()).toBe(1);
});

it("passes the outbound gate before a request is queued (CORE-OUT-12)", async () => {
  const f = await fixture();
  let from = f.trace.events().length;
  const [request] = await f.runtime.pendingNamedApprovalRequests();
  const events = f.trace.events().slice(from);
  const gate = events.filter(({ part }) => part === "outbound-gate");
  expect(gate.map(({ check, verdict, outcome }) => [check ?? outcome, verdict])).toEqual([
    ["mandate", "pass"],
    ["recipient", "pass"],
    ["disclosure", "not-applicable"],
    ["data-terms", "not-applicable"],
    ["limits-approval", "not-applicable"],
    ["evidence", "pass"],
    ["go", "pass"],
  ]);
  expect(events.filter(({ kind }) => kind === "message-out")).toMatchObject([
    { messageId: request!.messageId },
  ]);
  // The same request is not released a second time.
  from = f.trace.events().length;
  expect(await f.runtime.pendingNamedApprovalRequests()).toEqual([request]);
  expect(f.trace.events().slice(from)).toEqual([]);
});

it.each([
  ["is not back", false, 0],
  ["is back", true, 1],
])("queues no request until the record %s", async (_, back, count) => {
  let available = true;
  const f = await fixture({
    recordMirror: {
      flush: async () => available,
      recover: async () => {
        available = back;
      },
      maxWaitMs: 60_000,
    },
  });
  available = false;
  const from = f.trace.events().length;
  expect(await f.runtime.pendingNamedApprovalRequests()).toHaveLength(count);
  expect(Object.keys(f.runtime["state"].outbox)).toHaveLength(count);
  expect(
    f.trace
      .events()
      .slice(from)
      .filter(({ part, kind }) => part === "outbound-gate" && kind === "decision"),
  ).toMatchObject([back ? { outcome: "go" } : { outcome: "stop", reason: "record-unavailable" }]);
});

it("does not expose free text or action parameters when handing off the prompt", async () => {
  const f = await fixture();
  const [request] = await f.runtime.pendingNamedApprovalRequests();
  const { send } = await sendRequest(f.runtime, request!);
  const outbound = send.mock.calls[0]?.[0];
  expect(validateMessage(outbound?.message).ok).toBe(true);
  expect(outbound?.message.kind).toBe("invoke");
  expect(outbound?.message.body).toEqual({
    operation: { id: "urn:op:awp:named-approval", version: "0.1" },
    basis: { kind: "public" },
    input: { action: "use", actionDigest: f.pending.actionDigest, count: 1 },
  });
  expect(JSON.stringify(outbound)).not.toContain("private text from the core");
});

it("uses the current identity suite when handing off a named request", async () => {
  const f = await fixture({ webId: true });
  const [request] = await f.runtime.pendingNamedApprovalRequests();
  expect(request).toBeDefined();
  await f.profiles!.swapProfile(f.reviewer.identity.actor, await testKey("stale-route"));
  const { result, send } = await sendRequest(f.runtime, request!);
  expect(result.status).toBe("refused");
  expect(send).not.toHaveBeenCalled();
  expect(f.runtime.pendingApprovals()).toHaveLength(1);
  expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({
      type: "approval-handoff-held",
      detail: expect.stringContaining(person),
    }),
  );
});

it("holds and records an outbox request when the recipient route expires during lookup", async () => {
  const routeUntil = "2026-11-13T09:00:00.001Z";
  const f = await fixture({ webId: true, routeUntil });
  const [request] = await f.runtime.pendingNamedApprovalRequests();
  const recipient = f.profiles!.recipient.bind(f.profiles);
  vi.spyOn(f.profiles!, "recipient").mockImplementation(async (...args) => {
    const result = await recipient(...args);
    f.advance(routeUntil);
    return result;
  });

  const { result, send } = await sendRequest(f.runtime, request!);
  expect(result).toMatchObject({
    status: "refused",
    detail: `No current actor route to named approver: ${person}.`,
  });
  expect(send).not.toHaveBeenCalled();
  expect(f.runtime.pendingApprovals()).toHaveLength(1);
  expect(f.runtime.transmissions()).toContainEqual(
    expect.objectContaining({ messageId: request!.messageId, status: "not-sent" }),
  );
  expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({
      type: "approval-handoff-held",
      actionDigest: f.pending.actionDigest,
    }),
  );
});

it("asks a named person again when their role approval no longer qualifies", async () => {
  const roleUntil = "2026-11-13T09:00:00.001Z";
  const f = await fixture({
    peopleRule: { ...namedRule, people: [person, "urn:other"], roles: ["controller"], count: 2 },
    role: true,
    roleSigner: person,
    roleUntil,
  });
  const [first] = await f.runtime.pendingNamedApprovalRequests();
  expect((await sendRequest(f.runtime, first!)).result.status).toBe("sent");
  expect((await f.submit({}, f.roleKey)).disposition).toBe("pending-approval");
  expect(await f.runtime.pendingNamedApprovalRequests()).toEqual([]);
  f.advance(roleUntil);
  const [request] = await f.runtime.pendingNamedApprovalRequests();
  expect(request?.party).toBe(person);
  expect(request?.messageId).not.toBe(first?.messageId);
  expect((await sendRequest(f.runtime, request!)).result.status).toBe("sent");
  expect(
    (await f.submit({ id: "urn:approval:other", signer: "urn:other" }, f.other.actorKey))
      .disposition,
  ).toBe("pending-approval");
  expect((await f.submit({ id: "urn:approval:now-named" })).disposition).toBe("accepted");
  expect(f.released()).toBe(1);
});

it("can request a fresh answer after a previously requested approval expires", async () => {
  const validUntil = "2026-11-13T09:00:00.001Z";
  const f = await fixture({
    peopleRule: { ...namedRule, people: [person, "urn:other"], count: 2 },
  });
  const [first] = await f.runtime.pendingNamedApprovalRequests();
  expect((await sendRequest(f.runtime, first!)).result.status).toBe("sent");
  expect((await f.submit({ validUntil })).disposition).toBe("pending-approval");
  f.advance(validUntil);
  expect(
    (await f.submit({ id: "urn:approval:other", signer: "urn:other" }, f.other.actorKey))
      .disposition,
  ).toBe("pending-approval");
  const [request] = await f.runtime.pendingNamedApprovalRequests();
  expect(request?.party).toBe(person);
  expect(request?.messageId).not.toBe(first?.messageId);
  expect((await sendRequest(f.runtime, request!)).result.status).toBe("sent");
});

it("counts one person once across named and role signatures with different keys", async () => {
  const f = await fixture({
    peopleRule: { ...namedRule, people: [person, "urn:other"], roles: ["controller"], count: 2 },
    role: true,
    roleSigner: person,
  });
  expect(f.roleKey.kid).not.toBe(f.reviewer.actorKey.kid);
  expect((await f.submit({}, f.roleKey)).disposition).toBe("pending-approval");
  expect((await f.submit({ id: "urn:approval:also-named" })).disposition).toBe("pending-approval");
  expect(f.released()).toBe(0);
  expect(
    (await f.submit({ id: "urn:approval:other", signer: "urn:other" }, f.other.actorKey))
      .disposition,
  ).toBe("accepted");
  expect(f.released()).toBe(1);
});

it("refuses a replay after reopening the persisted runtime state", async () => {
  const f = await fixture();
  const signed = await f.sign();
  expect((await f.runtime.submitOrganisationApproval(signed)).disposition).toBe("accepted");
  const reopened = await f.open(MemoryStateStore.from(f.store.snapshot()));
  expect((await f.propose("urn:task:reopened", reopened)).pendingApproval).toBe(
    f.pending.actionDigest,
  );
  expect(await reopened.submitOrganisationApproval(signed)).toMatchObject({
    disposition: "rejected",
    reason: "approval-denied",
  });
  expect(f.released()).toBe(1);
});

it.each([
  "params",
  "adapter",
] as const)("refuses changed %s in a persisted effect plan", async (field) => {
  const f = await fixture();
  const snapshot = f.store.load();
  const hold = snapshot.pending[f.pending.actionDigest]!;
  const stored = snapshot.effects[`${conversation}:effect`]!;
  const changed =
    field === "params" ? { params: { language: "fr" } } : { adapter: "urn:adapter:other" };
  const continuation = hold.continuation as { plan: JsonObject };
  snapshot.pending[f.pending.actionDigest] = {
    ...hold,
    continuation: {
      ...continuation,
      plan:
        field === "params"
          ? { ...continuation.plan, params: { language: "fr" } }
          : { ...continuation.plan, adapter: "urn:adapter:other" },
    },
  };
  snapshot.effects[stored.key] = { ...stored, ...changed };
  const reopened = await f.open(MemoryStateStore.from(snapshot));
  expect(f.pending.intent.effectAdapter).toBe(adapter);
  expect(f.pending.actionDigest).toBe(digestOf(f.pending.intent));
  expect(await reopened.submitOrganisationApproval(await f.sign())).toMatchObject({
    disposition: "rejected",
    reason: "approval-mismatch",
  });
  expect(f.released()).toBe(0);
});

it("binds the adapter input separately when the gate holds support references", async () => {
  const support = ["urn:directory:role"];
  const f = await fixture({ support, role: true });
  const { parameters, effectParametersDigest } = f.pending.intent;
  const { support: heldSupport, ...adapterParams } = parameters;
  expect(heldSupport).toEqual(support);
  expect(effectParametersDigest).toBe(digestOf(adapterParams));
  const document = await writeDocument(ActionIntentNode.toNode(f.pending.intent));
  const read = await readDocument(JSON.stringify(document), "application/ld+json");
  expect(read.ok).toBe(true);
  if (!read.ok) throw new Error(read.reason);
  expect(new ActionIntentNode(read.root, read.dataset).toObject()).toEqual(f.pending.intent);

  expect((await f.submit()).disposition).toBe("accepted");
  expect(f.released()).toBe(1);
});

it("holds a local use for approval of its exact adapter arguments", async () => {
  const adapterInput = { language: "en", destination: "notes" };
  const f = await fixture({ rules: [permission], adapterInput });
  expect(f.pending.intent).toMatchObject({
    effectAdapter: adapter,
    effectParametersDigest: digestOf({ key: `${conversation}:effect`, params: adapterInput }),
  });
  expect(f.pending.actionDigest).toBe(digestOf(f.pending.intent));
  const approval = await f.ownerApproval();
  const snapshot = f.store.load();
  const hold = snapshot.pending[f.pending.actionDigest]!;
  const stored = snapshot.effects[`${conversation}:effect`]!;
  const continuation = hold.continuation as { plan: JsonObject };
  const changed = { ...adapterInput, destination: "other-notes" };
  snapshot.pending[hold.actionDigest] = {
    ...hold,
    continuation: { ...continuation, plan: { ...continuation.plan, params: changed } },
  };
  snapshot.effects[stored.key] = { ...stored, params: changed };
  const reopened = await f.open(MemoryStateStore.from(snapshot));
  expect(await reopened.submitApproval(approval)).toMatchObject({
    disposition: "rejected",
    reason: "approval-mismatch",
  });
  expect(f.released()).toBe(0);
  expect(await f.runtime.submitApproval(approval)).toMatchObject({ disposition: "accepted" });
  expect(f.released()).toBe(1);
});

const asked = (f: { trace: { events(): readonly TraceEvent[] } }) =>
  f.trace.events().flatMap(({ kind, chat }) => (kind === "ask-principal" && chat ? chat.text : []));

it("shows the principal the input that the tool gets, apart from the facts for the rules", async () => {
  const adapterInput = { destination: "notes", language: "en" };
  const f = await fixture({ rules: [permission], adapterInput });
  const [text, ...more] = asked(f);
  expect(more).toEqual([]);
  expect(text).toContain(`Parameters: ${JSON.stringify(adapterInput)}`);
  expect(text).toContain(`Key: "${conversation}:effect"`);
  expect(text).toContain(
    'For the rules only, not sent to the tool: {"text":"private text from the core"}',
  );
  await f.runtime.submitApproval(await f.ownerApproval());
  expect(f.executed()).toEqual([adapterInput]);
});

it("shows the key that the approval binds when the tool also gets every fact", async () => {
  const adapterInput = { destination: "notes", language: "en", text: "private text from the core" };
  const f = await fixture({ rules: [permission], adapterInput });
  expect(f.pending.intent.effectParametersDigest).toBe(
    digestOf({ key: `${conversation}:effect`, params: adapterInput }),
  );
  expect(asked(f)).toEqual([
    expect.stringContaining(
      `Parameters: ${JSON.stringify(adapterInput)} Key: "${conversation}:effect"`,
    ),
  ]);
});

it("leaves out a key that the approval does not bind", async () => {
  const f = await fixture({ rules: [permission], support: ["urn:directory:role"], role: true });
  expect(f.pending.intent.effectParametersDigest).toBeDefined();
  expect(asked(f)).toEqual([expect.not.stringContaining("Key: ")]);
});

it("shows text that only looks like a signed document as it is", async () => {
  const command = `eyJx.eyJy.${"a".repeat(80)}`;
  const f = await fixture({ rules: [permission], adapterInput: { language: "en", command } });
  expect(asked(f)).toEqual([expect.stringContaining(`"command":"${command}"`)]);
  expect(asked(f)[0]).not.toContain("signed document");
});

it("keeps the tool input and the facts out of what a named approver gets", async () => {
  const f = await fixture({ adapterInput: { language: "en", destination: "notes" } });
  const [request, ...more] = await f.runtime.pendingNamedApprovalRequests();
  expect(request).toBeDefined();
  expect(more).toEqual([]);
  expect(asked(f)).toHaveLength(1);
  for (const text of [...asked(f), JSON.stringify(request)]) {
    expect(text).not.toContain("private text from the core");
    expect(text).not.toContain("notes");
  }
});

it("shows the tool input when a person decides, a role approves or a recipient asks for more", async () => {
  const adapterInput = { destination: "notes", language: "en" };
  const input = `Parameters: ${JSON.stringify(adapterInput)} Key: `;
  const rulesOnly =
    'For the rules only, not sent to the tool: {"text":"private text from the core"}';
  const decided = await fixture({ personDecisions: [{ action: "use" }], adapterInput });
  expect(asked(decided)).toHaveLength(1);
  expect(asked(decided)[0]).toContain(`${input}"${conversation}:effect"`);
  expect(asked(decided)[0]).toContain(rulesOnly);

  const role = await fixture({
    role: true,
    peopleRule: { count: 1, roles: ["controller"], distinctFromRequester: true },
    adapterInput,
  });
  expect(asked(role)).toHaveLength(1);
  expect(asked(role)[0]).toContain(`${input}"${conversation}:effect"`);
  expect(asked(role)[0]).toContain(rulesOnly);

  const f = await fixture({ autonomousRules: [permission], rules: [], adapterInput });
  expect(asked(f)).toEqual([]);
  const snapshot = f.store.load();
  const next = "urn:task:next-note";
  snapshot.domain[`_challenge:${next}`] = {
    approval: "urn:approval:certified",
    label: "a certified approval",
  };
  const reopened = await f.open(MemoryStateStore.from(snapshot));
  await f.propose(next, reopened, adapterInput, next);
  expect(asked(f)).toHaveLength(1);
  expect(asked(f)[0]).toContain("a certified approval");
  expect(asked(f)[0]).toContain(`${input}"${next}:effect"`);
  expect(asked(f)[0]).toContain(rulesOnly);
  expect(f.released()).toBe(1);
});

it("shows the terms and the chosen slot in the question about a meeting", async () => {
  const asked: unknown[] = [];
  const { runtime, slot } = await meetingQuestion({
    agent: "bob",
    emit: (event) => {
      if (event.kind === "ask-principal") asked.push(event.chat?.text);
    },
  });
  const [pending] = runtime.pendingApprovals();
  // The approval binds the calendar action itself, so the action names no separate acceptance.
  expect(pending!.intent.parameters).not.toHaveProperty("acceptance");
  const question = runtime.approvalPrompt(pending!.actionDigest);
  expect(question).toContain("title = meeting");
  expect(question?.split("The choice:")[1]).toContain(slot);
  // A host that reads the question from the trace shows the same text.
  expect(asked).toEqual([question]);
});

it("shows the terms and the choice again while a second approval is missing", async () => {
  const asked: string[] = [];
  const { runtime, approve, slot } = await meetingQuestion(
    {
      agent: "bob",
      emit: (event) => {
        if (event.kind === "ask-principal") asked.push(event.chat?.text ?? "");
      },
    },
    2,
  );
  // The approval binds the offer that Bob's agent held, also when another one is open now.
  const { conversation } = runtime.pendingApprovals()[0]!;
  const state = runtime["state"].conversations[conversation]!;
  runtime["setDomain"]("_offer:urn:test:later", { title: "another" }, conversation);
  runtime["state"].conversations[conversation] = {
    ...state,
    openProposal: { ...state.openProposal!, id: "urn:test:later" },
  };
  expect((await approve()).disposition).toBe("pending-approval");
  expect(asked).toHaveLength(2);
  for (const text of asked) {
    expect(text).toContain("title = meeting");
    expect(text.split("The choice:")[1]).toContain(slot);
  }
  runtime.close();
});

it("refuses a calendar effect for a different offered slot than the one accepted", async () => {
  const cast = new Cast(() => new Date(at));
  const alice = { name: "alice", party: "https://alice.example/#me", actor: "urn:alice:agent" };
  const bob = { name: "bob", party: "https://bob.example/#me", actor: "urn:bob:agent" };
  await cast.add(alice, schedulingMandate([]), [SCHEDULE_OP.id]);
  await cast.add(bob, schedulingMandate([alice.party]), [SCHEDULE_OP.id]);
  cast.introduce("alice", "bob");
  const calendar = () =>
    new SyntheticCalendar({
      timeZone: "UTC",
      workingHours: { start: "09:00", end: "17:00", days: [5] },
      busy: [],
      holds: {},
    });
  const aliceCalendar = calendar();
  const bobCalendar = calendar();
  const terms = buildMeetingTerms({
    title: "meeting",
    calendar: aliceCalendar,
    durationMinutes: 30,
    window: { start: end, end: "2026-11-13T12:00:00.000Z" },
    now: at,
  });
  const alternate = terms.candidates[1]!;
  const handler = new SchedulingHandler(aliceCalendar);
  const planAgreement = handler.onAgreement.bind(handler);
  vi.spyOn(handler, "onAgreement").mockImplementation((context, agreement, role) => {
    const plan = planAgreement(context, agreement, role);
    return {
      ...plan,
      effects: plan.effects?.map((effect) => ({
        ...effect,
        params: { ...effect.params, ...alternate },
      })),
    };
  });
  const local = await cast.runtime("alice", [handler], [new CalendarHoldAdapter(aliceCalendar)]);
  const remote = await cast.runtime(
    "bob",
    [new SchedulingHandler(bobCalendar)],
    [new CalendarHoldAdapter(bobCalendar)],
  );
  const start = await local.runtime.startNegotiation({
    peer: { actor: bob.actor, party: bob.party },
    operation: SCHEDULE_OP,
    terms: terms as unknown as JsonObject,
    models: [MEETING_MODEL],
  });
  const bus = new DirectBus().register(local.runtime, remote.runtime).send(local.runtime, start);
  await bus.run();
  const [pending] = local.runtime.pendingApprovals();
  const approval = await cast.approval("alice", pending!.actionDigest, pending!.conversation);
  bus.send(local.runtime, await local.runtime.submitApproval(approval));
  await bus.run();
  expect(remote.runtime.effectStates()).toMatchObject([{ conclusion: "completed" }]);
  expect(local.runtime.effectStates()).toMatchObject([{ conclusion: "not-executed" }]);
  expect(aliceCalendar.data.holds).toEqual({});
});

it.each(["params", "adapter"] as const)("refuses changed %s on reconciliation", async (field) => {
  const f = await fixture({ uncertain: true });
  await f.submit();
  expect(f.released()).toBe(1);
  const snapshot = f.store.load();
  const saved = snapshot.effects[`${conversation}:effect`]!;
  expect(saved.status).toBe("attempting");
  snapshot.effects[saved.key] =
    field === "params"
      ? { ...saved, params: { language: "fr" } }
      : { ...saved, adapter: "urn:adapter:other" };
  const reopened = await f.open(MemoryStateStore.from(snapshot));
  await reopened.recover();
  expect(f.released()).toBe(1);
  expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({ type: "outcome", reason: "approval-mismatch" }),
  );
});

it("rechecks a consumed approval before an idempotent retry", async () => {
  const f = await fixture({ uncertain: true });
  await f.submit();
  expect(f.released()).toBe(1);
  await f.runtime.recover();
  expect(f.released()).toBe(1);
  expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({ type: "outcome", conclusion: "not-executed" }),
  );
});

it("uses the mandate in force after the final flush", async () => {
  const changeAt = "2026-11-13T09:00:00.001Z";
  let onFlush = () => {};
  const f = await fixture({
    rules: [
      {
        ...permission,
        approvals: namedRule,
        constraints: [{ leftOperand: "dateTime", operator: "lt", rightOperand: changeAt }],
      },
      {
        ...permission,
        id: "urn:rule:second-review",
        approvals: { ...namedRule, count: 2, people: [person, "urn:other"] },
        constraints: [{ leftOperand: "dateTime", operator: "gteq", rightOperand: changeAt }],
      },
    ],
    recordMirror: {
      async flush() {
        onFlush();
        return true;
      },
    },
  });
  let flushes = 0;
  onFlush = () => {
    if (++flushes === 2) f.advance(changeAt);
  };
  await f.submit();
  expect(flushes).toBe(2);
  expect(f.released()).toBe(0);
  expect(f.store.load().usedApprovals["urn:approval:note"]).toBeUndefined();
  expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({ type: "outcome", reason: "approval-denied" }),
  );
});

it("reevaluates an originally autonomous effect before retrying after the record flush", async () => {
  const changeAt = "2026-11-13T09:00:00.001Z";
  let onFlush = () => {};
  const f = await fixture({
    uncertain: true,
    autonomousRules: [
      {
        ...permission,
        id: "urn:rule:autonomous-before-review",
        constraints: [{ leftOperand: "dateTime", operator: "lt", rightOperand: changeAt }],
      },
    ],
    rules: [
      {
        ...permission,
        approvals: namedRule,
        constraints: [{ leftOperand: "dateTime", operator: "gteq", rightOperand: changeAt }],
      },
    ],
    recordMirror: {
      async flush() {
        onFlush();
        return true;
      },
    },
  });
  expect(f.released()).toBe(1);
  onFlush = () => f.advance(changeAt);
  await f.runtime.recover();
  expect(f.released()).toBe(1);
  expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({ type: "outcome", reason: "approval-denied" }),
  );
});

it.each([
  [1, true],
  [2, true],
  [1, false],
  [2, false],
])("checks a changed effect rule while saving attempt %s (later named: %s)", async (attempt, named) => {
  const changeAt = "2026-11-13T09:00:00.001Z";
  const later: MandateRule = {
    ...permission,
    id: "urn:rule:review-after-save",
    constraints: [{ leftOperand: "dateTime", operator: "gteq", rightOperand: changeAt }],
  };
  const f = await fixture({
    uncertain: attempt === 2,
    autonomousRules: [
      {
        ...permission,
        constraints: [{ leftOperand: "dateTime", operator: "lt", rightOperand: changeAt }],
      },
      ...(named ? [] : [later]),
    ],
    rules: named ? [{ ...later, approvals: namedRule }] : [],
  });
  const task = attempt === 1 ? "urn:task:effect-save" : conversation;
  const save = f.store.save.bind(f.store);
  let crossed = false;
  const saving = vi.spyOn(f.store, "save").mockImplementation((state) => {
    save(state);
    const effect = state.effects[`${task}:effect`];
    if (!crossed && effect?.status === "attempting" && effect.attempts === attempt) {
      crossed = true;
      f.advance(changeAt);
    }
  });
  try {
    if (attempt === 1) await f.propose(task);
    else await f.runtime.recover();
    expect(crossed).toBe(true);
    expect(f.released()).toBe(named ? 1 : 2);
    expect(f.runtime.effectStates()).toContainEqual(
      expect.objectContaining({
        key: `${task}:effect`,
        conclusion: named ? "not-executed" : attempt === 1 ? "completed" : "uncertain",
      }),
    );
    if (named)
      expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
        expect.objectContaining({ type: "outcome", reason: "approval-denied" }),
      );
  } finally {
    saving.mockRestore();
    f.runtime.close();
  }
});

it("counts only this attempt's used answers when a named rule takes over during a retry save", async () => {
  const autonomousAt = "2026-11-13T09:00:00.001Z";
  const reviewedAt = "2026-11-13T09:00:00.002Z";
  const f = await fixture({
    uncertain: true,
    autonomousRules: [
      {
        ...permission,
        constraints: [
          { leftOperand: "dateTime", operator: "gteq", rightOperand: autonomousAt },
          { leftOperand: "dateTime", operator: "lt", rightOperand: reviewedAt },
        ],
      },
    ],
    rules: [
      {
        ...permission,
        approvals: namedRule,
        constraints: [{ leftOperand: "dateTime", operator: "lt", rightOperand: autonomousAt }],
      },
      {
        ...permission,
        id: "urn:rule:review-retry",
        approvals: namedRule,
        constraints: [{ leftOperand: "dateTime", operator: "gteq", rightOperand: reviewedAt }],
      },
    ],
  });
  try {
    await f.submit();
    expect(f.released()).toBe(1);
    expect(f.store.load().usedApprovals).toMatchObject({ "urn:approval:note": true });
    f.advance(autonomousAt);
    const save = f.store.save.bind(f.store);
    let crossed = false;
    using _saving = vi.spyOn(f.store, "save").mockImplementation((state) => {
      save(state);
      const effect = state.effects[`${conversation}:effect`];
      if (!crossed && effect?.status === "attempting" && effect.attempts === 2) {
        crossed = true;
        f.advance(reviewedAt);
      }
    });
    await f.runtime.recover();
    expect(crossed).toBe(true);
    expect(f.released()).toBe(1);
    expect(f.runtime.effectStates()).toMatchObject([{ attempts: 2, conclusion: "not-executed" }]);
    expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
      expect.objectContaining({ type: "outcome", reason: "approval-denied" }),
    );
  } finally {
    f.runtime.close();
  }
});

it("stops an effect when the principal's approval becomes required during the attempt save", async () => {
  const changeAt = "2026-11-13T09:00:00.001Z";
  const f = await fixture({
    rules: [
      {
        ...permission,
        approvals: namedRule,
        constraints: [{ leftOperand: "dateTime", operator: "lt", rightOperand: changeAt }],
      },
      {
        ...permission,
        id: "urn:rule:principal-after-save",
        constraints: [{ leftOperand: "dateTime", operator: "gteq", rightOperand: changeAt }],
      },
    ],
  });
  const save = f.store.save.bind(f.store);
  let crossed = false;
  try {
    using _saving = vi.spyOn(f.store, "save").mockImplementation((state) => {
      save(state);
      if (state.effects[`${conversation}:effect`]?.status === "attempting") {
        crossed = true;
        f.advance(changeAt);
      }
    });
    await f.submit();
    expect(crossed).toBe(true);
    expect(f.released()).toBe(0);
  } finally {
    f.runtime.close();
  }
});

it("counts a current quorum when a surplus approval expires during the final flush", async () => {
  const expiresAt = "2026-11-13T09:00:00.000000500Z";
  let onFlush = () => {};
  const f = await fixture({
    peopleRule: { ...namedRule, count: 2, people: [person, "urn:other"] },
    recordMirror: {
      async flush() {
        onFlush();
        return true;
      },
    },
  });
  expect((await f.submit({ validUntil: expiresAt })).disposition).toBe("pending-approval");
  expect((await f.submit({ id: "urn:approval:current" })).disposition).toBe("pending-approval");
  let flushes = 0;
  onFlush = () => {
    if (++flushes === 2) f.advance("2026-11-13T09:00:00.001Z");
  };
  expect(
    (await f.submit({ id: "urn:approval:other", signer: "urn:other" }, f.other.actorKey))
      .disposition,
  ).toBe("accepted");
  expect(flushes).toBe(2);
  expect(f.released()).toBe(1);
  // The record names the two that counted, and the rule they answer (CORE-R-2).
  const rows = f.ledger.entries().map(({ record }) => record);
  const asked = required(rows.find(({ type }) => type === "approval-requested"));
  expect(asked.rule).toEqual(expect.any(String));
  const { rule, appliedRule, appliedRuleId } = asked;
  const used = rows.filter(({ type }) => type === "approval-consumed");
  expect(used.map(({ id }) => id)).toEqual(["urn:approval:current", "urn:approval:other"]);
  for (const row of used)
    expect({
      rule: row.rule,
      appliedRule: row.appliedRule,
      appliedRuleId: row.appliedRuleId,
    }).toEqual({ rule, appliedRule, appliedRuleId });
});

it("spends one approval for each person that a quorum counted", async () => {
  const f = await fixture({
    peopleRule: { ...namedRule, count: 2, people: [person, "urn:other"] },
  });
  expect((await f.submit({ id: "urn:approval:first" })).disposition).toBe("pending-approval");
  expect((await f.submit({ id: "urn:approval:second" })).disposition).toBe("pending-approval");
  const last = await f.submit({ id: "urn:approval:other", signer: "urn:other" }, f.other.actorKey);
  expect(last.disposition).toBe("accepted");
  expect(f.released()).toBe(1);
  const used = f.ledger.entries().filter(({ record }) => record.type === "approval-consumed");
  expect(used.map(({ record }) => record.id)).toEqual(["urn:approval:first", "urn:approval:other"]);
  const saved = f.store.load().usedApprovals;
  expect(Object.keys(saved).sort()).toEqual(["urn:approval:first", "urn:approval:other"]);
});

it.each([
  "autonomous",
  "another rule",
] as const)("spends what the last check counted, and names its rule: %s", async (then) => {
  const changeAt = "2026-11-13T09:00:00.001Z";
  const until = (operator: "lt" | "gteq") => [
    { leftOperand: "dateTime" as const, operator, rightOperand: changeAt },
  ];
  const later = { ...permission, id: "urn:rule:later", constraints: until("gteq") };
  let onFlush = () => {};
  const f = await fixture({
    rules: [
      { ...permission, id: "urn:rule:first", approvals: namedRule, constraints: until("lt") },
      ...(then === "autonomous" ? [] : [{ ...later, approvals: namedRule }]),
    ],
    autonomousRules: then === "autonomous" ? [later] : [],
    recordMirror: {
      async flush() {
        onFlush();
        return true;
      },
    },
  });
  let flushes = 0;
  onFlush = () => {
    if (++flushes === 2) f.advance(changeAt);
  };
  await f.submit();
  expect(flushes).toBeGreaterThanOrEqual(2);
  expect(f.released()).toBe(1);
  const used = f.ledger
    .entries()
    .map(({ record }) => record)
    .filter(({ type }) => type === "approval-consumed");
  if (then === "autonomous") {
    expect(used).toEqual([]);
    expect(f.store.load().usedApprovals).toEqual({});
  } else
    expect(used).toEqual([
      expect.objectContaining({ id: "urn:approval:note", appliedRule: "urn:rule:later" }),
    ]);
});

it("spends no more approvals than the last rule asks for", async () => {
  const changeAt = "2026-11-13T09:00:00.001Z";
  const until = (operator: "lt" | "gteq") => [
    { leftOperand: "dateTime" as const, operator, rightOperand: changeAt },
  ];
  const either = { ...namedRule, people: [person, "urn:other"] };
  let onFlush = () => {};
  const f = await fixture({
    rules: [
      { ...permission, approvals: { ...either, count: 2 }, constraints: until("lt") },
      { ...permission, id: "urn:rule:one", approvals: either, constraints: until("gteq") },
    ],
    recordMirror: {
      async flush() {
        onFlush();
        return true;
      },
    },
  });
  expect((await f.submit()).disposition).toBe("pending-approval");
  let flushes = 0;
  onFlush = () => {
    if (++flushes === 2) f.advance(changeAt);
  };
  await f.submit({ id: "urn:approval:other", signer: "urn:other" }, f.other.actorKey);
  expect(f.released()).toBe(1);
  expect(f.store.load().usedApprovals).toEqual({ "urn:approval:note": true });
});

it("binds, spends and audits only the approvals that a message rests on", async () => {
  const f = await fixture({
    invoke: true,
    peopleRule: { ...namedRule, count: 2, people: [person, "urn:other"] },
  });
  const { recipient } = f.pending.intent;
  expect(recipient).toBe("urn:other");
  await f.submit({ id: "urn:approval:first" });
  await f.submit({ id: "urn:approval:second" });
  const last = await f.submit({ id: "urn:approval:other", signer: "urn:other" }, f.other.actorKey);
  expect(last.outbound.map(({ kind }) => kind)).toEqual(["invoke"]);
  const counted = ["urn:approval:first", "urn:approval:other"];
  const rows = f.ledger.entries().map(({ record }) => record);
  const binding = required(rows.find(({ type }) => type === "approval-message-binding"));
  expect(binding.approvalBinding).toMatchObject({
    approval: counted[0],
    approvals: counted,
    links: counted.map((id) => ({ id })),
  });
  expect(rows.flatMap((r) => (r.type === "approval-consumed" ? [r.id] : []))).toEqual(counted);
  expect(Object.keys(f.store.load().usedApprovals)).toEqual(counted);
  expect(await f.runtime.auditRecord()).toMatchObject({ judged: 1, inside: 1, outside: [] });
  f.runtime.close();
  const restored = await f.open(MemoryStateStore.from(f.store.snapshot()));
  expect(await restored.auditRecord()).toMatchObject({ judged: 1, inside: 1, outside: [] });
  restored.close();
});

const noteIntent = (f: Awaited<ReturnType<typeof fixture>>): ActionIntent =>
  f.pending?.intent ?? {
    action: "use",
    operation,
    target: operation,
    recipient: f.other.identity.party,
    conversation,
    parameters: {},
  };

function sendNote(
  f: Awaited<ReturnType<typeof fixture>>,
  evidence: EvidenceItem[],
  runtime = f.runtime,
) {
  const ref = "urn:msg:note-request";
  return runtime.sendMessage(conversation, {
    kind: "deliver",
    body: {
      ref,
      basis: { kind: "invocation", invocation: ref },
      operation: { id: operation, version: "0.1" },
      output: {},
    },
    intent: noteIntent(f),
    evidence,
  });
}

it.each([
  "expired",
  "current",
  "current after restart",
])("checks message evidence when an earlier answer is %s", async (status) => {
  const other = "urn:other";
  const f = await fixture({
    reply: true,
    manualReply: true,
    peopleRule: { ...namedRule, count: 2, people: [person, other] },
  });
  let runtime = f.runtime;
  try {
    const first = await sendNote(f, [
      { role: "representation", format: "jws-compact", value: f.publisher.representationJws },
    ]);
    const { actionDigest } = required(first.pendingApproval);
    const expiresAt = "2026-11-13T09:01:00.000Z";
    expect((await f.submit({ actionDigest, validUntil: expiresAt })).disposition).toBe(
      "pending-approval",
    );
    if (status === "expired") f.advance(expiresAt);
    const evidence: EvidenceItem[] = [
      { role: "authorisation", format: "jws-compact", value: required(f.publisher.mandateJws) },
    ];
    const held = await sendNote(f, evidence);
    expect(held.pendingApproval?.actionDigest).toBe(actionDigest);
    if (status === "current after restart") {
      runtime.close();
      runtime = await f.open(MemoryStateStore.from(f.store.snapshot()));
    }
    const otherId = "urn:approval:other";
    const second = await runtime.submitOrganisationApproval(
      await f.sign({ actionDigest, id: otherId, signer: other }, f.other.actorKey),
    );
    expect(second.disposition).toBe("pending-approval");
    expect(second.outbound).toHaveLength(0);
    expect(runtime.pendingApprovals()).toMatchObject([{ actionDigest }]);
    const questions = await runtime.pendingNamedApprovalRequests();
    expect(questions.map(({ party }) => party)).toEqual([person]);
    const { result: askedAgain } = await sendRequest(runtime, required(questions[0]));
    expect(askedAgain.status).toBe("sent");

    const fresh = "urn:approval:fresh";
    using ready = vi.spyOn(runtime["outbound"], "ensureRecord");
    const result = await runtime.submitOrganisationApproval(
      await f.sign({ actionDigest, id: fresh }),
    );
    // The wait for the record ends with the answers that count, and with no other one.
    expect(ready.mock.calls.flatMap(([, ends]) => ends)).toContain(end);
    expect(ready.mock.calls.flatMap(([, ends]) => ends)).not.toContain(expiresAt);
    expect(result).toMatchObject({ disposition: "accepted", outbound: [{ kind: "deliver" }] });
    expect(result.outbound[0]?.message.evidence).toContainEqual(evidence[0]);
    expect(runtime["state"].usedApprovals).toEqual({ [otherId]: true, [fresh]: true });
    expect(runtime["state"].refusedApprovals ?? {}).toEqual({});
  } finally {
    runtime.close();
  }
});

it("asks a fresh quorum after the prepared delivery differs from all saved answers", async () => {
  const other = "urn:other";
  const f = await fixture({
    reply: true,
    peopleRule: { ...namedRule, count: 2, people: [person, other] },
  });
  const answer = (id: string) => f.submit({ id: `urn:approval:${id}` });
  const otherAnswer = (id: string) =>
    f.submit({ id: `urn:approval:${id}`, signer: other }, f.other.actorKey);
  const evidence: EvidenceItem = {
    role: "representation",
    format: "jws-compact",
    value: f.publisher.representationJws,
  };
  try {
    expect((await answer("first")).disposition).toBe("pending-approval");
    expect((await answer("surplus")).disposition).toBe("pending-approval");
    const toNode = MessageNode.toNode;
    {
      using _prepared = vi
        .spyOn(MessageNode, "toNode")
        .mockImplementation((message, ...args) =>
          toNode(
            message.kind === "deliver"
              ? { ...message, evidence: [...(message.evidence ?? []), evidence] }
              : message,
            ...args,
          ),
        );
      expect(await otherAnswer("other")).toMatchObject({
        disposition: "rejected",
        reason: "approval-mismatch",
        outbound: [],
      });
    }
    expect(await sendNote(f, [evidence])).toMatchObject({
      disposition: "pending-approval",
      outbound: [],
    });
    expect(await answer("fresh")).toMatchObject({ disposition: "pending-approval", outbound: [] });
    const released = await otherAnswer("fresh-other");
    expect(released).toMatchObject({ disposition: "accepted", outbound: [{ kind: "deliver" }] });
    expect(released.outbound[0]?.message.evidence).toContainEqual(evidence);
    expect(f.store.load().usedApprovals).toEqual({
      "urn:approval:fresh": true,
      "urn:approval:fresh-other": true,
    });
  } finally {
    f.runtime.close();
  }
});

it("keeps a released delivery sendable after a same-action delivery fails its evidence check", async () => {
  const other = "urn:other";
  const quorum = { ...permission, approvals: { ...namedRule, count: 2, people: [person, other] } };
  const f = await fixture({ reply: true, rules: [quorum], trackHandOff: true });
  try {
    expect((await f.submit()).disposition).toBe("pending-approval");
    expect((await f.submit({ id: "urn:approval:spare" })).disposition).toBe("pending-approval");
    const released = await f.submit({ id: "urn:approval:other", signer: other }, f.other.actorKey);
    const original = required(released.outbound[0]);
    expect(original.kind).toBe("deliver");
    expect(f.store.load().usedApprovals).toEqual({
      "urn:approval:note": true,
      "urn:approval:other": true,
    });

    // The spare answer lets a second document reach the evidence comparison.
    await f.reload(2, [{ ...permission, approvals: namedRule }]);
    const toNode = MessageNode.toNode;
    {
      using _prepared = vi.spyOn(MessageNode, "toNode").mockImplementation((message, ...args) =>
        toNode(
          message.kind === "deliver"
            ? {
                ...message,
                evidence: [
                  ...(message.evidence ?? []),
                  {
                    role: "representation",
                    format: "jws-compact",
                    value: f.publisher.representationJws,
                  },
                ],
              }
            : message,
          ...args,
        ),
      );
      expect(await sendNote(f, [])).toMatchObject({
        disposition: "rejected",
        reason: "approval-mismatch",
        outbound: [],
      });
    }
    await f.reload(3, [quorum]);
    const provider = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "original" }));
    const result = await f.runtime.transmit(
      {
        messageId: original.id,
        binding: "test",
        externalId: original.id,
        wireDigest: wireDigest(original.wire),
      },
      {
        send: async (_, lastCheck) => {
          lastCheck();
          return provider();
        },
      },
    );
    expect(result).toMatchObject({ status: "sent" });
    expect(provider).toHaveBeenCalledTimes(1);
    expect(f.store.load().refusedApprovals ?? {}).toEqual({});
  } finally {
    f.runtime.close();
  }
});

it("releases changed evidence after an expired named answer and a move to autonomy", async () => {
  const f = await fixture({
    reply: true,
    manualReply: true,
    peopleRule: { ...namedRule, count: 2, people: [person, "urn:other"] },
  });
  try {
    const evidence: EvidenceItem = {
      role: "representation",
      format: "jws-compact",
      value: f.publisher.representationJws,
    };
    const first = await sendNote(f, [evidence]);
    expect(first).toMatchObject({ disposition: "pending-approval", outbound: [] });
    const actionDigest = required(first.pendingApproval).actionDigest;
    const expiresAt = "2026-11-13T09:01:00.000Z";
    expect(await f.submit({ actionDigest, validUntil: expiresAt })).toMatchObject({
      disposition: "pending-approval",
      outbound: [],
    });
    f.advance(expiresAt);
    await f.reload(2, [], [permission]);
    const replacement = {
      role: "authorisation" as const,
      format: "jws-compact",
      value: required(f.publisher.mandateJws),
    };
    const result = await sendNote(f, [replacement]);
    expect(result.outbound).toMatchObject([{ kind: "deliver" }]);
    expect(result.outbound[0]?.message.evidence).toContainEqual(replacement);
    expect(f.store.load().usedApprovals).toEqual({});
  } finally {
    f.runtime.close();
  }
});

it.each([
  ["changed", false],
  ["unchanged", true],
] as const)("checks %s evidence against a named answer that counts only after the owner is asked", async (_, sameEvidence) => {
  const other = "urn:other";
  const paper = "urn:test:owner-paper";
  const ownerRule = {
    ...permission,
    id: "urn:rule:owner-paper",
    action: "distribute",
    target: paper,
  } satisfies MandateRule;
  const named = (people: string[], count = 1) => ({
    ...permission,
    approvals: { ...namedRule, people, count },
  });
  const f = await fixture({ reply: true, rules: [named([person, other], 2), ownerRule] });
  try {
    const evidence: EvidenceItem[] = [
      {
        role: "membership",
        format: "jws-compact",
        value: await signStatement(f.publisher.ownerKey, "awp-statement+jws", {
          id: paper,
          issuer: org,
          subject: org,
        }),
      },
    ];
    const first = await sendNote(f, evidence);
    expect(first.pendingApproval?.actionDigest).toBe(f.pending.actionDigest);
    expect(await f.submit()).toMatchObject({ disposition: "pending-approval", outbound: [] });

    await f.reload(2, [named([other]), ownerRule]);
    const updated: EvidenceItem[] = sameEvidence
      ? evidence
      : [
          ...evidence,
          {
            role: "representation",
            format: "jws-compact",
            value: f.publisher.representationJws,
          },
        ];
    const second = await sendNote(f, updated);
    expect(second.pendingApproval?.actionDigest).toBe(f.pending.actionDigest);
    const held = await f.submit({ id: "urn:approval:other", signer: other }, f.other.actorKey);
    expect(held).toMatchObject({ disposition: "pending-approval", outbound: [] });
    const ownerQuestion = required(f.runtime.pendingApprovals()[0]);
    expect(ownerQuestion.actionDigest).not.toBe(f.pending.actionDigest);
    expect(ownerQuestion.intent.parameters.messageDigest).toEqual(expect.any(String));

    await f.reload(3, [named([person]), ownerRule]);
    const result = await f.runtime.submitApproval(await f.ownerApproval(ownerQuestion));
    if (sameEvidence) {
      expect(result).toMatchObject({ disposition: "accepted", outbound: [{ kind: "deliver" }] });
      const used = f.store.load().usedApprovals;
      expect(used).toHaveProperty("urn:approval:note", true);
      expect(used).not.toHaveProperty("urn:approval:other");
    } else {
      expect(result.reason).toBe("approval-mismatch");
      expect(result.disposition).toBe("rejected");
      expect(result.outbound).toHaveLength(0);
      expect(Object.values(f.store.load().outbox).map(({ kind }) => kind)).not.toContain("deliver");

      const retried = await sendNote(f, updated);
      expect(retried).toMatchObject({
        disposition: "pending-approval",
        pendingApproval: { actionDigest: f.pending.actionDigest },
        outbound: [],
      });
      expect(f.store.load().usedApprovals).toEqual({});
      expect(f.store.load().refusedApprovals ?? {}).toEqual({});
    }
  } finally {
    f.runtime.close();
  }
});

it.each([
  "WebID",
  "organisation",
  "role",
  "person",
] as const)("audits an effect that a %s approved", async (kind) => {
  const f = await fixture({
    webId: kind === "WebID",
    organization: kind === "organisation",
    ...(kind === "role"
      ? { role: true, peopleRule: { ...namedRule, people: undefined, roles: ["controller"] } }
      : {}),
  });
  await (kind === "role" ? f.submit({ signer: roleHolder }, f.roleKey) : f.submit());
  expect(f.released()).toBe(1);
  expect(await f.runtime.auditRecord()).toMatchObject({ judged: 1, inside: 1, outside: [] });
});

it.each([
  "autonomous",
  "another rule",
] as const)("lets a message rest on its last check: %s", async (then) => {
  const changeAt = "2026-11-13T09:00:00.001Z";
  const until = (operator: "lt" | "gteq") => [
    { leftOperand: "dateTime" as const, operator, rightOperand: changeAt },
  ];
  const later = { ...permission, id: "urn:rule:later", constraints: until("gteq") };
  let onFlush = () => {};
  const f = await fixture({
    invoke: true,
    rules: [
      { ...permission, id: "urn:rule:first", approvals: namedRule, constraints: until("lt") },
      ...(then === "autonomous" ? [] : [{ ...later, approvals: namedRule }]),
    ],
    autonomousRules: then === "autonomous" ? [later] : [],
    recordMirror: {
      async flush() {
        onFlush();
        return true;
      },
    },
  });
  let flushes = 0;
  onFlush = () => {
    if (++flushes === 2) f.advance(changeAt);
  };
  const sent = await f.submit();
  expect(flushes).toBeGreaterThanOrEqual(2);
  expect(sent.outbound.map(({ kind }) => kind)).toEqual(["invoke"]);
  const entries = f.ledger.entries();
  const out = required(entries.find(({ record }) => record.type === "message-out")).record;
  const decision = required(entries.find(({ seq }) => seq === out.releaseDecision)).record;
  expect(decision).toMatchObject({ type: "authorisation-decision", matchedRule: "urn:rule:later" });
  const used = entries.flatMap(({ record }) => (record.type === "approval-consumed" ? record : []));
  const binding = entries.find(({ record }) => record.type === "approval-message-binding");
  if (then === "autonomous") {
    expect(used).toEqual([]);
    expect(f.store.load().usedApprovals).toEqual({});
    expect(binding).toBeUndefined();
  } else {
    expect(used).toEqual([
      expect.objectContaining({ id: "urn:approval:note", appliedRule: "urn:rule:later" }),
    ]);
    expect(binding).toBeDefined();
  }
  expect(await f.runtime.auditRecord()).toMatchObject({ judged: 1, inside: 1, outside: [] });
});

it("checks the counted answers against the rule that takes over during the effect attempt save", async () => {
  const changeAt = "2026-11-13T09:00:00.001Z";
  const time = (operator: "lt" | "gteq") => [
    { leftOperand: "dateTime" as const, operator, rightOperand: changeAt },
  ];
  for (const [approver, releases] of [
    ["urn:other", 1],
    ["urn:third", 0],
  ] as const) {
    const f = await fixture({
      rules: [
        {
          ...permission,
          approvals: { ...namedRule, people: [person, "urn:other"], count: 2 },
          constraints: time("lt"),
        },
        {
          ...permission,
          id: "urn:rule:later",
          approvals: { ...namedRule, people: [approver] },
          constraints: time("gteq"),
        },
      ],
    });
    const save = f.store.save.bind(f.store);
    let crossed = false;
    using _saving = vi.spyOn(f.store, "save").mockImplementation((state) => {
      save(state);
      if (!crossed && state.effects[`${conversation}:effect`]?.status === "attempting") {
        crossed = true;
        f.advance(changeAt);
      }
    });
    try {
      expect((await f.submit()).disposition).toBe("pending-approval");
      expect(crossed).toBe(false);
      await f.submit({ id: "urn:approval:other", signer: "urn:other" }, f.other.actorKey);
      expect(crossed).toBe(true);
      expect(f.released(), `Releases when ${approver} is required`).toBe(releases);
      expect(f.runtime.effectStates()).toMatchObject([
        { attempts: 1, conclusion: releases ? "completed" : "not-executed" },
      ]);
    } finally {
      f.runtime.close();
    }
  }
});

it("stops an effect when an answer it counted ends while the attempt is saved", async () => {
  const f = await fixture({
    peopleRule: { ...namedRule, count: 2, people: [person, "urn:other"] },
  });
  const soon = "2026-11-13T09:00:00.001Z";
  await f.submit({ id: "urn:approval:short", validUntil: soon });
  await f.submit({ id: "urn:approval:long" });
  const save = f.store.save.bind(f.store);
  const saving = vi.spyOn(f.store, "save").mockImplementation((state) => {
    save(state);
    if (Object.values(state.effects).some(({ status }) => status === "attempting")) f.advance(soon);
  });
  await f.submit({ id: "urn:approval:other", signer: "urn:other" }, f.other.actorKey);
  saving.mockRestore();
  // The other answer of the same person was not counted, so it does not let the effect run.
  expect(f.released()).toBe(0);
  const rows = f.ledger.entries().map(({ record }) => record);
  expect(rows).toContainEqual(
    expect.objectContaining({
      type: "outcome",
      conclusion: "not-executed",
      reason: "approval-denied",
    }),
  );
  expect(f.store.load().usedApprovals["urn:approval:long"]).toBeUndefined();
});

it("sends a queued message while another answer of the same person still holds", async () => {
  const f = await fixture({
    invoke: true,
    trackHandOff: true,
    peopleRule: { ...namedRule, count: 2, people: [person, "urn:other"] },
  });
  const soon = "2026-11-13T09:00:01.000Z";
  await f.submit({ id: "urn:approval:short", validUntil: soon });
  await f.submit({ id: "urn:approval:long" });
  const last = await f.submit({ id: "urn:approval:other", signer: "urn:other" }, f.other.actorKey);
  const out = required(last.outbound[0]);
  expect(Object.keys(f.store.load().usedApprovals)).toContain("urn:approval:short");
  const save = f.store.save.bind(f.store);
  const saving = vi.spyOn(f.store, "save").mockImplementation((state) => {
    save(state);
    if (state.transmissions[out.id]?.status === "attempting") f.advance(soon);
  });
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "queued" }));
  const wire = wireDigest(out.wire);
  const attempt = { messageId: out.id, binding: "test", externalId: "queued", wireDigest: wire };
  expect(await f.runtime.transmit(attempt, { send })).toMatchObject({ status: "sent" });
  saving.mockRestore();
  expect(send).toHaveBeenCalledTimes(1);
});

it("refuses a late answer for good without recording it as used", async () => {
  const f = await fixture({ invoke: true, recordPolicy: { period: "P30D" } });
  // The last check before the release fails, so nothing leaves the agent.
  const last = vi
    .spyOn(f.runtime as unknown as { stillPermitted(): boolean }, "stillPermitted")
    .mockReturnValue(false);
  expect(await f.submit()).toMatchObject({ outbound: [] });
  expect(last).toHaveBeenCalled();
  last.mockRestore();
  expect(f.store.load().pending).toEqual({});
  const late = async (runtime: typeof f.runtime) => {
    expect(await runtime.submitOrganisationApproval(await f.sign())).toMatchObject({
      disposition: "rejected",
      reason: "approval-denied",
      outbound: [],
    });
    expect(f.store.load().usedApprovals).toEqual({});
  };
  await late(f.runtime);
  await late(f.runtime);
  f.runtime.close();
  const reopened = await f.open();
  await late(reopened);
  const rows = f.ledger.entries().map(({ record }) => record);
  expect(rows.filter(({ type }) => type === "approval-refused")).toHaveLength(1);
  expect(rows.filter(({ type }) => type === "approval-consumed")).toEqual([]);
  // The same action asked again does not find the refused answer.
  // Nor does the check of a release that may count an answer it already used.
  for (const allowUsed of [false, true]) {
    const again = reopened["designatedApprovals"](f.pending.intent, namedRule, at, { allowUsed });
    expect(again, String(allowUsed)).toMatchObject({ state: "missing", valid: [] });
  }
});

it("audits named answers as of the release", async () => {
  const f = await fixture({
    role: true,
    peopleRule: { ...namedRule, people: undefined, roles: ["controller"] },
  });
  await f.submit({ signer: roleHolder }, f.roleKey);
  const rule = { ...namedRule, people: undefined, roles: ["controller"] };
  const entries = f.ledger
    .entries()
    .filter(({ record }) => record.type === "organisation-approval");
  const audit = (change: Partial<typeof rule> = {}, when = at) =>
    f.runtime["auditDesignated"](entries, {
      action: f.pending.intent,
      at: when,
      rule: { ...rule, ...change },
    });
  expect(await audit()).toEqual(["urn:approval:note"]);
  // An answer that had ended, or whose signer had another role, is known not to count.
  expect(await audit({}, end)).toEqual([]);
  expect(await audit({ roles: ["treasurer"] })).toEqual([]);
  // The withdrawal of a role is kept without its time, so the audit cannot say.
  const facts = f.runtime["gateMemory"].context(conversation);
  const role = required(facts.find(({ claimType }) => claimType === "organization.role"));
  vi.spyOn(f.runtime["gateMemory"], "context").mockReturnValue([
    ...facts,
    { ...role, statement: { ...role.statement, status: "withdrawn" } },
  ] as typeof facts);
  expect(await audit()).toBeUndefined();
});

it("does not execute or consume an approval that expires during the final record flush", async () => {
  let onFlush = () => {};
  const f = await fixture({
    recordMirror: {
      async flush() {
        onFlush();
        return true;
      },
    },
  });
  let flushes = 0;
  onFlush = () => {
    if (++flushes === 2) f.advance(end);
  };
  await f.submit();
  expect(flushes).toBe(2);
  expect(f.released()).toBe(0);
  expect(f.store.load().usedApprovals["urn:approval:note"]).toBeUndefined();
  expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({ type: "outcome", reason: "approval-denied" }),
  );
});

it.each([
  "owner",
  "named",
  "WebID",
  "organisation",
] as const)("concludes the saved attempt when a %s approval ends in the save", async (approver) => {
  const f = await fixture({
    ...(approver === "owner" ? { rules: [permission] } : {}),
    webId: approver === "WebID",
    organization: approver === "organisation",
  });
  const approve = async () =>
    approver === "owner" ? f.runtime.submitApproval(await f.ownerApproval()) : f.submit();
  const runtime = f.runtime;
  const before = f.store.load();
  const key = `${conversation}:effect`;
  const previous = required(before.effects[key]);
  const save = f.store.save.bind(f.store);
  let crossed = false;
  const saving = vi.spyOn(f.store, "save").mockImplementation((state) => {
    save(state);
    if (!crossed && state.effects[key]?.attempts === previous.attempts + 1) {
      crossed = true;
      f.advance(end);
    }
  });
  try {
    await approve();
    expect(crossed).toBe(true);
    expect(f.released()).toBe(0);
    const after = f.store.load();
    expect(after.effects[key]).toMatchObject({
      status: "concluded",
      conclusion: "not-executed",
      attempts: previous.attempts + 1,
    });
    expect(after.taskBudgets?.["task:" + conversation]?.actions).toHaveLength(1);
    expect(Object.values(after.usedApprovals)).toEqual([true]);
    const rows = f.ledger.entries().map(({ record }) => record);
    const go = rows.findLastIndex((r) => r.type === "gate-decision" && r.effectRelease);
    expect(rows.slice(go + 1)).toContainEqual(
      expect.objectContaining({
        type: "outcome",
        actionDigest: previous.intentDigest,
        activity: previous.activity,
        conclusion: "not-executed",
        reason: "approval-denied",
      }),
    );
    saving.mockRestore();
    runtime.close();
    const restored = await f.open();
    await restored.recover();
    expect(f.released()).toBe(0);
    expect(f.store.load().effects[key]).toEqual(after.effects[key]);
    expect(f.store.load().usedApprovals).toEqual(after.usedApprovals);
    restored.close();
  } finally {
    saving.mockRestore();
    runtime.close();
  }
});

it.each([
  "owner",
  "named",
  "none",
] as const)("executes once after the attempting save with %s approval", async (approver) => {
  const f = await fixture({
    ...(approver === "owner" ? { rules: [permission] } : {}),
    ...(approver === "none" ? { autonomousRules: [permission], rules: [] } : {}),
  });
  const save = f.store.save.bind(f.store);
  const saving = vi.spyOn(f.store, "save").mockImplementation((state) => {
    save(state);
    if (state.effects[`${conversation}:effect`]?.status === "attempting")
      f.advance("2026-11-13T09:00:00.999Z");
  });
  try {
    if (approver === "owner") await f.runtime.submitApproval(await f.ownerApproval());
    else if (approver === "named") await f.submit();
    await f.runtime.recover();
    expect(f.released()).toBe(1);
    expect(f.runtime.effectStates()).toMatchObject([{ conclusion: "completed", attempts: 1 }]);
  } finally {
    saving.mockRestore();
    f.runtime.close();
  }
});

it("keeps an uncertain effect uncertain after its approval ends", async () => {
  const f = await fixture({ uncertain: true, reconcileUncertain: true });
  await f.submit();
  f.advance(end);
  await f.runtime.recover();
  expect(f.released()).toBe(1);
  expect(f.runtime.effectStates()).toMatchObject([
    { status: "attempting", conclusion: "uncertain", attempts: 1 },
  ]);
  expect(f.ledger.entries().map(({ record }) => record)).not.toContainEqual(
    expect.objectContaining({ type: "outcome", conclusion: "not-executed" }),
  );
  f.runtime.close();
});

it.each([
  false,
  true,
])("obeys a verified principal stop arriving in the attempting save (retry: %s)", async (retry) => {
  const f = await fixture({
    uncertain: retry,
    ...(retry ? { autonomousRules: [permission], rules: [] } : {}),
  });
  const runtime = f.runtime;
  const before = f.store.load();
  const key = `${conversation}:effect`;
  const save = f.store.save.bind(f.store);
  const saving = vi.spyOn(f.store, "save").mockImplementation((state) => {
    save(state);
    if (state.effects[key]?.attempts === required(before.effects[key]).attempts + 1) {
      const stopped = runtime as unknown as { state: typeof state };
      stopped.state.principalControl = { sequence: 1, stopped: true, stoppedAt: at };
    }
  });
  try {
    if (retry) await runtime.recover();
    else await f.submit();
    expect(f.released()).toBe(retry ? 1 : 0);
    expect(f.store.load().taskBudgets?.["task:" + conversation]?.actions).toHaveLength(
      retry ? 2 : 1,
    );
    expect(Object.values(f.store.load().usedApprovals)).toEqual(retry ? [] : [true]);
    expect(runtime.effectStates()).toMatchObject([
      { conclusion: "not-executed", attempts: retry ? 2 : 1 },
    ]);
    expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
      expect.objectContaining({
        type: "outcome",
        conclusion: "not-executed",
        reason: "stopped-by-principal",
      }),
    );
  } finally {
    saving.mockRestore();
    runtime.close();
  }
});

it("honors nanosecond issuance and expiry boundaries for role validity", async () => {
  const from = "2026-11-13T09:00:00.000000001Z";
  const until = "2026-11-13T09:00:00.001000001Z";
  const f = await fixture({
    peopleRule: { ...namedRule, roles: ["controller"] },
    role: true,
    roleFrom: from,
    roleUntil: until,
  });
  expect((await f.submit({ signer: roleHolder }, f.roleKey)).disposition).toBe("rejected");
  const issuedAt = "2026-11-13T09:00:00.001Z";
  f.advance(issuedAt);
  expect((await f.submit({ signer: roleHolder }, f.roleKey)).disposition).toBe("rejected");
  expect(f.released()).toBe(0);
  expect((await f.submit({ signer: roleHolder, issuedAt }, f.roleKey)).disposition).toBe(
    "accepted",
  );
  expect(f.released()).toBe(1);
});

it("rejects a signed mandate with duplicate rule ids in one policy", async () => {
  const cast = new Cast(() => new Date(at));
  const actor = "urn:publisher:agent";
  const publisher = await cast.add(
    { name: "publisher", party: org, actor },
    mandateOf("duplicate", [], []),
    [],
  );
  const mandate = mandateOf(
    "duplicate",
    [],
    [
      { ...permission, target: "urn:op:other", approvals: { ...namedRule, people: ["urn:other"] } },
      { ...permission, approvals: namedRule },
    ],
  )({ owner: org, actor, validFrom: at, validUntil: end });
  const trust = await TrustStore.load(cast.trust.get("publisher"));
  expect(mandateSchema.safeParse(mandate).success).toBe(false);
  expect(
    await loadMandate(await signMandate(publisher.ownerKey, mandate), {
      trust,
      actor,
      at,
      limits: DEFAULT_LIMITS,
    }),
  ).toMatchObject({ ok: false });
});

it("uses the exact matched mandate permission for a profile decision", () => {
  const actor = "urn:publisher:agent";
  const other = { ...permission, approvals: { ...namedRule, people: ["urn:other"] } };
  const match = { ...permission, approvals: namedRule };
  const intent = { action: "use", operation, target: operation, conversation, parameters: {} };
  const ids = { owner: org, actor, validFrom: at, validUntil: end };
  const evaluate = (autonomous: MandateRule[], withApproval: MandateRule[]) => {
    const mandate = mandateOf("matched-rule", autonomous, withApproval)(ids);
    const rules: MandateRule[] = [];
    const decision = evaluateIntent({
      loaded: { mandate, digest: digestOf(mandate) },
      intent,
      at,
      decider: actor,
      requiresPerson: true,
      onMatchedPermission: ({ rule }) => rules.push(rule),
    });
    return { decision, rules };
  };
  expect(evaluate([permission], []).decision.outcome).toBe("deny");
  expect(evaluate([other], [match]).rules).toMatchObject([other]);
  const selected = evaluate(
    [permission],
    [{ ...other, id: "urn:rule:other", target: "urn:op:other" }, match],
  );
  expect(selected.decision.outcome).toBe("approval-required");
  expect(selected.rules).toMatchObject([match]);
});

it("limits approval timestamps to nine fractional digits at schema admission", () => {
  const approval = {
    type: "OrganisationApproval",
    id: "urn:approval:test",
    signer: person,
    actor: org,
    conversation,
    actionDigest: "digest",
    issuedAt: "2026-11-13T09:00:00.000000001Z",
    validUntil: end,
  };
  expect(organisationApprovalSchema.safeParse(approval).success).toBe(true);
  const tooPrecise = "2026-11-13T09:00:00.0000000001Z";
  expect(organisationApprovalSchema.safeParse({ ...approval, issuedAt: tooPrecise }).success).toBe(
    false,
  );
  const role = {
    issuer: directory,
    claimType: "organization.role",
    validFrom: approval.issuedAt,
    validUntil: end,
  };
  expect(claimSchema.safeParse(role).success).toBe(true);
  expect(claimSchema.safeParse({ ...role, validUntil: tooPrecise }).success).toBe(false);
});

it("checks the current WebID actor binding when that identity suite is selected", async () => {
  const valid = await fixture({ webId: true });
  expect((await valid.submit()).disposition).toBe("accepted");
  expect(valid.released()).toBe(1);

  const changed = await fixture({ webId: true });
  await changed.profiles!.swapProfile(
    changed.reviewer.identity.actor,
    await testKey("changed-approver-profile"),
  );
  expect(await changed.submit()).toMatchObject({
    disposition: "rejected",
    reason: "approval-denied",
    outbound: [],
  });
  expect(changed.released()).toBe(0);
});

it.each([
  ["releases", "is still valid", "2026-11-13T09:00:30.000Z"],
  ["releases nothing", "lapses", "2026-11-13T09:01:00.000Z"],
])("%s when a named approval %s once the record has recovered (sst-ans.143)", async (outcome, _, recoveredAt) => {
  const validUntil = "2026-11-13T09:01:00.000Z";
  let available = true;
  let recovered = 0;
  let advance: ((time: string) => void) | undefined;
  const f = await fixture({
    webId: true,
    invoke: true,
    // The mandate permits the action, and its own rule asks for the named person as well.
    autonomousRules: [{ ...permission, approvals: namedRule }],
    recordMirror: {
      flush: async () => available,
      recover: async () => {
        recovered++;
        advance?.(recoveredAt);
        available = true;
      },
      maxWaitMs: 60_000,
    },
  });
  advance = f.advance;
  const seal = f.runtime["outbound"].seal.bind(f.runtime["outbound"]);
  vi.spyOn(f.runtime["outbound"], "seal").mockImplementationOnce((...args) => {
    available = false;
    return seal(...args);
  });
  const from = f.trace.events().length;
  const result = await f.submit({ validUntil });
  expect(recovered).toBe(1);
  // The run that waited has no decision. A run of its own ends the release.
  const events = f.trace.events().slice(from);
  const { gateRun } = required(events.find(recordWait));
  const decisions = events.filter(
    ({ part, kind }) => part === "outbound-gate" && kind === "decision",
  );
  expect(decisions.filter((decision) => decision.gateRun === gateRun)).toEqual([]);
  expect(decisions.filter(({ outcome }) => outcome === "go")).toHaveLength(
    outcome === "releases" ? 1 : 0,
  );
  expect(decisions.at(-1)).toMatchObject({ outcome: outcome === "releases" ? "go" : "stop" });
  expect(result).toMatchObject(
    outcome === "releases"
      ? { disposition: "accepted", outbound: [{ kind: "invoke" }] }
      : { disposition: "rejected", reason: "approval-denied", outbound: [] },
  );
  expect(Object.keys(f.runtime["state"].outbox)).toHaveLength(result.outbound.length);
});

it.each([
  "WebID",
  "directory",
] as const)("repeats a delivery approved by a named %s signer in the HTTP response", async (identity) => {
  const f = await fixture({
    webId: identity === "WebID",
    organization: identity === "directory",
    reply: true,
    trackHandOff: true,
  });
  try {
    const approved = await f.submit();
    expect(approved.outbound.map(({ kind }) => kind)).toEqual(["deliver"]);
    const request = directHttpRequest(carriageBytes(required(f.incoming)));
    const binding = new DirectHttpBinding(f.runtime);
    const first = await binding.handle(request);
    expect(first.status).toBe(200);
    await vi.waitFor(() => expect(f.runtime.transmissions()).toMatchObject([{ status: "sent" }]));
    const repeat = await binding.handle(request);
    expect(repeat.status).toBe(200);
    expect(repeat.body).toEqual(first.body);
    expect(f.runtime.transmissions()).toMatchObject([{ status: "sent", attempts: 1 }]);
  } finally {
    f.runtime.close();
  }
});

it("keeps a carried item's counted WebID approval between turns", async () => {
  const validUntil = "2026-11-13T09:30:00.000Z";
  const f = await fixture({
    webId: true,
    reply: true,
    carriedReply: true,
    trackHandOff: true,
    rules: [{ ...permission, action: "distribute", approvals: namedRule }],
  });
  try {
    const out = required((await f.submit({ validUntil })).outbound[0]);
    expect(out.message.evidence).toMatchObject([{ role: "membership" }]);
    expect(f.store.load().outbox[out.id]?.conveyance?.namedApprovals).toEqual([
      "urn:approval:note",
    ]);
    const send = {
      messageId: out.id,
      binding: "test",
      externalId: out.id,
      wireDigest: wireDigest(out.wire),
    };
    expect(await f.runtime.checkTransmission(send)).toEqual({ ok: true });
    await f.profiles!.swapProfile(
      f.reviewer.identity.actor,
      await testKey("changed-before-carried-send"),
    );
    expect(await f.runtime.checkTransmission(send)).toMatchObject({ status: "refused" });
    await f.profiles!.swapProfile(f.reviewer.identity.actor, f.reviewer.actorKey);
    const request = directHttpRequest(carriageBytes(required(f.incoming)));
    const binding = new DirectHttpBinding(f.runtime);
    const first = await binding.handle(request);
    expect(first.status).toBe(200);
    await vi.waitFor(() => expect(f.runtime.transmissions()).toMatchObject([{ status: "sent" }]));
    expect.soft(f.runtime.disclosureHold(out.id).holds).toBe(true);
    expect.soft(f.runtime.mayRepeatReply(out.id)).toBe(true);
    expect.soft(digestBytes((await binding.handle(request)).body)).toEqual(digestBytes(first.body));
    // A turn for another message has looked up other approvers.
    const turn = f.runtime as unknown as { currentApprovalActors?: object };
    turn.currentApprovalActors = {
      configuration: out.message.configuration,
      keys: new Map(),
    };
    expect.soft(f.runtime.disclosureHold(out.id).holds).toBe(true);
    expect.soft(f.runtime.mayRepeatReply(out.id)).toBe(true);
    turn.currentApprovalActors = undefined;
    f.advance(validUntil);
    expect(f.runtime.disclosureHold(out.id).holds).toBe(false);
  } finally {
    f.runtime.close();
  }
});

it("rechecks a named person's WebID binding when transmitting an approved message", async () => {
  const f = await fixture({ webId: true, invoke: true });
  const approval = await f.submit();
  expect(approval.outbound, JSON.stringify(approval)).toHaveLength(1);
  const [outbound] = approval.outbound;
  const request = {
    messageId: outbound!.id,
    binding: "fictional-provider",
    externalId: "fictional-delivery",
    wireDigest: wireDigest(outbound!.wire),
  };
  expect(await f.runtime.checkTransmission(request)).toEqual({ ok: true });
  await f.profiles!.swapProfile(f.reviewer.identity.actor, await testKey("changed-before-send"));
  const sent: string[] = [];
  expect(
    await f.runtime.transmit(request, {
      async send() {
        sent.push(outbound!.id);
        return { outcome: "accepted", providerRef: "fictional" };
      },
    }),
  ).toMatchObject({ status: "refused", reason: "not-authorised" });
  expect(sent).toEqual([]);
});

it.each([
  false,
  true,
])("rechecks a changed send rule after the attempt (initially named: %s)", async (named) => {
  const f = await fixture({
    invoke: true,
    trackHandOff: true,
    autonomousRules: named ? [] : [permission],
  });
  try {
    const initial = named ? await f.submit() : f.held;
    if (!("outbound" in initial)) throw new Error("Expected a message");
    const out = required(initial.outbound[0]);
    const rt = f.runtime;
    const original = mandateSchema.parse(
      decodeCompactPayload(required(f.publisher.mandateJws)),
    ) as OwnerMandate;
    const request = {
      messageId: out.id,
      binding: "rule-change",
      externalId: "rule-change",
      wireDigest: wireDigest(out.wire),
    };
    const dispatch = vi.fn(() => ({ outcome: "accepted" as const, providerRef: "rule-change" }));
    const renew = async (version: number, changed = false) => {
      expect(
        await rt.reloadMandate(
          await signMandate(f.publisher.ownerKey, {
            ...original,
            version,
            ...(changed && {
              autonomous: { ...original.autonomous, permissions: named ? [permission] : [] },
              withApproval: {
                ...original.withApproval,
                permissions: named
                  ? []
                  : [
                      {
                        ...permission,
                        approvals: { ...namedRule, people: [f.other.identity.party] },
                      },
                    ],
              },
            }),
          }),
        ),
      ).toMatchObject({ ok: true });
    };
    expect(
      await rt.transmit(request, {
        send: async (_out, lastCheck) => {
          await renew(2, true);
          lastCheck();
          return dispatch();
        },
      }),
    ).toMatchObject(named ? { status: "sent" } : { status: "refused", reason: "not-authorised" });
    if (named) {
      expect(dispatch).toHaveBeenCalledOnce();
      return;
    }
    expect(dispatch).not.toHaveBeenCalled();
    expect(f.store.load().outbox[out.id]).toBeDefined();
    await renew(3);
    expect(
      await rt.transmit(request, {
        send: async (_out, lastCheck) => {
          await renew(4);
          lastCheck();
          return dispatch();
        },
      }),
    ).toMatchObject({ status: "sent" });
    expect(dispatch).toHaveBeenCalledOnce();
  } finally {
    f.runtime.close();
  }
});

it.each([
  "named person",
  "prohibition",
  "no grant",
  "owner approval",
] as const)("hands off a WebID-approved structured message under the current %s rule", async (current) => {
  const f = await fixture({ webId: true, invoke: true, trackHandOff: true });
  try {
    const out = required((await f.submit()).outbound[0]);
    const entry = required(f.store.load().outbox[out.id]);
    expect(entry.approval).toBeUndefined();
    expect(entry.intent).toBeDefined();
    if (current !== "named person") {
      const mandate = mandateSchema.parse(
        decodeCompactPayload(required(f.publisher.mandateJws)),
      ) as OwnerMandate;
      expect(
        await f.runtime.reloadMandate(
          await signMandate(f.publisher.ownerKey, {
            ...mandate,
            version: 2,
            withApproval: {
              ...mandate.withApproval,
              permissions:
                current === "prohibition"
                  ? mandate.withApproval.permissions
                  : current === "owner approval"
                    ? [permission]
                    : [],
              ...(current === "prohibition"
                ? { prohibitions: [{ type: "prohibition", action: "use", target: operation }] }
                : {}),
            },
          }),
        ),
      ).toMatchObject({ ok: true });
    }
    const allowed = current === "named person";
    expect(f.runtime.undeliveredOutbound()).toEqual([out]);
    // Rendering checks the release; the current action rule is checked at transmission below.
    expect(f.runtime.disclosureHold(out.id).holds).toBe(true);
    const request = {
      messageId: out.id,
      binding: "fictional-provider",
      externalId: "fictional-delivery",
      wireDigest: wireDigest(out.wire),
    };
    if (allowed) expect(await f.runtime.checkTransmission(request)).toEqual({ ok: true });
    const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "fictional" }));
    expect(await f.runtime.transmit(request, { send })).toMatchObject({
      status: allowed ? "sent" : "refused",
    });
    expect(send).toHaveBeenCalledTimes(allowed ? 1 : 0);
  } finally {
    f.runtime.close();
  }
});

it.each([
  false,
  true,
])("Direct HTTP rechecks a named approval that ends after release (after transport failure: %s)", async (retry) => {
  const f = await fixture({ invoke: true });
  const until = "2026-11-13T09:00:01.000Z";
  try {
    const out = required((await f.submit({ validUntil: until })).outbound[0]);
    if (!retry) f.advance(until);
    expect(f.runtime.disclosureHold(out.id).holds).toBe(true);
    const exchange = vi.fn(async () => {
      f.advance(until);
      throw new DirectHttpTransportError();
    });
    const binding = new DirectHttpBinding(
      {
        receive: f.runtime.receive.bind(f.runtime),
        endpointsFor: () => ["https://peer.example/awp/exchange"],
        replyWithheld: f.runtime.replyWithheld.bind(f.runtime),
        transmit: f.runtime.transmit.bind(f.runtime),
      },
      { exchange },
    );
    await expect(binding.send(out)).rejects.toMatchObject({
      status: "refused",
      reason: "not-authorised",
      detail: expect.any(String),
    });
    expect(exchange).toHaveBeenCalledTimes(retry ? 1 : 0);
    if (retry)
      expect(f.runtime.transmissions()).toEqual([
        expect.objectContaining({ messageId: out.id, status: "uncertain", attempts: 1 }),
      ]);
  } finally {
    f.runtime.close();
  }
});

it("refuses a trusted signer who is not named, and keeps the hold usable", async () => {
  const f = await fixture();
  expect(await f.submit({ signer: f.other.identity.party }, f.other.actorKey)).toMatchObject({
    disposition: "rejected",
    reason: "approval-denied",
    outbound: [],
  });
  expect(f.released()).toBe(0);
  expect((await f.submit()).disposition).toBe("accepted");
  expect(f.released()).toBe(1);
});

it.each([
  ["WebID", false],
  ["WebID", true],
  ["organisation", false],
  ["organisation", true],
] as const)("checks the %s quorum expiry after saving attempting (expired: %s)", async (identity, expired) => {
  const f = await fixture({
    webId: identity === "WebID",
    organization: identity === "organisation",
    invoke: true,
    trackHandOff: true,
  });
  const validUntil = "2026-11-13T09:00:01.000Z";
  const approved = await f.submit({ validUntil });
  expect(approved.outbound, JSON.stringify(approved)).toHaveLength(1);
  const out = required(approved.outbound[0]);
  const save = f.store.save.bind(f.store);
  const saving = vi.spyOn(f.store, "save").mockImplementation((state) => {
    save(state);
    if (state.transmissions[out.id]?.status === "attempting")
      f.advance(expired ? validUntil : "2026-11-13T09:00:00.999Z");
  });
  const resolve = vi.spyOn(
    f.runtime as unknown as { refreshApprovalActors: (typeof f.runtime)["refreshApprovalActors"] },
    "refreshApprovalActors",
  );
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "quorum-expiry" }));
  try {
    const result = await f.runtime.transmit(
      {
        messageId: out.id,
        binding: "test",
        externalId: "quorum-expiry",
        wireDigest: wireDigest(out.wire),
      },
      { send },
    );
    expect(result).toMatchObject(
      expired
        ? {
            status: "refused",
            reason: "not-authorised",
            detail: "The approval of this reply has ended, so the reply is not given again.",
          }
        : { status: "sent" },
    );
    expect(send).toHaveBeenCalledTimes(expired ? 0 : 1);
    expect(resolve).toHaveBeenCalledTimes(1);
    if (expired) {
      expect(f.store.load().transmissions[out.id]?.status).toBe("not-sent");
      expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
        expect.objectContaining({
          type: "transmission-refused",
          message: out.id,
          reason: "not-authorised",
          detail: result.status === "refused" ? result.detail : "",
        }),
      );
      expect(f.trace.events()).toContainEqual(
        expect.objectContaining({
          part: "outbound-gate",
          kind: "decision",
          outcome: "stop",
          reason: "not-authorised",
        }),
      );
    }
  } finally {
    saving.mockRestore();
    resolve.mockRestore();
    f.runtime.close();
  }
});

it.each([
  "role grant",
  "local key",
] as const)("rechecks a %s ending during the attempting save", async (basis) => {
  const until = "2026-11-13T09:00:01.000Z";
  const f = await fixture({
    invoke: true,
    trackHandOff: true,
    ...(basis === "role grant"
      ? {
          role: true,
          roleUntil: until,
          peopleRule: { roles: ["controller"], count: 1, distinctFromRequester: false },
        }
      : { routeUntil: until }),
  });
  const approved =
    basis === "role grant" ? await f.submit({ signer: roleHolder }, f.roleKey) : await f.submit();
  expect(approved.outbound, JSON.stringify(approved)).toHaveLength(1);
  const out = required(approved.outbound[0]);
  const save = f.store.save.bind(f.store);
  const saving = vi.spyOn(f.store, "save").mockImplementation((state) => {
    save(state);
    if (state.transmissions[out.id]?.status === "attempting") f.advance(until);
  });
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "expired-basis" }));
  try {
    expect(
      await f.runtime.transmit(
        {
          messageId: out.id,
          binding: "test",
          externalId: "expired-basis",
          wireDigest: wireDigest(out.wire),
        },
        { send },
      ),
    ).toMatchObject({ status: "refused", reason: "not-authorised" });
    expect(send).not.toHaveBeenCalled();
    expect(f.store.load().transmissions[out.id]?.status).toBe("not-sent");
  } finally {
    saving.mockRestore();
    f.runtime.close();
  }
});

it("refuses a named identity signed with another party's key", async () => {
  const f = await fixture();
  expect(await f.submit({}, f.other.actorKey)).toMatchObject({
    disposition: "rejected",
    reason: "approval-denied",
    outbound: [],
  });
  expect(await f.submit({}, await testKey("unbound-named-approval"))).toMatchObject({
    disposition: "rejected",
    reason: "approval-denied",
    outbound: [],
  });
  expect(f.released()).toBe(0);
});

it.each([
  ["expired", { validUntil: at }, "approval-denied"],
  ["not yet issued", { issuedAt: "2026-11-13T09:00:30.000Z" }, "approval-denied"],
  [
    "issued one nanosecond ahead",
    { issuedAt: "2026-11-13T09:00:00.000000001Z" },
    "approval-denied",
  ],
  [
    "issued outside supported precision",
    { issuedAt: "2026-11-13T09:00:00.0000000001Z" },
    "approval-denied",
  ],
  ["wrong digest", { actionDigest: "sha-256:wrong" }, "approval-mismatch"],
  ["wrong conversation", { conversation: "urn:wrong" }, "approval-mismatch"],
  ["wrong audience", { actor: "urn:wrong" }, "approval-mismatch"],
] as const)("refuses an approval that is %s", async (_, change, reason) => {
  const f = await fixture();
  expect(await f.submit(change)).toMatchObject({ disposition: "rejected", reason, outbound: [] });
  expect(f.released()).toBe(0);
});

it.each([
  person,
  "urn:reviewer:agent",
])("refuses the named approver when the requester is %s", async (requester) => {
  const f = await fixture({ requester });
  expect(await f.submit()).toMatchObject({
    disposition: "rejected",
    reason: "approval-denied",
    outbound: [],
  });
  expect(f.released()).toBe(0);
});

it.each([
  "party",
  "key",
  "actor",
] as const)("refuses an approver under a current %s block", async (block) => {
  const f = await fixture({ block });
  expect(await f.runtime.pendingNamedApprovalRequests()).toEqual([]);
  expect(await f.submit()).toMatchObject({
    disposition: "rejected",
    reason: "approval-denied",
    outbound: [],
  });
  expect(f.released()).toBe(0);
});

it("leaves an unroutable request held and records the party and reason", async () => {
  const f = await fixture({ endpoint: false });
  expect(await f.runtime.pendingNamedApprovalRequests()).toEqual([]);
  expect(f.runtime.pendingApprovals()).toHaveLength(1);
  expect(f.ledger.entries().map((entry) => entry.record)).toContainEqual(
    expect.objectContaining({
      type: "approval-requested",
      detail: `No current actor route to named approver: ${person}.`,
    }),
  );
  expect(f.released()).toBe(0);
});

it("holds a named approval for an actor with no party binding and queues no request", async () => {
  const f = await fixture({
    actorOnly: true,
    peopleRule: { ...namedRule, people: [reviewerActor] },
  });
  expect(await f.runtime.pendingNamedApprovalRequests()).toEqual([]);
  expect(f.runtime.pendingApprovals()).toHaveLength(1);
  expect(f.store.load().outbox).toEqual({});
  expect(f.runtime.transmissions()).toEqual([]);
  expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({
      type: "approval-requested",
      detail: `No current actor route to named approver: ${reviewerActor}.`,
    }),
  );
  expect(f.released()).toBe(0);
});

it.each([
  "role",
  "person",
] as const)("requires both distinct signatures when the %s approves first", async (first) => {
  const rule = { ...namedRule, roles: ["controller"], count: 2 };
  const f = await fixture({ peopleRule: rule, role: true });
  const roleApproval = (id: string) => f.submit({ signer: roleHolder, id }, f.roleKey);
  const personApproval = (id: string) => f.submit({ id });
  const [one, two] =
    first === "role" ? [roleApproval, personApproval] : [personApproval, roleApproval];
  expect((await one("urn:approval:first")).disposition).toBe("pending-approval");
  expect((await one("urn:approval:duplicate-signer")).disposition).toBe("pending-approval");
  expect(f.released()).toBe(0);
  expect((await two("urn:approval:second")).disposition).toBe("accepted");
  expect(f.released()).toBe(1);
});

it("validates approval rules and preserves both kinds of designation through RDF", () => {
  expect(
    approvalsRuleSchema.safeParse({ count: 1, people: [], roles: [], distinctFromRequester: false })
      .success,
  ).toBe(false);
  expect(
    approvalsRuleSchema.safeParse({ ...namedRule, people: ["not-an-identifier"] }).success,
  ).toBe(false);
  const policy = {
    id: "urn:policy:named",
    permissions: [{ ...permission, approvals: { ...namedRule, roles: ["controller"] } }],
  };
  const mandate = mandateOf(
    "named",
    [],
    policy.permissions,
  )({
    owner: org,
    actor: "urn:publisher:agent",
    validFrom: at,
    validUntil: end,
  });
  expect(mandateSchema.safeParse(mandate).success).toBe(true);
  expect(policyFromStore(readNQuads(writeNQuads(policyDataset(policy))), policy.id)).toEqual(
    policy,
  );
});

it("keeps the published unnamed branch open under P30D", async () => {
  const { profile, scenario } = loadCase(
    new URL("../", import.meta.url).pathname,
    "named-approver",
  );
  const publisher = required(scenario.parties.find(({ id }) => id === "publisher-agent"));
  Object.assign(publisher, { recordPolicy: { period: "P30D" } });
  const paths = await runScenario(profile, scenario, {
    collectRecords: true,
    compare: false,
    reportExpectationFailures: true,
  });
  const unnamed = required(paths.find(({ path }) => path === "unnamed"));
  const { entries, head } = required(unnamed.records?.get("publisher-agent"));
  const rows = entries.map(({ record }) => record);
  expect(rows.filter((r) => r.type === "gate-decision").map((r) => r.outcome)).toEqual([
    "ask-principal",
  ]);
  expect(rows.filter((r) => r.type === "organisation-approval")).toEqual([]);
  expect(verifyCoreRecord(entries, head).findings).toEqual([
    expect.objectContaining({ problem: "hold-open", detail: "no answer" }),
  ]);
});

it("runs the published approval and refusal paths", async () => {
  const { profile, scenario } = loadCase(
    new URL("../", import.meta.url).pathname,
    "named-approver",
  );
  const paths = await runScenario(profile, scenario);
  expect(paths).toHaveLength(2);
  const index = JSON.parse(readFileSync(new URL("../traces/index.json", import.meta.url), "utf8"));
  expect(index).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        file: "named-approver--baseline.json",
        scenario: expect.objectContaining({ id: "named-approver" }),
      }),
      expect.objectContaining({
        file: "named-approver--unnamed--baseline.json",
        scenario: expect.objectContaining({ id: "named-approver--unnamed" }),
      }),
    ]),
  );
  expect(paths[0]?.trace?.events).toContainEqual(
    expect.objectContaining({ outcome: "go", effectRelease: true }),
  );
  expect(paths[1]?.trace?.events.some((event) => event.effectRelease)).toBe(false);
  expect(paths.map(({ path, actual, disagrees }) => ({ path, actual, disagrees }))).toEqual([
    {
      path: "main",
      actual: expect.objectContaining({ outcome: "ask-principal" }),
      disagrees: false,
    },
    {
      path: "unnamed",
      actual: expect.objectContaining({ outcome: "stop", reason: "approval-denied" }),
      disagrees: false,
    },
  ]);
});

it.each([
  "actor resolution",
  "signing",
])("queues no approval request when a stop arrives during %s (sst-ans.58)", async (wait) => {
  const f = await fixture();
  const stop = () => {
    (f.runtime as unknown as { state: { principalControl: unknown } }).state.principalControl = {
      stopped: true,
      sequence: 1,
    };
  };
  const refresh = f.runtime["refreshApprovalActors"].bind(f.runtime);
  if (wait === "signing") {
    const sign = jws.signCompact;
    vi.spyOn(jws, "signCompact").mockImplementation(async (...args) => {
      const signed = await sign(...args);
      stop();
      return signed;
    });
  } else
    vi.spyOn(
      f.runtime as unknown as { refreshApprovalActors: typeof refresh },
      "refreshApprovalActors",
    ).mockImplementation(async (...args) => {
      await refresh(...args);
      stop();
    });
  const before = Object.keys(f.store.load().outbox);
  try {
    expect(await f.runtime.pendingNamedApprovalRequests()).toEqual([]);
  } finally {
    vi.restoreAllMocks();
  }
  expect(Object.keys(f.store.load().outbox)).toEqual(before);
});

it.each([
  "route expired",
  "request answered",
] as const)("last check refuses a named request after %s", async (change) => {
  const until = "2026-11-13T09:00:01.000Z";
  const f = await fixture({ webId: true, routeUntil: until });
  try {
    const request = required((await f.runtime.pendingNamedApprovalRequests())[0]);
    const dispatch = vi.fn();
    expect(
      await f.runtime.transmit(request, {
        send: async (_, lastCheck) => {
          if (change === "route expired") f.advance(until);
          else await f.submit();
          lastCheck();
          dispatch();
          return { outcome: "accepted", providerRef: "named-last-check" };
        },
      }),
    ).toMatchObject({
      status: "refused",
      reason: "not-authorised",
      detail:
        change === "route expired"
          ? `No current actor route to named approver: ${person}.`
          : "The named approval request is no longer required.",
    });
    expect(dispatch).not.toHaveBeenCalled();
    expect(f.runtime.transmissions()).toContainEqual(
      expect.objectContaining({ messageId: request.messageId, status: "not-sent" }),
    );
    if (change === "route expired")
      expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
        expect.objectContaining({
          type: "approval-handoff-held",
          actionDigest: f.pending.actionDigest,
        }),
      );
  } finally {
    f.runtime.close();
  }
});

it("sends its approval request whatever the agent's own words say about the count", async () => {
  const f = await fixture({ webId: true });
  try {
    const request = required((await f.runtime.pendingNamedApprovalRequests())[0]);
    const { outbox } = f.runtime["state"];
    expect(outbox[request.messageId]?.conveyance).toMatchObject({
      bodyClaims: [],
      task: outbox[request.messageId]?.conversation,
    });
    Object.assign(f.runtime["options"].gates as object, {
      vocabulary: { "input.count": { type: "number", claimType: "fictional" } },
    });
    expect(
      await f.runtime.transmit(request, {
        send: async (_, lastCheck) => {
          lastCheck();
          return { outcome: "accepted", providerRef: "named-request" };
        },
      }),
    ).toMatchObject({ status: "sent" });
  } finally {
    f.runtime.close();
  }
});

it.each([
  true,
  false,
])("uses the conversation's terms for a named approval, current=%s", async (current) => {
  for (const restart of [false, true]) {
    const f = await fixture({
      invoke: true,
      usage: { current },
      rules: [{ ...permission, action: "distribute", approvals: namedRule }],
    });
    expect(f.held, JSON.stringify(f.held)).toMatchObject({ disposition: "pending-approval" });
    const rt = restart ? await f.open() : f.runtime;
    const answer = await rt.submitOrganisationApproval(await f.sign());
    expect(answer, JSON.stringify(answer)).toMatchObject({ outbound: [{ kind: "invoke" }] });
    expect(
      answer.outbound[0]?.message.evidence?.find((i) => i.role === "credential")?.terms,
    ).toBeUndefined();
  }
});

it("keeps the issuer's elapsed duty in the signed statement and rejects an added attachment", async () => {
  const f = await fixture({
    invoke: true,
    usage: { current: true, timed: true },
    rules: [{ ...permission, action: "distribute", approvals: namedRule }],
  });
  const rt = await f.open();
  const result = await rt.submitOrganisationApproval(await f.sign());
  expect(result, JSON.stringify(result)).toMatchObject({ outbound: [{ kind: "invoke" }] });
  const out = result.outbound[0]!;
  const item = required(out.message.evidence?.find((i) => i.role === "credential"));
  expect(item.terms).toBeUndefined();
  for (const terms of [{ policy: { id: "urn:test:looser" } }]) {
    const altered = {
      ...out.message,
      evidence: out.message.evidence?.map((i) => (i === item ? { ...i, terms } : i)),
    };
    expect(
      rt["outbound"].checkMessage(altered as never, {
        intent: f.pending.intent,
        operation,
        intentApprovedBy: () => true,
      }),
    ).toMatchObject({ outcome: "stop", reason: "terms-not-acceptable" });
  }
});

const paper = (f: Awaited<ReturnType<typeof fixture>>, which: "first" | "second"): EvidenceItem =>
  which === "first"
    ? { role: "representation", format: "jws-compact", value: f.publisher.representationJws }
    : { role: "authorisation", format: "jws-compact", value: required(f.publisher.mandateJws) };

it.each([
  ["the same message", "first", true],
  ["changed evidence", "second", false],
] as const)("asks a named person once for each question: %s", async (_, next, same) => {
  const f = await fixture({ reply: true, manualReply: true });
  try {
    await sendNote(f, [paper(f, "first")]);
    const [asked] = await f.runtime.pendingNamedApprovalRequests();
    expect((await sendRequest(f.runtime, required(asked))).result.status).toBe("sent");
    expect(await f.runtime.pendingNamedApprovalRequests()).toEqual([]);
    // The clock stands still, so only the question itself tells the two apart.
    await sendNote(f, [paper(f, next)]);
    const again = await f.runtime.pendingNamedApprovalRequests();
    expect(again.map(({ party }) => party)).toEqual(same ? [] : [person]);
    if (!same) expect(again[0]?.messageId).not.toBe(asked?.messageId);
  } finally {
    f.runtime.close();
  }
});

it.each([
  ["the same message", "first", "sent"],
  ["changed evidence", "second", "refused"],
] as const)("sends a waiting request for the question that is open: %s", async (_, next, status) => {
  const f = await fixture({ reply: true, manualReply: true });
  try {
    await sendNote(f, [paper(f, "first")]);
    const [asked] = await f.runtime.pendingNamedApprovalRequests();
    await sendNote(f, [paper(f, next)]);
    const { result, send } = await sendRequest(f.runtime, required(asked));
    expect(result.status).toBe(status);
    expect(send).toHaveBeenCalledTimes(status === "sent" ? 1 : 0);
  } finally {
    f.runtime.close();
  }
});

it("gives a question that is asked again after its end a request of its own", async () => {
  const f = await fixture({ reply: true, manualReply: true });
  try {
    await sendNote(f, [paper(f, "first")]);
    const [asked] = await f.runtime.pendingNamedApprovalRequests();
    f.runtime["cancelQuestion"](
      required(f.runtime["state"].pending[required(asked).actionDigest]),
      at,
    );
    await sendNote(f, [paper(f, "first")]);
    const [again] = await f.runtime.pendingNamedApprovalRequests();
    expect(required(again).messageId).not.toBe(required(asked).messageId);
    expect((await sendRequest(f.runtime, required(asked))).result.status).toBe("refused");
    expect((await sendRequest(f.runtime, required(again))).result.status).toBe("sent");
  } finally {
    f.runtime.close();
  }
});

it.each([
  [false, true],
  [true, false],
])("asks once when the words shown are kept or no longer kept (%s, then %s)", async (before, after) => {
  const f = await fixture({ reply: true, manualReply: true });
  f.runtime.close();
  const first = await f.open(f.store, { retainApprovalPrompts: before });
  await sendNote(f, [paper(f, "first")], first);
  const [asked] = await first.pendingNamedApprovalRequests();
  expect((await sendRequest(first, required(asked))).result.status).toBe("sent");
  first.close();
  const later = await f.open(f.store, { retainApprovalPrompts: after });
  await sendNote(f, [paper(f, "first")], later);
  expect(await later.pendingNamedApprovalRequests()).toEqual([]);
  later.close();
});

it("keeps a request that was saved before questions had an identifier", async () => {
  const f = await fixture({ reply: true, manualReply: true });
  await sendNote(f, [paper(f, "first")]);
  const [asked] = await f.runtime.pendingNamedApprovalRequests();
  f.runtime.close();
  const { messageId, actionDigest } = required(asked);
  const saved = f.store.load();
  delete (required(saved.pending[actionDigest]) as { question?: string }).question;
  delete (required(saved.outbox[messageId]?.namedApproval) as { question?: string }).question;
  const store = new MemoryStateStore();
  store.save(saved);
  const reopened = await f.open(store);
  try {
    expect(await reopened.pendingNamedApprovalRequests()).toMatchObject([{ messageId }]);
    await sendNote(f, [paper(f, "first")], reopened);
    expect(await reopened.pendingNamedApprovalRequests()).toMatchObject([{ messageId }]);
    await sendNote(f, [paper(f, "second")], reopened);
    const [again] = await reopened.pendingNamedApprovalRequests();
    expect(required(again).messageId).not.toBe(messageId);
  } finally {
    reopened.close();
  }
});

it("an approved opening is refused as approval-mismatch when its handler states no action", async () => {
  const f = await fixture({ invoke: true, rules: [permission] });
  const approval = await f.ownerApproval();
  f.runtime.close();
  for (const handler of f.runtime["handlers"].values())
    delete (handler as { intentForInvoke?: unknown }).intentForInvoke;
  const reopened = await f.open(MemoryStateStore.from(f.store.snapshot()));
  try {
    const result = await reopened.submitApproval(approval);
    expect(result).toMatchObject({ reason: "approval-mismatch", outbound: [] });
    expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
      expect.objectContaining({ reason: "approval-mismatch" }),
    );
    expect(gateRunProblems(f.trace.events())).toEqual([]);
    expect(Object.values(reopened["state"].outbox).map(({ kind }) => kind)).not.toContain("invoke");
  } finally {
    reopened.close();
  }
});

it("an approved proposal is refused as approval-mismatch when its handler states no action", async () => {
  const f = await fixture({ invoke: true, rules: [permission] });
  const intentForProposal = vi.fn(({ conversation }: HandlerContext) => ({
    ...f.pending.intent,
    conversation: conversation.id,
  }));
  for (const handler of f.runtime["handlers"].values())
    Object.assign(handler, { intentForProposal });
  const held = await f.runtime.startNegotiation({
    peer: f.other.identity,
    operation: { id: operation, version: "0.1" },
    configuration: CONFIG_ED25519,
    discover: false,
    terms: { fee: 1 },
    models: [],
  });
  expect(held, JSON.stringify(held)).toMatchObject({ outbound: [] });
  const question = required(
    f.runtime
      .pendingApprovals()
      .find(({ actionDigest }) => actionDigest !== f.pending.actionDigest),
  );
  const approval = await f.ownerApproval(question);
  intentForProposal.mockReturnValue(undefined as never);
  const result = await f.runtime.submitApproval(approval);
  expect(result).toMatchObject({ reason: "approval-mismatch", outbound: [] });
  expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({ reason: "approval-mismatch" }),
  );
  expect(gateRunProblems(f.trace.events())).toEqual([]);
  f.runtime.close();
});

it("the wait for the record ends with the owner's answer when that answer counts", async () => {
  const f = await fixture({ rules: [permission] });
  using ready = vi.spyOn(f.runtime["outbound"], "ensureRecord");
  await f.runtime.submitApproval(await f.ownerApproval());
  expect(f.released()).toBe(1);
  expect(ready.mock.calls.flatMap(([, ends]) => ends)).toContain(
    f.runtime["state"].approvals[f.pending.actionDigest]?.validUntil,
  );
  f.runtime.close();
});

it("the wait for the record ends with an answer that ended after it was counted", async () => {
  const f = await fixture({ reply: true, manualReply: true, rules: [permission] });
  await sendNote(f, []);
  const question = required(f.runtime.pendingApprovals()[0]);
  const approval = await f.ownerApproval(question);
  const outbound = f.runtime["outbound"];
  const check = outbound.webIdRecipient.bind(outbound);
  let ended: string | undefined;
  using _check = vi.spyOn(outbound, "webIdRecipient").mockImplementation(async (...args) => {
    ended = f.runtime["state"].approvals[question.actionDigest]?.validUntil;
    if (ended) f.advance(ended);
    return check(...args);
  });
  using ready = vi.spyOn(f.runtime["outbound"], "ensureRecord");
  await f.runtime.submitApproval(approval).catch(() => undefined);
  expect(ready).toHaveBeenCalled();
  expect(ready.mock.calls.flatMap(([, ends]) => ends)).toContain(required(ended));
  f.runtime.close();
});

it("the wait for the record regards no answer that the action does not need", async () => {
  const f = await fixture({
    reply: true,
    manualReply: true,
    rules: [],
    autonomousRules: [permission],
  });
  f.runtime["saveOwnerAnswer"](actionDigest(noteIntent(f)), {
    id: "urn:approval:ended",
    decision: "deny",
    issuedAt: at,
    validUntil: at,
    jws: "ended",
  });
  using ready = vi.spyOn(f.runtime["outbound"], "ensureRecord");
  expect(await sendNote(f, [])).toMatchObject({ outbound: [{ kind: "deliver" }] });
  expect(ready).toHaveBeenCalled();
  expect(ready.mock.calls.flatMap(([, ends]) => ends)).not.toContain(at);
  f.runtime.close();
});

it("a closed question leaves no unused answer without a record policy", async () => {
  const f = await fixture({
    peopleRule: { ...namedRule, roles: ["controller"], count: 2 },
    role: true,
  });
  expect((await f.submit({ id: "urn:a:1" })).disposition).toBe("pending-approval");
  const { actionDigest, conversation: about } = f.pending;
  expect(f.runtime["state"].organisationApprovals[actionDigest]).toHaveLength(1);
  f.runtime["dropQuestions"]("conversation-closed", about);
  expect(f.runtime["state"].pending[actionDigest]).toBeUndefined();
  expect(f.runtime["state"].organisationApprovals[actionDigest]).toBeUndefined();
  expect(Object.values(f.runtime["state"].effects)).toMatchObject([
    { status: "concluded", conclusion: "not-executed" },
  ]);
  f.runtime.close();
});

it("asks no named approver about a question that has ended (sst-ans.417)", async () => {
  const f = await fixture({ recordPolicy: { period: "P30D" } });
  f.advance("2026-12-13T08:59:59.000Z");
  const request = required((await f.runtime.pendingNamedApprovalRequests())[0]);
  f.advance("2026-12-13T09:00:00.000Z");
  expect(await f.runtime.pendingNamedApprovalRequests()).toEqual([]);
  const send = vi.fn();
  expect(await f.runtime.transmit(request, { send })).toMatchObject({ status: "refused" });
  expect(send).not.toHaveBeenCalled();
});

it.each([
  undefined,
  { period: "P30D" },
])("takes a fresh answer after one that had expired (policy %s)", async (recordPolicy) => {
  const f = await fixture({ recordPolicy });
  const answer = await f.sign({ id: "urn:approval:slow" });
  f.advance(end);
  expect(await f.runtime.submitOrganisationApproval(answer)).toMatchObject({
    disposition: "rejected",
    reason: "approval-denied",
    outbound: [],
  });
  expect(f.ledger.entries().map(({ record }) => record.type)).not.toContain("approval-refused");
  expect(f.released()).toBe(0);
  const fresh = await f.submit({
    id: "urn:approval:fresh",
    issuedAt: end,
    validUntil: "2026-11-13T11:00:00.000Z",
  });
  expect(fresh.disposition).toBe("accepted");
});
