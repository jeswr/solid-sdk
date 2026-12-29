// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80d)

import type { CarriageResponse, ReplyIntake, SentMessage } from "@jeswr/agent-channels";
import { A2A_BINDING, a2aResponse } from "@jeswr/agent-reference/bindings/a2a";
import { envelopeBytes, envelopeJson } from "@jeswr/agent-reference/bindings/bytes";
import { MCP_BINDING } from "@jeswr/agent-reference/bindings/mcp";
import { DEFAULT_LIMITS } from "@jeswr/agent-reference/core/limits";
import { DOCUMENT_MEDIA_TYPE, LEGACY_MEDIA_TYPE } from "@jeswr/agent-reference/wire/carriage";
import type { A2aRequest, CloudReceiver } from "./cloud.js";
import { auditGateReason, type Gate, type GateVerdict } from "./gate.js";

type CarriageGate = Pick<Gate, "receiveCarriage">;
const builtInA2aReceivers = new WeakSet<CloudReceiver>();
// Reserve 512 bytes for the JSON-RPC envelope and base64 receipt, including the longest reason.
// The rest is split between two copies of the serialized correlation ID.
export const MAX_A2A_BODY = DEFAULT_LIMITS.maxEnvelopeBytes - 512;

export function isBuiltInA2aReceiver(receive: CloudReceiver) {
  return builtInA2aReceivers.has(receive);
}

function receipt(verdict: GateVerdict) {
  if (verdict.outcome === "waiting") return { outcome: "waiting", reason: "pending-agreement" };
  return verdict.outcome === "admitted"
    ? { outcome: "admitted" }
    : { reason: auditGateReason(verdict.reason ?? "indeterminate") };
}

function requestId(body: Uint8Array): string | number | undefined {
  try {
    const envelope = envelopeJson(body) as {
      jsonrpc?: unknown;
      method?: unknown;
      id?: unknown;
      params?: { message?: { role?: unknown } };
      result?: unknown;
    } | null;
    if (
      envelope?.jsonrpc === "2.0" &&
      envelope.method === "SendMessage" &&
      envelope.params?.message?.role === "ROLE_USER" &&
      envelope.result === undefined
    ) {
      const { id } = envelope;
      if (typeof id === "number" && Number.isFinite(id)) return id;
      if (
        typeof id === "string" &&
        id.length <= DEFAULT_LIMITS.maxStringLength &&
        Buffer.byteLength(JSON.stringify(id)) <= MAX_A2A_BODY / 2
      )
        return id;
    }
  } catch {
    // An unreadable envelope has no usable JSON-RPC correlation ID.
  }
}

function a2aHeaders(headers: A2aRequest["headers"]) {
  const frameHeaders: Record<string, string> = Object.fromEntries(
    Object.entries(headers).flatMap(([name, value]) =>
      value === undefined ? [] : [[name, Array.isArray(value) ? value.join(", ") : value]],
    ),
  );
  // Node lowercases header names. The reference binding uses the canonical spellings.
  for (const name of ["A2A-Version", "A2A-Extensions"]) {
    const value = frameHeaders[name.toLowerCase()];
    if (value !== undefined) frameHeaders[name] = value;
  }
  return frameHeaders;
}

/** Accept A2A carriage through the daemon's existing, leased inbound gate. */
export function createGateReceiver(gate: CarriageGate): CloudReceiver {
  const receive: CloudReceiver = async ({ body, headers, signal }) => {
    signal.throwIfAborted();
    const id = requestId(body);
    if (id === undefined) return { status: 400, body: '{"reason":"malformed"}' };

    const verdict = await gate.receiveCarriage(
      {
        binding: A2A_BINDING,
        delivery: {
          carriage: "a2a-request",
          frame: { method: "POST", path: "/a2a", headers: a2aHeaders(headers), body },
        },
      },
      signal,
    );
    // The response is carriage feedback only. The gate never exposes runtime outbound here.
    const response = a2aResponse(
      { mediaType: "application/json", bytes: envelopeBytes(receipt(verdict)) },
      String(id),
      "/a2a",
    );
    const json = Buffer.from(response.body).toString("utf8");
    return {
      status: 200,
      headers: response.headers,
      body: typeof id === "string" ? json : JSON.stringify({ ...JSON.parse(json), id }),
    };
  };
  builtInA2aReceivers.add(receive);
  return receive;
}

export function createDirectHttpReceiver(
  gate: CarriageGate,
  mediaType: typeof DOCUMENT_MEDIA_TYPE | typeof LEGACY_MEDIA_TYPE,
): CloudReceiver {
  return async ({ body, signal }) => {
    signal.throwIfAborted();
    const verdict = await gate.receiveCarriage(
      { binding: "direct-http", delivery: { bytes: body, mediaType } },
      signal,
    );
    // TR-8: either verdict uses the same successful transport status.
    return { status: 200, body: JSON.stringify(receipt(verdict)) };
  };
}

type ResultInput = Parameters<CarriageGate["receiveCarriage"]>[0];
const SIGNED_MEDIA_TYPES: readonly unknown[] = [LEGACY_MEDIA_TYPE, DOCUMENT_MEDIA_TYPE];

/** Whether any listed copy declares a signed media type. Declaring one is not a reply. */
function claimsSignedCopy(
  body: Uint8Array,
  copies: (result: Record<string, unknown>) => unknown[],
) {
  try {
    const { result } = envelopeJson(body) as { result: Record<string, unknown> };
    return copies(result).some((copy) =>
      SIGNED_MEDIA_TYPES.includes((copy as { mediaType?: unknown } | null)?.mediaType),
    );
  } catch {
    return false;
  }
}

function a2aCopies(result: Record<string, unknown>): unknown[] {
  const messages = [
    result.message,
    (result.task as { status?: { message?: unknown } } | undefined)?.status?.message,
  ];
  return messages.flatMap((message) => {
    const parts = (message as { parts?: unknown } | undefined)?.parts;
    return Array.isArray(parts) ? parts.map((part) => (part as { data?: unknown })?.data) : [];
  });
}

/**
 * Reply intake for the A2A and MCP send halves of `@jeswr/agent-channels`. A response is
 * carriage only (TR-8): its HTTP status, A2A task state and MCP `isError` carry no verdict.
 * A response that declares a signed copy goes to this leased gate as result carriage
 * correlated with the sent message (TR-4); only the gate's verdict counts. A response with
 * no signed copy, such as a peer gate's unsigned receipt, is never treated as a reply. An MCP
 * response is passed only with the resource the send grant was issued for (`sent.resource`).
 */
export function createCarriageReplies(gate: CarriageGate): {
  readonly a2a: ReplyIntake;
  readonly mcp: ReplyIntake;
} {
  async function intake(input: ResultInput | undefined, sent: SentMessage) {
    if (!input) return { admitted: false };
    const verdict = await gate.receiveCarriage(input, new AbortController().signal);
    return {
      admitted: verdict.outcome === "admitted" && verdict.conversation === sent.conversation,
    };
  }
  const frame = (response: CarriageResponse, sent: SentMessage, headers = {}) => ({
    method: "POST" as const,
    path: new URL(sent.endpoint).pathname,
    headers,
    body: response.body,
  });
  return {
    a2a: async (response, sent) =>
      intake(
        claimsSignedCopy(response.body, a2aCopies)
          ? {
              binding: A2A_BINDING,
              delivery: {
                carriage: "a2a-result",
                // The reference reader checks the canonical A2A header spellings.
                frame: frame(
                  response,
                  sent,
                  Object.fromEntries(
                    (["A2A-Version", "A2A-Extensions"] as const).flatMap((name) => {
                      const value = response.headers[name.toLowerCase()];
                      return value === undefined ? [] : [[name, value]];
                    }),
                  ),
                ),
                replyTo: sent.id,
              },
            }
          : undefined,
        sent,
      ),
    mcp: async (response, sent) =>
      intake(
        // The send half reports the resource its grant was issued for. Without one there is no
        // credential binding to check a result's requested token resource against.
        typeof sent.resource === "string" &&
          claimsSignedCopy(response.body, (result) => [result.structuredContent])
          ? {
              binding: MCP_BINDING,
              delivery: {
                carriage: "mcp-result",
                frame: frame(response, sent),
                // The gate compares only the grant's resource (TR-7); the token value is withheld.
                token: { value: "withheld", issuer: "send-grant", resource: sent.resource },
                replyTo: sent.id,
              },
            }
          : undefined,
        sent,
      ),
  };
}
