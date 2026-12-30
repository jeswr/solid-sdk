// AUTHORED-BY Codex GPT-6.1 Sol
import { envelopeBytes, envelopeJson } from "@jeswr/agent-reference/bindings/bytes";
import { mcpDiscovery, mcpToolList } from "@jeswr/agent-reference/bindings/mcp";
import type { AgentRuntime, OutboundMessage } from "@jeswr/agent-reference/runtime/agent";
import {
  type TransmissionIo,
  TransmissionLastCheckError,
} from "@jeswr/agent-reference/runtime/transmission";
import { createGuardedFetch, type GuardOptions } from "@jeswr/guarded-fetch";
import { expect, it, vi } from "vitest";
import { peerCarriage } from "../src/carriage.js";

const transport = vi.hoisted(() => ({ fetch: vi.fn<NonNullable<GuardOptions["pinningFetch"]>>() }));
vi.mock("@jeswr/guarded-fetch/node", () => ({
  createNodeGuardedFetch: (options: GuardOptions) =>
    createGuardedFetch({
      ...options,
      dnsLookup: async () => [{ address: "1.1.1.1", family: 4 }],
      pinningFetch: transport.fetch,
    }),
}));

it.each([
  "a2a",
  "mcp",
] as const)("fences the %s message request, after MCP discovery", async (kind) => {
  const endpoint = `https://peer.example/${kind}`;
  const out = {
    id: "urn:message:last-check",
    conversation: "urn:conversation:last-check",
    kind: "invoke",
    toActor: "urn:agent:peer",
    endpoints: [endpoint],
    message: {},
    wire: { format: "awp-unsigned-json/0.1", payload: "{}" },
  } as unknown as OutboundMessage;
  const lastCheck = vi.fn(() => {
    throw new TransmissionLastCheckError("expired", "expired during discovery");
  });
  const rt = {
    holdsForAgreementUnder: () => false,
    principalControl: () => ({ stopped: false }),
    transmit: async (_req: unknown, io: TransmissionIo) => {
      await io.send(out, lastCheck);
      return { status: "sent", providerRef: "unused", reconciled: false };
    },
  } as unknown as AgentRuntime;
  const exchange = vi.fn(async (_url, frame) => {
    const request = envelopeJson(frame.body) as { id: string; method: string };
    expect(lastCheck).not.toHaveBeenCalled();
    return {
      ...frame,
      body: envelopeBytes(
        request.method === "server/discover" ? mcpDiscovery(request.id) : mcpToolList(request.id),
      ),
    };
  });
  const route = { actor: out.toActor as string, endpoint };
  const carry = peerCarriage(
    kind === "a2a"
      ? { ...route, kind }
      : {
          ...route,
          kind,
          token: { resource: endpoint, issuer: "https://issuer.example", value: "synthetic" },
        },
    exchange,
  );
  await expect(carry(rt, out)).rejects.toThrow(TransmissionLastCheckError);
  expect(lastCheck).toHaveBeenCalledOnce();
  expect(exchange).toHaveBeenCalledTimes(kind === "mcp" ? 2 : 0);
});

it("fences the default HTTP exchange after DNS and before transport dispatch", async () => {
  const endpoint = "https://peer.example/a2a";
  const out = {
    id: "urn:message:guarded",
    toActor: "urn:agent:peer",
    endpoints: [endpoint],
    message: {},
    wire: { format: "awp-unsigned-json/0.1", payload: "{}" },
  } as unknown as OutboundMessage;
  const lastCheck = vi.fn(() => {
    throw new TransmissionLastCheckError("expired", "expired after DNS");
  });
  const rt = {
    holdsForAgreementUnder: () => false,
    principalControl: () => ({ stopped: false }),
    transmit: async (_req: unknown, io: TransmissionIo) => {
      await io.send(out, lastCheck);
      return { status: "sent", providerRef: "unused", reconciled: false };
    },
  } as unknown as AgentRuntime;
  const carry = peerCarriage({ kind: "a2a", actor: out.toActor as string, endpoint });
  await expect(carry(rt, out)).rejects.toThrow(TransmissionLastCheckError);
  expect(lastCheck).toHaveBeenCalledOnce();
  expect(transport.fetch).not.toHaveBeenCalled();
});

it.each([
  ["an error for an unknown method", 404, { error: { code: -32601, message: "no" } }, "rejected"],
  ["another error", 500, { error: { code: -32603, message: "no" } }, "thrown"],
  ["an error without a message", 404, { error: { code: -32601 } }, "thrown"],
  ["an error whose message is no text", 404, { error: { code: -32601, message: 1 } }, "thrown"],
  ["an error whose code is a text", 404, { error: { code: "-32601", message: "no" } }, "thrown"],
  [
    "an error beside an empty result",
    200,
    { result: {}, error: { code: -32601, message: "no" } },
    "thrown",
  ],
  ["an error for another request", 404, { id: "other", error: { code: -32601 } }, "thrown"],
  ["a result", 500, { result: {} }, "thrown"],
])("reads %s in an HTTP answer", async (_name, status, answer, expected) => {
  const endpoint = "https://peer.example/a2a";
  const out = {
    id: "urn:message:refused",
    toActor: "urn:agent:peer",
    endpoints: [endpoint],
    message: {},
    wire: { format: "awp-unsigned-json/0.1", payload: "{}" },
  } as unknown as OutboundMessage;
  let outcome: string | undefined;
  const rt = {
    holdsForAgreementUnder: () => false,
    principalControl: () => ({ stopped: false }),
    transmit: async (_req: unknown, io: TransmissionIo) => {
      outcome = await io
        .send(out, () => {})
        .then(
          (sent) => sent.outcome,
          () => "thrown",
        );
      return { status: "uncertain" };
    },
  } as unknown as AgentRuntime;
  transport.fetch.mockImplementationOnce(
    async () =>
      new Response(JSON.stringify({ jsonrpc: "2.0", id: out.id, ...answer }), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
  );
  const carried = await peerCarriage({ kind: "a2a", actor: out.toActor as string, endpoint })(
    rt,
    out,
  ).catch(() => "thrown");
  expect(outcome).toBe(expected);
  // Only an error that the peer gave to this request is an answer to it.
  expect(carried).toBe("error" in answer && !("id" in answer) ? "uncertain" : "thrown");
});
