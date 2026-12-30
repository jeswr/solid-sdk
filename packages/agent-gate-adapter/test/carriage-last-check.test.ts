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
  await expect(carry(rt, out, async () => {})).rejects.toThrow(TransmissionLastCheckError);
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
  await expect(carry(rt, out, async () => {})).rejects.toThrow(TransmissionLastCheckError);
  expect(lastCheck).toHaveBeenCalledOnce();
  expect(transport.fetch).not.toHaveBeenCalled();
});
