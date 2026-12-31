// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38d)
// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 merge)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-38)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38h)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38i)
/**
 * CM-7: an offeror withdraws its own open offer with a signed `refuse` that names the offer
 * in `ref` and its terms digest. The offeree admits the withdrawal only from the offeror, for
 * a live offer, with the right digest. The withdrawal wins when the two messages cross.
 */

import fs, { mkdtempSync, rmSync } from "fs";
import { syncBuiltinESMExports } from "module";
import { tmpdir } from "os";
import { join } from "path";
import { expect, it, vi } from "vitest";
import { DirectHttpBinding, directHttpRequest } from "../src/bindings/direct-http.js";
import { derivedUrn, digestContent, digestOf } from "../src/core/canonical.js";
import { type ConversationState, challengeState, transition } from "../src/core/conversation.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import type {
  ActionIntent,
  Agreement,
  AuthorisationDecision,
  EvidenceItem,
  JsonObject,
  Message,
} from "../src/core/types.js";
import { verifyCoreRecord } from "../src/engine/core-record.js";
import { ORGANISATION_APPROVAL_TYP, type OrganisationApproval } from "../src/gates/approvals.js";
import type { GateContext } from "../src/gates/common.js";
import { agreementState } from "../src/mechanisms/agreement-state.js";
import { generateSigningKey } from "../src/mechanisms/jws.js";
import { actionDigest, signApproval, signMandate } from "../src/mechanisms/mandate.js";
import { buildRecordPolicy, recordPeriods } from "../src/mechanisms/record-policy.js";
import { signPrincipalInstruction, signStatement } from "../src/mechanisms/statements.js";
import { type PinnedKey, TrustStore } from "../src/mechanisms/trust.js";
import { MessageNode } from "../src/model/message-nodes.js";
import { stateDataset, stateFromRdf } from "../src/model/store/state.js";
import { alternativeWireId, CONFIG_ED25519, CONFIG_QUERY } from "../src/profile/configurations.js";
import { PILOT_PROFILE } from "../src/profile/vocabulary.js";
import { AgentRuntime, type OutboundMessage } from "../src/runtime/agent.js";
import { AGREEMENT_RETRY_DELAY, AgreementRetries } from "../src/runtime/agreement-retries.js";
import type { HandlerContext, OperationHandler, OutboundPlan } from "../src/runtime/operations.js";
import { respondWithReplies, wireDigest } from "../src/runtime/transmission.js";
import { Cast, craftSigned, mandateOf, permit, signClaim } from "../src/scenarios/common.js";
import { reissue } from "../src/setup.js";
import { FixedUsageModel } from "../src/standins/usage-model.js";
import { FileLedger, type LedgerEntry, MemoryLedger } from "../src/store/ledger.js";
import {
  domainValue,
  FileStateStore,
  MemoryStateStore,
  SnapshotNotSyncedError,
  type StateStore,
} from "../src/store/state.js";
import { BASELINE, baselineRegistry } from "../src/suites/baseline.js";
import { profileVersion } from "../src/suites/registry.js";
import { type OwnListEntry, TrustResolver } from "../src/trust/resolver.js";
import {
  describeApprovalEvidence,
  NAMED_APPROVAL_OPERATION,
  snapshotApprovalRelease,
} from "../src/wire/approval-release.js";
import { writeAttachmentDocument } from "../src/wire/attachments.js";
import { sign as signDocument } from "../src/wire/authenticity.js";
import { carriageBytes } from "../src/wire/carriage.js";
import {
  ANSWERABLE_CHANGE_CONTEXT,
  ANSWERABLE_CONTEXT,
  ANSWERABLE_REFUSAL_CONTEXT,
} from "../src/wire/contexts.js";
import { readDocument } from "../src/wire/document.js";
import { withPaymentOffer } from "../src/wire/payment.js";
import { readNQuads, writeNQuads } from "../src/wire/store-quads.js";

/** The configuration whose adapter this host lacks for now. */
const adapter = vi.hoisted((): { missing?: string } => ({}));
vi.mock("../src/gates/common.js", async (original) => {
  const common = await original<typeof import("../src/gates/common.js")>();
  return {
    ...common,
    alternativeInstalled: (...[gates, id]: Parameters<typeof common.alternativeInstalled>) =>
      id !== adapter.missing && common.alternativeInstalled(gates, id),
  };
});

const operation = { id: "urn:op:fictional-quote", version: "0.1" };
const offeror = { name: "offeror", actor: "urn:agent:offeror", party: "urn:party:offeror" };
const offeree = { name: "offeree", actor: "urn:agent:offeree", party: "urn:party:offeree" };
const relayPurpose = "urn:purpose:quote";
const relayClaimType = "unstructured-content";
const relayMethod = "recorded-by-authority";

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing withdrawal fixture value");
  return value;
}

async function fixture(
  terms: JsonObject = { price: 450, currency: "GBP" },
  recordMirror?: GateContext["recordMirror"],
  relay = false,
  changes = false,
  keepRecord = changes,
  options: {
    delivery?:
      | "both"
      | "separate"
      | "changed"
      | "single"
      | "deferred"
      | "incomplete"
      | "missing-items"
      | "missing-output"
      | "autonomous";
    deliveryEvidence?: readonly EvidenceItem[];
    namedDelivery?: boolean;
    thirdOfferor?: boolean;
    legacyInvocation?: boolean;
    maxRetainedConversations?: number;
    closedRetentionMs?: number;
    vocabularies?: string[];
    mixed?: boolean;
    segmentMaxEntries?: number;
    renderTerms?: OperationHandler["renderTerms"];
    onProposal?: OperationHandler["onProposal"];
    onInvoke?: OperationHandler["onInvoke"];
    allowRelease?: boolean;
    askRelease?: boolean;
    askStep?: boolean;
    configurationApproval?: boolean;
    trackHandOff?: boolean;
    onAgreement?: OperationHandler["onAgreement"];
    requiredOutcomes?: ("self" | "peer")[];
    agreementDelivery?: OperationHandler["agreementDelivery"];
    reconcile?: import("../src/runtime/operations.js").EffectAdapter["reconcile"];
    coreVersion?: string;
    fileLedger?: (name: string) => FileLedger;
    stateStore?: (name: string) => StateStore;
    /** The offeror's adapter for the configuration of every message. */
    adapter?: { installed: boolean };
    /** What the offeror shows with every message, also after it is opened again. */
    shown?: readonly EvidenceItem[];
  } = {},
) {
  const { delivery } = options;
  const wireId = options.adapter
    ? alternativeWireId("usage-control-odrl-model-tighten")
    : CONFIG_ED25519;
  const relayPurpose = options.allowRelease ? service : "urn:purpose:quote";
  let time = Date.parse("2026-11-13T09:00:00.000Z");
  const now = () => new Date(time);
  const counters = new Map<string, number>();
  const ids = (scope: string) => () => {
    const next = (counters.get(scope) ?? 0) + 1;
    counters.set(scope, next);
    return `urn:test:${scope}:${next}`;
  };
  const offerorApprovals = ids("offeror-approval");
  const cast = new Cast(now, {
    ids: (scope) => (scope === "offeror-approval" ? offerorApprovals : ids(scope)),
  });
  const permission = {
    id: "urn:rule:quote",
    type: "permission" as const,
    action: "use" as const,
    target: operation.id,
  };
  const distribution = {
    ...permission,
    id: "urn:rule:quote-delivery",
    action: "distribute" as const,
    ...(options.namedDelivery && {
      approvals: { count: 1, people: [offeror.party], distinctFromRequester: false },
    }),
  };
  // The offeror offers on its own; the offeree's principal approves any acceptance.
  await cast.add(
    offeror,
    mandateOf(
      "offeror",
      changes
        ? [permission, { ...permission, id: "urn:rule:step", target: "urn:step:quote" }]
        : [permission],
      [
        ...(options.configurationApproval
          ? [
              {
                ...permission,
                id: "urn:rule:configuration",
                target: "urn:awp:operation:accept-weaker-configuration",
              },
            ]
          : []),
        ...(options.askStep ? [{ ...permission, id: "urn:rule:ask", target: "urn:step:ask" }] : []),
      ],
    ),
    [operation.id],
  );
  await cast.add(
    offeree,
    mandateOf(
      "offeree",
      [
        ...(changes ? [{ ...permission, id: "urn:rule:step", target: "urn:step:quote" }] : []),
        ...(options.allowRelease && !options.askRelease
          ? [
              {
                ...permission,
                id: "urn:rule:release",
                action: "distribute" as const,
                target: operation.id,
              },
            ]
          : []),
        ...(delivery === "autonomous" ? [distribution] : []),
      ],
      delivery === "autonomous" || !delivery ? [permission] : [permission, distribution],
    ),
    [operation.id],
  );
  if (options.coreVersion) {
    for (const who of [offeror, offeree]) {
      const grant =
        who === offeror ? mandateOf(who.name, [permission]) : mandateOf(who.name, [], [permission]);
      const renewed = await reissue(cast.get(who.name), {
        now: now(),
        validityDays: 100,
        mandate: grant,
        representationOperations: [operation.id],
      });
      cast.agents.set(who.name, renewed);
    }
  }
  cast.introduce(offeror.name, offeree.name);
  const other = { name: "other", actor: "urn:agent:other", party: "urn:party:other" };
  if (options.mixed) {
    await cast.add(
      other,
      mandateOf("other", options.thirdOfferor ? [permission] : [], [permission]),
      [operation.id],
    );
    cast.introduce(offeror.name, other.name);
    cast.introduce(offeree.name, other.name);
  }
  if (relay) {
    cast.pinIssuer(offeror.name, offeree.party, cast.get(offeree.name).ownerKey);
    cast.rule(offeror.name, {
      id: "urn:rule:quote-source",
      version: "1",
      source: offeree.party,
      claimTypes: [relayClaimType],
      subjects: "any",
    });
  }
  const intent = (
    ctx: Pick<HandlerContext, "peer"> & { conversation: { id: string } },
  ): ActionIntent => ({
    action: "use",
    operation: operation.id,
    target: operation.id,
    recipient: ctx.peer.party,
    conversation: ctx.conversation.id,
    parameters: {},
  });
  const deliveryIntent = (ctx: Parameters<typeof intent>[0]): ActionIntent => ({
    ...intent(ctx),
    action: "distribute",
    purpose: "urn:purpose:research",
    parameters: {
      ...(delivery !== "incomplete" && delivery !== "missing-items" && { evidence: [] }),
      ...(delivery !== "incomplete" &&
        delivery !== "missing-output" && { output: { answer: "known" } }),
    },
  });
  const handler: OperationHandler = {
    description: {
      ...operation,
      label: "Fictional quote",
      pattern: "negotiate",
      access: "public",
      roles: ["initiator", "responder"],
      models: [],
      effects: [],
      outcomes: [],
    },
    requiresRepresentation: false,
    contentProfile: {
      ...(changes &&
        terms.purpose && {
          identifiers: [
            service,
            credit,
            marketing,
            "urn:purpose:unknown",
            "https://answerableagents.org/ns/purpose/credit-checking",
          ],
        }),
      ...(relay
        ? {
            identifiers: [relayPurpose],
            reliance: {
              id: "urn:reliance:quote",
              rules: [
                {
                  id: "urn:rule:quote-notice",
                  claimType: relayClaimType,
                  methods: [relayMethod],
                  maxAgeDays: 1,
                  text: "Current quote notice.",
                },
              ],
            },
          }
        : {}),
      ...(delivery && {
        identifiers: [
          "urn:agreement:prior",
          "urn:purpose:research",
          "urn:recipient:lab",
          "urn:recipient:clinic",
          "urn:payee:alice",
        ],
      }),
      ...(delivery === "separate" && { separateAcceptanceApproval: true }),
      vocabulary: {
        "terms.price": { type: "number", values: [450] },
        "terms.currency": { type: "code", values: ["GBP"] },
        "terms.validUntil": { type: "date" },
        ...(delivery
          ? {
              "terms.purpose": { type: "identifier" },
              "terms.retentionDays": { type: "number", values: [10] },
              "terms.onward.*": { type: "identifier" },
              "terms.replaces": { type: "identifier" },
              "terms.service": { type: "term", values: ["Translation"] },
              "terms.validFrom": { type: "date" },
              "terms.compensation.amount": { type: "term", values: ["5"] },
              "terms.compensation.currency": { type: "code", values: ["GBP"] },
              "terms.compensation.payee": { type: "identifier" },
              "output.answer": { type: "code", values: ["known", "changed"] },
              "selection.option": { type: "code", values: ["standard"] },
            }
          : {}),
        ...(!changes &&
          !delivery && {
            "terms.replaces": { type: "code", values: ["Q-17"] },
            "terms.nothingFurtherDue": { type: "code", values: ["Q-17"] },
          }),
        ...(changes ? { "terms.end": { type: "date" } } : {}),
        ...(terms.duties && {
          "terms.duties.*.kind": { type: "code", values: ["delete"] },
          "terms.duties.*.items.*": { type: "code", values: ["urn:test:item"] },
          "terms.duties.*.by": { type: "date" },
        }),
        ...(relay || (changes && terms.purpose) ? { "terms.purpose": { type: "identifier" } } : {}),
      },
    },
    ...(changes
      ? {
          agreementEnd: (terms: import("../src/model/named-values.js").NamedValuesNode) =>
            terms.toObject().end as string | undefined,
        }
      : {}),
    renderTerms: options.renderTerms,
    onAgreement: options.onAgreement,
    agreementDelivery: options.agreementDelivery ?? "acceptor",
    intentForProposal: intent,
    onProposal:
      options.onProposal ??
      ((ctx) => ({
        type: "accept",
        intent: intent(ctx),
        ...(terms.purpose === "urn:purpose:research" && { selection: { option: "standard" } }),
        ...(delivery && delivery !== "single" && { delivery: deliveryIntent(ctx) }),
        ...(options.deliveryEvidence && { deliveryEvidence: options.deliveryEvidence }),
      })),
    ...(delivery &&
      delivery !== "deferred" && {
        onAgreement: (
          ctx: HandlerContext,
          agreement: import("../src/core/types.js").Agreement,
        ) => ({
          requiredOutcomes: options.requiredOutcomes ?? [],
          messages: [
            {
              kind: "deliver" as const,
              body: {
                ref: agreement.id,
                basis: { kind: "agreement", agreement: agreement.id },
                operation,
                output: {
                  answer: delivery === "changed" || delivery === "autonomous" ? "changed" : "known",
                },
              },
              intent: deliveryIntent(ctx),
            },
          ],
        }),
      }),
    ...(changes
      ? { intentForInvoke: (ctx: HandlerContext) => ({ ...intent(ctx), target: "urn:step:quote" }) }
      : {}),
    ...(options.legacyInvocation && { intentForInvoke: intent }),
    ...((options.allowRelease || (changes && terms.purpose)) && {
      onInvoke: options.onInvoke ?? (() => ({ type: "none" as const })),
    }),
  };
  const execute = vi.fn(
    async (): Promise<import("../src/runtime/operations.js").EffectResult> => ({
      conclusion: "completed",
      observed: {},
    }),
  );
  const stores = new Map<string, { store: StateStore; ledger: MemoryLedger | FileLedger }>();
  const offerorList: OwnListEntry[] = [{ party: offeree.party, tasks: [operation.id] }];
  if (options.mixed) offerorList.push({ party: other.party, tasks: [operation.id] });
  const current = {
    ...BASELINE,
    versions: { commitments: "0.2", ...(options.vocabularies && { "usage-control": "0.2" }) },
    vocabularies: options.vocabularies,
  };
  const open = async (who: typeof offeror, discoveryKey?: PinnedKey) => {
    const saved = stores.get(who.name) ?? {
      store: options.stateStore?.(who.name) ?? new MemoryStateStore(),
      ledger:
        options.fileLedger?.(who.name) ??
        new MemoryLedger({ segmentMaxEntries: options.segmentMaxEntries }),
    };
    stores.set(who.name, saved);
    const installed = who.name === offeree.name || options.adapter?.installed;
    const p = cast.get(who.name);
    const trust = await TrustStore.load(cast.trust.get(who.name));
    const mirror = who.name === offeror.name ? recordMirror : undefined;
    return AgentRuntime.create({
      identity: { actor: who.actor, party: who.party },
      actorKeys: [p.actorKey],
      mandateJws: p.mandateJws,
      representationJws: p.representationJws,
      accepted: options.mixed
        ? [CONFIG_ED25519, CONFIG_QUERY]
        : [installed ? wireId : CONFIG_ED25519],
      trust,
      handlers: [handler],
      ...(changes
        ? {
            effects: [{ id: "urn:test:adapter", execute, reconcile: options.reconcile ?? execute }],
          }
        : {}),
      core: { id: "urn:test:withdrawal", version: options.coreVersion ?? "1", kind: "scripted" },
      store: saved.store,
      ledger: saved.ledger,
      now,
      trackHandOff: options.trackHandOff ?? (!!mirror || changes),
      ...(changes
        ? {
            retention: {
              maxClosedConversations: 0,
              ...(options.closedRetentionMs !== undefined && {
                closedRetentionMs: options.closedRetentionMs,
              }),
              maxRetainedConversations: options.maxRetainedConversations ?? 5000,
            },
          }
        : {}),
      retainApprovalPrompts: changes || !!delivery,
      ...(keepRecord ? { recordPolicy: { period: "P30D" } } : {}),
      gates: {
        ...(delivery && { name: String }),
        resolver: new TrustResolver({
          principal: who.name,
          trust,
          ownList:
            who.name === offeror.name
              ? offerorList
              : [
                  { party: offeror.party, tasks: [operation.id] },
                  { party: other.party, tasks: [operation.id] },
                  { party: offeree.party, tasks: [operation.id] },
                ],
          name: String,
        }),
        recordMirror: mirror,
        ...(who.name === offeror.name && options.shown && { supplementaryEvidence: options.shown }),
        ...(options.adapter &&
          installed && {
            usageModel: new FixedUsageModel(),
          }),
        ...(changes ? { configuration: current } : {}),
        ...(options.mixed
          ? {
              configuration: changes ? current : BASELINE,
              configurations: { [CONFIG_QUERY]: changes ? BASELINE : current },
            }
          : {}),
        ...(relay ? { purposes: { [relayPurpose]: [relayClaimType] } } : {}),
        ...(discoveryKey && {
          webId: {
            resolve: async () => ({ ok: true, key: discoveryKey }),
            recipient: async () => undefined,
          },
        }),
      },
    });
  };
  const a = await open(offeror);
  const b = await open(offeree);
  const started = await a.startNegotiation({
    peer: { actor: offeree.actor, party: offeree.party },
    operation,
    terms: relay ? { ...terms, purpose: relayPurpose } : terms,
    models: [],
    discover: false,
    configuration: wireId,
  });
  expect(started.outbound.length, started.reason ?? started.detail).toBe(1);
  const offer = required(started.outbound[0]);
  expect(offer.message.kind).toBe("propose");
  const held = await b.receive(offer.wire);
  expect(held.disposition).toBe("pending-approval");
  const conversation = offer.conversation;
  const approval = (conversation = offer.conversation) =>
    cast.approval(offeree.name, required(b.pendingApprovals()[0]).actionDigest, conversation);
  const approveAccept = async (conversation = offer.conversation) => {
    const result = await b.submitApproval(await approval(conversation));
    const accept = required(result.outbound[0]);
    expect(accept.message.kind).toBe("accept");
    return accept;
  };
  return {
    cast,
    a,
    b,
    offer,
    offerDigest: (offer.message as Message<"propose">).body.termsDigest,
    conversation,
    approveAccept,
    execute,
    approval,
    open,
    stores,
    offerorList,
    other,
    advance: (ms: number) => {
      time += ms;
    },
    now,
    deliveryIntent: deliveryIntent({ peer: offeror, conversation: { id: conversation } }),
    instruction: (action: "stop" | "resume", sequence: number) =>
      signPrincipalInstruction(cast.get(offeree.name).ownerKey, {
        type: "PrincipalInstruction",
        action,
        sequence,
        issuer: offeree.party,
        actor: offeree.actor,
        issuedAt: now().toISOString(),
        validUntil: new Date(time + 3600_000).toISOString(),
      }),
  };
}

const quote = { price: 450, currency: "GBP" };
type DutyInstaller = { installAgreementDuties(agreement: unknown): void };

async function pair(
  mixed = false,
  maxRetainedConversations?: number,
  vocabularies: string[] = [],
  terms: JsonObject = quote,
  onAgreement?: OperationHandler["onAgreement"],
) {
  const f = await fixture(terms, undefined, false, true, true, {
    segmentMaxEntries: 1,
    mixed,
    thirdOfferor: mixed,
    maxRetainedConversations,
    onAgreement,
    ...(vocabularies.length && { vocabularies }),
  });
  const ledger = (who: typeof offeror) => required(f.stores.get(who.name)).ledger;
  const state = (who: typeof offeror, digest: string) =>
    agreementState(ledger(who).entries(), digest, f.now().toISOString());
  const offerChange = async (terms: JsonObject) => {
    const result = await f.a.startNegotiation({
      peer: offeree,
      operation,
      terms,
      models: [],
      discover: false,
      configuration: CONFIG_ED25519,
    });
    expect(result.outbound.length, result.reason ?? result.detail).toBe(1);
    const offer = required(result.outbound[0]);
    expect(offer.message).toMatchObject({
      kind: "propose",
      body: { terms, termsDigest: digestOf(terms) },
    });
    expect(await f.b.receive(offer.wire)).toMatchObject({ disposition: "pending-approval" });
    return offer;
  };
  const propose = async (terms: JsonObject) =>
    f.approveAccept((await offerChange(terms)).conversation);
  const accept = await f.approveAccept();
  const receipt = required((await f.a.receive(accept.wire)).outbound[0]);
  expect(receipt.message).toMatchObject({
    kind: "receipt",
    body: { ref: digestOf(accept.message) },
  });
  expect(await f.b.receive(receipt.wire)).toMatchObject({ disposition: "accepted" });
  const step = (conversation: string, purpose?: string) =>
    f.b.invokeUnderAgreement({ conversation, operation, input: {}, purpose });
  return {
    ...f,
    accept,
    receipt,
    vocabularies,
    state,
    ledger,
    offerChange,
    propose,
    step,
    change: () => propose({ ...quote, replaces: [f.offerDigest] }),
  };
}

it("defaults to 0.1 and opts into commitments independently", () => {
  expect(profileVersion(BASELINE, "commitments")).toBe("0.1");
  const selected = { ...BASELINE, versions: { commitments: "0.2", "usage-control": "0.2" } };
  expect(baselineRegistry().check(selected)).toEqual([]);
  expect(profileVersion(selected, "authority")).toBe("0.1");
});

const otherQuote = { ...quote, validUntil: "2026-11-14T09:00:00Z" };

it.each([
  "0.1",
  "0.2",
])("keeps our offer when the peer uses its identifier (%s)", async (version) => {
  const onAgreement = vi.fn<NonNullable<OperationHandler["onAgreement"]>>(() => ({
    requiredOutcomes: [],
  }));
  const f = await fixture(quote, undefined, false, version === "0.2", true, { onAgreement });
  try {
    const message = f.offer.message as Message<"propose">;
    const before = f.a.conversation(f.conversation);
    const otherConversation = "urn:test:other-conversation";
    const peer = f.cast.get(offeree.name);
    const wire = await craftSigned(peer, {
      ...message,
      conversation: otherConversation,
      from: { actor: offeree.actor, onBehalfOf: offeree.party },
      to: { actor: offeror.actor, party: offeror.party },
      evidence: [{ role: "representation", format: "jws-compact", value: peer.representationJws }],
      body: { ...message.body, terms: otherQuote, termsDigest: digestOf(otherQuote) },
    });
    const refused = await f.a.receive(wire);
    expect.soft(refused.disposition).toBe("rejected");
    expect.soft(refused.reason).toBe("replay-conflict");
    expect.soft(refused.outbound).toHaveLength(0);
    expect.soft(f.a.conversation(otherConversation)).toBeUndefined();
    expect.soft(f.a.conversation(f.conversation)).toEqual(before);
    expect.soft(f.a.pendingApprovals()).toEqual([]);
    expect.soft(f.a["state"].seen[message.id]).toBeUndefined();

    const accept = await f.approveAccept();
    const { agreement } = (accept.message as Message<"accept">).body;
    expect.soft((await f.a.receive(accept.wire)).disposition).toBe("accepted");
    expect.soft(f.a["state"].agreements[agreement]?.terms).toEqual(quote);
    const performance = onAgreement.mock.calls.find(([, , role]) => role === "offeror");
    expect.soft(performance?.[1].terms).toEqual(quote);
    expect.soft(f.a["state"].recordMessages[message.id]?.direction).toBe("out");
    expect.soft(digestOf(f.a["retainedMessageViews"].get(message.id))).toBe(digestOf(message));
  } finally {
    f.a.close();
    f.b.close();
  }
});

it.each([
  "0.1",
  "0.2",
])("refuses acceptance when the saved terms differ from the offer (%s)", async (version) => {
  const onAgreement = vi.fn<NonNullable<OperationHandler["onAgreement"]>>(() => ({
    requiredOutcomes: [],
  }));
  const f = await fixture(quote, undefined, false, version === "0.2", true, { onAgreement });
  try {
    f.a["setDomain"](`_offer:${f.offer.id}`, otherQuote, f.conversation);
    const accept = await f.approveAccept();
    const { agreement } = (accept.message as Message<"accept">).body;
    const result = await f.a.receive(accept.wire);
    expect.soft(result.reason).toBe("protocol-violation");
    expect.soft(f.a["state"].agreements[agreement]).toBeUndefined();
    expect.soft(onAgreement.mock.calls.some(([, , role]) => role === "offeror")).toBe(false);
    expect.soft(f.a.pendingApprovals()).toEqual([]);
  } finally {
    f.a.close();
    f.b.close();
  }
});

it("keeps the terms that went out when the caller changes its own object later", async () => {
  const terms = { ...quote };
  const f = await fixture(terms, undefined, false, false, true, {
    onAgreement: () => ({ requiredOutcomes: [] }),
  });
  try {
    terms.price = 900;
    const accept = await f.approveAccept();
    expect((await f.a.receive(accept.wire)).disposition).toBe("accepted");
    const { agreement } = (accept.message as Message<"accept">).body;
    expect(f.a["state"].agreements[agreement]?.terms).toEqual(quote);
  } finally {
    f.a.close();
    f.b.close();
  }
});

it.each([
  "0.1",
  "0.2",
])("keeps a received offer in its own conversation after replay expiry (%s)", async (version) => {
  const f = await fixture(quote, undefined, false, version === "0.2", true);
  try {
    const key = `_offer:${f.offer.id}`;
    const saved = f.b["state"].domain[key];
    const before = f.b.conversation(f.conversation);
    f.b["forgetReplay"](f.offer.id);
    const message = f.offer.message as Message<"propose">;
    const wire = await craftSigned(f.cast.get(offeror.name), {
      ...message,
      conversation: "urn:test:other-conversation",
      body: { ...message.body, terms: otherQuote, termsDigest: digestOf(otherQuote) },
    });
    const refused = await f.b.receive(wire);
    expect.soft(refused.reason).toBe("replay-conflict");
    expect.soft(f.b["state"].domain[key]).toEqual(saved);
    expect.soft(f.b.conversation(f.conversation)).toEqual(before);
    expect.soft(f.b.pendingApprovals()).toHaveLength(1);
  } finally {
    f.a.close();
    f.b.close();
  }
});

it("reserves an outbound identifier kept only in the record even without an inbound conversation", async () => {
  const f = await fixture(quote);
  try {
    expect(await f.a.receive(f.offer.wire)).toMatchObject({ reason: "wrong-audience" });
    const accept = await f.approveAccept();
    const id = f.offer.id;
    const before = f.a.conversation(f.conversation);
    const record = f.a["state"].recordMessages[id];
    delete f.a["state"].outbox[id];
    const wire = await craftSigned(f.cast.get(offeree.name), {
      ...accept.message,
      id,
      conversation: "urn:test:other-conversation",
    });
    const refused = await f.a.receive(wire);
    expect.soft(refused.reason).toBe("replay-conflict");
    expect.soft(refused.outbound).toHaveLength(0);
    expect.soft(f.a["state"].seen[id]).toBeUndefined();
    expect.soft(f.a["state"].recordMessages[id]).toEqual(record);
    expect.soft(f.a.conversation(f.conversation)).toEqual(before);
  } finally {
    f.a.close();
    f.b.close();
  }
});

it.each([
  false,
  true,
])("uses each conversation's version across restart with default 0.2 = %s", async (changes) => {
  const f = await fixture(quote, undefined, false, changes, true, { mixed: true });
  const c = await f.open(f.other);
  const second = required(
    (
      await f.a.startNegotiation({
        peer: f.other,
        operation,
        terms: quote,
        models: [],
        discover: false,
        configuration: CONFIG_QUERY,
      })
    ).outbound[0],
  );
  const held = await c.receive(second.wire);
  const approval = await f.cast.approval(
    f.other.name,
    required(held.pendingApproval).actionDigest,
    second.conversation,
  );
  const accept = await f.approveAccept();
  const otherAccept = required((await c.submitApproval(approval)).outbound[0]);
  f.a.close();
  f.b.close();
  c.close();
  const a = await f.open(offeror);
  const b = await f.open(offeree);
  const other = await f.open(f.other);
  for (const [peer, message, current] of [
    [other, otherAccept, !changes],
    [b, accept, changes],
  ] as const) {
    const result = await a.receive(message.wire);
    expect(result.disposition).toBe("accepted");
    expect(result.outbound.map((o) => o.message.kind)).toEqual(current ? ["receipt"] : []);
    expect(a.conversation(message.conversation)?.agreementDigest).toBe(
      current ? f.offerDigest : undefined,
    );
    if (current)
      expect((await peer.receive(required(result.outbound[0]).wire)).disposition).toBe("accepted");
  }
  a.close();
  b.close();
  other.close();
});

it("admits change terms only under the new message context", async () => {
  const f = await pair();
  const offer = await f.offerChange({ replaces: [f.offerDigest], nothingFurtherDue: true });
  expect(f.a.disclosureHold(offer.id)).toEqual({ protected: false, holds: true });
  if (!("jsonld" in offer.wire)) throw new Error("Expected RDF");
  const doc = JSON.parse(offer.wire.jsonld);
  expect(doc["@context"]).toBe(ANSWERABLE_CHANGE_CONTEXT);
  for (const context of [ANSWERABLE_CONTEXT, ANSWERABLE_REFUSAL_CONTEXT])
    expect(
      await readDocument(JSON.stringify({ ...doc, "@context": context }), "application/ld+json"),
    ).toMatchObject({ ok: false });
  f.a.close();
  f.b.close();
});

it("renders the other party's terms in words or on separate lines", async () => {
  for (const renderTerms of [
    undefined,
    (terms: import("../src/model/named-values.js").NamedValuesNode) =>
      `Pay ${terms.toObject().price} pounds`,
  ]) {
    const f = await fixture(quote, undefined, false, true, true, { renderTerms });
    const prompt = f.b.approvalPrompt(required(f.b.pendingApprovals()[0]).actionDigest);
    expect(prompt?.split("Their words (untrusted)")).toHaveLength(2);
    expect(prompt).not.toContain("Terms are");
    expect(prompt).toContain(renderTerms ? "Pay 450 pounds" : "price = 450\ncurrency = GBP");
    f.a.close();
    f.b.close();
  }
});

it("refuses an offer with a purpose that only the payment document has", async () => {
  const terms = {
    service: "Translation",
    validFrom: "2026-11-13T09:00:00Z",
    validUntil: "2026-11-14T09:00:00Z",
    compensation: { payee: "urn:payee:alice", amount: "5", currency: "GBP" },
  };
  const f = await fixture(terms, undefined, false, true, true, { delivery: "both" });
  // The signed document adds a purpose, and the plain fields beside it say nothing about it.
  const { payment } = await withPaymentOffer({ ...terms, purpose: "urn:purpose:hidden" });
  const { message } = f.offer;
  if (message.kind !== "propose") throw new Error("Expected an offer");
  const conversation = "urn:test:conversation:purpose";
  const changed = { ...terms, payment: required(payment) };
  const wire = await craftSigned(f.cast.get(offeror.name), {
    ...message,
    id: "urn:test:offer:purpose",
    conversation,
    body: { ...message.body, terms: changed, termsDigest: digestOf(changed) },
  });
  const { outbound } = await f.b.receive(wire);
  expect(outbound[0]?.message).toMatchObject({
    kind: "refuse",
    body: { reason: "protocol-violation" },
  });
  f.a.close();
  f.b.close();
});

it.each([
  -1000, 500, 2000,
])("bounds a verified change receipt with clock offset %s", async (offset) => {
  const f = await pair();
  const change = await f.change();
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  const createdAt = new Date(f.now().getTime() + offset).toISOString();
  f.advance(1000);
  const wire = await craftSigned(f.cast.get(offeror.name), { ...receipt.message, createdAt });
  expect((await f.b.receive(wire)).disposition).toBe("accepted");
  expect(f.state(offeree, f.offerDigest)).toMatchObject({
    status: "replaced",
    at: offset < 0 ? change.message.createdAt : offset > 1000 ? f.now().toISOString() : createdAt,
  });
  f.a.close();
  f.b.close();
});

it("keeps the acceptance receipt while the offer remains in the record after an early end", async () => {
  const f = await pair();
  const end = await f.propose({ replaces: [f.offerDigest], nothingFurtherDue: true });
  const receipt = required((await f.a.receive(end.wire)).outbound[0]);
  await f.a.markHandedOff([required(end.message.inReplyTo), receipt.id]);
  await f.a.closeConversation(end.conversation, "settled");
  const keptFor = DEFAULT_LIMITS.maxMessageLifetimeMs + 2 * DEFAULT_LIMITS.maxClockSkewMs;
  f.advance(keptFor - 1);
  await f.a.compact();
  expect((await f.a.receive(end.wire)).outbound[0]?.wire).toEqual(receipt.wire);
  f.advance(2);
  await f.a.compact();
  expect((await f.a.receive(end.wire)).outbound[0]?.wire).toEqual(receipt.wire);
  f.advance(keptFor + 1);
  await f.a.compact();
  expect(f.a.conversation(end.conversation)).toBeUndefined();
  expect((await f.a.receive(end.wire)).outbound[0]?.wire).toEqual(receipt.wire);
  f.a.close();
  f.b.close();
});

it("changes terms after a lost receipt, performs under the new terms and ends early", async () => {
  const f = await pair();
  const change = await f.propose({
    ...quote,
    replaces: [f.offerDigest],
    validUntil: "2026-11-13T09:00:20Z",
  });
  const digest = (change.message as Message<"accept">).body.termsDigest;
  const pending = { status: "pending", acceptDigest: digestOf(change.message) };
  expect(f.state(offeree, f.offerDigest)).toMatchObject(pending);
  expect(f.state(offeree, digest)).toMatchObject(pending);
  expect(f.b.agreementsHoldingRecord()).toHaveLength(2);
  expect(f.b.workHoldingRecord()).toContainEqual({
    kind: "agreement change",
    conversation: change.conversation,
    since: change.message.createdAt,
  });
  const periods = () =>
    recordPeriods(f.ledger(offeree).entries(), buildRecordPolicy({ period: "P30D" }), {
      at: f.now().toISOString(),
    });
  const original = required(records(f.ledger(offeree), "agreement")[0]);
  expect(periods().find((p) => p.seq === original.seq)?.heldBy).toBe("agreement");
  expect(await f.step(f.conversation)).toMatchObject({
    disposition: "pending-agreement",
    outbound: [],
  });
  expect(await f.step(change.conversation)).toMatchObject({
    disposition: "pending-agreement",
    outbound: [],
  });
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  expect(f.state(offeror, f.offerDigest)).toMatchObject({ status: "replaced", by: digest });
  expect(f.state(offeror, digest)).toMatchObject({ status: "in-effect" });
  const wrong = {
    ...(receipt.message as Message<"receipt">),
    id: "urn:test:wrong",
    body: {
      ...(receipt.message as Message<"receipt">).body,
      ref: digestOf("other"),
    },
  };
  await f.b.receive(await craftSigned(f.cast.get(offeror.name), wrong));
  expect(f.state(offeree, digest)).toMatchObject(pending);
  await f.b.markHandedOff([change.id]);
  f.advance(60_000);
  expect((await f.b.recover()).outbound).toContainEqual(change);
  const retry = await f.a.receive(change.wire);
  expect(retry.outbound[0]?.wire).toEqual(receipt.wire);
  const settled = await f.b.receive(receipt.wire);
  expect(f.state(offeree, f.offerDigest)).toMatchObject({
    status: "replaced",
    by: digest,
    at: receipt.message.createdAt,
  });
  expect(f.state(offeree, digest)).toMatchObject({ status: "in-effect" });
  expect(f.b.workHoldingRecord().some((w) => w.kind === "agreement change")).toBe(false);
  expect(periods().find((p) => p.seq === original.seq)?.heldBy).toBeUndefined();
  expect(settled.outbound).toHaveLength(1);
  expect(settled.outbound[0]?.message).toMatchObject({
    kind: "invoke",
    body: { basis: { kind: "agreement", agreement: digest } },
  });
  expect(await f.step(f.conversation)).toMatchObject({ reason: "no-agreement", outbound: [] });
  const end = await f.propose({ replaces: [digest], nothingFurtherDue: true });
  const answer = required((await f.a.receive(end.wire)).outbound[0]);
  expect(f.state(offeror, digest)).toMatchObject({ status: "ended" });
  await f.b.receive(answer.wire);
  expect(f.state(offeree, digest)).toMatchObject({ status: "ended" });
  expect(await f.step(change.conversation)).toMatchObject({ reason: "no-agreement", outbound: [] });
  expect(f.b.agreementsHoldingRecord()).toHaveLength(0);
  f.a.close();
  f.b.close();
});

it("repeats only a byte-identical accept after envelope expiry and settles on the late receipt", async () => {
  const f = await pair();
  const change = await f.change();
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  f.advance(23 * 3_600_000);
  await f.a.compact();
  await f.b.compact();
  expect((await f.b.recover()).outbound).toContainEqual(change);
  expect((await f.a.receive(change.wire)).outbound[0]?.wire).toEqual(receipt.wire);
  expect((await f.b.receive(receipt.wire)).disposition).toBe("accepted");
  expect(f.state(offeree, f.offerDigest)).toMatchObject({ status: "replaced" });
  f.a.close();
  f.b.close();
});

it("rejects malformed change terms and an unrelated signed receipt", async () => {
  const f = await pair();
  const invalid: JsonObject[] = [
    { replaces: [] },
    { nothingFurtherDue: true },
    { replaces: [f.offerDigest], nothingFurtherDue: false },
  ];
  for (const terms of invalid) {
    expect(
      await f.a.startNegotiation({
        peer: offeree,
        operation,
        terms,
        models: [],
        discover: false,
        configuration: CONFIG_ED25519,
      }),
    ).toMatchObject({ reason: "invalid-terms", outbound: [] });
  }
  const change = await f.change();
  const answer = required((await f.a.receive(change.wire)).outbound[0]);
  const fake = {
    ...answer.message,
    id: "urn:test:unrelated",
    from: { actor: offeree.actor, onBehalfOf: offeree.party },
  };
  expect(await f.b.receive(await craftSigned(f.cast.get(offeree.name), fake))).toMatchObject({
    disposition: "rejected",
  });
  expect(f.state(offeree, f.offerDigest)).toMatchObject({ status: "pending" });
  expect((await f.b.receive(answer.wire)).disposition).toBe("accepted");
  f.a.close();
  f.b.close();
});

it("refuses an accept with a changed terms digest and an altered redelivery", async () => {
  const f = await pair();
  const change = await f.change();
  const msg = change.message as Message<"accept">;
  const altered = await craftSigned(f.cast.get(offeree.name), {
    ...msg,
    body: { ...msg.body, termsDigest: digestOf("different") },
  });
  const rejected = await f.a.receive(altered);
  expect(rejected).toMatchObject({ reason: "terms-digest-mismatch" });
  expect(rejected.outbound[0]?.message).toMatchObject({ kind: "refuse", body: { ref: change.id } });
  f.a.close();
  f.b.close();
  const g = await pair();
  const original = await g.change();
  const changed = await craftSigned(g.cast.get(offeree.name), {
    ...original.message,
    id: original.id,
    body: { ...msg.body, termsDigest: digestOf("different") },
  });
  expect((await g.a.receive(original.wire)).outbound[0]?.message.kind).toBe("receipt");
  expect(await g.a.receive(changed)).toMatchObject({ reason: "replay-conflict", outbound: [] });
  g.a.close();
  g.b.close();
});

it("reads expiry from the handler's term at the step, and refuses late new acceptances", async () => {
  const f = await fixture(
    { ...quote, end: "2026-11-13T09:00:20Z", validUntil: "2026-11-13T09:00:20Z" },
    undefined,
    false,
    true,
  );
  const accept = await f.approveAccept();
  f.advance(20_000);
  expect(await f.a.receive(accept.wire)).toMatchObject({ reason: "expired" });
  expect(
    await f.b.invokeUnderAgreement({ conversation: f.conversation, operation, input: {} }),
  ).toMatchObject({ reason: "expired", outbound: [] });
  expect(f.b.agreementsHoldingRecord()).toEqual([]);
  expect(
    agreementState(
      required(f.stores.get(offeree.name)).ledger.entries(),
      f.offerDigest,
      f.now().toISOString(),
    ),
  ).toMatchObject({ status: "expired", at: "2026-11-13T09:00:20Z" });
  f.a.close();
  f.b.close();
});

it("allows a second change to resolve a pending one only by naming both terms digests", async () => {
  const f = await pair();
  const change = await f.change();
  const digest = (change.message as Message<"accept">).body.termsDigest;
  const lost = required((await f.a.receive(change.wire)).outbound[0]);
  // Only the party still waiting for the lost receipt can propose both digests.
  const start = await f.b.startNegotiation({
    peer: offeror,
    operation,
    terms: { ...quote, replaces: [f.offerDigest, digest] },
    models: [],
    discover: false,
    configuration: CONFIG_ED25519,
  });
  const offer = required(
    (await f.b.submitApproval(await f.approval(start.conversation))).outbound[0],
  );
  const resolved = required((await f.a.receive(offer.wire)).outbound[0]);
  expect(resolved.message.kind).toBe("accept");
  const received = await f.b.receive(resolved.wire);
  expect(received.reason).toBeUndefined();
  const receipt = required(received.outbound[0]);
  await f.a.receive(receipt.wire);
  await f.b.receive(lost.wire);
  for (const who of [offeror, offeree]) {
    const by = (resolved.message as Message<"accept">).body.termsDigest;
    expect(f.state(who, f.offerDigest)).toMatchObject({ status: "replaced", by });
    expect(f.state(who, digest)).toMatchObject({ status: "replaced", by });
    expect(f.state(who, by)).toMatchObject({ status: "in-effect" });
  }
  f.a.close();
  f.b.close();
});

it("allows a proposal naming a pending digest but requires both sides to accept it", async () => {
  const f = await pair();
  const change = await f.change();
  const offer = await f.offerChange({
    ...quote,
    validUntil: "2026-12-01T00:00:00Z",
    replaces: [f.offerDigest],
  });
  expect(await f.b.submitApproval(await f.approval(offer.conversation))).toMatchObject({
    reason: "no-agreement",
    outbound: [],
  });
  expect(f.state(offeree, termsOf(change))).toMatchObject({ status: "pending" });
});

it("refuses unknown or ended terms and a change that drops a party", async () => {
  const f = await pair();
  const offer = f.offer.message as Message<"propose">;
  const send = async (id: string, digest: string, party = offeror.party) => {
    const terms = { ...quote, replaces: [digest] };
    return f.b.receive(
      await craftSigned(f.cast.get(offeror.name), {
        ...offer,
        id,
        conversation: `${id}:conversation`,
        from: { actor: offeror.actor, onBehalfOf: party },
        body: { ...offer.body, terms, termsDigest: digestOf(terms) },
      }),
    );
  };
  expect(
    await f.a.startNegotiation({
      peer: offeree,
      operation,
      terms: { ...quote, replaces: [f.offerDigest, digestOf("unknown")] },
      models: [],
      discover: false,
      configuration: CONFIG_ED25519,
    }),
  ).toMatchObject({ reason: "protocol-violation", outbound: [] });
  expect(await send("urn:test:unknown", digestOf("unknown"))).toMatchObject({
    reason: "protocol-violation",
  });
  expect(await send("urn:test:party", f.offerDigest, "urn:party:other")).toMatchObject({
    reason: "not-authorised",
  });
  await f.b.recordAgreementEnded(
    required(f.b.conversation(f.conversation)?.agreement),
    "the service was completed",
  );
  expect(await send("urn:test:ended", f.offerDigest)).toMatchObject({
    reason: "protocol-violation",
  });
  expect(await f.step(f.conversation)).toMatchObject({ reason: "no-agreement", outbound: [] });
  f.a.close();
  f.b.close();
});

it("does not propose a settled predecessor even alongside its successor", async () => {
  const f = await pair();
  const change = await f.change();
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  await f.b.receive(receipt.wire);
  expect(
    await f.a.startNegotiation({
      peer: offeree,
      operation,
      models: [],
      discover: false,
      configuration: CONFIG_ED25519,
      terms: { ...quote, replaces: [f.offerDigest, termsOf(change)] },
    }),
  ).toMatchObject({ reason: "protocol-violation", outbound: [] });
});

it("stops a queued proposal when its replacement target has ended", async () => {
  const f = await pair();
  const offer = await f.offerChange({ ...quote, replaces: [f.offerDigest] });
  await f.a.recordAgreementEnded(required(f.a.conversation(f.conversation)?.agreement), "done");
  expect(f.a.undeliveredOutbound().map(({ id }) => id)).not.toContain(offer.id);
  expect(
    await f.a.outboundVerifier().checkTransmission({
      messageId: offer.id,
      wireDigest: wireDigest(offer.wire),
      binding: "test",
      externalId: offer.id,
    }),
  ).toMatchObject({ status: "refused", reason: "protocol-violation" });
  const accept = await f.approveAccept(offer.conversation);
  expect(await f.a.receive(accept.wire)).toMatchObject({ reason: "no-agreement" });
});

it("refuses a change naming only a third party's agreement", async () => {
  const f = await pair(true);
  const c = await f.open(f.other);
  const terms = { ...quote, replaces: [f.offerDigest] };
  const offer = f.offer.message as Message<"propose">;
  const wire = await craftSigned(f.cast.get(f.other.name), {
    ...offer,
    id: "urn:test:third-party",
    conversation: "urn:test:third-party:conversation",
    from: { actor: f.other.actor, onBehalfOf: f.other.party },
    body: { ...offer.body, terms, termsDigest: digestOf(terms) },
  });
  expect(await f.b.receive(wire)).toMatchObject({ reason: "protocol-violation" });
  expect(
    await c.startNegotiation({
      peer: offeree,
      operation,
      terms,
      models: [],
      discover: false,
      configuration: CONFIG_ED25519,
    }),
  ).toMatchObject({ reason: "protocol-violation", outbound: [] });
});

const service = "https://answerableagents.org/ns/purpose/service-provision";
const credit = "https://w3id.org/jeswr/awp#purpose/credit-assessment";
const marketing = "https://answerableagents.org/ns/purpose/marketing";
const schemes = ["uses", "purposes", "purposes/mortgage"].map(
  (name) => `https://answerableagents.org/ns/vocab/${name}/0.1`,
);

it.each([
  [service, credit, schemes, true],
  ["https://answerableagents.org/ns/purpose/credit-checking", credit, schemes, true],
  [service, credit, schemes.slice(0, 2), false],
  [credit, service, schemes, false],
  [service, marketing, schemes, false],
  [undefined, service, schemes, false],
  ["urn:purpose:unknown", service, schemes, false],
  ["urn:purpose:unknown", "urn:purpose:unknown", [], true],
  [service, service, [], true],
  [service, undefined, schemes, true],
] as const)("checks agreement purpose %s against %s in the selected schemes", async (agreed, purpose, versions, allowed) => {
  const f = await pair(false, undefined, [...versions], {
    ...quote,
    ...(agreed && { purpose: agreed }),
  });
  const result = await f.step(f.conversation, purpose);
  if (allowed) {
    const step = required(result.outbound[0]);
    expect(await f.a.receive(step.wire)).toMatchObject({ admitted: true });
  } else {
    expect(result).toMatchObject({ reason: "purpose-not-permitted", outbound: [] });
    const step = required((await f.step(f.conversation)).outbound[0]);
    const wire = await craftSigned(f.cast.get(offeree.name), {
      ...step.message,
      body: { ...step.message.body, purpose },
    });
    expect(await f.a.receive(wire)).toMatchObject({ reason: "purpose-not-permitted" });
  }
  f.a.close();
  f.b.close();
});

it("leaves an invocation's purpose alone under commitments 0.1", async () => {
  const f = await fixture(quote, undefined, false, false, false, { legacyInvocation: true });
  await f.a.receive((await f.approveAccept()).wire);
  const result = await f.a.invokeUnderAgreement({
    conversation: f.conversation,
    operation,
    input: {},
    purpose: operation.id,
  });
  expect(result.outbound[0]?.message, JSON.stringify(result)).toMatchObject({
    kind: "invoke",
    body: { purpose: operation.id },
  });
  expect((await f.b.receive(required(result.outbound[0]).wire)).reason).toBe(
    "unsupported-operation",
  );
});

it("a proposed purpose takes effect only on acceptance", async () => {
  const f = await pair(false, undefined, schemes, { ...quote, purpose: service });
  const offer = await f.offerChange({ ...quote, purpose: marketing, replaces: [f.offerDigest] });
  expect(await f.step(f.conversation, marketing)).toMatchObject({
    reason: "purpose-not-permitted",
    outbound: [],
  });
  const change = await f.approveAccept(offer.conversation);
  expect(await f.step(change.conversation, marketing)).toMatchObject({
    disposition: "pending-agreement",
  });
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  const result = await f.b.receive(receipt.wire);
  expect(result.outbound[0]?.message).toMatchObject({
    kind: "invoke",
    body: { purpose: marketing },
  });
  expect(await f.a.receive(required(result.outbound[0]).wire)).toMatchObject({
    disposition: "accepted",
  });
});

it("checks the old agreement again when approval arrives and before dispatch of queued work", async () => {
  const f = await pair();
  const queued = required((await f.step(f.conversation)).outbound[0]);
  const change = await f.change();
  expect(f.b.undeliveredOutbound().map((m) => m.id)).not.toContain(queued.id);
  const request = {
    messageId: queued.id,
    wireDigest: wireDigest(queued.wire),
    binding: "test",
    externalId: queued.id,
  };
  expect(await f.b.outboundVerifier().checkTransmission(request)).toMatchObject({
    status: "waiting",
    reason: "pending-agreement",
  });
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  await f.b.receive(receipt.wire);
  expect(f.b.undeliveredOutbound().map((m) => m.id)).not.toContain(queued.id);
  expect(await f.b.outboundVerifier().checkTransmission(request)).toMatchObject({
    reason: "no-agreement",
  });
  expect(await f.step(f.conversation)).toMatchObject({ reason: "no-agreement" });
  f.a.close();
  f.b.close();
});

const transmitRequest = (out: OutboundMessage) => ({
  messageId: out.id,
  wireDigest: wireDigest(out.wire),
  binding: "test",
  externalId: out.id,
});
const listed = (runtime: AgentRuntime) =>
  runtime.agreementMessages().map(({ id, state }) => ({ id, state }));

it("lists a step that waits until a binding has taken it, also across a restart", async () => {
  const f = await pair();
  const change = await f.change();
  const held = await f.step(change.conversation);
  expect(held).toMatchObject({
    disposition: "pending-agreement",
    conversation: change.conversation,
  });
  const id = required(held.messageId);
  expect(f.b.holdsForAgreement).toBe(true);
  expect(listed(f.b)).toEqual([{ id, state: "waiting" }]);

  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  const released = required((await f.b.receive(receipt.wire)).outbound[0]);
  expect(released.id).toBe(id);
  f.b.close();
  const b = await f.open(offeree);
  const [due] = b.agreementMessages();
  if (due?.state !== "due") throw new Error("The released step is not listed as due");
  expect(due.message).toMatchObject({ id, conversation: change.conversation });
  expect(due.message.wire).toEqual(released.wire);

  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
  expect(await b.transmit(transmitRequest(due.message), { send })).toMatchObject({
    status: "sent",
  });
  expect(send).toHaveBeenCalledTimes(1);
  expect(b.agreementMessages()).toEqual([]);
  f.a.close();
  b.close();
});

it.each([
  ["before transmit", 3],
  ["after preflight", 3],
  ["after preflight", 1],
] as const)("retries an agreement delivery when its adapter goes missing %s (maxAttempts: %i)", async (when, maxAttempts) => {
  const f = await fixture(quote, undefined, false, true, true, {
    allowRelease: true,
    onAgreement: () => ({ requiredOutcomes: ["peer"] }),
    onInvoke: (ctx) => ({
      type: "deliver",
      output: {},
      intent: {
        action: "use",
        operation: operation.id,
        target: "urn:step:quote",
        recipient: ctx.peer.party,
        conversation: ctx.conversation.id,
        parameters: {},
      },
    }),
  });
  try {
    const accept = await f.approveAccept();
    const receipt = required((await f.a.receive(accept.wire)).outbound[0]);
    expect(await f.b.receive(receipt.wire)).toMatchObject({ disposition: "accepted" });
    expect(
      agreementState(
        required(f.stores.get(offeree.name)).ledger.entries(),
        f.offerDigest,
        f.now().toISOString(),
      ),
    ).toMatchObject({ status: "in-effect" });
    const invocation = required(
      (
        await f.a.invokeUnderAgreement({
          conversation: f.conversation,
          operation,
          input: {},
        })
      ).outbound[0],
    );
    const result = await f.b.receive(invocation.wire);
    expect(result.outbound).toMatchObject([{ kind: "deliver" }]);
    const delivery = required(result.outbound[0]);
    const retries = new AgreementRetries(f.b, f.now);
    expect(retries.nextDue()?.id).toBe(delivery.id);

    const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
    const store = required(f.stores.get(offeree.name)).store;
    const save = store.save.bind(store);
    using saving = vi.spyOn(store, "save").mockImplementation((state) => {
      save(state);
      if (when === "after preflight" && state.transmissions[delivery.id]?.status === "attempting")
        adapter.missing = CONFIG_ED25519;
    });
    if (when === "before transmit") adapter.missing = CONFIG_ED25519;
    retries.attempted(delivery.id);
    expect
      .soft(await f.b.transmit(transmitRequest(delivery), { send, maxAttempts }))
      .toMatchObject({
        status: "refused",
        reason: "unsupported-configuration",
      });
    expect.soft(send).not.toHaveBeenCalled();
    expect.soft(listed(f.b)).toContainEqual({ id: delivery.id, state: "due" });

    saving.mockRestore();
    adapter.missing = undefined;
    expect(retries.nextDue()).toBeUndefined();
    f.advance(AGREEMENT_RETRY_DELAY.first);
    const due = retries.nextDue();
    expect(due?.id).toBe(delivery.id);
    expect(await f.b.transmit(transmitRequest(required(due)), { send, maxAttempts })).toMatchObject(
      {
        status: "sent",
      },
    );
    expect(send).toHaveBeenCalledOnce();
    // Each attempt has its own number. One that reached no provider does not count for the limit.
    const [record] = f.b.transmissions().filter(({ messageId }) => messageId === delivery.id);
    expect([record?.attempts, record?.unsent]).toEqual(
      when === "after preflight" ? [2, 1] : [1, undefined],
    );
    expect(listed(f.b)).toEqual([]);
  } finally {
    adapter.missing = undefined;
    f.a.close();
    f.b.close();
  }
});

it("sends a saved message after a restart with its configuration only in the host's list", async () => {
  const id = "usage-control-human-approval";
  const configuration = alternativeWireId(id);
  const selected = {
    ...BASELINE,
    id,
    pilotConfiguration: configuration,
    layers: { ...BASELINE.layers, "usage-control": "human-approval" },
  };
  const f = await fixture(quote, undefined, false, false, false, { trackHandOff: true });
  let sender = f.a;
  try {
    const options = sender["options"];
    sender.close();
    sender = await AgentRuntime.create({
      ...options,
      accepted: [...options.accepted, configuration],
      gates: { ...options.gates, configuration: selected },
    });
    const result = await sender.startNegotiation({
      peer: offeree,
      operation,
      terms: quote,
      models: [],
      discover: true,
      configuration,
    });
    expect(result.outbound, JSON.stringify(result)).toMatchObject([
      { kind: "describe", message: { configuration } },
    ]);
    const saved = required(result.outbound[0]);
    sender.close();
    sender = await AgentRuntime.create({
      ...options,
      gates: { ...options.gates, configurations: { [configuration]: selected } },
    });
    const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
    const sent = await sender.transmit(transmitRequest(saved), { send });
    expect(sent.status, JSON.stringify(sent)).toBe("sent");
    expect(send).toHaveBeenCalledOnce();
  } finally {
    sender.close();
    f.b.close();
  }
});

it.each([
  ["handed off", []],
  ["uncertain", []],
  ["stopped", ["due"]],
  ["refused", []],
] as const)("a due step that is %s", async (end, expected) => {
  const f = await pair();
  const change = await f.change();
  await f.step(change.conversation);
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  const step = required((await f.b.receive(receipt.wire)).outbound[0]);
  expect(listed(f.b)).toEqual([{ id: step.id, state: "due" }]);
  const send = vi.fn(async () => {
    throw new Error("connection lost");
  });
  if (end === "handed off") await f.b.markHandedOff([step.id]);
  if (end === "uncertain")
    expect(await f.b.transmit(transmitRequest(step), { send })).toMatchObject({
      status: "uncertain",
    });
  if (end === "stopped") {
    // The stop lands after the attempt is recorded and before anything is sent.
    const engine = f.b as unknown as {
      sendOutside(...args: unknown[]): Promise<unknown>;
      stopTransmissionBeforeIo(...args: unknown[]): Promise<unknown>;
    };
    vi.spyOn(engine, "sendOutside").mockImplementationOnce((request, _io, number, resend) =>
      engine.stopTransmissionBeforeIo(request, { number, resend }),
    );
    expect(await f.b.transmit(transmitRequest(step), { send })).toMatchObject({
      status: "refused",
      reason: "stopped-by-principal",
    });
  }
  if (end === "refused") {
    await f.b.recordAgreementEnded(
      required(f.b.conversation(change.conversation)?.agreement),
      "condition",
    );
    expect(await f.b.transmit(transmitRequest(step), { send })).toMatchObject({
      status: "refused",
      reason: "no-agreement",
    });
  }
  expect(send).toHaveBeenCalledTimes(end === "uncertain" ? 1 : 0);
  expect(listed(f.b).map(({ state }) => state)).toEqual(expected);
  f.a.close();
  f.b.close();
});

it("sends a receipt again however often its sends failed, and other messages up to the limit", async () => {
  const f = await pair();
  const change = await f.change();
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  const send = vi.fn(async () => ({ outcome: "rejected" as const, detail: "no route" }));
  for (let attempt = 0; attempt < 5; attempt++)
    expect(await f.a.transmit(transmitRequest(receipt), { send })).toMatchObject({
      status: "not-sent",
    });
  expect(send).toHaveBeenCalledTimes(5);
  expect((await f.b.receive(receipt.wire)).disposition).toBe("accepted");
  const step = required((await f.step(change.conversation)).outbound[0]);
  send.mockClear();
  for (let attempt = 0; attempt < 3; attempt++) await f.b.transmit(transmitRequest(step), { send });
  expect(await f.b.transmit(transmitRequest(step), { send })).toMatchObject({
    status: "refused",
    reason: "attempt-limit",
  });
  expect(send).toHaveBeenCalledTimes(3);
  f.a.close();
  f.b.close();
});

it("lists a sealed step that a later change overtakes, and an expired one as ready to refuse", async () => {
  const f = await pair();
  const queued = required((await f.step(f.conversation)).outbound[0]);
  await f.change();
  expect(listed(f.b)).toEqual([{ id: queued.id, state: "waiting" }]);
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
  expect(await f.b.transmit(transmitRequest(queued), { send })).toMatchObject({
    status: "waiting",
    reason: "pending-agreement",
  });
  expect(listed(f.b)).toEqual([{ id: queued.id, state: "waiting" }]);
  f.advance(Date.parse(queued.message.expiresAt) - f.now().getTime());
  expect(listed(f.b)).toEqual([{ id: queued.id, state: "retry" }]);
  expect((await f.b.transmit(transmitRequest(queued), { send })).status).toBe("refused");
  expect(f.b.agreementMessages()).toEqual([]);
  expect(send).not.toHaveBeenCalled();
  f.a.close();
  f.b.close();
});

it("keeps a step due when a lookup finds it absent and the principal has stopped the agent", async () => {
  const f = await pair();
  const step = required((await f.step(f.conversation)).outbound[0]);
  expect(listed(f.b)).toEqual([{ id: step.id, state: "due" }]);
  const engine = f.b as unknown as { sendOutside(...args: unknown[]): Promise<unknown> };
  // The process stops right after the attempt is saved.
  vi.spyOn(engine, "sendOutside").mockImplementationOnce(async () => {
    f.b.close();
    return { status: "uncertain" };
  });
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
  await f.b.transmit(transmitRequest(step), { send });
  const b = await f.open(offeree);
  const instruction = (action: "stop" | "resume", sequence: number) =>
    signPrincipalInstruction(f.cast.get(offeree.name).ownerKey, {
      type: "PrincipalInstruction",
      actor: offeree.actor,
      issuer: offeree.party,
      action,
      sequence,
      issuedAt: f.now().toISOString(),
      validUntil: "2026-11-13T10:00:00Z",
    });
  const stop = await instruction("stop", 1);
  const internals = b as unknown as {
    transmitAttempt(...args: unknown[]): Promise<unknown>;
    refuseTransmission(...args: unknown[]): unknown;
  };
  vi.spyOn(internals, "transmitAttempt").mockImplementationOnce(async (request) => ({
    result: internals.refuseTransmission(request, "stopped-by-principal", "stopped"),
  }));
  const io = {
    send,
    lookup: async () => ({ outcome: "absent" as const }),
    finalAbsence: true as const,
  };
  expect(await b.transmit(transmitRequest(step), io)).toMatchObject({ status: "refused" });
  await b.stop(stop);
  expect(b.messageProgress(step.id)).toEqual({ state: "kept", released: true });
  expect(send).not.toHaveBeenCalled();
  await b.resume(await instruction("resume", 2));
  expect(await b.transmit(transmitRequest(step), io)).toMatchObject({ status: "sent" });
  expect(b.messageProgress(step.id)).toEqual({ state: "sent" });
  f.a.close();
  b.close();
});

it.each([
  "test",
  "direct-http/0.1",
])("a binding can carry the provisional answer to a step that comes too early (%s)", async (binding) => {
  const f = await pair();
  const change = await f.change();
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  const early = await f.a.invokeUnderAgreement({
    conversation: change.conversation,
    operation,
    input: {},
  });
  const step = required(early.outbound[0]);
  const answer = required((await f.b.receive(step.wire)).outbound[0]);
  expect(answer.kind).toBe("indeterminate");
  const request = { ...transmitRequest(answer), binding };
  const rows = Object.keys(f.b["state"].transmissions).length;
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
  expect(await f.b.transmit(request, { send })).toMatchObject({ status: "sent" });
  expect(send).toHaveBeenCalledTimes(1);
  // It leaves no saved delivery, and the step is still open to a later decision.
  expect(Object.keys(f.b["state"].transmissions)).toHaveLength(rows);
  expect(await f.b.transmit(request, { send })).toMatchObject({
    status: "refused",
    reason: "unknown-message",
  });
  await f.b.receive(receipt.wire);
  expect((await f.b.receive(step.wire)).reason).not.toBe("missing-context");
  f.a.close();
  f.b.close();
});

it.each([
  "recipient",
  "stop",
  "close",
] as const)("checks a provisional answer again right before its send (%s)", async (event) => {
  const f = await pair();
  const change = await f.change();
  const early = await f.a
    .receive(change.wire)
    .then(() =>
      f.a.invokeUnderAgreement({ conversation: change.conversation, operation, input: {} }),
    );
  const step = required(early.outbound[0]);
  const answer = required((await f.b.receive(step.wire)).outbound[0]);
  const engine = f.b as unknown as {
    transmissionRefusal(...args: unknown[]): Promise<unknown>;
    queuedReleaseRefusal(...args: unknown[]): unknown;
    stopped: boolean;
  };
  const first = engine.transmissionRefusal.bind(f.b);
  vi.spyOn(engine, "transmissionRefusal").mockImplementation(async (...args) => {
    expect(await first(...args)).toBeUndefined();
    // It passed the first check, and this happens before the send.
    if (event === "recipient")
      vi.spyOn(engine, "queuedReleaseRefusal").mockReturnValue({ detail: "The key has ended." });
    if (event === "stop") vi.spyOn(engine, "stopped", "get").mockReturnValue(true);
    return undefined;
  });
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
  const result = f.b.transmit(transmitRequest(answer), { send });
  if (event === "close") f.b.close();
  if (event === "close") await result.catch(() => undefined);
  else
    expect(await result).toMatchObject({
      status: "refused",
      reason: event === "stop" ? "stopped-by-principal" : "not-authorised",
    });
  expect(send).not.toHaveBeenCalled();
  f.a.close();
  f.b.close();
});

it("repeats an acceptance and its answer after they were sent, and no other message", async () => {
  const f = await pair();
  const sent: unknown[] = [];
  const io = {
    idempotentResend: true as const,
    send: async (out: OutboundMessage) => {
      sent.push(out.wire);
      return { outcome: "accepted" as const, providerRef: "ref" };
    },
  };
  const step = required((await f.step(f.conversation)).outbound[0]);
  expect(await f.b.transmit(transmitRequest(step), io)).toMatchObject({ status: "sent" });
  expect(await f.b.transmit(transmitRequest(step), io)).toMatchObject({ status: "duplicate" });
  expect(sent).toEqual([step.wire]);
  const change = await f.change();
  sent.length = 0;
  // More often than the limit for other messages, because the agreement depends on it.
  for (let i = 0; i < 5; i++)
    expect(await f.b.transmit(transmitRequest(change), io)).toMatchObject({ status: "sent" });
  expect(sent).toEqual(Array(5).fill(change.wire));
  const { send } = io;
  expect(await f.b.transmit(transmitRequest(change), { send })).toMatchObject({
    status: "duplicate",
  });
  // A repeat that fails takes nothing away from the send that succeeded.
  const failing = { ...io, send: () => Promise.reject(new Error("connection lost")) };
  expect(await f.b.transmit(transmitRequest(change), failing)).toMatchObject({
    status: "uncertain",
  });
  expect(f.b.messageProgress(change.id)).toEqual({ state: "sent" });
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  sent.length = 0;
  await f.a.transmit(transmitRequest(receipt), io);
  const again = required((await f.a.receive(change.wire)).outbound[0]);
  expect(await f.a.transmit(transmitRequest(again), io)).toMatchObject({ status: "sent" });
  expect(sent).toEqual([receipt.wire, receipt.wire]);
  // The final answer ends the repeats of the acceptance.
  expect(f.b.mayRepeatReply(change.id)).toBe(true);
  expect(await f.b.revokeMandate()).toMatchObject({ revoked: true });
  const write = vi.fn();
  const reply = carriageBytes(change.wire).bytes;
  expect(
    await respondWithReplies(
      {
        transmit: (request, { idempotentResend: _resend, ...io }) => f.b.transmit(request, io),
        replyWithheld: f.b.replyWithheld.bind(f.b),
      },
      [{ request: transmitRequest(change), reply, providerRef: "test" }],
      write,
    ),
  ).toMatchObject([{ status: "duplicate" }]);
  expect(write).toHaveBeenCalledExactlyOnceWith([reply]);
  await f.b.receive(receipt.wire);
  expect(f.b.mayRepeatReply(change.id)).toBe(false);
  expect(await f.b.transmit(transmitRequest(change), io)).toMatchObject({ status: "duplicate" });
  f.a.close();
  f.b.close();
});

it.each([
  "approval",
  "answer",
] as const)("checks a repeated acceptance again right before its send (%s)", async (event) => {
  const f = await pair();
  const change = await f.change();
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
  const io = { idempotentResend: true as const, send };
  await f.b.transmit(transmitRequest(change), io);
  expect(send).toHaveBeenCalledTimes(1);
  const engine = f.b as unknown as {
    approvalAtSend(...args: unknown[]): { current: () => boolean; actors: null } | undefined;
    state: { conversations: Record<string, { peerAcknowledgedAgreement?: string }> };
  };
  vi.spyOn(engine, "approvalAtSend").mockImplementation(() => {
    if (event === "approval") return { current: () => false, actors: null };
    const conversation = required(engine.state.conversations[change.conversation]);
    const agreement = (change.message as Message<"accept">).body.agreement;
    engine.state.conversations[change.conversation] = {
      ...conversation,
      peerAcknowledgedAgreement: agreement,
    };
    return undefined;
  });
  expect(await f.b.transmit(transmitRequest(change), io)).toMatchObject(
    event === "approval"
      ? { status: "refused", reason: "not-authorised" }
      : { status: "duplicate" },
  );
  expect(send).toHaveBeenCalledTimes(1);
  f.a.close();
  f.b.close();
});

it("keeps an owed acceptance until the adapter for its configuration is back", async () => {
  const f = await pair();
  const change = await f.change();
  const recovered = async () => (await f.b.recover()).outbound.map(({ id }) => id);
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
  adapter.missing = CONFIG_ED25519;
  try {
    expect(await recovered()).not.toContain(change.id);
    expect(await f.b.transmit(transmitRequest(change), { send })).toMatchObject({
      status: "refused",
      detail: "The adapter for this message's configuration is not installed.",
    });
    expect(send).not.toHaveBeenCalled();
    adapter.missing = undefined;
    expect(await recovered()).toContain(change.id);
    expect(await f.b.transmit(transmitRequest(change), { send })).toMatchObject({ status: "sent" });
  } finally {
    adapter.missing = undefined;
    f.a.close();
    f.b.close();
  }
});

it("lets the binding ask again right before it repeats an acceptance", async () => {
  const f = await pair();
  const change = await f.change();
  const dispatch = vi.fn();
  let before: () => Promise<unknown> = async () => undefined;
  const io = {
    idempotentResend: true as const,
    send: async (_: OutboundMessage, lastCheck: () => void) => {
      await before();
      lastCheck();
      dispatch();
      return { outcome: "accepted" as const, providerRef: "ref" };
    },
  };
  expect(await f.b.transmit(transmitRequest(change), io)).toMatchObject({ status: "sent" });
  expect(await f.b.transmit(transmitRequest(change), io)).toMatchObject({ status: "sent" });
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  // The final answer comes while the binding prepares the repeat.
  before = () => f.b.receive(receipt.wire);
  expect(await f.b.transmit(transmitRequest(change), io)).toMatchObject({ status: "duplicate" });
  expect(dispatch).toHaveBeenCalledTimes(2);
  expect(f.b.messageProgress(change.id)).toEqual({ state: "sent" });
  f.a.close();
  f.b.close();
});

it("lists an acceptance until its final answer comes, and that answer until it is delivered", async () => {
  const f = await pair();
  const change = await f.change();
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
  const owed = (runtime: AgentRuntime) => runtime.owedCommitments().map(({ id }) => id);
  await f.b.transmit(transmitRequest(change), { send });
  expect(owed(f.b)).toEqual([change.id]);
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  expect(owed(f.a)).toContain(receipt.id);
  await f.a.transmit(transmitRequest(receipt), { send });
  expect(owed(f.a)).not.toContain(receipt.id);
  await f.b.receive(receipt.wire);
  expect(owed(f.b)).toEqual([]);
  f.a.close();
  f.b.close();
});

it.each([
  ["refuse", true],
  ["indeterminate", true],
  ["unsupported", true],
  ["challenge", true],
  ["refuse", false],
  ["receipt", true],
] as const)("keeps a receipt that direct HTTP answers with %s (that names it: %s)", async (kind, named) => {
  const f = await pair();
  const change = await f.change();
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  const about = named ? receipt.id : "urn:test:another-message";
  const answer = await craftSigned(f.cast.get(offeree.name), {
    ...change.message,
    id: "urn:test:answer",
    inReplyTo: about,
    kind,
    body: { ref: about, reason: "not-authorised" },
  } as never);
  const { bytes, mediaType } = carriageBytes(answer);
  let reply = { status: 200, headers: { "content-type": mediaType }, body: new Uint8Array(bytes) };
  const receive = vi.fn(f.a.receive.bind(f.a));
  const binding = new DirectHttpBinding(
    {
      receive,
      endpointsFor: () => ["https://peer.example/awp/exchange"],
      replyWithheld: f.a.replyWithheld.bind(f.a),
      transmit: f.a.transmit.bind(f.a),
      commitment: f.a.commitment.bind(f.a),
    },
    { maxEnvelopeBytes: 1024 * 1024, exchange: async () => reply },
  );
  const owed = () => f.a.owedCommitments().some(({ id }) => id === receipt.id);
  await binding.send(receipt);
  const declined = named && kind !== "receipt";
  expect(owed()).toBe(declined);
  expect(f.a.transmissions().at(-1)).toMatchObject({ status: declined ? "not-sent" : "sent" });
  // The peer's answer is read like any other.
  expect(receive).toHaveBeenCalledOnce();
  reply = { status: 202, headers: {}, body: new Uint8Array() } as typeof reply;
  await binding.send(receipt);
  expect(owed()).toBe(false);
  f.a.close();
  f.b.close();
});

it("does not repeat an acceptance after its agreement has ended, and still takes the answer", async () => {
  const f = await pair();
  const end = new Date(f.now().getTime() + 3_600_000).toISOString();
  const change = await f.propose({ ...quote, replaces: [f.offerDigest], end });
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
  const io = { idempotentResend: true as const, send };
  await f.b.transmit(transmitRequest(change), io);
  expect(await f.b.transmit(transmitRequest(change), io)).toMatchObject({ status: "sent" });
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  f.advance(3_600_000);
  expect(await f.b.transmit(transmitRequest(change), io)).toMatchObject({ status: "duplicate" });
  expect(send).toHaveBeenCalledTimes(2);
  expect(f.b.owedCommitments()).toEqual([]);
  expect((await f.b.recover()).outbound).not.toContainEqual(change);
  // The late answer still counts, and until then no step is taken under the first agreement.
  expect((await f.step(f.conversation)).outbound).toEqual([]);
  expect(await f.b.receive(receipt.wire)).toMatchObject({ disposition: "accepted" });
  expect(f.state(offeree, f.offerDigest)).toMatchObject({ status: "replaced" });
  f.a.close();
  f.b.close();
});

it("does not send an acceptance for the first time after its agreement has ended", async () => {
  const f = await pair();
  const end = new Date(f.now().getTime() + 3_600_000).toISOString();
  const change = await f.propose({ ...quote, replaces: [f.offerDigest], end });
  f.advance(3_600_000);
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
  const io = { idempotentResend: true as const, send };
  expect(await f.b.transmit(transmitRequest(change), io)).toMatchObject({
    status: "refused",
    reason: "no-agreement",
  });
  expect(send).not.toHaveBeenCalled();
  f.a.close();
  f.b.close();
});

it("does not offer an answer again at start-up when it was already sent", async () => {
  const f = await pair();
  const change = await f.change();
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  const engine = f.a as unknown as { setDomain(key: string, value: unknown): void };
  engine.setDomain("_startupPerformance", [receipt.id]);
  expect((await f.a.recover()).outbound).toContainEqual(receipt);
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
  await f.a.transmit(transmitRequest(receipt), { send });
  engine.setDomain("_startupPerformance", [receipt.id]);
  expect((await f.a.recover()).outbound).not.toContainEqual(receipt);
  f.a.close();
  f.b.close();
});

it("reports a repeat as a duplicate when the final answer comes first", async () => {
  const f = await pair();
  const change = await f.change();
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
  const io = { idempotentResend: true as const, send };
  await f.b.transmit(transmitRequest(change), io);
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  const refusing = { ...io, sendRefusal: "the peer has no endpoint" };
  const repeat = f.b.transmit(transmitRequest(change), refusing);
  // The answer gets its turn after the repeat is chosen and before it is checked for its send.
  const answered = f.b.receive(receipt.wire);
  expect(await repeat).toMatchObject({ status: "duplicate" });
  await answered;
  expect(send).toHaveBeenCalledTimes(1);
  f.a.close();
  f.b.close();
});

it("does not resend an uncertain acceptance whose final answer comes just before the send", async () => {
  const f = await pair();
  const change = await f.change();
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
  send.mockRejectedValueOnce(new Error("connection lost"));
  const io = { idempotentResend: true as const, send };
  expect(await f.b.transmit(transmitRequest(change), io)).toMatchObject({ status: "uncertain" });
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  const engine = f.b as unknown as { sendOutside(...args: unknown[]): Promise<unknown> };
  const original = engine.sendOutside.bind(f.b);
  vi.spyOn(engine, "sendOutside").mockImplementationOnce(async (...args) => {
    await f.b.receive(receipt.wire);
    return original(...args);
  });
  expect(await f.b.transmit(transmitRequest(change), io)).toMatchObject({ status: "duplicate" });
  expect(send).toHaveBeenCalledTimes(1);
  // What the first send left uncertain stays on its record.
  const saved = f.b.transmissions().find(({ messageId }) => messageId === change.id);
  expect(saved).toMatchObject({ status: "uncertain" });
  f.a.close();
  f.b.close();
});

it.each([
  "nothing",
  "a lookup",
  "a refusal of the binding",
] as const)("ends a step that was cut off, once it has expired (with %s)", async (extra) => {
  const f = await pair();
  const cut = required((await f.step(f.conversation)).outbound[0]);
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
  const engine = f.b as unknown as { sendOutside(...args: unknown[]): Promise<unknown> };
  vi.spyOn(engine, "sendOutside").mockImplementationOnce(async () => {
    f.b.close();
    return { status: "uncertain" };
  });
  await f.b.transmit(transmitRequest(cut), { send });
  const b = await f.open(offeree);
  f.advance(Date.parse(cut.message.expiresAt) - f.now().getTime());
  const lookup = vi.fn(async () => ({ outcome: "unknown" as const, detail: "no record" }));
  const io = {
    send,
    ...(extra === "a lookup" ? { lookup } : {}),
    ...(extra === "a refusal of the binding" ? { sendRefusal: "wrong endpoint" } : {}),
  };
  expect(await b.transmit(transmitRequest(cut), io)).toMatchObject({
    status: "refused",
    reason: "expired",
  });
  expect(lookup).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  f.a.close();
  b.close();
});

it("keeps a step due when a call for another binding comes while it is in flight", async () => {
  const f = await pair();
  const step = required((await f.step(f.conversation)).outbound[0]);
  const engine = f.b as unknown as {
    sendOutside(...args: unknown[]): Promise<unknown>;
    state: { domain: Record<string, unknown> };
  };
  const due = () => engine.state.domain[`_agreementDue:${step.id}`];
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
  const outside = engine.sendOutside.bind(f.b);
  let kept: unknown;
  vi.spyOn(engine, "sendOutside").mockImplementationOnce(async (...args) => {
    // The attempt is saved, nothing has left, and the step is still due.
    expect(due()).toBeDefined();
    expect(
      await f.b.transmit({ ...transmitRequest(step), binding: "other" }, { send }),
    ).toMatchObject({ status: "refused", reason: "wire-mismatch" });
    kept = due();
    return outside(...args);
  });
  expect(await f.b.transmit(transmitRequest(step), { send })).toMatchObject({ status: "sent" });
  expect(kept).toBeDefined();
  expect(send).toHaveBeenCalledTimes(1);
  expect(due()).toBeUndefined();
  f.a.close();
  f.b.close();
});

it("keeps a cut-off step due when a call for another binding comes first after a restart", async () => {
  const f = await pair();
  const cut = required((await f.step(f.conversation)).outbound[0]);
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
  const engine = f.b as unknown as { sendOutside(...args: unknown[]): Promise<unknown> };
  vi.spyOn(engine, "sendOutside").mockImplementationOnce(async () => {
    f.b.close();
    return { status: "uncertain" };
  });
  await f.b.transmit(transmitRequest(cut), { send });
  const b = await f.open(offeree);
  expect(await b.transmit({ ...transmitRequest(cut), binding: "other" }, { send })).toMatchObject({
    status: "refused",
    reason: "wire-mismatch",
  });
  expect(listed(b)).toEqual([{ id: cut.id, state: "due" }]);
  const io = { send, idempotentResend: true as const };
  expect(await b.transmit(transmitRequest(cut), io)).toMatchObject({ status: "sent" });
  expect(send).toHaveBeenCalledTimes(1);
  f.a.close();
  b.close();
});

it.each([
  "kept",
  "removed",
] as const)("a step whose send times out before the last check refuses it (message %s)", async (message) => {
  const f = await pair();
  const step = required((await f.step(f.conversation)).outbound[0]);
  const engine = f.b as unknown as {
    options: { effectTimeoutMs?: number };
    stopped: boolean;
    state: { outbox: Record<string, unknown>; domain: Record<string, unknown> };
  };
  engine.options = { ...engine.options, effectTimeoutMs: 20 };
  const dispatch = vi.fn();
  let prepared = () => {};
  const ready = new Promise<void>((resolve) => {
    prepared = resolve;
  });
  const send = async (_: OutboundMessage, lastCheck: () => void) => {
    await ready;
    lastCheck();
    dispatch();
    return { outcome: "accepted" as const, providerRef: "ref" };
  };
  expect(await f.b.transmit(transmitRequest(step), { send })).toMatchObject({
    status: "uncertain",
  });
  expect(listed(f.b)).toEqual([]);
  const stopped = vi.spyOn(engine, "stopped", "get").mockReturnValue(true);
  if (message === "removed") delete engine.state.outbox[step.id];
  prepared();
  await vi.waitFor(() =>
    expect(f.b.transmissions()).toContainEqual(
      expect.objectContaining({ messageId: step.id, status: "not-sent" }),
    ),
  );
  stopped.mockRestore();
  expect(dispatch).not.toHaveBeenCalled();
  if (message === "removed")
    expect(engine.state.domain).not.toHaveProperty([`_agreementDue:${step.id}`]);
  else {
    expect(listed(f.b)).toEqual([{ id: step.id, state: "due" }]);
    expect(await f.b.transmit(transmitRequest(step), { send })).toMatchObject({ status: "sent" });
  }
  f.a.close();
  f.b.close();
});

it("records one refusal for a timed-out send whose record compaction removed", async () => {
  const f = await pair();
  const step = required((await f.step(f.conversation)).outbound[0]);
  const engine = f.b as unknown as {
    options: { effectTimeoutMs?: number };
    stopped: boolean;
    state: { transmissions: Record<string, unknown> };
    exclusive(work: () => Promise<void>): Promise<void>;
  };
  engine.options = { ...engine.options, effectTimeoutMs: 20 };
  let release = () => {};
  const busy = new Promise<void>((resolve) => {
    release = resolve;
  });
  let checked = () => {};
  const refused = new Promise<void>((resolve) => {
    checked = resolve;
  });
  let queue: Promise<void> | undefined;
  const send = async (_: OutboundMessage, lastCheck: () => void) => {
    // Another turn holds the queue while the send times out and its record is removed.
    queue = engine.exclusive(() => busy);
    await new Promise((resolve) => setTimeout(resolve, 60));
    delete engine.state.transmissions[step.id];
    using _stopped = vi.spyOn(engine, "stopped", "get").mockReturnValue(true);
    try {
      lastCheck();
    } finally {
      checked();
    }
    return { outcome: "accepted" as const, providerRef: "ref" };
  };
  const sending = f.b.transmit(transmitRequest(step), { send });
  await refused;
  await new Promise((resolve) => setTimeout(resolve, 10));
  release();
  await queue;
  expect(await sending).toMatchObject({ status: "refused", reason: "stopped-by-principal" });
  await engine.exclusive(async () => {});
  expect(records(f.ledger(offeree), "transmission-refused")).toHaveLength(1);
  f.a.close();
  f.b.close();
});

it("refuses dispatch when a state checkpoint fails before the last check", async () => {
  const f = await pair();
  const step = required((await f.step(f.conversation)).outbound[0]);
  const store = required(f.stores.get(offeree.name)).store;
  let entered = () => {};
  const ready = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let resume = () => {};
  const paused = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const dispatch = vi.fn();
  const failure = new SnapshotNotSyncedError(new Error("Directory sync failed"));
  const sending = f.b
    .transmit(transmitRequest(step), {
      send: async (_outbound, lastCheck) => {
        entered();
        await paused;
        lastCheck();
        dispatch();
        return { outcome: "accepted", providerRef: "ref" };
      },
    })
    .catch((error: unknown) => error);
  try {
    await ready;
    expect(store.load().transmissions[step.id]?.status).toBe("attempting");
    using save = vi.spyOn(store, "save").mockImplementationOnce(() => {
      throw failure;
    });
    await expect(f.b.checkpoint()).rejects.toBe(failure);
    resume();
    expect(await sending).toBe(failure);
    expect(dispatch).not.toHaveBeenCalled();
  } finally {
    resume();
    await sending;
    f.a.close();
    f.b.close();
  }
});

it("does not repeat a saved reply after a snapshot sync failure", async () => {
  const f = await pair();
  const { store } = required(f.stores.get(offeror.name));
  const failure = new SnapshotNotSyncedError(new Error("Directory sync failed"));
  expect(f.a.mayRepeatReply(f.receipt.id)).toBe(true);
  const save = store.save.bind(store);
  using _saving = vi.spyOn(store, "save").mockImplementationOnce((state) => {
    save(state);
    throw failure;
  });
  await expect(f.a.checkpoint()).rejects.toBe(failure);
  expect(f.a.mayRepeatReply(f.receipt.id)).toBe(false);
  f.a.close();
  f.b.close();
});

it("finds a cut-off step again after a second restart when the last check held it back", async () => {
  const f = await pair();
  const cut = required((await f.step(f.conversation)).outbound[0]);
  const engine = f.b as unknown as { sendOutside(...args: unknown[]): Promise<unknown> };
  vi.spyOn(engine, "sendOutside").mockImplementationOnce(async () => {
    f.b.close();
    return { status: "uncertain" };
  });
  const dispatch = vi.fn();
  let before = () => {};
  const io = {
    idempotentResend: true as const,
    send: async (_: OutboundMessage, lastCheck: () => void) => {
      before();
      lastCheck();
      dispatch();
      return { outcome: "accepted" as const, providerRef: "ref" };
    },
  };
  await f.b.transmit(transmitRequest(cut), io);
  const second = await f.open(offeree);
  before = () => {
    vi.spyOn(second as unknown as { stopped: boolean }, "stopped", "get").mockReturnValue(true);
  };
  expect(await second.transmit(transmitRequest(cut), io)).toMatchObject({
    status: "refused",
    reason: "stopped-by-principal",
  });
  second.close();
  before = () => {};
  const third = await f.open(offeree);
  expect(listed(third)).toEqual([{ id: cut.id, state: "due" }]);
  expect(await third.transmit(transmitRequest(cut), io)).toMatchObject({ status: "sent" });
  expect(dispatch).toHaveBeenCalledTimes(1);
  f.a.close();
  third.close();
});

it("does not report a due step as kept once its message is gone", async () => {
  const f = await pair();
  const step = required((await f.step(f.conversation)).outbound[0]);
  expect(f.b.messageProgress(step.id)).toEqual({ state: "kept", released: true });
  const engine = f.b as unknown as { state: { outbox: Record<string, unknown> } };
  delete engine.state.outbox[step.id];
  expect(f.b.messageProgress(step.id).state).not.toBe("kept");
  f.a.close();
  f.b.close();
});

it("does not repeat an uncertain step, and repeats one that a stop of the process cut off", async () => {
  const f = await pair();
  const lost = required((await f.step(f.conversation)).outbound[0]);
  const cut = required((await f.step(f.conversation)).outbound[0]);
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
  send.mockRejectedValueOnce(new Error("connection lost"));
  const io = { idempotentResend: true as const, send };
  expect(await f.b.transmit(transmitRequest(lost), io)).toMatchObject({ status: "uncertain" });
  expect(await f.b.transmit(transmitRequest(lost), io)).toMatchObject({ status: "uncertain" });
  expect(send).toHaveBeenCalledTimes(1);
  const engine = f.b as unknown as { sendOutside(...args: unknown[]): Promise<unknown> };
  vi.spyOn(engine, "sendOutside").mockImplementationOnce(async () => {
    f.b.close();
    return { status: "uncertain" };
  });
  await f.b.transmit(transmitRequest(cut), io);
  const b = await f.open(offeree);
  expect(await b.transmit(transmitRequest(lost), io)).toMatchObject({ status: "uncertain" });
  expect(send).toHaveBeenCalledTimes(1);
  // The binding is not ready, so the step stays due.
  expect(await b.transmit(transmitRequest(cut), { ...io, notReady: "no tools" })).toMatchObject({
    status: "waiting",
    reason: "not-ready",
  });
  expect(b.messageProgress(cut.id)).toEqual({ state: "kept", released: true });
  expect(await b.transmit(transmitRequest(cut), io)).toMatchObject({ status: "sent" });
  expect(send).toHaveBeenCalledTimes(2);
  f.a.close();
  b.close();
});

it.each([
  "a binding",
  "the host",
] as const)("ends a due step with an earlier attempt when it expires during a stop (%s)", async (by) => {
  const f = await pair();
  const step = required((await f.step(f.conversation)).outbound[0]);
  const engine = f.b as unknown as { sendOutside(...args: unknown[]): Promise<unknown> };
  vi.spyOn(engine, "sendOutside").mockImplementationOnce(async () => {
    f.b.close();
    return { status: "uncertain" };
  });
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
  await f.b.transmit(transmitRequest(step), { send });
  const b = await f.open(offeree);
  await b.stop(
    await signPrincipalInstruction(f.cast.get(offeree.name).ownerKey, {
      type: "PrincipalInstruction",
      actor: offeree.actor,
      issuer: offeree.party,
      action: "stop",
      sequence: 1,
      issuedAt: f.now().toISOString(),
      validUntil: "2026-11-13T10:00:00Z",
    }),
  );
  f.advance(Date.parse(step.message.expiresAt) - f.now().getTime());
  expect(b.agreementMessages()).toMatchObject([{ id: step.id, state: "retry", expired: true }]);
  if (by === "a binding")
    expect(await b.transmit(transmitRequest(step), { send, notReady: "no tools" })).toMatchObject({
      status: "refused",
      reason: "expired",
    });
  else await b.releaseAgreementMessages([step.id]);
  expect(b.agreementMessages()).toEqual([]);
  // The earlier attempt may have arrived.
  expect(b.messageProgress(step.id)).toEqual({ state: "unconfirmed" });
  expect(send).not.toHaveBeenCalled();
  f.a.close();
  b.close();
});

it("withholds a queued send when its agreement changes before dispatch", async () => {
  const f = await pair();
  const queued = required((await f.step(f.conversation)).outbound[0]);
  const dispatch = vi.fn();
  try {
    const result = await f.b.transmit(
      {
        messageId: queued.id,
        wireDigest: wireDigest(queued.wire),
        binding: "test",
        externalId: queued.id,
      },
      {
        send: async (_, lastCheck) => {
          await f.change();
          lastCheck();
          dispatch();
          return { outcome: "accepted", providerRef: "test" };
        },
      },
    );
    expect(result).toMatchObject({ status: "waiting", reason: "pending-agreement" });
    expect(dispatch).not.toHaveBeenCalled();
    expect(f.b.transmissions()).toContainEqual(
      expect.objectContaining({ messageId: queued.id, status: "not-sent" }),
    );
  } finally {
    f.a.close();
    f.b.close();
  }
});

it("shows the exact change to the principal and rechecks it on approval", async () => {
  const f = await pair();
  const offer = await f.offerChange({ ...quote, replaces: [f.offerDigest] });
  const waiting = required(f.b.pendingApprovals()[0]);
  expect(waiting.intent.parameters.termsDigest).toBe(
    digestOf((offer.message as Message<"propose">).body.terms),
  );
  expect(f.b.approvalPrompt(waiting.actionDigest)).toContain(f.offerDigest);
  await f.b.recordAgreementEnded(
    required(f.b.conversation(f.conversation)?.agreement),
    "condition",
  );
  expect(await f.b.submitApproval(await f.approval(offer.conversation))).toMatchObject({
    reason: "no-agreement",
    outbound: [],
  });
  f.a.close();
  f.b.close();
});

it("does not resend a pending change while stopped by the principal", async () => {
  const f = await pair();
  const change = await f.change();
  const instruction = (action: "stop" | "resume", sequence: number) =>
    signPrincipalInstruction(f.cast.get(offeree.name).ownerKey, {
      type: "PrincipalInstruction",
      actor: offeree.actor,
      issuer: offeree.party,
      action,
      sequence,
      issuedAt: f.now().toISOString(),
      validUntil: "2026-11-13T10:00:00Z",
    });
  await f.b.stop(await instruction("stop", 1));
  expect(f.b.principalControl().stopped).toBe(true);
  expect((await f.b.recover()).outbound).toEqual([]);
  expect(f.b.undeliveredOutbound()).toEqual([]);
  await f.b.resume(await instruction("resume", 2));
  expect((await f.b.recover()).outbound).toContainEqual(change);
  f.a.close();
  f.b.close();
});

it("rolls back a ledger write ahead of the outbox checkpoint on restart", async () => {
  const f = await pair();
  const offer = await f.offerChange({ ...quote, replaces: [f.offerDigest] });
  const saved = required(f.stores.get(offeree.name));
  const before = saved.store.load();
  const approval = await f.approval(offer.conversation);
  await f.approveAccept(offer.conversation);
  f.b.close();
  saved.store.save(before);
  const b = await f.open(offeree);
  expect(f.state(offeree, f.offerDigest)).toMatchObject({ status: "in-effect" });
  expect((await b.recover()).outbound).toEqual([]);
  expect(b.pendingApprovals()).toHaveLength(1);
  expect((await b.submitApproval(approval)).outbound[0]?.message.kind).toBe("accept");
  f.a.close();
  b.close();
});

it.each([
  "first",
  "replacement",
] as const)("retries an approved %s acceptance after its joint save fails", async (kind) => {
  const f = await fixture(
    {
      ...quote,
      duties: [{ kind: "delete", items: ["urn:test:item"], by: "2026-11-14T09:00:00Z" }],
    },
    undefined,
    false,
    true,
    true,
    { onAgreement: () => ({ requiredOutcomes: ["self"] }) },
  );
  let { conversation } = f;
  if (kind === "replacement") {
    const initial = await f.approveAccept();
    await f.b.receive(required((await f.a.receive(initial.wire)).outbound[0]).wire);
    const offer = required(
      (await offerFrom(f.a, offeree, { ...quote, replaces: [f.offerDigest] })).outbound[0],
    );
    expect(await f.b.receive(offer.wire)).toMatchObject({ disposition: "pending-approval" });
    conversation = offer.conversation;
  }
  holdReleaseOnce(f.b, "accept");
  const held = await f.b.submitApproval(await f.approval(conversation));
  const pending = required(held.pendingApproval);
  const { store, ledger } = required(f.stores.get(offeree.name));
  const before = store.load();
  const failure = new Error("Save failed before replacement");
  const save = store.save.bind(store);
  let failed: Agreement | undefined;
  using _saving = vi.spyOn(store, "save").mockImplementation((state) => {
    const formed = Object.values(state.agreements).find((a) => a.conversation === conversation);
    if (!failed && formed) {
      failed = formed;
      throw failure;
    }
    save(state);
  });
  const approval = await f.cast.approval(offeree.name, pending.actionDigest, conversation);
  const result = await f.b.submitApproval(approval).catch((error: unknown) => error);
  const { id, acceptance } = required(failed);
  const wait = `_agreementWait:${acceptance}`;
  const after = `_agreementAfter:${acceptance}`;
  const rows = () =>
    ledger
      .entries()
      .map(({ record }) => record)
      .filter((row) => row.id === id || row.agreement === id || row.source === id);
  const checkRollback = (state: typeof before) => {
    expect(state.agreements).toEqual(before.agreements);
    expect(state.duties).toEqual(before.duties);
    expect(state.domain[after]).toBeUndefined();
    expect(state.domain[wait]).toBeDefined();
    expect(state.outbox[acceptance]).toBeUndefined();
    expect(state.pending).toEqual({});
    expect(rows()).toEqual([]);
  };
  checkRollback(f.b["state"]);
  expect(result).toBe(failure);
  await f.b.checkpoint();
  checkRollback(store.load());
  expect((await f.b.recover()).outbound).toContainEqual(
    expect.objectContaining({ id: acceptance }),
  );
  await f.b.recover();
  expect(store.load().agreements[id]).toBeDefined();
  expect(store.load().domain[wait]).toBeUndefined();
  expect(rows().map((row) => row.type)).toEqual([
    "agreement",
    kind === "first" ? "duty-created" : "agreement-pending",
  ]);
  f.a.close();
  f.b.close();
});

function savedPrefixes({
  store,
  ledger,
}: {
  store: StateStore;
  ledger: MemoryLedger | FileLedger;
}) {
  const checkpoints: ReturnType<typeof store.load>[] = [];
  const save = store.save.bind(store);
  const spy = vi.spyOn(store, "save").mockImplementation((state) => {
    save(state);
    checkpoints.push(store.load());
  });
  return () => {
    spy.mockRestore();
    const entries = [...ledger.entries()];
    return checkpoints.map((state) => {
      const head = required(state.ledgerAuditHead);
      return {
        store: MemoryStateStore.from(state),
        ledger: MemoryLedger.from(
          entries.filter((e) => e.seq <= head.seq),
          { expectedHead: head },
        ),
      };
    });
  };
}

it("preserves the pending accept and the offeror’s answer across every saved prefix", async () => {
  const f = await pair();
  const offer = await f.offerChange({ ...quote, replaces: [f.offerDigest] });
  const captures = (who: typeof offeror) => savedPrefixes(required(f.stores.get(who.name)));
  const offereeWrites = captures(offeree);
  const change = await f.approveAccept(offer.conversation);
  const pending = offereeWrites();
  const offerorWrites = captures(offeror);
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  const admitted = offerorWrites();
  const receiptWrites = captures(offeree);
  await f.b.receive(receipt.wire);
  const settled = receiptWrites();
  f.a.close();
  f.b.close();
  expect(pending.length).toBeGreaterThan(0);
  expect(admitted.length).toBeGreaterThan(1);
  expect(settled.length).toBeGreaterThan(0);
  for (const saved of pending) {
    f.stores.set(offeree.name, saved);
    const b = await f.open(offeree);
    const out = (await b.recover()).outbound;
    expect(out).toContainEqual(change);
    expect(f.state(offeree, f.offerDigest)).toMatchObject({
      status: "pending",
      acceptDigest: digestOf(change.message),
    });
    b.close();
  }
  for (const saved of admitted) {
    f.stores.set(offeror.name, saved);
    const a = await f.open(offeror);
    expect(f.state(offeror, f.offerDigest)).toMatchObject({ status: "replaced" });
    await a.recover();
    const answer = required((await a.receive(change.wire)).outbound[0]);
    expect(answer.message.createdAt).toBe(receipt.message.createdAt);
    expect((await a.receive(change.wire)).outbound[0]?.wire).toEqual(answer.wire);
    a.close();
  }
  for (const saved of settled) {
    f.stores.set(offeree.name, saved);
    const b = await f.open(offeree);
    expect(f.state(offeree, f.offerDigest)).toMatchObject({ status: "replaced" });
    expect((await b.recover()).outbound).not.toContainEqual(change);
    b.close();
  }
});

it("stops a recovered effect that rested on the replaced agreement", async () => {
  const f = await pair();
  const saved = required(f.stores.get(offeree.name));
  const state = saved.store.load();
  const key = "urn:test:effect";
  const intent: ActionIntent = {
    action: "use",
    operation: operation.id,
    target: "urn:step:quote",
    recipient: offeror.party,
    conversation: f.conversation,
    parameters: {},
  };
  state.effects[key] = {
    key,
    adapter: "urn:test:adapter",
    activity: "urn:test:activity",
    activityType: "use",
    basis: required(f.b.conversation(f.conversation)?.agreement),
    conversation: f.conversation,
    params: {},
    intentDigest: actionDigest(intent),
    status: "planned",
    attempts: 0,
    receiptSent: true,
    startedAt: f.now().toISOString(),
  };
  state.domain[`_effectIntent:${key}`] = {
    owner: f.conversation,
    value: intent as unknown as JsonObject,
  };
  saved.store.save(state);
  f.b.close();
  const b = await f.open(offeree);
  const offer = await f.a.startNegotiation({
    peer: offeree,
    operation,
    terms: { ...quote, replaces: [f.offerDigest] },
    models: [],
    discover: false,
    configuration: CONFIG_ED25519,
  });
  const next = required(offer.outbound[0]);
  await b.receive(next.wire);
  const approval = await f.cast.approval(
    offeree.name,
    required(b.pendingApprovals()[0]).actionDigest,
    next.conversation,
  );
  const change = required((await b.submitApproval(approval)).outbound[0]);
  await b.recover();
  expect(saved.store.load().effects[key]?.status).toBe("planned");
  expect(f.execute).not.toHaveBeenCalled();
  const answer = required((await f.a.receive(change.wire)).outbound[0]);
  await b.receive(answer.wire);
  await b.recover();
  expect(f.execute).not.toHaveBeenCalled();
  expect(saved.store.load().effects[key]).toMatchObject({
    status: "concluded",
    attempts: 0,
    conclusion: "not-executed",
  });
  expect(
    records(saved.ledger, "outcome").find((e) => e.record.activity === "urn:test:activity")?.record
      .reason,
  ).toBe("no-agreement");
  f.a.close();
  b.close();
});

it("voids a crossing change and restores the prior agreement", async () => {
  const f = await pair();
  const change = await f.change();
  const withdrawal = required((await f.a.withdrawOffer(change.conversation)).outbound[0]);
  const saved: unknown[] = [];
  const saveConversation = f.b["saveConversation"].bind(f.b);
  vi.spyOn(
    f.b as unknown as { saveConversation: typeof saveConversation },
    "saveConversation",
  ).mockImplementation((conversation) => {
    if (conversation.id === change.conversation)
      saved.push({
        phase: conversation.phase,
        status: f.state(offeree, (change.message as Message<"accept">).body.termsDigest)?.status,
      });
    return saveConversation(conversation);
  });
  expect(await f.b.receive(withdrawal.wire)).toMatchObject({ disposition: "accepted" });
  expect(saved).toEqual([{ phase: "refused", status: "void" }]);
  expect(f.state(offeree, f.offerDigest)).toMatchObject({ status: "in-effect" });
  expect(f.state(offeree, (change.message as Message<"accept">).body.termsDigest)).toMatchObject({
    status: "void",
  });
  expect(await f.a.receive(change.wire)).toMatchObject({ reason: "conversation-closed" });
  f.a.close();
  f.b.close();
});

const snapshot = (value: unknown) => JSON.parse(JSON.stringify(value));
const records = (ledger: MemoryLedger | FileLedger, type: string) =>
  ledger.entries().filter((entry) => entry.record.type === type);

it("compensates a staged withdrawal when the recipient is blocked during mirroring", async () => {
  const flush = vi.fn(async () => true);
  const f = await fixture(undefined, { flush });
  const { ledger } = required(f.stores.get(offeror.name));
  try {
    let mirroredAbort: unknown;
    flush.mockImplementation(async () => {
      if (records(ledger, "offer-withdrawn").length === 1) {
        f.offerorList.push({ party: offeree.party, tasks: [], block: true });
        mirroredAbort = records(ledger, "message-release-aborted").at(-1)?.record;
      }
      return true;
    });

    expect(await f.a.withdrawOffer(f.conversation)).toMatchObject({
      disposition: "rejected",
      reason: "not-authorised",
      detail: expect.stringContaining(offeree.party),
      outbound: [],
    });
    const staged = required(records(ledger, "offer-withdrawn")[0]).record.withdrawal;
    expect(mirroredAbort).toMatchObject({
      type: "message-release-aborted",
      id: staged,
      detail: expect.stringContaining(offeree.party),
    });
    expect(f.a.conversation(f.conversation)?.openProposal?.id).toBe(f.offer.id);

    flush.mockResolvedValue(true);
    f.offerorList.splice(1);
    const retried = required((await f.a.withdrawOffer(f.conversation)).outbound[0]);
    expect(f.a.undeliveredOutbound().map(({ id }) => id)).toEqual([f.offer.id, retried.id]);
    expect(f.a.conversation(f.conversation)?.phase).toBe("refused");
  } finally {
    f.a.close();
    f.b.close();
  }
});

it("admits the offeror's withdrawal of its open offer, records it, and refuses a later accept", async () => {
  const f = await fixture();
  try {
    const withdrawn = await f.a.withdrawOffer(f.conversation);
    const withdrawal = required(withdrawn.outbound[0]);
    expect(withdrawal.message).toMatchObject({
      kind: "refuse",
      body: { ref: f.offer.id, reason: "status-withdrawn", termsDigest: f.offerDigest },
    });
    expect(f.a.conversation(f.conversation)?.phase).toBe("refused");
    // The accept crossed the withdrawal: it reaches the offeror after the offer was withdrawn.
    const accept = await f.approveAccept();
    expect(await f.a.receive(accept.wire)).toMatchObject({
      disposition: "rejected",
      reason: "conversation-closed",
    });
    const offerorLedger = required(f.stores.get(offeror.name)).ledger;
    expect(records(offerorLedger, "offer-withdrawn")).toHaveLength(1);

    // A fresh offeree that never accepted admits the withdrawal and drops the pending approval.
    const g = await fixture();
    const second = required((await g.a.withdrawOffer(g.conversation)).outbound[0]);
    expect(await g.b.receive(second.wire)).toMatchObject({
      disposition: "accepted",
      phase: "refused",
    });
    expect(g.b.pendingApprovals()).toHaveLength(0);
    const offereeLedger = required(g.stores.get(offeree.name)).ledger;
    expect(records(offereeLedger, "offer-withdrawn")).toEqual([
      expect.objectContaining({
        record: expect.objectContaining({
          offer: g.offer.id,
          termsDigest: g.offerDigest,
          by: "peer",
          withdrawal: second.id,
        }),
      }),
    ]);
    g.a.close();
    g.b.close();
  } finally {
    f.a.close();
    f.b.close();
  }
});

it.each([
  { first: "accept", delayed: false },
  { first: "withdrawal", delayed: false },
  { first: "withdrawal", delayed: true },
] as const)("voids a crossing agreement (first: $first, delayed past deadline: $delayed)", async ({
  first,
  delayed,
}) => {
  const f = await fixture(
    delayed ? { price: 450, currency: "GBP", validUntil: "2026-11-13T09:00:20Z" } : undefined,
  );
  try {
    const withdraw = async () => required((await f.a.withdrawOffer(f.conversation)).outbound[0]);
    const [accept, withdrawal] =
      first === "accept"
        ? [await f.approveAccept(), await withdraw()]
        : await (async () => {
            const withdrawal = await withdraw();
            return [await f.approveAccept(), withdrawal] as const;
          })();
    const agreement = required(f.b.conversation(f.conversation)?.agreement);
    const offereeStore = required(f.stores.get(offeree.name));
    expect(offereeStore.store.load().agreements[agreement]).toMatchObject({
      crossingEligible: true,
    });
    const attempted = {
      key: "urn:test:attempted",
      activity: "urn:test:activity",
      adapter: "test",
      attempts: 1,
      status: "concluded" as const,
      conclusion: "completed" as const,
      conversation: f.conversation,
      basis: agreement,
      params: {},
      intentDigest: "test",
      receiptSent: true,
      startedAt: f.now().toISOString(),
    };
    f.b.close();
    const state = offereeStore.store.load();
    state.effects[attempted.key] = attempted;
    state.effects["urn:test:planned"] = {
      ...attempted,
      key: "urn:test:planned",
      attempts: 0,
      status: "planned",
      conclusion: undefined,
    };
    state.pending["test-pending"] = {
      actionDigest: "test-pending",
      conversation: f.conversation,
      createdAt: f.now().toISOString(),
      intent: {
        action: "use",
        operation: operation.id,
        target: operation.id,
        conversation: f.conversation,
        parameters: {},
      },
      continuation: { type: "release-message" },
    };
    state.duties.work["urn:test:duty"] = {
      id: "urn:test:duty",
      source: agreement,
      kind: "delete",
      items: [],
      due: f.now().toISOString(),
      status: "pending",
    };
    offereeStore.store.save(JSON.parse(JSON.stringify(state)));
    if (delayed) {
      offereeStore.store.save(
        stateFromRdf(readNQuads(writeNQuads(stateDataset(offereeStore.store.load())))),
      );
      expect(offereeStore.store.load().agreements[agreement]).toMatchObject({
        crossingEligible: true,
      });
    }
    const b = await f.open(offeree);
    try {
      expect(b.pendingApprovals()).toHaveLength(1);
      const deliverAccept = () => f.a.receive(accept.wire);
      const deliverWithdrawal = () => {
        if (delayed) {
          f.advance(30_000);
          expect(Date.parse(withdrawal.message.expiresAt)).toBeGreaterThan(f.now().getTime());
        }
        return b.receive(withdrawal.wire);
      };
      const checkAccept = async () =>
        expect(await deliverAccept()).toMatchObject({
          disposition: "rejected",
          reason: "conversation-closed",
        });
      const checkWithdrawal = async () =>
        expect(await deliverWithdrawal()).toMatchObject({
          disposition: "accepted",
          phase: "refused",
        });
      if (first === "accept") {
        await checkWithdrawal();
        await checkAccept();
      } else {
        await checkAccept();
        await checkWithdrawal();
      }
      for (const runtime of [f.a, b]) {
        expect(runtime.conversation(f.conversation)?.phase).toBe("refused");
        expect(runtime.conversation(f.conversation)?.agreement).toBeUndefined();
      }
      for (const { store } of f.stores.values()) expect(store.load().agreements).toEqual({});
      expect(offereeStore.store.load().duties.work).toEqual({});
      expect(b.pendingApprovals()).toEqual([]);
      expect(offereeStore.store.load().effects).toEqual({ [attempted.key]: attempted });
      expect(records(offereeStore.ledger, "agreement-voided")).toMatchObject([
        {
          record: {
            agreement,
            withdrawal: withdrawal.id,
            effects: [{ key: attempted.key, outcome: "completed" }],
          },
        },
      ]);
      expect((await b.recover()).outbound).toEqual([]);
    } finally {
      b.close();
    }
  } finally {
    f.a.close();
    f.b.close();
  }
});

it("refuses a delayed withdrawal after the offeror acknowledged the acceptance", async () => {
  const f = await fixture({ price: 450, currency: "GBP", validUntil: "2026-11-13T09:00:20Z" });
  try {
    const accept = await f.approveAccept();
    const agreement = required(f.b.conversation(f.conversation)?.agreement);
    expect((await f.a.receive(accept.wire)).disposition).toBe("accepted");
    const receipt: Message<"receipt"> = {
      ...f.offer.message,
      id: "urn:test:acceptance-receipt",
      inReplyTo: accept.id,
      kind: "receipt",
      body: { ref: accept.id, activity: "urn:test:acceptance", outcome: "completed" },
    };
    expect(await f.b.receive(await craftSigned(f.cast.get(offeror.name), receipt))).toMatchObject({
      disposition: "accepted",
    });
    const withdrawal: Message<"refuse"> = {
      ...f.offer.message,
      id: "urn:test:delayed-withdrawal",
      kind: "refuse",
      body: { ref: f.offer.id, reason: "status-withdrawn", termsDigest: f.offerDigest },
    };
    f.advance(30_000);
    expect(Date.parse(withdrawal.expiresAt)).toBeGreaterThan(f.now().getTime());
    f.b.close();
    const b = await f.open(offeree);
    try {
      expect(
        await b.receive(await craftSigned(f.cast.get(offeror.name), withdrawal)),
      ).toMatchObject({ disposition: "rejected", reason: "protocol-violation" });
      expect(b.conversation(f.conversation)?.agreement).toBe(agreement);
      const saved = required(f.stores.get(offeree.name));
      expect(saved.store.load().agreements[agreement]).toBeDefined();
      expect(records(saved.ledger, "agreement-voided")).toHaveLength(0);
    } finally {
      b.close();
    }
  } finally {
    f.a.close();
    f.b.close();
  }
});

it("refuses a delayed withdrawal of a legacy agreement whose discovery-verified acknowledgement cannot be restored", async () => {
  const f = await fixture({ price: 450, currency: "GBP", validUntil: "2026-11-13T09:00:20Z" });
  const saved = required(f.stores.get(offeree.name));
  try {
    const accept = await f.approveAccept();
    const agreement = required(f.b.conversation(f.conversation)?.agreement);
    expect((await f.a.receive(accept.wire)).disposition).toBe("accepted");
    f.b.close();

    const { key: actorKey } = await generateSigningKey("EdDSA");
    const b = await f.open(offeree, {
      role: "actor",
      subject: offeror.actor,
      party: offeror.party,
      kid: actorKey.kid,
      alg: actorKey.alg,
      publicJwk: actorKey.publicJwk,
    });
    const receipt: Message<"receipt"> = {
      ...f.offer.message,
      id: "urn:test:legacy-acceptance-receipt",
      inReplyTo: accept.id,
      kind: "receipt",
      body: { ref: accept.id, activity: "urn:test:acceptance", outcome: "completed" },
    };
    try {
      const wire = await craftSigned({ ...f.cast.get(offeror.name), actorKey }, receipt);
      expect(await b.receive(wire)).toMatchObject({ disposition: "accepted" });
      expect(b.conversation(f.conversation)?.peerAcknowledgedAgreement).toBe(agreement);
    } finally {
      b.close();
    }

    const state = saved.store.load();
    const { crossingEligible: _eligibility, ...legacyAgreement } = required(
      state.agreements[agreement],
    );
    const { peerAcknowledgedAgreement: _acknowledged, ...legacyConversation } = required(
      state.conversations[f.conversation],
    );
    state.agreements[agreement] = legacyAgreement;
    state.conversations[f.conversation] = legacyConversation;
    expect(state.recordMessages[receipt.id]).toBeDefined();
    saved.store.save(state);
    f.advance(30_000);

    const reopened = await f.open(offeree);
    try {
      expect(reopened["retainedMessageViews"].has(receipt.id)).toBe(false);
      const withdrawal: Message<"refuse"> = {
        ...f.offer.message,
        id: "urn:test:legacy-delayed-withdrawal",
        kind: "refuse",
        body: { ref: f.offer.id, reason: "status-withdrawn", termsDigest: f.offerDigest },
      };
      expect(
        await reopened.receive(await craftSigned(f.cast.get(offeror.name), withdrawal)),
      ).toMatchObject({
        disposition: "rejected",
        reason: "protocol-violation",
        detail: "a withdrawal cannot name an offer past its time",
      });
      expect(reopened.conversation(f.conversation)?.agreement).toBe(agreement);
      expect(records(saved.ledger, "agreement-voided")).toHaveLength(0);
    } finally {
      reopened.close();
    }
  } finally {
    f.a.close();
    f.b.close();
  }
});

it("publishes a withdrawal only after its staged record is mirrored", async () => {
  const flush = vi.fn(async () => true);
  const recover = vi.fn(async () => {});
  const f = await fixture(undefined, { flush, recover, maxWaitMs: 60_000 });
  const { store, ledger } = required(f.stores.get(offeror.name));
  const append = ledger.append.bind(ledger);
  const outboxAtAppend: string[] = [];
  vi.spyOn(ledger, "append").mockImplementation((record, ...args) => {
    if (record.type === "message-out")
      outboxAtAppend.push(...f.a.undeliveredOutbound().map(({ id }) => id));
    return append(record, ...args);
  });
  try {
    flush.mockResolvedValueOnce(true).mockResolvedValueOnce(false).mockResolvedValueOnce(false);
    expect(await f.a.withdrawOffer(f.conversation)).toMatchObject({
      disposition: "rejected",
      reason: "record-unavailable",
      outbound: [],
    });
    const aborted = required(records(ledger, "offer-withdrawn")[0]).record.withdrawal;
    expect(typeof aborted).toBe("string");
    expect(records(ledger, "message-release-aborted")).toEqual([
      expect.objectContaining({
        record: { type: "message-release-aborted", id: aborted, reason: "record-unavailable" },
      }),
    ]);
    expect(records(ledger, "message-out").map(({ record }) => record.id)).toEqual([f.offer.id]);
    expect(Object.keys(store.load().recordMessages)).toEqual([f.offer.id]);
    expect(f.a.conversation(f.conversation)?.openProposal?.id).toBe(f.offer.id);
    expect(outboxAtAppend).toEqual([]);

    const beforeRetry = ledger.entries().length;
    // The second write fails and is tried again after the wait. Then the withdrawal starts again.
    for (const written of [true, false, true, true]) flush.mockResolvedValueOnce(written);
    let staged: unknown;
    flush.mockImplementationOnce(async () => {
      staged = records(ledger, "offer-withdrawn").at(-1)?.record.withdrawal;
      expect.soft(f.a.undeliveredOutbound().map(({ id }) => id)).toEqual([f.offer.id]);
      expect.soft(outboxAtAppend).toEqual([]);
      return true;
    });
    const released = await f.a.withdrawOffer(f.conversation);
    expect(released).toMatchObject({
      disposition: "local",
      phase: "refused",
    });
    const withdrawal = required(released.outbound[0]);
    expect(staged).toBe(withdrawal.id);
    // Nothing can send the withdrawal before its go and delivery are recorded.
    expect(outboxAtAppend).toEqual([f.offer.id]);
    expect(f.a.undeliveredOutbound().map(({ id }) => id)).toEqual([f.offer.id, withdrawal.id]);
    const retryDecisions = ledger
      .entries()
      .slice(beforeRetry)
      .map(({ record }) => record)
      .filter(({ type, gate }) => type === "gate-decision" && gate === "outbound-gate");
    expect(retryDecisions.map(({ outcome }) => outcome)).toEqual(["go"]);
  } finally {
    f.a.close();
    f.b.close();
  }
});

it("mirrors a relayed withdrawal before publication and compensates an aborted attempt", async () => {
  const flush = vi.fn(async () => true);
  const f = await fixture(undefined, { flush }, true);
  const { ledger } = required(f.stores.get(offeror.name));
  const bytes = "The quote has been withdrawn.";
  const part = {
    id: "urn:part:withdrawal-notice",
    mediaType: "text/plain",
    bytes,
    digest: digestContent(bytes),
  };
  const statement = "urn:statement:withdrawal-notice";
  try {
    const jws = await signClaim(f.cast.get(offeree.name).ownerKey, {
      id: statement,
      issuer: offeree.party,
      claimType: relayClaimType,
      method: relayMethod,
      issuedAt: f.now().toISOString(),
      contentDigest: part.digest,
      terms: {
        policy: {
          id: `${statement}#terms`,
          permissions: [
            permit("use", statement, [relayPurpose]),
            permit("distribute", statement, [relayPurpose], [offeree.party]),
          ],
        },
      },
    });
    expect(
      await f.a.admitStatements([{ jws }], {
        task: f.conversation,
        taskId: f.conversation,
        purpose: relayPurpose,
      }),
    ).toEqual({ admitted: 1, refused: 0 });
    // withdrawOffer itself does not take relayed content. Exercise the shared release path.
    const emit = (id: string) =>
      f.a["emit"](
        f.conversation,
        "refuse",
        { ref: f.offer.id, reason: "status-withdrawn", termsDigest: f.offerDigest },
        {
          id,
          content: [part],
          evidence: [{ role: "credential", format: "jws-compact", value: jws }],
        },
      );

    const aborted = "urn:test:relayed-withdrawal-aborted";
    const retried = "urn:test:relayed-withdrawal-retried";
    let mirrored: LedgerEntry["record"][] = [];
    const published: { outbox: string[]; withdrawals: unknown[] }[] = [];
    const append = ledger.append.bind(ledger);
    vi.spyOn(ledger, "append").mockImplementation((record, ...args) => {
      if (record.type === "gate-decision" && "outcome" in record && record.outcome === "go")
        published.push({
          outbox: f.a.undeliveredOutbound().map(({ id }) => id),
          withdrawals: mirrored
            .filter((record) => record.type === "offer-withdrawn")
            .map((record) => record.withdrawal),
        });
      return append(record, ...args);
    });
    flush.mockImplementation(async () => {
      const delivered = records(ledger, "message-out").some(({ record }) => record.id === aborted);
      const compensated = records(ledger, "message-release-aborted").some(
        ({ record }) => record.id === aborted,
      );
      if (delivered && !compensated) return false;
      expect.soft(f.a.undeliveredOutbound().map(({ id }) => id)).toEqual([f.offer.id]);
      mirrored = ledger
        .entries()
        .map(({ record }) => record)
        .filter(({ type }) => type === "offer-withdrawn" || type === "message-release-aborted");
      return true;
    });

    await expect(emit(aborted)).rejects.toMatchObject({
      result: { disposition: "rejected", reason: "record-unavailable" },
    });
    expect(mirrored).toEqual([
      expect.objectContaining({ type: "offer-withdrawn", withdrawal: aborted }),
      { type: "message-release-aborted", id: aborted, reason: "record-unavailable" },
    ]);
    expect(published).toEqual([]);
    expect(f.a.conversation(f.conversation)?.openProposal?.id).toBe(f.offer.id);

    expect((await emit(retried)).id).toBe(retried);
    expect(published).toEqual([{ outbox: [f.offer.id], withdrawals: [aborted, retried] }]);
    expect(f.a.undeliveredOutbound().map(({ id }) => id)).toEqual([f.offer.id, retried]);
    expect(f.a.conversation(f.conversation)?.phase).toBe("refused");
  } finally {
    f.a.close();
    f.b.close();
  }
});

it.each([
  "flush",
  "recovery",
] as const)("cleans up a staged withdrawal when mirror %s rejects and allows a retry", async (failure) => {
  const flush = vi.fn(async () => true);
  const recover = vi.fn(async () => {});
  // Without a bound there is no wait (CORE-OUT-9a).
  const bound = failure === "recovery" ? { maxWaitMs: 60_000 } : {};
  const f = await fixture(undefined, { flush, recover, ...bound });
  const { ledger, store } = required(f.stores.get(offeror.name));
  try {
    const error = new Error(`mirror ${failure} failed`);
    flush.mockResolvedValueOnce(true);
    if (failure === "flush") flush.mockRejectedValueOnce(error);
    else {
      flush.mockResolvedValueOnce(false);
      recover.mockRejectedValueOnce(error);
    }
    expect(await f.a.withdrawOffer(f.conversation)).toMatchObject({
      disposition: "rejected",
      reason: "record-unavailable",
      outbound: [],
    });
    expect(recover).toHaveBeenCalledTimes(failure === "recovery" ? 1 : 0);
    const aborted = required(records(ledger, "offer-withdrawn")[0]).record.withdrawal;
    expect(records(ledger, "message-release-aborted").map(({ record }) => record)).toEqual([
      { type: "message-release-aborted", id: aborted, reason: "record-unavailable" },
    ]);
    expect(Object.keys(f.a["state"].recordMessages)).toEqual([f.offer.id]);
    expect([...f.a["retainedMessageViews"].keys()]).toEqual([f.offer.id]);
    expect(f.a.undeliveredOutbound().map(({ id }) => id)).toEqual([f.offer.id]);
    expect(f.a.conversation(f.conversation)?.openProposal?.id).toBe(f.offer.id);

    const released = await f.a.withdrawOffer(f.conversation);
    expect(released).toMatchObject({ disposition: "local", phase: "refused" });
    const withdrawal = required(released.outbound[0]);
    expect(withdrawal.id).not.toBe(aborted);
    expect(Object.keys(store.load().recordMessages)).toEqual([f.offer.id, withdrawal.id]);
  } finally {
    f.a.close();
    f.b.close();
  }
});

it.each([
  ["ends while the record recovers", "protocol-violation", 1],
  ["ends before the record is back", "record-unavailable", 0],
])(
  "withdraws nothing when the offer %s (CORE-OUT-9a)",
  async (_, reason, waits) => {
    let available = true;
    let recover = () => new Promise<void>(() => {});
    const f = await fixture(
      {
        price: 450,
        currency: "GBP",
        validUntil: new Date(Date.parse("2026-11-13T09:00:00.000Z") + 30).toISOString(),
      },
      { flush: async () => available, recover: () => recover(), maxWaitMs: 60_000 },
    );
    if (waits)
      recover = async () => {
        f.advance(30);
        available = true;
      };
    const { ledger } = required(f.stores.get(offeror.name));
    try {
      available = false;
      const from = ledger.entries().length;
      expect(await f.a.withdrawOffer(f.conversation)).toMatchObject({
        disposition: "rejected",
        reason,
        outbound: [],
      });
      const rows = ledger
        .entries()
        .slice(from)
        .map(({ record }) => record);
      expect(rows.filter(({ type }) => type === "record-wait")).toHaveLength(waits);
      expect(
        rows.filter(({ type, gate }) => type === "gate-decision" && gate === "outbound-gate"),
      ).toMatchObject([{ outcome: "stop", reason }]);
      expect(f.a.conversation(f.conversation)?.openProposal?.id).toBe(f.offer.id);
      expect(f.a.undeliveredOutbound().map(({ id }) => id)).toEqual([f.offer.id]);
    } finally {
      f.a.close();
      f.b.close();
    }
  },
  10_000,
);

it("gives back the action slot of a withdrawal that the mirror refused", async () => {
  const flush = vi.fn(async () => true);
  const f = await fixture(undefined, { flush });
  try {
    const budget = f.a["taskBudget"](f.conversation);
    const before = [...budget.actions];
    flush.mockResolvedValueOnce(true).mockResolvedValue(false);
    expect(await f.a.withdrawOffer(f.conversation)).toMatchObject({
      disposition: "rejected",
      reason: "record-unavailable",
    });
    expect(f.a["taskBudget"](f.conversation).actions).toEqual(before);
    // One action is left in the window, so the retry needs the slot that never left.
    flush.mockResolvedValue(true);
    const limits = f.a["limits"];
    Object.defineProperty(f.a, "limits", {
      value: { ...limits, maxActionsPerTaskWindow: before.length + 1 },
    });
    expect(await f.a.withdrawOffer(f.conversation)).toMatchObject({
      disposition: "local",
      phase: "refused",
    });
  } finally {
    f.a.close();
    f.b.close();
  }
});

it("reports the mirror failure when the ledger also refuses the abort row", async () => {
  const flush = vi.fn(async () => true);
  const f = await fixture(undefined, { flush });
  const { ledger } = required(f.stores.get(offeror.name));
  try {
    const error = new Error("mirror flush failed");
    flush.mockResolvedValueOnce(true).mockRejectedValueOnce(error);
    const append = ledger.append.bind(ledger);
    const fault = vi.spyOn(ledger, "append").mockImplementation((record, ...args) => {
      if (record.type === "message-release-aborted") throw new Error("abort row refused");
      return append(record, ...args);
    });
    expect(await f.a.withdrawOffer(f.conversation)).toMatchObject({
      disposition: "rejected",
      reason: "record-unavailable",
    });
    fault.mockRestore();
    expect(f.a.undeliveredOutbound().map(({ id }) => id)).toEqual([f.offer.id]);
    expect(f.a.conversation(f.conversation)?.openProposal?.id).toBe(f.offer.id);
    expect(Object.keys(f.a["state"].recordMessages)).toEqual([f.offer.id]);
  } finally {
    f.a.close();
    f.b.close();
  }
});

it("refuses a withdrawal from a party that did not make the offer, or with another digest", async () => {
  const f = await fixture();
  try {
    const envelope = {
      profile: PILOT_PROFILE,
      configuration: CONFIG_ED25519,
      conversation: f.conversation,
      createdAt: f.now().toISOString(),
      expiresAt: new Date(f.now().getTime() + 3_600_000).toISOString(),
    };
    // The offeree signs a "withdrawal" of the offeror's offer: it is not the offeror.
    const stranger: Message<"refuse"> = {
      ...envelope,
      id: "urn:test:stranger-withdrawal",
      kind: "refuse",
      from: { actor: offeree.actor, onBehalfOf: offeree.party },
      to: { actor: offeror.actor, party: offeror.party },
      body: {
        ref: f.offer.id,
        reason: "status-withdrawn",
        termsDigest: f.offerDigest,
      },
    };
    const before = snapshot(f.a.conversation(f.conversation));
    expect(await f.a.receive(await craftSigned(f.cast.get(offeree.name), stranger))).toMatchObject({
      disposition: "rejected",
      reason: "protocol-violation",
    });
    expect(snapshot(f.a.conversation(f.conversation))).toEqual(before);
    // The offeror itself, naming another digest.
    const wrongDigest: Message<"refuse"> = {
      ...envelope,
      id: "urn:test:wrong-digest",
      kind: "refuse",
      from: { actor: offeror.actor, onBehalfOf: offeror.party },
      to: { actor: offeree.actor, party: offeree.party },
      body: { ref: f.offer.id, reason: "status-withdrawn", termsDigest: "sha-256:other" },
    };
    expect(
      await f.b.receive(await craftSigned(f.cast.get(offeror.name), wrongDigest)),
    ).toMatchObject({ disposition: "rejected", reason: "protocol-violation" });
    expect(f.b.conversation(f.conversation)?.phase).toBe("awaiting-approval");
    // The offeree cannot withdraw an offer it did not make; nothing leaves.
    expect(await f.b.withdrawOffer(f.conversation)).toMatchObject({
      disposition: "rejected",
      reason: "protocol-violation",
      outbound: [],
    });
  } finally {
    f.a.close();
    f.b.close();
  }
});

it.each([
  "offer",
  "conversation",
] as const)("refuses an invalid withdrawal after the %s expires", async (expired) => {
  const f = await fixture({
    price: 450,
    currency: "GBP",
    ...(expired === "offer" && { validUntil: "2026-11-13T10:00:00.000Z" }),
  });
  try {
    f.advance(expired === "offer" ? 2 * 3_600_000 : DEFAULT_LIMITS.conversationTtlMs + 1);
    expect(await f.a.withdrawOffer(f.conversation)).toMatchObject({
      disposition: "rejected",
      reason: expired === "offer" ? "protocol-violation" : "conversation-closed",
      outbound: [],
    });
    const late: Message<"refuse"> = {
      profile: PILOT_PROFILE,
      configuration: CONFIG_ED25519,
      conversation: f.conversation,
      createdAt: f.now().toISOString(),
      expiresAt: new Date(f.now().getTime() + 3_600_000).toISOString(),
      id: "urn:test:late-withdrawal",
      kind: "refuse",
      from: { actor: offeror.actor, onBehalfOf: offeror.party },
      to: { actor: offeree.actor, party: offeree.party },
      body: {
        ref: f.offer.id,
        reason: "status-withdrawn",
        termsDigest: f.offerDigest,
      },
    };
    expect(await f.b.receive(await craftSigned(f.cast.get(offeror.name), late))).toMatchObject({
      disposition: "rejected",
      reason: "protocol-violation",
    });
  } finally {
    f.a.close();
    f.b.close();
  }
});

it("keeps a withdrawn offer withdrawn after a checkpoint and reload on both sides", async () => {
  const f = await fixture();
  const withdrawal = required((await f.a.withdrawOffer(f.conversation)).outbound[0]);
  expect(await f.b.receive(withdrawal.wire)).toMatchObject({ disposition: "accepted" });
  f.a.close();
  f.b.close();
  const a = await f.open(offeror);
  const b = await f.open(offeree);
  try {
    expect(a.conversation(f.conversation)?.phase).toBe("refused");
    expect(b.conversation(f.conversation)?.phase).toBe("refused");
    expect(b.pendingApprovals()).toHaveLength(0);
    expect(await a.withdrawOffer(f.conversation)).toMatchObject({
      disposition: "rejected",
      reason: "conversation-closed",
    });
    // A signed accept of the withdrawn offer, crafted by the offeree's real key, is refused.
    const agreement = "urn:test:agreement";
    const accept: Message<"accept"> = {
      profile: PILOT_PROFILE,
      configuration: CONFIG_ED25519,
      conversation: f.conversation,
      createdAt: f.now().toISOString(),
      expiresAt: new Date(f.now().getTime() + 3_600_000).toISOString(),
      id: "urn:test:late-accept",
      kind: "accept",
      from: { actor: offeree.actor, onBehalfOf: offeree.party },
      to: { actor: offeror.actor, party: offeror.party },
      body: { proposal: f.offer.id, termsDigest: f.offerDigest, agreement },
    };
    expect(await a.receive(await craftSigned(f.cast.get(offeree.name), accept))).toMatchObject({
      disposition: "rejected",
      reason: "conversation-closed",
    });
  } finally {
    a.close();
    b.close();
  }
});

it("binds a withdrawal in the pure state machine to the sender's own open offer", () => {
  const offer = { id: "urn:offer", termsDigest: "sha-256:terms", by: "peer" as const, round: 1 };
  const state: ConversationState = {
    id: "urn:c",
    role: "initiator",
    peer: { actor: "urn:peer" },
    configuration: CONFIG_ED25519,
    phase: "negotiating",
    rounds: 1,
    messageCount: 1,
    openProposal: offer,
    requiredOutcomes: [],
    outcomes: {},
    openedAt: "2026-11-13T09:00:00.000Z",
    updatedAt: "2026-11-13T09:00:00.000Z",
    history: [{ direction: "in", kind: "propose", id: offer.id, phaseAfter: "negotiating" }],
  };
  const withdrawal = (
    body: Record<string, unknown>,
    direction: "in" | "out" = "in",
    from = state,
  ) =>
    transition(
      from,
      {
        type: "message",
        direction,
        at: "2026-11-13T09:05:00.000Z",
        message: {
          kind: "refuse",
          id: "urn:withdrawal",
          conversation: state.id,
          configuration: CONFIG_ED25519,
          body: { ref: offer.id, reason: "status-withdrawn", ...body },
        } as never,
      },
      DEFAULT_LIMITS,
    );
  const admitted = withdrawal({ termsDigest: offer.termsDigest });
  expect(admitted).toMatchObject({ ok: true, state: { phase: "refused" } });
  expect(admitted.ok && admitted.state.openProposal).toBeUndefined();
  for (const result of [
    withdrawal({ termsDigest: offer.termsDigest }, "in", { ...state, id: "urn:different" }),
    withdrawal({ termsDigest: "sha-256:other" }),
    withdrawal({ termsDigest: offer.termsDigest, ref: "urn:another" }),
    withdrawal({ termsDigest: offer.termsDigest }, "in", {
      ...state,
      phase: "refused",
      openProposal: undefined,
    }),
    // Our side cannot withdraw the peer's offer.
    withdrawal({ termsDigest: offer.termsDigest }, "out"),
    transition(
      { ...state, phase: "agreed", openProposal: undefined, agreement: "urn:agreement" },
      {
        type: "message",
        direction: "in",
        at: "2026-11-13T09:05:00.000Z",
        message: {
          kind: "refuse",
          id: "urn:withdrawal",
          conversation: state.id,
          configuration: CONFIG_ED25519,
          body: { ref: offer.id, reason: "status-withdrawn", termsDigest: offer.termsDigest },
        } as never,
      },
      DEFAULT_LIMITS,
    ),
  ])
    expect(result).toMatchObject({ ok: false, reason: "protocol-violation" });
  // Without a digest, a refuse citing the peer's own offer is still a CORE-M-12 violation.
  expect(withdrawal({})).toMatchObject({
    ok: false,
    reason: "protocol-violation",
    detail: "closing notice must refer to a message we sent in this conversation",
  });
});

it("records the withdrawal that cancels the offeree's question under a record policy", async () => {
  const f = await fixture(undefined, undefined, false, false, true);
  try {
    const pending = required(f.b.pendingApprovals()[0]);
    const withdrawal = required((await f.a.withdrawOffer(f.conversation)).outbound[0]);
    await f.b.receive(withdrawal.wire);
    const ledger = required(f.stores.get(offeree.name)).ledger;
    expect(ledger.entries().map(({ record }) => record)).toContainEqual(
      expect.objectContaining({
        type: "question-dropped",
        conversation: f.conversation,
        actionDigest: pending.actionDigest,
        reason: "status-withdrawn",
      }),
    );
    expect(f.b.workHoldingRecord()).toEqual([]);
  } finally {
    f.a.close();
    f.b.close();
  }
});

it.each([
  "both",
  "separate",
  "changed",
  "single",
  "incomplete",
  "missing-items",
  "missing-output",
  "autonomous",
] as const)("binds acceptance and delivery only when shown together (%s)", async (mode) => {
  const f = await fixture(undefined, undefined, false, false, false, { delivery: mode });
  const pending = required(f.b.pendingApprovals()[0]);
  expect(pending.intent.parameters.acceptance).toMatchObject({
    offer: f.offer.id,
    termsDigest: f.offerDigest,
    selection: null,
  });
  const question = f.b.approvalPrompt(pending.actionDigest);
  expect(question).toContain("accept");
  expect(question).toContain("450");
  expect(question).toContain("GBP");
  if (mode === "both" || mode === "changed" || mode === "autonomous") {
    expect(question).toContain("deliver");
    expect(question).toContain("known");
    expect(pending.intent.parameters.delivery).toMatchObject({
      actionId: `urn:awp:action:${actionDigest(f.deliveryIntent)}`,
      actionDigest: actionDigest(f.deliveryIntent),
      intent: f.deliveryIntent,
    });
  } else {
    expect(question).not.toContain("deliver");
  }
  const approval = await f.cast.approval(offeree.name, pending.actionDigest, f.conversation);
  f.b.close();
  const reopened = await f.open(offeree);
  const result = await reopened.submitApproval(approval);
  expect(result.outbound.map((out) => out.kind)).toEqual(
    mode === "both" ? ["accept", "deliver"] : ["accept"],
  );
  expect(reopened.pendingApprovals()).toHaveLength(mode === "both" ? 0 : 1);
  if (mode === "changed" || mode === "autonomous") {
    const next = required(reopened.pendingApprovals()[0]);
    expect(reopened.approvalPrompt(next.actionDigest)).toContain("changed");
    const answer = await f.cast.approval(offeree.name, next.actionDigest, f.conversation);
    expect((await reopened.submitApproval(answer)).outbound.map(({ kind }) => kind)).toEqual([
      "deliver",
    ]);
  }
  if (mode === "both") {
    const ledger = required(f.stores.get(offeree.name)).ledger;
    const sent = records(ledger, "activity").filter(
      ({ record }) => record.activityType === "message-release",
    );
    expect(sent).toHaveLength(2);
    const acceptance = pending.intent.parameters.acceptance as JsonObject;
    const expected = actionDigest({
      ...pending.intent,
      parameters: {
        acceptance: { offer: f.offer.id, termsDigest: f.offerDigest, selection: null },
      },
    });
    expect(acceptance).toMatchObject({
      actionId: `urn:awp:action:${expected}`,
      actionDigest: expected,
    });
    const digests = [acceptance.actionDigest, actionDigest(f.deliveryIntent)];
    expect(digests[0]).not.toBe(pending.actionDigest);
    for (const [index, { record }] of sent.entries())
      expect(record).toMatchObject({
        actionId: `urn:awp:action:${digests[index]}`,
        actionDigest: digests[index],
        messageId: record.id,
        messageDigest: expect.stringMatching(/^sha-256:/),
      });
    for (const { record } of records(ledger, "message-out"))
      expect(record.approvalBinding).toMatchObject({
        links: [
          {
            actionId: `urn:awp:action:${pending.actionDigest}`,
            actionDigest: pending.actionDigest,
          },
        ],
      });
    expect(await reopened.auditRecord()).toMatchObject({ outside: [] });
  }
  expect((await reopened.submitApproval(approval)).outbound).toEqual([]);
  reopened.close();
  f.a.close();
});

it.each([
  ["owner approval", false],
  ["a saved named approval", true],
] as const)("asks the owner about changed paired delivery evidence with %s", async (_, named) => {
  const f = await fixture(undefined, undefined, false, false, true, {
    delivery: "deferred",
    deliveryEvidence: [],
    namedDelivery: named,
  });
  try {
    const accepted = await f.approveAccept();
    if (accepted.message.kind !== "accept") throw new Error("Expected acceptance");
    const agreement = accepted.message.body.agreement;
    const plan = {
      kind: "deliver" as const,
      intent: f.deliveryIntent,
      body: {
        ref: agreement,
        basis: { kind: "agreement", agreement },
        operation,
        output: { answer: "known" },
      },
      evidence: [
        {
          role: "representation",
          format: "jws-compact",
          value: f.cast.get(offeree.name).representationJws,
        },
      ],
    } satisfies OutboundPlan;
    const digest = actionDigest(plan.intent);
    if (named) {
      const key = f.cast.get(offeror.name).actorKey;
      const answer = {
        type: "OrganisationApproval",
        id: "urn:test:delivery-approval",
        signer: offeror.party,
        actor: offeree.actor,
        actionDigest: digest,
        conversation: f.conversation,
        issuedAt: f.now().toISOString(),
        validUntil: accepted.message.expiresAt,
      } satisfies Omit<OrganisationApproval, "kid">;
      f.b["state"].organisationApprovals[digest] = [
        {
          ...answer,
          kid: key.kid,
          jws: await signStatement(key, ORGANISATION_APPROVAL_TYP, answer),
          releaseBinding: {
            ...snapshotApprovalRelease(plan.intent, { type: "message", plan }),
            evidence: describeApprovalEvidence(plan.evidence),
          },
        },
      ];
      await f.b.checkpoint();
    }

    const held = await f.b.sendMessage(f.conversation, plan);
    expect(held.reason).not.toBe("approval-mismatch");
    expect(held).toMatchObject({
      disposition: "pending-approval",
      pendingApproval: { actionDigest: digest, intent: plan.intent },
      outbound: [],
    });
    const ledger = required(f.stores.get(offeree.name)).ledger;
    expect(records(ledger, "approval-requested").at(-1)?.record).toMatchObject({
      actionDigest: digest,
      issuer: offeree.party,
    });
    const released = await f.b.submitApproval(await f.approval());
    expect(released).toMatchObject({
      disposition: "accepted",
      outbound: [
        {
          kind: "deliver",
          message: { body: plan.body, evidence: expect.arrayContaining(plan.evidence) },
        },
      ],
    });
    const repeated = await f.b.receive(f.offer.wire);
    expect(repeated.disposition).toBe("duplicate");
    expect(repeated.outbound.find(({ kind }) => kind === "accept")?.wire).toEqual(accepted.wire);
  } finally {
    f.a.close();
    f.b.close();
  }
});

it("keeps the planned delivery of a replacement until its receipt arrives after restart", async () => {
  const f = await fixture(
    { price: 450, replaces: "urn:agreement:prior" },
    undefined,
    false,
    false,
    true,
    { delivery: "both" },
  );
  const approval = await f.cast.approval(
    offeree.name,
    required(f.b.pendingApprovals()[0]).actionDigest,
    f.conversation,
  );
  const result = await f.b.submitApproval(approval);
  expect(result.outbound.map(({ kind }) => kind)).toEqual(["accept"]);
  const accepted = required(result.outbound[0]);
  f.b.close();
  const reopened = await f.open(offeree);
  try {
    const receipt: Message<"receipt"> = {
      ...f.offer.message,
      id: "urn:test:replacement-receipt",
      kind: "receipt",
      body: {
        ref: digestOf(accepted.message),
        activity: "urn:test:acceptance",
        outcome: "completed",
      },
    };
    const wire = await craftSigned(f.cast.get(offeror.name), receipt);
    expect((await reopened.receive(wire)).outbound.map(({ kind }) => kind)).toEqual(["deliver"]);
    expect(reopened.pendingApprovals()).toEqual([]);
  } finally {
    reopened.close();
    f.a.close();
  }
});

it("checks the agreement again when answering a separate delivery question", async () => {
  const f = await fixture(undefined, undefined, false, false, true, { delivery: "separate" });
  try {
    await f.approveAccept();
    const pending = required(f.b.pendingApprovals()[0]);
    expect(f.b.approvalPrompt(pending.actionDigest)).toContain("known");
    await f.b.recordAgreementEnded(required(f.b.conversation(f.conversation)?.agreement), "Ended");
    const result = await f.b.submitApproval(
      await f.cast.approval(offeree.name, pending.actionDigest, f.conversation),
    );
    expect(result.outbound).toEqual([]);
    expect(result.reason).toBe("no-agreement");
  } finally {
    f.a.close();
    f.b.close();
  }
});

it("releases both parts once for an offer with compensation", async () => {
  const f = await fixture(
    {
      service: "Translation",
      price: 450,
      validFrom: "2026-11-13T09:00:00Z",
      validUntil: "2026-11-14T09:00:00Z",
      compensation: { payee: "urn:payee:alice", amount: "5", currency: "GBP" },
    },
    undefined,
    false,
    false,
    false,
    { delivery: "both" },
  );
  try {
    const approval = await f.cast.approval(
      offeree.name,
      required(f.b.pendingApprovals()[0]).actionDigest,
      f.conversation,
    );
    const result = await f.b.submitApproval(approval);
    expect(result.outbound.map(({ kind }) => kind)).toEqual(["accept", "deliver"]);
    for (const out of result.outbound)
      expect(await f.a.receive(out.wire)).toMatchObject({ disposition: "accepted" });
    expect(f.b.pendingApprovals()).toEqual([]);
  } finally {
    f.a.close();
    f.b.close();
  }
});

/** The JSON-LD without each property that has this IRI as its value. */
function withoutValue(value: unknown, iri: string): unknown {
  if (Array.isArray(value)) return value.map((item) => withoutValue(item, iri));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, item]) => item !== iri && (item as { "@id"?: string } | null)?.["@id"] !== iri)
      .map(([key, item]) => [key, withoutValue(item, iri)]),
  );
}

it.each([
  "no purpose or payer",
  "different purpose",
  "different payer",
  "different payer, addressed to the actor only",
] as const)("checks a signed payment offer with %s in the RDF document", async (difference) => {
  const f = await fixture();
  const base = {
    service: "Translation",
    validFrom: "2026-11-13T09:00:00Z",
    validUntil: "2026-11-14T09:00:00Z",
    compensation: { payee: offeror.party, amount: "5", currency: "GBP" },
  };
  const { payment } = await withPaymentOffer(
    difference === "different purpose" ? { ...base, purpose: "urn:purpose:other" } : base,
    difference.startsWith("different payer") ? offeror.party : offeree.party,
  );
  const mismatched = {
    ...base,
    ...(difference === "no purpose or payer" || difference === "different purpose"
      ? { purpose: "urn:purpose:translation" }
      : {}),
    payment: required(payment),
  };
  const allowed = difference === "no purpose or payer";
  if (allowed) {
    const text = JSON.stringify(mismatched.payment);
    expect(text).toContain(offeree.party);
    mismatched.payment = withoutValue(mismatched.payment, String(offeree.party)) as JsonObject;
    expect(JSON.stringify(mismatched.payment)).not.toContain(offeree.party);
  }
  const offer = f.offer.message as Message<"propose">;
  const wire = await craftSigned(f.cast.get(offeror.name), {
    ...offer,
    ...(difference.endsWith("only") && { to: { actor: offer.to!.actor } }),
    id: "urn:test:mismatched-offer",
    conversation: "urn:test:mismatched-negotiation",
    body: { ...offer.body, terms: mismatched, termsDigest: digestOf(mismatched) },
  });
  const result = await f.b.receive(wire);
  if (allowed) expect(result).toMatchObject({ disposition: "pending-approval" });
  else
    expect(result.outbound[0]?.message, result.reason ?? result.disposition).toMatchObject({
      kind: "refuse",
      body: { reason: "protocol-violation" },
    });
  f.a.close();
  f.b.close();
});

it("records the stopped acceptance locally when the principal declines", async () => {
  const f = await fixture();
  const pending = required(f.b.pendingApprovals()[0]);
  const result = await f.b.submitApproval(
    await f.cast.approval(offeree.name, pending.actionDigest, f.conversation, "deny"),
  );
  const refusal = required(result.outbound[0]);
  expect(JSON.stringify(refusal.message)).not.toContain(pending.actionDigest);
  const ledger = required(f.stores.get(offeree.name)).ledger;
  expect(records(ledger, "message-out").at(-1)?.record).toMatchObject({
    stoppedActionId: `urn:awp:action:${pending.actionDigest}`,
    stoppedActionDigest: pending.actionDigest,
  });
  f.a.close();
  f.b.close();
});

it.each([
  "live",
  "expired",
  "ended",
  "withdrawn",
  "stopped",
  "resumed",
  "refused",
  "replacement",
] as const)("checks the delivery part again after restart (%s)", async (mode) => {
  const f = await fixture(
    mode === "replacement" ? { price: 450, replaces: "urn:agreement:prior" } : undefined,
    undefined,
    false,
    false,
    true,
    { delivery: "deferred" },
  );
  const accept = await f.approveAccept();
  if (accept.message.kind !== "accept") throw new Error("Expected acceptance");
  const agreement = accept.message.body.agreement;
  if (mode === "expired") f.advance(3_600_001);
  if (mode === "ended") await f.b.recordAgreementEnded(agreement, "The agreed period ended");
  if (mode === "withdrawn")
    await f.b.receive(required((await f.a.withdrawOffer(f.conversation)).outbound[0]).wire);
  if (mode === "stopped" || mode === "resumed") {
    await f.b.stop(await f.instruction("stop", 1));
    expect(f.b.principalControl().stopped).toBe(true);
    if (mode === "resumed") {
      await f.b.resume(await f.instruction("resume", 2));
      expect(f.b.principalControl().stopped).toBe(false);
    }
  }
  if (mode === "refused") {
    const refusal: Message<"refuse"> = {
      ...f.offer.message,
      id: "urn:test:refusal",
      inReplyTo: accept.id,
      kind: "refuse",
      body: { ref: accept.id, reason: "protocol-violation" },
    };
    expect(await f.b.receive(await craftSigned(f.cast.get(offeror.name), refusal))).toMatchObject({
      disposition: "accepted",
    });
  }
  f.b.close();
  const reopened = await f.open(offeree);
  const plan = {
    kind: "deliver" as const,
    body: {
      ref: agreement,
      basis: { kind: "agreement", agreement },
      operation,
      output: { answer: "known" },
    },
    intent: f.deliveryIntent,
  };
  const result = await reopened.sendMessage(f.conversation, plan);
  expect(result.outbound.map((out) => out.kind)).toEqual(mode === "live" ? ["deliver"] : []);
  if (mode === "ended" || mode === "replacement") {
    expect(reopened.pendingApprovals()).toEqual([]);
    expect(
      (
        await reopened.sendMessage(f.conversation, {
          ...plan,
          intent: { ...f.deliveryIntent, parameters: {} },
        })
      ).outbound,
    ).toEqual([]);
    expect(reopened.pendingApprovals()).toEqual([]);
  }
  if (mode === "replacement") {
    const receipt: Message<"receipt"> = {
      ...f.offer.message,
      id: "urn:test:acceptance-receipt",
      inReplyTo: accept.id,
      kind: "receipt",
      body: { ref: "urn:test:unrelated", activity: "urn:test:acceptance", outcome: "completed" },
    };
    expect(
      await reopened.receive(await craftSigned(f.cast.get(offeror.name), receipt)),
    ).toMatchObject({ disposition: "accepted" });
    expect((await reopened.sendMessage(f.conversation, plan)).outbound).toEqual([]);
    expect(reopened.pendingApprovals()).toEqual([]);
    const verified = {
      ...receipt,
      id: "urn:test:verified-acceptance-receipt",
      body: { ...receipt.body, ref: digestOf(accept.message) },
    };
    expect(
      await reopened.receive(await craftSigned(f.cast.get(offeror.name), verified)),
    ).toMatchObject({
      disposition: "accepted",
    });
    expect(
      (await reopened.sendMessage(f.conversation, plan)).outbound.map((out) => out.kind),
    ).toEqual(["deliver"]);
  }
  if (mode === "live") {
    expect((await reopened.sendMessage(f.conversation, plan)).outbound).toEqual([]);
  }
  reopened.close();
  f.a.close();
});

it.each<{ terms: JsonObject; summary: string; choice?: string }>([
  {
    terms: { price: 450, currency: "GBP" },
    summary: "price 450 and currency GBP",
  },
  {
    terms: {
      purpose: "urn:purpose:research",
      retentionDays: 10,
      onward: ["urn:recipient:lab", "urn:recipient:clinic"],
    },
    summary:
      "purpose urn:purpose:research, kept at most 10 days and passed on only to urn:recipient:lab and urn:recipient:clinic",
    choice: " Choice option standard.",
  },
  {
    terms: {
      service: "Translation",
      price: 450,
      validFrom: "2026-11-13T09:00:00Z",
      validUntil: "2026-11-14T09:00:00Z",
      compensation: { payee: "urn:payee:alice", amount: "5", currency: "GBP" },
    },
    summary:
      "service Translation, price 450, valid from 2026-11-13T09:00:00Z, valid until 2026-11-14T09:00:00Z and compensation (amount 5 GBP and payee urn:payee:alice)",
  },
])("shows each term once before delivery ($summary)", async ({ terms, summary, choice = "" }) => {
  const f = await fixture(terms, undefined, false, false, false, { delivery: "both" });
  const question = required(f.b.approvalPrompt(required(f.b.pendingApprovals()[0]).actionDigest));
  f.a.close();
  f.b.close();

  expect(question).toBe(
    `May I accept the offer from ${offeror.party}? Terms are ${summary}.${choice} I would then deliver ${operation.id} to ${offeror.party} for urn:purpose:research. Structured values are {"answer":"known"}. ${offeree.party}'s mandate lets the agent use ${operation.id}, after ${offeree.party} approves.`,
  );
});

it.each([
  "stopped-by-principal",
  "status-withdrawn",
] as const)("closes a question without an answer (%s)", async (reason) => {
  const f = await fixture(undefined, undefined, false, false, true);
  const pending = required(f.b.pendingApprovals()[0]);
  if (reason === "stopped-by-principal") {
    await f.b.stop(await f.instruction("stop", 1));
    await f.b.resume(await f.instruction("resume", 2));
  } else {
    await f.b.receive(required((await f.a.withdrawOffer(f.conversation)).outbound[0]).wire);
  }
  const ledger = required(f.stores.get(offeree.name)).ledger;
  const rows = ledger.entries().map(({ record }) => record);
  f.advance(1);
  const approval = await f.cast.approval(offeree.name, pending.actionDigest, f.conversation);
  expect(await f.b.submitApproval(approval)).toMatchObject({
    disposition: "rejected",
    outbound: [],
  });
  expect(f.b.pendingApprovals()).toEqual([]);
  f.a.close();
  f.b.close();
  expect(rows).toContainEqual(
    expect.objectContaining({
      type: "gate-decision",
      outcome: "stop",
      reason,
      actionDigest: pending.actionDigest,
      checks: [],
    }),
  );
  expect(rows.filter((r) => r.type === "approval")).toEqual([]);
});

const offerFrom = async (from: AgentRuntime, to: typeof offeree, terms: JsonObject) => {
  const r = await from.startNegotiation({
    peer: to,
    operation,
    terms,
    models: [],
    discover: false,
    configuration: CONFIG_ED25519,
  });
  expect(r.outbound.length, r.reason ?? r.detail).toBe(1);
  return r;
};
const termsOf = (m: Awaited<ReturnType<typeof pair>>["offer"]) =>
  (m.message as Message<"accept">).body.termsDigest;

it("T1 a delayed receipt leaves another party's agreement in effect", async () => {
  const f = await pair(true);
  const c = await f.open(f.other);
  const change = await f.change();
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  // Receipt is delayed; meanwhile an unrelated party forms an agreement on the same standard terms.
  const o = required((await offerFrom(c, offeree, quote)).outbound[0]);
  expect((await f.b.receive(o.wire)).disposition).toBe("pending-approval");
  const accept = await f.approveAccept(o.conversation);
  const r2 = required((await c.receive(accept.wire)).outbound[0]);
  expect((await f.b.receive(r2.wire)).disposition).toBe("accepted");
  const now = () => f.now().toISOString();
  const st = () =>
    agreementState(f.ledger(offeree).entries(), f.offerDigest, now(), o.conversation);
  expect(st()).toMatchObject({ status: "in-effect" });
  expect((await f.b.receive(receipt.wire)).disposition).toBe("accepted");
  expect((await f.step(o.conversation)).outbound).toHaveLength(1);
  expect(st()).toMatchObject({ status: "in-effect" });
});

it("T3 a change ignores identical terms with a third party", async () => {
  const f = await pair(true);
  const c = await f.open(f.other);
  const o = required((await offerFrom(c, offeree, quote)).outbound[0]);
  await f.b.receive(o.wire);
  const accept = await f.approveAccept(o.conversation);
  await f.b.receive(required((await c.receive(accept.wire)).outbound[0]).wire);
  const offer = required(
    (await offerFrom(f.a, offeree, { ...quote, replaces: [f.offerDigest] })).outbound[0],
  );
  const r = await f.b.receive(offer.wire);
  expect(r.disposition).toBe("pending-approval");
  const replacement = await f.approveAccept(offer.conversation);
  const receipt = required((await f.a.receive(replacement.wire)).outbound[0]);
  await f.b.receive(receipt.wire);
  expect(
    agreementState(
      f.ledger(offeree).entries(),
      f.offerDigest,
      f.now().toISOString(),
      o.conversation,
    ),
  ).toMatchObject({ status: "in-effect" });
});

it("T2 refusal restores the old agreement and excludes a later receipt", async () => {
  const f = await pair();
  const change = await f.propose({
    ...quote,
    validUntil: "2026-11-13T09:00:20Z",
    replaces: [f.offerDigest],
  });
  const n = termsOf(change);
  f.advance(30_000);
  const refused = await f.a.receive(change.wire);
  expect(refused.reason).toBe("expired");
  const answer = required(refused.outbound[0]);
  expect(answer.message).toMatchObject({
    kind: "refuse",
    body: { ref: change.id, reason: "expired" },
  });
  expect((await f.a.receive(change.wire)).outbound[0]?.wire).toEqual(answer.wire);
  expect((await f.b.receive(answer.wire)).disposition).toBe("accepted");
  expect(f.state(offeree, n)).toMatchObject({ status: "void" });
  expect(f.state(offeree, f.offerDigest)).toMatchObject({ status: "in-effect" });
  expect((await f.step(f.conversation)).outbound).toHaveLength(1);
  const contrary = await craftSigned(f.cast.get(offeror.name), {
    ...answer.message,
    id: "urn:test:contrary",
    kind: "receipt",
    body: {
      ref: digestOf(change.message),
      activity: (change.message as Message<"accept">).body.agreement,
      outcome: "completed",
    },
  });
  expect(await f.b.receive(contrary)).toMatchObject({ reason: "protocol-violation" });
  expect(f.state(offeree, n)).toMatchObject({ status: "void" });
});

it("T12 a step under the new agreement that overtakes the receipt", async () => {
  const f = await pair();
  const change = await f.change();
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  const s = await f.a.invokeUnderAgreement({
    conversation: change.conversation,
    operation,
    input: {},
  });
  const wire = required(s.outbound[0]).wire;
  const before = f.b.conversation(change.conversation)?.messageCount;
  const senderPhase = f.a.conversation(change.conversation)?.phase;
  const early = await f.b.receive(wire);
  expect(early.reason).toBe("missing-context");
  expect(early.outbound[0]?.message).toMatchObject({
    kind: "indeterminate",
    body: { reason: "missing-context", ref: s.outbound[0]?.id },
  });
  expect(f.b.conversation(change.conversation)?.messageCount).toBe(before);
  expect((await f.a.receive(required(early.outbound[0]).wire)).disposition).toBe("accepted");
  expect(f.a.conversation(change.conversation)?.phase).toBe(senderPhase);
  expect(
    required(f.stores.get(offeree.name)).store.load().seen[required(s.outbound[0]).id],
  ).toBeUndefined();
  await f.b.receive(receipt.wire);
  const again = await f.b.receive(wire);
  expect(again.disposition).toBe("accepted");
  expect(again.outbound[0]?.message.kind).toBe("unsupported");
});

it("T7 both sides propose to replace the same agreement and both accept", async () => {
  const f = await pair();
  const o = required(
    (await offerFrom(f.a, offeree, { ...quote, replaces: [f.offerDigest] })).outbound[0],
  );
  // B's own offer needs B's approval; get it out before B answers A's.
  const start = await f.b.startNegotiation({
    peer: offeror,
    operation,
    terms: { ...quote, validUntil: "2026-11-14T09:00:00Z", replaces: [f.offerDigest] },
    models: [],
    discover: false,
    configuration: CONFIG_ED25519,
  });
  expect(start.disposition).toBe("pending-approval");
  const mine = required(
    (await f.b.submitApproval(await f.approval(start.conversation!))).outbound[0],
  );
  await f.b.receive(o.wire);
  const acceptB = await f.approveAccept(o.conversation);
  const onA = await f.a.receive(mine.wire);
  const acceptA = required(onA.outbound.find((x) => x.message.kind === "accept"));
  const ra = await f.a.receive(acceptB.wire);
  const rb = await f.b.receive(acceptA.wire);
  for (const [result, peer] of [
    [ra, f.b],
    [rb, f.a],
  ] as const) {
    expect(result.reason).toBe("no-agreement");
    const answer = required(result.outbound[0]);
    expect(answer.message.kind).toBe("refuse");
    expect((await peer.receive(answer.wire)).disposition).toBe("accepted");
  }
  for (const who of [offeror, offeree])
    expect(f.state(who, f.offerDigest)).toMatchObject({ status: "in-effect" });
});

it("T8 replays of one old receipt use up the conversation", async () => {
  const f = await pair();
  const change = await f.change();
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  await f.b.receive(receipt.wire);
  const conv = () => f.b.conversation(change.conversation);
  const before = f.ledger(offeree).entries().length;
  f.advance(16 * 86_400_000);
  const count = conv()?.messageCount;
  for (let i = 0; i < 40; i++) {
    expect((await f.b.receive(receipt.wire)).disposition).toBe("duplicate");
    f.advance(5000);
  }
  expect(conv()?.messageCount).toBe(count);
  expect(
    f
      .ledger(offeree)
      .entries()
      .slice(before)
      .map((e) => e.record.type),
  ).toEqual(Array(40).fill("duplicate"));
  expect((await f.step(change.conversation)).outbound).toHaveLength(1);
});
it.each([
  1000,
  2 * 86_400_000,
])("T6/T9 compact closed agreements at %s ms intervals", async (interval) => {
  const f = await pair(false, 3);
  let a = f.a;
  await a.markHandedOff((await a.undeliveredOutbound()).map((o) => o.id));
  await f.b.markHandedOff(f.b.undeliveredOutbound().map((o) => o.id));
  await a.closeConversation(f.conversation, "settled");
  await f.b.closeConversation(f.conversation, "settled");
  for (let i = 0; i < 6; i++) {
    const o = await offerFrom(a, offeree, {
      ...quote,
      validUntil: new Date(f.now().getTime() + 3600_000 + i).toISOString(),
    });
    const got = await f.b.receive(required(o.outbound[0]).wire);
    expect(got.disposition).toBe("pending-approval");
    const accept = await f.approveAccept(o.conversation);
    const r = required((await a.receive(accept.wire)).outbound[0]);
    await f.b.receive(r.wire);
    await a.markHandedOff([required(o.outbound[0]).id, r.id]);
    await f.b.markHandedOff([accept.id]);
    await a.closeConversation(o.conversation!, "settled");
    await f.b.closeConversation(o.conversation!, "settled");
    f.advance(interval);
    await a.compact();
    await f.b.compact();
    expect(a.conversation(accept.conversation)).toBeUndefined();
    expect(f.b.conversation(accept.conversation)).toBeUndefined();
    expect(f.state(offeror, termsOf(accept))).toMatchObject({ status: "in-effect" });
    expect((await a.recover()).outbound).toHaveLength(0);
    if (interval === 1000 && i === 0) {
      a.close();
      a = await f.open(offeror);
      expect((await a.receive(accept.wire)).outbound[0]?.wire).toEqual(r.wire);
    }
  }
});

it("T10 a vocabulary change after the ordinary replay window", async () => {
  const v = (n: string) =>
    ["uses", "purposes"].map((x) => `https://answerableagents.org/ns/vocab/${x}/${n}`);
  const f = await pair(false, undefined, v("0.1"));
  f.advance(365 * 86_400_000);
  await f.a.compact();
  await f.b.compact();
  f.a.close();
  f.b.close();
  f.vocabularies.push("https://answerableagents.org/ns/vocab/purposes/mortgage/0.1");
  for (const who of [offeror, offeree]) (await f.open(who)).close();
});

it.each([
  "replaces",
  "nothingFurtherDue",
])("uses ordinary domain values for %s under 0.1", async (key) => {
  const f = await fixture({ price: 450, [key]: "Q-17" });
  const wire = f.offer.wire;
  if (!("jsonld" in wire)) throw new Error("Expected RDF");
  expect(JSON.parse(wire.jsonld)["@context"]).toBe(ANSWERABLE_CONTEXT);
  expect(wire.jsonld).not.toContain("awp#" + key);
  const signingKey = f.cast.get(offeror.name).actorKey;
  const original = await writeAttachmentDocument(MessageNode.toNode(f.offer.message));
  expect(wire.attachments).toEqual(original.attachments);
  const expected = await signDocument(original.document, {
    suite: "jws",
    key: signingKey,
    verificationMethod: "urn:awp:key:" + signingKey.kid,
    created: f.offer.message.createdAt,
  });
  expect(wire.jsonld).toBe(JSON.stringify(expected));
});

it("T12 early steps consume the verified sender's rate budget", async () => {
  const f = await pair();
  const change = await f.change();
  await f.a.receive(change.wire);
  const step = required(
    (await f.a.invokeUnderAgreement({ conversation: change.conversation, operation, input: {} }))
      .outbound[0],
  );
  f.advance(DEFAULT_LIMITS.senderWindowMs + 1);
  Object.defineProperty(f.b, "limits", {
    value: { ...DEFAULT_LIMITS, maxMessagesPerSenderWindow: 2 },
  });
  for (let i = 0; i < 2; i++) expect((await f.b.receive(step.wire)).reason).toBe("missing-context");
  expect((await f.b.receive(step.wire)).reason).toBe("bounds-exceeded");
  expect(required(f.stores.get(offeree.name)).store.load().seen[step.id]).toBeUndefined();
});

it("answers an early step that names no principal, and judges it again later", async () => {
  const f = await pair(false, undefined, [], { ...quote, purpose: service });
  const change = await f.change();
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  const step = required(
    (await f.a.invokeUnderAgreement({ conversation: change.conversation, operation, input: {} }))
      .outbound[0],
  );
  const wire = await craftSigned(f.cast.get(offeror.name), {
    ...step.message,
    from: { actor: offeror.actor },
  });
  const early = await f.b.receive(wire);
  expect(early.reason).toBe("missing-context");
  expect(early.outbound).toMatchObject([
    { message: { kind: "indeterminate", body: { ref: step.id, reason: "missing-context" } } },
  ]);
  await f.b.receive(receipt.wire);
  // Now it is admitted under the agreement, and it needed no repeat with a principal.
  expect(await f.b.receive(wire)).toMatchObject({ admitted: true, messageId: step.id });
  f.a.close();
  f.b.close();
});

it("answers an early step that doesn't fit its conversation with what is wrong", async () => {
  const f = await pair(false, undefined, [], { ...quote, purpose: service });
  Object.assign(required(f.b["options"].gates), { conversationCheck: true });
  const change = await f.change();
  await f.a.receive(change.wire);
  const step = required(
    (await f.a.invokeUnderAgreement({ conversation: change.conversation, operation, input: {} }))
      .outbound[0],
  );
  const wire = await craftSigned(f.cast.get(offeror.name), {
    ...step.message,
    from: { actor: offeror.actor },
    body: { ...(step.message.body as object), operation: { id: "urn:op:unknown", version: "1" } },
  });
  // Not the provisional answer: waiting for the receipt would not mend it.
  expect(await f.b.receive(wire)).toMatchObject({
    disposition: "rejected",
    reason: "protocol-violation",
    outbound: [],
  });
  f.a.close();
  f.b.close();
});

it("rejects a refusal after a receipt and a different late receipt", async () => {
  const f = await pair();
  const change = await f.change();
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  await f.b.receive(receipt.wire);
  const sign = (message: object) => craftSigned(f.cast.get(offeror.name), message);
  const refusal = await sign({
    ...receipt.message,
    kind: "refuse",
    id: "urn:test:contrary",
    body: { ref: change.id, reason: "no-agreement" },
  });
  expect((await f.b.receive(refusal)).reason).toBe("protocol-violation");
  expect(f.state(offeree, termsOf(change))).toMatchObject({ status: "in-effect" });
  f.advance(2 * 86_400_000);
  const different = await sign({ ...receipt.message, id: "urn:test:different" });
  expect((await f.b.receive(different)).reason).toBe("expired");
  expect((await f.b.receive(receipt.wire)).disposition).toBe("duplicate");
});

it("can replace an agreement from the record after both conversations were compacted", async () => {
  const f = await pair();
  for (const runtime of [f.a, f.b]) {
    await runtime.markHandedOff(runtime.undeliveredOutbound().map((o) => o.id));
    await runtime.closeConversation(f.conversation, "settled");
    await runtime.compact();
    expect(runtime.conversation(f.conversation)).toBeUndefined();
  }
  const change = await f.change();
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  await f.b.receive(receipt.wire);
  for (const who of [offeror, offeree])
    expect(f.state(who, f.offerDigest)).toMatchObject({ status: "replaced", by: termsOf(change) });
});

it("keeps a pending change through compaction and removes expired formations under a policy", async () => {
  const f = await pair();
  const old = required(records(f.ledger(offeree), "agreement")[0]);
  const change = await f.change();
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  await f.b.markHandedOff([change.id]);
  await f.b.closeConversation(change.conversation, "settled");
  f.advance(31 * 86_400_000);
  await f.b.compact();
  await f.b.removeExpiredRecord();
  expect(f.ledger(offeree).entries()).toContainEqual(old);
  expect(f.state(offeree, f.offerDigest)).toMatchObject({ status: "pending" });
  expect((await f.b.recover()).outbound).toContainEqual(change);
  expect((await f.b.receive(receipt.wire)).disposition).toBe("accepted");
  expect(f.state(offeree, termsOf(change))).toMatchObject({ status: "in-effect" });
  const next = required(records(f.ledger(offeree), "agreement")[1]);
  await f.b.recordAgreementEnded(String(next.record.id), "done");
  f.advance(31 * 86_400_000);
  await f.b.compact();
  expect((await f.b.removeExpiredRecord()).entries).toBeGreaterThan(0);
  expect(f.ledger(offeree).entries()).not.toContainEqual(old);
  expect(f.ledger(offeree).entries()).not.toContainEqual(next);
  expect(f.state(offeree, f.offerDigest)).toBeUndefined();
  expect(f.state(offeree, termsOf(change))).toBeUndefined();
  expect(f.b.agreementsHoldingRecord()).toEqual([]);
  f.a.close();
  f.b.close();
});

it("T10 rejects a vocabulary change inside the ordinary replay window", async () => {
  const f = await pair(
    false,
    undefined,
    ["uses", "purposes"].map((x) => `https://answerableagents.org/ns/vocab/${x}/0.1`),
  );
  f.a.close();
  f.vocabularies.push("https://answerableagents.org/ns/vocab/purposes/mortgage/0.1");
  await expect(f.open(offeror)).rejects.toThrow("vocabulary selection changed");
});

it("a late first receipt acknowledges the acceptance after the offer ends", async () => {
  const f = await fixture({ ...quote, validUntil: "2026-11-13T09:00:20Z" }, undefined, false, true);
  const accept = await f.approveAccept();
  const receipt = required((await f.a.receive(accept.wire)).outbound[0]);
  f.advance(30_000);
  expect((await f.b.receive(receipt.wire)).disposition).toBe("accepted");
  expect(f.b.conversation(f.conversation)?.peerAcknowledgedAgreement).toBe(
    (accept.message as Message<"accept">).body.agreement,
  );
  const withdrawal = await craftSigned(f.cast.get(offeror.name), {
    ...receipt.message,
    id: "urn:test:late-withdrawal",
    kind: "refuse",
    createdAt: f.now().toISOString(),
    expiresAt: new Date(f.now().getTime() + 3600000).toISOString(),
    body: { ref: f.offer.id, reason: "status-withdrawn", termsDigest: f.offerDigest },
  });
  expect(await f.b.receive(withdrawal)).toMatchObject({ reason: "protocol-violation" });
});

it("resolves a pending change after local closure and compaction", async () => {
  const f = await pair();
  const change = await f.change();
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  await f.b.markHandedOff([change.id]);
  await f.b.closeConversation(change.conversation, "settled");
  f.advance(2 * 86_400_000);
  await f.b.compact();
  expect(f.b.conversation(change.conversation)).toBeDefined();
  expect((await f.b.receive(receipt.wire)).disposition).toBe("accepted");
  expect(f.state(offeree, f.offerDigest)).toMatchObject({
    status: "replaced",
    by: termsOf(change),
  });
  await f.b.compact();
  expect(f.b.conversation(change.conversation)).toBeUndefined();
  expect((await f.b.receive(receipt.wire)).disposition).toBe("duplicate");
});

// AUTHORED-BY OpenAI Codex GPT-6
const twoDays = 2 * 86400000;

it.each([
  "expired",
  "withdrawn",
  "closed",
  "ttl",
  "limit",
] as const)("records one final refusal for a %s acceptance, including across restart", async (stop) => {
  const f = await pair();
  const change = await f.change();
  if (stop === "expired") f.advance(twoDays);
  if (stop === "withdrawn") await f.a.withdrawOffer(change.conversation);
  if (stop === "closed") await f.a.closeConversation(change.conversation, "settled");
  if (stop === "ttl" || stop === "limit")
    Object.defineProperty(f.a, "limits", {
      value: {
        ...DEFAULT_LIMITS,
        ...(stop === "ttl" ? { conversationTtlMs: 1 } : { maxMessagesPerConversation: 1 }),
      },
    });
  if (stop === "ttl") f.advance(2);
  const reason =
    stop === "expired"
      ? "expired"
      : stop === "limit"
        ? "protocol-violation"
        : "conversation-closed";
  const first = await f.a.receive(change.wire);
  expect(first.outbound).toHaveLength(1);
  const refusal = required(first.outbound[0]);
  expect(refusal.message).toMatchObject({ kind: "refuse", body: { ref: change.id, reason } });
  const saved = required(f.stores.get(offeror.name)).store.load();
  expect(saved.outbox[refusal.id]?.wire).toEqual(refusal.wire);
  await f.a.markHandedOff(f.a.undeliveredOutbound().map((o) => o.id));
  f.advance(twoDays);
  await f.a.compact();
  f.a.close();
  const a = await f.open(offeror);
  expect((await a.receive(change.wire)).outbound[0]?.wire).toEqual(refusal.wire);
  expect((await f.b.receive(refusal.wire)).disposition).toBe("accepted");
  expect((await f.b.receive(refusal.wire)).disposition).toBe("duplicate");
  expect(f.state(offeree, termsOf(change))?.status).toBe("void");
  expect(f.state(offeree, f.offerDigest)?.status).toBe("in-effect");
  a.close();
  f.b.close();
});

it("voids a refused first acceptance and rejects a change naming it", async () => {
  const f = await fixture({ ...quote, validUntil: "2026-11-13T09:00:20Z" }, undefined, false, true);
  const accept = await f.approveAccept();
  f.advance(30000);
  const refusal = required((await f.a.receive(accept.wire)).outbound[0]);
  f.advance(twoDays);
  expect((await f.b.receive(refusal.wire)).disposition).toBe("accepted");
  const ledger = required(f.stores.get(offeree.name)).ledger;
  expect(records(ledger, "agreement-voided")[0]?.record).toMatchObject({
    withdrawal: refusal.id,
    effects: [],
    released: expect.arrayContaining([accept.id]),
  });
  expect(f.b.agreementsHoldingRecord()).toEqual([]);
  expect(
    await f.b.startNegotiation({
      peer: offeror,
      operation,
      terms: { ...quote, replaces: [f.offerDigest] },
      models: [],
      discover: false,
      configuration: CONFIG_ED25519,
    }),
  ).toMatchObject({ reason: "protocol-violation", outbound: [] });
});

it("expires just the waiting step and continues the settlement, other steps and handler", async () => {
  const onAgreement = vi.fn(() => ({ requiredOutcomes: ["self", "peer"] as const }));
  const f = await fixture(quote, undefined, false, true, true, { onAgreement });
  const first = await f.approveAccept();
  await f.b.receive(required((await f.a.receive(first.wire)).outbound[0]).wire);
  const next = await offerFrom(f.a, offeree, { ...quote, replaces: [f.offerDigest] });
  await f.b.receive(required(next.outbound[0]).wire);
  const change = await f.approveAccept(next.conversation);
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  const step = () =>
    f.b.invokeUnderAgreement({ conversation: change.conversation, operation, input: {} });
  expect((await step()).disposition).toBe("pending-agreement");
  f.advance(7 * 3600000);
  expect((await step()).disposition).toBe("pending-agreement");
  const result = await f.b.receive(receipt.wire);
  expect(result.disposition).toBe("accepted");
  expect(result.outbound.map((o) => o.kind)).toEqual(["invoke"]);
  expect(onAgreement).toHaveBeenCalledTimes(4);
  expect(
    required(f.stores.get(offeree.name))
      .ledger.entries()
      .some(({ record }) => record.reason === "expired"),
  ).toBe(true);
  expect((await f.b.recover()).outbound).toEqual([]);
});

it("recognizes the predecessor from the successor's terms after record removal", async () => {
  const options = { segmentMaxEntries: 1, coreVersion: "1" };
  const f = await fixture(quote, undefined, false, true, true, options);
  const first = await f.approveAccept();
  const answer = required((await f.a.receive(first.wire)).outbound[0]);
  await f.b.receive(answer.wire);
  await f.a.markHandedOff([f.offer.id, answer.id]);
  f.advance(35 * 86400000);
  f.a.close();
  options.coreVersion = "2";
  const a = await f.open(offeror);
  const next = await offerFrom(a, offeree, { ...quote, replaces: [f.offerDigest] });
  await f.b.receive(required(next.outbound[0]).wire);
  const change = await f.approveAccept(next.conversation);
  const receipt = required((await a.receive(change.wire)).outbound[0]);
  await a.markHandedOff([required(next.outbound[0]).id, receipt.id]);
  await a.closeConversation(f.conversation, "settled");
  f.advance(32 * 86400000);
  await a.compact();
  await a.removeExpiredRecord();
  const ledger = required(f.stores.get(offeror.name)).ledger;
  expect(agreementState(ledger.entries(), f.offerDigest, f.now().toISOString())).toBeUndefined();
  const terms = { ...quote, replaces: [f.offerDigest, termsOf(change)] };
  const start = await f.b.startNegotiation({
    peer: offeror,
    operation,
    terms,
    models: [],
    discover: false,
    configuration: CONFIG_ED25519,
  });
  expect(start, JSON.stringify([start.disposition, start.reason])).toMatchObject({
    disposition: "pending-approval",
  });
  const offered = await f.b.submitApproval(await f.approval(start.conversation));
  const wire = required(offered.outbound[0]).wire;
  const received = await a.receive(wire);
  expect(
    received.outbound[0]?.message,
    JSON.stringify([received.reason, received.detail, received.outbound[0]?.message.body]),
  ).toMatchObject({ kind: "accept" });
});

it("keeps the 0.2 formation when a file ledger exceeds its segment bound", async () => {
  const dir = mkdtempSync(join(tmpdir(), "agreements-"));
  try {
    const f = await fixture(quote, undefined, false, true, false, {
      fileLedger: (name) =>
        new FileLedger(join(dir, name), { segmentMaxEntries: 20, maxSegments: 4 }),
    });
    const accept = await f.approveAccept();
    await f.b.receive(required((await f.a.receive(accept.wire)).outbound[0]).wire);
    const ledger = required(f.stores.get(offeree.name)).ledger;
    for (let i = 0; i < 8; i++) {
      f.advance(61000);
      expect(
        (await f.b.invokeUnderAgreement({ conversation: f.conversation, operation, input: {} }))
          .outbound,
      ).toHaveLength(1);
    }
    expect(ledger.entries().length).toBeGreaterThan(100);
    expect(agreementState(ledger.entries(), f.offerDigest, f.now().toISOString())?.status).toBe(
      "in-effect",
    );
    f.a.close();
    f.b.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("keeps the acceptance rows when the next save fails to prune", async () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-pruning-"));
  const path = join(dir, offeree.name);
  const bounds = { segmentMaxEntries: 1, maxSegments: 1 };
  const ledger = new FileLedger(path, bounds);
  try {
    const f = await fixture(quote, undefined, false, true, false, {
      fileLedger: (name) => (name === offeree.name ? ledger : new FileLedger(join(dir, name))),
    });
    const saved = required(f.stores.get(offeree.name));
    const approval = await f.approval();
    let failed: { segment: string; joint: boolean } | undefined;
    const remove = fs.rmSync;
    const fault = vi.spyOn(fs, "rmSync").mockImplementation((file, options) => {
      if (
        !failed &&
        String(file).startsWith(`${path}.seg-`) &&
        Object.keys(saved.store.load().agreements).length
      ) {
        failed = { segment: String(file), joint: !!f.b["writtenTogether"] };
        throw new Error("segment removal failed");
      }
      remove(file, options);
    });
    syncBuiltinESMExports();
    try {
      await expect(f.b.submitApproval(approval)).rejects.toThrow("segment removal failed");
    } finally {
      fault.mockRestore();
      syncBuiltinESMExports();
      f.a.close();
      f.b.close();
    }

    const agreement = required(Object.values(saved.store.load().agreements)[0]);
    expect(records(ledger, "agreement")).toMatchObject([{ record: { id: agreement.id } }]);
    expect(records(ledger, "gate-decision")).toContainEqual(
      expect.objectContaining({
        record: expect.objectContaining({ messageId: agreement.acceptance, outcome: "go" }),
      }),
    );
    expect(failed).toMatchObject({ joint: false });
    const { segment } = required(failed);
    expect(ledger.segments()).toContain(segment);

    const ledgerOnRestart = new FileLedger(path, bounds);
    saved.ledger = ledgerOnRestart;
    const reopened = await f.open(offeree);
    try {
      reopened.recoverRecord();
      expect(reopened.agreements()).toMatchObject([{ id: agreement.id }]);
      expect(ledgerOnRestart.segments()).not.toContain(segment);
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("checks the parties' digest again on sending and receiving an acceptance", async () => {
  const f = await fixture(quote, undefined, false, true);
  const second = required((await offerFrom(f.a, offeree, quote)).outbound[0]);
  await f.b.receive(second.wire);
  const accept = await f.approveAccept();
  await f.a.receive(accept.wire);
  expect(await f.b.submitApproval(await f.approval(second.conversation))).toMatchObject({
    reason: "protocol-violation",
    outbound: [],
  });
  const another = await f.a.startNegotiation({
    peer: offeree,
    operation,
    terms: quote,
    models: [],
    discover: false,
    configuration: CONFIG_ED25519,
  });
  expect(another).toMatchObject({ reason: "protocol-violation", outbound: [] });
  const original = accept.message as Message<"accept">;
  const other = await craftSigned(f.cast.get(offeree.name), {
    ...original,
    id: "urn:test:second-accept",
    conversation: second.conversation,
    inReplyTo: second.id,
    body: {
      ...original.body,
      proposal: second.id,
      agreement: derivedUrn("agreement", {
        proposal: second.id,
        termsDigest: f.offerDigest,
        selection: null,
      }),
    },
  });
  const refusal = await f.a.receive(other);
  expect(refusal.outbound[0]?.message).toMatchObject({
    kind: "refuse",
    body: { ref: "urn:test:second-accept", reason: "protocol-violation" },
  });
  const duplicate = await craftSigned(f.cast.get(offeror.name), {
    ...f.offer.message,
    id: "urn:test:third",
    conversation: "urn:test:third:c",
  });
  expect((await f.b.receive(duplicate)).reason).toBe("protocol-violation");
});

it("converges across loss, replay, late and reordered delivery and restart for an offer, change and early end", async () => {
  const f = await fixture(quote, undefined, false, true);
  let a = f.a;
  let b = f.b;
  const digests = [f.offerDigest];
  let offer = f.offer;
  for (const kind of ["first", "change", "end"]) {
    if (kind !== "first") {
      const terms: JsonObject =
        kind === "change"
          ? { ...quote, replaces: [f.offerDigest] }
          : { replaces: [required(digests[1])], nothingFurtherDue: true };
      offer = required((await offerFrom(a, offeree, terms)).outbound[0]);
      digests.push(digestOf(terms));
      // The first transmission is lost. Two deliveries must only ask once.
      expect((await b.receive(offer.wire)).disposition).toBe("pending-approval");
    }
    expect((await b.receive(offer.wire)).disposition).toBe("duplicate");
    const approval = await f.cast.approval(
      offeree.name,
      required(b.pendingApprovals()[0]).actionDigest,
      offer.conversation,
    );
    const accept = required((await b.submitApproval(approval)).outbound[0]);
    // The first acceptance is lost. The first receipt is lost as well.
    const receipt = required((await a.receive(accept.wire)).outbound[0]);
    await a.markHandedOff([offer.id, receipt.id]);
    await b.markHandedOff([accept.id]);
    a.close();
    b.close();
    f.advance(twoDays);
    a = await f.open(offeror);
    b = await f.open(offeree);
    const retry = required((await a.receive(accept.wire)).outbound[0]);
    expect(retry.wire).toEqual(receipt.wire);
    expect((await b.receive(retry.wire)).disposition).toBe("accepted");
    // Reorder the originals behind the retries, after every envelope has expired.
    expect((await b.receive(offer.wire)).reason).toBe("expired");
    expect((await b.receive(receipt.wire)).disposition).toBe("duplicate");
    expect((await a.receive(accept.wire)).outbound[0]?.wire).toEqual(receipt.wire);
    const states = (who: typeof offeror) =>
      digests.map((digest) =>
        agreementState(
          required(f.stores.get(who.name)).ledger.entries(),
          digest,
          f.now().toISOString(),
        ),
      );
    expect(states(offeror)).toEqual(states(offeree));
    expect(states(offeror).map((s) => s?.status)).toEqual(
      kind === "first"
        ? ["in-effect"]
        : kind === "change"
          ? ["replaced", "in-effect"]
          : ["replaced", "ended", "ended"],
    );
  }
  a.close();
  b.close();
});

it("answers an acceptance first received after the closed offer was compacted", async () => {
  const f = await fixture(quote, undefined, false, true);
  const accept = await f.approveAccept();
  await f.a.markHandedOff([f.offer.id]);
  await f.a.closeConversation(f.conversation, "settled");
  await f.a.compact();
  expect(f.a.conversation(f.conversation)).toBeUndefined();
  f.a.close();
  const a = await f.open(offeror);
  const result = await a.receive(accept.wire);
  expect(result.outbound[0]?.message).toMatchObject({
    kind: "refuse",
    body: { ref: accept.id, reason: "conversation-closed" },
  });
  f.advance(twoDays);
  expect((await a.receive(accept.wire)).outbound[0]?.wire).toEqual(result.outbound[0]?.wire);
  expect((await f.b.receive(required(result.outbound[0]).wire)).disposition).toBe("accepted");
  expect(
    agreementState(
      required(f.stores.get(offeree.name)).ledger.entries(),
      f.offerDigest,
      f.now().toISOString(),
    )?.status,
  ).toBe("void");
  a.close();
  f.b.close();
});

// AUTHORED-BY Codex GPT-6.2 Sol
it("settles once, even across restart and sixty competing acceptances", async () => {
  const f = await pair(true);
  let a = f.a;
  const store = required(f.stores.get(offeror.name)).store;
  const before = store.load();
  expect(before.recordMessages[f.offer.id]).toMatchObject({
    settledAccept: f.accept.id,
    settledDigest: digestOf(f.accept.message),
    answer: f.receipt.id,
  });
  expect(before.seen[f.accept.id]).toBeUndefined();
  expect(stateFromRdf(stateDataset(before)).recordMessages).toEqual(before.recordMessages);
  const replies = new Set<string>();
  for (let i = 0; i < 60; i++) {
    if (i === 30) {
      a.close();
      a = await f.open(offeror);
    }
    f.advance(2000);
    const id = `urn:test:competing:${i}`;
    const wire = await craftSigned(f.cast.get(offeree.name), { ...f.accept.message, id });
    const answer = required((await a.receive(wire)).outbound[0]);
    expect(answer.message).toMatchObject({
      kind: "refuse",
      body: { ref: id, reason: "protocol-violation" },
    });
    replies.add(answer.id);
    if (i === 0) await f.b.receive(answer.wire);
  }
  expect(replies.size).toBe(60);
  const after = store.load();
  expect(after.seen).toEqual(before.seen);
  expect(after.outbox).toEqual(before.outbox);
  expect(after.recordMessages).toEqual(before.recordMessages);
  expect(after.conversations).toEqual(before.conversations);
  expect(after.knownIdentifiers).toEqual(before.knownIdentifiers);
  expect((await a.receive(f.accept.wire)).outbound[0]?.wire).toEqual(f.receipt.wire);
  expect(f.b.conversation(f.conversation)?.phase).toBe("agreed");
  const other = await craftSigned(f.cast.get(f.other.name), {
    ...f.offer.message,
    id: "urn:test:other-offer",
    conversation: "urn:test:other-conversation",
    from: { actor: f.other.actor, onBehalfOf: f.other.party },
    to: { actor: offeror.actor, party: offeror.party },
  });
  expect((await a.receive(other)).disposition).toBe("accepted");
  a.close();
  f.b.close();
}, 60_000);

it("continues in both directions after a competing acceptance", async () => {
  const f = await pair();
  const wire = await craftSigned(f.cast.get(offeree.name), {
    ...f.accept.message,
    id: "urn:test:second",
  });
  expect((await f.a.receive(wire)).reason).toBe("protocol-violation");
  expect(f.a.conversation(f.conversation)?.phase).toBe("agreed");
  const step = required((await f.step(f.conversation)).outbound[0]);
  const reverse = await f.a.invokeUnderAgreement({
    conversation: f.conversation,
    operation,
    input: {},
  });
  expect(reverse.outbound[0]?.message.kind, reverse.reason ?? reverse.detail).toBe("invoke");
  expect((await f.a.receive(step.wire)).disposition).toBe("accepted");
});

it("closes on the first refusal and refuses a corrected acceptance without recording it", async () => {
  const f = await fixture(quote, undefined, false, true);
  const accept = await f.approveAccept();
  const message = accept.message as Message<"accept">;
  const bad = await craftSigned(f.cast.get(offeree.name), {
    ...message,
    id: "urn:test:bad-accept",
    body: { ...message.body, termsDigest: digestOf("bad") },
  });
  const first = required((await f.a.receive(bad)).outbound[0]);
  expect(first.message).toMatchObject({
    kind: "refuse",
    body: { reason: "terms-digest-mismatch" },
  });
  expect(f.a.conversation(f.conversation)?.phase).toBe("refused");
  const second = required((await f.a.receive(accept.wire)).outbound[0]);
  expect(second.message).toMatchObject({
    kind: "refuse",
    body: { reason: "conversation-closed", ref: accept.id },
  });
  expect((await f.b.receive(second.wire)).disposition).toBe("accepted");
  expect((await f.a.receive(bad)).outbound[0]?.wire).toEqual(first.wire);
});

it("answers a competing acceptance provisionally while a representation is undecided", async () => {
  const f = await fixture(quote, undefined, false, true);
  const accept = await f.approveAccept();
  const check = vi.spyOn(f.a["inbound"], "checkRepresentation").mockResolvedValueOnce({
    type: "representation-assessment",
    evaluator: offeror.actor,
    actor: offeree.actor,
    party: offeree.party,
    operation: operation.id,
    at: f.now().toISOString(),
    outcome: "unresolved",
    reason: "lookup-failed",
  });
  expect((await f.a.receive(accept.wire)).outbound[0]?.message.kind).toBe("indeterminate");
  check.mockRestore();
  const competing = await craftSigned(f.cast.get(offeree.name), {
    ...accept.message,
    id: "urn:test:waiting",
  });
  const before = required(f.stores.get(offeror.name)).store.load();
  expect((await f.a.receive(competing)).outbound[0]?.message).toMatchObject({
    kind: "indeterminate",
    body: { reason: "missing-context", ref: "urn:test:waiting" },
  });
  const after = required(f.stores.get(offeror.name)).store.load();
  expect(after.seen).toEqual(before.seen);
  expect(after.outbox).toEqual(before.outbox);
  expect(after.recordMessages).toEqual(before.recordMessages);
  expect((await f.a.receive(accept.wire)).outbound[0]?.message.kind).toBe("receipt");
});

it.each([
  "receipt",
  "refuse",
] as const)("keeps the %s decision through stop, failed sealing, and restart", async (kind) => {
  const f = await fixture(
    kind === "receipt" ? quote : { ...quote, validUntil: "2026-11-13T09:00:20Z" },
    undefined,
    false,
    true,
  );
  const accept = await f.approveAccept();
  f.advance(30_000);
  const instruction = (action: "stop" | "resume", sequence: number) =>
    signPrincipalInstruction(f.cast.get(offeror.name).ownerKey, {
      type: "PrincipalInstruction",
      actor: offeror.actor,
      issuer: offeror.party,
      action,
      sequence,
      issuedAt: f.now().toISOString(),
      validUntil: new Date(f.now().getTime() + 3600000).toISOString(),
    });
  await f.a.stop(await instruction("stop", 1));
  expect((await f.a.receive(accept.wire)).outbound).toEqual([]);
  const store = required(f.stores.get(offeror.name)).store;
  expect(store.load().recordMessages[f.offer.id]).toMatchObject({ settledAccept: accept.id });
  const gate = f.a["outbound"];
  const check = vi.spyOn(gate, "checkMessage").mockImplementationOnce((message, opts) => ({
    ...gate.checkMessage(message, opts),
    outcome: "stop",
    reason: "not-authorised",
  }));
  expect((await f.a.resume(await instruction("resume", 2))).outbound).toEqual([]);
  check.mockRestore();
  const seal = vi.spyOn(f.a["outbound"], "seal").mockImplementationOnce(() => {
    throw new Error("signing store down");
  });
  expect((await f.a.receive(accept.wire)).outbound).toEqual([]);
  seal.mockRestore();
  f.a.close();
  const a = await f.open(offeror);
  const answer = required((await a.recover()).outbound[0]);
  expect(answer.message.kind).toBe(kind);
  await a.stop(await instruction("stop", 3));
  expect((await a.receive(accept.wire)).outbound).toEqual([]);
  await a.resume(await instruction("resume", 4));
  f.offerorList.push({ party: offeree.party, tasks: [], block: true });
  expect((await a.receive(accept.wire)).outbound).toEqual([]);
  f.offerorList.pop();
  expect((await a.receive(accept.wire)).outbound[0]?.wire).toEqual(answer.wire);
  expect((await f.b.receive(answer.wire)).disposition).toBe("accepted");
  expect((await f.b.recover()).outbound).toEqual([]);
});

it("reports the final receipt save failure even when its release ending needs a retry", async () => {
  const dir = mkdtempSync(join(tmpdir(), "final-receipt-"));
  const store = new FileStateStore(join(dir, "offeror"));
  try {
    const f = await fixture(quote, undefined, false, true, true, {
      stateStore: (name) => (name === offeror.name ? store : new MemoryStateStore()),
    });
    try {
      const accept = await f.approveAccept();
      const { ledger } = required(f.stores.get(offeror.name));
      const saveError = new Error("receipt snapshot could not be replaced");
      const append = vi.spyOn(ledger, "append");
      const save = store.save.bind(store);
      let endingIndex: number | undefined;
      vi.spyOn(store, "save").mockImplementation((state) => {
        if (endingIndex !== undefined || !state.recordMessages[f.offer.id]?.answer) {
          save(state);
          return;
        }
        expect(f.a["writtenTogether"]).toBeDefined();
        const decision = store.load().recordMessages[f.offer.id];
        expect(decision).toMatchObject({
          settledAccept: accept.id,
          settledDigest: digestOf(accept.message),
        });
        expect(decision?.answer).toBeUndefined();
        const rename = vi.spyOn(fs, "renameSync").mockImplementationOnce(() => {
          endingIndex = append.mock.calls.length;
          append.mockImplementationOnce(() => {
            throw new Error("release ending could not be appended");
          });
          throw saveError;
        });
        syncBuiltinESMExports();
        try {
          save(state);
        } finally {
          rename.mockRestore();
          syncBuiltinESMExports();
        }
      });

      await expect(f.a.receive(accept.wire)).rejects.toBe(saveError);
      const index = required(endingIndex);
      const ending = append.mock.calls[index]?.[0];
      expect(ending).toMatchObject({
        type: "message-release-aborted",
        reason: "record-unavailable",
      });
      expect(append.mock.calls[index + 1]?.[0]).toEqual(ending);
      expect(records(ledger, "message-release-aborted").map(({ record }) => record)).toEqual([
        ending,
      ]);
      expect(store.load().recordMessages[f.offer.id]?.answer).toBeUndefined();

      const { outbound } = await f.a.recover();
      expect(outbound).toHaveLength(1);
      const receipt = required(outbound[0]);
      expect(receipt.message).toMatchObject({
        kind: "receipt",
        body: { ref: digestOf(accept.message), outcome: "completed" },
      });
      expect(store.load().recordMessages[f.offer.id]?.answer).toBe(receipt.id);
      expect(f.a.outboxMessages(f.conversation).filter((o) => o.kind === "receipt")).toHaveLength(
        1,
      );
    } finally {
      f.a.close();
      f.b.close();
    }
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it("answers a settled acceptance after another message with its identifier", async () => {
  const f = await fixture(quote, undefined, false, true, true, { mixed: true });
  try {
    const accept = await f.approveAccept();
    const { store } = required(f.stores.get(offeror.name));
    const savedOffer = () => store.load().recordMessages[f.offer.id];
    const seal = vi.spyOn(f.a["outbound"], "seal").mockImplementationOnce(() => {
      throw new Error("signing store down");
    });
    try {
      expect((await f.a.receive(accept.wire)).outbound).toEqual([]);
    } finally {
      seal.mockRestore();
    }
    expect(savedOffer()).toMatchObject({ settledAccept: accept.id });
    expect(savedOffer()?.answer).toBeUndefined();

    const other = f.cast.get(f.other.name);
    const conversation = "urn:test:other-conversation";
    const proposal = f.offer.message as Message<"propose">;
    const request = await craftSigned(other, {
      ...proposal,
      id: accept.id,
      conversation,
      from: { actor: f.other.actor, onBehalfOf: f.other.party },
      to: { actor: offeror.actor, party: offeror.party },
      evidence: [{ role: "representation", format: "jws-compact", value: other.representationJws }],
      body: { ...proposal.body, termsDigest: digestOf("different terms") },
    });
    const result = await f.a.receive(request);
    expect(result).toMatchObject({
      disposition: "rejected",
      reason: "replay-conflict",
      outbound: [],
    });
    expect(savedOffer()?.answer).toBeUndefined();

    const { outbound } = await f.a.recover();
    expect(outbound).toHaveLength(1);
    const receipt = required(outbound[0]);
    expect(receipt.message).toMatchObject({
      kind: "receipt",
      conversation: f.conversation,
      inReplyTo: accept.id,
      body: { ref: digestOf(accept.message), outcome: "completed" },
    });
    expect(savedOffer()?.answer).toBe(receipt.id);
  } finally {
    f.a.close();
    f.b.close();
  }
});

it("makes a waiting answer once its recipient is no longer blocked, and only once", async () => {
  const f = await fixture(quote, undefined, false, true);
  const accept = await f.approveAccept();
  const seal = vi.spyOn(f.a["outbound"], "seal").mockImplementationOnce(() => {
    throw new Error("signing store down");
  });
  expect((await f.a.receive(accept.wire)).outbound).toEqual([]);
  seal.mockRestore();
  f.offerorList.push({ party: offeree.party, tasks: [], block: true });
  expect((await f.a.releaseAnswers()).outbound).toEqual([]);
  expect(f.a.waitingAnswers()).toEqual([accept.id]);
  f.offerorList.pop();
  expect((await f.a.releaseAnswers(() => false)).outbound).toEqual([]);
  const { outbound } = await f.a.releaseAnswers();
  expect(outbound.map(({ kind }) => kind)).toEqual(["receipt"]);
  expect(f.a.waitingAnswers()).toEqual([]);
  expect((await f.a.releaseAnswers()).outbound).toEqual([]);
  expect((await f.b.receive(required(outbound[0]).wire)).disposition).toBe("accepted");
  f.a.close();
  f.b.close();
});

it("refuses an acceptance whose question expired, without new input", async () => {
  const f = await fixture(quote, undefined, true, true);
  const accept = await f.approveAccept();
  Object.assign(f.a["options"].gates!, {
    trust: { levels: ["own-list"], onUnknown: "ask-principal" },
  });
  expect((await f.a.receive(accept.wire)).disposition).toBe("pending-approval");
  expect((await f.a.releaseAnswers()).outbound).toEqual([]);
  f.advance(8 * 3600000);
  expect((await f.a.releaseAnswers()).outbound.map(({ kind }) => kind)).toEqual(["refuse"]);
  expect((await f.a.releaseAnswers()).outbound).toEqual([]);
  f.a.close();
  f.b.close();
});

it("resends a lost first acceptance after expiry until its final answer", async () => {
  const f = await fixture(quote, undefined, false, true);
  const accept = await f.approveAccept();
  await f.b.markHandedOff([accept.id]);
  f.advance(25 * 3600000);
  expect(f.b.undeliveredOutbound()).toContainEqual(accept);
  expect((await f.b.recover()).outbound).toContainEqual(accept);
  const answer = required((await f.a.receive(accept.wire)).outbound[0]);
  expect(answer.message.kind).toBe("refuse");
  expect((await f.b.receive(answer.wire)).disposition).toBe("accepted");
  expect((await f.b.recover()).outbound).toEqual([]);
});

it.each([
  "retained",
  "missing",
] as const)("rechecks an approved acceptance after a deletion duty with agreement terms %s", async (terms) => {
  const f = await fixture(quote, undefined, false, true);
  const accept = await f.approveAccept();
  const { agreement } = (accept.message as Message<"accept">).body;
  const offerKey = `_offer:${f.offer.id}`;
  const { store } = required(f.stores.get(offeree.name));
  expect(domainValue(store.load().domain[offerKey])).toEqual(quote);
  f.b["dutyExecutor"]().add({
    kind: "delete",
    source: agreement,
    items: [quote.currency],
    due: f.now().toISOString(),
  });
  expect(f.b.auditDuties()).toMatchObject([{ kind: "delete", status: "discharged" }]);
  expect(store.load().domain[offerKey]).toBeUndefined();
  const formed = required(f.b["state"].agreements[agreement]);
  expect(formed.terms).toEqual(quote);
  if (terms === "missing") {
    f.b["state"].agreements[agreement] = { ...formed, terms: {} };
    const entry = required(f.b["state"].outbox[accept.id]);
    expect(
      f.b["queuedReleaseRefusal"]({ ...entry, approval: undefined }, accept.message),
    ).toBeUndefined();
  }

  expect(f.b.undeliveredOutbound().map((out) => out.id)).toContain(accept.id);

  const result = await f.b.receive(f.offer.wire);
  if (terms === "retained") {
    expect(result.disposition, result.reason).toBe("duplicate");
    expect(result.outbound).toHaveLength(1);
    expect(wireDigest(required(result.outbound[0]).wire)).toBe(wireDigest(accept.wire));
  } else {
    expect(result).toMatchObject({ reason: "approval-mismatch", outbound: [] });
  }
  expect(store.load().domain[offerKey]).toBeUndefined();
});

it("checks a published acceptance's agreement status before looking up missing terms", async () => {
  const f = await fixture(quote, undefined, false, true);
  const accept = (await f.approveAccept()).message as Message<"accept">;
  delete f.b["state"].domain[`_offer:${f.offer.id}`];
  const agreement = required(f.b["state"].agreements[accept.body.agreement]);
  f.b["state"].agreements[agreement.id] = { ...agreement, terms: {} };
  const check = f.b["agreementRefusal"].bind(f.b);
  const status = vi
    .spyOn(f.b as unknown as { agreementRefusal: typeof check }, "agreementRefusal")
    .mockReturnValue({ reason: "expired", detail: `Agreement ${agreement.id} is expired.` });
  try {
    expect(f.b["messageAgreementRefusal"](accept)).toBeUndefined();
    expect(status).not.toHaveBeenCalled();
    f.b["state"].conversations[f.conversation] = {
      ...required(f.b.conversation(f.conversation)),
      peerAcknowledgedAgreement: agreement.id,
    };
    expect(f.b["messageAgreementRefusal"](accept)).toMatchObject({ reason: "expired" });
    expect(status).toHaveBeenCalledOnce();
  } finally {
    f.a.close();
    f.b.close();
  }
});

it("keeps performed terms exclusive until an end under the agreement", async () => {
  const f = await pair();
  for (const rt of [f.a, f.b]) {
    await rt.closeConversation(f.conversation, "settled");
    await rt.compact();
  }
  const propose = () =>
    f.a.startNegotiation({
      peer: offeree,
      operation,
      terms: quote,
      models: [],
      discover: false,
      configuration: CONFIG_ED25519,
    });
  expect(await propose()).toMatchObject({ reason: "protocol-violation", outbound: [] });
  await f.a.recordAgreementEnded(
    (f.accept.message as Message<"accept">).body.agreement,
    "agreed end",
  );
  expect((await propose()).outbound[0]?.message.kind).toBe("propose");
});

// AUTHORED-BY Codex GPT-6.2 Sol
it.each([
  "propose",
  "accept",
] as const)("refuses a deletable item on %s at both gates", async (kind) => {
  const f = await fixture(quote, undefined, false, true, true, { vocabularies: schemes });
  const outgoing = kind === "accept" ? await f.approveAccept() : f.offer;
  const sender = kind === "accept" ? offeree : offeror;
  const issuer = f.cast.get(sender.name);
  const terms = {
    policy: {
      id: "urn:test:duty",
      permissions: [{ type: "permission", action: "use" }],
      obligations: [
        {
          action: "delete",
          constraints: [{ leftOperand: "elapsedTime", operator: "lteq", rightOperand: "P1D" }],
        },
      ],
    },
  };
  const value = await signClaim(issuer.ownerKey, {
    id: "urn:test:claim",
    issuer: sender.party,
    subject: sender.party,
    claimType: "report",
    method: "self-reported",
    asOf: f.now().toISOString(),
    value: 1,
    terms,
  });
  const message = {
    ...outgoing.message,
    id: "urn:test:deletable",
    ...(kind === "propose" && { conversation: "urn:test:propose-deletable" }),
    evidence: [{ role: "credential" as const, format: "jws-compact" as const, value }],
  };
  const gate = kind === "accept" ? f.b["outbound"] : f.a["outbound"];
  expect(gate.checkMessage(message)).toMatchObject({
    outcome: "stop",
    reason: "terms-not-acceptable",
  });
  const receiver = kind === "accept" ? f.a : f.b;
  const result = await receiver.receive(await craftSigned(issuer, message));
  expect(result.outbound[0]?.message, JSON.stringify(result)).toMatchObject({
    kind: "refuse",
    body: { reason: "terms-not-acceptable" },
  });
});

it.each([
  "admit",
  "decline",
  "expire",
] as const)("holds off a second acceptance until the named decision ends in %s", async (how) => {
  const f = await fixture(quote, undefined, false, true);
  const accept = await f.approveAccept();
  const assessment = {
    type: "representation-assessment",
    evaluator: offeror.actor,
    actor: offeree.actor,
    party: offeree.party,
    operation: operation.id,
    at: f.now().toISOString(),
    outcome: "unresolved",
    reason: "approval-required",
    deciderRole: "urn:test:decider",
  } as const;
  const decision = vi.spyOn(f.a["inbound"], "checkRepresentation").mockResolvedValue(assessment);
  expect((await f.a.receive(accept.wire)).disposition).toBe("pending-approval");
  const wire = await craftSigned(f.cast.get(offeree.name), {
    ...accept.message,
    id: "urn:test:other-accept",
  });
  const before = required(f.stores.get(offeror.name)).store.load();
  expect((await f.a.receive(wire)).outbound[0]?.message).toMatchObject({
    kind: "indeterminate",
    body: { reason: "missing-context" },
  });
  const after = required(f.stores.get(offeror.name)).store.load();
  expect(after.seen).toEqual(before.seen);
  expect(after.recordMessages).toEqual(before.recordMessages);
  expect(after.outbox).toEqual(before.outbox);
  expect((await f.a.receive(accept.wire)).outbound[0]?.message).toMatchObject({
    kind: "indeterminate",
    body: { reason: "missing-context" },
  });
  if (how === "decline")
    decision.mockResolvedValue({
      ...assessment,
      outcome: "not-accepted",
      reason: "approval-denied",
    });
  else decision.mockRestore();
  if (how === "expire") f.advance(8 * 3600000);
  const answer = required(
    (how === "expire" ? await f.a.recover() : await f.a.receive(accept.wire)).outbound[0],
  );
  expect(answer.message.kind).toBe(how === "admit" ? "receipt" : "refuse");
  expect((await f.a.receive(accept.wire)).outbound[0]?.wire).toEqual(answer.wire);
  expect((await f.b.receive(answer.wire)).disposition).toBe("accepted");
  decision.mockRestore();
});

it("leaves only the original trust question when another acceptance arrives", async () => {
  const f = await fixture(quote, undefined, false, true);
  const accept = await f.approveAccept();
  Object.assign(f.a["options"].gates!, {
    trust: { levels: ["own-list"], onUnknown: "ask-principal" },
  });
  expect((await f.a.receive(accept.wire)).disposition).toBe("pending-approval");
  const store = required(f.stores.get(offeror.name)).store;
  const before = store.load();
  expect(Object.values(before.trustHolds)).toHaveLength(1);
  const wire = await craftSigned(f.cast.get(offeree.name), {
    ...accept.message,
    id: "urn:test:second-trust",
  });
  expect((await f.a.receive(wire)).outbound[0]?.message).toMatchObject({
    kind: "indeterminate",
    body: { reason: "missing-context" },
  });
  const after = store.load();
  expect(after.trustHolds).toEqual(before.trustHolds);
  expect(after.seen).toEqual(before.seen);
  expect(after.outbox).toEqual(before.outbox);
});

it.each([
  "deny",
  "expired",
] as const)("settles an acceptance after a trust question ends in %s", async (how) => {
  const f = await fixture(quote, undefined, false, true);
  const accept = await f.approveAccept();
  Object.assign(f.a["options"].gates!, {
    trust: { levels: ["own-list"], onUnknown: "ask-principal" },
  });
  expect((await f.a.receive(accept.wire)).disposition).toBe("pending-approval");
  const [id, hold] = required(Object.entries(f.a.pendingTrustRequests())[0]);
  const result =
    how === "deny"
      ? await f.a.submitTrustDecision(
          id,
          await f.cast.approval(offeror.name, hold.digest, f.conversation, "deny"),
        )
      : await (async () => {
          f.advance(8 * 3600000);
          return f.a.recover();
        })();
  const answer = required(result.outbound[0]);
  expect(answer.message).toMatchObject({
    kind: "refuse",
    body: { ref: accept.id, reason: how === "deny" ? "approval-denied" : "expired" },
  });
  expect((await f.a.receive(accept.wire)).outbound[0]?.wire).toEqual(answer.wire);
  expect((await f.b.receive(answer.wire)).disposition).toBe("accepted");
  expect((await f.b.recover()).outbound).toEqual([]);
});

it.each([
  "stop",
  "seal",
  "restart",
] as const)("performs the offeror's plan once with a held receipt during %s", async (how) => {
  const plan = vi.fn(() => ({ requiredOutcomes: ["self"] as const }));
  const f = await fixture(quote, undefined, false, true, true, { onAgreement: plan });
  const accept = await f.approveAccept();
  plan.mockClear();
  const instruction = (action: "stop" | "resume", sequence: number) =>
    signPrincipalInstruction(f.cast.get(offeror.name).ownerKey, {
      type: "PrincipalInstruction",
      actor: offeror.actor,
      issuer: offeror.party,
      action,
      sequence,
      issuedAt: f.now().toISOString(),
      validUntil: new Date(f.now().getTime() + 3600000).toISOString(),
    });
  if (how === "stop") await f.a.stop(await instruction("stop", 1));
  const seal =
    how === "seal"
      ? vi.spyOn(f.a["outbound"], "seal").mockImplementationOnce(() => {
          throw Error("unavailable");
        })
      : undefined;
  if (how === "restart")
    plan.mockImplementationOnce(() => {
      throw new Error("handler interrupted");
    });
  const initial = await f.a.receive(accept.wire);
  expect(initial.outbound.map((o) => o.kind)).toEqual(how === "restart" ? ["receipt"] : []);
  seal?.mockRestore();
  expect(f.a.conversation(f.conversation)?.requiredOutcomes).toEqual(["self"]);
  expect(plan).toHaveBeenCalledTimes(how === "restart" ? 1 : 0);
  if (how === "stop") await f.a.resume(await instruction("resume", 2));
  f.a.close();
  const restored = await f.open(offeror);
  await restored.recover();
  if (how === "restart") expect(plan).toHaveBeenCalledTimes(2);
  else expect(plan).toHaveBeenCalledOnce();
  const answer = required((await restored.receive(accept.wire)).outbound[0]);
  expect(answer.message.kind).toBe("receipt");
  expect((await f.b.receive(answer.wire)).disposition).toBe("accepted");
  expect(plan).toHaveBeenCalledTimes(how === "restart" ? 2 : 1);
});

it("keeps the offer and its receipt after count pruning and exchange compaction", async () => {
  const dir = mkdtempSync(join(tmpdir(), "live-offer-"));
  try {
    const f = await fixture(quote, undefined, false, true, false, {
      fileLedger: (name) =>
        new FileLedger(join(dir, name), { segmentMaxEntries: 5, maxSegments: 2 }),
    });
    const accept = await f.approveAccept();
    const answer = required((await f.a.receive(accept.wire)).outbound[0]);
    await f.a.markHandedOff(f.a.undeliveredOutbound().map((o) => o.id));
    f.a["saveConversation"]({ ...required(f.a.conversation(f.conversation)), phase: "completed" });
    f.advance(26 * 3600000);
    await f.a.compact();
    for (let i = 0; i < 3; i++) {
      f.advance(61000);
      const other = await craftSigned(f.cast.get(offeree.name), {
        ...accept.message,
        id: "urn:test:late:" + i,
        createdAt: f.now().toISOString(),
        expiresAt: new Date(f.now().getTime() + 3600000).toISOString(),
      });
      expect((await f.a.receive(other)).outbound[0]?.message).toMatchObject({
        kind: "refuse",
        body: { reason: "protocol-violation" },
      });
    }
    expect(required(f.stores.get(offeror.name)).ledger.entries()[0]?.seq).toBeGreaterThan(1);
    f.a.close();
    const restored = await f.open(offeror);
    expect((await restored.receive(accept.wire)).outbound[0]?.wire).toEqual(answer.wire);
    restored.close();
    f.b.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it.each([
  "expired",
  "void",
] as const)("stops resending an unanswered acceptance after %s", async (status) => {
  const f = await fixture({ ...quote, end: "2026-11-20" }, undefined, false, true);
  await f.approveAccept();
  if (status === "expired") f.advance(20 * 86400000);
  else await f.b.receive(required((await f.a.withdrawOffer(f.conversation)).outbound[0]).wire);
  expect((await f.b.recover()).outbound.map((o) => o.message.kind)).not.toContain("accept");
  expect(f.b.undeliveredOutbound().map((o) => o.message.kind)).not.toContain("accept");
});

it("refuses the superseded offer without closing the agreed exchange", async () => {
  const f = await fixture(quote, undefined, false, true, true, {
    onProposal: (ctx) => ({
      type: "counter",
      terms: { ...quote, end: "2027-02-01T00:00:00Z" },
      intent: {
        action: "use",
        operation: operation.id,
        target: operation.id,
        recipient: ctx.peer.party,
        conversation: ctx.conversation.id,
        parameters: {},
      },
    }),
  });
  // The offeror's own mandate stays out of what the offeree sends.
  const { evidence: _, ...original } = f.offer.message as Message<"propose">;
  const peer = f.cast.get(offeree.name);
  const from = { actor: offeree.actor, onBehalfOf: offeree.party };
  const to = { actor: offeror.actor, party: offeror.party };
  const terms = { ...quote, end: "2027-01-01T00:00:00Z" };
  const counter = await craftSigned(peer, {
    ...original,
    from,
    to,
    id: "urn:test:counter",
    inReplyTo: original.id,
    body: {
      ...original.body,
      terms,
      termsDigest: digestOf(terms),
      round: 2,
      counters: original.id,
    },
  });
  const newer = required((await f.a.receive(counter)).outbound[0]).message as Message<"propose">;
  expect(newer.kind).toBe("propose");
  const accept = async (offer: Pick<Message<"propose">, "id" | "body">, id: string) => {
    const proposal = offer.id;
    const termsDigest = offer.body.termsDigest;
    return f.a.receive(
      await craftSigned(peer, {
        ...original,
        from,
        to,
        id,
        kind: "accept",
        inReplyTo: proposal,
        body: {
          proposal,
          termsDigest,
          agreement: derivedUrn("agreement", { proposal, termsDigest, selection: null }),
        },
      }),
    );
  };
  expect((await accept(newer, "urn:test:later")).outbound[0]?.message.kind).toBe("receipt");
  const before = f.a.conversation(f.conversation);
  expect((await accept(original, "urn:test:older")).outbound[0]?.message.kind).toBe("refuse");
  expect(f.a.conversation(f.conversation)?.phase).toBe(before?.phase);
  expect(
    (await f.a.invokeUnderAgreement({ conversation: f.conversation, operation, input: {} }))
      .outbound,
  ).toHaveLength(1);
});

it.each([
  false,
  true,
])("delivers under an agreement with a request reference=%s", async (request) => {
  const f = await fixture(quote, undefined, true, true, true, {
    allowRelease: true,
    vocabularies: ["uses", "purposes"].map(
      (n) => "https://answerableagents.org/ns/vocab/" + n + "/0.1",
    ),
  });
  const accept = await f.approveAccept();
  await f.b.receive(required((await f.a.receive(accept.wire)).outbound[0]).wire);
  const agreement = required(
    f.b["state"].agreements[required(f.b.conversation(f.conversation)?.agreement)],
  );
  const ref = request
    ? required(
        (await f.a.invokeUnderAgreement({ conversation: f.conversation, operation, input: {} }))
          .outbound[0],
      )
    : undefined;
  if (ref) await f.b.receive(ref.wire);
  const claim = {
    id: "urn:s:1",
    issuer: offeree.party,
    subject: offeree.party,
    claimType: relayClaimType,
    method: relayMethod,
    asOf: f.now().toISOString(),
    value: "notice",
    terms: {
      policy: {
        id: "urn:p",
        permissions: ["use", "distribute"].map((action) => ({
          type: "permission",
          action,
          constraints: [{ leftOperand: "purpose", operator: "eq", rightOperand: service }],
        })),
      },
    },
  };
  const value = await signClaim(f.cast.get(offeree.name).ownerKey, claim);
  const result = await f.b.sendMessage(f.conversation, {
    kind: "deliver",
    body: {
      ref: ref?.id ?? agreement.id,
      basis: { kind: "agreement", agreement: agreement.termsDigest },
      operation,
      output: {},
    },
    evidence: [{ role: "credential", format: "jws-compact", value }],
  });
  expect(result.outbound[0]?.message.kind, result.reason).toBe("deliver");
  expect((await f.a.receive(required(result.outbound[0]).wire)).disposition).toBe("accepted");
  expect(f.a["gateMemory"].facts.has(claim.id)).toBe(true);
});

const planWithApproval =
  (target = "urn:step:ask"): NonNullable<OperationHandler["onAgreement"]> =>
  (ctx, agreement, side) => {
    if (side === "acceptor") return { requiredOutcomes: ["self"] };
    const intent = {
      action: "use",
      operation: operation.id,
      target: "urn:step:quote",
      recipient: ctx.peer.party,
      conversation: ctx.conversation.id,
      parameters: {},
    };
    const message = {
      kind: "invoke" as const,
      body: {
        operation,
        input: {},
        basis: { kind: "agreement" as const, agreement: agreement.termsDigest },
      },
      intent,
    };
    return {
      requiredOutcomes: ["self"],
      messages: [{ ...message, intent: { ...intent, target } }, message],
      effects: [
        {
          adapter: "urn:test:adapter",
          key: "urn:test:effect",
          activityType: "use",
          params: {},
          intent,
        },
      ],
    };
  };

it("saves the end of an expired performance question, although no answer waits", async () => {
  const f = await fixture(quote, undefined, false, true, false, {
    askStep: true,
    onAgreement: planWithApproval(),
  });
  const accept = await f.approveAccept();
  const answered = await f.a.receive(accept.wire);
  expect(answered.outbound.map(({ kind }) => kind)).toEqual(["receipt"]);
  expect(f.a.pendingApprovals()).toHaveLength(1);
  expect(f.a.waitingAnswers()).toEqual([]);
  const save = vi.spyOn(f.a["store"], "save");
  await f.a.releaseAnswers();
  expect(save).not.toHaveBeenCalled();
  f.advance(8 * 3600000);
  await f.a.releaseAnswers();
  expect(f.a.pendingApprovals()).toEqual([]);
  // A host settles no other approval while the record is ahead of the saved state.
  expect(save).toHaveBeenCalledOnce();
  expect(save.mock.lastCall?.[0].ledgerAuditHead).toEqual(f.a["ledger"].head());
  await f.a.releaseAnswers();
  expect(save).toHaveBeenCalledOnce();
  f.a.close();
  f.b.close();
});

it("keeps the conversation and a held step open after a receipt that names other terms", async () => {
  const f = await fixture(quote, undefined, false, true, false, {
    askStep: true,
    onAgreement: (ctx, agreement, side) => {
      const plan = planWithApproval()(ctx, agreement, side);
      if (side !== "offeror" || plan instanceof Promise) return { requiredOutcomes: ["self"] };
      const [asks, allowed] = plan.messages ?? [];
      return {
        requiredOutcomes: ["peer"],
        messages: [required(allowed), required(asks)],
        effects: [],
      };
    },
  });
  const accept = await f.approveAccept();
  const accepted = await f.a.receive(accept.wire);
  const invoke = required(accepted.outbound.find(({ kind }) => kind === "invoke"));
  const report = (id: string, ref: string) =>
    craftSigned(f.cast.get(offeree.name), {
      ...accept.message,
      id,
      kind: "receipt",
      inReplyTo: invoke.id,
      body: { ref, activity: "urn:test:activity", outcome: "completed", final: true },
    } as Message<"receipt">);
  const wrong = await f.a.receive(await report("urn:test:wrong", digestOf("other terms")));
  expect(wrong).toMatchObject({ disposition: "rejected", reason: "receipt-mismatch" });
  expect(f.a.conversation(f.conversation)?.phase).toBe("agreed");
  expect(f.a.pendingApprovals()).toHaveLength(1);
  // The same report about the agreed terms completes it, and ends the held step.
  expect((await f.a.receive(await report("urn:test:right", f.offerDigest))).disposition).toBe(
    "accepted",
  );
  expect(f.a.conversation(f.conversation)?.phase).toBe("completed");
  expect(f.a.pendingApprovals()).toEqual([]);
  f.a.close();
  f.b.close();
});

it.each([
  "approve",
  "deny",
] as const)("acts on the answer (%s) to an effect at once, although its plan closed the exchange", async (decision) => {
  const f = await fixture(quote, undefined, false, true, true, {
    askStep: true,
    onAgreement: (ctx, agreement, side) => {
      if (side !== "offeror") return { requiredOutcomes: ["self"] };
      return {
        requiredOutcomes: ["self"],
        messages: [
          {
            kind: "receipt",
            body: {
              activity: required(ctx.message).id,
              ref: agreement.termsDigest,
              outcome: "completed",
              final: true,
            },
          },
        ],
        effects: [1, 2].map((i) => ({
          adapter: "urn:test:adapter",
          key: `urn:test:effect:${i}`,
          activityType: "use",
          params: { i },
          intent: {
            action: "use",
            operation: operation.id,
            target: "urn:step:ask",
            recipient: offeree.party,
            conversation: ctx.conversation.id,
            parameters: { i },
          },
        })),
      };
    },
  });
  const accept = await f.approveAccept();
  await f.a.receive(accept.wire);
  expect(f.a.conversation(f.conversation)?.phase).toBe("completed");
  expect(f.a.pendingApprovals()).toHaveLength(2);
  for (const done of [1, 2]) {
    f.advance(1000);
    const { actionDigest } = required(f.a.pendingApprovals()[0]);
    const answered = await f.a.submitApproval(
      await f.cast.approval(offeror.name, actionDigest, f.conversation, decision),
    );
    expect(answered.disposition, answered.detail).toBe("accepted");
    expect(f.a.effectStates().filter(({ status }) => status === "concluded")).toHaveLength(done);
    expect(f.execute).toHaveBeenCalledTimes(decision === "approve" ? done : 0);
  }
  // A later recovery has nothing left to do or to ask.
  await f.a.recover();
  expect(f.execute).toHaveBeenCalledTimes(decision === "approve" ? 2 : 0);
  expect(f.a.pendingApprovals()).toEqual([]);
  f.a.close();
  f.b.close();
});

const holdRoutes = ["trust", "configuration", "named", "context"] as const;
const endings = [
  "grant",
  "decline",
  "expiry",
  "stop",
  "block",
  "restart",
  "repeat",
  "stopped-repeat",
  "seal",
] as const;
const cases = [false, true].flatMap((policy) =>
  holdRoutes.flatMap((route) => endings.map((end) => ({ policy, route, end }))),
);
it.each(cases)("acceptance hold $route / $end / record policy $policy", async ({
  policy,
  route,
  end,
}) => {
  const f = await fixture(quote, undefined, route === "trust", true, policy, {
    configurationApproval: route === "configuration",
    askStep: true,
    onAgreement: planWithApproval(),
  });
  const accept = await f.approveAccept();
  let a = f.a;
  const setup = () => {
    if (route === "trust")
      Object.assign(a["options"].gates!, {
        trust: { levels: ["own-list"], onUnknown: "ask-principal" },
      });
    if (route === "configuration")
      a["state"].strongestConfigurations = {
        [offeree.party]: { configuration: CONFIG_QUERY, lastSeenAt: f.now().toISOString() },
      };
    if (route === "named" || route === "context")
      return vi.spyOn(a["inbound"], "checkRepresentation").mockResolvedValue({
        type: "representation-assessment",
        evaluator: offeror.actor,
        actor: offeree.actor,
        party: offeree.party,
        operation: operation.id,
        at: f.now().toISOString(),
        outcome: "unresolved",
        ...(route === "named"
          ? { reason: "approval-required" as const, deciderRole: "urn:test:role" }
          : { reason: "lookup-failed" as const }),
      });
  };
  let check = setup();
  const first = await a.receive(accept.wire);
  if (route === "context") expect(first.outbound[0]?.kind).toBe("indeterminate");
  else expect(first.disposition, first.reason).toBe("pending-approval");
  const instruction = (action: "stop" | "resume", sequence: number) =>
    signPrincipalInstruction(f.cast.get(offeror.name).ownerKey, {
      type: "PrincipalInstruction",
      actor: offeror.actor,
      issuer: offeror.party,
      action,
      sequence,
      issuedAt: f.now().toISOString(),
      validUntil: new Date(f.now().getTime() + 3600000).toISOString(),
    });
  const held = () => a["state"].recordMessages[f.offer.id]?.settledAccept;
  const repeat = () => a.receive(accept.wire);
  const decide = async (deny: boolean) => {
    if (route === "trust") {
      const [id, hold] = required(Object.entries(a.pendingTrustRequests())[0]);
      return a.submitTrustDecision(
        id,
        await f.cast.approval(offeror.name, hold.digest, f.conversation, deny ? "deny" : "approve"),
      );
    }
    if (route === "configuration")
      return a.submitApproval(
        await f.cast.approval(
          offeror.name,
          required(first.pendingApproval).actionDigest,
          f.conversation,
          deny ? "deny" : "approve",
        ),
      );
    if (deny)
      check?.mockResolvedValue({
        type: "representation-assessment",
        evaluator: offeror.actor,
        actor: offeree.actor,
        party: offeree.party,
        operation: operation.id,
        at: f.now().toISOString(),
        outcome: "not-accepted",
        reason: "approval-denied",
      });
    else check?.mockRestore();
    return repeat();
  };
  let answer: Awaited<ReturnType<typeof repeat>>;
  if (end === "grant" || end === "decline") answer = await decide(end === "decline");
  else if (end === "expiry") {
    f.advance(8 * 3600000);
    answer = await a.recover();
    if (route === "context") answer = await repeat();
  } else {
    if (end === "restart") {
      a.close();
      a = await f.open(offeror);
      check = setup();
    }
    if (end === "stop" || end === "stopped-repeat") {
      await a.stop(await instruction("stop", 1));
      if (end === "stopped-repeat") expect((await repeat()).outbound).toEqual([]);
      expect((await a.resume(await instruction("resume", 2))).outbound).toEqual([]);
      f.advance(1000);
    }
    if (end === "block") {
      f.offerorList.push({ party: offeree.party, tasks: [], block: true });
      expect((await repeat()).outbound).toEqual([]);
      f.offerorList.pop();
    }
    if (end === "seal" || end === "repeat" || end === "restart") {
      const seal =
        end === "seal"
          ? vi.spyOn(a["outbound"], "seal").mockImplementationOnce(() => {
              throw Error("unavailable");
            })
          : undefined;
      const interim = await repeat();
      expect(interim.outbound.every((o) => o.kind === "indeterminate")).toBe(true);
      seal?.mockRestore();
      if (route === "named")
        expect(a["state"].seen[accept.id]?.disposition).toBe("pending-approval");
    }
    expect(held()).toBeUndefined();
    if (end === "stop" || end === "stopped-repeat" || end === "block") {
      if (route === "trust" || route === "configuration")
        expect((await repeat()).disposition).toBe("pending-approval");
    }
    answer = await decide(false);
  }
  const final = required(answer.outbound[0]);
  const refused = end === "decline" || end === "expiry";
  expect(final.kind).toBe(refused ? "refuse" : "receipt");
  expect(held()).toBe(accept.id);
  expect((await repeat()).outbound.map((o) => o.wire)).toEqual([final.wire]);
  expect((await f.b.receive(final.wire)).disposition).toBe("accepted");
  const count = () => Object.values(a["state"].outbox).filter((o) => o.kind === "invoke").length;
  expect(f.execute).not.toHaveBeenCalled();
  expect(count()).toBe(0);
  expect(a.pendingApprovals()).toHaveLength(refused ? 0 : 1);
  if (!refused) {
    expect(answer.outbound.map((o) => o.kind)).toEqual(["receipt"]);
    const hold = required(a.pendingApprovals()[0]);
    f.advance(1000);
    const approval = await f.cast.approval(offeror.name, hold.actionDigest, f.conversation);
    const approved = await a.submitApproval(approval);
    expect(
      approved.outbound.map((o) => o.kind),
      JSON.stringify([approved.disposition, approved.reason, approved.detail]),
    ).toEqual(["invoke", "invoke"]);
  }
  expect((await a.recover()).outbound.filter((o) => o.kind === "invoke")).toEqual([]);
  expect(a.pendingApprovals()).toEqual([]);
  expect(count()).toBe(refused ? 0 : 2);
  expect(f.execute).toHaveBeenCalledTimes(refused ? 0 : 1);
  check?.mockRestore();
  a.close();
  f.b.close();
});

it.each([
  "startup",
  "second-message",
  "ended",
  "erased",
  "handler-error",
  "missing-handler",
  "next-receive",
] as const)("recovers performance after %s without losing a plan step", async (how) => {
  const plan: NonNullable<OperationHandler["onAgreement"]> = (ctx, agreement, side) => {
    if (side === "acceptor") return { requiredOutcomes: ["self"] };
    const intent = {
      action: "use",
      operation: operation.id,
      target: operation.id,
      recipient: ctx.peer.party,
      conversation: ctx.conversation.id,
      parameters: {},
    };
    const message = {
      kind: "invoke" as const,
      body: {
        operation,
        input: {},
        basis: { kind: "agreement" as const, agreement: agreement.termsDigest },
      },
      intent,
    };
    return {
      requiredOutcomes: ["self"],
      messages: how === "second-message" ? [message, message] : [message],
    };
  };
  const handler = vi.fn(plan);
  const f = await fixture(
    how === "ended" ? { ...quote, end: "2026-11-20" } : quote,
    undefined,
    false,
    true,
    true,
    { onAgreement: handler, trackHandOff: false },
  );
  const accept = await f.approveAccept();
  handler.mockClear();
  const gate = f.a["outbound"];
  const real = gate.seal.bind(gate);
  let attempt = 0;
  const spy = vi.spyOn(gate, "seal").mockImplementation((...args) => {
    if (++attempt === (how === "second-message" ? 3 : 1)) throw Error("unavailable");
    return real(...args);
  });
  const initial = await f.a.receive(accept.wire);
  spy.mockRestore();
  expect(initial.outbound.map((o) => o.kind)).toEqual(
    how === "second-message" ? ["receipt", "invoke"] : [],
  );
  expect(handler).toHaveBeenCalledTimes(how === "second-message" ? 1 : 0);
  const offer = () => f.a["state"].recordMessages[f.offer.id];
  expect(offer()?.performancePending).toBe(true);
  if (how === "ended") f.advance(20 * 86400000);
  if (how === "erased") f.a["retainedMessageViews"].delete(accept.id);
  if (how === "handler-error")
    handler.mockImplementationOnce(() => {
      throw Error("failed");
    });
  if (how === "missing-handler") f.a["handlers"].clear();
  let a = f.a;
  if (how === "startup" || how === "second-message") {
    a.close();
    a = await f.open(offeror);
  }
  const recovery =
    how === "next-receive"
      ? await a.receive(
          await craftSigned(f.cast.get(offeree.name), {
            ...accept.message,
            id: "urn:test:another-accept",
          }),
        )
      : await a.recover();
  const kinds = recovery.outbound.map((o) => o.kind);
  if (how === "handler-error" || how === "missing-handler") {
    expect(offer()?.performancePending).toBe(true);
    expect(a.conversation(f.conversation)?.requiredOutcomes).toEqual(["self"]);
    if (how === "missing-handler") return;
    expect((await a.recover()).outbound.map((o) => o.kind)).toContain("invoke");
  } else if (how === "ended" || how === "erased") {
    expect(handler).not.toHaveBeenCalled();
    expect(kinds).not.toContain("invoke");
  } else {
    expect(kinds.filter((k) => k === "invoke")).toHaveLength(1);
    expect(kinds.indexOf("receipt")).toBeLessThan(kinds.indexOf("invoke"));
  }
  expect(a["state"].recordMessages[f.offer.id]?.performancePending).toBeUndefined();
  expect((await a.recover()).outbound.filter((o) => o.kind === "invoke")).toEqual([]);
  const messages = Object.values(a["state"].outbox).filter((o) => o.kind === "invoke");
  expect(messages).toHaveLength(
    how === "second-message" ? 2 : how === "ended" || how === "erased" ? 0 : 1,
  );
  expect(handler).toHaveBeenCalledTimes(
    how === "handler-error" ? 2 : how === "ended" || how === "erased" ? 0 : 1,
  );
});

it.each([
  true,
  false,
])("a newly trusted sender closes the hold without refusing the offer, policy %s", async (policy) => {
  const f = await fixture(quote, undefined, true, true, policy);
  const accept = await f.approveAccept();
  Object.assign(f.a["options"].gates!, {
    trust: { levels: ["own-list"], onUnknown: "ask-principal" },
  });
  expect((await f.a.receive(accept.wire)).disposition).toBe("pending-approval");
  const hold = required(Object.values(f.a.pendingTrustRequests())[0]);
  const audit = vi.spyOn(f.a as unknown as { auditEntries(): unknown[] }, "auditEntries");
  f.a["expireAcceptQuestions"]();
  expect(audit).not.toHaveBeenCalled();
  audit.mockRestore();
  f.a["state"].trustPins.push({
    kid: hold.kid,
    party: hold.party,
    purpose: hold.purpose,
    expiresAt: new Date(f.now().getTime() + 3600000).toISOString(),
  });
  const receipt = required((await f.a.receive(accept.wire)).outbound[0]);
  expect(receipt.kind).toBe("receipt");
  expect(f.a.pendingTrustRequests()).toEqual({});
  expect((await f.b.receive(receipt.wire)).disposition).toBe("accepted");
});

const planEnds = ["approve", "deny", "expire", "final refusal"] as const;
it.each(
  (["offeror", "acceptor"] as const).flatMap((side) => planEnds.map((end) => ({ side, end }))),
)("continues the $side saved plan after a restarted approval ends with $end", async ({
  side,
  end,
}) => {
  const who = side === "offeror" ? offeror : offeree;
  const target = side === "offeror" ? "urn:step:ask" : operation.id;
  const handler = vi.fn<NonNullable<OperationHandler["onAgreement"]>>((ctx, agreement, role) =>
    role === side
      ? planWithApproval(target)(ctx, agreement, "offeror")
      : { requiredOutcomes: ["self"] },
  );
  const f = await fixture(quote, undefined, false, true, end !== "expire" || side === "offeror", {
    askStep: true,
    onAgreement: handler,
  });
  const accepted = await f.b.submitApproval(await f.approval());
  const accept = required(accepted.outbound.find((o) => o.kind === "accept"));
  const answered = await f.a.receive(accept.wire);
  const receipt = required(answered.outbound.find((o) => o.kind === "receipt"));
  const settled = await f.b.receive(receipt.wire);
  const runtime = side === "offeror" ? f.a : f.b;
  const hold = required(runtime.pendingApprovals()[0]);
  const reported =
    side === "offeror"
      ? answered.pendingApproval
      : (accepted.pendingApproval ?? settled.pendingApproval);
  expect(reported?.actionDigest).toBe(hold.actionDigest);
  expect(Object.values(runtime["state"].outbox).filter((o) => o.kind === "invoke")).toEqual([]);
  expect(f.execute).not.toHaveBeenCalled();
  runtime.close();

  const restored = await f.open(who);
  expect(restored.pendingApprovals()).toMatchObject([{ actionDigest: hold.actionDigest }]);
  expect((await restored.recover()).outbound.filter((o) => o.kind === "invoke")).toEqual([]);
  expect(f.execute).not.toHaveBeenCalled();
  if (end === "final refusal") {
    const authorise = restored["authorise"].bind(restored);
    vi.spyOn(
      restored as unknown as { authorise: AgentRuntime["authorise"] },
      "authorise",
    ).mockImplementation((intent, ...args) => {
      const decision = authorise(intent, ...args);
      return intent.target === target
        ? { ...decision, outcome: "deny", reason: "not-authorised" }
        : decision;
    });
  }
  const rows = () =>
    required(f.stores.get(who.name))
      .ledger.entries()
      .map(({ record }) => record);
  if (end === "expire") f.advance((side === "offeror" ? 31 * 24 : 7) * 3_600_000);
  const result =
    end === "expire"
      ? await restored.recover()
      : await restored.submitApproval(
          await f.cast.approval(
            who.name,
            hold.actionDigest,
            hold.conversation,
            end === "deny" ? "deny" : "approve",
          ),
        );
  const proceeds = end === "approve" || end === "final refusal";
  const count = end === "approve" ? 2 : proceeds ? 1 : 0;
  expect(result.outbound.filter((o) => o.kind === "invoke")).toHaveLength(count);
  expect(restored.pendingApprovals()).toEqual([]);
  expect(f.execute).toHaveBeenCalledTimes(proceeds ? 1 : 0);
  const endings = () =>
    rows().filter(
      (row) => row.actionDigest === hold.actionDigest && row.type === "question-dropped",
    );
  const denied = () =>
    rows().filter((row) => row.subject === hold.actionDigest && row.type === "action-stopped");
  if (end === "expire") expect(endings()).toMatchObject([{ reason: "expired" }]);
  if (end === "deny") expect(denied()).toMatchObject([{ reason: "approval-denied" }]);
  const repeated = await restored.receive(side === "offeror" ? accept.wire : receipt.wire);
  expect(repeated.outbound.filter((o) => o.kind === "invoke")).toEqual([]);
  expect((await restored.recover()).outbound.filter((o) => o.kind === "invoke")).toEqual([]);
  expect(endings()).toHaveLength(end === "expire" ? 1 : 0);
  expect(denied()).toHaveLength(end === "deny" ? 1 : 0);
  expect(handler.mock.calls.filter(([, , role]) => role === side)).toHaveLength(1);
  expect(f.execute).toHaveBeenCalledTimes(proceeds ? 1 : 0);
  restored.close();
  (side === "offeror" ? f.b : f.a).close();
});

/** Let only a message's own time limit end it, not the idle limit of its conversation. */
const neverIdle = (runtime: AgentRuntime) => {
  const engine = runtime as unknown as { limits: { conversationTtlMs: number } };
  engine.limits = { ...engine.limits, conversationTtlMs: Number.MAX_SAFE_INTEGER };
};

const unsent = (runtime: AgentRuntime) =>
  runtime.agreementMessages().map(({ state, id }) => [state, id]);

it("keeps an offer that never left through a restart, until a binding takes it", async () => {
  const f = await fixture(quote, undefined, false, true);
  expect(unsent(f.a)).toEqual([["due", f.offer.id]]);
  f.a.close();
  const a = await f.open(offeror);
  expect(unsent(a)).toEqual([["due", f.offer.id]]);
  expect(a.messageProgress(f.offer.id)).toEqual({ state: "kept", released: true });
  await a.markHandedOff([f.offer.id]);
  expect(unsent(a)).toEqual([]);
  a.close();
  f.b.close();
});

it.each([
  "accepted",
  "withdrawn",
  "expired",
  "lapsed",
])("does not keep an offer to send once it is %s", async (end) => {
  const terms = { ...quote, ...(end === "lapsed" && { validUntil: "2026-11-13T09:00:01.000Z" }) };
  const f = await fixture(terms, undefined, false, true);
  if (end === "accepted") await f.a.receive((await f.approveAccept()).wire);
  else if (end === "withdrawn") await f.a.withdrawOffer(f.conversation);
  else {
    neverIdle(f.a);
    f.advance(end === "lapsed" ? 1000 : 400 * 24 * 3600_000);
  }
  expect(unsent(f.a)).toEqual([["retry", f.offer.id]]);
  const { ledger } = required(f.stores.get(offeror.name));
  const rows = () => records(ledger, "gate-decision").map(({ record }) => record);
  const before = rows().length;
  await f.a.releaseAgreementMessages([f.offer.id]);
  expect(unsent(f.a)).toEqual([]);
  // The record says why only where nothing else does.
  expect(rows().slice(before)).toMatchObject(
    end === "expired" || end === "lapsed" ? [{ outcome: "stop", reason: "expired" }] : [],
  );
  f.a.close();
  f.b.close();
});

it.each(
  ["withdrawn", "lapsed", "expired", "idle", "closed as idle", "closed by the operator"].flatMap(
    (end) =>
      ["before the start", "before an old copy goes", "before the last check"].map(
        (moment) => [end, moment] as const,
      ),
  ),
)("does not send an offer that is %s %s", async (end, moment) => {
  const terms = { ...quote, ...(end === "lapsed" && { validUntil: "2026-11-13T09:00:01.000Z" }) };
  const f = await fixture(terms, undefined, false, true, true, { trackHandOff: true });
  const [due] = f.a.agreementMessages();
  if (due?.state !== "due") throw new Error("The offer is not listed as due");
  expect(f.a.undeliveredOutbound().map(({ id }) => id)).toEqual([f.offer.id]);
  const { ledger } = required(f.stores.get(offeror.name));
  const change = async () => {
    if (end === "withdrawn") await f.a.withdrawOffer(f.conversation);
    else if (end === "closed by the operator")
      await f.a.closeConversation(f.conversation, "The customer called.");
    else if (end === "expired") {
      neverIdle(f.a);
      f.advance(400 * 24 * 3600_000);
    } else if (end === "lapsed") f.advance(1000);
    else {
      const engine = f.a as unknown as {
        limits: { conversationTtlMs: number };
        guardCapacity(): void;
      };
      engine.limits = { ...engine.limits, conversationTtlMs: 500 };
      f.advance(1000);
      if (end === "closed as idle") engine.guardCapacity();
    }
  };
  let sent = 0;
  if (moment !== "before the last check") await change();
  if (moment === "before an old copy goes") {
    await f.a.releaseAgreementMessages([f.offer.id]);
    expect(unsent(f.a)).toEqual([]);
  }
  const result = await f.a.transmit(transmitRequest(due.message), {
    send: async (_out, lastCheck) => {
      if (moment === "before the last check") await change();
      lastCheck();
      sent += 1;
      return { outcome: "accepted", providerRef: "test" };
    },
  });
  // A withdrawal and the operator's close have rows of their own.
  const own = ["withdrawn", "closed by the operator"].includes(end);
  expect(result).toMatchObject({ status: "refused", reason: own ? "no-agreement" : "expired" });
  if (end === "expired" && moment !== "before an old copy goes")
    expect(result).toMatchObject({ detail: expect.stringContaining("message expired at") });
  expect(sent).toBe(0);
  expect(f.a.undeliveredOutbound().map(({ kind }) => kind)).not.toContain("propose");
  // The record says once why the offer ended, also after the next look at the list.
  await f.a.releaseAgreementMessages([f.offer.id]);
  expect(unsent(f.a)).toEqual([]);
  const stops = records(ledger, "gate-decision")
    .map(({ record }) => record)
    .filter((row) => row.outcome === "stop" && row.reason === "expired");
  expect(stops).toHaveLength(own ? 0 : 1);
  expect(records(ledger, "closed-locally")).toHaveLength(end === "closed by the operator" ? 1 : 0);
  f.a.close();
  f.b.close();
});

it.each([
  "lapsed",
  "idle",
  "being sent",
])("records why an offer ends before its conversation is compacted: %s", async (end) => {
  const lapses = { ...quote, validUntil: "2026-11-13T09:00:01.000Z" };
  const f = await fixture(end === "lapsed" ? lapses : quote, undefined, false, true, true, {
    trackHandOff: false,
    closedRetentionMs: 0,
  });
  const [due] = f.a.agreementMessages();
  if (due?.state !== "due") throw new Error("The offer is not listed as due");
  const { ledger } = required(f.stores.get(offeror.name));
  const engine = f.a as unknown as { limits: { conversationTtlMs: number }; guardCapacity(): void };
  engine.limits = { ...engine.limits, conversationTtlMs: 500 };
  const compact = () => {
    f.advance(1000);
    engine.guardCapacity();
  };
  const stops = () =>
    records(ledger, "gate-decision")
      .map(({ record }) => record)
      .filter((row) => row.outcome === "stop" && row.reason === "expired");
  if (end === "being sent") {
    const result = await f.a.transmit(transmitRequest(due.message), {
      send: async (_out, lastCheck) => {
        compact();
        // The send still needs its conversation, and it records the end itself.
        expect(f.a.conversation(f.conversation)).toBeDefined();
        expect(stops()).toEqual([]);
        lastCheck();
        return { outcome: "accepted", providerRef: "test" };
      },
    });
    expect(result).toMatchObject({ status: "refused", reason: "expired" });
  } else {
    compact();
    expect(f.a.conversation(f.conversation)).toBeUndefined();
    expect(unsent(f.a)).toEqual([]);
  }
  expect(stops()).toHaveLength(1);
  f.a.close();
  f.b.close();
});

it("records one outcome when the provider answers while a compaction waits", async () => {
  const f = await fixture(quote, undefined, false, true, true, {
    trackHandOff: false,
    closedRetentionMs: 0,
  });
  const [due] = f.a.agreementMessages();
  if (due?.state !== "due") throw new Error("The offer is not listed as due");
  const { ledger } = required(f.stores.get(offeror.name));
  const engine = f.a as unknown as {
    limits: { conversationTtlMs: number };
    guardCapacity(): void;
    exclusive(work: () => Promise<void>): Promise<void>;
  };
  engine.limits = { ...engine.limits, conversationTtlMs: 500 };
  let compaction: Promise<void> | undefined;
  const result = await f.a.transmit(transmitRequest(due.message), {
    send: async (_out, lastCheck) => {
      lastCheck();
      // This turn is first in line. It goes on once the answer is back.
      compaction = engine.exclusive(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        f.advance(1000);
        engine.guardCapacity();
      });
      return { outcome: "accepted", providerRef: "test" };
    },
  });
  await compaction;
  expect(result).toMatchObject({ status: "sent" });
  expect(records(ledger, "transmission").map(({ record }) => record.status)).toEqual([
    "attempting",
    "sent",
  ]);
  expect(
    records(ledger, "gate-decision").filter(({ record }) => record.outcome === "stop"),
  ).toEqual([]);
  f.a.close();
  f.b.close();
});

it("does not send an offer again that another binding took", async () => {
  const f = await fixture(quote, undefined, false, true, true, { trackHandOff: true });
  await f.a.markHandedOff([f.offer.id]);
  const send = vi.fn();
  expect(await f.a.transmit(transmitRequest(f.offer), { send })).toMatchObject({
    status: "duplicate",
  });
  expect(send).not.toHaveBeenCalled();
  f.a.close();
  f.b.close();
});

it.each([
  ["at once", "not-sent", true],
  ["after the time limit", "not-sent", true],
  ["after its last check passed", "uncertain", false],
] as const)("keeps an offer whose request says %s that it never started", async (when, status, kept) => {
  const f = await fixture(quote, undefined, false, true, true, { trackHandOff: true });
  const engine = f.a as unknown as { options: { effectTimeoutMs?: number } };
  if (when === "after the time limit") engine.options = { ...engine.options, effectTimeoutMs: 20 };
  const request = transmitRequest(f.offer);
  const record = () => f.a.transmissions()[0];
  await f.a.transmit(request, {
    send: async (_out, lastCheck) => {
      if (when === "after its last check passed") lastCheck();
      if (when === "after the time limit") await new Promise((resolve) => setTimeout(resolve, 60));
      return { outcome: "unsent", detail: "The name of the peer could not be resolved." };
    },
  });
  await vi.waitFor(() => expect(record()).toMatchObject({ status }));
  const list = () => f.a.undeliveredOutbound().map(({ id }) => id);
  expect(unsent(f.a)).toEqual(kept ? [["due", f.offer.id]] : []);
  expect(list()).toEqual(kept ? [f.offer.id] : []);
  expect(f.a.undeliveredOutbound({ unresolved: true }).map(({ id }) => id)).toEqual([f.offer.id]);
  // It stays so after a restart, and a try that did not start does not count for the limit.
  f.a.close();
  f.a = await f.open(offeror);
  expect(unsent(f.a)).toEqual(kept ? [["due", f.offer.id]] : []);
  if (kept) {
    const never = async () => ({ outcome: "unsent" as const, detail: "No address." });
    for (let i = 0; i < 4; i++)
      expect(await f.a.transmit(request, { send: never })).toMatchObject({ status: "not-sent" });
    const send = async (_out: OutboundMessage, lastCheck: () => void) => {
      lastCheck();
      return { outcome: "accepted" as const, providerRef: "ref" };
    };
    expect(await f.a.transmit(request, { send })).toMatchObject({ status: "sent" });
    expect(unsent(f.a)).toEqual([]);
  }
  f.a.close();
  f.b.close();
});

it("keeps an offer when direct HTTP cannot resolve the peer's name", async () => {
  const f = await fixture(quote, undefined, false, true);
  const binding = new DirectHttpBinding(
    {
      receive: f.a.receive.bind(f.a),
      endpointsFor: () => ["https://peer.invalid/awp/exchange"],
      replyWithheld: f.a.replyWithheld.bind(f.a),
      transmit: f.a.transmit.bind(f.a),
    },
    { maxEnvelopeBytes: 1024 * 1024 },
  );
  await expect(binding.send(f.offer)).rejects.toThrow();
  expect(unsent(f.a)).toEqual([["due", f.offer.id]]);
  expect(f.a.transmissions()).toMatchObject([{ status: "not-sent" }]);
  f.a.close();
  f.b.close();
});

it("does not list an offer for another carrier while its send is under way", async () => {
  const f = await fixture(quote, undefined, false, true, true, { trackHandOff: true });
  const list = () => f.a.undeliveredOutbound().map(({ id }) => id);
  expect(list()).toEqual([f.offer.id]);
  await f.a.transmit(transmitRequest(f.offer), {
    send: async (_out, lastCheck) => {
      lastCheck();
      expect(list()).toEqual([]);
      throw new Error("The connection was lost.");
    },
  });
  expect(f.a.transmissions()).toMatchObject([{ status: "uncertain" }]);
  expect(list()).toEqual([]);
  f.a.close();
  f.a = await f.open(offeror);
  expect(list()).toEqual([]);
  f.a.close();
  f.b.close();
});

it("notes only what its own saved calls keep, in each set around them", async () => {
  const f = await fixture(quote, undefined, false, true);
  const { store } = required(f.stores.get(offeror.name));
  const start = async () => required((await offerFrom(f.a, offeree, quote)).outbound[0]).id;
  const outer = new Set<string>();
  const inner = new Set<string>();
  let id = "";
  const failed = f.a.collectKept(outer, () =>
    f.a.collectKept(inner, async () => {
      id = await start();
      throw new Error("The rest of the work fails.");
    }),
  );
  await expect(failed).rejects.toThrow("The rest");
  expect([[...outer], [...inner]]).toEqual([[id], [id]]);
  // Another caller's message is not noted, and one whose save fails is noted apart.
  const saved = new Set<string>();
  const unsaved = new Set<string>();
  await start();
  const down = vi.spyOn(store, "save").mockImplementation(() => {
    throw new Error("The disk is full.");
  });
  await expect(f.a.collectKept(saved, start, unsaved)).rejects.toThrow("The disk");
  down.mockRestore();
  expect([...saved]).toEqual([]);
  expect(unsaved.size).toBe(1);
  expect(unsent(f.a).map(([, kept]) => kept)).toEqual(expect.arrayContaining([...unsaved]));
  f.a.close();
  f.b.close();
});

it("advances a saved plan past a forbidden message once", async () => {
  const f = await fixture(quote, undefined, false, true, true, {
    onAgreement: planWithApproval("urn:step:never"),
  });
  const accepted = await f.a.receive((await f.approveAccept()).wire);
  expect(accepted.outbound.map((o) => o.kind)).toEqual(["receipt", "invoke"]);
  expect(f.execute).toHaveBeenCalledOnce();
  expect(f.a.pendingApprovals()).toEqual([]);
  const ledger = required(f.stores.get(offeror.name)).ledger;
  const rows = ledger.entries().length;
  expect((await f.a.recover()).outbound.filter((o) => o.kind === "invoke")).toEqual([]);
  expect(ledger.entries()).toHaveLength(rows);
  f.a.close();
  f.a = await f.open(offeror);
  expect((await f.a.recover()).outbound.filter((o) => o.kind === "invoke")).toEqual([]);
  expect(f.execute).toHaveBeenCalledOnce();
  f.a.close();
  f.b.close();
});

it.each([
  undefined,
  marketing,
  service,
])("approves and replays the exact reply under the agreement purpose when the action names %s", async (purpose) => {
  const evidence: EvidenceItem[] = [];
  const f = await fixture(quote, undefined, true, true, true, {
    allowRelease: true,
    onInvoke: (ctx) => ({
      type: "deliver",
      output: {},
      evidence,
      intent: {
        action: "use",
        operation: operation.id,
        target: "urn:step:quote",
        recipient: ctx.peer.party,
        conversation: ctx.conversation.id,
        parameters: {},
        ...(purpose && { purpose }),
      },
    }),
    askRelease: true,
    vocabularies: ["uses", "purposes"].map(
      (n) => "https://answerableagents.org/ns/vocab/" + n + "/0.1",
    ),
  });
  const accept = await f.approveAccept();
  await f.b.receive(required((await f.a.receive(accept.wire)).outbound[0]).wire);
  const claim = {
    id: "urn:s:1",
    issuer: offeree.party,
    subject: offeree.party,
    claimType: relayClaimType,
    method: relayMethod,
    asOf: f.now().toISOString(),
    value: "notice",
  };
  const value = await signClaim(f.cast.get(offeree.name).ownerKey, claim);
  evidence.push({ role: "credential", format: "jws-compact", value });
  const invoke = required(
    (await f.a.invokeUnderAgreement({ conversation: f.conversation, operation, input: {} }))
      .outbound[0],
  );
  const sent = await f.b.receive(invoke.wire);
  expect(sent.disposition).toBe("pending-approval");
  const pending = required(f.b.pendingApprovals()[0]);
  expect(pending.intent.purpose).toBe(service);
  const result = await f.b.submitApproval(
    await f.cast.approval(offeree.name, pending.actionDigest, f.conversation),
  );
  expect(result.outbound.map((o) => o.kind)).toEqual(["deliver"]);
  expect(f.b.pendingApprovals()).toEqual([]);
  expect((await f.a.receive(required(result.outbound[0]).wire)).disposition).toBe("accepted");
  const repeated = await f.b.receive(invoke.wire);
  expect(repeated.disposition).toBe("duplicate");
  expect(repeated.outbound).toHaveLength(1);
  expect(repeated.outbound[0]?.wire).toEqual(result.outbound[0]?.wire);
  expect(f.b.pendingApprovals()).toEqual([]);
  expect((await f.a.receive(required(repeated.outbound[0]).wire)).disposition).toBe("duplicate");
  expect(f.a["gateMemory"].facts.has(claim.id)).toBe(true);
});

it.each([
  "receive",
  "recover",
  "compact",
  "late approval",
] as const)("expires a trust question on a proposal at %s", async (occasion) => {
  const f = await fixture(quote, undefined, true, true, true);
  Object.assign(f.b["options"].gates!, {
    trust: { levels: ["own-list"], onUnknown: "ask-principal" },
  });
  const proposal = async (n: number) =>
    craftSigned(f.cast.get(offeror.name), {
      ...f.offer.message,
      id: "urn:test:proposal:" + n,
      conversation: "urn:test:conversation:" + n,
      createdAt: f.now().toISOString(),
      expiresAt: new Date(f.now().getTime() + 3600000).toISOString(),
    });
  expect((await f.b.receive(await proposal(1))).disposition).toBe("pending-approval");
  const [id, hold] = required(Object.entries(f.b.pendingTrustRequests())[0]);
  f.advance(2 * 3600000);
  if (occasion === "receive") await f.b.receive(await proposal(2));
  if (occasion === "recover") await f.b.recover();
  if (occasion === "compact") await f.b.compact();
  if (occasion === "late approval")
    expect(
      (
        await f.b.submitTrustDecision(
          id,
          await f.cast.approval(offeree.name, hold.digest, hold.message.conversation),
        )
      ).reason,
    ).toBe("expired");
  expect(f.b.pendingTrustRequests()[id]).toBeUndefined();
  expect(
    required(f.stores.get(offeree.name))
      .ledger.entries()
      .filter((e) => e.record.type === "question-dropped" && e.record.actionDigest === hold.digest),
  ).toHaveLength(1);
});

it("retries a failed handler only on recovery, restart and the original acceptance", async () => {
  const handler = vi.fn<NonNullable<OperationHandler["onAgreement"]>>((_ctx, _agreement, side) => {
    if (side === "offeror") throw Error("unavailable");
    return { requiredOutcomes: ["self"] };
  });
  const f = await fixture(quote, undefined, false, true, true, { onAgreement: handler });
  const accept = await f.approveAccept();
  handler.mockClear();
  const receipt = required((await f.a.receive(accept.wire)).outbound[0]);
  for (let i = 0; i < 3; i++) {
    const other = await craftSigned(f.cast.get(offeree.name), {
      ...accept.message,
      id: "urn:test:other:" + i,
    });
    expect((await f.a.receive(other)).outbound.map((o) => o.kind)).toEqual(["refuse"]);
  }
  expect(handler).toHaveBeenCalledOnce();
  expect((await f.a.receive(accept.wire)).outbound[0]?.wire).toEqual(receipt.wire);
  expect(handler).toHaveBeenCalledTimes(2);
  await f.a.recover();
  expect(handler).toHaveBeenCalledTimes(3);
  f.a.close();
  const restored = await f.open(offeror);
  expect(handler).toHaveBeenCalledTimes(4);
  expect(restored.conversation(f.conversation)?.requiredOutcomes).toEqual(["self"]);
  expect(
    required(f.stores.get(offeror.name))
      .ledger.entries()
      .filter(
        (e) =>
          e.record.type === "action-stopped" &&
          e.record.subject === accept.id &&
          e.record.reason === "execution-failed",
      ),
  ).toHaveLength(4);
});

it("answers a 0.2 acceptance with a provisional challenge without admitting it", async () => {
  const f = await fixture(quote, undefined, false, true);
  const accept = await f.approveAccept();
  const before = f.a.conversation(f.conversation);
  vi.spyOn(f.a["inbound"], "resolvePrecedence").mockReturnValueOnce("Evidence is incomplete.");
  const challenged = await f.a.receive(accept.wire);
  expect(challenged.outbound.map((out) => out.message)).toMatchObject([
    { kind: "challenge", inReplyTo: accept.id, body: { ref: accept.id } },
  ]);
  expect(f.a.conversation(f.conversation)).toEqual(before);
  expect((await f.b.receive(required(challenged.outbound[0]).wire)).disposition).toBe("accepted");
  expect((await f.a.receive(accept.wire)).outbound.map((out) => out.kind)).toEqual(["receipt"]);
});

it.each([
  "challenge",
  "indeterminate",
  "restart",
  "stop",
  "expired challenge",
  "compact while open",
  "compact after close",
  "compact before send settles",
  "compact before last check",
] as const)("fences a provisional acceptance reply in Direct HTTP (%s)", async (mode) => {
  const f = await fixture(quote, undefined, false, true, true, {
    trackHandOff: ![
      "compact after close",
      "compact before send settles",
      "compact before last check",
    ].includes(mode),
    ...(mode === "compact while open" && { closedRetentionMs: 60_000 }),
  });
  const accept = await f.approveAccept();
  const before = required(f.stores.get(offeror.name)).store.load().outbox;
  let runtime = f.a;
  let provisional: OutboundMessage | undefined;
  let reachedSend = false;
  let transmitted: ReturnType<AgentRuntime["transmit"]> | undefined;
  if (mode === "indeterminate") {
    vi.spyOn(runtime["inbound"], "checkRepresentation").mockResolvedValueOnce({
      type: "representation-assessment",
      evaluator: offeror.actor,
      actor: offeree.actor,
      party: offeree.party,
      operation: operation.id,
      at: f.now().toISOString(),
      outcome: "unresolved",
      reason: "lookup-failed",
    });
  } else {
    vi.spyOn(runtime["inbound"], "resolvePrecedence").mockReturnValueOnce(
      "Evidence is incomplete.",
    );
  }
  const binding = new DirectHttpBinding({
    receive: async (...args) => {
      const result = await runtime.receive(...args);
      provisional = required(result.outbound[0]);
      if (mode === "restart") {
        runtime.close();
        runtime = await f.open(offeror);
      }
      return result;
    },
    replyWithheld: (id) => runtime.replyWithheld(id),
    endpointsFor: () => [],
    transmit: (request, io) => {
      transmitted = runtime.transmit(request, {
        ...io,
        send: async (out, lastCheck) => {
          reachedSend = true;
          if (mode === "stop") {
            await runtime.stop(
              await signPrincipalInstruction(f.cast.get(offeror.name).ownerKey, {
                type: "PrincipalInstruction",
                actor: offeror.actor,
                issuer: offeror.party,
                action: "stop",
                sequence: 1,
                issuedAt: f.now().toISOString(),
                validUntil: new Date(f.now().getTime() + 3600000).toISOString(),
              }),
            );
          }
          if (mode === "expired challenge") {
            expect(out.message.kind).toBe("challenge");
            if (out.message.kind === "challenge")
              f.advance(Date.parse(out.message.body.needs.expiresAt) - f.now().getTime());
            expect(Date.parse(out.message.expiresAt)).toBeGreaterThan(f.now().getTime());
          }
          if (mode === "compact before last check") {
            await runtime.closeConversation(f.conversation, "finished");
            expect((await runtime.compact()).removedConversations).toBe(1);
          }
          const result = await io.send(out, lastCheck);
          if (mode === "compact before send settles") {
            await runtime.closeConversation(f.conversation, "finished");
            expect((await runtime.compact()).removedConversations).toBe(1);
          }
          return result;
        },
      });
      return transmitted;
    },
  });
  try {
    const response = await binding.handle(directHttpRequest(carriageBytes(accept.wire)));
    const settlement = await required(transmitted);
    const reply = required(provisional);
    expect(reply.message).toMatchObject({
      kind: mode === "indeterminate" ? "indeterminate" : "challenge",
      inReplyTo: accept.id,
    });
    const refused =
      mode === "stop" || mode === "expired challenge" || mode === "compact before last check";
    expect(response.status).toBe(refused ? 202 : 200);
    expect(reachedSend).toBe(true);
    expect(response.body).toEqual(refused ? new Uint8Array() : carriageBytes(reply.wire).bytes);
    const outbox = required(f.stores.get(offeror.name)).store.load().outbox;
    expect(outbox[reply.id]).toBeUndefined();
    if (mode !== "compact before send settles" && mode !== "compact before last check")
      expect(outbox).toEqual(before);
    expect(runtime.mayRepeatReply(reply.id)).toBe(false);
    if (mode === "compact before last check")
      expect(settlement).toMatchObject({ status: "refused", reason: "unknown-message" });
    if (mode === "compact before send settles" || mode === "compact before last check") {
      expect(runtime.conversation(f.conversation)).toBeUndefined();
      expect(runtime.transmissions()).toEqual([]);
    }
    if (mode === "expired challenge") {
      expect(runtime.transmissions()).toContainEqual(
        expect.objectContaining({ messageId: reply.id, status: "not-sent" }),
      );
    }
    if (mode === "compact while open" || mode === "compact after close") {
      const transmission = expect.objectContaining({ messageId: reply.id, status: "sent" });
      expect(runtime.transmissions()).toContainEqual(transmission);
      if (mode === "compact after close") {
        await runtime.closeConversation(f.conversation, "finished");
        expect((await runtime.compact()).removedConversations).toBe(1);
        expect(f.now().getTime()).toBeLessThan(Date.parse(reply.message.expiresAt));
      } else {
        if (reply.message.kind !== "challenge") throw new Error("Expected challenge");
        f.advance(Date.parse(reply.message.body.needs.expiresAt) - f.now().getTime() - 1);
        await runtime.compact();
        expect(runtime.transmissions()).toContainEqual(transmission);
        f.advance(2);
        expect(f.now().getTime()).toBeLessThan(Date.parse(reply.message.expiresAt));
        expect((await runtime.compact()).removedConversations).toBe(0);
      }
      expect(runtime.transmissions()).not.toContainEqual(transmission);
    }
  } finally {
    runtime.close();
    f.b.close();
  }
});

it("records an unexpected failure judging an acceptance and handles the next attempt", async () => {
  const f = await fixture(quote, undefined, false, true);
  const accept = await f.approveAccept();
  const check = vi
    .spyOn(f.a["inbound"], "checkRepresentation")
    .mockRejectedValueOnce(Error("unavailable"));
  expect((await f.a.receive(accept.wire)).disposition).toBe("pending-approval");
  expect(
    required(f.stores.get(offeror.name))
      .ledger.entries()
      .filter(
        (e) =>
          e.record.type === "action-stopped" &&
          e.record.subject === accept.id &&
          e.record.reason === "execution-failed",
      ),
  ).toHaveLength(1);
  check.mockRestore();
  expect((await f.a.receive(accept.wire)).outbound.map((o) => o.kind)).toEqual(["receipt"]);
});

it.each([
  false,
  true,
])("expires a named acceptance after stop and resume without a repeat, policy %s", async (policy) => {
  const f = await fixture(quote, undefined, false, true, policy);
  const accept = await f.approveAccept();
  const check = vi.spyOn(f.a["inbound"], "checkRepresentation").mockResolvedValue({
    type: "representation-assessment",
    evaluator: offeror.actor,
    actor: offeree.actor,
    party: offeree.party,
    operation: operation.id,
    at: f.now().toISOString(),
    outcome: "unresolved",
    reason: "approval-required",
    deciderRole: "urn:test:decider",
  });
  expect((await f.a.receive(accept.wire)).disposition).toBe("pending-approval");
  const instruction = (action: "stop" | "resume", sequence: number) =>
    signPrincipalInstruction(f.cast.get(offeror.name).ownerKey, {
      type: "PrincipalInstruction",
      actor: offeror.actor,
      issuer: offeror.party,
      action,
      sequence,
      issuedAt: f.now().toISOString(),
      validUntil: new Date(f.now().getTime() + 3600000).toISOString(),
    });
  await f.a.stop(await instruction("stop", 1));
  expect((await f.a.resume(await instruction("resume", 2))).outbound).toEqual([]);
  check.mockRestore();
  f.a.close();
  const restored = await f.open(offeror);
  f.advance(40 * 86400000);
  const answer = required((await restored.recover()).outbound[0]);
  expect(answer.message).toMatchObject({
    kind: "refuse",
    body: { ref: accept.id, reason: "expired" },
  });
  expect((await restored.receive(accept.wire)).outbound[0]?.wire).toEqual(answer.wire);
  expect((await f.b.receive(answer.wire)).disposition).toBe("accepted");
});

it.each([
  ["indeterminate", "lookup-failed", "recover"],
  ["indeterminate", "missing-context", "repeat"],
  ["indeterminate", "indeterminate-policy", "restart"],
  ["indeterminate", "unsupported-term: action invalid", "final"],
  ["indeterminate", "structured-form-required", "final"],
  ["indeterminate", "unsupported-configuration", "final"],
  ["indeterminate", "invalid-terms", "final"],
  ["deny", "lookup-failed", "recover"],
  ["deny", "stopped-by-principal", "resume"],
  ["deny", "budget-exceeded", "recover"],
  ["deny", "not-authorised", "final"],
  ["deny", "expired", "final"],
] as const)("retries a plan step after %s %s only on %s", async (outcome, reason, retry) => {
  const f = await fixture(quote, undefined, false, true, true, {
    onAgreement: planWithApproval(operation.id),
  });
  const accept = await f.approveAccept();
  const runtime = f.a as unknown as { authorise(intent: ActionIntent): AuthorisationDecision };
  const real = runtime.authorise.bind(runtime);
  const blocked = vi.spyOn(runtime, "authorise").mockImplementation((intent, ...args) => {
    const decision = real(intent, ...args);
    return intent.target === operation.id ? { ...decision, outcome, reason } : decision;
  });
  const result = await f.a.receive(accept.wire);
  const ledger = required(f.stores.get(offeror.name)).ledger;
  const rows = () =>
    ledger
      .entries()
      .filter(
        (e) =>
          e.record.type === "plan-message-blocked" ||
          e.record.type === "action-stopped" ||
          (e.record.type === "gate-decision" && e.record.reason === reason),
      ).length;
  const initial = rows();
  const invokes = () =>
    Object.values(f.a["state"].outbox).filter((o) => o.kind === "invoke").length;
  expect(result.outbound.map((o) => o.kind)).toEqual(
    retry === "final" ? ["receipt", "invoke"] : ["receipt"],
  );
  for (let i = 0; i < 3; i++) {
    const unrelated = await craftSigned(f.cast.get(offeree.name), {
      ...accept.message,
      id: "urn:test:other:" + i,
    });
    expect((await f.a.receive(unrelated)).outbound.map((o) => o.kind)).toEqual(["refuse"]);
  }
  expect(rows()).toBe(initial);
  expect(invokes()).toBe(retry === "final" ? 1 : 0);
  expect(f.execute).toHaveBeenCalledTimes(retry === "final" ? 1 : 0);
  blocked.mockRestore();
  if (retry === "restart") {
    f.a.close();
    f.a = await f.open(offeror);
  } else if (retry === "repeat") await f.a.receive(accept.wire);
  else if (retry === "resume") {
    const instruction = (action: "stop" | "resume", sequence: number) =>
      signPrincipalInstruction(f.cast.get(offeror.name).ownerKey, {
        type: "PrincipalInstruction",
        actor: offeror.actor,
        issuer: offeror.party,
        action,
        sequence,
        issuedAt: f.now().toISOString(),
        validUntil: new Date(f.now().getTime() + 3600000).toISOString(),
      });
    await f.a.stop(await instruction("stop", 1));
    await f.a.resume(await instruction("resume", 2));
  }
  await f.a.recover();
  expect(invokes()).toBe(retry === "final" ? 1 : 2);
  expect(f.execute).toHaveBeenCalledOnce();
});

it.each([
  false,
  true,
])("checks agreement expiry after saving the attempt (retry: %s)", async (retry) => {
  const f = await fixture({ ...quote, end: "2026-11-13T09:00:20Z" }, undefined, false, true, true, {
    onAgreement: (ctx, agreement, side) => ({
      ...planWithApproval()(ctx, agreement, side),
      messages: [],
    }),
    reconcile: async () => ({ conclusion: "not-executed", reason: "absent" }),
  });
  if (retry) {
    f.execute.mockResolvedValueOnce({ conclusion: "uncertain", reason: "lost reply" });
  }
  const store = required(f.stores.get(offeror.name)).store;
  const save = store.save.bind(store);
  const attempt = retry ? 2 : 1;
  vi.spyOn(store, "save").mockImplementation((state) => {
    save(state);
    const effect = state.effects["urn:test:effect"];
    if (
      effect?.status === "attempting" &&
      effect.attempts === attempt &&
      f.now().toISOString() < "2026-11-13T09:00:20Z"
    )
      f.advance(20000);
  });
  await f.a.receive((await f.approveAccept()).wire);
  if (retry) await f.a.recover();
  expect(f.execute).toHaveBeenCalledTimes(retry ? 1 : 0);
  expect(f.a.effectStates()).toMatchObject([{ attempts: attempt, conclusion: "not-executed" }]);
  expect(
    required(f.stores.get(offeror.name))
      .ledger.entries()
      .map((e) => e.record),
  ).toContainEqual(expect.objectContaining({ type: "outcome", reason: "expired" }));
});

it("hands one plan invocation to the pending change across recovery and restart", async () => {
  const plan = planWithApproval("urn:step:quote");
  const f = await fixture(quote, undefined, false, true, true, {
    onAgreement: async (ctx, agreement, side) => {
      const result = await plan(ctx, agreement, side);
      return { ...result, messages: result.messages?.slice(0, 1) };
    },
  });
  const accept = await f.approveAccept();
  const runtime = f.a as unknown as { authorise(intent: ActionIntent): AuthorisationDecision };
  const real = runtime.authorise.bind(runtime);
  const blocked = vi.spyOn(runtime, "authorise").mockImplementation((intent, ...args) => {
    const decision = real(intent, ...args);
    return intent.target === "urn:step:quote"
      ? { ...decision, outcome: "indeterminate", reason: "lookup-failed" }
      : decision;
  });
  const receipt = required((await f.a.receive(accept.wire)).outbound[0]);
  await f.b.receive(receipt.wire);
  blocked.mockRestore();
  const started = await f.b.startNegotiation({
    peer: offeror,
    operation,
    terms: { ...quote, replaces: [f.offerDigest] },
    models: [],
    discover: false,
    configuration: CONFIG_ED25519,
  });
  const offer =
    started.outbound[0] ??
    required((await f.b.submitApproval(await f.approval(started.conversation))).outbound[0]);
  const change = required(
    (await f.a.receive(offer.wire)).outbound.find((o) => o.kind === "accept"),
  );
  const store = required(f.stores.get(offeror.name)).store;
  const waits = () =>
    Object.keys(store.load().domain).filter((k) => k.startsWith("_agreementWait:"));
  await f.a.recover();
  expect(waits()).toHaveLength(1);
  f.a.close();
  f.a = await f.open(offeror);
  await f.a.recover();
  expect(waits()).toHaveLength(1);
  const refusal = await craftSigned(f.cast.get(offeree.name), {
    ...change.message,
    id: "urn:test:refuse:1",
    kind: "refuse",
    from: { actor: offeree.actor, onBehalfOf: offeree.party },
    to: { actor: offeror.actor, party: offeror.party },
    inReplyTo: change.id,
    body: { ref: change.id, reason: "approval-denied" },
    evidence: [],
  });
  await f.a.receive(refusal);
  await f.a.recover();
  await f.a.recover();
  expect(waits()).toEqual([]);
  expect(Object.values(store.load().outbox).filter((o) => o.kind === "invoke")).toHaveLength(1);
  expect(f.execute).toHaveBeenCalledOnce();
});

it("finishes a structured-only reply step and continues with the invocation and effect", async () => {
  const plan = planWithApproval("urn:step:quote");
  const f = await fixture(quote, undefined, false, true, true, {
    agreementDelivery: "offeror",
    onAgreement: async (ctx, agreement, side) => {
      const result = await plan(ctx, agreement, side);
      if (side !== "offeror") return result;
      const message = required(ctx.message);
      const next = required(result.messages?.[0]);
      return {
        ...result,
        messages: [
          {
            kind: "reply",
            text: "Thank you",
            inReplyTo: message.id,
            digest: digestOf(message),
            intent: required(next.intent),
          },
          next,
        ],
      };
    },
  });
  vi.spyOn(f.a as unknown as { replyRequest(): unknown }, "replyRequest").mockReturnValue({
    conv: required(f.a.conversation(f.conversation)),
    ref: f.offer.id,
    request: { operation, by: "peer", basis: { kind: "public" } },
  });
  const result = await f.a.receive((await f.approveAccept()).wire);
  expect(result.outbound.map((o) => o.kind)).toEqual(["receipt", "invoke"]);
  await f.a.recover();
  const ledger = required(f.stores.get(offeror.name)).ledger;
  expect(
    ledger.entries().filter((e) => e.record.reason === "structured-form-required"),
  ).toHaveLength(1);
  expect(f.execute).toHaveBeenCalledOnce();
});

it.each([
  "lookup",
  "missing-context: price",
  "policy text",
  "sealing",
  "refusal",
] as const)("settles waiting steps independently after a %s failure", async (mode) => {
  const f = await pair();
  const change = await f.change();
  for (const i of [1, 2]) {
    expect((await f.step(change.conversation)).disposition).toBe("pending-agreement");
  }
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  const { store, ledger } = required(f.stores.get(offeree.name));
  const keys = Object.keys(store.load().domain).filter((k) => k.startsWith("_agreementWait:"));
  expect(keys).toHaveLength(2);
  const [first, second] = keys.map((k) => k.slice("_agreementWait:".length));
  const runtime = f.b as unknown as {
    authorise(intent: ActionIntent): AuthorisationDecision;
    emit(conversation: string, kind: string): Promise<unknown>;
  };
  if (mode === "sealing") {
    vi.spyOn(runtime, "emit").mockRejectedValueOnce(new Error("sealing failed"));
  } else {
    const authorise = runtime.authorise.bind(runtime);
    vi.spyOn(runtime, "authorise").mockImplementationOnce((intent, ...args) => ({
      ...authorise(intent, ...args),
      outcome: mode === "refusal" ? "deny" : "indeterminate",
      reason:
        mode === "lookup"
          ? "lookup-failed"
          : mode === "refusal"
            ? "not-authorised"
            : mode === "policy text"
              ? "the context has no value for the operand"
              : mode,
    }));
  }
  const save = vi.spyOn(store, "save");
  const result = await f.b.receive(receipt.wire);
  expect(result.outbound.filter((o) => o.kind === "invoke").map((o) => o.id)).toEqual([second]);
  expect(store.load().domain[required(keys[0])] !== undefined).toBe(mode !== "refusal");
  expect(store.load().domain[required(keys[1])]).toBeUndefined();
  for (const [state] of save.mock.calls) {
    expect(!!state.domain[required(keys[1])]).toBe(!state.outbox[required(second)]);
  }
  f.b.close();
  const reopened = await f.open(offeree);
  const recovered = await reopened.recover();
  expect(recovered.outbound.filter((o) => o.kind === "invoke").map((o) => o.id)).toEqual(
    mode === "refusal" ? [] : [first],
  );
  expect((await reopened.recover()).outbound.filter((o) => o.kind === "invoke")).toEqual([]);
  expect(Object.keys(store.load().domain).filter((k) => k.startsWith("_agreementWait:"))).toEqual(
    [],
  );
  expect(
    ledger.entries().filter((e) => e.record.type === "message-out" && e.record.kind === "invoke"),
  ).toHaveLength(mode === "refusal" ? 1 : 2);
  reopened.close();
});

it("restarts between two waiting publications without publishing the first again", async () => {
  const f = await pair();
  const change = await f.change();
  await f.step(change.conversation);
  await f.step(change.conversation);
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  const { store, ledger } = required(f.stores.get(offeree.name));
  const keys = Object.keys(store.load().domain).filter((k) => k.startsWith("_agreementWait:"));
  const [first, second] = keys.map((key) => key.slice("_agreementWait:".length));
  const save = store.save.bind(store);
  const crash = vi.spyOn(store, "save").mockImplementation((state) => {
    if (store.load().outbox[required(first)]) throw new Error("power loss");
    save(state);
    if (state.outbox[required(first)]) throw new Error("power loss");
  });
  await expect(f.b.receive(receipt.wire)).rejects.toThrow("power loss");
  crash.mockRestore();
  expect(store.load().domain[required(keys[0])]).toBeUndefined();
  expect(store.load().domain[required(keys[1])]).toBeDefined();
  f.b.close();
  const restored = await f.open(offeree);
  expect(
    (await restored.recover()).outbound.filter((o) => o.kind === "invoke").map((o) => o.id),
  ).toEqual([second]);
  expect(
    ledger
      .entries()
      .filter((e) => e.record.type === "message-out" && e.record.kind === "invoke")
      .map((e) => e.record.id),
  ).toEqual([first, second]);
  restored.close();
});

it.each([
  ["", false],
  [", also after a restart", true],
])("closes a question about a sender on a stop without a record policy%s", async (_, restart) => {
  const f = await fixture(quote, undefined, false, true, false);
  const accept = await f.approveAccept();
  const gates = required(f.a["options"].gates);
  Object.assign(gates, { trust: { levels: ["own-list"], onUnknown: "ask-principal" } });
  expect((await f.a.receive(accept.wire)).disposition).toBe("pending-approval");
  const { digest } = required(Object.values(f.a.pendingTrustRequests())[0]);
  let runtime = f.a;
  if (restart) {
    f.a.close();
    runtime = await f.open(offeror);
  }
  const { ledger } = required(f.stores.get(offeror.name));
  await runtime.stop(
    await signPrincipalInstruction(f.cast.get(offeror.name).ownerKey, {
      type: "PrincipalInstruction",
      actor: offeror.actor,
      issuer: offeror.party,
      action: "stop",
      sequence: 1,
      issuedAt: f.now().toISOString(),
      validUntil: new Date(f.now().getTime() + 3600000).toISOString(),
    }),
  );
  const rows = ledger.entries().map((entry) => entry.record);
  const reason = "stopped-by-principal";
  expect(rows).toContainEqual(
    expect.objectContaining({ type: "gate-decision", outcome: "refuse", reason }),
  );
  expect(rows).toContainEqual(
    expect.objectContaining({ type: "question-dropped", actionDigest: digest, reason }),
  );
  expect(rows).not.toContainEqual(
    expect.objectContaining({ type: "approval", actionDigest: digest }),
  );
  runtime.close();
});

it.each([
  "sender-established",
  "expired",
  "stopped-by-principal",
] as const)("records an unanswered trust question closed by %s", async (reason) => {
  const f = await fixture(quote, undefined, false, true);
  const accept = await f.approveAccept();
  Object.assign(f.a["options"].gates!, {
    trust: { levels: ["own-list"], onUnknown: "ask-principal" },
  });
  expect((await f.a.receive(accept.wire)).disposition).toBe("pending-approval");
  const hold = required(Object.values(f.a.pendingTrustRequests())[0]);
  const ledger = required(f.stores.get(offeror.name)).ledger;
  const before = ledger.head().seq;
  if (reason === "sender-established") {
    vi.spyOn(f.a as unknown as { hasTrustPin(): boolean }, "hasTrustPin").mockReturnValue(true);
    expect((await f.a.receive(accept.wire)).disposition).toBe("accepted");
  } else if (reason === "expired") {
    f.advance(8 * 3600000);
    await f.a.recover();
  } else {
    await f.a.stop(
      await signPrincipalInstruction(f.cast.get(offeror.name).ownerKey, {
        type: "PrincipalInstruction",
        actor: offeror.actor,
        issuer: offeror.party,
        action: "stop",
        sequence: 1,
        issuedAt: f.now().toISOString(),
        validUntil: new Date(f.now().getTime() + 3600000).toISOString(),
      }),
    );
  }
  const rows = ledger
    .entries()
    .map((e) => e.record)
    .filter((r) => r.actionDigest === hold.digest);
  // A stop is no answer, so the decision that closes the question stands alone.
  expect(rows.filter((r) => r.type === "approval")).toEqual(
    reason === "stopped-by-principal"
      ? []
      : [
          expect.objectContaining({
            decision: "timeout",
            detail: reason === "sender-established" ? "superseded" : reason,
          }),
        ],
  );
  if (reason === "stopped-by-principal")
    expect(ledger.entries().map((e) => e.record)).toContainEqual(
      expect.objectContaining({ type: "gate-decision", outcome: "refuse", reason }),
    );
  expect(rows).toContainEqual(expect.objectContaining({ type: "question-dropped", reason }));
  expect(
    verifyCoreRecord(ledger.entries(), ledger.head()).findings.filter(
      (finding) => (finding.seq ?? 0) > before,
    ),
  ).toEqual([]);
});

it.each([
  "plan",
  "wait",
] as const)("keeps the %s step on a failed reference save", async (source) => {
  const f = await fixture(quote, undefined, false, true, true, { allowRelease: true });
  const runtime = f.a;
  const accept = await f.approveAccept();
  await f.b.receive(required((await runtime.receive(accept.wire)).outbound[0]).wire);
  const { store } = required(f.stores.get(offeror.name));
  const agreement = required(runtime.agreements()[0]);
  const request = required(
    (await f.b.invokeUnderAgreement({ conversation: f.conversation, operation, input: {} }))
      .outbound[0],
  );
  await runtime.receive(request.wire);
  const intent = {
    action: "use",
    operation: operation.id,
    target: "urn:step:quote",
    recipient: offeree.party,
    conversation: f.conversation,
    parameters: { access: [] },
  };
  const body = {
    operation,
    ref: request.id,
    output: {},
    basis: { kind: "agreement", agreement: agreement.termsDigest },
  };
  const outbound = runtime["outbound"];
  // Exercise the real publication and its access journal with a stand-in for the pod I/O.
  const pointer = {
    id: "urn:test:grant",
    item: { id: "urn:test:item" },
    agreement: agreement.termsDigest,
    reader: offeree,
    validUntil: "2026-11-14T00:00:00Z",
  };
  vi.spyOn(outbound, "accessGrants").mockReturnValue([{ pointer, fragment: "grant" }] as never);
  Object.assign(runtime["options"].gates!, {
    accessPod: {
      grantAndRelease: async (
        _grants: unknown,
        _digest: string,
        _record: unknown,
        release: (pointers: Map<string, EvidenceItem>) => Promise<unknown>,
      ) => release(new Map()),
    },
  });
  const emit = runtime["emit"].bind(runtime);
  const key = source === "plan" ? "_offerPerformance:test" : "_agreementWait:urn:test:delivery";
  const message = {
    ...request.message,
    id: "urn:test:delivery",
    kind: "deliver",
    body,
    from: { actor: offeror.actor, onBehalfOf: offeror.party },
    to: offeree,
  };
  const original =
    source === "plan"
      ? { requiredOutcomes: [], messages: [{ kind: "deliver", body, intent }] }
      : { message, intent };
  runtime["setDomain"](key, original as unknown as JsonObject, f.conversation);
  runtime["publishingStep"] = {
    key,
    conversation: f.conversation,
    ...(source === "plan" && { plan: { requiredOutcomes: [], messages: [] } }),
  };
  const save = store.save.bind(store);
  const fault = vi.spyOn(store, "save").mockImplementation((state) => {
    if (Object.values(state.outbox).some((o) => o.kind === "deliver"))
      throw new Error("save failed");
    save(state);
  });
  await expect(emit(f.conversation, "deliver", body, { intent })).rejects.toMatchObject({
    result: { reason: "record-unavailable" },
  });
  const attempted = required(
    fault.mock.calls.find(([s]) => Object.values(s.outbox).some((o) => o.kind === "deliver")),
  )[0];
  expect(attempted.domain[key]).toEqual(
    source === "plan"
      ? {
          owner: f.conversation,
          value: { requiredOutcomes: [], messages: [] },
        }
      : undefined,
  );
  expect(runtime["getDomain"](key)).toEqual(original);
  expect(runtime["publishingStep"]?.key).toBe(key);
  expect(runtime.outboxMessages(f.conversation).some((o) => o.kind === "deliver")).toBe(false);
  fault.mockRestore();
  runtime.close();
});

it.each([
  "none",
  "refused",
  "sealing",
  "pending",
  "effect",
  "effect repeatedly",
  "sibling effect",
  "lookup",
] as const)("runs two saved continuations independently when the first is %s", async (mode) => {
  const f = await pair();
  const runtime = f.a;
  const agreement = required(runtime.agreements()[0]);
  const intent = {
    action: "use",
    operation: operation.id,
    target: "urn:step:quote",
    recipient: offeree.party,
    conversation: f.conversation,
    parameters: {},
  };
  const message = {
    kind: "invoke",
    intent,
    body: { operation, input: {}, basis: { kind: "agreement", agreement: agreement.termsDigest } },
  };
  const keys = ["_agreementAfter:urn:test:after:1", "_agreementAfter:urn:test:after:2"];
  for (const [index, key] of keys.entries()) {
    runtime["setDomain"](
      key,
      {
        agreement,
        plan: {
          requiredOutcomes: ["self"],
          messages: [message, message],
          effects: (mode === "sibling effect" && index === 0
            ? ["1", "sibling"]
            : [String(index + 1)]
          ).map((suffix) => ({
            adapter: "urn:test:adapter",
            key: "urn:k:" + suffix,
            activityType: "use",
            params: {},
            intent,
          })),
        },
      } as unknown as JsonObject,
      f.conversation,
    );
  }
  const gate = runtime as unknown as {
    messageAgreementRefusal(message: Message): { reason: string; detail: string } | undefined;
    emit(conversation: string, kind: string): Promise<unknown>;
    runEffect(conversation: string, effect: { key: string }): Promise<unknown>;
  };
  const check = gate.messageAgreementRefusal.bind(gate);
  const emit = gate.emit.bind(gate);
  const run = gate.runEffect.bind(gate);
  let blocked = true;
  const first = () => blocked && runtime["publishingStep"]?.key === keys[0];
  let waiting: string | undefined;
  vi.spyOn(gate, "messageAgreementRefusal").mockImplementation((m) => {
    if (blocked && m.id === waiting) return { reason: "pending-agreement", detail: "blocked" };
    if (first() && runtime["publishingStep"]?.plan?.messages?.length === 1) {
      if (mode === "pending") waiting = m.id;
      if (mode === "refused" || mode === "pending")
        return {
          reason: mode === "pending" ? "pending-agreement" : "no-agreement",
          detail: "blocked",
        };
      if (mode === "lookup") throw new Error("lookup unavailable");
    }
    return check(m);
  });
  vi.spyOn(gate, "emit").mockImplementation((conversation, kind, ...args) => {
    if (first() && mode === "sealing") throw new Error("sealing failed");
    return emit(conversation, kind, ...args);
  });
  vi.spyOn(gate, "runEffect").mockImplementation((conversation, effect, ...args) => {
    if (blocked && effect.key === "urn:k:1" && mode.includes("effect")) {
      if (mode !== "effect repeatedly") blocked = false;
      throw new Error("effect failed");
    }
    return run(conversation, effect, ...args);
  });
  const invokes = () =>
    Object.values(runtime["state"].outbox).filter((o) => o.kind === "invoke").length;
  const waits = () =>
    Object.keys(runtime["state"].domain).filter((k) => k.startsWith("_agreementWait:"));
  const retry = mode === "sealing" || mode === "lookup";
  for (let i = 0; i < 3; i++) {
    await runtime.recover();
    expect(invokes()).toBe(retry ? 2 : mode === "pending" || mode === "refused" ? 3 : 4);
    expect(waits()).toHaveLength(mode === "pending" ? 1 : 0);
    expect(runtime["getDomain"](required(keys[1]))).toBeUndefined();
    expect(runtime["getDomain"](required(keys[0])) !== undefined).toBe(retry);
    expect(runtime["state"].effects["urn:k:2"]?.conclusion).toBe("completed");
    if (mode === "sibling effect" && i === 0) {
      expect(runtime["state"].effects["urn:k:1"]?.status).toBe("planned");
      expect(runtime["state"].effects["urn:k:sibling"]?.conclusion).toBe("completed");
      expect(
        f
          .ledger(offeror)
          .entries()
          .map((e) => e.record),
      ).toContainEqual(
        expect.objectContaining({
          type: "action-stopped",
          subject: "urn:k:1",
          reason: "execution-failed",
        }),
      );
    }
  }
  blocked = false;
  await runtime.recover();
  await runtime.recover();
  expect(invokes()).toBe(mode === "refused" ? 3 : 4);
  expect(waits()).toEqual([]);
  expect(runtime["getDomain"](required(keys[0]))).toBeUndefined();
  expect(f.execute).toHaveBeenCalledTimes(mode === "sibling effect" ? 3 : 2);
  expect(runtime.effectStates().every((e) => e.conclusion === "completed")).toBe(true);
  runtime.close();
});

it.each([
  "first",
  "change",
] as const)("recovers the acceptor's %s plan at every save", async (kind) => {
  const plan = planWithApproval("urn:step:quote");
  const handler = vi.fn<NonNullable<OperationHandler["onAgreement"]>>((ctx, agreement, side) =>
    side === "acceptor" && (kind === "change") === !!agreement.terms.replaces
      ? plan(ctx, agreement, "offeror")
      : { requiredOutcomes: ["self"] },
  );
  const f = await fixture(quote, undefined, false, true, true, { onAgreement: handler });
  let accept: OutboundMessage | undefined;
  if (kind === "change") {
    const initial = await f.approveAccept();
    await f.b.receive(required((await f.a.receive(initial.wire)).outbound[0]).wire);
    const offer = required(
      (await offerFrom(f.a, offeree, { ...quote, replaces: [f.offerDigest] })).outbound[0],
    );
    await f.b.receive(offer.wire);
    accept = await f.approveAccept(offer.conversation);
  }
  const captures = savedPrefixes(required(f.stores.get(offeree.name)));
  accept ??= await f.approveAccept();
  const receipt = required((await f.a.receive(accept.wire)).outbound[0]);
  await f.b.receive(receipt.wire);
  const snapshots = captures();
  expect(
    snapshots.some(({ store }) =>
      Object.keys(store.load().domain).some((k) => k.startsWith("_agreementAfter:")),
    ),
  ).toBe(true);
  f.b.close();
  f.a.close();
  for (const saved of snapshots) {
    const invocations = () =>
      saved.ledger
        .entries()
        .filter(
          (e) =>
            e.record.type === "message-out" &&
            e.record.kind === "invoke" &&
            e.record.conversation === accept.conversation,
        );
    const already = invocations().length;
    const pendingPlan = Object.keys(saved.store.load().domain).find((k) =>
      k.startsWith("_agreementAfter:"),
    );
    f.stores.set(offeree.name, saved);
    f.execute.mockClear();
    handler.mockClear();
    const b = await f.open(offeree);
    await b.recover();
    expect((await b.receive(receipt.wire)).outbound.filter((o) => o.kind === "invoke")).toEqual([]);
    await b.recover();
    expect(invocations()).toHaveLength(2);
    expect(already).toBeLessThanOrEqual(2);
    expect(b.effectStates()).toMatchObject([{ conclusion: "completed", attempts: 1 }]);
    expect(f.execute.mock.calls.length).toBeLessThanOrEqual(1);
    if (!pendingPlan) expect(handler).not.toHaveBeenCalled();
    else expect(handler.mock.calls.length).toBeLessThanOrEqual(1);
    b.close();
  }
});

it("publishes a continuation without replacing another conversation's step", async () => {
  const f = await pair();
  const agreement = required(f.a.agreements()[0]);
  const key = "_agreementWait:urn:test:other-message";
  const conversation = "urn:test:other-conversation";
  f.a["setDomain"](key, { message: "other" }, conversation);
  const step = { key, conversation };
  f.a["publishingStep"] = step;
  f.a["finishPublishingStep"](f.conversation, undefined, {
    id: "urn:test:approved",
    after: { agreement, plan: { requiredOutcomes: [] } },
  });
  expect(f.a["publishingStep"]).toBe(step);
  expect(f.a["getDomain"](key)).toEqual({ message: "other" });
  expect(f.a["getDomain"]("_agreementAfter:urn:test:approved")).toMatchObject({ agreement });
});

function holdReleaseOnce(runtime: AgentRuntime, kind: Message["kind"], undecidedUse = true) {
  const gate = runtime["outbound"];
  const check = gate.checkMessage.bind(gate);
  let held = false;
  return vi.spyOn(gate, "checkMessage").mockImplementation((message, options) => {
    const result = check(message, options);
    if (message.kind !== kind || held) return result;
    held = true;
    return {
      ...result,
      outcome: "ask-principal",
      reason: "approval-required",
      ...(undecidedUse && { undecidedUse: true as const }),
      authorities: [],
      intent: {
        action: "distribute" as const,
        operation: operation.id,
        target: operation.id,
        recipient: message.to?.party,
        conversation: message.conversation,
        parameters: { messageDigest: required(options?.documentDigest) },
      },
    };
  });
}

function waitingSteps(runtime: AgentRuntime) {
  return Object.keys(runtime["state"].domain).filter((key) => key.startsWith("_agreementWait:"));
}

it("cleans up a saved challenge when its own deadline expires while waiting for an agreement", async () => {
  const f = await fixture(quote, undefined, false, true);
  const runtime = f.a;
  const conv = required(runtime.conversation(f.conversation));
  const id = "urn:test:saved-challenge";
  const key = `_agreementWait:${id}`;
  const message: Message<"challenge"> = {
    ...f.offer.message,
    id,
    kind: "challenge",
    body: {
      ref: f.offer.id,
      reason: "missing-context",
      needs: {
        id: "urn:test:challenge",
        nonce: "urn:test:nonce",
        claim: "required evidence",
        expiresAt: new Date(f.now().getTime() + 1000).toISOString(),
      },
    },
  };
  runtime["setDomain"](
    key,
    {
      message,
      challengedRequest: {
        kind: "invoke",
        ref: f.offer.id,
        requestDigest: digestOf(f.offer.message),
        operation,
        expected: challengeState(conv),
      },
      approved: true,
    } as unknown as JsonObject,
    conv.id,
  );
  const check = runtime["messageAgreementRefusal"].bind(runtime);
  const pending = vi
    .spyOn(
      runtime as unknown as { messageAgreementRefusal: typeof check },
      "messageAgreementRefusal",
    )
    .mockImplementation((candidate) =>
      candidate.id === id
        ? { reason: "pending-agreement", detail: "Waiting for settlement." }
        : check(candidate),
    );
  try {
    expect((await runtime.recover()).outbound).toEqual([]);
    expect(runtime["getDomain"](key)).toBeDefined();
    pending.mockClear();
    f.advance(1000);
    expect(Date.parse(message.expiresAt)).toBeGreaterThan(f.now().getTime());
    expect((await runtime.recover()).outbound).toEqual([]);
    expect(runtime["getDomain"](key)).toBeUndefined();
    expect(pending).not.toHaveBeenCalledWith(expect.objectContaining({ id }));
  } finally {
    runtime.close();
    f.b.close();
  }
});

async function dueChallenge() {
  const f = await pair();
  const conv = required(f.a.conversation(f.conversation));
  const agreement = required(conv.agreement);
  const id = "urn:test:due-challenge";
  // Work waits for its own receipt.
  await f.a.markHandedOff([f.receipt.id]);
  const ref = "urn:test:incomplete-delivery";
  const message: Message<"challenge"> = {
    ...f.offer.message,
    id,
    createdAt: f.now().toISOString(),
    expiresAt: new Date(f.now().getTime() + 3_600_000).toISOString(),
    inReplyTo: ref,
    kind: "challenge",
    body: {
      ref,
      reason: "missing-context",
      needs: {
        id: "urn:test:challenge",
        nonce: "urn:test:nonce",
        claim: "required evidence",
        expiresAt: new Date(f.now().getTime() + 1000).toISOString(),
      },
    },
  };
  f.a["setDomain"](
    `_agreementWait:${id}`,
    {
      message,
      challengedRequest: {
        kind: "deliver",
        ref,
        agreement,
        requestDigest: digestOf(message),
        operation,
        expected: challengeState(conv),
      },
      approved: true,
    } as unknown as JsonObject,
    conv.id,
  );
  expect((await f.a.recover()).outbound.map((out) => out.id)).toContain(id);
  return { ...f, id, message, due: () => f.a["state"].domain[`_agreementDue:${id}`] };
}

const dueEnds = ["closed", "expired"] as const;

it.each(
  dueEnds.flatMap((end) => [[end, "live"] as const, [end, "restarted"] as const]),
)("settles a due challenge once when it is %s (%s)", async (end, mode) => {
  const f = await dueChallenge();
  let runtime = f.a;
  let retries = new AgreementRetries(runtime, f.now);
  expect(runtime.agreementMessages()).toMatchObject([{ id: f.id, state: "due" }]);
  expect(retries.nextDue()).toMatchObject({ id: f.id });
  if (end === "closed") runtime["closeLocally"](f.conversation, "refused", "closed for the test");
  else f.advance(1000);
  expect(f.now().getTime()).toBeLessThan(Date.parse(f.message.expiresAt));
  const open = async () => {
    runtime["persist"]();
    runtime.close();
    runtime = await f.open(offeror);
    retries = new AgreementRetries(runtime, f.now);
  };
  if (mode === "restarted") await open();
  const listed = runtime.agreementMessages();
  expect(listed).toMatchObject([{ id: f.id, state: "retry", expired: true }]);
  expect(listed[0]).not.toHaveProperty("message");
  expect(retries.nextDue()).toBeUndefined();
  const { ledger } = required(f.stores.get(offeror.name));
  const start = ledger.entries().length;
  const stops = () =>
    ledger
      .entries()
      .slice(start)
      .map(({ record }) => record)
      .filter(({ type }) => type === "gate-decision");
  await retries.release();
  expect(stops()).toMatchObject([
    { outcome: "stop", reason: end === "closed" ? "protocol-violation" : "expired" },
  ]);
  expect(runtime.agreementMessages()).toEqual([]);
  await retries.release();
  await open();
  await retries.release();
  expect(stops()).toHaveLength(1);
  runtime.close();
  f.b.close();
});

const stopRows = (ledger: MemoryLedger | FileLedger, start = 0) =>
  ledger
    .entries()
    .slice(start)
    .map(({ record }) => record)
    .filter(({ type, outcome }) => type === "gate-decision" && outcome === "stop");

it.each([
  "live",
  "restarted",
] as const)("keeps a due challenge while its exchange waits for an approval (%s)", async (mode) => {
  const f = await dueChallenge();
  let runtime = f.a;
  const step = (type: "approval-pending" | "approval-resolved") =>
    runtime["apply"](required(runtime.conversation(f.conversation)), {
      type,
      at: f.now().toISOString(),
    });
  step("approval-pending");
  expect(runtime.conversation(f.conversation)?.phase).toBe("awaiting-approval");
  if (mode === "restarted") {
    runtime["persist"]();
    runtime.close();
    runtime = await f.open(offeror);
  }
  const { ledger } = required(f.stores.get(offeror.name));
  const start = ledger.entries().length;
  const retries = new AgreementRetries(runtime, f.now);
  await retries.release();
  expect(runtime.agreementMessages()).toMatchObject([{ id: f.id, state: "waiting" }]);
  expect(retries.nextDue()).toBeUndefined();
  const { wire } = required(runtime["state"].outbox[f.id]);
  const request = {
    messageId: f.id,
    binding: "test",
    externalId: "test",
    wireDigest: wireDigest(wire),
  };
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "test" }));
  expect(await runtime.transmit(request, { send })).toMatchObject({ status: "waiting" });
  expect(send).not.toHaveBeenCalled();
  expect(runtime.mayRepeatReply(f.id)).toBe(false);
  expect(stopRows(ledger, start)).toEqual([]);
  step("approval-resolved");
  expect(runtime.agreementMessages()).toMatchObject([{ id: f.id, state: "due" }]);
  expect(await runtime.transmit(request, { send })).toMatchObject({ status: "sent" });
  expect(send).toHaveBeenCalledOnce();
  runtime.close();
  f.b.close();
});

it.each([
  "live",
  "restarted",
] as const)("lets a due challenge go after a stop ended the question it waited for (%s)", async (mode) => {
  const f = await dueChallenge();
  let runtime = f.a;
  const phase = () => runtime.conversation(f.conversation)?.phase;
  const before = phase();
  const intent = (action: string): ActionIntent => ({
    action,
    operation: "urn:test:operation",
    target: "urn:test:target",
    parameters: {},
    conversation: f.conversation,
    recipient: offeree.party,
  });
  const reply = {
    type: "reply",
    inReplyTo: "urn:test:incomplete-delivery",
    reply: { type: "refuse", reason: "not-authorised" },
  } as const;
  runtime["park"](f.conversation, intent("urn:test:reply"), reply, [], true);
  expect(phase()).toBe("awaiting-approval");
  // Another question in the exchange doesn't decide this one.
  const other = runtime["park"](f.conversation, intent("urn:test:other"), {
    type: "invoke",
    operation: { id: "urn:test:operation", version: "1" },
    input: {},
    basis: { kind: "public" },
  });
  runtime["cancelQuestion"](
    required(runtime["state"].pending[other.actionDigest]),
    f.now().toISOString(),
  );
  expect(phase()).toBe("awaiting-approval");
  const instruction = (action: "stop" | "resume", sequence: number) =>
    signPrincipalInstruction(f.cast.get(offeror.name).ownerKey, {
      type: "PrincipalInstruction",
      actor: offeror.actor,
      issuer: offeror.party,
      action,
      sequence,
      issuedAt: f.now().toISOString(),
      validUntil: new Date(f.now().getTime() + 3600000).toISOString(),
    });
  await runtime.stop(await instruction("stop", 1));
  expect(phase()).toBe(before);
  if (mode === "restarted") {
    runtime.close();
    runtime = await f.open(offeror);
  }
  await runtime.resume(await instruction("resume", 2));
  expect(runtime.agreementMessages()).toMatchObject([{ id: f.id, state: "due" }]);
  const { wire } = required(runtime["state"].outbox[f.id]);
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "test" }));
  expect(
    await runtime.transmit(
      { messageId: f.id, binding: "test", externalId: "test", wireDigest: wireDigest(wire) },
      { send },
    ),
  ).toMatchObject({ status: "sent" });
  runtime.close();
  f.b.close();
});

it.each([
  "one by one",
  "by a stop",
  "after a signed yes to the other",
] as const)("keeps a due challenge until the last held reply of its exchange ends (%s)", async (mode) => {
  const f = await dueChallenge();
  const runtime = f.a;
  const conversation = () => required(runtime.conversation(f.conversation));
  const held = (name: string) =>
    runtime["park"](
      f.conversation,
      {
        action: `urn:test:${name}`,
        operation: "urn:test:operation",
        target: "urn:test:target",
        parameters: {},
        conversation: f.conversation,
        recipient: offeree.party,
      },
      {
        type: "reply",
        inReplyTo: `urn:test:${name}-delivery`,
        reply: { type: "none" },
        operation,
      },
      [],
      true,
    );
  const first = held("first");
  expect(conversation().phase).toBe("awaiting-approval");
  // Two receipts take an agreement with outcomes of both parties out of the wait and back.
  runtime["state"].conversations[f.conversation] = { ...conversation(), phase: "uncertain" };
  runtime["state"].conversations[f.conversation] = { ...conversation(), phase: "agreed" };
  const second = held("second");
  expect(conversation().phase).toBe("awaiting-approval");
  const end = (question: typeof first) =>
    runtime["cancelQuestion"](
      required(runtime["state"].pending[question.actionDigest]),
      f.now().toISOString(),
    );
  if (mode !== "by a stop") {
    if (mode === "one by one") {
      end(first);
      expect(conversation().phase).toBe("awaiting-approval");
    } else {
      const approval = await signApproval(f.cast.get(offeror.name).ownerKey, {
        type: "OwnerApproval",
        id: "urn:test:approval",
        issuer: offeror.party,
        actor: offeror.actor,
        conversation: f.conversation,
        actionDigest: first.actionDigest,
        decision: "approve",
        issuedAt: f.now().toISOString(),
        validUntil: new Date(f.now().getTime() + 3600000).toISOString(),
      });
      expect(await runtime.submitApproval(approval)).toMatchObject({ disposition: "accepted" });
      expect(conversation().phase).toBe("agreed");
      expect(Object.keys(runtime["state"].pending)).toEqual([second.actionDigest]);
    }
    expect(runtime.mayRepeatReply(f.id)).toBe(false);
    expect(runtime.agreementMessages()).toMatchObject([{ id: f.id, state: "waiting" }]);
    end(second);
  } else
    await runtime.stop(
      await signPrincipalInstruction(f.cast.get(offeror.name).ownerKey, {
        type: "PrincipalInstruction",
        actor: offeror.actor,
        issuer: offeror.party,
        action: "stop",
        sequence: 1,
        issuedAt: f.now().toISOString(),
        validUntil: new Date(f.now().getTime() + 3600000).toISOString(),
      }),
    );
  expect(conversation().phase).not.toBe("awaiting-approval");
  if (mode !== "by a stop")
    expect(runtime.agreementMessages()).toMatchObject([{ id: f.id, state: "due" }]);
  runtime.close();
  f.b.close();
});

it("keeps the mark of a newer attempt when an older one answers late", async () => {
  const f = await dueChallenge();
  const runtime = f.a;
  Object.assign(runtime["options"], { effectTimeoutMs: 50 });
  const step = (type: "approval-pending" | "approval-resolved") =>
    runtime["apply"](required(runtime.conversation(f.conversation)), {
      type,
      at: f.now().toISOString(),
    });
  const { wire } = required(runtime["state"].outbox[f.id]);
  const request = {
    messageId: f.id,
    binding: "test",
    externalId: "test",
    wireDigest: wireDigest(wire),
  };
  let answer = () => {};
  const answered = new Promise<void>((resolve) => {
    answer = resolve;
  });
  const first = await runtime.transmit(request, {
    send: async (_, lastCheck) => {
      step("approval-pending");
      expect(lastCheck).toThrow();
      await answered;
      throw new Error("no answer");
    },
  });
  expect(first).toMatchObject({ status: "waiting" });
  expect(runtime["inFlight"].has(f.id)).toBe(false);
  step("approval-resolved");
  Object.assign(runtime["options"], { effectTimeoutMs: 60_000 });
  const second = await runtime.transmit(request, {
    send: async () => {
      answer();
      await new Promise((resolve) => setTimeout(resolve, 20));
      await runtime["exclusive"](async () => {});
      expect(runtime["inFlight"].has(f.id)).toBe(true);
      return { outcome: "accepted", providerRef: "test" };
    },
  });
  expect(second).toMatchObject({ status: "sent" });
  expect(runtime["inFlight"].has(f.id)).toBe(false);
  runtime.close();
  f.b.close();
});

it("records one stop when a due challenge ends during its send and in the next round", async () => {
  const f = await dueChallenge();
  const { ledger } = required(f.stores.get(offeror.name));
  const { wire } = required(f.a["state"].outbox[f.id]);
  const start = ledger.entries().length;
  let endTurn = () => {};
  const turn = new Promise<void>((resolve) => {
    endTurn = resolve;
  });
  let round: Promise<unknown> | undefined;
  const result = await f.a.transmit(
    { messageId: f.id, binding: "test", externalId: "test", wireDigest: wireDigest(wire) },
    {
      send: async (_, lastCheck) => {
        void f.a["exclusive"](() => turn);
        round = f.a.recover();
        f.advance(1000);
        setTimeout(endTurn, 20);
        lastCheck();
        return { outcome: "accepted", providerRef: "test" };
      },
    },
  );
  expect(result).toMatchObject({ status: "refused", reason: "expired" });
  await round;
  await f.a.recover();
  expect(stopRows(ledger, start)).toMatchObject([{ reason: "expired" }]);
  expect(f.due()).toBeUndefined();
  f.a.close();
  f.b.close();
});

it("keeps a closed exchange until the stop of its due challenge is recorded", async () => {
  const f = await dueChallenge();
  const { ledger } = required(f.stores.get(offeror.name));
  f.a["closeLocally"](f.conversation, "refused", "closed for the test");
  f.advance(90 * 24 * 3_600_000);
  expect(f.now().getTime()).toBeGreaterThan(Date.parse(f.message.expiresAt));
  const start = ledger.entries().length;
  await f.a.compact();
  expect(f.due()).toBeDefined();
  expect(f.a["state"].outbox[f.id]).toBeDefined();
  await f.a.recover();
  expect(stopRows(ledger, start)).toMatchObject([{ reason: "expired" }]);
  expect(f.due()).toBeUndefined();
  f.a.close();
  f.b.close();
});

it.each(dueEnds)("refuses a due challenge that is %s when it is handed over", async (end) => {
  const f = await dueChallenge();
  const wire = required(f.a["state"].outbox[f.id]).wire;
  if (end === "closed") f.a["closeLocally"](f.conversation, "refused", "closed for the test");
  else f.advance(1000);
  const { ledger } = required(f.stores.get(offeror.name));
  const start = ledger.entries().length;
  const send = vi.fn();
  const reason = end === "closed" ? "protocol-violation" : "expired";
  expect(
    await f.a.transmit(
      { messageId: f.id, binding: "test", externalId: "test", wireDigest: wireDigest(wire) },
      { send },
    ),
  ).toMatchObject({ status: "refused", reason });
  expect(send).not.toHaveBeenCalled();
  expect(f.due()).toBeUndefined();
  await f.a.recover();
  const rows = ledger
    .entries()
    .slice(start)
    .map(({ record }) => record);
  expect(rows.filter(({ type }) => type === "gate-decision")).toMatchObject([
    { outcome: "stop", reason },
  ]);
  expect(rows.filter(({ type }) => type === "transmission-refused")).toHaveLength(1);
  f.a.close();
  f.b.close();
});

it.each([
  "release",
  "refuse",
  "expire",
  "close",
] as const)("ends an approved opening that waited with %s", async (end) => {
  const f = await fixture(quote, undefined, false, true, true);
  const runtime = f.a;
  const conversation = "urn:test:waiting-opening";
  holdReleaseOnce(runtime, "propose");
  const started = await runtime.startNegotiation({
    conversation,
    peer: { actor: offeree.actor, party: offeree.party },
    operation,
    terms: { ...quote, price: 451 },
    models: [],
    discover: false,
    configuration: CONFIG_ED25519,
  });
  const pending = required(started.pendingApproval);
  const gate = runtime["outbound"];
  const ensure = gate.ensureRecord.bind(gate);
  let unavailable = true;
  const record = vi.spyOn(gate, "ensureRecord").mockImplementation((...args) => {
    if (unavailable) {
      unavailable = false;
      return Promise.resolve(false);
    }
    return ensure(...args);
  });
  const approval = await f.cast.approval(offeror.name, pending.actionDigest, conversation);
  const approved = await runtime.submitApproval(approval);
  expect(approved).toMatchObject({
    disposition: "pending-agreement",
    reason: "record-unavailable",
    outbound: [],
  });
  expect(unavailable).toBe(false);
  expect(runtime.conversation(conversation)?.phase).toBe("open");
  const key = required(waitingSteps(runtime)[0]);
  expect(runtime["getDomain"](key)).toMatchObject({ opens: true });
  record.mockRestore();
  if (end === "refuse")
    vi.spyOn(
      runtime as unknown as { heldReleaseRefusal: AgentRuntime["heldReleaseRefusal"] },
      "heldReleaseRefusal",
    ).mockResolvedValue({ reason: "not-authorised" });
  if (end === "expire") f.advance(7 * 3_600_000);
  if (end === "close") await runtime.closeConversation(conversation, "operator");
  const first = await runtime.recover();
  expect(first.outbound.filter((o) => o.conversation === conversation).map((o) => o.kind)).toEqual(
    end === "release" ? ["propose"] : [],
  );
  if (end === "release")
    expect(
      (
        await f.b.receive(
          required(first.outbound.find((o) => o.conversation === conversation)).wire,
        )
      ).disposition,
    ).toBe("pending-approval");
  expect(runtime["getDomain"](key)).toBeUndefined();
  expect(runtime.conversation(conversation)?.phase).toBe(
    end === "release" ? "negotiating" : end === "close" ? "expired" : "refused",
  );
  expect((await runtime.recover()).outbound.filter((o) => o.conversation === conversation)).toEqual(
    [],
  );
  if (end === "close") {
    expect(
      required(f.stores.get(offeror.name))
        .ledger.entries()
        .map(({ record }) => record)
        .filter(
          (row) =>
            row.type === "action-stopped" && row.subject === key.slice("_agreementWait:".length),
        ),
    ).toMatchObject([{ reason: "conversation-closed" }]);
  }
  runtime.close();
  f.b.close();
});

it.each([true, false])("keeps one waiting effect receipt (final: %s)", async (final) => {
  const reconcile = vi.fn<
    NonNullable<import("../src/runtime/operations.js").EffectAdapter["reconcile"]>
  >(async () => ({ conclusion: "uncertain", reason: "result unavailable" }));
  const f = await fixture(quote, undefined, false, true, true, {
    reconcile,
    onAgreement: async (ctx, agreement, side) => {
      const plan = await planWithApproval()(ctx, agreement, side);
      return {
        ...plan,
        messages: [],
        effects: plan.effects?.map((effect) => ({ ...effect, receipt: { final: true } })),
      };
    },
  });
  if (!final)
    f.execute.mockResolvedValueOnce({ conclusion: "uncertain", reason: "result unavailable" });
  const runtime = f.a;
  const check = runtime["messageAgreementRefusal"].bind(runtime);
  const block = vi
    .spyOn(
      runtime as unknown as { messageAgreementRefusal: AgentRuntime["messageAgreementRefusal"] },
      "messageAgreementRefusal",
    )
    .mockImplementation((message) =>
      message.kind === "receipt" && message.body.final !== undefined
        ? { reason: "pending-agreement", detail: "change pending" }
        : check(message),
    );
  const accept = await f.approveAccept();
  const received = await runtime.receive(accept.wire);
  expect(received.outbound.map((o) => o.kind)).toEqual(["receipt"]);
  await f.b.receive(required(received.outbound[0]).wire);
  const key = required(waitingSteps(runtime)[0]);
  const effectReceipt = (out: OutboundMessage) =>
    out.message.kind === "receipt" && out.message.body.final !== undefined;
  for (let i = 0; i < 2; i++) {
    expect((await runtime.recover()).outbound.filter(effectReceipt)).toEqual([]);
    expect(waitingSteps(runtime)).toEqual([key]);
  }
  block.mockRestore();
  const receipt = required((await runtime.recover()).outbound.find(effectReceipt));
  expect(receipt.message.body).toMatchObject({ final });
  expect(receipt.id).toBe(key.slice("_agreementWait:".length));
  expect((await f.b.receive(receipt.wire)).disposition).toBe("accepted");
  if (!final) {
    expect(runtime.effectStates()).toMatchObject([{ receiptSent: false, uncertainReported: true }]);
    reconcile.mockResolvedValueOnce({ conclusion: "completed", observed: {} });
    const completed = required((await runtime.recover()).outbound.find(effectReceipt));
    expect(completed.message.body).toMatchObject({ final: true });
    expect((await f.b.receive(completed.wire)).disposition).toBe("accepted");
  }
  expect(runtime.effectStates()).toMatchObject([{ receiptSent: true }]);
  expect((await runtime.recover()).outbound.filter(effectReceipt)).toEqual([]);
  expect(f.execute).toHaveBeenCalledOnce();
  runtime.close();
  f.b.close();
});

it("keeps the acceptor's handler through a held and waiting acceptance", async () => {
  const handler = vi.fn<NonNullable<OperationHandler["onAgreement"]>>((ctx, agreement, side) =>
    side === "acceptor"
      ? planWithApproval("urn:step:quote")(ctx, agreement, "offeror")
      : { requiredOutcomes: ["self"] },
  );
  const f = await fixture(quote, undefined, false, true, true, { onAgreement: handler });
  holdReleaseOnce(f.b, "accept");
  const held = await f.b.submitApproval(await f.approval());
  const pending = required(held.pendingApproval);
  expect(held.outbound).toEqual([]);
  expect(handler).not.toHaveBeenCalled();
  f.b.close();
  const b = await f.open(offeree);
  vi.spyOn(
    b as unknown as { heldReleaseRefusal: AgentRuntime["heldReleaseRefusal"] },
    "heldReleaseRefusal",
  ).mockResolvedValueOnce({ reason: "lookup-failed" });
  const result = await b.submitApproval(
    await f.cast.approval(offeree.name, pending.actionDigest, f.conversation),
  );
  expect(result).toMatchObject({
    disposition: "pending-agreement",
    reason: "lookup-failed",
    outbound: [],
  });
  expect(waitingSteps(b)).toHaveLength(1);
  b.close();
  const restored = await f.open(offeree);
  const accept = required((await restored.recover()).outbound.find((o) => o.kind === "accept"));
  const receipt = required(
    (await f.a.receive(accept.wire)).outbound.find((o) => o.kind === "receipt"),
  );
  await restored.receive(receipt.wire);
  await restored.receive(receipt.wire);
  await restored.recover();
  expect(handler.mock.calls.filter(([, , side]) => side === "acceptor")).toHaveLength(1);
  expect(waitingSteps(restored)).toEqual([]);
  expect(restored.outboxMessages(f.conversation).filter((o) => o.kind === "invoke")).toHaveLength(
    2,
  );
  restored.close();
  f.a.close();
});

it.each(["resume", "close"] as const)("ends saved work after %s", async (end) => {
  const f = await pair();
  const runtime = f.a;
  const agreement = required(runtime.agreements()[0]);
  const plan = planWithApproval("urn:step:quote")(
    { conversation: { id: f.conversation }, peer: { party: offeree.party } } as HandlerContext,
    agreement,
    "offeror",
  );
  const subject = "urn:test:saved-work";
  const key = "_agreementAfter:" + subject;
  runtime["setDomain"](key, { agreement, plan } as unknown as JsonObject, f.conversation);
  if (end === "resume") {
    const instruction = (action: "stop" | "resume", sequence: number) =>
      signPrincipalInstruction(f.cast.get(offeror.name).ownerKey, {
        type: "PrincipalInstruction",
        actor: offeror.actor,
        issuer: offeror.party,
        action,
        sequence,
        issuedAt: f.now().toISOString(),
        validUntil: new Date(f.now().getTime() + 3600000).toISOString(),
      });
    await runtime.stop(await instruction("stop", 1));
    expect((await runtime.recover()).outbound).toEqual([]);
    const resumed = await runtime.resume(await instruction("resume", 2));
    expect(resumed.outbound.map((o) => o.kind)).toEqual(["invoke", "invoke"]);
    expect(f.execute).toHaveBeenCalledOnce();
  } else {
    await runtime.closeConversation(f.conversation, "operator");
    for (let i = 0; i < 2; i++)
      expect((await runtime.recover()).outbound.filter((o) => o.kind === "invoke")).toEqual([]);
    expect(f.execute).not.toHaveBeenCalled();
    expect(
      f
        .ledger(offeror)
        .entries()
        .map(({ record }) => record)
        .filter((row) => row.type === "action-stopped" && row.subject === subject),
    ).toMatchObject([{ reason: "conversation-closed" }]);
  }
  expect(runtime["getDomain"](key)).toBeUndefined();
  runtime.close();
  f.b.close();
});

it("finishes an approved release before expiring another plan question", async () => {
  const f = await fixture(quote, undefined, false, true, false, {
    allowRelease: true,
    onAgreement: (ctx, agreement, side) =>
      planWithApproval(operation.id)(ctx, agreement, side === "acceptor" ? "offeror" : "acceptor"),
  });
  const runtime = f.b;
  const accept = await f.approveAccept();
  const receipt = required((await f.a.receive(accept.wire)).outbound[0]);
  await runtime.receive(receipt.wire);
  const other = required(runtime.pendingApprovals()[0]);
  const heldPlan = required(runtime["state"].pending[other.actionDigest]);
  const end = Date.parse(required(runtime["questionEnd"](heldPlan).end));

  f.advance(1000);
  holdReleaseOnce(runtime, "receipt", false);
  const agreement = required(runtime.agreements()[0]);
  const hold = await runtime.sendReceipt(f.conversation, {
    activity: agreement.acceptance,
    outcome: "completed",
    final: false,
  });
  const ask = required(hold.pendingApproval);
  f.advance(end - f.now().getTime() - 1);
  const approval = await f.cast.approval(offeree.name, ask.actionDigest, f.conversation);

  const gate = runtime as unknown as { heldReleaseRefusal: AgentRuntime["heldReleaseRefusal"] };
  const recheck = gate.heldReleaseRefusal.bind(runtime);
  vi.spyOn(gate, "heldReleaseRefusal").mockImplementationOnce(async (...args) => {
    const refusal = await recheck(...args);
    expect(refusal).toBeUndefined();
    f.advance(1);
    return refusal;
  });
  const { ledger } = required(f.stores.get(offeree.name));
  const before = required(ledger.head()).seq;
  const released = await runtime.submitApproval(approval);
  expect(
    released.outbound.map((o) => o.kind),
    released.reason ?? released.detail,
  ).toEqual(["receipt"]);
  const message = required(released.outbound[0]);
  const rows = () => ledger.entries().filter((entry) => entry.seq > before);
  const dropped = () =>
    rows().filter(
      ({ record }) =>
        record.type === "question-dropped" && record.actionDigest === other.actionDigest,
    );
  const decision = required(
    rows().find(
      ({ record }) =>
        record.type === "gate-decision" &&
        record.outcome === "go" &&
        record.messageId === message.id,
    ),
  );
  const checks = rows().filter(
    ({ record }) =>
      record.type === "gate-check" &&
      record.actionDigest === ask.actionDigest &&
      record.check === "mandate",
  );
  expect(checks).toHaveLength(1);
  const run = required(checks[0]).record.gateRun;
  expect(decision.record.gateRun).toBe(run);
  const releaseChecks = rows().filter(
    ({ seq, record }) =>
      seq < decision.seq &&
      record.type === "gate-check" &&
      record.gate === "outbound-gate" &&
      record.gateRun === run,
  );
  expect(decision.record.checks).toEqual(releaseChecks.map(({ record }) => digestOf(record)));
  expect(dropped()).toEqual([]);
  expect((await runtime.recover()).outbound.filter((o) => o.kind === "receipt")).toEqual([]);
  await runtime.recover();
  expect(dropped()).toMatchObject([{ record: { reason: "expired" } }]);
  expect(required(dropped()[0]).seq).toBeGreaterThan(decision.seq);
  expect(runtime.outboxMessages(f.conversation).filter((o) => o.kind === "receipt")).toEqual([
    message,
  ]);
  runtime.close();
  f.a.close();
});

it("saves the remainder when an exact approval's operation is unavailable", async () => {
  const f = await fixture(quote, undefined, false, true, true, {
    onAgreement: planWithApproval("urn:step:quote"),
  });
  const accept = await f.approveAccept();
  holdReleaseOnce(f.a, "invoke");
  const admitted = await f.a.receive(accept.wire);
  const ask = required(admitted.pendingApproval);
  const answers = savedPrefixes(required(f.stores.get(offeror.name)));
  const gate = f.a["outbound"];
  const check = gate.checkTool.bind(gate);
  let removed = false;
  vi.spyOn(gate, "checkTool").mockImplementation((kind, tool, ...args) => {
    if (!removed && kind === "operations") {
      removed = true;
      return false;
    }
    return check(kind, tool, ...args);
  });
  const result = await f.a.submitApproval(
    await f.cast.approval(offeror.name, ask.actionDigest, f.conversation),
  );
  expect(result).toMatchObject({ disposition: "rejected", reason: "unsupported-operation" });
  expect(result.outbound.map((o) => o.kind)).toEqual(["invoke"]);
  expect(f.execute).toHaveBeenCalledOnce();
  const saved = required(answers().find(({ store }) => !store.load().pending[ask.actionDigest]));
  expect(
    Object.keys(saved.store.load().domain).some((key) => key.startsWith("_agreementAfter:")),
  ).toBe(true);
  f.a.close();
  f.execute.mockClear();
  f.stores.set(offeror.name, saved);
  const a = await f.open(offeror);
  expect((await a.recover()).outbound.filter((o) => o.kind === "invoke")).toHaveLength(1);
  expect((await a.recover()).outbound.filter((o) => o.kind === "invoke")).toEqual([]);
  expect(f.execute).toHaveBeenCalledOnce();
  a.close();
  f.b.close();
});

it("keeps a plan's approval when a second request has the same digest", async () => {
  const f = await fixture(quote, undefined, false, true, true, {
    askStep: true,
    onAgreement: planWithApproval(),
  });
  const admitted = await f.a.receive((await f.approveAccept()).wire);
  const ask = required(admitted.pendingApproval);
  const original = required(f.a["state"].pending[ask.actionDigest]);
  const continuation = original.continuation as unknown as {
    plan: Parameters<AgentRuntime["sendMessage"]>[1];
  };
  const ledger = required(f.stores.get(offeror.name)).ledger;
  const requests = () =>
    ledger
      .entries()
      .filter(
        ({ record }) =>
          record.type === "approval-requested" && record.actionDigest === ask.actionDigest,
      );
  expect(requests()).toHaveLength(1);
  f.advance(1000);
  expect(await f.a.sendMessage(f.conversation, continuation.plan)).toMatchObject({
    disposition: "pending-approval",
    pendingApproval: ask,
    outbound: [],
  });
  expect(f.a["state"].pending[ask.actionDigest]).toEqual(original);
  expect(requests()).toHaveLength(1);
  f.a.close();
  const a = await f.open(offeror);
  const answer = await a.submitApproval(
    await f.cast.approval(offeror.name, ask.actionDigest, f.conversation),
  );
  expect(answer.outbound.map((o) => o.kind)).toEqual(["invoke", "invoke"]);
  await a.recover();
  expect(f.execute).toHaveBeenCalledOnce();
  a.close();
  f.b.close();
});

it("expires a plan's approval before asking again for the same digest", async () => {
  const f = await fixture(quote, undefined, false, true, false, {
    askStep: true,
    onAgreement: planWithApproval(),
  });
  const a = f.a;
  const received = await a.receive((await f.approveAccept()).wire);
  const ask = required(received.pendingApproval);
  const original = required(a["state"].pending[ask.actionDigest]);
  const { plan } = original.continuation as unknown as {
    plan: Parameters<AgentRuntime["sendMessage"]>[1];
  };
  const end = required(a["questionEnd"](original).end);
  f.advance(Date.parse(end) - f.now().getTime());

  const { store, ledger } = required(f.stores.get(offeror.name));
  const snapshot = {
    store: MemoryStateStore.from(store.load()),
    ledger: MemoryLedger.from(ledger.entries(), { expectedHead: required(ledger.head()) }),
  };
  const approval = await f.cast.approval(offeror.name, ask.actionDigest, f.conversation);
  const retry = async (runtime: AgentRuntime) => {
    expect(await runtime.sendMessage(f.conversation, plan)).toMatchObject({
      disposition: "pending-approval",
      pendingApproval: ask,
      outbound: [],
    });
    const fresh = required(runtime["state"].pending[ask.actionDigest]);
    expect(fresh.createdAt).toBe(end);
    expect(fresh.continuation).not.toHaveProperty("after");
    const answer = await runtime.submitApproval(approval);
    expect(answer.outbound.map((o) => o.kind)).toEqual(["invoke"]);
    expect((await runtime.recover()).outbound.filter((o) => o.kind === "invoke")).toEqual([]);
    expect(f.execute).not.toHaveBeenCalled();
  };
  await retry(a);
  const lifecycle = ledger
    .entries()
    .map(({ record }) => record)
    .filter(
      (record) =>
        record.actionDigest === ask.actionDigest &&
        (record.type === "question-dropped" ||
          record.type === "approval-requested" ||
          record.type === "gate-decision" ||
          record.type === "approval"),
    );
  expect(lifecycle).toMatchObject([
    { type: "gate-decision", outcome: "ask-principal" },
    { type: "approval-requested" },
    { type: "approval", decision: "timeout" },
    { type: "gate-decision", outcome: "stop" },
    { type: "question-dropped", reason: "expired" },
    { type: "gate-decision", outcome: "ask-principal" },
    { type: "approval-requested" },
    { type: "approval", decision: "approve" },
  ]);
  const report = verifyCoreRecord(ledger.entries(), ledger.head());
  expect(
    report.findings.filter(
      ({ problem, detail }) =>
        problem === "request-unmatched" || (problem === "hold-open" && detail === "no answer"),
    ),
  ).toEqual([]);
  expect(await a.auditRecord()).toMatchObject({ ok: true, outside: [] });
  a.close();

  // Compare the whole ledger with expiry on a separate turn. An action followed by
  // a message already has mixed-subject findings independent of the question's expiry.
  f.stores.set(offeror.name, snapshot);
  const control = await f.open(offeror);
  await control.recover();
  await retry(control);
  control.close();
  const expected = verifyCoreRecord(snapshot.ledger.entries(), snapshot.ledger.head());
  const problems = (findings: typeof report.findings) =>
    findings.map(({ clause, problem, type }) => ({ clause, problem, type }));
  expect(problems(report.findings)).toEqual(problems(expected.findings));
  f.b.close();
});

it("finishes a plan that closes its exchange across every saved prefix", async () => {
  let ran = false;
  const f = await fixture(quote, undefined, false, true, true, {
    reconcile: async () =>
      ran
        ? { conclusion: "completed", observed: {} }
        : { conclusion: "not-executed", reason: "absent" },
    onAgreement: async (ctx, agreement, side) => {
      const plan = await planWithApproval("urn:step:quote")(ctx, agreement, side);
      if (side === "acceptor") return plan;
      return {
        ...plan,
        messages: [
          {
            kind: "receipt",
            body: {
              activity: required(ctx.message).id,
              ref: agreement.termsDigest,
              outcome: "completed",
              final: true,
            },
          },
          required(plan.messages?.[0]),
        ],
      };
    },
  });
  f.execute.mockImplementation(async () => {
    expect(ran).toBe(false);
    ran = true;
    return { conclusion: "completed", observed: {} };
  });
  const accept = await f.approveAccept();
  const capture = savedPrefixes(required(f.stores.get(offeror.name)));
  const final = await f.a.receive(accept.wire);
  expect(final.outbound.map((o) => o.kind)).toEqual(["receipt", "receipt"]);
  const receipt = required(
    final.outbound.find(
      ({ message }) => message.kind === "receipt" && message.body.activity === accept.id,
    ),
  );
  expect(f.a.conversation(f.conversation)?.phase).toBe("completed");
  expect(f.execute).toHaveBeenCalledOnce();
  const saved = capture();
  expect(
    saved.some(
      ({ store }) =>
        store.load().outbox[receipt.id] &&
        Object.keys(store.load().domain).some((key) => key.startsWith("_offerPerformance:")),
    ),
  ).toBe(true);
  expect(
    saved.some(({ store }) => store.load().effects["urn:test:effect"]?.status === "planned"),
  ).toBe(true);
  f.a.close();
  for (const snapshot of saved) {
    const state = snapshot.store.load();
    const effect = state.effects["urn:test:effect"];
    ran = effect?.status === "concluded" || !!effect?.unrecorded;
    const alreadyRan = ran;
    f.execute.mockClear();
    f.stores.set(offeror.name, snapshot);
    const a = await f.open(offeror);
    await a.recover();
    await a.receive(accept.wire);
    await a.recover();
    expect(
      a
        .outboxMessages(f.conversation)
        .filter(({ message }) => message.kind === "receipt" && message.body.activity === accept.id),
    ).toHaveLength(1);
    expect(
      snapshot.ledger
        .entries()
        .filter(
          ({ record }) =>
            record.type === "plan-message-blocked" && record.reason === "conversation-closed",
        ),
    ).toHaveLength(1);
    expect(a.effectStates()).toMatchObject([{ conclusion: "completed" }]);
    expect(f.execute).toHaveBeenCalledTimes(alreadyRan ? 0 : 1);
    a.close();
  }
  f.b.close();
});

it.each([
  true,
  false,
])("records the abandoned held plan when the peer completes (policy: %s)", async (policy) => {
  const f = await fixture(quote, undefined, false, true, policy, {
    askStep: true,
    onAgreement: async (ctx, agreement, side) => {
      const plan = await planWithApproval()(ctx, agreement, side);
      if (side === "acceptor") return plan;
      const [first, second] = plan.messages ?? [];
      return { ...plan, requiredOutcomes: ["peer"], messages: [required(second), required(first)] };
    },
  });
  const accept = await f.approveAccept();
  const result = await f.a.receive(accept.wire);
  const ask = required(result.pendingApproval);
  const invoke = required(result.outbound.find((o) => o.kind === "invoke"));
  const agreement = required(f.a.agreements()[0]);
  const receipt = await craftSigned(f.cast.get(offeree.name), {
    ...accept.message,
    kind: "receipt",
    id: "urn:test:peer-completion",
    inReplyTo: invoke.id,
    body: {
      ref: agreement.termsDigest,
      activity: "urn:test:peer-work",
      outcome: "completed",
      final: true,
    },
  });
  expect((await f.a.receive(receipt)).disposition).toBe("accepted");
  expect(f.a.conversation(f.conversation)?.phase).toBe("completed");
  expect(f.a.pendingApprovals()).toEqual([]);
  f.a.close();
  const a = await f.open(offeror);
  const yes = await f.cast.approval(offeror.name, ask.actionDigest, f.conversation);
  expect(await a.submitApproval(yes)).toMatchObject({ disposition: "rejected", outbound: [] });
  expect((await a.recover()).outbound.filter((o) => o.kind === "invoke")).toEqual([]);
  expect(f.execute).not.toHaveBeenCalled();
  expect(
    required(f.stores.get(offeror.name))
      .ledger.entries()
      .filter(
        ({ record }) =>
          record.type === "action-stopped" &&
          record.subject === ask.actionDigest &&
          record.reason === "conversation-closed",
      ),
  ).toHaveLength(1);
  a.close();
  f.b.close();
});

const finished = (delivery: OutboundMessage) => ({
  ref: digestOf(delivery.message),
  activity: "urn:test:delivery",
  outcome: "completed",
  final: true,
});

it.each([
  "never handed off",
  "handed off, then not sent",
  "not sent by a host without tracking",
  "refused before any attempt, at a host without tracking",
  "refused after its hand-off",
  "put off until its binding was ready, at a host without tracking",
] as const)("repeats a delivery that already went after the agreement is carried out, and not one that was %s", async (fate) => {
  const trackHandOff = !fate.endsWith("without tracking");
  const f = await fixture(quote, undefined, false, false, true, {
    allowRelease: true,
    trackHandOff,
    onAgreement: () => ({ requiredOutcomes: ["peer"], messages: [] }),
    onInvoke: (ctx) => ({
      type: "deliver",
      output: {},
      intent: {
        ...f.deliveryIntent,
        conversation: ctx.conversation.id,
        parameters: {},
        purpose: undefined,
      },
    }),
  });
  const agreement = required(
    (await f.a.receive((await f.approveAccept()).wire)) &&
      f.a.conversation(f.conversation)?.agreement,
  );
  const from = (id: string, kind: "invoke" | "receipt", body: object) =>
    craftSigned(f.cast.get(offeror.name), { ...f.offer.message, id, kind, body } as never);
  const request = (id: string) =>
    from(id, "invoke", { operation, input: {}, basis: { kind: "agreement", agreement } });
  const [answered, open] = [
    await request("urn:test:request-1"),
    await request("urn:test:request-2"),
  ];
  const delivery = required((await f.b.receive(answered)).outbound[0]);
  const waiting = required((await f.b.receive(open)).outbound[0]);
  expect([delivery.kind, waiting.kind]).toEqual(["deliver", "deliver"]);
  if (trackHandOff) await f.b.markHandedOff([delivery.id]);
  if (fate.startsWith("handed off") || fate === "refused after its hand-off")
    await f.b.markHandedOff([waiting.id]);
  if (fate !== "never handed off") {
    const send = vi.fn(async () => ({ outcome: "rejected" as const, detail: "No" }));
    const refused = fate.startsWith("refused");
    const putOff = fate.startsWith("put off");
    await f.b.transmit(transmitRequest(waiting), {
      send,
      ...(refused && { sendRefusal: "The binding does not take it." }),
      ...(putOff && { notReady: "The binding looks up the address." }),
    });
    expect(send).toHaveBeenCalledTimes(refused || putOff ? 0 : 1);
  }
  const done = await f.b.receive(await from("urn:test:done", "receipt", finished(delivery)));
  expect(done.disposition).toBe("accepted");
  expect(f.b.conversation(f.conversation)?.phase).toBe("completed");
  const repeated = await f.b.receive(answered);
  expect(repeated.disposition).toBe("duplicate");
  expect(repeated.outbound.map(({ wire }) => wire)).toEqual([delivery.wire]);
  // The second delivery never left, so the finished agreement no longer lets it go.
  expect((await f.b.receive(open)).outbound).toEqual([]);
  if (trackHandOff) expect(f.b.undeliveredOutbound().map(({ id }) => id)).not.toContain(waiting.id);
  // Once the agreement has ended, not even the repeat goes.
  await f.b.recordAgreementEnded(agreement, "Ended");
  expect((await f.b.receive(answered)).outbound).toEqual([]);
  f.a.close();
  f.b.close();
});

it("repeats a delivery that was approved together with its acceptance", async () => {
  const f = await fixture(quote, undefined, false, false, false, {
    delivery: "both",
    trackHandOff: true,
    requiredOutcomes: ["peer"],
  });
  const { outbound } = await f.b.submitApproval(await f.approval());
  expect(outbound.map(({ kind }) => kind)).toEqual(["accept", "deliver"]);
  await f.b.markHandedOff(outbound.map(({ id }) => id));
  const receipt = await craftSigned(f.cast.get(offeror.name), {
    ...f.offer.message,
    id: "urn:test:done",
    kind: "receipt",
    body: finished(required(outbound[1])),
  } as never);
  expect((await f.b.receive(receipt)).disposition).toBe("accepted");
  expect(f.b.conversation(f.conversation)?.phase).toBe("completed");
  const repeated = await f.b.receive(f.offer.wire);
  expect(repeated.disposition).toBe("duplicate");
  expect(repeated.outbound.map(({ wire }) => wire)).toEqual(outbound.map(({ wire }) => wire));
  f.a.close();
  f.b.close();
});

it("takes a request for a named person's approval while an agreement change is pending", async () => {
  const f = await pair();
  const change = await f.change();
  expect(f.state(offeree, f.offerDigest)).toMatchObject({ status: "pending" });
  const { evidence, ...message } = f.offer.message;
  const request = (id: string, named: boolean) =>
    craftSigned(f.cast.get(offeror.name), {
      ...message,
      id,
      conversation: change.conversation,
      kind: "invoke",
      ...(!named && { evidence }),
      body: {
        operation: named ? NAMED_APPROVAL_OPERATION : operation,
        basis: { kind: "public" },
        input: named ? { action: "use", actionDigest: f.offerDigest, count: 1 } : {},
      },
    } as never);
  // Any other request waits for the answer about the agreement.
  expect(await f.b.receive(await request("urn:test:step", false))).toMatchObject({
    reason: "missing-context",
  });
  expect(await f.b.receive(await request("urn:test:named", true))).toMatchObject({
    disposition: "accepted",
    outbound: [],
  });
  expect(f.b.pendingIncomingNamedApprovals()).toMatchObject([{ requestId: "urn:test:named" }]);
  f.a.close();
  f.b.close();
});

it.each([
  "accept",
  "receipt",
] as const)("sends an unanswered commitment again after more rejected sends than the limit (control, %s)", async (kind) => {
  const f = await pair();
  const change = await f.change();
  const [runtime, out] =
    kind === "accept"
      ? [f.b, change]
      : [f.a, required((await f.a.receive(change.wire)).outbound[0])];
  const send = vi.fn(
    async (): Promise<import("../src/runtime/transmission.js").ProviderSendResult> => ({
      outcome: "rejected",
      detail: "try later",
    }),
  );
  const io = { idempotentResend: true as const, maxAttempts: 2, send };
  for (let i = 0; i < 3; i++)
    expect(await runtime.transmit(transmitRequest(out), io)).toMatchObject({
      status: "not-sent",
    });
  send.mockResolvedValue({ outcome: "accepted", providerRef: "ref" });
  expect(await runtime.transmit(transmitRequest(out), io)).toMatchObject({ status: "sent" });
  expect(send).toHaveBeenCalledTimes(4);
  f.a.close();
  f.b.close();
});

it("does not send an acceptance for the first time after its final answer", async () => {
  const f = await pair();
  // A binding that keeps no record of its sends hands the acceptance over first.
  const change = await f.change();
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  expect(await f.b.receive(receipt.wire)).toMatchObject({ disposition: "accepted" });
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
  expect(
    await f.b.transmit(transmitRequest(change), { idempotentResend: true, send }),
  ).toMatchObject({ status: "duplicate" });
  expect(send).not.toHaveBeenCalled();
  f.a.close();
  f.b.close();
});

it.each([
  { settled: "while it is in effect", status: "in-effect", owed: true },
  { settled: "after its end date", status: "expired", owed: true },
  { settled: "after it was recorded as ended", status: "ended", owed: true },
  { settled: "after it ended at the moment it began", status: "ended", owed: false },
] as const)("keeps the deletion that a change agreed to when its receipt comes $settled", async ({
  settled,
  status,
  owed,
}) => {
  const duties = [{ kind: "delete", items: ["urn:test:item"], by: "2026-11-13T12:00:00Z" }];
  const onAgreement = vi.fn<NonNullable<OperationHandler["onAgreement"]>>(() => ({
    requiredOutcomes: ["self"],
  }));
  const f = await pair(false, undefined, [], { ...quote, duties }, onAgreement);
  const change = await f.propose({
    ...quote,
    duties,
    end: "2026-11-13T15:00:00Z",
    replaces: [f.offerDigest],
  });
  const { agreement } = (change.message as Message<"accept">).body;
  const receipt = required((await f.a.receive(change.wire)).outbound[0]);
  if (settled === "after its end date") f.advance(8 * 60 * 60_000);
  if (settled === "after it was recorded as ended") f.advance(60 * 60_000);
  if (settled !== "while it is in effect" && settled !== "after its end date")
    await f.b.recordAgreementEnded(agreement, "The buyer left the scheme");
  onAgreement.mockClear();
  expect(await f.b.receive(receipt.wire)).toMatchObject({ disposition: "accepted" });
  expect(f.b["currentAgreement"](agreement, change.conversation)?.status).toBe(status);
  // The change set a date for the deletion, and it counted for a while.
  expect(
    Object.values(f.b["state"].duties.work).filter(({ source }) => source === agreement),
  ).toMatchObject(
    owed ? [{ kind: "delete", items: ["urn:test:item"], due: "2026-11-13T12:00:00Z" }] : [],
  );
  expect(onAgreement).toHaveBeenCalledTimes(status === "in-effect" ? 1 : 0);
  f.a.close();
  f.b.close();
});

it.each([
  "receipt",
  "refusal",
] as const)("records the end of a change that waits for its answer (%s)", async (answer) => {
  const f = await pair();
  const change = await f.change();
  const digest = (change.message as Message<"accept">).body.termsDigest;
  const { agreement } = (change.message as Message<"accept">).body;
  const settled = required((await f.a.receive(change.wire)).outbound[0]);
  const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "ref" }));
  const io = { idempotentResend: true as const, send };
  await f.b.transmit(transmitRequest(change), io);
  expect(f.b.owedCommitments()).toHaveLength(1);

  await f.b.recordAgreementEnded(agreement, "The buyer left the scheme");
  await expect(f.b.recordAgreementEnded(agreement, "Again")).rejects.toThrow("not in effect");
  const check = async (runtime: AgentRuntime) => {
    // The state stays pending, and no step goes out, but the acceptance is not repeated.
    expect(f.state(offeree, digest)).toMatchObject({ status: "pending" });
    expect(runtime.owedCommitments()).toEqual([]);
    expect(await runtime.transmit(transmitRequest(change), io)).toMatchObject({
      status: "duplicate",
    });
    expect(send).toHaveBeenCalledTimes(1);
    const step = { conversation: f.conversation, operation, input: {} };
    expect((await runtime.invokeUnderAgreement(step)).outbound).toEqual([]);
  };
  await check(f.b);
  f.b.close();
  const reopened = await f.open(offeree);
  await check(reopened);

  // The late answer still says which agreement was made.
  const late =
    answer === "receipt"
      ? settled.wire
      : await craftSigned(f.cast.get(offeror.name), {
          ...settled.message,
          id: "urn:test:refusal",
          kind: "refuse",
          body: { ref: change.id, reason: "no-agreement" },
        } as never);
  const duties = vi.spyOn(reopened as unknown as DutyInstaller, "installAgreementDuties");
  expect(await reopened.receive(late)).toMatchObject({ disposition: "accepted" });
  expect(duties).not.toHaveBeenCalled();
  expect(f.state(offeree, f.offerDigest)).toMatchObject({
    status: answer === "receipt" ? "replaced" : "in-effect",
  });
  expect(f.state(offeree, digest)).toMatchObject({
    status: answer === "receipt" ? "ended" : "void",
  });
  f.a.close();
  reopened.close();
});

it("checks a replacement against the principal of the offer it accepts", async () => {
  const f = await pair();
  const change = await f.offerChange({ ...quote, replaces: [f.offerDigest] });
  const answer = await f.approval(change.conversation);
  f.b.close();
  // We knew only the peer's agent when the exchange began. Its signed offer names the principal.
  const { store } = required(f.stores.get(offeree.name));
  const state = store.load();
  const conv = required(state.conversations[change.conversation]);
  state.conversations[conv.id] = { ...conv, peer: { actor: offeror.actor } };
  store.save(state);
  const reopened = await f.open(offeree);
  const result = await reopened.submitApproval(answer);
  expect(
    result.outbound.map(({ kind }) => kind),
    result.reason,
  ).toEqual(["accept"]);
  f.a.close();
  reopened.close();
});

it("tells the settling side by its principal when one agent acts for both parties (sst-ans.449)", async () => {
  const f = await fixture();
  try {
    const record = vi.spyOn(f.a as unknown as { record: (row: object) => unknown }, "record");
    const agreement = (offerorParty: string, acceptorParty: string) => ({
      id: "urn:agreement",
      conversation: "urn:conversation",
      offeror: { actor: offeror.actor, onBehalfOf: offerorParty },
      acceptor: { actor: offeror.actor, onBehalfOf: acceptorParty },
      terms: { replaces: ["sha-256:earlier"] },
    });
    const settle = (value: ReturnType<typeof agreement>) => {
      f.a["recordChange"](value as never, "sha-256:accept", f.now().toISOString());
      return record.mock.lastCall?.[0];
    };
    expect(settle(agreement(offeror.party, "urn:other"))).toHaveProperty("replacedConversations");
    expect(settle(agreement("urn:other", offeror.party))).not.toHaveProperty(
      "replacedConversations",
    );
  } finally {
    f.a.close();
    f.b.close();
  }
});

const weaker = (f: Awaited<ReturnType<typeof fixture>>) => {
  f.a["state"].strongestConfigurations = {
    [offeree.party]: { configuration: CONFIG_QUERY, lastSeenAt: f.now().toISOString() },
  };
};

it("answers an acceptance in a refused configuration with one signed refusal", async () => {
  const f = await fixture(quote, undefined, false, true);
  const accept = await f.approveAccept();
  weaker(f);
  const first = await f.a.receive(accept.wire);
  expect(first).toMatchObject({ disposition: "rejected", reason: "unsupported-configuration" });
  const refusal = required(first.outbound[0]);
  expect(refusal.message).toMatchObject({
    kind: "refuse",
    body: { ref: accept.id, reason: "unsupported-configuration" },
  });
  expect(refusal.message.body).not.toHaveProperty("accepted");
  expect((await f.a.receive(accept.wire)).outbound.map((o) => o.wire)).toEqual([refusal.wire]);
  f.a.close();
  const a = await f.open(offeror);
  // The decision stands, also when the configuration would be accepted now.
  a["state"].strongestConfigurations = {};
  expect((await a.receive(accept.wire)).outbound.map((o) => o.wire)).toEqual([refusal.wire]);
  expect((await f.b.receive(refusal.wire)).disposition).toBe("accepted");
  expect(f.b.agreementsHoldingRecord()).toEqual([]);
  a.close();
  f.b.close();
});

/** The offeror's mandate forbids the use that a free text would be released under. */
const forbidText = async (f: Awaited<ReturnType<typeof fixture>>) => {
  const agent = f.cast.get(offeror.name);
  const mandate = required(f.a["mandate"]).mandate;
  const prohibitions = [
    { type: "prohibition" as const, action: "use" as const, target: operation.id },
  ];
  const mandateJws = await signMandate(agent.ownerKey, {
    ...mandate,
    version: mandate.version + 1,
    autonomous: { ...mandate.autonomous, prohibitions },
  });
  f.cast.agents.set(offeror.name, { ...agent, mandateJws });
  expect(await f.a.reloadMandate(mandateJws)).toMatchObject({ ok: true });
};

it.each([
  "at once",
  "when the first try to release it fails",
])("refuses a configuration by reference where the mandate forbids free text, %s", async (when) => {
  const f = await fixture(quote, undefined, false, true);
  const accept = await f.approveAccept();
  await forbidText(f);
  weaker(f);
  let a = f.a;
  if (when !== "at once") {
    a["releaseAnswer"] = async () => {
      throw new Error("disk full");
    };
    await expect(a.receive(accept.wire)).rejects.toThrow("disk full");
    a.close();
    a = await f.open(offeror);
  }
  const { outbound } = await a.receive(accept.wire);
  expect(outbound.map(({ message }) => message)).toMatchObject([
    { kind: "refuse", body: { ref: accept.id, reason: "unsupported-configuration" } },
  ]);
  a.close();
  f.b.close();
});

it("names a declined acceptance to the gate where the mandate forbids free text", async () => {
  const f = await fixture(quote, undefined, false, true, true, { configurationApproval: true });
  const accept = await f.approveAccept();
  weaker(f);
  const { actionDigest } = required((await f.a.receive(accept.wire)).pendingApproval);
  await forbidText(f);
  const { outbound } = await f.a.submitApproval(
    await f.cast.approval(offeror.name, actionDigest, f.conversation, "deny"),
  );
  expect(outbound.map(({ message }) => message)).toMatchObject([
    { kind: "refuse", body: { ref: accept.id } },
  ]);
  f.a.close();
  f.b.close();
});

it("gives the final refusal in each direct HTTP response", async () => {
  const f = await fixture(quote, undefined, false, true);
  const accept = await f.approveAccept();
  weaker(f);
  const binding = new DirectHttpBinding(f.a);
  const answerTo = async (wire: Parameters<typeof carriageBytes>[0]) => {
    const { status, body } = await binding.handle(directHttpRequest(carriageBytes(wire)));
    expect(status).toBe(200);
    return Buffer.from(body as Uint8Array).toString();
  };
  const first = await answerTo(accept.wire);
  expect(first).toContain("unsupported-configuration");
  expect(await answerTo(accept.wire)).toBe(first);
  const second = await craftSigned(f.cast.get(offeree.name), {
    ...accept.message,
    id: "urn:test:second",
  });
  expect(await answerTo(second)).toContain("conversation-closed");
  f.a.close();
  f.b.close();
});

it("does not decide on an acceptance in a refused configuration while stopped", async () => {
  const f = await fixture(quote, undefined, false, true);
  const accept = await f.approveAccept();
  weaker(f);
  const instruct = (action: "stop" | "resume", sequence: number) =>
    signPrincipalInstruction(f.cast.get(offeror.name).ownerKey, {
      type: "PrincipalInstruction",
      actor: offeror.actor,
      issuer: offeror.party,
      action,
      sequence,
      issuedAt: f.now().toISOString(),
      validUntil: new Date(f.now().getTime() + 3600000).toISOString(),
    });
  await f.a.stop(await instruct("stop", 1));
  expect(await f.a.receive(accept.wire)).toMatchObject({ outbound: [] });
  expect(f.a["state"].recordMessages[f.offer.id]?.settledAccept).toBeUndefined();
  await f.a.resume(await instruct("resume", 2));
  expect((await f.a.receive(accept.wire)).outbound.map((o) => o.kind)).toEqual(["refuse"]);
  f.a.close();
  f.b.close();
});

it.each([
  false,
  true,
])("answers the repeat of a settled acceptance in a full sender window, restarted %s", async (restarted) => {
  const f = await fixture(quote, undefined, false, true);
  const accept = await f.approveAccept();
  const limit = (runtime: AgentRuntime) =>
    Object.defineProperty(runtime, "limits", {
      value: { ...DEFAULT_LIMITS, maxMessagesPerSenderWindow: 1 },
    });
  let a = limit(f.a);
  const receipt = required((await a.receive(accept.wire)).outbound[0]);
  if (restarted) {
    a.close();
    a = limit(await f.open(offeror));
  }
  expect((await a.receive(accept.wire)).outbound[0]?.wire).toEqual(receipt.wire);
  // Repeats have their own limit.
  expect(await a.receive(accept.wire)).toMatchObject({ reason: "bounds-exceeded", outbound: [] });
  a.close();
  f.b.close();
});

it.each([
  "settled",
  "held",
  "held, then declined",
  "waiting",
])("takes the same document in other whitespace as one delivery: %s", async (state) => {
  const f = await fixture(quote, undefined, false, true, true, { configurationApproval: true });
  const accept = await f.approveAccept();
  if (state.startsWith("held")) weaker(f);
  if (state === "waiting")
    vi.spyOn(f.a["inbound"], "checkRepresentation").mockResolvedValue({
      type: "representation-assessment",
      evaluator: offeror.actor,
      actor: offeree.actor,
      party: offeree.party,
      operation: operation.id,
      at: f.now().toISOString(),
      outcome: "unresolved",
      reason: "approval-required",
      deciderRole: "urn:test:role",
    });
  const first = await f.a.receive(accept.wire);
  if (!("jsonld" in accept.wire)) throw new Error("Expected RDF");
  const spaced = {
    ...accept.wire,
    jsonld: JSON.stringify(JSON.parse(accept.wire.jsonld), undefined, 2),
  };
  let answer = first.outbound[0];
  if (state === "held" || state === "waiting") {
    expect(first.disposition).toBe("pending-approval");
    expect((await f.a.receive(spaced)).disposition).toBe("pending-approval");
  } else {
    if (state !== "settled") {
      const digest = required(first.pendingApproval).actionDigest;
      const denied = await f.a.submitApproval(
        await f.cast.approval(offeror.name, digest, f.conversation, "deny"),
      );
      answer = denied.outbound[0];
    }
    expect((await f.a.receive(spaced)).outbound.map((o) => o.wire)).toEqual([
      required(answer).wire,
    ]);
    const other = await craftSigned(f.cast.get(offeree.name), {
      ...accept.message,
      expiresAt: new Date(Date.parse(accept.message.expiresAt) - 1000).toISOString(),
    });
    expect(await f.a.receive(other)).toMatchObject({ reason: "replay-conflict", outbound: [] });
  }
  f.a.close();
  f.b.close();
});

/** The next message is verified, but its identity method is not one of its configuration. */
const withOtherIdentity = (a: AgentRuntime) => {
  const inbound = a["inbound"];
  const verify = inbound.verifyIntegrity.bind(inbound);
  vi.spyOn(inbound, "verifyIntegrity").mockImplementationOnce(async (...args) => {
    const checked = await verify(...args);
    if (!checked.ok || !checked.signedBy) throw new Error("Expected a signed message");
    return {
      ok: false,
      reason: "unsupported-configuration",
      detail: "The declared identity method is not listed in this configuration.",
      message: checked.message,
      unsupportedSender: checked.signedBy,
    };
  });
};

it("keeps an offer for the acceptance that waits when another one has a refused identity", async () => {
  const f = await fixture(quote, undefined, false, true);
  const accept = await f.approveAccept();
  const undecided = vi.spyOn(f.a["inbound"], "checkRepresentation").mockResolvedValueOnce({
    type: "representation-assessment",
    evaluator: offeror.actor,
    actor: offeree.actor,
    party: offeree.party,
    operation: operation.id,
    at: f.now().toISOString(),
    outcome: "unresolved",
    reason: "lookup-failed",
  });
  expect((await f.a.receive(accept.wire)).outbound[0]?.kind).toBe("indeterminate");
  undecided.mockRestore();
  const other = (id: string) => craftSigned(f.cast.get(offeree.name), { ...accept.message, id });
  withOtherIdentity(f.a);
  // After a failed integrity check nothing but a refusal may go, and the offer is still open.
  expect(await f.a.receive(await other("urn:test:second"))).toMatchObject({
    disposition: "pending-approval",
    reason: "missing-context",
    outbound: [],
  });
  expect((await f.a.receive(accept.wire)).outbound[0]?.kind).toBe("receipt");
  withOtherIdentity(f.a);
  expect((await f.a.receive(await other("urn:test:third"))).outbound[0]?.message).toMatchObject({
    kind: "refuse",
    body: { reason: "protocol-violation", ref: "urn:test:third" },
  });
  f.a.close();
  f.b.close();
});

it.each([
  "first",
  "waiting",
  "waiting, then stopped",
  "another",
])("decides nothing about an acceptance while its adapter is missing: %s", async (state) => {
  const adapter = { installed: true };
  const f = await fixture(quote, undefined, true, true, true, { adapter });
  const accept = await f.approveAccept();
  let { a } = f;
  if (state !== "first") {
    Object.assign(a["options"].gates!, {
      trust: { levels: ["own-list"], onUnknown: "ask-principal" },
    });
    expect((await a.receive(accept.wire)).disposition).toBe("pending-approval");
  }
  a.close();
  adapter.installed = false;
  a = await f.open(offeror);
  if (state.endsWith("stopped"))
    for (const [i, action] of (["stop", "resume"] as const).entries())
      await a[action](
        await signPrincipalInstruction(f.cast.get(offeror.name).ownerKey, {
          type: "PrincipalInstruction",
          actor: offeror.actor,
          issuer: offeror.party,
          action,
          sequence: i + 1,
          issuedAt: f.now().toISOString(),
          validUntil: new Date(f.now().getTime() + 3600000).toISOString(),
        }),
      );
  const other = await craftSigned(f.cast.get(offeree.name), {
    ...accept.message,
    ...(state === "another"
      ? { id: "urn:test:another" }
      : { expiresAt: new Date(Date.parse(accept.message.expiresAt) - 1000).toISOString() }),
  });
  const saved = () => structuredClone(a["state"]);
  const { ledger } = required(f.stores.get(offeror.name));
  const before = saved();
  for (const wire of [accept.wire, other]) {
    expect(await a.receive(wire)).toMatchObject({
      disposition: "pending-approval",
      reason: "missing-context",
      outbound: [],
    });
    expect(ledger.entries().at(-1)?.record).toMatchObject({
      type: "gate-decision",
      outcome: "refuse",
      reason: "missing-context",
    });
    expect(ledger.entries().at(-2)?.record).toMatchObject({
      type: "gate-check",
      check: "integrity",
      verdict: "indeterminate",
      reason: "missing-context",
    });
  }
  const { recordMessages, seen, trustHolds, configurationHolds, conversations } = saved();
  expect({ recordMessages, seen, trustHolds, configurationHolds, conversations }).toEqual({
    recordMessages: before.recordMessages,
    seen: before.seen,
    trustHolds: before.trustHolds,
    configurationHolds: before.configurationHolds,
    conversations: before.conversations,
  });
  a.close();
  adapter.installed = true;
  a = await f.open(offeror);
  expect((await a.receive(accept.wire)).outbound.map((o) => o.kind)).toEqual(["receipt"]);
  a.close();
  f.b.close();
});

it("keeps the saved answer of a compacted exchange while its adapter is missing", async () => {
  const adapter = { installed: true };
  const f = await fixture(quote, undefined, false, true, true, { adapter });
  const accept = await f.approveAccept();
  weaker(f);
  const refusal = required((await f.a.receive(accept.wire)).outbound[0]);
  await f.a.markHandedOff([refusal.id]);
  await f.a.compact();
  expect(f.a.conversation(f.conversation)).toBeUndefined();
  for (const installed of [true, false, true]) {
    adapter.installed = installed;
    const a = await f.open(offeror);
    expect((await a.receive(accept.wire)).outbound.map((o) => o.wire)).toEqual(
      installed ? [refusal.wire] : [],
    );
    a.close();
  }
  f.b.close();
});

it("does not settle an offer with other content of the acceptance that waits", async () => {
  const f = await fixture(quote, undefined, true, true);
  const accept = await f.approveAccept();
  Object.assign(f.a["options"].gates!, {
    trust: { levels: ["own-list"], onUnknown: "ask-principal" },
  });
  expect((await f.a.receive(accept.wire)).disposition).toBe("pending-approval");
  const changed = await craftSigned(f.cast.get(offeree.name), {
    ...accept.message,
    expiresAt: new Date(Date.parse(accept.message.expiresAt) - 1000).toISOString(),
  });
  withOtherIdentity(f.a);
  expect(await f.a.receive(changed)).toMatchObject({ reason: "replay-conflict", outbound: [] });
  expect(f.a["state"].recordMessages[f.offer.id]?.settledAccept).toBeUndefined();
  f.a.close();
  f.b.close();
});

it("settles nothing while there is no room for a question about the configuration", async () => {
  const f = await fixture(quote, undefined, false, true, true, { configurationApproval: true });
  const accept = await f.approveAccept();
  weaker(f);
  const limits = f.a["limits"];
  Object.defineProperty(f.a, "limits", {
    configurable: true,
    value: { ...limits, maxOpenConversations: 0 },
  });
  const full = await f.a.receive(accept.wire);
  expect(full).toMatchObject({ disposition: "pending-approval", outbound: [] });
  expect(full.pendingApproval).toBeUndefined();
  expect(full.reason).toBe("missing-context");
  expect(f.a["state"].recordMessages[f.offer.id]?.settledAccept).toBeUndefined();
  Object.defineProperty(f.a, "limits", { value: limits });
  const { actionDigest } = required((await f.a.receive(accept.wire)).pendingApproval);
  const approved = await f.a.submitApproval(
    await f.cast.approval(offeror.name, actionDigest, f.conversation),
  );
  expect(approved.outbound[0]?.kind).toBe("receipt");
  f.a.close();
  f.b.close();
});

it.each([
  ["withdrawn", "conversation-closed"],
  ["withdrawn, then expired", "conversation-closed"],
  ["expired", "expired"],
])("gives the real reason for a late acceptance in a weaker configuration: %s", async (state, reason) => {
  const f = await fixture(quote, undefined, false, true, true, { configurationApproval: true });
  const accept = await f.approveAccept();
  weaker(f);
  if (state.startsWith("withdrawn")) await f.a.withdrawOffer(f.conversation);
  if (state.endsWith("expired"))
    f.advance(Date.parse(accept.message.expiresAt) - f.now().getTime());
  expect((await f.a.receive(accept.wire)).outbound[0]?.message).toMatchObject({
    kind: "refuse",
    body: { reason, ref: accept.id },
  });
  f.a.close();
  f.b.close();
});

it.each([
  "another document",
  "a record of another message",
  "a waiting acceptance without a document digest",
])("does not take the same content as one delivery: %s", async (state) => {
  const f = await fixture(quote, undefined, false, true);
  const accept = await f.approveAccept();
  if (!("jsonld" in accept.wire)) throw new Error("Expected RDF");
  const spaced = {
    ...accept.wire,
    jsonld: JSON.stringify(JSON.parse(accept.wire.jsonld), undefined, 2),
  };
  const documents = vi.spyOn(
    f.a as never as { admittedDocumentDigest(): unknown },
    "admittedDocumentDigest",
  );
  if (state.startsWith("a waiting")) {
    documents.mockResolvedValue(undefined);
    vi.spyOn(f.a["inbound"], "checkRepresentation").mockResolvedValue({
      type: "representation-assessment",
      evaluator: offeror.actor,
      actor: offeree.actor,
      party: offeree.party,
      operation: operation.id,
      at: f.now().toISOString(),
      outcome: "unresolved",
      reason: "approval-required",
      deciderRole: "urn:test:role",
    });
    expect((await f.a.receive(accept.wire)).disposition).toBe("pending-approval");
  } else {
    const { wire } = required((await f.a.receive(accept.wire)).outbound[0]);
    const { recordMessages } = f.a["state"];
    if (state === "another document") documents.mockResolvedValueOnce("sha-256:another");
    else {
      delete recordMessages[f.offer.id]!.settledDocument;
      expect((await f.a.receive(spaced)).outbound[0]?.wire).toEqual(wire);
      recordMessages[accept.id] = { ...recordMessages[accept.id]!, digest: digestOf("another") };
    }
  }
  expect(await f.a.receive(spaced)).toMatchObject({ reason: "replay-conflict", outbound: [] });
  f.a.close();
  f.b.close();
});

it("knows the repeat of a receipt from a saved state without its sender, after a restart", async () => {
  const f = await pair();
  expect(f.receipt.wire.format).toBe("awp-jsonld/0.1");
  f.b.close();
  const saved = required(f.stores.get(offeree.name));
  const state = saved.store.load();
  const record = required(state.recordMessages[f.receipt.id]);
  expect(record).toMatchObject({ acceptanceReceipt: true, answerActor: offeror.actor });
  // The form in which an older version saved it.
  delete record.answerActor;
  delete record.answerDocument;
  saved.store.save(state);
  f.advance(Date.parse(f.receipt.message.expiresAt) - f.now().getTime() + 3_600_000);
  const reopened = await f.open(offeree);
  const repeat = { disposition: "duplicate", repeatsAdmittedAnswer: true, outbound: [] };
  expect(await reopened.receive(f.receipt.wire)).toMatchObject(repeat);
  reopened.close();
  f.a.close();
});

/** A statement about the offeror, by itself. */
const membership = async (f: Awaited<ReturnType<typeof fixture>>): Promise<EvidenceItem> => ({
  role: "membership",
  format: "jws-compact",
  value: await signStatement(f.cast.get(offeror.name).ownerKey, "awp-statement+jws", {
    id: "urn:test:membership",
    issuer: offeror.party,
    subject: offeror.party,
    validUntil: "2026-12-14T00:00:00Z",
  }),
});
/** The process ends after it saved a decision and before it signed the answer. */
const decideOnly = async (
  f: Awaited<ReturnType<typeof fixture>>,
  wire: Parameters<AgentRuntime["receive"]>[0],
) => {
  f.a["releaseAnswer"] = async () => {
    throw new Error("disk full");
  };
  await expect(f.a.receive(wire)).rejects.toThrow("disk full");
  f.a.close();
  return f.open(offeror);
};

it.each([
  "at once",
  "after a restart",
])("gives only a reason in the refusal of an acceptance with a refused identity, %s", async (when) => {
  const shown: EvidenceItem[] = [];
  const f = await fixture(quote, undefined, false, true, true, { shown });
  const accept = await f.approveAccept();
  shown.push(await membership(f));
  withOtherIdentity(f.a);
  let a = f.a;
  if (when === "after a restart") {
    // The answer is signed as soon as the agent is open again.
    a = await decideOnly(f, accept.wire);
    withOtherIdentity(a);
  }
  const { outbound } = await a.receive(accept.wire);
  expect(a["state"].recordMessages[f.offer.id]).toMatchObject({ refusedIntegrity: true });
  expect(outbound.map(({ message }) => message)).toMatchObject([{ kind: "refuse" }]);
  const refusal = required(outbound[0]);
  expect(refusal.message.body).toEqual({ ref: accept.id, reason: "unsupported-configuration" });
  expect(refusal.message).not.toHaveProperty("evidence");
  expect(refusal.message).not.toHaveProperty("content");
  for (let i = 0; i < 2; i++) {
    withOtherIdentity(a);
    expect((await a.receive(accept.wire)).outbound.map((o) => o.wire)).toEqual([refusal.wire]);
  }
  a.close();
  f.b.close();
});

it("shows its evidence in the refusal of an intact acceptance, also after a restart", async () => {
  const shown: EvidenceItem[] = [];
  const f = await fixture(quote, undefined, false, true, true, { shown });
  const accept = await f.approveAccept();
  const chain = await membership(f);
  shown.push(chain);
  // The peer takes nothing of this party without its chain.
  Object.assign(f.b["options"].gates!, {
    federation: {
      policy: { subject: offeror.party },
      resolveBlock: () => undefined,
      present: async (items: readonly EvidenceItem[]) => ({
        ok: items.some(({ value }) => value === chain.value),
        path: [],
        reason: "lookup-failed",
        entities: [],
      }),
    },
  });
  weaker(f);
  const a = await decideOnly(f, accept.wire);
  const refusal = required((await a.receive(accept.wire)).outbound[0]);
  expect(a["state"].recordMessages[f.offer.id]).not.toHaveProperty("refusedIntegrity");
  expect(refusal.message).toMatchObject({ kind: "refuse", body: { ref: accept.id } });
  expect(refusal.message.evidence).toContainEqual(chain);
  // This answer holds more than a reason, so it is no answer to a failed integrity check.
  withOtherIdentity(a);
  expect((await a.receive(accept.wire)).outbound).toEqual([]);
  expect((await f.b.receive(refusal.wire)).disposition).toBe("accepted");
  expect(f.b.agreementsHoldingRecord()).toEqual([]);
  a.close();
  f.b.close();
});

it("gives only a reason to a second acceptance with a refused identity, once the first is settled", async () => {
  const shown: EvidenceItem[] = [];
  const f = await fixture(quote, undefined, false, true, true, {
    configurationApproval: true,
    shown,
  });
  const accept = await f.approveAccept();
  shown.push(await membership(f));
  weaker(f);
  const { actionDigest } = required((await f.a.receive(accept.wire)).pendingApproval);
  const second = await craftSigned(f.cast.get(offeree.name), {
    ...accept.message,
    id: "urn:test:second",
  });
  withOtherIdentity(f.a);
  expect((await f.a.receive(second)).outbound).toEqual([]);
  const denied = await f.a.submitApproval(
    await f.cast.approval(offeror.name, actionDigest, f.conversation, "deny"),
  );
  expect(denied.outbound.map(({ kind }) => kind)).toEqual(["refuse"]);
  withOtherIdentity(f.a);
  const [refusal] = (await f.a.receive(second)).outbound;
  expect(required(refusal).message).toMatchObject({ kind: "refuse" });
  expect(required(refusal).message.body).toEqual({
    ref: "urn:test:second",
    reason: "conversation-closed",
  });
  expect(required(refusal).message).not.toHaveProperty("evidence");
  expect(f.a["state"].recordMessages[f.offer.id]).toMatchObject({ settledAccept: accept.id });
  f.a.close();
  f.b.close();
});

it("gives nothing to an acceptance with a refused identity that matches no own offer", async () => {
  const f = await fixture(quote, undefined, false, true);
  const accept = await f.approveAccept();
  const other: Message<"accept"> = {
    ...(accept.message as Message<"accept">),
    id: "urn:test:other",
    body: {
      ...(accept.message as Message<"accept">).body,
      proposal: "urn:test:no-offer" as Message<"accept">["body"]["proposal"],
    },
  };
  const wire = await craftSigned(f.cast.get(offeree.name), other);
  withOtherIdentity(f.a);
  expect(await f.a.receive(wire)).toMatchObject({ disposition: "rejected", outbound: [] });
  // An older version could save another answer to it.
  const saved = await f.a["emit"](
    f.conversation,
    "unsupported",
    { ref: other.id, reason: "unsupported-configuration" },
    { inReplyTo: other.id, force: true },
  );
  f.a["state"].seen[f.a["replayKeys"](other, true).refused] = {
    digest: digestOf(other),
    wireDigest: f.a["inbound"].replayDigest(wire),
    expiresAt: other.expiresAt,
    disposition: "rejected",
    responses: [saved.id],
  };
  withOtherIdentity(f.a);
  expect(await f.a.receive(wire)).toMatchObject({ disposition: "duplicate", outbound: [] });
  f.a.close();
  f.b.close();
});

it("gives the final refusal over direct HTTP after compaction and a restart", async () => {
  const f = await fixture(quote, undefined, false, true);
  const accept = await f.approveAccept();
  expect(accept.message.inReplyTo).toBe(f.offer.id);
  weaker(f);
  const answerFrom = async (runtime: AgentRuntime) => {
    const request = directHttpRequest(carriageBytes(accept.wire));
    const { status, body } = await new DirectHttpBinding(runtime).handle(request);
    expect(status).toBe(200);
    return Buffer.from(body as Uint8Array).toString();
  };
  const first = await answerFrom(f.a);
  expect(first).toContain("unsupported-configuration");
  await f.a.markHandedOff(Object.keys(f.a["state"].outbox));
  f.advance(30 * 24 * 3_600_000);
  await f.a.compact();
  expect(f.a["state"].outbox[f.offer.id]).toBeUndefined();
  expect(f.a.conversation(f.conversation)).toBeUndefined();
  f.a.close();
  const a = await f.open(offeror);
  expect(await answerFrom(a)).toBe(first);
  a.close();
  f.b.close();
});

it("keeps a saved attempt when an old segment cannot be removed after its save", async () => {
  const dir = mkdtempSync(join(tmpdir(), "attempt-pruning-"));
  const path = join(dir, "ledger");
  const bounds = { segmentMaxEntries: 5, maxSegments: 1 };
  const ledger = new FileLedger(path, bounds);
  const remove = fs.rmSync;
  try {
    const f = await fixture(quote, undefined, false, true, false, {
      fileLedger: (name) => (name === offeree.name ? ledger : new FileLedger(join(dir, name))),
    });
    const accept = await f.approveAccept();
    const saved = required(f.stores.get(offeree.name));
    const attempted = () => saved.store.load().transmissions[accept.id]?.status === "attempting";
    // Enough rows that the save of the attempt has an old segment to remove.
    for (let i = 0; i < 12; i++) f.b["record"]({ type: "observation", at: f.now().toISOString() });
    let failed = 0;
    const fault = vi.spyOn(fs, "rmSync").mockImplementation((file, options) => {
      if (String(file).startsWith(`${path}.seg-`) && attempted()) {
        failed++;
        throw new Error("segment removal failed");
      }
      remove(file, options);
    });
    syncBuiltinESMExports();
    const send = vi.fn(async () => {
      fault.mockRestore();
      syncBuiltinESMExports();
      return { outcome: "accepted" as const, providerRef: "ref" };
    });
    try {
      const out = required(f.b.undeliveredOutbound().find(({ id }) => id === accept.id) ?? accept);
      expect(await f.b.transmit(transmitRequest(out), { send })).toMatchObject({ status: "sent" });
    } finally {
      fault.mockRestore();
      syncBuiltinESMExports();
    }
    expect(failed).toBe(1);
    expect(send).toHaveBeenCalledOnce();
    f.a.close();
    f.b.close();
    saved.ledger = new FileLedger(path, bounds);
    const reopened = await f.open(offeree);
    expect(reopened.messageProgress(accept.id)).toEqual({ state: "sent" });
    // The saved state still names a row that the record holds.
    expect(reopened["ledgerAuditTrusted"]).toBe(true);
    reopened.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
