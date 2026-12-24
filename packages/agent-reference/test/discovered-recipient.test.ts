// AUTHORED-BY Claude Opus 5.6 (sst-ans.290)
import { expect, it, vi } from "vitest";
import { digestOf } from "../src/core/canonical.js";
import { type PinnedKey, TrustStore } from "../src/mechanisms/trust.js";
import { MessageNode } from "../src/model/message-nodes.js";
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
        resolve: async () => ({ ok: true, key: { ...key, ...window } }),
        resolveDeclared,
        recipient: async () => undefined,
      },
    },
  });
  return { ...f, runtime, resolveDeclared };
}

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
