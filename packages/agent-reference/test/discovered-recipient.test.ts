// AUTHORED-BY Claude Opus 5.6 (sst-ans.290)
import { expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { generateSigningKey } from "../src/mechanisms/jws.js";
import { type PinnedKey, TrustStore } from "../src/mechanisms/trust.js";
import { MessageNode } from "../src/model/message-nodes.js";
import type { StepResult } from "../src/runtime/agent.js";
import { craftSigned } from "../src/scenarios/common.js";
import { type OwnListEntry, TrustResolver } from "../src/trust/resolver.js";
import { declaredRouting, writeMessagePacket } from "../src/wire/message-packet.js";
import {
  controlsFixture,
  operation,
  principal,
  required,
  sender,
} from "./helpers/runtime-controls.js";

/** A receiver that holds no pin for the sender; a directory vouches for the sender's key. */
async function fixture(validity: Partial<PinnedKey> = {}, approved = false, windowed = true) {
  const resolveDeclared = vi.fn();
  const resolve = vi.fn();
  const recipient = vi.fn(async (): Promise<undefined> => undefined);
  // With `approved`, the principal decides each answer.
  const f = await controlsFixture(approved, !approved);
  const data = required(f.cast.trust.get(principal.name));
  // The directory supplies its own window. A local introduction's expiry belongs only to the pin.
  const { kid, alg, publicJwk } = f.peer.actorKey;
  const key: PinnedKey = {
    kid,
    alg,
    publicJwk,
    role: "actor",
    subject: sender.actor,
    party: sender.party,
  };
  // By default, an unrelated pin with a window makes the store judge a repeat at its first receipt (ID-5).
  const { key: other } = await generateSigningKey("EdDSA");
  const unrelated: PinnedKey = {
    role: "actor",
    subject: "urn:agent:unrelated",
    kid: other.kid,
    alg: other.alg,
    publicJwk: other.publicJwk,
    validFrom: "2026-11-01T00:00:00.000Z",
    validUntil: "2027-11-01T00:00:00.000Z",
  };
  const trust = await TrustStore.load({
    ...data,
    keys: [
      ...data.keys.filter((k) => k.subject !== sender.actor && k.subject !== sender.party),
      ...(windowed ? [unrelated] : []),
    ],
  });
  // The own list accepts the sender and holds no key for it, so only a missing key or a block
  // can stop a message to it.
  const tasks = [operation.id];
  const ownList: OwnListEntry[] = [sender.party, sender.actor].map((party) => ({ party, tasks }));
  const resolver = new TrustResolver({
    principal: principal.name,
    trust,
    name: (id) => id ?? "unknown",
    ownList,
  });
  const make = () =>
    f.make({
      trust,
      gates: {
        sink: f.trace.sink(principal.name),
        resolver,
        ...(approved ? { personDecisions: [{ action: "use" as const }] } : {}),
        webId: { resolve, resolveDeclared, recipient },
      },
    });
  const runtime = await make();
  resolve.mockResolvedValue({ ok: true, key: { ...key, ...validity } });
  const answer = (step: StepResult, recipient?: string) => {
    const conversation = required(step.conversation);
    const ref = required(step.messageId);
    return runtime.sendMessage(conversation, {
      kind: "deliver",
      body: { ref, operation, output: {}, basis: { kind: "invocation", invocation: ref } },
      intent: {
        action: "use",
        operation: operation.id,
        target: operation.id,
        ...(recipient ? { recipient } : {}),
        conversation,
        parameters: {},
      },
    });
  };
  // Admit a request and leave it open; the returned function sends its answer later.
  const opened = async (i: number) => {
    f.onInvoke.mockReturnValueOnce({ type: "none" } as never);
    const step = await runtime.receive(await f.signed(i));
    expect(step).toMatchObject({ disposition: "accepted", outbound: [] });
    return () => answer(step, sender.party);
  };
  return { ...f, make, ownList, runtime, resolve, resolveDeclared, recipient, key, answer, opened };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
/** The peer's signed message, as a compact JWS or as a signed document. */
const signedAs = async (
  { peer }: Fixture,
  form: "compact" | "document",
  message: ReturnType<Fixture["message"]>,
) =>
  form === "compact"
    ? craftSigned(peer, message)
    : writeMessagePacket(MessageNode.toNode(message as never), {
        suite: "jws",
        key: peer.actorKey,
        verificationMethod: `urn:awp:key:${peer.actorKey.kid}`,
        created: message.createdAt,
      });

const unbound = { reason: "not-authorised", outbound: [] };

it("answers a sender whose key a directory verified, in that conversation only", async () => {
  const f = await fixture();
  const answered = await f.runtime.receive(await f.signed(1));
  expect(answered).toMatchObject({ disposition: "accepted", admitted: true });
  expect(answered.outbound).toHaveLength(1);
  expect(answered.outbound[0]?.message.to).toMatchObject({ actor: sender.actor });

  const elsewhere = await f.start(f.runtime);
  expect(elsewhere).toMatchObject({ reason: "not-authorised", outbound: [] });
});

const oneSecond = { validUntil: "2026-11-13T09:00:01.000Z" };

// Controls: the engine gave both results before a discovered key was bound to a recipient.
it.each([
  ["just inside", 999, 1],
  ["at the end of", 1000, 0],
])("control: answers from its handler %s the verified key's window: %i ms", async (_, ms, sent) => {
  const f = await fixture(oneSecond);
  const answer = required(f.onInvoke.getMockImplementation());
  f.onInvoke.mockImplementationOnce((ctx) => {
    f.advance(ms);
    return answer(ctx);
  });
  const result = await f.runtime.receive(await f.signed(1));
  expect(f.onInvoke).toHaveBeenCalledOnce();
  expect(result.outbound).toHaveLength(sent);
});

// Just inside the window is a control.
it.each([
  ["just inside", 999, 1],
  ["at the end of", 1000, 0],
])("releases an answer whose recipient check ended %s the key's window: %i ms", async (_, ms, sent) => {
  const f = await fixture(oneSecond);
  f.recipient.mockImplementationOnce(async () => {
    f.advance(ms);
    return undefined;
  });
  const result = await f.runtime.receive(await f.signed(1));
  expect(f.recipient).toHaveBeenCalled();
  expect(result.outbound).toHaveLength(sent);
  expect(f.runtime.undeliveredOutbound()).toHaveLength(sent);
});

// The last check on a release can still stop it, so nothing says "go" before that check (CORE-C-1a).
it.each([
  ["answer", false, 999],
  ["answer", false, 1000],
  ["approved answer", true, 999],
  ["approved answer", true, 1000],
])("records one decision for an %s (approved: %s) whose recipient check ends after %i ms", async (_, approved, ms) => {
  const f = await fixture(oneSecond, approved);
  const pending = approved
    ? required((await f.runtime.receive(await f.signed(1))).pendingApproval)
    : undefined;
  f.recipient.mockClear().mockImplementationOnce(async () => {
    f.advance(ms);
    return undefined;
  });
  const events = f.trace.events().length;
  const result = pending
    ? await f.runtime.submitApproval(
        await f.cast.approval(principal.name, pending.actionDigest, pending.intent.conversation),
      )
    : await f.runtime.receive(await f.signed(1));
  const sent = ms < 1000;
  expect(f.recipient).toHaveBeenCalled();
  expect(result.outbound).toHaveLength(sent ? 1 : 0);
  if (!sent) expect(result).toMatchObject(unbound);
  const recorded = f.trace.events().slice(events);
  // One run, whose phases only go forward (CORE-C-1c).
  const gate = recorded.filter(({ part }) => part === "outbound-gate");
  expect(gate.filter(({ kind }) => kind === "decision")).toHaveLength(1);
  const run = gate.filter(({ gateRun }) => gateRun === required(gate.at(-1)).gateRun);
  expect(run.map((e) => (e.kind === "decision" ? e.outcome : `${e.check} ${e.verdict}`))).toEqual([
    "mandate pass",
    "recipient pass",
    "limits-approval pass",
    "disclosure not-applicable",
    ...(sent ? ["evidence pass", "go"] : ["evidence fail", "stop"]),
  ]);
  expect(gateRunProblems(f.trace.events())).toEqual([]);
  expect(recorded.filter(({ kind }) => kind === "message-out")).toHaveLength(sent ? 1 : 0);
  const used = Object.keys(f.store.load()?.usedApprovals ?? {});
  expect(used).toHaveLength(approved && sent ? 1 : 0);
});

// The rows with a key that starts 1 ms after the lookup are controls.
it.each([
  ["compact", 0, "accepted"],
  ["document", 0, "accepted"],
  ["compact", 1, "rejected"],
  ["document", 1, "rejected"],
] as const)("judges a new %s message at the end of its key lookup, for a key valid %i ms later", async (form, late, disposition) => {
  const f = await fixture();
  f.onInvoke.mockReturnValueOnce({ type: "none" } as never);
  const looked = async () => {
    f.advance(10);
    const validFrom = new Date(f.now().getTime() + late).toISOString();
    return { ok: true, key: { ...f.key, validFrom } };
  };
  f.resolve.mockImplementation(looked);
  f.resolveDeclared.mockImplementation(looked);
  const wire = await signedAs(f, form, f.message(1));
  expect(await f.runtime.receive(wire)).toMatchObject({ disposition });
  if (late) return;
  // The check that passed stands: the same bytes are a repeat, also after a restart (CORE-IN-2a).
  const answer = await (form === "compact" ? f.resolve : f.resolveDeclared).mock.results[0]?.value;
  f.resolve.mockResolvedValue(answer);
  f.resolveDeclared.mockResolvedValue(answer);
  expect(await (await f.make()).receive(wire)).toMatchObject({ disposition: "duplicate" });
});

// No local pin has a window here, so only the discovered key's own window asks for the first receipt.
it.each([
  "compact",
  "document",
] as const)("accepts the same %s message as a repeat after its discovered key ended, judged at its first receipt", async (form) => {
  const f = await fixture(oneSecond, false, false);
  f.onInvoke.mockReturnValueOnce({ type: "none" } as never);
  f.resolveDeclared.mockResolvedValue({ ok: true, key: { ...f.key, ...oneSecond } });
  const wire = await signedAs(f, form, f.message(1));
  const later = await signedAs(f, form, f.message(2));
  f.advance(500);
  expect(await f.runtime.receive(wire)).toMatchObject({ disposition: "accepted" });
  f.advance(500);
  for (const runtime of [f.runtime, await f.make()]) {
    expect(await runtime.receive(wire)).toMatchObject({ disposition: "duplicate", outbound: [] });
    // Control: a message that was not received before is judged now.
    expect(await runtime.receive(later)).toMatchObject({
      disposition: "rejected",
      reason: "unknown-key",
    });
  }
});

it("holds a saved answer after a restart until its sender shows a verified key again", async () => {
  const f = await fixture();
  const wire = await f.signed(1);
  const [answer] = (await f.runtime.receive(wire)).outbound;
  expect(f.runtime.undeliveredOutbound()).toHaveLength(1);

  const restarted = await f.make();
  expect(restarted.undeliveredOutbound()).toEqual([]);
  expect(await restarted.receive(wire)).toMatchObject({
    disposition: "duplicate",
    outbound: [{ id: answer?.id }],
  });
  expect(restarted.undeliveredOutbound()).toHaveLength(1);
});

it("answers a sender who named no party, unless the party its key is bound to is blocked", async () => {
  for (const blocked of [false, true]) {
    const f = await fixture();
    f.onInvoke.mockReturnValueOnce({ type: "none" } as never);
    const message = { ...f.message(1), from: { actor: sender.actor } };
    const step = await f.runtime.receive(await craftSigned(f.peer, message));
    expect(step).toMatchObject({ disposition: "accepted" });
    if (blocked) f.ownList.push({ party: sender.party, tasks: [], block: true });
    const answered = await f.answer(step);
    expect(answered.outbound).toHaveLength(blocked ? 0 : 1);
    if (blocked) expect(answered).toMatchObject(unbound);
  }
});

it.each([
  ["withdraws the party", undefined, 1, ["claim-a", "claim-b"], 0],
  ["no longer lists the key", ["another-key"], 1, ["claim-a", "claim-b"], 0],
  ["withdrew the party before", undefined, -1, ["claim-a", "claim-b"], 1],
  ["still lists the key", ["another-key", "the-key"], 1, ["claim-a", "claim-b"], 1],
  ["withdraws one of its claims", undefined, 1, ["claim-a"], 1],
  ["no longer lists the key for one of its claims", ["another-key"], 1, ["claim-a"], 1],
])("judges a bound key by the later answer, whoever's key was asked: one that %s", async (_, keys, later, claims, sent) => {
  const f = await fixture();
  const signed = (ms = 0) => new Date(f.now().getTime() + ms).toISOString();
  const rests = (...names: string[]) => ({
    ok: true,
    key: f.key,
    backing: names.map((name) => ({
      name,
      claims: ["claim-a", "claim-b"],
      issuedAt: signed(),
      key: "the-key",
    })),
  });
  f.resolve.mockResolvedValue(rests("answer:party", "answer:unit"));
  const first = await f.opened(1);
  f.resolve.mockResolvedValue(rests("answer:other"));
  const second = await f.opened(2);
  f.resolve.mockResolvedValue({
    ok: false,
    reason: "source-not-authoritative",
    answers: [{ name: "answer:party", claims, issuedAt: signed(later), ...(keys && { keys }) }],
  });
  const wire = await f.signed(4);
  const [head, body] = wire.jws.split(".");
  // The issuer signed the answer, so it counts even when this message proves nothing.
  expect(await f.runtime.receive({ ...wire, jws: [head, body, "AAAA"].join(".") })).toMatchObject({
    disposition: "rejected",
    reason: "source-not-authoritative",
  });
  const answered = await first();
  expect(answered.outbound).toHaveLength(sent);
  if (!sent) expect(answered).toMatchObject(unbound);
  expect((await second()).outbound).toHaveLength(1);
});

it.each([
  ["at the cutoff", "compact", 0, "answer:party", 0],
  ["at the cutoff", "document", 0, "answer:party", 0],
  ["later than the cutoff", "compact", -1, "answer:party", 1],
  ["at the time of the cutoff, in a scope after it", "compact", 0, "answer:aaa", 1],
] as const)("binds no reply to a key whose answer may be forgotten: one signed %s (%s)", async (_, form, ms, name, sent) => {
  const f = await fixture();
  const issuedAt = f.now().toISOString();
  const backing = [{ name: "answer:party", claims: ["claim-a"], issuedAt, key: "the-key" }];
  f.resolve.mockResolvedValue({ ok: true, key: f.key, backing });
  const first = await f.opened(1);
  // A lookup that failed says so too: the memory may have changed since the last one.
  (form === "compact" ? f.resolve : f.resolveDeclared).mockResolvedValue({
    ok: false,
    reason: "lookup-failed",
    forgotten: {
      name,
      claim: "claim-a",
      issuedAt: new Date(Date.parse(issuedAt) + ms).toISOString(),
    },
  });
  const wire = await signedAs(f, form, f.message(2));
  expect(await f.runtime.receive(wire)).toMatchObject({ disposition: "rejected" });
  const answered = await first();
  expect(answered.outbound).toHaveLength(sent);
  if (!sent) expect(answered).toMatchObject(unbound);
});

const revoked = { ok: false, reason: "unknown-key", revoked: true };

it("stops writing to a key once its directory withdraws it, unless the message is a forgery", async () => {
  const f = await fixture();
  const [first, second, third] = [await f.opened(1), await f.opened(2), await f.opened(3)];
  f.resolve.mockResolvedValue(revoked);
  const genuine = await f.signed(4);
  const [head, body, proof] = genuine.jws.split(".");
  const forged = {
    ...genuine,
    jws: [head, body, [...required(proof)].reverse().join("")].join("."),
  };
  expect(await f.runtime.receive(forged)).toMatchObject({ reason: "unknown-key" });
  expect((await first()).outbound).toHaveLength(1);

  // The holder of the key wrote, and the directory has withdrawn it.
  expect(await f.runtime.receive(genuine)).toMatchObject({ reason: "unknown-key" });
  expect(await second()).toMatchObject(unbound);
  expect(await third()).toMatchObject(unbound);
});

it.each([
  ["no lookup", undefined, principal.actor],
  ["a lookup that failed", { ok: false, reason: "lookup-failed" }, principal.actor],
  ["a directory without an entry", { ok: false, reason: "unknown-key" }, principal.actor],
  ["a withdrawal, on a message to someone else", revoked, "urn:agent:someone-else"],
])("keeps writing to a verified key after %s", async (_, answer, to) => {
  const f = await fixture();
  const write = await f.opened(1);
  f.resolve.mockResolvedValue(answer);
  // Anyone who holds this message can hand it over: it proves the sender signed it, no more.
  const message = { ...f.message(2), to: { actor: to } };
  expect(await f.runtime.receive(await craftSigned(f.peer, message))).toMatchObject({
    disposition: "rejected",
  });
  expect((await write()).outbound).toHaveLength(1);
});

it("writes to a key without a stated window only until the message it verified expires", async () => {
  const f = await fixture();
  const [first, second] = [await f.opened(1), await f.opened(2)];
  f.advance(3600_000 - 1);
  expect((await first()).outbound).toHaveLength(1);
  f.advance(1);
  expect(await second()).toMatchObject(unbound);
});

it("does not shorten a binding with a later message that expires sooner", async () => {
  const f = await fixture();
  const write = await f.opened(1);
  const { conversation } = f.message(1);
  const sooner = new Date(f.now().getTime() + 1000).toISOString();
  await f.runtime.receive(
    await craftSigned(f.peer, { ...f.message(2), conversation, expiresAt: sooner }),
  );
  f.advance(1000);
  expect((await write()).outbound).toHaveLength(1);
});

it("gives the key seam a signed document's declared sender, party and purpose", async () => {
  const f = await fixture();
  const purpose = "urn:purpose:catalogue";
  const message = { ...f.message(1), body: { ...f.message(1).body, purpose } };
  const packet = await writeMessagePacket(MessageNode.toNode(message as never), {
    suite: "jws",
    key: f.peer.actorKey,
    verificationMethod: `urn:awp:key:${f.peer.actorKey.kid}`,
    created: message.createdAt,
  });
  expect(await f.runtime.receive(packet)).toMatchObject({ reason: "unknown-key" });
  expect(f.resolveDeclared).toHaveBeenCalledExactlyOnceWith(
    message.configuration,
    f.peer.actorKey.kid,
    { actor: sender.actor, onBehalfOf: sender.party, purpose },
  );
});

it("reads the purpose of proposed terms as a hint, and nothing from a malformed document", async () => {
  const f = await fixture();
  const terms = { purpose: "urn:purpose:catalogue" };
  const message = {
    ...f.message(1),
    kind: "propose",
    body: { operation, terms, termsDigest: digestOf(terms), round: 1 },
  };
  const packet = await writeMessagePacket(MessageNode.toNode(message as never), {
    suite: "jws",
    key: f.peer.actorKey,
    verificationMethod: `urn:awp:key:${f.peer.actorKey.kid}`,
    created: message.createdAt,
  });
  expect(declaredRouting(packet)).toEqual({
    actor: sender.actor,
    onBehalfOf: sender.party,
    purpose: terms.purpose,
  });
  expect(declaredRouting({ ...packet, jsonld: "[]" })).toEqual({});
});
