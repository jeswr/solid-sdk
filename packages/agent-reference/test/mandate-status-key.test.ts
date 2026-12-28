// AUTHORED-BY Claude Opus 5.6
/** The status key of `mandate-signed` 0.2: it signs status answers for its mandate, only. */
import { beforeAll, describe, expect, it } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import { generateSigningKey, type SigningKey } from "../src/mechanisms/jws.js";
import {
  loadMandate,
  type OwnerMandate,
  signApproval,
  signMandate,
} from "../src/mechanisms/mandate.js";
import {
  type MandateStatusAnswer,
  MandateStatusAnswers,
  signMandateStatus,
} from "../src/mechanisms/mandate-status-answer.js";
import { signPrincipalInstruction, signStatement, TYP } from "../src/mechanisms/statements.js";
import { statusKeySchema } from "../src/mechanisms/status-key.js";
import { type PinnedKey, TrustStore, type TrustStoreData } from "../src/mechanisms/trust.js";
import { testKey } from "../src/reference/keys.js";
import { statusFixture, type Who } from "./helpers/mandate-status.js";
import { required } from "./helpers/runtime-controls.js";

type StatusKey = NonNullable<OwnerMandate["statusKey"]>;
const jwkOf = (key: SigningKey) => key.publicJwk as StatusKey;

const sam = "https://sam.example/#me";
const agent = "https://sam.example/#agent";
const start = Date.parse("2026-11-13T09:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

let samKey: SigningKey;
let service: SigningKey;
let stranger: SigningKey;
let agentKey: SigningKey;
beforeAll(async () => {
  [samKey, service, stranger, agentKey] = (await Promise.all(
    ["key-sam", "key-service", "key-stranger", "key-agent"].map((name) => testKey(name)),
  )) as [SigningKey, SigningKey, SigningKey, SigningKey];
});

const pin = (
  key: SigningKey,
  subject: string,
  role: PinnedKey["role"] = "party",
  over: Partial<PinnedKey> = {},
): PinnedKey => ({ kid: key.kid, publicJwk: key.publicJwk, alg: key.alg, subject, role, ...over });

const mandateOf = (over: Partial<OwnerMandate> = {}): OwnerMandate => ({
  type: "OwnerMandate",
  id: "urn:mandate:sam",
  version: 1,
  issuer: sam,
  subject: agent,
  actorKid: agentKey.kid,
  statusPlace: "https://status.example/sam",
  statusKey: jwkOf(service),
  validFrom: iso(start - 60_000),
  validUntil: iso(start + 3600_000),
  autonomous: { id: "urn:policy:autonomous", permissions: [] },
  withApproval: { id: "urn:policy:with-approval", permissions: [] },
  ...over,
});

/** A checker that reads one mandate, and what was asked of it. */
async function checking(
  over: {
    mandate?: Record<string, unknown>;
    kids?: string[];
    trust?: Partial<TrustStoreData>;
    keys?: PinnedKey[];
  } = {},
) {
  const mandate = { ...mandateOf(), ...over.mandate } as OwnerMandate;
  const withdrawn = new Set<string>();
  const asked: string[] = [];
  const records: { type: string; [k: string]: unknown }[] = [];
  let published: string | undefined;
  const answers = new MandateStatusAnswers({
    resolver: {
      resolve: async (id) => {
        asked.push(id);
        return published;
      },
    },
    trust: await TrustStore.load({
      version: 1,
      owner: "https://north-bank.example/#org",
      keys: [pin(samKey, sam), ...(over.keys ?? [])],
      sourceAuthority: [],
      ...over.trust,
    }),
    limits: DEFAULT_LIMITS,
    verifier: "https://north-bank.example/#agent",
    now: () => iso(start),
    record: (record) => records.push(record as never),
    withdrawn: {
      has: (digest) => withdrawn.has(digest),
      full: () => false,
      add: (digest) => void withdrawn.add(digest),
    },
  });
  const shown = {
    mandate: await signMandate(samKey, mandate),
    party: sam,
    actor: agent,
    kids: over.kids ?? [agentKey.kid],
  };
  const answer = (by: SigningKey, change: Partial<MandateStatusAnswer> = {}) =>
    signMandateStatus(by, {
      type: "MandateStatusAnswer",
      issuer: sam,
      mandate: digestOf(mandate),
      withdrawn: false,
      madeAt: iso(start),
      validUntil: iso(start + 60_000),
      ...change,
    });
  return {
    mandate,
    asked,
    records,
    withdrawn,
    answer,
    check: async (by: SigningKey, change?: Partial<MandateStatusAnswer>) => {
      published = await answer(by, change);
      return answers.check(shown, iso(start));
    },
    handOver: async (by: SigningKey, change?: Partial<MandateStatusAnswer>) => {
      const withdrawal = await answers.withdrawal(shown, await answer(by, change));
      if (withdrawal) answers.accept(withdrawal);
      return withdrawal !== undefined;
    },
    raw: async (jws: string) => {
      published = jws;
      return answers.check(shown, iso(start));
    },
  };
}
const unknown = { ok: false, reason: "lookup-failed" };
const refused = { ok: false, reason: "representation-invalid" };
const gone = { ok: false, reason: "mandate-withdrawn" };

describe("who may sign a status answer", () => {
  it("the key the mandate names, or the key that signed the mandate", async () => {
    for (const by of [service, samKey]) {
      const f = await checking();
      expect(await f.check(by)).toMatchObject({ ok: true });
      // The issuer stays the principal, so the record names the key that did sign.
      expect(f.records.find((r) => r.type === "verification")).toMatchObject({
        outcome: "valid",
        verificationMaterial: by.kid,
        attributedTo:
          by === samKey ? sam : `urn:ietf:params:oauth:jwk-thumbprint:sha-256:${service.kid}`,
      });
    }
  });

  it("nobody else, also when the checker has pinned their key", async () => {
    const pinned = [pin(stranger, sam), pin(agentKey, agent, "actor")];
    for (const keys of [[], pinned]) {
      const f = await checking({ keys });
      expect(await f.check(stranger)).toEqual(unknown);
      expect(await f.check(agentKey)).toEqual(unknown);
      expect(await f.check(stranger, { withdrawn: true })).toEqual(unknown);
      expect(await f.handOver(stranger, { withdrawn: true })).toBe(false);
      expect(f.withdrawn.size).toBe(0);
    }
  });

  it("not a key that the mandate does not name, whatever the answer says about itself", async () => {
    const f = await checking({ mandate: { statusKey: undefined } });
    expect(await f.check(service)).toEqual(unknown);
    expect(await f.check(service, { withdrawn: true })).toEqual(unknown);
    expect(await f.check(samKey)).toMatchObject({ ok: true });
    // A header may carry a key; it is refused, not used.
    const { SignJWT } = await import("jose");
    const inHeader = await new SignJWT({
      type: "MandateStatusAnswer",
      issuer: sam,
      mandate: digestOf(f.mandate),
      withdrawn: false,
      madeAt: iso(start),
      validUntil: iso(start + 60_000),
    })
      .setProtectedHeader({
        alg: service.alg,
        typ: "awp-mandate-status+jws",
        kid: service.kid,
        jwk: service.publicJwk,
      })
      .sign(service.privateKey);
    expect(await f.raw(inHeader)).toEqual(unknown);
  });

  it("not the key another mandate of the same principal names", async () => {
    const f = await checking({ mandate: { statusKey: jwkOf(stranger) } });
    expect(await f.check(service)).toEqual(unknown);
    expect(await f.check(stranger)).toMatchObject({ ok: true });
  });

  it("not a status key this checker was told is lost, or knows only for an earlier time", async () => {
    for (const over of [
      { trust: { blockedKeys: [{ kid: service.kid, from: iso(start - 1000) }] } },
      {
        keys: [
          pin(service, "https://service.example/#org", "party", { validUntil: iso(start - 1000) }),
        ],
      },
    ]) {
      const f = await checking(over);
      expect(await f.check(service)).toEqual(unknown);
      expect(await f.check(samKey)).toMatchObject({ ok: true });
    }
  });

  it("the same rules on time, digest and issuer hold for the status key", async () => {
    for (const change of [
      { madeAt: iso(start - 1) },
      { madeAt: iso(start + 1000) },
      { validUntil: iso(start) },
      { mandate: digestOf("another") },
      { issuer: "https://service.example/#org" },
    ])
      expect(await (await checking()).check(service, change)).toEqual(unknown);
  });
});

describe("a withdrawal", () => {
  it("by either key stands, whatever the other key says afterwards", async () => {
    for (const [by, other] of [
      [service, samKey],
      [samKey, service],
    ] as const) {
      for (const direct of [true, false]) {
        const f = await checking();
        if (direct) expect(await f.handOver(by, { withdrawn: true })).toBe(true);
        else expect(await f.check(by, { withdrawn: true })).toEqual(gone);
        expect(await f.check(other)).toEqual(gone);
        expect(await f.check(by)).toEqual(gone);
        expect([...f.withdrawn]).toEqual([digestOf(f.mandate)]);
      }
    }
  });
});

describe("a status key that is the agent's own", () => {
  it("makes the mandate invalid, and nobody is asked", async () => {
    const own = { statusKey: jwkOf(agentKey) };
    const other = { statusKey: jwkOf(stranger) };
    for (const over of [
      { mandate: own },
      // Another key that the agent is seen to use, or that is pinned for it, even a lapsed one.
      { mandate: other, kids: [agentKey.kid, stranger.kid] },
      { mandate: other, keys: [pin(stranger, agent, "actor")] },
      {
        mandate: other,
        keys: [pin(stranger, agent, "actor", { validUntil: iso(start - 1000) })],
      },
      {
        mandate: other,
        trust: {
          recordKeys: [
            {
              identity: agent,
              key: { kid: stranger.kid, alg: stranger.alg, publicJwk: stranger.publicJwk },
              delegation: "none",
            },
          ],
        },
      },
    ]) {
      const f = await checking(over);
      expect(await f.check(samKey)).toEqual(refused);
      expect(await f.handOver(samKey, { withdrawn: true })).toBe(false);
      expect(f.asked).toEqual([]);
    }
  });
});

it("is refused at load as well when it is the key the mandate itself names for the agent", async () => {
  const load = async (statusKey: SigningKey) =>
    loadMandate(await signMandate(samKey, mandateOf({ statusKey: jwkOf(statusKey) })), {
      trust: await TrustStore.load({
        version: 1,
        owner: sam,
        keys: [pin(samKey, sam)],
        sourceAuthority: [],
      }),
      actor: agent,
      limits: DEFAULT_LIMITS,
      at: iso(start),
      status: { kids: ["another-key-of-the-agent"] },
    });
  expect(await load(service)).toMatchObject({ ok: true });
  expect(await load(agentKey)).toMatchObject({
    ok: false,
    reason: expect.stringMatching(/^representation-invalid/),
  });
});

describe("the form of a status key", () => {
  it("is a public Ed25519 or P-256 key and nothing more", async () => {
    const okp = jwkOf(service) as Record<string, unknown>;
    const ec = (await generateSigningKey("ES256")).key.publicJwk as Record<string, unknown>;
    expect(statusKeySchema.safeParse(okp).success).toBe(true);
    expect(statusKeySchema.safeParse(ec).success).toBe(true);
    const wrong: Record<string, unknown>[] = [
      { ...okp, d: "A".repeat(43) },
      { ...okp, kid: service.kid },
      { ...okp, alg: "EdDSA" },
      { ...okp, y: okp.x },
      { ...okp, crv: "Ed448" },
      { ...okp, crv: "X25519" },
      { ...okp, x: `${okp.x}A` },
      { ...okp, x: "" },
      { ...okp, x: `${"A".repeat(42)}B` },
      { ...ec, y: undefined },
      { ...ec, crv: "secp256k1" },
      { kty: "oct", k: "c2VjcmV0" },
      { kty: "RSA", n: "AQAB", e: "AQAB" },
      {},
    ];
    for (const statusKey of wrong) {
      expect(statusKeySchema.safeParse(statusKey).success, JSON.stringify(statusKey)).toBe(false);
      const f = await checking({ mandate: { statusKey } });
      expect(await f.check(samKey)).toEqual(refused);
    }
  });

  it("verifies with a P-256 key too", async () => {
    const { key: p256 } = await generateSigningKey("ES256");
    const f = await checking({ mandate: { statusKey: jwkOf(p256) } });
    expect(await f.check(p256)).toMatchObject({ ok: true });
    expect(await f.check(service)).toEqual(unknown);
  });
});

type F = Awaited<ReturnType<typeof statusFixture>>;
const kinds = (r: { outbound: readonly { message: { kind: string } }[] }) =>
  r.outbound.map((o) => o.message.kind);
/** Both mandates name a key that an independent service holds, and the service answers. */
async function served(opts: Parameters<typeof statusFixture>[0] = {}) {
  const f = await statusFixture({
    statusKeys: { sam: jwkOf(service), bank: jwkOf(service) },
    ...opts,
  });
  for (const who of ["sam", "bank"] as const) f.places[who] = () => f.answer(who, {}, service);
  return f;
}
const withdrawnBy = (f: F, who: Who, key: SigningKey) => {
  f.places[who] = () => f.answer(who, { withdrawn: true }, key);
};

describe("agents whose mandates name a status key", () => {
  it("act on the service's answers, without the principal's key", async () => {
    const f = await served({ performs: () => {} });
    const [one, two] = [await f.make("sam"), await f.make("bank")];
    const done = await two.receive(f.first(await f.propose(one)).wire);
    expect(kinds(done)).toEqual(["accept", "deliver"]);
    for (const { wire } of done.outbound) await one.receive(wire);
    expect(f.seen).toEqual(["proposal", "delivery"]);
    const said = f.trace.events().map((e) => e.caption ?? "");
    expect(said.some((text) => /answer signed by/.test(text))).toBe(false);
  });

  it("stop when the service withdraws, and stay stopped when the principal's key disagrees", async () => {
    const f = await served();
    const [one, two] = [await f.make("sam"), await f.make("bank")];
    const [first, second] = [await f.propose(one), await f.propose(one)];
    withdrawnBy(f, "sam", service);
    expect((await two.receive(f.first(first).wire)).reason).toBe("mandate-withdrawn");
    f.places.sam = () => f.answer("sam");
    expect((await two.receive(f.first(second).wire)).reason).toBe("mandate-withdrawn");
    expect(kinds(await f.propose(one))).toEqual(["propose"]);
    withdrawnBy(f, "sam", service);
    expect(kinds(await f.propose(one))).toEqual([]);
    expect(one.mandateStatus().revoked).toBe(true);
  });

  it("obey a withdrawal the service hands over directly, for good", async () => {
    const f = await served();
    const one = await f.make("sam");
    expect(
      await one.submitMandateWithdrawal(await f.answer("sam", { withdrawn: true }, stranger)),
    ).toBe(false);
    expect(
      await one.submitMandateWithdrawal(await f.answer("sam", { withdrawn: true }, service)),
    ).toBe(true);
    f.places.sam = () => f.answer("sam");
    for (const runtime of [one, await f.make("sam")])
      expect(kinds(await f.propose(runtime))).toEqual([]);
  });

  it("take no other statement signed with the status key", async () => {
    const f = await served({ held: true });
    const [one, two] = [await f.make("sam"), await f.make("bank")];
    const { mandate, rep } = f.mandates.bank;

    // A wider mandate, loaded by the agent itself.
    const wider = await signMandate(service, { ...mandate, version: 2 });
    expect(await two.reloadMandate(wider)).toMatchObject({ ok: false });

    // An approval of the action that waits for the bank.
    const held = await two.receive(f.first(await f.propose(one)).wire);
    const { actionDigest } = required(held.pendingApproval);
    const approval = {
      type: "OwnerApproval" as const,
      id: "urn:approval:service",
      issuer: f.people.bank.party,
      actor: f.people.bank.actor,
      actionDigest,
      decision: "approve" as const,
      conversation: required(held.conversation),
      issuedAt: f.now().toISOString(),
      validUntil: iso(f.now().getTime() + 60_000),
    };
    expect(await two.submitApproval(await signApproval(service, approval))).toMatchObject({
      disposition: "rejected",
      outbound: [],
    });

    // A stop.
    const stop = await signPrincipalInstruction(service, {
      type: "PrincipalInstruction",
      action: "stop",
      sequence: 1,
      issuer: f.people.bank.party,
      actor: f.people.bank.actor,
      issuedAt: f.now().toISOString(),
      validUntil: iso(f.now().getTime() + 60_000),
    });
    await two.stop(stop).catch(() => undefined);
    expect(two.pendingApprovals()).toHaveLength(1);

    // A representation, and a mandate inside one that the principal did sign.
    const payload = JSON.parse(Buffer.from(required(rep.split(".")[1]), "base64url").toString());
    for (const forged of [
      await signStatement(service, TYP.representation, {
        ...payload,
        party: f.people.sam.party,
        actor: f.people.sam.actor,
        actorKid: f.cast.get("sam").actorKey.kid,
        mandate: f.mandates.sam.jws,
      }),
      await signStatement(f.cast.get("sam").ownerKey, TYP.representation, {
        ...payload,
        party: f.people.sam.party,
        actor: f.people.sam.actor,
        actorKid: f.cast.get("sam").actorKey.kid,
        mandate: await signMandate(service, f.mandates.sam.mandate),
      }),
    ]) {
      const other = await f.make("sam", { representationJws: forged });
      expect((await two.receive(f.first(await f.propose(other)).wire)).reason).toBe(
        "representation-invalid",
      );
    }

    // A message sent as the agent.
    const posing = await f.make("sam", { actorKeys: [service] });
    const posed = await f.propose(posing);
    for (const { wire } of posed.outbound)
      expect(await two.receive(wire)).toMatchObject({ disposition: "rejected" });

    // The bank's own approval still releases what was held.
    expect(
      kinds(
        await two.submitApproval(
          await f.cast.approval("bank", actionDigest, required(held.conversation)),
        ),
      ),
    ).toEqual(["accept"]);
  });

  it("do nothing under a mandate whose status key is the agent's own", async () => {
    const f = await statusFixture({ statusKeys: { sam: "own" } });
    const one = await f.make("sam");
    expect(one.mandateStatus()).toMatchObject({
      failure: expect.stringMatching(/^representation-invalid/),
    });
    const tried = await f.propose(one);
    expect(kinds(tried)).toEqual([]);
    expect(f.verdicts("sam", "mandate").at(-1)).toBe("fail: representation-invalid");
    // Nor can it be installed later.
    const next = await signMandate(f.cast.get("sam").ownerKey, {
      ...f.mandates.sam.mandate,
      version: 2,
    });
    expect(await one.reloadMandate(next)).toMatchObject({
      ok: false,
      reason: expect.stringMatching(/^representation-invalid/),
    });
    // A receiver refuses it as well, from a sender that does not look.
    const lax = await f.make("sam", {
      gates: { mandateStatusAnswers: undefined },
      mandateJws: f.v01.sam,
    });
    const two = await f.make("bank");
    expect((await two.receive(f.first(await f.propose(lax)).wire)).reason).toBe(
      "representation-invalid",
    );
    expect(f.asked.bank).toEqual([]);
    expect(f.seen).toEqual([]);
  });

  it("are refused by an agent of version 0.1, as an unknown member is", async () => {
    const f = await served({ withoutPlace: ["sam", "bank"], optIn: false });
    const one = await f.make("sam");
    expect(one.mandateStatus().failure).toBe("mandate not verified (malformed)");
    expect(kinds(await f.propose(one))).toEqual([]);
  });
});
