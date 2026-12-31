// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6.2 Sol
/** Which mandate a later message rests on, and withdrawals that a peer's principal hands over. */
import { describe, expect, it } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { actionDigest, type OwnerMandate, signMandate } from "../src/mechanisms/mandate.js";
import { signStatement, TYP } from "../src/mechanisms/statements.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { PILOT_PROFILE } from "../src/profile/vocabulary.js";
import { testKey } from "../src/reference/keys.js";
import type { AgentRuntime, AgentRuntimeOptions } from "../src/runtime/agent.js";
import type { MandateStatusGate } from "../src/runtime/mandate-status-gate.js";
import { craftSigned } from "../src/scenarios/common.js";
import { APPLY, ASK, statusFixture, type Who } from "./helpers/mandate-status.js";
import { required } from "./helpers/runtime-controls.js";

type F = Awaited<ReturnType<typeof statusFixture>>;
type Extra = Partial<AgentRuntimeOptions>;
type Sent = { outbound: readonly { wire: unknown; message: { kind: string } }[] };
const kinds = (r: Sent) => r.outbound.map((o) => o.message.kind);
const NOTICE = "urn:op:general-notice";
const OLD: Extra = { gates: { mandateStatusAnswers: undefined } };
const payload = (jws: string) =>
  JSON.parse(Buffer.from(required(jws.split(".")[1]), "base64url").toString());

/** A second mandate from the same principal for the same agent, shown for these operations. */
async function second(f: F, who: Who, operations: readonly string[], id = "second", increment = 1) {
  const { ownerKey } = f.cast.get(who);
  const { autonomous, ...rest } = structuredClone(f.mandates[who].mandate);
  const mandate = {
    ...rest,
    id: `urn:mandate:${id}-${who}`,
    version: rest.version + increment,
    statusPlace: `https://${who}.example/${id}`,
    autonomous: {
      ...autonomous,
      permissions: (autonomous.permissions ?? []).filter((p) =>
        operations.includes(String(p.target)),
      ),
    },
  } as OwnerMandate;
  const jws = await signMandate(ownerKey, mandate);
  const rep = await signStatement(ownerKey, TYP.representation, {
    ...payload(f.mandates[who].rep),
    id: `urn:representation:${id}-${who}`,
    operations,
    mandate: jws,
  });
  return { mandate, jws, rep, digest: digestOf(mandate) };
}
/** Each mandate of `who` is answered for on its own: the one shown second, and the first. */
const answerFor = (f: F, who: Who, second: string, withdrawn: readonly ("first" | "second")[]) => {
  f.places[who] = (_, place) =>
    place.endsWith("/second")
      ? f.answer(who, { mandate: second, withdrawn: withdrawn.includes("second") })
      : f.answer(who, { withdrawn: withdrawn.includes("first") });
};
async function agreed(f: F, samExtra: Extra = {}) {
  const [sam, bank] = [await f.make("sam", samExtra), await f.make("bank")];
  const accepted = await bank.receive(f.first(await f.propose(sam)).wire);
  await sam.receive(f.first(accepted).wire);
  return { sam, bank, conversation: required(accepted.conversation) };
}
const askUnder = (r: AgentRuntime, conversation: string) =>
  r.invokeUnderAgreement({
    conversation,
    operation: ASK,
    input: {},
    purpose: "urn:purpose:application",
  });
const domainOf = (r: AgentRuntime) =>
  (r as unknown as { state: { domain: Record<string, unknown> } }).state.domain;
const keptBy = (r: AgentRuntime, conversation: string) => {
  const { statusAnswers } = r as unknown as { statusAnswers: MandateStatusGate };
  return digestOf(payload(required(statusAnswers.kept(conversation)?.mandate)));
};

describe("another mandate shown later in a conversation", () => {
  it.each([
    ["withdrawn", "refuse", "refused"],
    ["unreachable", "indeterminate", "indeterminate"],
  ] as const)("answers an acceptance with %s status without forming an agreement", async (status, reply, phase) => {
    const f = await statusFixture();
    const [sam, bank] = [await f.make("sam"), await f.make("bank")];
    const proposed = f.first(await f.propose(sam));
    const accepted = await bank.receive(proposed.wire);
    f.places.bank = () =>
      status === "withdrawn" ? f.answer("bank", { withdrawn: true }) : Promise.resolve(undefined);
    const r = await sam.receive(f.first(accepted).wire);
    expect([kinds(r), r.phase]).toEqual([[reply], phase]);
    expect(sam.agreements()).toEqual([]);
    expect(sam.conversation(required(accepted.conversation))?.agreement).toBeUndefined();
  });

  it("checks the recorded scope before asking for status after a restart", async () => {
    const f = await statusFixture();
    const limited = await second(f, "sam", [APPLY.id]);
    const sam = await f.make("sam", { representationJws: limited.rep });
    const bank = await f.make("bank");
    answerFor(f, "sam", limited.digest, []);
    const accepted = await bank.receive(f.first(await f.propose(sam)).wire);
    await sam.receive(f.first(accepted).wire);
    const conversation = required(accepted.conversation);
    const sender = await f.make("sam", { representationJws: undefined });
    const asked = await askUnder(sender, conversation);
    bank.close();
    const reopened = await f.make("bank");
    const before = f.asked.bank.length;
    const r = await reopened.receive(f.first(asked).wire);
    expect([kinds(r), r.reason]).toEqual([["refuse"], "representation-out-of-scope"]);
    expect(f.asked.bank.slice(before)).toEqual([]);
    expect(f.seen).toEqual(["proposal"]);
  });

  it("asks about the latest accepted presentation, even if the saved copy is older", async () => {
    const f = await statusFixture();
    const { bank, conversation } = await agreed(f);
    const next = await second(f, "sam", [APPLY.id, ASK.id]);
    answerFor(f, "sam", next.digest, []);
    const sam = await f.make("sam", { representationJws: next.rep });
    const key = `_peerMandate:${conversation}`;
    const original = structuredClone(domainOf(bank)[key]);
    expect(kinds(await bank.receive(f.first(await askUnder(sam, conversation)).wire))).toEqual([
      "deliver",
    ]);
    domainOf(bank)[key] = original;
    const sender = await f.make("sam", { representationJws: undefined });
    const asked = await askUnder(sender, conversation);
    answerFor(f, "sam", next.digest, ["second"]);
    const before = f.asked.bank.length;
    const r = await bank.receive(f.first(asked).wire);
    expect([kinds(r), r.reason]).toEqual([["refuse"], "mandate-withdrawn"]);
    expect(f.asked.bank.slice(before)).toEqual(["https://sam.example/second"]);
    expect(f.verdicts("bank", "authority").at(-1)).toBe("fail: mandate-withdrawn");
  });

  it.each([
    ["neither the request nor the agreement", [NOTICE]],
    ["the request and not the agreement", [ASK.id]],
    ["the agreement and not the request", [APPLY.id]],
  ])("does not stand in for a withdrawn one when it covers %s", async (_, operations) => {
    for (const askNeedsRepresentation of [false, true]) {
      const f = await statusFixture({ askNeedsRepresentation });
      const { bank, conversation } = await agreed(f);
      const other = await second(f, "sam", operations);
      const sam = await f.make("sam", { representationJws: other.rep });
      const asked = await askUnder(sam, conversation);
      f.advance(1);
      answerFor(f, "sam", other.digest, ["first"]);
      const r = await bank.receive(f.first(asked).wire);
      if (!askNeedsRepresentation)
        expect([kinds(r), r.reason]).toEqual([["refuse"], "mandate-withdrawn"]);
      // An operation that needs the statement itself does nothing without one that covers it.
      else expect([kinds(r), r.phase]).toEqual([["refuse"], "refused"]);
      expect(f.seen).toEqual(["proposal"]);
      // Nor is it kept, so the bank's own later messages rest on the withdrawn one too.
      expect(keptBy(bank, conversation)).toBe(digestOf(f.mandates.sam.mandate));
    }
  });

  it("leaves the decision to the earlier one, which can still pass", async () => {
    const f = await statusFixture();
    const { bank, conversation } = await agreed(f);
    const other = await second(f, "sam", [NOTICE]);
    const sam = await f.make("sam", { representationJws: other.rep });
    expect(kinds(await bank.receive(f.first(await askUnder(sam, conversation)).wire))).toEqual([
      "deliver",
    ]);
    expect(keptBy(bank, conversation)).toBe(digestOf(f.mandates.sam.mandate));
    expect(f.asked.bank).not.toContain("https://sam.example/second");
  });

  it("does not stand in for a withdrawn one behind a delivery", async () => {
    const f = await statusFixture();
    const { sam, conversation } = await agreed(f);
    const asked = await askUnder(sam, conversation);
    const other = await second(f, "bank", [NOTICE]);
    // An older bank sends what it is given, so the statement reaches Sam's agent as it is.
    const bank = await f.make("bank", { representationJws: other.rep });
    const delivered = await bank.receive(f.first(asked).wire);
    expect(kinds(delivered)).toEqual(["deliver"]);
    f.advance(1);
    answerFor(f, "bank", other.digest, ["first"]);
    expect((await sam.receive(f.first(delivered).wire)).reason).toBe("mandate-withdrawn");
    expect(f.seen).not.toContain("answer");
  });

  it("takes over when it covers both, also after the first was withdrawn", async () => {
    const f = await statusFixture();
    const { bank, conversation } = await agreed(f);
    const next = await second(f, "sam", [APPLY.id, ASK.id]);
    const sam = await f.make("sam", { mandateJws: next.jws, representationJws: next.rep });
    answerFor(f, "sam", next.digest, ["first"]);
    f.advance(1);
    const asked = await askUnder(sam, conversation);
    expect(kinds(await bank.receive(f.first(asked).wire))).toEqual(["deliver"]);
    expect(keptBy(bank, conversation)).toBe(next.digest);
    expect(kinds(await askUnder(bank, conversation))).toEqual(["invoke"]);
    const again = await askUnder(sam, conversation);
    answerFor(f, "sam", next.digest, ["first", "second"]);
    f.advance(1);
    expect((await bank.receive(f.first(again).wire)).reason).toBe("mandate-withdrawn");
  });

  it("asks for each mandate once, and about no more than two", async () => {
    for (const [replaced, places] of [
      [false, ["https://sam.example/status"]],
      [true, ["https://sam.example/second", "https://sam.example/status"]],
    ] as const) {
      const f = await statusFixture();
      const { bank, conversation } = await agreed(f);
      const next = await second(f, "sam", [APPLY.id, ASK.id]);
      const sam = await f.make("sam", replaced ? { representationJws: next.rep } : {});
      const asked = await askUnder(sam, conversation);
      f.places.sam = async () => undefined;
      const before = f.asked.bank.length;
      expect((await bank.receive(f.first(asked).wire)).reason).toBe("lookup-failed");
      expect(f.asked.bank.slice(before)).toEqual(places);
    }
  });
});

it("a later message must be signed with the key that the kept mandate names", async () => {
  const f = await statusFixture();
  const { conversation } = await agreed(f);
  const key = await testKey("mandate-status/second-key");
  const trust = f.cast.trust.get("bank") as unknown as { keys: { kid: string }[] };
  const first = required(
    trust.keys.find(({ kid }) => kid === f.cast.get("sam").actorKey.kid),
  ) as object;
  trust.keys.push({ ...first, kid: key.kid, publicJwk: key.publicJwk } as { kid: string });
  const { actorKid: _, ...old } = payload(f.v01.sam);
  const sam = await f.make("sam", {
    ...OLD,
    actorKeys: [key],
    representationJws: undefined,
    mandateJws: await signMandate(f.cast.get("sam").ownerKey, {
      ...old,
      id: "urn:mandate:old",
      version: f.mandates.sam.mandate.version + 1,
    }),
  });
  const asked = await askUnder(sam, conversation);
  f.advance(1);
  const r = await (await f.make("bank")).receive(f.first(asked).wire);
  expect([kinds(r), r.reason]).toEqual([["refuse"], "representation-invalid"]);
  expect(f.seen).toEqual(["proposal"]);
});

it("a mandate is not taken for a message in a conversation that no key signed", async () => {
  const f = await statusFixture();
  const { inbound, statusAnswers } = (await f.make("bank")) as unknown as {
    inbound: {
      assessRepresentation(jws: string, expect: object): Promise<{ outcome: string }>;
    };
    statusAnswers: MandateStatusGate;
  };
  statusAnswers.beginTurn();
  const { actor, party } = f.people.sam;
  const shown = { actor, party, operation: APPLY.id };
  const actorKid = f.cast.get("sam").actorKey.kid;
  for (const [expected, outcome] of [
    [{ ...shown, conversation: "urn:conversation:1" }, "not-accepted"],
    [{ ...shown, conversation: "urn:conversation:1", actorKid }, "accepted"],
    // A handler can still assess a statement that someone passed on.
    [shown, "accepted"],
  ] as const)
    expect(await inbound.assessRepresentation(f.mandates.sam.rep, expected)).toMatchObject({
      outcome,
    });
});

describe("a receipt under a mandate accepted earlier", () => {
  const receipt = async (f: F, conversation: string, agreement: string, n: number, rep?: string) =>
    craftSigned(f.cast.get("sam"), {
      id: `urn:msg:receipt:${n}`,
      conversation,
      profile: PILOT_PROFILE,
      configuration: CONFIG_ED25519,
      kind: "receipt",
      from: { actor: f.people.sam.actor, onBehalfOf: f.people.sam.party },
      to: { actor: f.people.bank.actor, party: f.people.bank.party },
      createdAt: f.now().toISOString(),
      expiresAt: new Date(f.now().getTime() + 60_000).toISOString(),
      body: { ref: agreement, activity: agreement, outcome: "completed", final: false },
      ...(rep ? { evidence: [{ role: "representation", format: "jws-compact", value: rep }] } : {}),
    });

  it.each([
    false,
    true,
  ])("rests on the last saved answer and asks nobody (restarted: %s)", async (restarts) => {
    const f = await statusFixture();
    const { bank, conversation } = await agreed(f);
    const agreement = required(bank.agreements()[0]).id;
    f.advance(1);
    const asked = f.asked.bank.length;
    // The place now says withdrawn. Nobody is asked, so the saved answer still decides.
    f.places.sam = () => f.answer("sam", { withdrawn: true });
    expect(await bank.receive(await receipt(f, conversation, agreement, 1))).toMatchObject({
      admitted: true,
    });
    expect(f.asked.bank).toHaveLength(asked);
    // A new statement with the same mandate shows no other mandate (AU-7).
    const again = await signStatement(f.cast.get("sam").ownerKey, TYP.representation, {
      ...payload(f.mandates.sam.rep),
      id: "urn:representation:again-sam",
    });
    expect(await bank.receive(await receipt(f, conversation, agreement, 6, again))).toMatchObject({
      admitted: true,
    });
    expect(f.asked.bank).toHaveLength(asked);
    // Nobody was asked, so the trace does not say that the mandate is in force.
    for (const { caption } of f.trace
      .events()
      .filter((e) => e.check === "authority")
      .slice(-2))
      expect(caption).not.toContain("in force");
    // The principal hands the withdrawal over, so it is saved.
    expect(await bank.submitMandateWithdrawal(await f.answer("sam", { withdrawn: true }))).toBe(
      true,
    );
    const receiver = restarts ? await f.make("bank") : bank;
    const before = structuredClone(receiver.conversation(conversation));
    // The mandate shown again is the same one, so it changes nothing.
    for (const [n, rep] of [
      [2, undefined],
      [3, f.mandates.sam.rep],
      [7, again],
    ] as const) {
      const refused = await receiver.receive(await receipt(f, conversation, agreement, n, rep));
      expect(refused.reason).toBe("mandate-withdrawn");
      expect(refused.outbound).toEqual([]);
      expect(f.verdicts("bank", "authority").at(-1)).toBe("fail: mandate-withdrawn");
    }
    expect(f.asked.bank).toHaveLength(asked);
    expect(receiver.conversation(conversation)).toEqual(before);
    expect(receiver.agreements().map(({ id }) => id)).toEqual([agreement]);
    // Another mandate from the same principal takes its place.
    const next = await second(f, "sam", [APPLY.id]);
    answerFor(f, "sam", next.digest, ["first"]);
    const counted = await receiver.receive(await receipt(f, conversation, agreement, 4, next.rep));
    expect(counted, counted.reason).toMatchObject({ admitted: true });
    expect(await receiver.receive(await receipt(f, conversation, agreement, 5))).toMatchObject({
      admitted: true,
    });
  });
});

describe("answering what a peer proposed", () => {
  const hold = async (extra: Extra) => {
    const f = await statusFixture({ held: true });
    const sam = await f.make("sam", {
      ...extra,
      ...(extra === OLD
        ? { mandateJws: f.v01.sam, representationJws: f.cast.get("sam").representationJws }
        : {}),
    });
    const bank = await f.make("bank", {
      ...extra,
      ...(extra === OLD
        ? {
            mandateJws: await signMandate(f.cast.get("bank").ownerKey, {
              ...payload(f.v01.bank),
              id: "urn:mandate:bank-old",
            }),
            representationJws: f.cast.get("bank").representationJws,
          }
        : {}),
    });
    const held = await bank.receive(f.first(await f.propose(sam)).wire);
    const conversation = required(held.conversation);
    const approval = await f.cast.approval(
      "bank",
      required(held.pendingApproval).actionDigest,
      conversation,
    );
    f.advance(1000);
    return { f, bank, conversation, approval };
  };

  it("needs their mandate after a hold that began under version 0.1", async () => {
    const { f, bank, approval } = await hold(OLD);
    bank.close();
    const current = f.mandates.bank.mandate;
    const mandate = { ...current, version: current.version + 1 };
    const { ownerKey } = f.cast.get("bank");
    const mandateJws = await signMandate(ownerKey, mandate);
    const representationJws = await signStatement(ownerKey, TYP.representation, {
      ...payload(f.mandates.bank.rep),
      mandate: mandateJws,
    });
    f.places.bank = () => f.answer("bank", { mandate: digestOf(mandate) });
    const upgraded = await f.make("bank", { mandateJws, representationJws });
    expect(upgraded.mandateStatus().loaded).toBe(true);
    expect(kinds(await upgraded.submitApproval(approval))).toEqual(["indeterminate"]);
    expect(upgraded.agreements()).toEqual([]);
  });

  it("needs their mandate when the one they showed is gone", async () => {
    const { bank, conversation, approval } = await hold({});
    delete domainOf(bank)[`_peerMandate:${conversation}`];
    expect(kinds(await bank.submitApproval(approval))).toEqual(["indeterminate"]);
    expect(bank.agreements()).toEqual([]);
  });

  it("goes ahead with it in force", async () => {
    const { bank, approval } = await hold({});
    expect(kinds(await bank.submitApproval(approval))).toEqual(["accept"]);
  });
});

describe("a withdrawal that a peer's principal hands over", () => {
  it("ends the mandate they showed, whichever of its keys signed, and stays", async () => {
    const service = await testKey("mandate-status/service");
    const statusKey = service.publicJwk as OwnerMandate["statusKey"];
    for (const [by, restarts] of [
      ["principal", false],
      ["principal", true],
      ["service", false],
      ["service", true],
    ] as const) {
      const f = await statusFixture({ statusKeys: { sam: statusKey } });
      const { sam, bank, conversation } = await agreed(f);
      const signed = await f.answer(
        "sam",
        { withdrawn: true },
        by === "service" ? service : undefined,
      );
      expect(await bank.submitMandateWithdrawal(signed)).toBe(true);
      f.advance(1);
      const before = f.asked.bank.length;
      const receiver = restarts ? await f.make("bank") : bank;
      expect(kinds(await askUnder(receiver, conversation))).toEqual([]);
      const r = await receiver.receive(f.first(await askUnder(sam, conversation)).wire);
      expect([kinds(r), r.reason]).toEqual([["refuse"], "mandate-withdrawn"]);
      // Known here, so nobody is asked about it; and the bank's own mandate is untouched.
      expect(f.asked.bank.slice(before)).not.toContain("https://sam.example/status");
      expect(bank.mandateStatus()).toMatchObject({ loaded: true, revoked: false });
    }
  });

  it("is not taken from anybody else, or when it withdraws nothing", async () => {
    const f = await statusFixture();
    const { sam, bank, conversation } = await agreed(f);
    const stranger = await testKey("mandate-status/stranger");
    const hour = (n: number) => new Date(f.now().getTime() + n * 3_600_000).toISOString();
    for (const jws of [
      await f.answer("sam", { withdrawn: true }, stranger),
      await f.answer("sam", { withdrawn: true }, f.cast.get("bank").ownerKey),
      await f.answer("sam", { withdrawn: true }, f.cast.get("sam").actorKey),
      await f.answer("sam", { withdrawn: true, issuer: f.people.bank.party }),
      await f.answer("sam", { withdrawn: false }),
      await f.answer("sam", { withdrawn: true, madeAt: hour(-2), validUntil: hour(-1) }),
    ])
      expect(await bank.submitMandateWithdrawal(jws)).toBe(false);
    f.advance(1);
    expect(kinds(await bank.receive(f.first(await askUnder(sam, conversation)).wire))).toEqual([
      "deliver",
    ]);
  });

  it("counts for a mandate not seen yet only together with that mandate", async () => {
    const f = await statusFixture();
    const bank = await f.make("bank");
    const signed = await f.answer("sam", { withdrawn: true });
    const domain = JSON.stringify(domainOf(bank));
    expect(await bank.submitMandateWithdrawal(signed)).toBe(false);
    // The wrong mandate, one that its principal did not sign, and no mandate at all.
    for (const wrong of [f.mandates.bank.jws, "not a mandate"])
      expect(await bank.submitMandateWithdrawal(signed, wrong)).toBe(false);
    expect(
      await bank.submitMandateWithdrawal(
        signed,
        await signMandate(f.cast.get("bank").ownerKey, f.mandates.sam.mandate),
      ),
    ).toBe(false);
    // What cannot be verified leaves no trace, so nobody can fill the store with it.
    expect(JSON.stringify(domainOf(bank))).toBe(domain);
    expect(await bank.submitMandateWithdrawal(signed, f.mandates.sam.jws)).toBe(true);
    const opened = f.first(await f.propose(await f.make("sam"))).wire;
    f.advance(1);
    const r = await bank.receive(opened);
    expect([kinds(r), r.reason]).toEqual([["refuse"], "mandate-withdrawn"]);
    expect(f.asked.bank).toEqual([]);
  });

  it("counts whatever time of making it states, unlike an answer that says in force", async () => {
    for (const ahead of [2_000, 3_600_000]) {
      const f = await statusFixture();
      const { sam, bank, conversation } = await agreed(f);
      const madeAt = new Date(f.now().getTime() + ahead).toISOString();
      const validUntil = new Date(f.now().getTime() + 2 * ahead).toISOString();
      f.advance(1);
      const question = f.first(await askUnder(sam, conversation)).wire;
      const opened = f.first(await f.propose(await f.make("sam"))).wire;
      f.places.sam = () => f.answer("sam", { madeAt, validUntil });
      const unsure = await bank.receive(question);
      expect([kinds(unsure), unsure.reason]).toEqual([["indeterminate"], "lookup-failed"]);
      const signed = await f.answer("sam", { withdrawn: true, madeAt, validUntil });
      expect(await bank.submitMandateWithdrawal(signed)).toBe(true);
      expect(await sam.submitMandateWithdrawal(signed)).toBe(true);
      expect(sam.mandateStatus().revoked).toBe(true);
      f.places.sam = () => f.answer("sam");
      const r = await bank.receive(opened);
      expect([kinds(r), r.reason]).toEqual([["refuse"], "mandate-withdrawn"]);
    }
  });

  it("counts for a mandate that has not started, also once it has, but not one that ended", async () => {
    const f = await statusFixture();
    const bank = await f.make("bank");
    const at = (ms: number) => new Date(f.now().getTime() + ms).toISOString();
    const { ownerKey } = f.cast.get("sam");
    const next = {
      ...f.mandates.sam.mandate,
      id: "urn:mandate:next",
      version: f.mandates.sam.mandate.version + 1,
      validFrom: at(60_000),
    };
    const ended = { ...next, id: "urn:mandate:ended", validFrom: at(-2000), validUntil: at(-1000) };
    const hand = async (m: OwnerMandate) =>
      bank.submitMandateWithdrawal(
        await f.answer("sam", { withdrawn: true, mandate: digestOf(m) }),
        await signMandate(ownerKey, m),
      );
    expect(await hand(next)).toBe(true);
    expect(await hand(ended)).toBe(false);
    f.advance(61_000);
    const jws = await signMandate(ownerKey, next);
    const rep = await signStatement(ownerKey, TYP.representation, {
      ...payload(f.mandates.sam.rep),
      mandate: jws,
    });
    f.places.sam = () => f.answer("sam", { mandate: digestOf(next) });
    const later = await f.make("sam", { mandateJws: jws, representationJws: rep });
    const r = await bank.receive(f.first(await f.propose(later)).wire);
    expect([kinds(r), r.reason]).toEqual([["refuse"], "mandate-withdrawn"]);
  });

  it("ends the agent's own next mandate before it starts, and not the present one", async () => {
    const f = await statusFixture();
    const bank = await f.make("bank");
    const { ownerKey } = f.cast.get("bank");
    const next = {
      ...f.mandates.bank.mandate,
      version: f.mandates.bank.mandate.version + 1,
      validFrom: new Date(f.now().getTime() + 60_000).toISOString(),
    };
    const jws = await signMandate(ownerKey, next);
    const signed = await f.answer("bank", { withdrawn: true, mandate: digestOf(next) });
    expect(await bank.submitMandateWithdrawal(signed, jws)).toBe(true);
    expect(bank.mandateStatus()).toMatchObject({ loaded: true, revoked: false });
    const r = await bank.receive(f.first(await f.propose(await f.make("sam"))).wire);
    expect(kinds(r)).toEqual(["accept"]);
    f.advance(61_000);
    expect(await bank.reloadMandate(jws)).toEqual({ ok: false, reason: "mandate-withdrawn" });
    expect((await f.make("bank", { mandateJws: jws })).mandateStatus().revoked).toBe(true);
  });

  it("counts while a place that says otherwise is being asked", async () => {
    const f = await statusFixture();
    const { sam, bank, conversation } = await agreed(f);
    const asked = await askUnder(sam, conversation);
    f.advance(1);
    const signed = await f.answer("sam", { withdrawn: true });
    let reply = () => {};
    const waiting = new Promise<void>((asking) => {
      f.places.sam = () =>
        new Promise((resolve) => {
          reply = () => resolve(f.answer("sam"));
          asking();
        });
    });
    const receiving = bank.receive(f.first(asked).wire);
    await waiting;
    const handed = bank.submitMandateWithdrawal(signed);
    const { statusAnswers } = bank as unknown as { statusAnswers: { withdrawing: Set<string> } };
    await expect.poll(() => statusAnswers.withdrawing.size).toBe(1);
    f.places.sam = () => f.answer("sam");
    reply();
    expect((await receiving).reason).toBe("mandate-withdrawn");
    expect(await handed).toBe(true);
    expect(f.seen).toEqual(["proposal"]);
  });
});

describe("many withdrawals by one principal", () => {
  const Many = 70;
  /** The principal withdraws this many old mandates, each for the agent that `of` names. */
  const handOver = async (f: F, to: AgentRuntime, who: Who, of: (n: number) => string) => {
    const old: OwnerMandate[] = [];
    for (let n = 0; n < Many; n++) {
      const mandate = { ...f.mandates[who].mandate, id: `urn:mandate:old-${n}`, subject: of(n) };
      const signed = await f.answer(who, { withdrawn: true, mandate: digestOf(mandate) });
      const jws = await signMandate(f.cast.get(who).ownerKey, mandate as OwnerMandate);
      expect(await to.submitMandateWithdrawal(signed, jws)).toBe(true);
      old.push(mandate as OwnerMandate);
    }
    return old;
  };
  const proposal = async (f: F, bank: AgentRuntime) => {
    f.advance(1);
    const r = await bank.receive(f.first(await f.propose(await f.make("sam"))).wire);
    return [kinds(r), r.reason];
  };

  it("for retired agents stop no other agent of theirs, and none comes back", async () => {
    for (const of of [(n: number) => `urn:agent:retired-${n}`, () => "urn:agent:retired"]) {
      const f = await statusFixture();
      const bank = await f.make("bank");
      const old = await handOver(f, bank, "sam", of);
      expect((await proposal(f, bank))[0]).toEqual(["accept"]);
      const { statusAnswers } = bank as unknown as {
        statusAnswers: { isWithdrawn(d: string): boolean; isFull(m: OwnerMandate): boolean };
      };
      for (const mandate of old)
        expect(statusAnswers.isWithdrawn(digestOf(mandate)) || statusAnswers.isFull(mandate)).toBe(
          true,
        );
    }
  });

  it("for the same agent stop that agent past the bound, until the forgotten ones end", async () => {
    const f = await statusFixture();
    const bank = await f.make("bank");
    await handOver(f, bank, "sam", () => f.people.sam.actor);
    expect(await proposal(f, bank)).toEqual([["indeterminate"], "lookup-failed"]);
    expect(await proposal(f, await f.make("bank"))).toEqual([["indeterminate"], "lookup-failed"]);
  });

  it("for this agent or others of its principal never stop its own mandate", async () => {
    for (const of of [(n: number) => `urn:agent:retired-${n}`, () => "urn:agent:north-bank"]) {
      const f = await statusFixture();
      const bank = await f.make("bank");
      const old = await handOver(f, bank, "bank", of);
      expect(bank.mandateStatus().revoked).toBe(false);
      expect((await proposal(f, bank))[0]).toEqual(["accept"]);
      const { statusAnswers } = bank as unknown as {
        statusAnswers: { isWithdrawn(d: string): boolean };
      };
      for (const mandate of old) expect(statusAnswers.isWithdrawn(digestOf(mandate))).toBe(true);
    }
  });

  it("do not count twice when one is handed over again", async () => {
    const f = await statusFixture();
    const bank = await f.make("bank");
    const mandate = { ...f.mandates.sam.mandate, id: "urn:mandate:old" };
    const jws = await signMandate(f.cast.get("sam").ownerKey, mandate);
    const signed = await f.answer("sam", { withdrawn: true, mandate: digestOf(mandate) });
    for (let n = 0; n < Many; n++) await bank.submitMandateWithdrawal(signed, jws);
    const { statusAnswers } = bank as unknown as {
      statusAnswers: { remember(d: string, m: OwnerMandate): void };
    };
    for (let n = 0; n < 63; n++) statusAnswers.remember(digestOf(n), mandate);
    for (let n = 0; n < 63; n++) statusAnswers.remember(digestOf(n), mandate);
    expect((await proposal(f, bank))[0]).toEqual(["accept"]);
  });
});

describe("a withdrawal handed over from inside a turn", () => {
  it.each(["bank", "sam"] as const)("counts at once and after a restart: %s", async (who) => {
    let hand = async () => false;
    const taken: Promise<boolean>[] = [];
    const f = await statusFixture({ performs: () => void taken.push(hand()) });
    const [sam, bank] = [await f.make("sam"), await f.make("bank")];
    const signed = await f.answer(who, { withdrawn: true });
    hand = () => bank.submitMandateWithdrawal(signed);
    const done = await bank.receive(f.first(await f.propose(sam)).wire);
    expect(await Promise.all(taken)).toEqual([true]);
    expect(kinds(done)).not.toContain("deliver");
    expect(f.executed).toEqual([]);
    expect(bank.mandateStatus().revoked).toBe(who === "bank");
    f.advance(1);
    const restarted = await f.make("bank");
    expect(restarted.mandateStatus().revoked).toBe(who === "bank");
    expect(kinds(await askUnder(restarted, required(done.conversation)))).toEqual([]);
  });

  it("is refused, not thrown, when the mandate given with it cannot be read", async () => {
    const f = await statusFixture();
    const bank = await f.make("bank");
    const part = (text: string) => Buffer.from(text).toString("base64url");
    const signed = await f.answer("sam", { withdrawn: true });
    for (const claims of ['{"version":1e999}', "[]", "null", '{"issuer":{}}'])
      expect(
        await bank.submitMandateWithdrawal(signed, `${part("{}")}.${part(claims)}.${part("x")}`),
      ).toBe(false);
  });

  it("is refused, not thrown, when it is not a signed statement", async () => {
    const f = await statusFixture();
    const bank = await f.make("bank");
    for (const value of [undefined, null, 7, {}, "", "a.b.c", "x".repeat(10_000_000)]) {
      expect(await bank.submitMandateWithdrawal(value as string)).toBe(false);
      expect(
        await bank.submitMandateWithdrawal(
          await f.answer("sam", { withdrawn: true }),
          value as string,
        ),
      ).toBe(false);
    }
    expect(bank.mandateStatus().revoked).toBe(false);
  });
});

describe("one slow place", () => {
  /** Two acceptances wait to be handed over; the second conversation's mandate is `slow`'s. */
  const waiting = async (slow: (f: F) => Promise<string | undefined>) => {
    const f = await statusFixture();
    const bank = await f.make("bank", {
      trackHandOff: true,
      gates: { mandateStatusAnswers: { resolver: f.resolver("bank"), timeoutMs: 40 } },
    });
    const next = await second(f, "sam", [APPLY.id, ASK.id]);
    answerFor(f, "sam", next.digest, []);
    const good = await bank.receive(f.first(await f.propose(await f.make("sam"))).wire);
    const other = await f.make("sam", { mandateJws: next.jws, representationJws: next.rep });
    const bad = await bank.receive(f.first(await f.propose(other)).wire);
    expect([kinds(good), kinds(bad)]).toEqual([["accept"], ["accept"]]);
    expect(await bank.checkedOutbound()).toHaveLength(2);
    const quick = f.places.sam;
    f.places.sam = (now, place) => (place.endsWith("/second") ? slow(f) : quick(now, place));
    return { bank, good: required(good.outbound[0]).message.id };
  };

  it.each<[string, (f: F) => Promise<string | undefined>]>([
    ["never answers", () => new Promise(() => {})],
    ["fails", () => Promise.reject(new Error("no"))],
    [
      "takes longer than the other answers are valid",
      async (f) => {
        await new Promise((r) => setTimeout(r, 20));
        f.advance(61_000);
        return undefined;
      },
    ],
  ])("holds back its own messages only: %s", async (_, slow) => {
    const { bank, good } = await waiting(slow);
    expect((await bank.checkedOutbound()).map((o) => o.message.id)).toEqual([good]);
  });

  const bankWaiting = (f: F, maxWaitPerPrincipalMs: number, timeoutMs = 100) =>
    f.make("bank", {
      gates: {
        mandateStatusAnswers: { resolver: f.resolver("bank"), timeoutMs, maxWaitPerPrincipalMs },
      },
    });
  const never = () => new Promise<undefined>(() => {});

  it("is waited for only so long in a stated period, for all its messages together", async () => {
    const f = await statusFixture();
    const sam = await f.make("sam");
    const bank = await bankWaiting(f, 300);
    const sent = [];
    for (let i = 0; i < 12; i++) sent.push(f.first(await f.propose(sam)).wire);
    f.places.sam = never;
    for (const wire of sent) expect(kinds(await bank.receive(wire))).toEqual(["indeterminate"]);
    // 100 ms and the 50 ms that were left of this place's half, whatever the number of messages.
    expect(f.asked.bank).toHaveLength(2);
    // The period passes, and Sam's place is asked again.
    f.places.sam = () => f.answer("sam");
    f.advance(61_000);
    expect(kinds(await bank.receive(f.first(await f.propose(sam)).wire))).toEqual(["accept"]);
  });

  it("does not use up the time for the principal's other mandates", async () => {
    const f = await statusFixture();
    const bank = await bankWaiting(f, 300);
    const first = f.first(await f.propose(await f.make("sam"))).wire;
    const next = await second(f, "sam", [APPLY.id, ASK.id]);
    const other = await f.make("sam", { mandateJws: next.jws, representationJws: next.rep });
    answerFor(f, "sam", next.digest, []);
    const wires = [];
    for (let i = 0; i < 5; i++) wires.push(f.first(await f.propose(other)).wire);
    f.places.sam = (_, place) => (place.endsWith("/second") ? never() : f.answer("sam"));
    for (const wire of wires) expect(kinds(await bank.receive(wire))).toEqual(["indeterminate"]);
    const r = await bank.receive(first);
    expect(kinds(r)).toEqual(["accept"]);
  });

  it("and many of them hold the agent for no longer than the limit for the principal", async () => {
    // Each place is new, and either never answers or answers just in time.
    for (const reply of [
      never,
      () => new Promise<string>((r) => setTimeout(() => r("not an answer"), 45)),
    ]) {
      const f = await statusFixture();
      const bank = await bankWaiting(f, 200, 50);
      const sent = [];
      for (let n = 0; n < 12; n++) {
        const next = await second(f, "sam", [APPLY.id, ASK.id], `place-${n}`, n + 1);
        const sam = await f.make("sam", { mandateJws: next.jws, representationJws: next.rep });
        f.places.sam = (_, place) =>
          f.answer("sam", { mandate: next.digest }).then((a) => place && a);
        sent.push(f.first(await f.propose(sam)).wire);
      }
      f.places.sam = reply;
      for (const wire of sent) expect(kinds(await bank.receive(wire))).toEqual(["indeterminate"]);
      // Four waits of 50 ms, or fewer that took longer, and what is left of the 200 ms.
      expect(f.asked.bank.length).toBeGreaterThan(1);
      expect(f.asked.bank.length).toBeLessThanOrEqual(5);
    }
  });

  it("is no reason to count an honest principal's answers together, or against its place", async () => {
    const f = await statusFixture();
    const sam = await f.make("sam");
    const bank = await f.make("bank", {
      trackHandOff: true,
      gates: {
        mandateStatusAnswers: {
          resolver: f.resolver("bank"),
          timeoutMs: 1000,
          maxWaitPerPrincipalMs: 2000,
        },
      },
    });
    for (let i = 0; i < 20; i++) await bank.receive(f.first(await f.propose(sam)).wire);
    const wires = [];
    for (let i = 0; i < 6; i++) wires.push(f.first(await f.propose(sam)).wire);
    f.advance(61_000);
    f.places.sam = async () => {
      await new Promise((r) => setTimeout(r, 100));
      return f.answer("sam");
    };
    // Twenty at once take 100 ms together. Then six in turn, each asked about on arrival and
    // before the answer: more than half of the limit, which is all a dead place would get.
    expect(await bank.checkedOutbound()).toHaveLength(20);
    for (const wire of wires) expect(kinds(await bank.receive(wire))).toEqual(["accept"]);
  });
});

it.each([
  ["public", undefined],
  ["represented", "lookup-failed"],
] as const)("a %s request that names nobody after a describe for a principal", async (kind, reason) => {
  const f = await statusFixture({ publicAsk: true });
  const bank = await f.make("bank");
  const { actor, party } = f.people.sam;
  const send = async (n: number, message: object) =>
    bank.receive(
      await craftSigned(f.cast.get("sam"), {
        id: `urn:msg:nobody:${n}`,
        conversation: "urn:conversation:nobody",
        profile: PILOT_PROFILE,
        configuration: CONFIG_ED25519,
        from: { actor },
        to: { actor: f.people.bank.actor, party: f.people.bank.party },
        createdAt: f.now().toISOString(),
        expiresAt: new Date(f.now().getTime() + 60_000).toISOString(),
        ...message,
      }),
    );
  const described = await send(1, {
    kind: "describe",
    from: { actor, onBehalfOf: party },
    body: {},
  });
  expect(described.disposition).toBe("accepted");
  const result = await send(2, {
    kind: "invoke",
    body: { operation: ASK, input: {}, basis: { kind } },
  });
  expect(result.reason).toBe(reason);
  // The bank asks for its own mandate before it answers, and never for Sam's.
  expect(f.asked.bank).not.toContainEqual(expect.stringContaining("sam"));
});

it.each([
  ["nobody", false, undefined],
  ["a principal", true, "lookup-failed"],
  ["nobody, in a state that doesn't say so", false, "lookup-failed"],
] as const)("acts after a public request that named %s before the checks began", async (named, principal, reason) => {
  const f = await statusFixture({ publicAsk: true });
  const { actor, party } = f.people.sam;
  const sign = (n: number, message: object) =>
    craftSigned(f.cast.get("sam"), {
      id: `urn:msg:earlier:${n}`,
      conversation: "urn:conversation:earlier",
      profile: PILOT_PROFILE,
      configuration: CONFIG_ED25519,
      from: { actor },
      to: { actor: f.people.bank.actor, party: f.people.bank.party },
      createdAt: f.now().toISOString(),
      expiresAt: new Date(f.now().getTime() + 60_000).toISOString(),
      ...message,
    });
  const bank = await f.make("bank", OLD);
  await bank.receive(
    await sign(1, { kind: "describe", from: { actor, onBehalfOf: party }, body: {} }),
  );
  const request = await sign(2, {
    kind: "invoke",
    ...(principal && { from: { actor, onBehalfOf: party } }),
    body: { operation: ASK, input: {}, basis: { kind: "public" } },
  });
  expect((await bank.receive(request)).outbound).toHaveLength(1);
  bank.close();
  if (named.includes("state")) {
    const { store } = f.agents.bank;
    const state = structuredClone(store.load());
    for (const { requests } of Object.values(state.conversations))
      for (const saved of Object.values(requests ?? {})) delete (saved as { named?: false }).named;
    store.save(state);
  }
  const checked = await f.make("bank");
  const { statusAnswers } = checked as unknown as { statusAnswers: MandateStatusGate };
  statusAnswers.beginTurn();
  const conversation = "urn:conversation:earlier";
  const action = {
    action: "use",
    operation: ASK.id,
    target: ASK.id,
    recipient: party,
    conversation,
    parameters: {},
  } as const;
  await statusAnswers.readAction(action, conversation);
  expect(statusAnswers.refusal(actionDigest(action))).toEqual(
    reason && expect.objectContaining({ reason, party }),
  );
});
