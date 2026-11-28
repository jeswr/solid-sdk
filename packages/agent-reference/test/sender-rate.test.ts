// AUTHORED-BY Codex GPT-6.2 Sol
import { expect, it, vi } from "vitest";
import { InboundGate } from "../src/gates/inbound.js";
import { signCompact } from "../src/mechanisms/jws.js";
import { TYP } from "../src/mechanisms/statements.js";
import { testKey } from "../src/reference/keys.js";
import { controlsFixture, required } from "./helpers/runtime-controls.js";

it("counts by verified key across carriage hints, short-circuits and slides the window across restart", async () => {
  const f = await controlsFixture();
  const limits = { maxMessagesPerSenderWindow: 2, senderWindowMs: 1000 };
  let runtime = await f.make({ limits });
  expect((await runtime.receive(await f.signed(1))).admitted).toBe(true);
  f.advance(500);
  expect((await runtime.receive(await f.signed(2), { binding: "other" })).admitted).toBe(true);
  runtime = await f.make({ limits });
  const verify = vi.spyOn(InboundGate.prototype, "verifyIntegrity");
  try {
    const blocked = await runtime.receive(await f.signed(3));
    expect(blocked).toMatchObject({
      disposition: "rejected",
      reason: "bounds-exceeded",
      outbound: [],
    });
    expect(blocked.detail).toBeUndefined();
    expect(verify).not.toHaveBeenCalled();
    expect(f.onInvoke).toHaveBeenCalledTimes(2);
    expect(f.trace.events()).toContainEqual(
      expect.objectContaining({
        part: "inbound-gate",
        verdict: "fail",
        reason: "bounds-exceeded",
      }),
    );
    f.advance(500);
    expect((await runtime.receive(await f.signed(4))).admitted).toBe(true);
    expect((await runtime.receive(await f.signed(5))).reason).toBe("bounds-exceeded");
  } finally {
    verify.mockRestore();
  }
});

it("shares a small bucket across untrusted keys and unsigned messages while allowing a pinned sender", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({ limits: { maxMessagesPerSenderWindow: 2 } });
  for (let i = 1; i <= 2; i++) await runtime.receive(f.unsigned(i));
  const verify = vi.spyOn(InboundGate.prototype, "verifyIntegrity");
  try {
    for (let i = 3; i < 35; i++) {
      const key = await testKey(`fictional-unknown-sender-${i}`);
      const wire = {
        format: "awp-jws-compact/0.1",
        jws: await signCompact(key, TYP.message, f.message(i)),
      };
      expect((await runtime.receive(wire, { binding: `invented-${i}` })).reason).toBe(
        "bounds-exceeded",
      );
    }
    expect((await runtime.receive(f.unsigned(35))).reason).toBe("bounds-exceeded");
    expect(verify).not.toHaveBeenCalled();
    expect((await runtime.receive(await f.signed(36))).admitted).toBe(true);
  } finally {
    verify.mockRestore();
  }
});

it("shares a thumbprint window between compact JWS and RDF Data Integrity", async () => {
  const f = await controlsFixture();
  const { CONFIG_AUTHENTICITY_DI, CONFIG_ED25519 } = await import(
    "../src/profile/configurations.js"
  );
  const { MessageNode } = await import("../src/model/message-nodes.js");
  const { sign } = await import("../src/wire/authenticity.js");
  const { writeAttachmentDocument } = await import("../src/wire/attachments.js");
  const message = { ...f.message(2), configuration: CONFIG_AUTHENTICITY_DI } as Parameters<
    typeof MessageNode.toNode
  >[0];
  const document = await writeAttachmentDocument(MessageNode.toNode(message));
  const packet = {
    format: "awp-jsonld/0.1",
    jsonld: JSON.stringify(
      await sign(document.document, {
        suite: "data-integrity",
        key: f.peer.actorKey,
        verificationMethod: `urn:awp:key:${f.peer.actorKey.kid}`,
        created: f.now().toISOString(),
      }),
    ),
    attachments: document.attachments,
  };
  const runtime = await f.make({
    accepted: [CONFIG_ED25519, CONFIG_AUTHENTICITY_DI],
    limits: { maxMessagesPerSenderWindow: 1, senderWindowMs: 1000 },
  });
  expect((await runtime.receive(await f.signed(1))).admitted).toBe(true);
  const verify = vi.spyOn(InboundGate.prototype, "verifyIntegrity");
  try {
    expect((await runtime.receive(packet)).reason).toBe("bounds-exceeded");
    expect(verify).not.toHaveBeenCalled();
    f.advance(1000);
    const result = await runtime.receive(packet);
    expect(result.reason).not.toBe("unknown-key");
    expect(result.reason).not.toBe("bad-signature");
    expect(f.store.load().senderWindows?.[`key:${f.peer.actorKey.kid}`]).toHaveLength(1);
  } finally {
    verify.mockRestore();
  }
});

it("bounds the number of verified key buckets and frees expired slots", async () => {
  const f = await controlsFixture();
  const { MAX_SENDER_BUCKETS } = await import("../src/core/limits.js");
  const { TrustStore } = await import("../src/mechanisms/trust.js");
  const anchors = required(f.cast.trust.get("receiver"));
  const keys = await Promise.all(
    Array.from({ length: MAX_SENDER_BUCKETS + 1 }, (_, i) =>
      testKey(`fictional-verified-sender-${i}`),
    ),
  );
  const actor = (i: number) => `urn:agent:fictional-${i}`;
  const trust = await TrustStore.load({
    ...anchors,
    keys: [
      ...anchors.keys,
      ...keys.map((key, i) => ({
        role: "actor",
        subject: actor(i),
        kid: key.kid,
        alg: key.alg,
        publicJwk: key.publicJwk,
      })),
    ],
  });
  const runtime = await f.make({ trust, limits: { senderWindowMs: 1000 } });
  const message = async (i: number) => {
    const body = {
      ...f.message(i),
      from: { actor: actor(i) },
      to: { actor: "urn:agent:elsewhere" },
    };
    return {
      format: "awp-jws-compact/0.1",
      jws: await signCompact(required(keys[i]), TYP.message, body),
    };
  };
  for (let i = 0; i < MAX_SENDER_BUCKETS; i++)
    expect((await runtime.receive(await message(i))).reason).toBe("wrong-audience");
  const extra = await message(MAX_SENDER_BUCKETS);
  expect((await runtime.receive(extra)).reason).toBe("bounds-exceeded");
  expect(Object.keys(f.store.load().senderWindows ?? {})).toHaveLength(MAX_SENDER_BUCKETS);
  f.advance(1000);
  expect((await runtime.receive(extra)).reason).toBe("wrong-audience");
  expect(Object.keys(f.store.load().senderWindows ?? {})).toHaveLength(1);
});
