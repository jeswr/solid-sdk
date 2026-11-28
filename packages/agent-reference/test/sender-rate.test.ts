// AUTHORED-BY Codex GPT-6.2 Sol
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it, vi } from "vitest";
import { InboundGate } from "../src/gates/inbound.js";
import { peekHeader, signCompact } from "../src/mechanisms/jws.js";
import { TYP } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { MessageNode } from "../src/model/message-nodes.js";
import { testKey } from "../src/reference/keys.js";
import { FileLedger } from "../src/store/ledger.js";
import { FileStateStore } from "../src/store/state.js";
import { writeMessagePacket } from "../src/wire/message-packet.js";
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

it("throttles forged pinned and recently verified hints without disabling their real senders", async () => {
  const f = await controlsFixture();
  const key = await testKey("fictional-discovered-sender");
  const actor = "urn:agent:fictional-discovered";
  const resolve = vi.fn(async (jws: string) =>
    peekHeader(jws).kid === key.kid
      ? {
          ok: true as const,
          key: {
            kid: key.kid,
            alg: key.alg,
            publicJwk: key.publicJwk,
            role: "actor" as const,
            subject: actor,
          },
        }
      : undefined,
  );
  const resolveDeclared = vi.fn(async () => undefined);
  const runtime = await f.make({
    limits: { maxMessagesPerSenderWindow: 2 },
    gates: { webId: { ...compactDirectory(resolve), resolveDeclared } },
  });
  const discovered = (i: number, signingKey = key) =>
    compact(signingKey, {
      ...f.message(i),
      from: { actor },
      to: { actor: "urn:agent:elsewhere" },
    });
  expect((await runtime.receive(await discovered(1))).reason).toBe("wrong-audience");
  const outsider = await testKey("fictional-forger");
  const pinnedForgery = { ...outsider, kid: f.peer.actorKey.kid };
  const discoveredForgery = { ...outsider, kid: key.kid };
  for (let i = 2; i < 4; i++)
    expect((await runtime.receive(await compact(pinnedForgery, f.message(i)))).reason).toBe(
      "bad-signature",
    );
  resolve.mockClear();
  const verify = vi.spyOn(InboundGate.prototype, "verifyIntegrity");
  try {
    for (let i = 4; i < 24; i++) {
      const wire =
        i % 2 ? await discovered(i, discoveredForgery) : await compact(pinnedForgery, f.message(i));
      expect(await runtime.receive(wire)).toMatchObject({
        reason: "bounds-exceeded",
        outbound: [],
      });
    }
    const native = f.message(26);
    const packet = await writeMessagePacket(
      MessageNode.toNode({
        ...native,
        kind: "invoke",
        body: { ...native.body, basis: { kind: "public" }, input: { label: "x".repeat(12_000) } },
      }),
      {
        suite: "jws",
        key: f.peer.actorKey,
        verificationMethod: `urn:awp:key:${f.peer.actorKey.kid}`,
        created: f.now().toISOString(),
      },
    );
    expect(packet.attachments.length).toBeGreaterThan(0);
    expect((await runtime.receive({ ...packet, attachments: [] })).reason).toBe("bounds-exceeded");
    expect(resolve).not.toHaveBeenCalled();
    expect(resolveDeclared).not.toHaveBeenCalled();
    expect(verify).not.toHaveBeenCalled();
    expect((await runtime.receive(await f.signed(24))).admitted).toBe(true);
    expect((await runtime.receive(await discovered(25))).reason).toBe("wrong-audience");
  } finally {
    verify.mockRestore();
  }
});

it("uses a separate quota for replays instead of charging the verified sender", async () => {
  const f = await controlsFixture();
  const limits = { maxMessagesPerSenderWindow: 3 };
  let runtime = await f.make({ limits });
  const first = await f.signed(1);
  const admitted = await runtime.receive(first);
  expect(admitted.admitted).toBe(true);
  for (let i = 0; i < 2; i++)
    expect(await runtime.receive({ ...first })).toMatchObject({
      disposition: "duplicate",
      outbound: admitted.outbound,
    });
  expect((await runtime.receive(await f.signed(2))).admitted).toBe(true);
  expect((await runtime.receive(await f.signed(3))).admitted).toBe(true);
  runtime.close();
  runtime = await f.make({ limits });
  expect(await runtime.receive({ ...first })).toMatchObject({
    disposition: "duplicate",
    outbound: admitted.outbound,
  });
  const verify = vi.spyOn(InboundGate.prototype, "verifyIntegrity");
  try {
    expect((await runtime.receive({ ...first })).reason).toBe("bounds-exceeded");
    expect(verify).not.toHaveBeenCalled();
  } finally {
    verify.mockRestore();
  }
});

it("does no writes on rate refusal and flushes unsaved counters on normal close", async () => {
  const f = await controlsFixture();
  const limits = { maxMessagesPerSenderWindow: 2, senderWindowMs: 1_000 };
  const dir = mkdtempSync(join(tmpdir(), "sender-rate-"));
  const statePath = join(dir, "state.nq");
  const ledgerPath = join(dir, "ledger.nq");
  let store = new FileStateStore(statePath);
  let ledger = new FileLedger(ledgerPath);
  const options = () => ({ limits, store, ledger });
  try {
    let runtime = await f.make(options());
    const save = vi.spyOn(store, "save");
    const append = vi.spyOn(ledger, "append");
    const mail = { from: "fictional@example.invalid", text: "Hello", purpose: "urn:purpose:test" };
    expect((await runtime.receiveEmail(mail)).reason).toBe("source-unknown");
    expect((await runtime.receiveEmail(mail)).reason).toBe("source-unknown");
    expect(save).not.toHaveBeenCalled();
    append.mockClear();
    for (let i = 0; i < 10; i++)
      expect((await runtime.receiveEmail(mail)).reason).toBe("bounds-exceeded");
    expect(save).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
    runtime.close();
    expect(save).toHaveBeenCalledTimes(1);
    expect(append).toHaveBeenCalledTimes(1);
    expect(ledger.entries().at(-1)?.record).toMatchObject({
      type: "rejection",
      reason: "bounds-exceeded",
      count: 10,
    });
    store = new FileStateStore(statePath);
    ledger = new FileLedger(ledgerPath);
    runtime = await f.make(options());
    expect((await runtime.receiveEmail(mail)).reason).toBe("bounds-exceeded");
    f.advance(1_000);
    expect((await runtime.receiveEmail(mail)).reason).toBe("source-unknown");
    runtime.close();
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it("separates unsigned and signed traffic and remembers a verified key after its window expires", async () => {
  const f = await controlsFixture();
  const key = await testKey("fictional-quiet-sender");
  const actor = "urn:agent:fictional-quiet";
  const resolve = vi.fn(async (jws: string) =>
    jws.startsWith(hint)
      ? {
          ok: true as const,
          key: {
            kid: key.kid,
            alg: key.alg,
            publicJwk: key.publicJwk,
            role: "actor" as const,
            subject: actor,
          },
        }
      : undefined,
  );
  const discovered = (i: number) =>
    compact(key, {
      ...f.message(i),
      from: { actor },
      to: { actor: "urn:agent:elsewhere" },
    });
  const first = await discovered(100);
  const hint = `${first.jws.split(".")[0]}.`;
  const runtime = await f.make({
    limits: { maxMessagesPerSenderWindow: 2, senderWindowMs: 1_000 },
    gates: { webId: compactDirectory(resolve) },
  });
  expect((await runtime.receive(f.unsigned(1))).reason).not.toBe("bounds-exceeded");
  expect((await runtime.receive(f.unsigned(2))).reason).not.toBe("bounds-exceeded");
  expect((await runtime.receive(f.unsigned(3))).reason).toBe("bounds-exceeded");
  expect((await runtime.receive(first)).reason).toBe("wrong-audience");
  f.advance(1_000);
  for (let i = 4; i < 6; i++)
    expect(
      (await runtime.receive(await compact(await testKey(`fictional-unknown-${i}`), f.message(i))))
        .reason,
    ).toBe("unknown-key");
  resolve.mockClear();
  for (let i = 6; i < 10; i++)
    expect(
      (await runtime.receive(await compact(await testKey(`fictional-unknown-${i}`), f.message(i))))
        .reason,
    ).toBe("bounds-exceeded");
  expect(resolve).not.toHaveBeenCalled();
  expect((await runtime.receive(await discovered(101))).reason).toBe("wrong-audience");
  expect(
    (
      await runtime.receiveEmail({
        from: "fictional@example.invalid",
        text: "Hello",
        purpose: "urn:purpose:test",
      })
    ).reason,
  ).toBe("source-unknown");
});

function compactDirectory(
  resolve: NonNullable<import("../src/gates/common.js").GateContext["webId"]>["resolve"],
) {
  return { resolve, recipient: async () => undefined };
}

async function compact(key: Awaited<ReturnType<typeof testKey>>, message: object) {
  return { format: "awp-jws-compact/0.1", jws: await signCompact(key, TYP.message, message) };
}

it("shares a thumbprint window between compact JWS and RDF Data Integrity", async () => {
  const f = await controlsFixture();
  const { CONFIG_AUTHENTICITY_DI, CONFIG_ED25519 } = await import(
    "../src/profile/configurations.js"
  );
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

it("reserves pinned slots when the discovered-key table fills and frees expired slots", async () => {
  const f = await controlsFixture();
  const { MAX_SENDER_BUCKETS } = await import("../src/core/limits.js");
  const anchors = required(f.cast.trust.get("receiver"));
  const keys = await Promise.all(
    Array.from({ length: MAX_SENDER_BUCKETS + 1 }, (_, i) =>
      testKey(`fictional-verified-sender-${i}`),
    ),
  );
  const actor = (i: number) => `urn:agent:fictional-${i}`;
  const byKid = new Map(
    keys.map((key, i) => [
      key.kid,
      {
        kid: key.kid,
        alg: key.alg,
        publicJwk: key.publicJwk,
        subject: actor(i),
        role: "actor" as const,
      },
    ]),
  );
  const runtime = await f.make({
    trust: await TrustStore.load(anchors),
    limits: { senderWindowMs: 1000 },
    gates: {
      webId: compactDirectory(async (jws) => {
        const key = byKid.get(peekHeader(jws).kid ?? "");
        return key ? { ok: true, key } : undefined;
      }),
    },
  });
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
  expect((await runtime.receive(await f.signed(1000))).admitted).toBe(true);
  f.advance(1000);
  expect((await runtime.receive(extra)).reason).toBe("wrong-audience");
  expect(Object.keys(f.store.load().senderWindows ?? {})).toHaveLength(1);
});
