// AUTHORED-BY Claude Opus 5.5 (Brief 60-38)
/**
 * CM-7: an offeror withdraws its own open offer with a signed `refuse` that names the offer
 * in `ref` and its terms digest. The offeree admits the withdrawal only from the offeror, for
 * an open offer, with the right digest; an accept that crosses it is refused, and an accept
 * that was sent first stands.
 */
import { expect, it } from "vitest";
import { type ConversationState, transition } from "../src/core/conversation.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import type { ActionIntent, JsonObject, Message } from "../src/core/types.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { PILOT_PROFILE } from "../src/profile/vocabulary.js";
import { AgentRuntime } from "../src/runtime/agent.js";
import type { HandlerContext, OperationHandler } from "../src/runtime/operations.js";
import { Cast, craftSigned, mandateOf } from "../src/scenarios/common.js";
import { MemoryLedger } from "../src/store/ledger.js";
import { MemoryStateStore } from "../src/store/state.js";

const operation = { id: "urn:op:fictional-quote", version: "0.1" };
const offeror = { name: "offeror", actor: "urn:agent:offeror", party: "urn:party:offeror" };
const offeree = { name: "offeree", actor: "urn:agent:offeree", party: "urn:party:offeree" };

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing withdrawal fixture value");
  return value;
}

async function fixture(terms: JsonObject = { price: 450, currency: "GBP" }) {
  let time = Date.parse("2026-11-13T09:00:00.000Z");
  const now = () => new Date(time);
  const ids = (scope: string) => {
    let n = 0;
    return () => `urn:test:${scope}:${++n}`;
  };
  const cast = new Cast(now, { ids });
  const permission = {
    id: "urn:rule:quote",
    type: "permission" as const,
    action: "use" as const,
    target: operation.id,
  };
  // The offeror offers on its own; the offeree's principal approves any acceptance.
  await cast.add(offeror, mandateOf("offeror", [permission]), [operation.id]);
  await cast.add(offeree, mandateOf("offeree", [], [permission]), [operation.id]);
  cast.introduce(offeror.name, offeree.name);
  const intent = (ctx: HandlerContext): ActionIntent => ({
    action: "use",
    operation: operation.id,
    target: operation.id,
    recipient: ctx.peer.party,
    conversation: ctx.conversation.id,
    parameters: {},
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
      vocabulary: {
        "terms.price": { type: "number", values: [450] },
        "terms.currency": { type: "code", values: ["GBP"] },
        "terms.validUntil": { type: "date" },
      },
    },
    agreementDelivery: "acceptor",
    intentForProposal: intent,
    onProposal: (ctx) => ({ type: "accept", intent: intent(ctx) }),
  };
  const stores = new Map<string, { store: MemoryStateStore; ledger: MemoryLedger }>();
  const open = async (who: typeof offeror) => {
    const saved = stores.get(who.name) ?? {
      store: new MemoryStateStore(),
      ledger: new MemoryLedger(),
    };
    stores.set(who.name, saved);
    const p = cast.get(who.name);
    return AgentRuntime.create({
      identity: { actor: who.actor, party: who.party },
      actorKeys: [p.actorKey],
      mandateJws: p.mandateJws,
      representationJws: p.representationJws,
      accepted: [CONFIG_ED25519],
      trust: await TrustStore.load(cast.trust.get(who.name)),
      handlers: [handler],
      core: { id: "urn:test:withdrawal", version: "1", kind: "scripted" },
      store: saved.store,
      ledger: saved.ledger,
      now,
    });
  };
  const a = await open(offeror);
  const b = await open(offeree);
  const started = await a.startNegotiation({
    peer: { actor: offeree.actor, party: offeree.party },
    operation,
    terms,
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
    advance: (ms: number) => {
      time += ms;
    },
    now,
  };
}

const snapshot = (value: unknown) => JSON.parse(JSON.stringify(value));
const records = (ledger: MemoryLedger, type: string) =>
  ledger.entries().filter((entry) => entry.record.type === type);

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

it("keeps an accept sent before the withdrawal arrived, and refuses the withdrawal", async () => {
  const f = await fixture();
  try {
    const accept = await f.approveAccept();
    expect(f.b.conversation(f.conversation)?.phase).toBe("agreed");
    const withdrawal = required((await f.a.withdrawOffer(f.conversation)).outbound[0]);
    const before = snapshot(f.b.conversation(f.conversation));
    expect(await f.b.receive(withdrawal.wire)).toMatchObject({
      disposition: "rejected",
      reason: "protocol-violation",
    });
    expect(snapshot(f.b.conversation(f.conversation))).toEqual(before);
    const ledger = required(f.stores.get(offeree.name)).ledger;
    // Both are recorded: the accept that left, and the refused withdrawal.
    expect(
      ledger.entries().some((e) => e.record.type === "message-out" && e.record.id === accept.id),
    ).toBe(true);
    expect(
      ledger.entries().some((e) => e.record.type === "message-in" && e.record.id === withdrawal.id),
    ).toBe(true);
    expect(records(ledger, "offer-withdrawn")).toHaveLength(0);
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

it("refuses a withdrawal of an offer past its own time", async () => {
  const f = await fixture({ price: 450, currency: "GBP", validUntil: "2026-11-13T10:00:00.000Z" });
  try {
    f.advance(2 * 3_600_000);
    expect(await f.a.withdrawOffer(f.conversation)).toMatchObject({
      disposition: "rejected",
      reason: "protocol-violation",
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
  const withdrawal = (body: Record<string, unknown>, direction: "in" | "out" = "in") =>
    transition(
      state,
      {
        type: "message",
        direction,
        at: "2026-11-13T09:05:00.000Z",
        message: {
          kind: "refuse",
          id: "urn:withdrawal",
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
    withdrawal({ termsDigest: "sha-256:other" }),
    withdrawal({ termsDigest: offer.termsDigest, ref: "urn:another" }),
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
