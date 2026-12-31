// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09-b)
import { describe, expect, it, vi } from "vitest";
import {
  DIRECT_HTTP_PATH,
  DirectHttpBinding,
  DirectHttpTransportError,
  directHttpRequest,
} from "../src/bindings/direct-http.js";
import { ScenarioDirectHttp } from "../src/engine/carriage.js";
import { MessageNode } from "../src/model/message-nodes.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import type { StepResult } from "../src/runtime/agent.js";
import type { OperationHandler } from "../src/runtime/operations.js";
import { wireDigest } from "../src/runtime/transmission.js";
import { Cast, mandateOf } from "../src/scenarios/common.js";
import { carriageBytes, LEGACY_MEDIA_TYPE } from "../src/wire/carriage.js";
import { alterDocumentForTest } from "../src/wire/document-faults.js";
import { writeMessagePacket } from "../src/wire/message-packet.js";
import { controlsFixture, required } from "./helpers/runtime-controls.js";

const at = "2026-11-13T09:00:00.000Z";
const caller = { name: "caller", actor: "urn:test:caller", party: "urn:test:owner" };
const lender = { name: "lender", actor: "urn:test:lender", party: "urn:test:operator" };
const endpoint = `https://lender.example${DIRECT_HTTP_PATH}`;
const callerEndpoint = `https://caller.example${DIRECT_HTTP_PATH}`;
const operation = { id: "urn:test:allocate-ticket", version: "1" };

async function fixture(refuse = false, http?: ScenarioDirectHttp) {
  const cast = new Cast(() => new Date(at));
  for (const [identity, url] of [
    [caller, callerEndpoint],
    [lender, endpoint],
  ] as const) {
    const agent = await cast.add(
      identity,
      mandateOf(identity.name, [{ type: "permission", action: "use", target: operation.id }]),
      [operation.id],
    );
    cast.agents.set(identity.name, {
      ...agent,
      card: { ...agent.card, endpoints: [http?.endpoint(identity.name) ?? url] },
    });
  }
  cast.introduce(caller.name, lender.name);
  const effect = vi.fn();
  const handler: OperationHandler = {
    description: {
      ...operation,
      label: "Allocate a fictional ticket",
      access: "represented",
      models: [],
      pattern: "invoke",
      roles: ["initiator", "responder"],
      effects: [],
      outcomes: [],
    },
    requiresRepresentation: true,
    intentForInvoke: (ctx) => ({
      action: "use",
      operation: operation.id,
      target: operation.id,
      conversation: ctx.conversation.id,
      recipient: ctx.peer.party,
      parameters: {},
    }),
    onInvoke(ctx) {
      if (refuse) return { type: "refuse", reason: "not-authorised" };
      const count = (ctx.getState<number>("tickets") ?? 0) + 1;
      ctx.setState("tickets", count, null);
      effect(count);
      return {
        type: "deliver",
        output: {},
      };
    },
  };
  const sender = (await cast.runtime(caller.name, [handler])).runtime;
  const receiver = (await cast.runtime(lender.name, [handler])).runtime;
  const observed = vi.fn<(result: StepResult) => void>();
  const server = new DirectHttpBinding(receiver, { onReceive: observed });

  const invoke = async () => {
    const result = await sender.startInvocation({
      peer: lender,
      operation,
      input: {},
      basis: { kind: "represented" },
      models: [],
      discover: false,
      configuration: CONFIG_ED25519,
    });
    const [out] = result.outbound;
    if (out?.kind !== "invoke")
      throw new Error(`Expected an invoke: ${result.reason ?? result.disposition}`);
    return out;
  };
  const sign = (message: Parameters<typeof MessageNode.toNode>[0], party = lender) => {
    const key = cast.get(party.name).actorKey;
    return writeMessagePacket(MessageNode.toNode(message), {
      suite: "jws",
      key,
      verificationMethod: `urn:awp:key:${key.kid}`,
      created: at,
    });
  };
  const outboundReply = () => {
    const reply = observed.mock.calls[0]?.[0].outbound[0];
    if (!reply) throw new Error("The receiver emitted no reply");
    return reply;
  };
  return { sender, receiver, effect, observed, server, invoke, sign, outboundReply };
}

describe("request framing", () => {
  const receive = vi.fn();
  const binding = new DirectHttpBinding(
    {
      receive,
      endpointsFor: () => [],
      replyWithheld: () => undefined,
      transmit: vi.fn(),
    },
    { maxEnvelopeBytes: 16 },
  );
  const request = directHttpRequest(carriageBytes({}));
  const contentType = LEGACY_MEDIA_TYPE;

  it("requires declared HTTPS termination for a non-loopback bind", async () => {
    await expect(binding.listen({ host: "0.0.0.0" })).rejects.toThrow("HTTPS termination");
  });

  it.each([
    ["oversized", { ...request, headers: { ...request.headers, "content-length": "17" } }, 413],
    ["missing length", { ...request, headers: { "content-type": contentType } }, 400],
    [
      "chunked",
      { ...request, headers: { ...request.headers, "transfer-encoding": "chunked" } },
      400,
    ],
    ["wrong method", { ...request, method: "GET" }, 400],
    ["wrong path", { ...request, path: `${DIRECT_HTTP_PATH}?source=other` }, 400],
    ["two lengths", { ...request, headers: { ...request.headers, "Content-Length": "2" } }, 400],
    ["truncated body", { ...request, body: new Uint8Array() }, 400],
    ["cookie", { ...request, headers: { ...request.headers, cookie: "identity=other" } }, 400],
  ] as const)("rejects %s before dispatch", async (_label, input, status) => {
    const response = await binding.handle(input);
    expect(response.status).toBe(status);
    expect(response.body.byteLength).toBe(0);
    expect(receive).not.toHaveBeenCalled();
  });

  it("checks oversized lengths before touching the reader", async () => {
    const read = vi.fn();
    expect(
      await binding.handleBody(
        {
          ...request,
          headers: { ...request.headers, "content-length": "17" },
        },
        read,
      ),
    ).toMatchObject({ status: 413 });
    expect(read).not.toHaveBeenCalled();
  });

  it("bounds a slow body and requests in progress before dispatch", async () => {
    vi.useFakeTimers();
    try {
      const binding = new DirectHttpBinding(
        {
          receive,
          endpointsFor: () => [],
          replyWithheld: () => undefined,
          transmit: vi.fn(),
        },
        { maxInProgress: 1, deadlineMs: 20 },
      );
      const slow = binding.handleBody(
        request,
        (_length, signal) =>
          new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
      );
      expect(await binding.handle(request)).toMatchObject({ status: 503 });
      await vi.advanceTimersByTimeAsync(21);
      expect(await slow).toMatchObject({ status: 408, body: new Uint8Array() });
      expect(receive).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("holds the slot and returns the receive result after the body deadline", async () => {
    const receive = vi.fn(async (): Promise<StepResult> => {
      await new Promise<void>((resolve) => setTimeout(resolve, 40));
      return { disposition: "accepted", outbound: [], decisions: [] };
    });
    const binding = new DirectHttpBinding(
      {
        receive,
        endpointsFor: () => [],
        replyWithheld: () => undefined,
        transmit: vi.fn(),
      },
      { maxInProgress: 1, deadlineMs: 20 },
    );
    vi.useFakeTimers();
    try {
      const responded = vi.fn();
      const delivery = binding.handle(request);
      void delivery.then(responded);
      await vi.advanceTimersByTimeAsync(21);
      expect(receive).toHaveBeenCalledTimes(1);
      expect(responded).not.toHaveBeenCalled();
      expect(await binding.handle(request)).toMatchObject({ status: 503 });
      await vi.advanceTimersByTimeAsync(40);
      expect(await delivery).toMatchObject({ status: 202, body: new Uint8Array() });
    } finally {
      vi.useRealTimers();
    }
  });
});

it("passes exact body bytes and treats a structured header copy as inert", async () => {
  const { receiver, invoke, observed, outboundReply, sign } = await fixture();
  const receive = vi.spyOn(receiver, "receive");
  const binding = new DirectHttpBinding(receiver, { onReceive: observed });
  const out = await invoke();
  const second = await sign({ ...out.message, createdAt: "2026-11-13T09:00:00.001Z" }, caller);
  const message = carriageBytes(out.wire);
  const bytes = new TextEncoder().encode(` \n${new TextDecoder().decode(message.bytes)} \n`);
  const request = directHttpRequest({ ...message, bytes });
  const response = await binding.handle({
    ...request,
    headers: {
      ...request.headers,
      "x-answerable-message": Buffer.from(carriageBytes(second).bytes).toString("base64"),
      "reply-to": "https://other.example/awp/exchange",
    },
  });
  expect(observed).toHaveBeenCalledWith(
    expect.objectContaining({ admitted: true, messageId: out.id }),
  );
  expect(receive.mock.calls[0]?.[0]).toEqual({ bytes, mediaType: message.mediaType });
  expect(response).toMatchObject({
    status: 200,
    body: carriageBytes(outboundReply().wire).bytes,
  });
});

it("gives malformed carriage an empty 400 and a signed refusal an HTTP 200", async () => {
  const { sender, server, invoke } = await fixture(true);
  const out = await invoke();
  const exact = carriageBytes(out.wire);
  expect(
    await server.handle(directHttpRequest({ ...exact, bytes: Uint8Array.of(0xff) })),
  ).toMatchObject({ status: 400, body: new Uint8Array() });
  expect(await server.handle(directHttpRequest(carriageBytes({})))).toMatchObject({
    status: 400,
    body: new Uint8Array(),
  });

  const client = new DirectHttpBinding(sender, { exchange: (_url, req) => server.handle(req) });
  expect(await client.send(out)).toMatchObject({
    response: { status: 200 },
    reply: { admitted: true, kind: "refuse" },
  });
});

it("retries a lost response with the same bytes and leaves exactly one durable effect", async () => {
  const { sender, receiver, server, invoke, observed, effect, sign } = await fixture();
  const out = await invoke();
  const exchange = vi.fn(async (_url: URL, request: ReturnType<typeof directHttpRequest>) => {
    const response = await server.handle(request);
    if (exchange.mock.calls.length === 1) throw new DirectHttpTransportError();
    return response;
  });
  const client = new DirectHttpBinding(sender, { exchange });
  expect(
    await client.send({ ...out, endpoints: ["https://other.example/awp/exchange"] }),
  ).toMatchObject({
    response: { status: 200 },
    reply: { admitted: true, kind: "deliver" },
  });
  expect(exchange).toHaveBeenCalledTimes(2);
  expect(exchange.mock.calls[0]).toEqual(exchange.mock.calls[1]);
  expect(exchange.mock.calls[0]?.[0].href).toBe(endpoint);
  expect(sender.transmissions()).toEqual([
    expect.objectContaining({ messageId: out.id, status: "sent", attempts: 2 }),
  ]);
  expect(receiver.transmissions()).toEqual([
    expect.objectContaining({ status: "sent", attempts: 1 }),
  ]);
  await expect(client.send(out)).rejects.toMatchObject({ status: "duplicate" });
  expect(exchange).toHaveBeenCalledTimes(2);
  const [first, retry] = observed.mock.calls.map(([result]) => result);
  expect(retry).toMatchObject({ disposition: "duplicate", messageId: out.id });
  expect(retry?.outbound[0]?.wire).toEqual(first?.outbound[0]?.wire);

  if (out.message.kind !== "invoke") throw new Error("Expected an invoke");
  const changed = await sign(
    {
      ...out.message,
      createdAt: "2026-11-13T09:00:00.001Z",
    },
    caller,
  );
  await server.handle(directHttpRequest(carriageBytes(changed)));
  expect(observed).toHaveBeenLastCalledWith(
    expect.objectContaining({
      disposition: "rejected",
      reason: "replay-conflict",
    }),
  );
  expect(effect.mock.calls).toEqual([[1]]);
});

it.each([200, 500])("records the signed reply's HTTP %s outcome", async (status) => {
  const { sender, server, invoke } = await fixture();
  const out = await invoke();
  const exchange = vi.fn(async (_url, request) => ({ ...(await server.handle(request)), status }));
  const client = new DirectHttpBinding(sender, { exchange });
  if (status === 500) {
    const receive = vi.spyOn(sender, "receive");
    await expect(client.send(out)).rejects.toThrow("HTTP 500");
    expect(receive).not.toHaveBeenCalled();
  } else
    expect(await client.send(out)).toMatchObject({
      response: { status },
      reply: { admitted: true, kind: "deliver" },
    });
  expect(sender.transmissions()).toEqual([
    expect.objectContaining({
      messageId: out.id,
      status: status === 200 ? "sent" : "uncertain",
      attempts: 1,
    }),
  ]);
  expect(exchange).toHaveBeenCalledTimes(1);
});

it("returns a complete rejection of a retry while the earlier delivery remains unresolved", async () => {
  const { sender, invoke } = await fixture();
  const out = await invoke();
  const response = { status: 503, headers: { "content-length": "0" }, body: new Uint8Array() };
  const exchange = vi.fn(async () => {
    if (exchange.mock.calls.length === 1) throw new DirectHttpTransportError();
    return response;
  });
  expect(await new DirectHttpBinding(sender, { exchange }).send(out)).toEqual({ response });
  expect(sender.transmissions()).toEqual([
    expect.objectContaining({ messageId: out.id, status: "uncertain", attempts: 2 }),
  ]);
  expect(exchange).toHaveBeenCalledTimes(2);
});

it("returns an identical synchronous reply again while disclosure holds and records it once", async () => {
  const { receiver, server, invoke, effect } = await fixture();
  const request = directHttpRequest(carriageBytes((await invoke()).wire));
  const response = await server.handle(request);
  expect(response.status).toBe(200);
  expect(await server.handle(request)).toEqual(response);
  expect(receiver.transmissions()).toEqual([
    expect.objectContaining({ status: "sent", attempts: 1 }),
  ]);
  vi.spyOn(receiver, "disclosureHold").mockReturnValue({ protected: true, holds: false });
  expect(await server.handle(request)).toMatchObject({ status: 202, body: new Uint8Array() });
  expect(receiver.transmissions()).toHaveLength(1);
  expect(effect).toHaveBeenCalledOnce();
});

it("recovers an interrupted synchronous reply across a runtime restart", async () => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const transmit = runtime.transmit.bind(runtime);
  let replyBytes: Uint8Array | undefined;
  let closed = false;
  const interrupt = vi.spyOn(runtime, "transmit").mockImplementation((request, io) =>
    transmit(request, {
      ...io,
      send: async (outbound, lastCheck) => {
        replyBytes = carriageBytes(outbound.wire).bytes;
        const sent = await io.send(outbound, lastCheck);
        runtime.close();
        closed = true;
        return sent;
      },
    }),
  );
  const request = directHttpRequest(carriageBytes(await f.signed(1)));
  expect(await new DirectHttpBinding(runtime).handle(request)).toMatchObject({ status: 200 });
  await vi.waitFor(() => expect(closed).toBe(true));
  expect(Object.values(f.store.load().transmissions)).toMatchObject([
    { status: "attempting", attempts: 1 },
  ]);
  interrupt.mockRestore();
  const restarted = await f.make();
  try {
    const response = await new DirectHttpBinding(restarted).handle(request);
    expect(response.status).toBe(200);
    expect(response.body).toEqual(required(replyBytes));
    await vi.waitFor(() =>
      expect(restarted.transmissions()).toMatchObject([{ status: "sent", attempts: 2 }]),
    );
    expect(f.onInvoke).toHaveBeenCalledOnce();
  } finally {
    restarted.close();
  }
});

it("replays injected packets through the network and transmits the genuine packet in either order", async () => {
  for (const injectedFirst of [true, false]) {
    await using http = new ScenarioDirectHttp();
    let f: Awaited<ReturnType<typeof fixture>>;
    await http.host(caller.name, () => f.sender, false);
    await http.host(lender.name, () => f.receiver, false);
    f = await fixture(false, http);
    try {
      const out = await f.invoke();
      if (out.wire.format !== "awp-jsonld/0.1") throw new Error("Expected a document");
      const injected = { ...out.wire, jsonld: `${out.wire.jsonld}\n` };
      const transmit = vi.spyOn(f.sender, "transmit");
      const receive = vi.spyOn(f.receiver, "receive");
      if (!injectedFirst) await http.deliver(caller.name, lender.name, out);
      await http.deliver(caller.name, lender.name, out, injected);
      await http.deliver(caller.name, lender.name, { ...out, wire: injected }, injected, true);
      expect(transmit).toHaveBeenCalledTimes(injectedFirst ? 0 : 1);
      if (injectedFirst) await http.deliver(caller.name, lender.name, out);
      expect(receive).toHaveBeenCalledTimes(3);
      expect(transmit).toHaveBeenCalledOnce();
      expect(f.sender.transmissions()).toMatchObject([
        { messageId: out.id, wireDigest: wireDigest(out.wire), status: "sent", attempts: 1 },
      ]);
      expect(f.effect).toHaveBeenCalledOnce();
    } finally {
      f.sender.close();
      f.receiver.close();
    }
  }
});

it("stops retrying unresolved deliveries at the runtime's attempt limit", async () => {
  const { sender, invoke } = await fixture();
  const out = await invoke();
  const exchange = vi.fn(async () => {
    throw new DirectHttpTransportError();
  });
  const binding = new DirectHttpBinding(sender, { exchange });
  await expect(binding.send(out)).rejects.toBeInstanceOf(DirectHttpTransportError);
  await expect(binding.send(out)).rejects.toMatchObject({
    status: "refused",
    reason: "attempt-limit",
  });
  expect(exchange).toHaveBeenCalledTimes(3);
  expect(sender.transmissions()).toEqual([
    expect.objectContaining({ messageId: out.id, status: "uncertain", attempts: 3 }),
  ]);
});

it("sends after an endpoint is pinned without ever recording the local refusal as uncertain", async () => {
  const f = await controlsFixture();
  let runtime = await f.make();
  try {
    const out = required((await f.start(runtime)).outbound[0]);
    const response = { status: 202, headers: { "content-length": "0" }, body: new Uint8Array() };
    const exchange = vi.fn(async (url: URL) => {
      expect(url.href).toBe(endpoint);
      return response;
    });
    expect(runtime.endpointsFor(f.peer.identity.actor)).toEqual([]);
    await expect(new DirectHttpBinding(runtime, { exchange }).send(out)).rejects.toThrow(
      "No direct HTTP endpoint pinned for this peer",
    );
    expect(exchange).not.toHaveBeenCalled();
    expect(runtime.transmissions()).toEqual([
      expect.objectContaining({ messageId: out.id, status: "not-sent", attempts: 1 }),
    ]);
    runtime.close();
    f.cast.agents.set(f.peer.identity.name, {
      ...f.peer,
      card: { ...f.peer.card, endpoints: [endpoint] },
    });
    f.cast.pin(f.receiver.identity.name, f.peer.identity.name);
    runtime = await f.make();
    expect(await new DirectHttpBinding(runtime, { exchange }).send(out)).toEqual({ response });
    expect(exchange).toHaveBeenCalledOnce();
    expect(runtime.transmissions()).toEqual([
      expect.objectContaining({ messageId: out.id, status: "sent", attempts: 2 }),
    ]);
    expect(
      f.ledger
        .entries()
        .filter(({ record }) => record.type === "transmission" && record.message === out.id)
        .map(({ record }) => record.status),
    ).toEqual(["attempting", "not-sent", "attempting", "sent"]);
  } finally {
    runtime.close();
  }
});

it.each([
  202, 302, 400, 408, 413, 429, 503,
])("records the complete HTTP %s outcome", async (status) => {
  const { sender, invoke } = await fixture();
  const out = await invoke();
  const response = { status, headers: { "content-length": "0" }, body: new Uint8Array() };
  const exchange = vi.fn(async () => response);
  expect(await new DirectHttpBinding(sender, { exchange }).send(out)).toEqual({ response });
  expect(sender.transmissions()).toEqual([
    expect.objectContaining({
      messageId: out.id,
      status: status === 202 ? "sent" : "not-sent",
      attempts: 1,
    }),
  ]);
  expect(exchange).toHaveBeenCalledOnce();
});

it.each([
  "HTTP 500",
  "malformed response",
])("leaves %s unresolved without retrying", async (fault) => {
  const { sender, invoke } = await fixture();
  const out = await invoke();
  const exchange = vi.fn(async () => ({
    status: fault === "HTTP 500" ? 500 : 200,
    headers: { "content-length": fault === "HTTP 500" ? "0" : "1" },
    body: new Uint8Array(),
  }));
  await expect(new DirectHttpBinding(sender, { exchange }).send(out)).rejects.toThrow();
  expect(sender.transmissions()).toEqual([
    expect.objectContaining({ messageId: out.id, status: "uncertain", attempts: 1 }),
  ]);
  expect(exchange).toHaveBeenCalledOnce();
});

it("records delivery before processing a reply that fails to read", async () => {
  const { sender, server, invoke } = await fixture();
  const out = await invoke();
  vi.spyOn(sender, "receive").mockRejectedValueOnce(new Error("reply reader failed"));
  const exchange = vi.fn((_url: URL, request: ReturnType<typeof directHttpRequest>) =>
    server.handle(request),
  );
  const client = new DirectHttpBinding(sender, { exchange });
  await expect(client.send(out)).rejects.toThrow("reply reader failed");
  expect(sender.transmissions()).toEqual([
    expect.objectContaining({ messageId: out.id, status: "sent", attempts: 1 }),
  ]);
  await expect(client.send(out)).rejects.toMatchObject({ status: "duplicate" });
  expect(exchange).toHaveBeenCalledOnce();
});

it.each([
  "expired",
  "stopped-by-principal",
])("refuses %s before any HTTP request", async (reason) => {
  const f = await controlsFixture();
  const runtime = await f.make();
  const out = required((await f.start(runtime)).outbound[0]);
  if (reason === "expired") f.advance(Date.parse(out.message.expiresAt) - f.now().getTime());
  else await runtime.stop(await f.instruction("stop", 1));
  const exchange = vi.fn();
  const binding = new DirectHttpBinding(
    {
      receive: runtime.receive.bind(runtime),
      endpointsFor: () => [endpoint],
      replyWithheld: runtime.replyWithheld.bind(runtime),
      transmit: runtime.transmit.bind(runtime),
    },
    { exchange },
  );
  await expect(binding.send(out)).rejects.toMatchObject({
    status: "refused",
    reason,
    detail: expect.any(String),
  });
  expect(exchange).not.toHaveBeenCalled();
});

it("never follows a redirect answer or retries an HTTP status", async () => {
  const { sender, invoke } = await fixture();
  const exchange = vi.fn(async () => ({
    status: 302,
    headers: { location: "https://other.example/awp/exchange", "content-length": "0" },
    body: new Uint8Array(),
  }));
  const client = new DirectHttpBinding(sender, { exchange });
  expect(await client.send(await invoke())).toEqual({
    response: expect.objectContaining({ status: 302 }),
  });
  expect(exchange).toHaveBeenCalledTimes(1);
});

it.each([
  "wrong reference",
  "tampered body",
])("rejects a 200 with a %s before admitting its reply", async (fault) => {
  const { sender, server, invoke, sign, outboundReply } = await fixture();
  const out = await invoke();
  const response = await server.handle(directHttpRequest(carriageBytes(out.wire)));
  const reply = outboundReply();
  const wire =
    fault === "wrong reference"
      ? await sign({ ...reply.message, inReplyTo: "urn:test:unrelated" })
      : alterDocumentForTest(reply.wire, "triple-changed");
  const framed = directHttpRequest(carriageBytes(wire));
  const client = new DirectHttpBinding(sender, {
    exchange: async () => ({ ...response, body: framed.body, headers: framed.headers }),
  });
  expect(await client.send(out)).toMatchObject({
    reply: {
      disposition: "rejected",
      reason: fault === "wrong reference" ? "wrong-audience" : "bad-signature",
      outbound: [],
    },
  });
  expect(sender.transmissions()).toEqual([
    expect.objectContaining({ messageId: out.id, status: "sent", attempts: 1 }),
  ]);
  const again = vi.fn(async () => response);
  await expect(new DirectHttpBinding(sender, { exchange: again }).send(out)).rejects.toMatchObject({
    status: "duplicate",
  });
  expect(again).not.toHaveBeenCalled();
  expect(
    await sender.receive(
      { bytes: response.body, mediaType: response.headers["content-type"] },
      {
        binding: "direct-http/0.1",
        directHttp: { replyTo: out.id },
      },
    ),
  ).toMatchObject({ admitted: true, kind: "deliver" });
});

it("accepts a deferred POST only when the signed inReplyTo matches an outbox entry", async () => {
  const { sender, receiver, invoke, sign, observed, outboundReply } = await fixture();
  const server = new DirectHttpBinding(receiver, { onReceive: observed, deferReplies: true });
  const admitted = vi.fn();
  const client = new DirectHttpBinding(sender, {
    onReceive: admitted,
    exchange: (_url, req) => server.handle(req),
  });
  const out = await invoke();
  expect(await client.send(out)).toMatchObject({
    response: { status: 202, body: new Uint8Array() },
  });
  const reply = outboundReply();
  const wrong = await sign({ ...reply.message, inReplyTo: "urn:test:other" });
  await client.handle(directHttpRequest(carriageBytes(wrong)));
  expect(admitted).toHaveBeenLastCalledWith(
    expect.objectContaining({ disposition: "rejected", reason: "wrong-audience" }),
  );
  const deferred = new DirectHttpBinding(receiver, {
    exchange: (url, req) => {
      expect(url.href).toBe(callerEndpoint);
      return client.handle(req);
    },
  });
  await deferred.send(reply);
  expect(admitted).toHaveBeenLastCalledWith(
    expect.objectContaining({ admitted: true, kind: "deliver" }),
  );
});
