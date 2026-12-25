// AUTHORED-BY Claude Opus 5.6 (sst-ans.290)
import { expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { type PinnedKey, TrustStore } from "../src/mechanisms/trust.js";
import { MessageNode } from "../src/model/message-nodes.js";
import { craftSigned } from "../src/scenarios/common.js";
import { declaredRouting, writeMessagePacket } from "../src/wire/message-packet.js";
import {
  controlsFixture,
  operation,
  principal,
  required,
  sender,
} from "./helpers/runtime-controls.js";

/** A receiver that holds no pin for the sender; a directory vouches for the sender's key. */
async function fixture(window: Partial<PinnedKey> = {}) {
  const resolveDeclared = vi.fn();
  const resolve = vi.fn();
  const f = await controlsFixture();
  const data = required(f.cast.trust.get(principal.name));
  const key = required(data.keys.find((k) => k.role === "actor" && k.subject === sender.actor));
  const trust = await TrustStore.load({ ...data, keys: data.keys.filter((k) => k !== key) });
  const runtime = await f.make({
    trust,
    gates: {
      sink: f.trace.sink(principal.name),
      // The own list accepts the party, so only its unpinned key can stop a message to it.
      resolver: f.cast.ownListResolver(principal.name, await TrustStore.load(data)),
      webId: {
        resolve,
        resolveDeclared,
        recipient: async () => undefined,
      },
    },
  });
  resolve.mockResolvedValue({ ok: true, key: { ...key, ...window } });
  // Admit a request and leave it open; the returned function sends its answer later.
  const opened = async (i: number) => {
    f.onInvoke.mockReturnValueOnce({ type: "none" } as never);
    const step = await runtime.receive(await f.signed(i));
    expect(step).toMatchObject({ disposition: "accepted", outbound: [] });
    const conversation = required(step.conversation);
    const ref = required(step.messageId);
    return () =>
      runtime.sendMessage(conversation, {
        kind: "deliver",
        body: { ref, operation, output: {}, basis: { kind: "invocation", invocation: ref } },
        intent: {
          action: "use",
          operation: operation.id,
          target: operation.id,
          recipient: sender.party,
          conversation,
          parameters: {},
        },
      });
  };
  return { ...f, runtime, resolve, resolveDeclared, opened };
}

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

it("does not answer once the verified key's window has closed", async () => {
  const f = await fixture({ validUntil: "2026-11-13T09:00:01.000Z" });
  const answer = required(f.onInvoke.getMockImplementation());
  f.onInvoke.mockImplementationOnce((ctx) => {
    f.advance(1000);
    return answer(ctx);
  });
  const result = await f.runtime.receive(await f.signed(1));
  expect(f.onInvoke).toHaveBeenCalledOnce();
  expect(result.outbound).toEqual([]);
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
