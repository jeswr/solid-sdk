// AUTHORED-BY Claude Opus 5.5 (Brief 60-38)
/**
 * ID-4, ID-5 and CORE-K-3: a party's key changes by a second pinned entry whose `validFrom`
 * is the old entry's `validUntil` (start inclusive, end exclusive). A message is judged at
 * receipt, so the old key verifies no message received from the change on. A statement is
 * judged at its signed issuance instant. A key reported lost is blocked and verifies nothing
 * new, whatever its dates say. Everything here is fictional.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import type { Message } from "../src/core/types.js";
import { generateSigningKey } from "../src/mechanisms/jws.js";
import { signStatement, TYP, verifyStatement } from "../src/mechanisms/statements.js";
import { type PinnedKey, TrustStore, type TrustStoreData } from "../src/mechanisms/trust.js";
import { craftSigned } from "../src/scenarios/common.js";
import { verifyRecordedMessage } from "../src/wire/recorded-message.js";
import { controlsFixture, required, sender } from "./helpers/runtime-controls.js";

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
    const check = (key: typeof oldKey, issuedAt: string, at: string) =>
      signStatement(key, TYP.statement, { issuedAt, claimType: "fictional.entry" }).then((jws) =>
        verifyStatement(jws, {
          trust,
          typ: TYP.statement,
          role: "issuer",
          schema,
          limits: DEFAULT_LIMITS,
          verifier: "urn:agent:receiver",
          at,
        }),
      );
    return { oldKey, newKey, check };
  }

  it("admits an old-key statement only when its signed issuance falls inside the old window", async () => {
    const s = await issuerStore();
    const later = "2026-11-20T09:00:00.000Z";
    expect((await s.check(s.oldKey, "2026-11-13T11:00:00.000Z", later)).verification.outcome).toBe(
      "valid",
    );
    // Issued exactly at the change, or after it: the old key was no longer valid.
    for (const issuedAt of [CHANGE, "2026-11-14T09:00:00.000Z"]) {
      const result = await s.check(s.oldKey, issuedAt, later);
      expect(result.verification.outcome).toBe("unknown-key");
      expect(result.error).toBe("unknown-key");
      expect(result.payload).toBeUndefined();
    }
    // The new key signs from the change instant on, and not before.
    expect((await s.check(s.newKey, CHANGE, later)).verification.outcome).toBe("valid");
    expect((await s.check(s.newKey, "2026-11-13T11:00:00.000Z", later)).verification.outcome).toBe(
      "unknown-key",
    );
  });

  it("verifies a recorded message at the instant it was created", async () => {
    const r = await rotated();
    const trust = await TrustStore.load(r.store);
    r.at("2026-11-13T11:00:00.000Z");
    const before = await craftSigned(r.oldSigner, r.describe(1));
    r.at("2026-11-14T09:00:00.000Z");
    const after = await craftSigned(r.oldSigner, r.describe(2));
    expect((await verifyRecordedMessage(before.jws, trust))?.pinned.kid).toBe(r.oldKid);
    expect(await verifyRecordedMessage(after.jws, trust)).toBeUndefined();
    const lost = await TrustStore.load({
      ...r.store,
      blockedKeys: [{ kid: r.oldKid, from: CHANGE }],
    });
    expect(await verifyRecordedMessage(before.jws, lost)).toBeUndefined();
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
