// AUTHORED-BY Codex GPT-6.2 Sol
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { mkdtempSync, rmSync } from "fs";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { tmpdir } from "os";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { join } from "path";
import { expect, it, vi } from "vitest";
import { a2aRequest, a2aResponse } from "../src/bindings/a2a.js";
import {
  type ByteMessage,
  copyOf,
  envelopeBytes,
  type HttpExchange,
} from "../src/bindings/bytes.js";
import { writeEmail } from "../src/bindings/email.js";
import { FictionalAuthorizationServer, mcpRequest, mcpResponse } from "../src/bindings/mcp.js";
import { digestBytes } from "../src/core/canonical.js";
import { DEFAULT_LIMITS } from "../src/core/limits.js";
import { verifyCoreRecord } from "../src/engine/core-record.js";
import { Admission, InboundGate } from "../src/gates/inbound.js";
import { peekHeader, signCompact } from "../src/mechanisms/jws.js";
import { TYP } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import { MessageNode } from "../src/model/message-nodes.js";
import { CONFIG_ED25519, CONFIG_WEBID } from "../src/profile/configurations.js";
import { testKey } from "../src/reference/keys.js";
import { signedReadable } from "../src/runtime/carriage-gate.js";
import { FileLedger } from "../src/store/ledger.js";
import { FileStateStore } from "../src/store/state.js";
import { ATTACHMENT_LIMITS } from "../src/wire/attachments.js";
import { carriageBytes } from "../src/wire/carriage.js";
import { decodeJws } from "../src/wire/inspect.js";
import { writeMessagePacket } from "../src/wire/message-packet.js";
import { fixingChecks } from "./helpers/checks-version.js";
import { controlsFixture, principal, required } from "./helpers/runtime-controls.js";

it.each(
  [
    { limits: { maxOpenConversations: 1 }, reason: "capacity" },
    { limits: { maxMessagesPerConversation: 1 }, reason: "protocol-violation" },
  ].flatMap((row) => (["0.1", "0.2"] as const).map((checks) => ({ ...row, checks }))),
)("records one gate refusal for $limits under checks $checks", async ({
  limits,
  reason,
  checks,
}) => {
  const f = await controlsFixture();
  const runtime = await f.make({ limits, gates: { configuration: fixingChecks(checks) } });
  const opening = required((await f.start(runtime)).outbound[0]);
  const message = f.message(1);
  const wire =
    reason === "capacity"
      ? await f.signed(1)
      : await compact(f.peer.actorKey, {
          ...message,
          conversation: opening.conversation,
          kind: "indeterminate",
          body: { ref: opening.id, reason: "missing-context" },
        });
  expect(await runtime.receive(wire)).toMatchObject({ disposition: "rejected", reason });
  const rows = f.ledger
    .entries()
    .map(({ record }) => record)
    .filter((row) => row.messageId === message.id && row.reason === reason);
  expect(rows).toEqual([
    // The first version of the list has no such check, so there is no verdict of it.
    ...(checks === "0.2"
      ? [expect.objectContaining({ type: "gate-check", check: "conversation", verdict: "fail" })]
      : []),
    expect.objectContaining({ type: "gate-decision", outcome: "refuse" }),
  ]);
  runtime.close();
});

it("distinguishes a rate refusal from a permanent size limit", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({ limits: { maxMessagesPerSenderWindow: 1 } });
  const oversized = await compact(f.peer.actorKey, {
    ...f.message(1),
    body: { label: "x".repeat(DEFAULT_LIMITS.maxEnvelopeBytes) },
  });
  const before = f.ledger.entries().length;
  const result = await runtime.receive(oversized);
  const sizeRows = f.ledger.entries().slice(before);
  expect(sizeRows.filter(({ record }) => record.type === "rejection")).toHaveLength(1);
  expect(sizeRows.at(-1)?.record).toMatchObject({
    reason: "bounds-exceeded",
    detail: "JWS too large",
  });
  expect(f.store.load().senderWindows?.unattributed).toHaveLength(1);
  expect(result.reason).toBe("bounds-exceeded");
  expect(result).not.toHaveProperty("rateRefused");
  expect(result).not.toHaveProperty("retryAfter");
  const accepted = await runtime.receive(await f.signed(2));
  expect(accepted.admitted).toBe(true);
  expect(accepted).not.toHaveProperty("rateRefused");
  const proof = vi.spyOn(InboundGate.prototype, "provesSender");
  const integrity = vi.spyOn(InboundGate.prototype, "verifyIntegrity");
  try {
    const rows = f.ledger.entries().length;
    const blocked = await runtime.receive(oversized);
    await runtime.receive(oversized);
    expect(f.ledger.entries()).toHaveLength(rows);
    await runtime.checkpoint();
    expect(f.ledger.entries()).toHaveLength(rows + 1);
    expect(f.ledger.entries().at(-1)?.record).toMatchObject({ type: "rejection", count: 2 });
    expect(blocked.reason).toBe("bounds-exceeded");
    expect(blocked).not.toHaveProperty("rateRefused");
    expect(blocked).not.toHaveProperty("retryAfter");
    expect(proof).not.toHaveBeenCalled();
    expect(integrity).not.toHaveBeenCalled();
  } finally {
    proof.mockRestore();
    integrity.mockRestore();
  }
  expect(await runtime.receive(await f.signed(3))).toMatchObject({
    reason: "bounds-exceeded",
    rateRefused: true,
  });
});

it.each([
  "email",
  "a2a-request",
  "a2a-result",
  "mcp-request",
  "mcp-result",
] as const)("admits %s with an oversized unrelated copy", async (carriage) => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const invocation = f.message(1);
  const packet = await writeMessagePacket(
    MessageNode.toNode({
      ...invocation,
      kind: "invoke",
      body: { ...invocation.body, basis: { kind: "public" } },
    }),
    {
      suite: "jws",
      key: f.peer.actorKey,
      verificationMethod: `urn:awp:key:${f.peer.actorKey.kid}`,
      created: f.now().toISOString(),
    },
  );
  const message = carriageBytes(packet);
  let frame: ByteMessage | HttpExchange;
  let server: FictionalAuthorizationServer | undefined;
  if (carriage === "email") {
    const unselected = carriageBytes({
      ...f.unsigned(2),
      payload: "x".repeat(DEFAULT_LIMITS.maxEnvelopeBytes),
    });
    const readable = await signedReadable(
      packet,
      f.peer.actorKey,
      (id) => id ?? "the represented party",
    );
    const mail = writeEmail(message, readable);
    frame = {
      ...mail,
      bytes: new TextEncoder().encode(
        `X-Unrelated-Copy: ${copyOf(unselected).bytes}\r\n${new TextDecoder().decode(mail.bytes)}`,
      ),
    };
  } else {
    let http: HttpExchange;
    if (carriage === "a2a-request") http = a2aRequest(message, "id", "/a2a");
    else if (carriage === "a2a-result") http = a2aResponse(message, "id", "/a2a");
    else if (carriage === "mcp-result") http = mcpResponse(message, "id");
    else {
      const channel = await carriageChannel();
      server = channel.server;
      http = mcpRequest("tools/call", "id", "/mcp", channel.token, server.resource, message);
    }
    frame = withMetadata(http, nativeCopy("x".repeat(3 * 1024 * 1024)));
  }
  expect(await runtime.receive({ carriage, frame, server })).toMatchObject({ admitted: true });
});

function nativeCopy(jsonld: string): ByteMessage {
  return carriageBytes({ format: "awp-jsonld/0.1", jsonld, attachments: [] });
}

function withMetadata(http: HttpExchange, metadata: ByteMessage): HttpExchange {
  const body = JSON.parse(new TextDecoder().decode(http.body));
  return { ...http, body: envelopeBytes({ ...body, metadata: copyOf(metadata) }) };
}

async function carriageChannel() {
  const server = new FictionalAuthorizationServer(
    "https://channel-authority.example",
    "https://lender.example/mcp",
    await testKey("channel-authority"),
  );
  const grant = server.authorize({ resource: server.resource });
  const token = await server.token({ code: grant.code, resource: server.resource, iss: grant.iss });
  return { server, token };
}

const httpCarriages = ["a2a-request", "a2a-result", "mcp-request", "mcp-result"] as const;

async function httpDelivery(carriage: (typeof httpCarriages)[number], message: ByteMessage) {
  if (carriage === "a2a-request") return { carriage, frame: a2aRequest(message, "id", "/a2a") };
  if (carriage === "a2a-result") return { carriage, frame: a2aResponse(message, "id", "/a2a") };
  if (carriage === "mcp-result") return { carriage, frame: mcpResponse(message, "id") };
  const { server, token } = await carriageChannel();
  return {
    carriage,
    server,
    frame: mcpRequest("tools/call", "id", "/mcp", token, server.resource, message),
  };
}

it.each(
  httpCarriages,
)("measures %s by its HTTP body even if the adapter supplies bytes", async (carriage) => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const delivery = await httpDelivery(carriage, carriageBytes(await f.signed(1)));
  const frame = { ...delivery.frame, bytes: new Uint8Array(2_000_001) };
  expect(await runtime.receive({ ...delivery, frame })).toMatchObject({ admitted: true });
});

it("keeps a long unselected A2A text part malformed without charging it as oversized", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({ limits: { maxMessagesPerSenderWindow: 1 } });
  const message = carriageBytes(await f.signed(1));
  const frame = a2aRequest(message, "id", "/a2a", "x".repeat(17_000));
  expect(frame.body.byteLength).toBeLessThan(DEFAULT_LIMITS.maxEnvelopeBytes);
  expect(await runtime.receive({ carriage: "a2a-request", frame })).toMatchObject({
    disposition: "rejected",
    reason: "malformed",
  });
  expect(f.store.load().senderWindows?.unattributed ?? []).toHaveLength(0);
  expect(
    await runtime.receive({ carriage: "a2a-request", frame: a2aRequest(message, "id", "/a2a") }),
  ).toMatchObject({ admitted: true });
});

it.each(
  httpCarriages,
)("keeps ordinary %s bounds with an over-count metadata packet", async (carriage) => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const delivery = await httpDelivery(carriage, carriageBytes(await f.signed(1)));
  const metadata = carriageBytes({
    format: "awp-jsonld/0.1",
    jsonld: "{}",
    attachments: Array(ATTACHMENT_LIMITS.count + 1).fill({}),
  });
  const frame = withMetadata(delivery.frame, metadata);
  const body = JSON.parse(new TextDecoder().decode(frame.body));
  const withLongNote = { ...frame, body: envelopeBytes({ ...body, note: "x".repeat(17_000) }) };
  expect(await runtime.receive({ ...delivery, frame: withLongNote })).toMatchObject({
    disposition: "rejected",
    reason: "malformed",
  });
});

const carriages = ["direct", "email", ...httpCarriages] as const;

async function delivery(carriage: (typeof carriages)[number], message: ByteMessage) {
  const input =
    carriage === "direct"
      ? message
      : carriage === "email"
        ? { carriage, frame: writeEmail(message, "readable") }
        : await httpDelivery(carriage, message);
  const outer = "frame" in input ? input.frame : input;
  const digest = digestBytes("body" in outer ? outer.body : outer.bytes);
  return { input, digest };
}

async function oversizedPacket(
  carriage: (typeof carriages)[number],
  copy: number,
  byteLength: number,
) {
  const bytes = new Uint8Array(byteLength);
  const attachments = Array.from({ length: ATTACHMENT_LIMITS.count + 1 }, (_, index) => {
    bytes[0] = index + copy;
    return {
      bytes: Buffer.from(bytes).toString("base64"),
      digest: digestBytes(bytes),
      mediaType: "application/octet-stream",
      byteLength,
    };
  });
  const message = carriageBytes({ format: "awp-jsonld/0.1", jsonld: "{}", attachments });
  return delivery(carriage, message);
}

it.each(
  carriages,
)("records the %s frame when decoded JWS exceeds the envelope limit", async (carriage) => {
  const f = await controlsFixture();
  const runtime = await f.make({
    recordPolicy: { period: "P30D" },
    limits: { maxMessagesPerSenderWindow: 1, maxEnvelopeBytes: 1024 },
  });
  const digests = [];
  for (const id of [1, 2]) {
    const wire = await compact(f.peer.actorKey, {
      ...f.message(id),
      body: { label: "x".repeat(2000) },
    });
    const { input, digest } = await delivery(carriage, carriageBytes(wire));
    digests.push(digest);
    expect((await runtime.receive(input)).reason).toBe("bounds-exceeded");
  }
  await runtime.checkpoint();
  const entries = f.ledger.entries();
  expect(entries.map(({ record }) => record)).toContainEqual(
    expect.objectContaining({
      type: "gate-decision",
      digestBasis: "frame",
      messageDigest: digests[0],
    }),
  );
  expect(entries.at(-1)?.record).toMatchObject({
    count: 1,
    sizeCount: 1,
    dropped: 0,
    refusals: [{ wireDigest: digests[1] }],
  });
  const { findings } = verifyCoreRecord(entries, f.ledger.head());
  expect(findings.filter(({ problem }) => problem === "subject-placeholder")).toEqual([]);
});

it.each(carriages)("keeps recent oversized %s frame digests in a full window", async (carriage) => {
  const f = await controlsFixture();
  const runtime = await f.make({
    recordPolicy: { period: "P30D" },
    limits: { maxMessagesPerSenderWindow: 1 },
  });
  const refusals = [];
  for (let copy = 0; copy < 66; copy++) {
    const { input, digest } = await oversizedPacket(carriage, copy, 1);
    expect((await runtime.receive(input, { binding: "urn:test:binding" })).reason).toBe(
      "bounds-exceeded",
    );
    if (copy > 0) refusals.push({ wireDigest: digest, at: f.now().toISOString() });
  }
  await runtime.checkpoint();
  expect(f.ledger.entries().at(-1)?.record).toMatchObject({
    count: 65,
    sizeCount: 65,
    dropped: 1,
    refusals: refusals.slice(-64),
  });
});

it.each(
  carriages,
)("enforces envelope and attachment limits for a selected %s packet", async (carriage) => {
  const f = await controlsFixture();
  const runtime = await f.make({ recordPolicy: { period: "P30D" } });
  const digests: string[] = [];
  // Exercise copies on both sides of the ordinary HTTP envelope's string limit.
  for (const [copy, byteLength] of [1, 1, 384].entries()) {
    const { input, digest } = await oversizedPacket(carriage, copy, byteLength);
    digests.push(digest);
    const start = f.ledger.entries().length;
    const result = await runtime.receive(input, { binding: "urn:test:binding" });
    // A large HTTP copy must first pass the ordinary envelope bounds.
    const reason =
      byteLength === 384 && carriage !== "direct" && carriage !== "email"
        ? "malformed"
        : "bounds-exceeded";
    expect(result).toMatchObject({ disposition: "rejected", reason });
    expect(result).not.toHaveProperty("rateRefused");
    expect(result).not.toHaveProperty("retryAfter");
    const rows = f.ledger
      .entries()
      .slice(start)
      .map(({ record }) => record);
    for (const type of ["gate-check", "gate-decision"]) {
      expect(rows).toContainEqual(
        expect.objectContaining({ type, digestBasis: "frame", messageDigest: digest }),
      );
    }
  }
  expect(digests[0]).not.toBe(digests[1]);
  const { findings } = verifyCoreRecord(f.ledger.entries(), f.ledger.head());
  expect(findings.filter(({ problem }) => problem === "subject-placeholder")).toEqual([]);
});

it.each([
  "legacy",
  "native",
  "native packet",
  "email",
  "email message copy",
  "a2a-request",
  "a2a-result",
  "mcp-request",
  "mcp-result",
  "mcp text copy",
] as const)("charges oversized %s carriage once and batches subsequent size refusals", async (kind) => {
  const f = await controlsFixture();
  const runtime = await f.make({
    recordPolicy: { period: "P30D" },
    limits: { maxMessagesPerSenderWindow: 1 },
  });
  const native = nativeCopy("x".repeat(3 * 1024 * 1024));
  // A readable native copy allows the wider envelope bounds even when the selected copy fails.
  const metadata = nativeCopy("{}");
  let wrapper: unknown = native;
  if (kind === "legacy") {
    wrapper = carriageBytes(
      await compact(f.peer.actorKey, {
        ...f.message(1),
        body: { label: "x".repeat(DEFAULT_LIMITS.maxEnvelopeBytes) },
      }),
    );
  } else if (kind === "native packet") {
    wrapper = { ...native, bytes: new Uint8Array(12 * 1024 * 1024 + 1) };
  } else if (kind === "email") {
    wrapper = { carriage: kind, frame: writeEmail(native, "readable") };
  } else if (kind === "email message copy") {
    const message = carriageBytes({
      ...f.unsigned(1),
      payload: "x".repeat(DEFAULT_LIMITS.maxEnvelopeBytes),
    });
    wrapper = { carriage: "email", frame: writeEmail(message, "readable") };
  } else if (kind === "a2a-request" || kind === "a2a-result") {
    const send = kind === "a2a-request" ? a2aRequest : a2aResponse;
    wrapper = { carriage: kind, frame: withMetadata(send(native, "id", "/a2a"), metadata) };
  } else if (kind === "mcp-request") {
    const { server, token } = await carriageChannel();
    wrapper = {
      carriage: kind,
      server,
      frame: withMetadata(
        mcpRequest("tools/call", "id", "/mcp", token, server.resource, native),
        metadata,
      ),
    };
  } else if (kind === "mcp-result") {
    const frame = mcpResponse(native, "id");
    const body = JSON.parse(new TextDecoder().decode(frame.body));
    // Send only the structured copy to exercise its bound independently of the text limit.
    body.result.content = [];
    wrapper = {
      carriage: kind,
      frame: withMetadata({ ...frame, body: envelopeBytes(body) }, metadata),
    };
  } else if (kind === "mcp text copy") {
    const message = nativeCopy("x".repeat(1_000_000));
    wrapper = { carriage: "mcp-result", frame: mcpResponse(message, "id") };
  }
  const refuse = async () => {
    const result = await runtime.receive(wrapper);
    expect(result).toMatchObject({ disposition: "rejected", reason: "bounds-exceeded" });
    expect(result).not.toHaveProperty("rateRefused");
    expect(result).not.toHaveProperty("retryAfter");
  };
  await refuse();
  expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({ type: "gate-check", digestBasis: "observation" }),
  );
  expect(f.store.load().senderWindows?.unattributed).toHaveLength(1);
  const rows = f.ledger.entries().length;
  for (let i = 0; i < 10; i++) await refuse();
  expect(f.ledger.entries()).toHaveLength(rows);
  await runtime.checkpoint();
  expect(f.ledger.entries()).toHaveLength(rows + 1);
  expect(f.ledger.entries().at(-1)?.record).toMatchObject({
    type: "rejection",
    count: 10,
    sizeCount: 10,
    dropped: 10,
    refusals: [],
  });
});

it("charges oversized unsigned mail even when the size refusal takes priority", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({ limits: { maxMessagesPerSenderWindow: 1 } });
  const mail = { from: "fictional@example.invalid", purpose: "urn:purpose:test" };
  const before = f.ledger.entries().length;
  const refuse = async (text: string) => {
    const result = await runtime.receiveEmail({ ...mail, text });
    expect(result.reason).toBe("bounds-exceeded");
    expect(result).not.toHaveProperty("rateRefused");
    expect(result).not.toHaveProperty("retryAfter");
  };
  await refuse("é".repeat(16_385));
  expect(
    f.ledger
      .entries()
      .slice(before)
      .map(({ record }) => record),
  ).toMatchObject([
    { type: "gate-check", reason: "bounds-exceeded" },
    { type: "gate-decision", outcome: "refuse", reason: "bounds-exceeded" },
  ]);
  const rows = f.ledger.entries().length;
  await refuse("x".repeat(32_769));
  await refuse("x".repeat(32_770));
  expect(f.ledger.entries()).toHaveLength(rows);
  expect(await runtime.receiveEmail({ ...mail, text: "Hello" })).toMatchObject({
    rateRefused: true,
  });
  await runtime.checkpoint();
  expect(f.ledger.entries()).toHaveLength(rows + 1);
  expect(f.ledger.entries().at(-1)?.record).toMatchObject({ type: "rejection", count: 3 });
});

it("keeps rate digests and both endpoints through a flood of oversized emails", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({ limits: { maxMessagesPerSenderWindow: 1 } });
  const mail = { from: "fictional@example.invalid", purpose: "urn:purpose:test", text: "Hello" };
  await runtime.receiveEmail(mail);
  f.advance(1);
  const firstAt = f.now().toISOString();
  expect(await runtime.receiveEmail(mail)).toMatchObject({ rateRefused: true });
  for (let i = 0; i < 64; i++) {
    f.advance(1);
    await runtime.receiveEmail({ ...mail, text: "x".repeat(32_769) });
  }
  await runtime.checkpoint();
  expect(f.ledger.entries().at(-1)?.record).toMatchObject({
    type: "rejection",
    count: 65,
    dropped: 64,
    firstAt,
    lastAt: f.now().toISOString(),
    sizeCount: 64,
    refusals: [{ wireDigest: digestBytes(mail.text), at: firstAt }],
  });
});

it("moves a re-encoded unsigned retry to the duplicate window", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({ limits: { maxMessagesPerSenderWindow: 2 } });
  const wire = f.unsigned(1);
  expect((await runtime.receive(wire)).admitted).toBe(true);
  expect((await runtime.receive({ ...wire, payload: wire.payload + " " })).disposition).toBe(
    "duplicate",
  );
  expect((await runtime.receive(f.unsigned(2))).admitted).toBe(true);
  expect(f.store.load().senderWindows?.unsigned).toHaveLength(2);
  expect(f.store.load().senderWindows?.duplicate).toHaveLength(1);
});

it("charges a verified key once even when its payload fails schema validation", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({ limits: { maxMessagesPerSenderWindow: 1 } });
  const malformed = await compact(f.peer.actorKey, { ...f.message(1), id: undefined });
  expect((await runtime.receive(malformed)).reason).toBe("malformed");
  expect(f.store.load().senderWindows?.["key:" + f.peer.actorKey.kid]).toHaveLength(1);
  expect(await runtime.receive(await f.signed(2))).toMatchObject({ rateRefused: true });
});

it("uses the byte limit before the full unsigned window for JSON and RDF", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({ limits: { maxMessagesPerSenderWindow: 1 } });
  const payload = "é".repeat(DEFAULT_LIMITS.maxEnvelopeBytes / 2 + 1);
  const unsigned = { ...f.unsigned(1), payload };
  const packet = { format: "awp-jsonld/0.1", jsonld: payload, attachments: [] };
  for (const wire of [unsigned, unsigned, packet, packet]) {
    const result = await runtime.receive(wire);
    expect(result.reason).toBe("bounds-exceeded");
    expect(result).not.toHaveProperty("rateRefused");
    expect(result).not.toHaveProperty("retryAfter");
  }
  expect(await runtime.receive(f.unsigned(2))).toMatchObject({ rateRefused: true });
  expect(f.store.load().senderWindows?.unattributed).toHaveLength(1);
});

it("refuses an oversized settlement receipt at the integrity gate even with a full sender window", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({ limits: { maxMessagesPerSenderWindow: 1 } });
  expect((await runtime.receive(await f.signed(1))).admitted).toBe(true);
  const receipt = await compact(f.peer.actorKey, {
    ...f.message(2),
    kind: "receipt",
    body: {
      ref: "urn:test:payment",
      activity: "urn:test:payment",
      outcome: "completed",
      final: true,
      observed: { note: "x".repeat(DEFAULT_LIMITS.maxEnvelopeBytes) },
    },
  });
  const failed = vi.spyOn(Admission.prototype, "failIntegrity");
  const integrity = vi.spyOn(InboundGate.prototype, "verifyIntegrity");
  try {
    await expect(runtime.admitSettlementMessage(receipt)).rejects.toMatchObject({
      reason: "bounds-exceeded",
    });
    expect(failed).toHaveBeenCalledWith("bounds-exceeded", "JWS too large");
    const rows = f.ledger.entries().length;
    for (let i = 0; i < 2; i++)
      await expect(runtime.admitSettlementMessage(receipt)).rejects.toMatchObject({
        reason: "bounds-exceeded",
      });
    expect(f.ledger.entries()).toHaveLength(rows);
    await runtime.checkpoint();
    expect(f.ledger.entries()).toHaveLength(rows + 1);
    expect(f.ledger.entries().at(-1)?.record).toMatchObject({ type: "rejection", count: 2 });
    expect(integrity).not.toHaveBeenCalled();
  } finally {
    failed.mockRestore();
    integrity.mockRestore();
  }
});

it("persists a settlement evidence-limit refusal and its sender charge across restart", async () => {
  const f = await controlsFixture();
  const dir = mkdtempSync(join(tmpdir(), "settlement-refusal-"));
  const statePath = join(dir, "state.nq");
  const ledgerPath = join(dir, "ledger.nq");
  let store = new FileStateStore(statePath);
  let ledger = new FileLedger(ledgerPath);
  const options = () => ({
    store,
    ledger,
    recordPolicy: { period: "P30D" },
    limits: { maxEvidenceItems: 1 },
  });
  try {
    const runtime = await f.make(options());
    const receipt = await compact(f.peer.actorKey, {
      ...f.message(1),
      kind: "receipt",
      body: {
        ref: "urn:test:payment",
        activity: "urn:test:payment",
        outcome: "completed",
        final: true,
      },
      evidence: [
        { role: "credential", format: "test", value: "first" },
        { role: "credential", format: "test", value: "second" },
      ],
    });
    await expect(runtime.admitSettlementMessage(receipt)).rejects.toMatchObject({
      reason: "bounds-exceeded",
    });
    expect(ledger.entries().map(({ record }) => record)).toContainEqual(
      expect.objectContaining({
        type: "gate-decision",
        outcome: "refuse",
        reason: "bounds-exceeded",
      }),
    );
    // Simulate a stop before the runtime can checkpoint on close.
    store.close();
    store = new FileStateStore(statePath);
    ledger = new FileLedger(ledgerPath);
    const reopened = await f.make(options());
    await reopened.commitBindingEvent({ type: "reopened", binding: "urn:test:binding" });
    expect(ledger.entries().map(({ record }) => record)).toContainEqual(
      expect.objectContaining({
        type: "gate-decision",
        outcome: "refuse",
        reason: "bounds-exceeded",
      }),
    );
    expect(store.load().senderWindows?.[`key:${f.peer.actorKey.kid}`]).toHaveLength(1);
    reopened.close();
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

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
      rateRefused: true,
      retryAfter: new Date(f.now().getTime() + limits.senderWindowMs).toISOString(),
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

it("does not let a forged hint evict a recently verified sender's cached key", async () => {
  const f = await controlsFixture();
  const key = await testKey("fictional-discovered-victim");
  const actor = "urn:agent:fictional-discovered-victim";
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
  const runtime = await f.make({
    limits: { maxMessagesPerSenderWindow: 2 },
    gates: {
      webId: { ...compactDirectory(resolve), resolveDeclared: vi.fn(async () => undefined) },
    },
  });
  const discovered = (i: number, signingKey = key) =>
    compact(signingKey, { ...f.message(i), from: { actor }, to: { actor: "urn:agent:elsewhere" } });
  expect((await runtime.receive(await discovered(1))).reason).toBe("wrong-audience");

  // While the unattributed window is open, a forgery naming the victim's kid fails
  // verification. It is charged to the shared window but must not evict the victim.
  const forged = { ...(await testKey("fictional-evicting-forger")), kid: key.kid };
  expect((await runtime.receive(await discovered(2, forged))).reason).toBe("bad-signature");
  const junk = await testKey("fictional-junk-sender");
  expect((await runtime.receive(await compact(junk, f.message(3)))).reason).toBe("unknown-key");
  expect(
    (await runtime.receive(await compact(await testKey("fictional-junk-2"), f.message(4)))).reason,
  ).toBe("bounds-exceeded");

  // The shared window is full, yet the genuine sender still proves itself locally.
  resolve.mockClear();
  const genuine = await runtime.receive(await discovered(5));
  expect(genuine.reason).not.toBe("bounds-exceeded");
});

it.each([
  "discovered",
  "pinned",
])("throttles a withdrawn %s WebID key without lookups or saves", async (kind) => {
  const f = await controlsFixture();
  const pinned = kind === "pinned";
  const key = pinned ? f.peer.actorKey : await testKey("fictional-revoked-sender");
  const actor = pinned ? f.peer.identity.actor : "https://fictional.example/profile#agent";
  let withdrawn = false;
  const resolveDeclared = vi.fn(async (configuration: unknown, kid: string | undefined) => {
    if (configuration !== CONFIG_WEBID || kid !== key.kid) return undefined;
    if (withdrawn) return { ok: false as const, reason: "lookup-failed" as const };
    return {
      ok: true as const,
      key: {
        kid: key.kid,
        alg: key.alg,
        publicJwk: key.publicJwk,
        subject: actor,
        role: "actor" as const,
      },
    };
  });
  const resolve = (jws: string) =>
    resolveDeclared(decodeJws(jws).payload?.configuration, peekHeader(jws).kid);
  const runtime = await f.make({
    accepted: [CONFIG_ED25519, CONFIG_WEBID],
    limits: { maxMessagesPerSenderWindow: 2, senderWindowMs: 1_000 },
    gates: { webId: { ...compactDirectory(resolve), resolveDeclared } },
  });
  const save = vi.spyOn(f.store, "save");
  const append = vi.spyOn(f.ledger, "append");
  const message = (i: number, configuration = CONFIG_WEBID) => {
    const base = f.message(i);
    return {
      ...base,
      kind: "invoke" as const,
      configuration,
      from: { actor },
      to: { actor: "urn:agent:elsewhere" },
      body: { ...base.body, basis: { kind: "public" as const } },
    };
  };
  expect((await runtime.receive(await compact(key, message(1)))).reason).toBe("wrong-audience");
  expect(resolveDeclared).toHaveBeenCalledWith(CONFIG_WEBID, key.kid);

  withdrawn = true;
  resolveDeclared.mockClear();
  save.mockClear();
  for (let i = 2; i <= 3; i++)
    expect((await runtime.receive(await compact(key, message(i)))).reason).toBe("lookup-failed");
  expect(resolveDeclared).toHaveBeenCalledTimes(2);
  expect(save).toHaveBeenCalledTimes(2);
  expect(f.store.load().senderWindows?.unattributed).toHaveLength(2);

  resolveDeclared.mockClear();
  save.mockClear();
  append.mockClear();
  for (let i = 4; i <= 6; i++) {
    expect.soft(await runtime.receive(await compact(key, message(i)))).toMatchObject({
      reason: "bounds-exceeded",
      outbound: [],
    });
  }
  const packet = await writeMessagePacket(MessageNode.toNode(message(7)), {
    suite: "jws",
    key,
    verificationMethod: `urn:awp:key:${key.kid}`,
    created: f.now().toISOString(),
  });
  expect.soft((await runtime.receive(packet)).reason).toBe("bounds-exceeded");
  if (!pinned) {
    // A stale cache entry would still prove this signature locally under the default
    // configuration, even though that configuration cannot resolve the withdrawn key.
    expect
      .soft((await runtime.receive(await compact(key, message(8, CONFIG_ED25519)))).reason)
      .toBe("bounds-exceeded");
  }
  expect.soft(resolveDeclared.mock.calls.length).toBe(0);
  expect.soft(save.mock.calls.length).toBe(0);
  expect.soft(append.mock.calls.length).toBe(0);

  if (pinned) expect((await runtime.receive(await f.signed(9))).admitted).toBe(true);
  f.advance(1_000);
  expect((await runtime.receive(await compact(key, message(10)))).reason).toBe("lookup-failed");
});

it("evaluates the same delivery again once the lookup of its sender works (TA-20)", async () => {
  const f = await controlsFixture();
  const key = await testKey("fictional-discovered-sender");
  const actor = "https://fictional.example/profile#agent";
  let found = false;
  const resolveDeclared = async (configuration: unknown, kid: string | undefined) => {
    if (configuration !== CONFIG_WEBID || kid !== key.kid) return undefined;
    if (!found) return { ok: false as const, reason: "lookup-failed" as const };
    const { alg, publicJwk } = key;
    return {
      ok: true as const,
      key: { kid: key.kid, alg, publicJwk, subject: actor, role: "actor" as const },
    };
  };
  const resolve = (jws: string) =>
    resolveDeclared(decodeJws(jws).payload?.configuration, peekHeader(jws).kid);
  const runtime = await f.make({
    accepted: [CONFIG_ED25519, CONFIG_WEBID],
    gates: {
      sink: f.trace.sink("receiver"),
      webId: { ...compactDirectory(resolve), resolveDeclared },
    },
  });
  const base = f.message(1);
  const wire = await compact(key, {
    ...base,
    kind: "invoke" as const,
    configuration: CONFIG_WEBID,
    from: { actor },
    body: { ...base.body, basis: { kind: "public" as const } },
  });
  const integrity = () =>
    f.trace
      .events()
      .filter(({ check }) => check === "integrity")
      .map(({ verdict, reason }) => [verdict, reason]);
  expect(await runtime.receive(wire)).toMatchObject({
    disposition: "rejected",
    reason: "lookup-failed",
  });
  expect(integrity()).toEqual([["indeterminate", "lookup-failed"]]);
  expect(f.store.load().seen).toEqual({});
  found = true;
  expect((await runtime.receive(wire)).disposition).not.toBe("duplicate");
  expect(integrity().slice(1)).toEqual([["pass", "intact"]]);
});

it("refuses an exact replay that fails verification after the unattributed window fills", async () => {
  const f = await controlsFixture();
  const limits = { maxMessagesPerSenderWindow: 1 };
  const runtime = await f.make({ limits });
  const wire = await f.signed(1);
  expect((await runtime.receive(wire)).admitted).toBe(true);
  runtime.close();

  const anchors = required(f.cast.trust.get(principal.name));
  const trust = await TrustStore.load({
    ...anchors,
    keys: anchors.keys.filter((key) => key.kid !== f.peer.actorKey.kid),
  });
  const reopened = await f.make({ limits, trust });
  const unknown = await compact(await testKey("fictional-unknown-replay-sender"), f.message(2));
  expect((await reopened.receive(unknown)).reason).toBe("unknown-key");
  expect(f.store.load().senderWindows?.unattributed).toHaveLength(1);

  const save = vi.spyOn(f.store, "save");
  const append = vi.spyOn(f.ledger, "append");
  expect.soft((await reopened.receive(wire)).reason).toBe("bounds-exceeded");
  expect.soft(save.mock.calls.length).toBe(0);
  expect.soft(append.mock.calls.length).toBe(0);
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
    expect(await runtime.receive({ ...first })).toMatchObject({
      reason: "bounds-exceeded",
      rateRefused: true,
    });
    expect(verify).not.toHaveBeenCalled();
  } finally {
    verify.mockRestore();
  }
});

it("keeps exact redelivery windows separate for different verified senders after restart", async () => {
  const f = await controlsFixture();
  const limits = { maxMessagesPerSenderWindow: 2 };
  let runtime = await f.make({ limits });
  const first = await f.signed(1);
  const secondMessage = {
    ...f.message(2),
    from: { actor: principal.actor, onBehalfOf: principal.party },
  };
  const second = await compact(f.receiver.actorKey, secondMessage);
  expect((await runtime.receive(first)).admitted).toBe(true);
  const admitted = await runtime.receive(second);
  expect(admitted.admitted).toBe(true);
  expect(admitted.outbound).toHaveLength(1);
  for (let i = 0; i < 2; i++) expect((await runtime.receive(first)).disposition).toBe("duplicate");
  runtime.close();
  runtime = await f.make({ limits });
  expect((await runtime.receive(first)).reason).toBe("bounds-exceeded");
  const redelivery = await runtime.receive(second);
  expect(redelivery.disposition).toBe("duplicate");
  expect(redelivery.outbound).toEqual(admitted.outbound);
  const reencoded = await compact(
    f.receiver.actorKey,
    Object.fromEntries(Object.entries(secondMessage).reverse()),
  );
  expect(reencoded.jws).not.toBe(second.jws);
  expect((await runtime.receive(reencoded)).disposition).toBe("duplicate");
  expect((await runtime.receive(reencoded)).reason).toBe("bounds-exceeded");
});

it.each([
  "failed verification",
  "duplicate",
] as const)("preserves %s ledger entries through crash recovery", async (kind) => {
  const f = await controlsFixture();
  const dir = mkdtempSync(join(tmpdir(), "sender-rate-recovery-"));
  const statePath = join(dir, "state.nq");
  const ledgerPath = join(dir, "ledger.nq");
  let store = new FileStateStore(statePath);
  let ledger = new FileLedger(ledgerPath);
  try {
    const runtime = await f.make({ store, ledger });
    const first = await f.signed(1);
    expect((await runtime.receive(first)).admitted).toBe(true);
    const checkpoint = required(store.load().ledgerAuditHead);
    const entriesSinceCheckpoint = () => ledger.entries().filter((e) => e.seq > checkpoint.seq);

    if (kind === "failed verification") {
      const key = { ...(await testKey("fictional-crash-test")), kid: f.peer.actorKey.kid };
      const forged = await compact(key, f.message(2));
      expect((await runtime.receive(forged)).reason).toBe("bad-signature");
      expect(entriesSinceCheckpoint().map((e) => e.record)).toEqual([
        expect.objectContaining({ type: "verification", outcome: "invalid" }),
        expect.objectContaining({ type: "gate-check", check: "integrity", verdict: "fail" }),
        expect.objectContaining({ type: "gate-decision", outcome: "refuse" }),
        expect.objectContaining({ type: "rejection", reason: "bad-signature" }),
      ]);
    } else {
      expect((await runtime.receive(first)).disposition).toBe("duplicate");
      expect(entriesSinceCheckpoint().map((e) => e.record)).toContainEqual(
        expect.objectContaining({ type: "duplicate", message: f.message(1).id }),
      );
    }
    const expected = entriesSinceCheckpoint();
    runtime.recordBindingEvent({ type: "uncommitted", binding: "urn:test:binding" });
    // Release the file lock without the checkpoint that AgentRuntime.close() would take.
    store.close();
    store = new FileStateStore(statePath);
    ledger = new FileLedger(ledgerPath);
    const recover = vi.spyOn(ledger, "recoverUncommittedSuffix");
    const reopened = await f.make({ store, ledger });
    await reopened.commitBindingEvent({ type: "reopened", binding: "urn:test:binding" });
    expect(recover).toHaveBeenCalledOnce();
    expect(entriesSinceCheckpoint().slice(0, expected.length)).toEqual(expected);
    expect(ledger.entries().some(({ record }) => record.type === "uncommitted")).toBe(false);
    reopened.close();
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

it("writes pending rate refusals at a checkpoint, so close has nothing left to lose", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({
    limits: { maxMessagesPerSenderWindow: 1, senderWindowMs: 1_000 },
  });
  const mail = { from: "fictional@example.invalid", text: "Hello", purpose: "urn:purpose:test" };
  expect((await runtime.receiveEmail(mail)).reason).toBe("source-unknown");
  expect(await runtime.receiveEmail(mail)).toMatchObject({
    reason: "bounds-exceeded",
    rateRefused: true,
  });
  const refusals = () =>
    f.ledger.entries().filter(({ record }) => record.type === "rejection" && record.count === 1);
  expect(refusals()).toHaveLength(0);
  await runtime.checkpoint();
  expect(refusals()).toHaveLength(1);
  runtime.close();
  expect(refusals()).toHaveLength(1);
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
    const refusals = [];
    for (let i = 0; i < 70; i++) {
      f.advance(1);
      const text = `Hello ${i}`;
      const wire = f.unsigned(i);
      const result =
        i % 2 ? await runtime.receive(wire) : await runtime.receiveEmail({ ...mail, text });
      expect(result.reason).toBe("bounds-exceeded");
      refusals.push({
        wireDigest: digestBytes(i % 2 ? wire.payload : text),
        at: f.now().toISOString(),
      });
    }
    expect(save).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
    runtime.close();
    expect(save).toHaveBeenCalledTimes(1);
    expect(append).toHaveBeenCalledTimes(1);
    store = new FileStateStore(statePath);
    ledger = new FileLedger(ledgerPath);
    expect(ledger.entries().at(-1)?.record).toMatchObject({
      type: "rejection",
      reason: "bounds-exceeded",
      count: 70,
      dropped: 6,
      firstAt: refusals[0]?.at,
      lastAt: refusals.at(-1)?.at,
      sizeCount: 0,
      refusals: refusals.slice(-64),
    });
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
  expect(await runtime.receive(f.unsigned(3))).toMatchObject({
    reason: "bounds-exceeded",
    rateRefused: true,
  });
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
  return {
    format: "awp-jws-compact/0.1" as const,
    jws: await signCompact(key, TYP.message, message),
  };
}

it("shares a thumbprint window between compact JWS and RDF Data Integrity", async () => {
  const f = await controlsFixture();
  const { CONFIG_AUTHENTICITY_DI } = await import("../src/profile/configurations.js");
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

it("judges a message refused for the rate once the window has passed, and then only once", async () => {
  const f = await controlsFixture();
  const runtime = await f.make({ limits: { maxMessagesPerSenderWindow: 1, senderWindowMs: 1000 } });
  expect((await runtime.receive(await f.signed(1))).admitted).toBe(true);
  const late = await f.signed(2);
  const refused = await runtime.receive(late);
  expect(refused).toMatchObject({ reason: "bounds-exceeded" });
  f.advance(Date.parse(required(refused.retryAfter)) - f.now().getTime());
  expect((await runtime.receive(late)).admitted).toBe(true);
  expect((await runtime.receive(late)).disposition).toBe("duplicate");
  expect(f.onInvoke).toHaveBeenCalledTimes(2);
});
