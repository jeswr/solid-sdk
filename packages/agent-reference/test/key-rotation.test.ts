// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38d)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-38)
/**
 * ID-4, ID-5 and CORE-K-3: a party's key changes by a second pinned entry whose `validFrom`
 * is the old entry's `validUntil` (start inclusive, end exclusive). A message is judged at
 * receipt, so the old key verifies no message received from the change on. A statement is
 * judged at our first receipt of its exact bytes. A key reported lost verifies nothing.
 * Everything here is fictional.
 */
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { digestBytes } from "../src/core/canonical.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import type { Message } from "../src/core/types.js";
import { anchorReceiptSchema, RECORD_LIMITS } from "../src/mechanisms/forum.js";
import { generateSigningKey } from "../src/mechanisms/jws.js";
import { signApproval } from "../src/mechanisms/mandate.js";
import { signStatement, TYP, verifyStatement } from "../src/mechanisms/statements.js";
import { type PinnedKey, TrustStore, type TrustStoreData } from "../src/mechanisms/trust.js";
import { MessageNode } from "../src/model/message-nodes.js";
import { stateDataset, stateFromRdf } from "../src/model/store/state.js";
import { craftSigned } from "../src/scenarios/common.js";
import { writeMessagePacket } from "../src/wire/message-packet.js";
import { verifyRecordedMessage } from "../src/wire/recorded-message.js";
import { readNQuads, writeNQuads } from "../src/wire/store-quads.js";
import { controlsFixture, principal, required, sender } from "./helpers/runtime-controls.js";

const START = "2026-11-01T00:00:00.000Z";
const CHANGE = "2026-11-13T12:00:00.000Z";
const END = "2027-11-01T00:00:00.000Z";
const NINE = Date.parse("2026-11-13T09:00:00.000Z");

/** The receiver's store with the sender's actor key rotated at CHANGE. */
async function rotated() {
  const f = await controlsFixture();
  const { key: newKey } = await generateSigningKey("EdDSA");
  const data = required(f.cast.trust.get("receiver"));
  const old = required(data.keys.find((k) => k.role === "actor" && k.subject === sender.actor));
  const keys: PinnedKey[] = [
    ...data.keys.filter((k) => k !== old),
    { ...old, validFrom: START, validUntil: CHANGE, note: "retired at the change" },
    {
      role: "actor",
      subject: sender.actor,
      party: sender.party,
      kid: newKey.kid,
      alg: newKey.alg,
      publicJwk: newKey.publicJwk,
      validFrom: CHANGE,
      validUntil: END,
      note: "the sender's new key",
    },
  ];
  const store: TrustStoreData = { ...data, keys };
  const oldSigner = f.peer;
  const newSigner = { ...f.peer, actorKey: newKey };
  const describe = (i: number): Message<"describe"> => {
    const { body: _body, ...envelope } = f.message(i);
    return { ...envelope, kind: "describe", body: {} } as Message<"describe">;
  };
  const at = (iso: string) => f.advance(Date.parse(iso) - f.now().getTime());
  return { f, store, oldKid: old.kid, newKid: newKey.kid, oldSigner, newSigner, describe, at };
}

describe("key rotation (ID-4)", () => {
  it("admits the old key before the change, and only the new key from the change instant", async () => {
    const r = await rotated();
    const runtime = await r.f.make({ trust: await TrustStore.load(r.store) });
    try {
      // Before the change: the old key is inside its window, the new key is not yet valid.
      expect(r.f.now().getTime()).toBe(NINE);
      expect(await runtime.receive(await craftSigned(r.oldSigner, r.describe(1)))).toMatchObject({
        disposition: "accepted",
        phase: "described",
      });
      expect(await runtime.receive(await craftSigned(r.newSigner, r.describe(2)))).toMatchObject({
        disposition: "rejected",
        reason: "unknown-key",
      });
      // Exactly at the change: the old window has ended (exclusive), the new one has begun.
      r.at(CHANGE);
      expect(await runtime.receive(await craftSigned(r.oldSigner, r.describe(3)))).toMatchObject({
        disposition: "rejected",
        reason: "unknown-key",
      });
      expect(await runtime.receive(await craftSigned(r.newSigner, r.describe(4)))).toMatchObject({
        disposition: "accepted",
        phase: "described",
      });
      // A message the old key signed before the change but delivered after it is refused.
      r.at("2026-11-13T11:59:00.000Z");
      const late = await craftSigned(r.oldSigner, r.describe(5));
      r.at("2026-11-13T12:00:30.000Z");
      expect(await runtime.receive(late)).toMatchObject({
        disposition: "rejected",
        reason: "unknown-key",
      });
      expect(runtime.conversation(r.describe(5).conversation)).toBeUndefined();
    } finally {
      runtime.close();
    }
  });

  it("keeps accepting an entry with no stated lifetime, and fails closed without a time", async () => {
    const r = await rotated();
    const trust = await TrustStore.load(r.store);
    const receiver = required(
      r.store.keys.find((k) => k.validFrom === undefined && k.validUntil === undefined),
    );
    expect(trust.resolver(receiver.role)(receiver.kid)).toEqual(receiver);
    expect(trust.keyValidAt(receiver.kid, "2099-01-01T00:00:00.000Z")).toBe(true);
    // A windowed key resolves only when the caller says when.
    expect(trust.resolver("actor")(r.newKid)).toBeUndefined();
    expect(trust.resolver("actor", undefined, CHANGE)(r.newKid)?.kid).toBe(r.newKid);
    expect(trust.resolver("actor", undefined, CHANGE)(r.oldKid)).toBeUndefined();
    expect(trust.resolver("actor", undefined, "2026-11-13T11:59:59.999Z")(r.oldKid)?.kid).toBe(
      r.oldKid,
    );
    // Sub-millisecond instants are compared exactly.
    expect(trust.keyValidAt(r.oldKid, "2026-11-13T11:59:59.999999Z")).toBe(true);
    expect(trust.keyValidAt(r.newKid, "2026-11-13T11:59:59.999999Z")).toBe(false);
    expect(trust.keyValidAt(r.newKid, "2026-11-13T13:00:00.000+01:00")).toBe(true);
  });

  it("refuses an empty or inverted key window when the store loads", async () => {
    const r = await rotated();
    const flip = (validFrom: string, validUntil: string) => ({
      ...r.store,
      keys: r.store.keys.map((k) => (k.kid === r.newKid ? { ...k, validFrom, validUntil } : k)),
    });
    await expect(TrustStore.load(flip(CHANGE, CHANGE))).rejects.toThrow(/validFrom/);
    await expect(TrustStore.load(flip(END, CHANGE))).rejects.toThrow(/validFrom/);
    await expect(TrustStore.load(flip("13 November", END))).rejects.toThrow();
  });
});

describe("past signatures (ID-5)", () => {
  const schema = z.object({ issuedAt: z.string(), claimType: z.string() }).passthrough();
  async function issuerStore(lost = false) {
    const { key: oldKey } = await generateSigningKey("EdDSA");
    const { key: newKey } = await generateSigningKey("EdDSA");
    const pin = (key: typeof oldKey, validFrom: string, validUntil: string): PinnedKey => ({
      role: "issuer",
      subject: "urn:party:fictional-register",
      kid: key.kid,
      alg: key.alg,
      publicJwk: key.publicJwk,
      validFrom,
      validUntil,
    });
    const trust = await TrustStore.load({
      version: 1,
      owner: "urn:party:receiver",
      keys: [pin(oldKey, START, CHANGE), pin(newKey, CHANGE, END)],
      sourceAuthority: [],
      ...(lost ? { blockedKeys: [{ kid: oldKey.kid, from: CHANGE }] } : {}),
    });
    const receipts = new Map<string, string>();
    const check = async (key: typeof oldKey, issuedAt: string, at: string, recordedAt?: string) => {
      const jws = await signStatement(key, TYP.statement, {
        issuedAt,
        claimType: "fictional.entry",
      });
      if (recordedAt) receipts.set(digestBytes(jws), recordedAt);
      return verifyStatement(jws, {
        trust: trust.withReceipts((digest) => receipts.get(digest)),
        typ: TYP.statement,
        role: "issuer",
        schema,
        limits: DEFAULT_LIMITS,
        verifier: "urn:agent:receiver",
        at,
      });
    };
    return { oldKey, newKey, check };
  }

  it("uses the local receipt and refuses freshly received backdated or forward-dated statements", async () => {
    const s = await issuerStore();
    const earlier = "2026-11-13T11:00:00.000Z";
    const later = "2026-11-20T09:00:00.000Z";
    expect((await s.check(s.oldKey, earlier, later)).error).toBe("unknown-key");
    expect((await s.check(s.oldKey, earlier, later, earlier)).verification.outcome).toBe("valid");
    expect((await s.check(s.oldKey, CHANGE, CHANGE)).error).toBe("unknown-key");
    expect((await s.check(s.newKey, later, earlier)).error).toBe("unknown-key");
    expect((await s.check(s.newKey, CHANGE, later)).verification.outcome).toBe("valid");
    const lost = await issuerStore(true);
    expect((await lost.check(lost.oldKey, earlier, later, earlier)).error).toBe("unknown-key");
  });

  it("uses the local record for historical messages and blocks the own-key fallback", async () => {
    const r = await rotated();
    const receipt = "2026-11-13T11:00:00.000Z";
    r.at(receipt);
    const before = await craftSigned(r.oldSigner, r.describe(1));
    const receivedAt = (digest: string) =>
      digest === digestBytes(before.jws) ? receipt : undefined;
    const trust = await TrustStore.load(r.store);
    expect(await verifyRecordedMessage(before.jws, trust, CHANGE)).toBeUndefined();
    expect(
      (await verifyRecordedMessage(before.jws, trust.withReceipts(receivedAt), CHANGE))?.pinned.kid,
    ).toBe(r.oldKid);
    const own = required(r.store.keys.find(({ kid }) => kid === r.oldKid));
    const lost = await TrustStore.load({
      ...r.store,
      keys: r.store.keys.filter(({ kid }) => kid !== r.oldKid),
      blockedKeys: [{ kid: r.oldKid, from: CHANGE }],
    });
    expect(await verifyRecordedMessage(before.jws, lost, receipt, () => own)).toBeUndefined();
    expect(await verifyRecordedMessage(before.jws, trust, CHANGE, () => own)).toBeUndefined();
  });
});

describe("a lost key is blocked (CORE-K-3)", () => {
  it("verifies nothing new with a blocked key, whatever its dates, and keeps what was admitted", async () => {
    const r = await rotated();
    const first = await r.f.make({ trust: await TrustStore.load(r.store) });
    const admitted = r.describe(1);
    try {
      expect(await first.receive(await craftSigned(r.oldSigner, admitted))).toMatchObject({
        disposition: "accepted",
        phase: "described",
      });
    } finally {
      first.close();
    }
    // The sender reports the old key stolen. The receiver's principal adds a block entry.
    const store = { ...r.store, blockedKeys: [{ kid: r.oldKid, from: CHANGE, note: "stolen" }] };
    const runtime = await r.f.make({ trust: await TrustStore.load(store) });
    try {
      // Still 09:00, inside the old key's window: the block wins over the dates.
      expect(r.f.now().getTime()).toBe(NINE);
      expect(await runtime.receive(await craftSigned(r.oldSigner, r.describe(2)))).toMatchObject({
        disposition: "rejected",
        reason: "unknown-key",
      });
      // What was admitted before the block stays admitted.
      expect(runtime.conversation(admitted.conversation)?.phase).toBe("described");
      r.at(CHANGE);
      expect(await runtime.receive(await craftSigned(r.newSigner, r.describe(3)))).toMatchObject({
        disposition: "accepted",
        phase: "described",
      });
    } finally {
      runtime.close();
    }
    const trust = await TrustStore.load(store);
    expect(trust.keyBlocked(r.oldKid)).toBe(true);
    expect(trust.keyValidAt(r.oldKid, "2026-11-13T09:00:00.000Z")).toBe(false);
    expect(trust.resolverAnyTime("actor")(r.oldKid)).toBeUndefined();
  });

  it("refuses a statement signed with a blocked key even when issued inside its window", async () => {
    const { key: oldKey } = await generateSigningKey("EdDSA");
    const trust = await TrustStore.load({
      version: 1,
      owner: "urn:party:receiver",
      keys: [
        {
          role: "issuer",
          subject: "urn:party:fictional-register",
          kid: oldKey.kid,
          alg: oldKey.alg,
          publicJwk: oldKey.publicJwk,
          validFrom: START,
          validUntil: CHANGE,
        },
      ],
      sourceAuthority: [],
      blockedKeys: [{ kid: oldKey.kid, from: CHANGE, note: "reported stolen" }],
    });
    const jws = await signStatement(oldKey, TYP.statement, {
      issuedAt: "2026-11-13T11:00:00.000Z",
      claimType: "fictional.entry",
    });
    const result = await verifyStatement(jws, {
      trust,
      typ: TYP.statement,
      role: "issuer",
      schema: z.object({}).passthrough(),
      limits: DEFAULT_LIMITS,
      verifier: "urn:agent:receiver",
      at: "2026-11-13T11:30:00.000Z",
    });
    expect(result.verification.outcome).toBe("unknown-key");
    expect(result.payload).toBeUndefined();
  });
});

it.each([
  "compact",
  "document",
] as const)("applies local pins and blocks to the fetched %s key", async (format) => {
  const r = await rotated();
  const fetched = required(r.store.keys.find(({ kid }) => kid === r.oldKid));
  const { validFrom: _from, validUntil: _until, ...key } = fetched;
  const resolve = async () => ({ ok: true as const, key });
  const gates = { webId: { resolve, resolveDeclared: resolve, recipient: async () => undefined } };
  const wire = (id: number) =>
    format === "compact"
      ? craftSigned(r.oldSigner, r.describe(id))
      : writeMessagePacket(MessageNode.toNode(r.describe(id)), {
          suite: "jws",
          key: r.oldSigner.actorKey,
          verificationMethod: `urn:awp:key:${r.oldKid}`,
          created: r.f.now().toISOString(),
        });
  const runtime = await r.f.make({ trust: await TrustStore.load(r.store), gates });
  try {
    expect(await runtime.receive(await wire(11))).toMatchObject({ disposition: "accepted" });
    r.at(CHANGE);
    expect(await runtime.receive(await wire(12))).toMatchObject({ reason: "unknown-key" });
  } finally {
    runtime.close();
  }
  const lost = await TrustStore.load({
    ...r.store,
    keys: r.store.keys.filter(({ kid }) => kid !== r.oldKid),
    blockedKeys: [{ kid: r.oldKid, from: CHANGE }],
  });
  const blocked = await r.f.make({ trust: lost, gates });
  try {
    expect(await blocked.receive(await wire(13))).toMatchObject({ reason: "unknown-key" });
  } finally {
    blocked.close();
  }
});

it.each([
  "compact",
  "document",
] as const)("retries an approved %s hold before discovery and keeps the key scoped", async (format) => {
  const f = await controlsFixture();
  const data = required(f.cast.trust.get(principal.name));
  const key = required(data.keys.find(({ kid }) => kid === f.peer.actorKey.kid));
  const trust = await TrustStore.load({
    ...data,
    keys: data.keys.filter(({ kid }) => kid !== key.kid),
  });
  const lookup = async () => ({ ok: true as const, key });
  const resolve =
    vi.fn<() => Promise<Awaited<ReturnType<typeof lookup>> | { ok: false; reason: "unknown-key" }>>(
      lookup,
    );
  const purpose = "urn:purpose:fictional-catalogue";
  const otherPurpose = "urn:purpose:another";
  const gates = {
    webId: { resolve, resolveDeclared: resolve, recipient: async () => undefined },
    purposes: { [purpose]: [], [otherPurpose]: [] },
    trust: { levels: ["own-list" as const], onUnknown: "ask-principal" as const },
  };
  const make = (limits?: { maxSeenMessages: number }, store = trust) =>
    f.make({
      gates,
      trust: store,
      ...(limits ? { limits } : {}),
      handlers: [
        {
          ...f.handler,
          onInvoke(ctx) {
            const reply = f.onInvoke(ctx);
            return { ...reply, intent: { ...reply.intent, purpose } };
          },
        },
      ],
    });
  const wireFor = (
    id: number,
    over: { purpose?: string; from?: { actor: string; onBehalfOf: string } } = {},
  ) => {
    const original = f.message(id);
    const message = {
      ...original,
      ...(over.from ? { from: over.from } : {}),
      kind: "invoke",
      body: {
        ...original.body,
        basis: { kind: "public" },
        purpose: over.purpose ?? purpose,
      },
    } as const;
    return format === "compact"
      ? craftSigned(f.peer, message)
      : writeMessagePacket(MessageNode.toNode(message), {
          suite: "jws",
          key: f.peer.actorKey,
          verificationMethod: `urn:awp:key:${key.kid}`,
          created: f.now().toISOString(),
        });
  };
  const wire = await wireFor(1);
  // Make the local receipt distinct from the sender's creation and approval times.
  f.advance(1_000);
  let receivedAt = f.now().toISOString();
  const first = await make();
  expect(await first.receive(wire)).toMatchObject({ disposition: "pending-approval" });
  expect(f.onInvoke).not.toHaveBeenCalled();
  const [requestId, hold] = required(Object.entries(first.pendingTrustRequests())[0]);
  first.close();
  const roundTripState = () =>
    f.store.save(stateFromRdf(readNQuads(writeNQuads(stateDataset(f.store.load())))));
  roundTripState();

  f.advance(1_000);
  const expiresAt =
    format === "compact" ? new Date(f.now().getTime() + 5_000).toISOString() : hold.expiresAt;
  const sign = (id: string) =>
    signApproval(f.receiver.ownerKey, {
      type: "OwnerApproval",
      id,
      issuer: principal.party,
      actor: principal.actor,
      actionDigest: hold.digest,
      conversation: hold.message.conversation,
      decision: "approve",
      issuedAt: f.now().toISOString(),
      validUntil:
        format === "compact" ? expiresAt : new Date(Date.parse(expiresAt) + 5_000).toISOString(),
    });
  let approval = await sign("urn:test:owner-approval");
  resolve.mockClear();
  resolve.mockResolvedValue({ ok: false, reason: "unknown-key" });
  const saturated = f.store.load();
  saturated.seen["urn:test:prior-message"] = {
    digest: "sha-256:prior-message",
    expiresAt: hold.expiresAt,
    disposition: "accepted",
    responses: [],
  };
  f.store.save(saturated);
  const full = await make({ maxSeenMessages: 1 });
  try {
    expect(await full.submitTrustDecision(requestId, approval)).toMatchObject({
      disposition: "rejected",
      reason: "capacity",
    });
    if (full.description().recordPolicy) {
      expect(full.pendingTrustRequests()).toEqual({});
      expect(f.store.load().usedApprovals["urn:test:owner-approval"]).toBe(true);
      expect((await full.submitTrustDecision(requestId, approval)).reason).toBe("approval-denied");
    } else {
      expect(full.pendingTrustRequests()[requestId]).toEqual(hold);
      expect(f.store.load().usedApprovals).toEqual({});
    }
    expect(f.store.load().trustPins).toEqual([]);
    expect(resolve).not.toHaveBeenCalled();
    expect(f.onInvoke).not.toHaveBeenCalled();
  } finally {
    full.close();
  }

  if (full.description().recordPolicy) {
    resolve.mockImplementation(lookup);
    const next = await make();
    receivedAt = f.now().toISOString();
    expect((await next.receive(wire)).disposition).toBe("pending-approval");
    expect(next.pendingTrustRequests()[requestId]).toEqual({
      ...hold,
      verifiedKey: { ...key, validFrom: receivedAt },
    });
    approval = await sign("urn:test:fresh-approval");
    next.close();
    resolve.mockClear();
    resolve.mockResolvedValue({ ok: false, reason: "unknown-key" });
  }

  // sst-ans.186: the approval cannot admit a key blocked since the hold, or a changed saved key.
  const held = f.store.load();
  const refusedDecision = async (store: TrustStore) => {
    const runtime = await make(undefined, store);
    try {
      const result = await runtime.submitTrustDecision(requestId, approval);
      expect(f.onInvoke).not.toHaveBeenCalled();
      expect(f.store.load().trustPins).toEqual([]);
      return result;
    } finally {
      runtime.close();
      f.store.save(held);
    }
  };
  const blocked = await TrustStore.load({
    ...data,
    keys: data.keys.filter(({ kid }) => kid !== key.kid),
    blockedKeys: [{ kid: key.kid, from: f.now().toISOString() }],
  });
  // Discovery would still return the blocked key; the local block decides.
  resolve.mockImplementation(lookup);
  expect(await refusedDecision(blocked)).toMatchObject({
    disposition: "rejected",
    reason: "unknown-key",
  });
  resolve.mockClear();
  resolve.mockResolvedValue({ ok: false, reason: "unknown-key" });
  for (const change of [{ subject: "urn:agent:another" }, { kid: "another-key" }]) {
    const state = f.store.load();
    const saved = required(state.trustHolds[requestId]);
    state.trustHolds[requestId] = {
      ...saved,
      verifiedKey: { ...required(saved.verifiedKey), ...change },
    };
    f.store.save(state);
    expect(await refusedDecision(trust)).toMatchObject({
      disposition: "rejected",
      reason: "unknown-key",
    });
  }

  const anchor = await signStatement(f.peer.actorKey, "awp-record-anchor+jws", {
    type: "RecordAnchorReceipt",
    actor: sender.actor,
    party: sender.party,
    subject: principal.actor,
    subjectParty: principal.party,
    seq: 1,
    hash: "sha-256:anchor",
    at: f.now().toISOString(),
  });
  const checkAnchor = (store: TrustStore) =>
    verifyStatement(anchor, {
      trust: store,
      typ: "awp-record-anchor+jws",
      role: "actor",
      schema: anchorReceiptSchema,
      limits: RECORD_LIMITS,
      at: f.now().toISOString(),
      verifier: principal.actor,
    });
  expect((await checkAnchor(await TrustStore.load(data))).verification.outcome).toBe("valid");
  const second = await make();
  try {
    const approved = await second.submitTrustDecision(requestId, approval);
    expect(approved).toMatchObject({ disposition: "accepted" });
    expect(approved.outbound.map(({ kind }) => kind)).toEqual(["deliver"]);
    expect(second.pendingTrustRequests()).toEqual({});
    expect(f.onInvoke).toHaveBeenCalledTimes(1);
    expect(resolve).not.toHaveBeenCalled();
    expect((await checkAnchor(second["trust"])).verification.outcome).toBe("unknown-key");
    expect(f.store.load().trustPins).toMatchObject([
      {
        kid: key.kid,
        party: sender.party,
        purpose,
        expiresAt,
        verifiedKey: { ...key, validFrom: receivedAt },
      },
    ]);
    expect(await second.receive(await wireFor(4))).toMatchObject({
      disposition: "rejected",
      reason: "unknown-key",
    });
  } finally {
    second.close();
  }

  roundTripState();
  resolve.mockImplementation(lookup);
  const third = await make();
  try {
    expect(await third.receive(wire)).toMatchObject({ disposition: "duplicate" });
    expect(await third.submitTrustDecision(requestId, approval)).toMatchObject({
      disposition: "rejected",
      reason: "approval-denied",
    });
    expect(Object.keys(f.store.load().usedApprovals)).toHaveLength(
      third.description().recordPolicy ? 2 : 1,
    );
    expect(third.pendingTrustRequests()).toEqual({});
    expect(f.onInvoke).toHaveBeenCalledTimes(1);
    expect(await third.receive(await wireFor(2))).toMatchObject({
      disposition: "accepted",
      outbound: [{ kind: "deliver" }],
    });
    expect(f.onInvoke).toHaveBeenCalledTimes(2);
    // The approval covers this key for this party and purpose only (sst-ans.186).
    expect(await third.receive(await wireFor(5, { purpose: otherPurpose }))).toMatchObject({
      disposition: "pending-approval",
      reason: "source-unknown",
    });
    for (const from of [
      { actor: sender.actor, onBehalfOf: "urn:party:another" },
      { actor: "urn:agent:another", onBehalfOf: sender.party },
    ])
      expect(
        (await third.receive(await wireFor(from.actor === sender.actor ? 6 : 7, { from })))
          .disposition,
      ).not.toBe("accepted");
    expect(f.onInvoke).toHaveBeenCalledTimes(2);
    f.advance(Date.parse(expiresAt) - f.now().getTime());
    expect(await third.receive(await wireFor(3))).toMatchObject({
      disposition: "pending-approval",
      reason: "source-unknown",
    });
    expect(f.onInvoke).toHaveBeenCalledTimes(2);
    expect((await checkAnchor(third["trust"])).verification.outcome).toBe("unknown-key");
  } finally {
    third.close();
  }
});

it("routes to current pinned actor keys and excludes blocked endpoints", async () => {
  const r = await rotated();
  const keys = r.store.keys.map((key) =>
    key.kid === r.oldKid
      ? { ...key, endpoints: ["https://old.example/agent"] }
      : key.kid === r.newKid
        ? { ...key, endpoints: ["https://new.example/agent"] }
        : key,
  );
  const trust = await TrustStore.load({ ...r.store, keys });
  const runtime = await r.f.make({ trust });
  try {
    expect(runtime.outboundVerifier().endpointsFor(sender.actor)).toEqual([
      "https://old.example/agent",
    ]);
    r.at(CHANGE);
    expect(runtime.outboundVerifier().endpointsFor(sender.actor)).toEqual([
      "https://new.example/agent",
    ]);
  } finally {
    runtime.close();
  }
  const blockedTrust = await TrustStore.load({
    ...r.store,
    keys,
    blockedKeys: [{ kid: r.newKid, from: END }],
  });
  const blocked = await r.f.make({ trust: blockedTrust });
  try {
    expect(blocked.outboundVerifier().endpointsFor(sender.actor)).toEqual([]);
    expect(blocked.isPinnedActor(sender.actor)).toBe(false);
  } finally {
    blocked.close();
  }
});

it("retains first receipt of the same message across a reload", async () => {
  const r = await rotated();
  r.at("2026-11-13T11:59:00.000Z");
  const before = await craftSigned(r.oldSigner, r.describe(21));
  const trust = await TrustStore.load(r.store);
  const first = await r.f.make({ trust });
  try {
    expect(await first.receive(before)).toMatchObject({ disposition: "accepted" });
  } finally {
    first.close();
  }
  r.at(CHANGE);
  const second = await r.f.make({ trust });
  try {
    expect(await second.receive(before)).toMatchObject({ disposition: "duplicate" });
    expect(await second.receive(await craftSigned(r.oldSigner, r.describe(22)))).toMatchObject({
      disposition: "rejected",
      reason: "unknown-key",
    });
  } finally {
    second.close();
  }
});
