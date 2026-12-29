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
import { expect, it, vi } from "vitest";
import { digestContent, digestOf } from "../src/core/canonical.js";
import { type ConversationState, transition } from "../src/core/conversation.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import type { ActionIntent, JsonObject, Message } from "../src/core/types.js";
import type { GateContext } from "../src/gates/common.js";
import { generateSigningKey } from "../src/mechanisms/jws.js";
import { actionDigest } from "../src/mechanisms/mandate.js";
import { signPrincipalInstruction } from "../src/mechanisms/statements.js";
import { type PinnedKey, TrustStore } from "../src/mechanisms/trust.js";
import { stateDataset, stateFromRdf } from "../src/model/store/state.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { PILOT_PROFILE } from "../src/profile/vocabulary.js";
import { AgentRuntime } from "../src/runtime/agent.js";
import type { HandlerContext, OperationHandler } from "../src/runtime/operations.js";
import { Cast, craftSigned, mandateOf, permit, signClaim } from "../src/scenarios/common.js";
import { type LedgerEntry, MemoryLedger } from "../src/store/ledger.js";
import { MemoryStateStore } from "../src/store/state.js";
import { type OwnListEntry, TrustResolver } from "../src/trust/resolver.js";
import { readNQuads, writeNQuads } from "../src/wire/store-quads.js";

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
  keepRecord = false,
  delivery?:
    | "both"
    | "separate"
    | "changed"
    | "single"
    | "deferred"
    | "incomplete"
    | "missing-items"
    | "missing-output"
    | "autonomous",
) {
  let time = Date.parse("2026-11-13T09:00:00.000Z");
  const now = () => new Date(time);
  const counters = new Map<string, number>();
  const ids = (scope: string) => () => {
    const next = (counters.get(scope) ?? 0) + 1;
    counters.set(scope, next);
    return `urn:test:${scope}:${next}`;
  };
  const cast = new Cast(now, { ids });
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
  };
  // The offeror offers on its own; the offeree's principal approves any acceptance.
  await cast.add(offeror, mandateOf("offeror", [permission]), [operation.id]);
  await cast.add(
    offeree,
    mandateOf(
      "offeree",
      delivery === "autonomous" ? [distribution] : [],
      delivery === "autonomous" ? [permission] : [permission, distribution],
    ),
    [operation.id],
  );
  cast.introduce(offeror.name, offeree.name);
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
      },
    },
    agreementDelivery: "acceptor",
    intentForProposal: intent,
    onProposal: (ctx) => ({
      type: "accept",
      intent: intent(ctx),
      ...(terms.purpose === "urn:purpose:research" && { selection: { option: "standard" } }),
      ...(delivery && delivery !== "single" && { delivery: deliveryIntent(ctx) }),
    }),
    ...(delivery &&
      delivery !== "deferred" && {
        onAgreement: (
          ctx: HandlerContext,
          agreement: import("../src/core/types.js").Agreement,
        ) => ({
          requiredOutcomes: [],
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
  };
  const stores = new Map<string, { store: MemoryStateStore; ledger: MemoryLedger }>();
  const offerorList: OwnListEntry[] = [{ party: offeree.party, tasks: [operation.id] }];
  const open = async (who: typeof offeror, discoveryKey?: PinnedKey) => {
    const saved = stores.get(who.name) ?? {
      store: new MemoryStateStore(),
      ledger: new MemoryLedger(),
    };
    stores.set(who.name, saved);
    const p = cast.get(who.name);
    const trust = await TrustStore.load(cast.trust.get(who.name));
    const mirror = who.name === offeror.name ? recordMirror : undefined;
    return AgentRuntime.create({
      identity: { actor: who.actor, party: who.party },
      actorKeys: [p.actorKey],
      mandateJws: p.mandateJws,
      representationJws: p.representationJws,
      accepted: [CONFIG_ED25519],
      trust,
      handlers: [handler],
      core: { id: "urn:test:withdrawal", version: "1", kind: "scripted" },
      store: saved.store,
      ledger: saved.ledger,
      now,
      trackHandOff: !!mirror,
      retainApprovalPrompts: !!delivery,
      ...(keepRecord ? { recordPolicy: { period: "P30D" } } : {}),
      gates: {
        ...(delivery && { name: String }),
        resolver: new TrustResolver({
          principal: who.name,
          trust,
          ownList:
            who.name === offeror.name
              ? offerorList
              : [{ party: offeror.party, tasks: [operation.id] }],
          name: String,
        }),
        recordMirror: mirror,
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
    configuration: CONFIG_ED25519,
  });
  const offer = required(started.outbound[0]);
  expect(offer.message.kind).toBe("propose");
  const held = await b.receive(offer.wire);
  expect(held.disposition).toBe("pending-approval");
  const conversation = offer.conversation;
  const approveAccept = async () => {
    const result = await b.submitApproval(
      await cast.approval(
        offeree.name,
        required(b.pendingApprovals()[0]).actionDigest,
        conversation,
      ),
    );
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
    open,
    stores,
    offerorList,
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

const snapshot = (value: unknown) => JSON.parse(JSON.stringify(value));
const records = (ledger: MemoryLedger, type: string) =>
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
  const f = await fixture(undefined, undefined, false, true);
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
  const f = await fixture(undefined, undefined, false, false, mode);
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

it("keeps the planned delivery of a replacement until its receipt arrives after restart", async () => {
  const f = await fixture(
    { price: 450, replaces: "urn:agreement:prior" },
    undefined,
    false,
    true,
    "both",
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
  const f = await fixture(undefined, undefined, false, true, "separate");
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
    "both",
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
    true,
    "deferred",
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
  const f = await fixture(terms, undefined, false, false, "both");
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
  const f = await fixture(undefined, undefined, false, true);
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
