// AUTHORED-BY Codex GPT-6.2 Sol
import { afterAll, beforeAll, expect, it } from "vitest";
import { TrustStore } from "../src/mechanisms/trust.js";
import { CONFIG_ED25519, CONFIG_PUBLIC, CONFIGURATIONS } from "../src/profile/configurations.js";
import { AgentRuntime } from "../src/runtime/agent.js";
import { craftSigned } from "../src/scenarios/common.js";
import { MemoryLedger } from "../src/store/ledger.js";
import { MemoryStateStore } from "../src/store/state.js";
import { BASELINE, baselineRegistry } from "../src/suites/baseline.js";
import { isMessagePacket, packetDocumentDigest } from "../src/wire/message-packet.js";
import {
  controlsFixture,
  operation,
  principal,
  required,
  sender,
} from "./helpers/runtime-controls.js";

const wireId = "urn:test:configuration:signed-jws-0.2";
const configuration = {
  ...BASELINE,
  id: "test-jws/0.2",
  pilotConfiguration: wireId,
  versions: { authenticity: "0.2" },
};
beforeAll(() => {
  Object.defineProperty(CONFIGURATIONS, wireId, {
    configurable: true,
    enumerable: true,
    value: { ...CONFIGURATIONS[CONFIG_ED25519], id: wireId },
  });
});
afterAll(() => {
  Reflect.deleteProperty(CONFIGURATIONS, wireId);
});
const gates = { configuration };

it("selects only implemented jws versions", () => {
  const registry = baselineRegistry();
  expect(registry.configure(configuration).versions).toEqual(configuration.versions);
  expect(registry.check({ ...configuration, versions: { authenticity: "0.3" } })).toMatchObject([
    { layer: "authenticity", problem: "constraint" },
  ]);
});

it("sends a request that only fits short, restores it, and treats the other form as a retry", async () => {
  const f = await controlsFixture();
  const maxEnvelopeBytes = 20_000;
  const receive = () =>
    f.make({
      gates,
      accepted: [wireId],
      limits: { maxEnvelopeBytes, maxMessagesPerSenderWindow: 2 },
    });
  const trust = await TrustStore.load(f.cast.trust.get(sender.name));
  const makeSender = (omitJwsPayload?: boolean) =>
    AgentRuntime.create({
      identity: sender,
      actorKeys: [f.peer.actorKey],
      mandateJws: f.peer.mandateJws,
      representationJws: f.peer.representationJws,
      accepted: [wireId],
      trust,
      limits: { maxEnvelopeBytes },
      now: f.now,
      store: new MemoryStateStore(),
      ledger: new MemoryLedger(),
      handlers: [f.handler],
      gates: { ...gates, resolver: f.cast.ownListResolver(sender.name, trust) },
      omitJwsPayload,
    });
  const tx = await makeSender();
  const send = (input: { label: string }, runtime = tx) =>
    runtime.startInvocation({
      peer: principal,
      operation,
      input,
      basis: { kind: "public" },
      models: [],
      configuration: wireId,
      discover: false,
    });
  const sent = await send({ label: "x".repeat(5000) });
  if (sent.outbound.length === 0) throw new Error(`${sent.reason}: ${sent.detail}`);
  const large = required(sent.outbound[0]);
  if (!isMessagePacket(large.wire)) throw new Error("Expected a native packet");
  const { proof: largeProof, ...largeDocument } = JSON.parse(large.wire.jsonld);
  expect(largeProof.jws.split(".")[1]).toBe("");
  const reassembledBytes =
    Buffer.byteLength(large.wire.jsonld) +
    Buffer.from(JSON.stringify(largeDocument)).toString("base64url").length;
  expect(reassembledBytes).toBeGreaterThan(maxEnvelopeBytes);
  expect(await tx.selfCheck(large.wire)).toMatchObject({ ok: true });
  const rx = await receive();
  const largeResult = await rx.receive(large.wire);
  expect(largeResult).toMatchObject({ admitted: true });
  expect(f.onInvoke).toHaveBeenCalledTimes(1);
  const largeRecord = f.store.load().recordMessages[large.id];
  expect(largeRecord).toBeDefined();

  const small = required((await send({ label: "small" })).outbound[0]);
  if (!isMessagePacket(small.wire)) throw new Error("Expected a native packet");
  const document = JSON.parse(small.wire.jsonld);
  const [header, payload, signature] = document.proof.jws.split(".");
  expect(payload).not.toBe("");
  const smallResult = await rx.receive(small.wire);
  expect(smallResult).toMatchObject({ admitted: true });
  document.proof.jws = `${header}..${signature}`;
  const short = { ...small.wire, jsonld: JSON.stringify(document) };
  expect(await packetDocumentDigest(short, "jws")).toBe(
    await packetDocumentDigest(small.wire, "jws"),
  );

  const restored = await receive();
  expect(await restored.receive(large.wire)).toMatchObject({
    disposition: "duplicate",
    messageId: large.id,
  });
  expect(await restored.receive(short)).toMatchObject({
    disposition: "duplicate",
    messageId: small.id,
  });
  expect(f.store.load().recordMessages[large.id]).toEqual(largeRecord);
  expect(f.onInvoke).toHaveBeenCalledTimes(2);
  const digest = await packetDocumentDigest(small.wire, "jws");
  const checked = f.ledger
    .entries()
    .filter(
      ({ record }) =>
        record.type === "verification" &&
        record.protectedObject === digest &&
        record.outcome === "valid",
    );
  expect(checked).toHaveLength(2);
  const preferred = required((await send({ label: "small" }, await makeSender(true))).outbound[0]);
  if (!isMessagePacket(preferred.wire)) throw new Error("Expected a native packet");
  expect(JSON.parse(preferred.wire.jsonld).proof.jws.split(".")[1]).toBe("");
});

it("uses the receiver's version for the declared wire ID, including on legacy carriage", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({
    accepted: [wireId, CONFIG_PUBLIC],
    gates: {
      configuration: { ...BASELINE, pilotConfiguration: CONFIG_PUBLIC },
      configurations: { [wireId]: configuration },
    },
  });
  expect(
    await runtime.receive(await craftSigned(f.peer, { ...f.message(1), configuration: wireId })),
  ).toMatchObject({
    disposition: "rejected",
    reason: "configuration-mismatch",
  });
});
