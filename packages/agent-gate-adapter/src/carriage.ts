// AUTHORED-BY Codex GPT-6.2 Sol
import { A2A_BINDING, a2aRequest, readA2a } from "@jeswr/agent-reference/bindings/a2a";
import { envelopeJson, type HttpExchange } from "@jeswr/agent-reference/bindings/bytes";
import { DirectBus } from "@jeswr/agent-reference/bindings/direct";
import {
  type ChannelToken,
  MCP_BINDING,
  mcpRequest,
  readMcpDiscovery,
  readMcpResult,
  readMcpToolList,
} from "@jeswr/agent-reference/bindings/mcp";
import { declinesReceipt } from "@jeswr/agent-reference/bindings/receipt";
import { digestBytes } from "@jeswr/agent-reference/core/canonical";
import type { AgentRuntime } from "@jeswr/agent-reference/runtime/agent";
import type { CarriageDelivery } from "@jeswr/agent-reference/runtime/carriage-gate";
import { type TransmitResult, wireDigest } from "@jeswr/agent-reference/runtime/transmission";
import { carriageBytes } from "@jeswr/agent-reference/wire/carriage";
import { createNodeGuardedFetch } from "@jeswr/guarded-fetch/node";
import type { Carriage, Delivery } from "./adapter.js";
import { object } from "./files.js";

export const DIRECT_BINDING = "direct-local/0.1";

export function directCarriage(peer: AgentRuntime): Carriage {
  return transmitting(async (runtime, out) => {
    if (out.toActor !== peer.identity.actor) throw new Error("No local route for recipient");
    const replies: Delivery[] = [];
    const deliver = () =>
      new DirectBus()
        .register(runtime, peer)
        .send(runtime, [out])
        .run(({ from, out: reply }) => {
          if (from !== peer) return;
          // The host must supply its admission receipt when it receives a peer reply.
          replies.push({ input: carriageBytes(reply.wire), binding: DIRECT_BINDING });
          return "drop";
        });
    if (!runtime.holdsForAgreementUnder(out.message.configuration)) {
      await deliver();
      return replies;
    }
    // The engine checks the agreement right before the send, and records it before and after.
    const result = await runtime.transmit(
      {
        messageId: out.id,
        binding: DIRECT_BINDING,
        externalId: peer.identity.actor,
        wireDigest: wireDigest(out.wire),
      },
      {
        idempotentResend: true,
        async send(_outbound, lastCheck) {
          lastCheck();
          await deliver();
          return { outcome: "accepted", providerRef: digestBytes(out.id) };
        },
      },
    );
    return carried(result, replies);
  });
}

const transmitting = (carry: Carriage): Carriage =>
  Object.assign(carry, { transmits: true as const });

function carried(result: TransmitResult, replies: readonly Delivery[]) {
  if (result.status === "waiting" && result.reason === "pending-agreement") return "waiting";
  if (result.status === "duplicate") return result.status;
  if (result.status !== "sent") throw new Error("Peer transmission did not complete");
  return replies;
}

export function endpointOf(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.hash || url.href !== value)
    throw new Error("Expected a canonical HTTPS endpoint");
  return url;
}

const maxReply = 8 * 1024 * 1024;
type Exchange = (endpoint: URL, request: HttpExchange) => Promise<HttpExchange>;

/** The error in an answer to our call. An answer without a result counts as one. */
function answerError(answer: Record<string, unknown>): string | undefined {
  const { error, result } = answer;
  if (result !== undefined && (error ?? undefined) === undefined) return undefined;
  const code = object(error) && Number.isInteger(error.code) ? ` (${error.code})` : "";
  return `Peer returned an error${code}`;
}

/** `ok` is whether the HTTP status says that the exchange went well. */
async function exchangeHttp(endpoint: URL, request: HttpExchange, lastCheck?: () => void) {
  const guardedFetch = createNodeGuardedFetch({
    maxBytes: maxReply,
    timeoutMs: 8_000,
    allowedContentTypes: ["application/json"],
    beforeDispatch: lastCheck,
  });
  const response = await guardedFetch(endpoint.href, {
    method: request.method,
    headers: request.headers,
    body: Buffer.from(request.body),
    redirect: "error",
  });
  if (!response.body) {
    throw new Error("Peer did not return a JSON response");
  }
  const headers: Record<string, string> = {};
  for (const name of ["Content-Type", "A2A-Version", "A2A-Extensions"]) {
    const value = response.headers.get(name);
    if (value !== null) headers[name] = value;
  }
  const body = new Uint8Array(await response.arrayBuffer());
  return {
    ok: response.ok,
    frame: { method: request.method, path: request.path, headers, body },
  };
}

export function peerCarriage(
  route: { actor: string; endpoint: string } & (
    | { kind: "mcp"; token: ChannelToken }
    | { kind: "a2a" }
  ),
  exchange?: Exchange,
): Carriage {
  const { actor } = route;
  const endpoint = endpointOf(route.endpoint);
  const path = endpoint.pathname + endpoint.search;
  if (
    route.kind === "mcp" &&
    (route.token.resource !== endpoint.href ||
      typeof route.token.issuer !== "string" ||
      typeof route.token.value !== "string" ||
      !route.token.value ||
      /[^\x21-\x7e]/.test(route.token.value))
  )
    throw new Error("Invalid channel credential for pinned resource");
  const binding = route.kind === "mcp" ? MCP_BINDING : A2A_BINDING;
  let discovered = false;

  async function request(
    frame: HttpExchange,
    id: string,
    lastCheck?: () => void,
  ): Promise<{ frame: HttpExchange; error?: string }> {
    let reply: HttpExchange;
    let ok = true;
    if (exchange) {
      lastCheck?.();
      reply = await exchange(endpoint, frame);
    } else ({ frame: reply, ok } = await exchangeHttp(endpoint, frame, lastCheck));
    if (reply.body.length > maxReply) throw new Error("Peer response exceeds limit");
    const result = envelopeJson(reply.body);
    if (!object(result) || result.jsonrpc !== "2.0" || result.id !== id)
      throw new Error("Peer response does not correlate to the request");
    // A peer can give its error with an HTTP status that says so. Anything else needs a good one.
    const error = answerError(result);
    if (!ok && !error) throw new Error("Peer did not return a JSON response");
    return { frame: reply, error };
  }

  async function discover(token: ChannelToken, runtime: AgentRuntime) {
    for (const method of ["server/discover", "tools/list"] as const) {
      if (runtime.principalControl().stopped) throw new Error("The principal stopped the agent");
      const frame = mcpRequest(method, method, path, token, endpoint.href);
      const { frame: reply, error } = await request(frame, method);
      if (error) throw new Error(error);
      const body = envelopeJson(reply.body);
      if (method === "server/discover") readMcpDiscovery(body);
      else readMcpToolList(body);
    }
    discovered = true;
  }

  return transmitting(async (runtime, out) => {
    if (out.toActor !== actor || !out.endpoints.includes(endpoint.href))
      throw new Error("No pinned route for recipient");
    const id = out.id;
    const bytes = carriageBytes(out.wire);
    const replies: Delivery[] = [];
    const holds = runtime.holdsForAgreementUnder(out.message.configuration);
    let notReady: string | undefined;
    let failed = false;
    let declined = false;
    if (route.kind === "mcp" && !discovered) {
      // Learn the peer's tools first, so that nothing comes between the engine's last check and
      // the send. A message that waits for its agreement does not contact the peer.
      if (
        holds &&
        runtime.agreementMessages().some((kept) => kept.id === id && kept.state === "waiting")
      )
        return "waiting";
      // During a stop the peer is not contacted at all, also when a resume comes right after.
      if (runtime.principalControl().stopped) notReady = "The peer's tools are not known yet.";
      else
        try {
          await discover(route.token, runtime);
        } catch (error) {
          if (!holds) throw error;
          notReady = "The peer's tools could not be read.";
        }
    }
    const result = await runtime.transmit(
      {
        messageId: id,
        binding,
        externalId: endpoint.href,
        wireDigest: wireDigest(out.wire),
      },
      {
        ...(notReady !== undefined ? { notReady } : {}),
        // The receiving agent drops a second copy of a signed message. The engine decides when
        // the same bytes go again.
        ...(holds ? { idempotentResend: true as const } : {}),
        async send(_outbound, lastCheck) {
          const frame =
            route.kind === "mcp"
              ? mcpRequest("tools/call", id, path, route.token, endpoint.href, bytes)
              : a2aRequest(bytes, id, path);
          let began = false;
          const answered = await request(frame, id, () => {
            // Also a check that refuses decides: the engine ends the attempt by its own reason.
            began = true;
            lastCheck();
          }).catch((cause: unknown) => {
            if (began || !holds) throw cause;
            return undefined;
          });
          // The peer's name could not be resolved, or its address was refused.
          if (!answered) return { outcome: "unsent", detail: "The request did not start." };
          const { frame: reply, error } = answered;
          // An error shows neither that the peer's agent got the message nor that it didn't: a
          // gateway that has passed the message on can still answer with any of them.
          if (error) {
            failed = true;
            throw new Error(error);
          }
          // Capture only an in-time transport reply. Runtime.receive owns the binding
          // decoder and gate checks. Peer text and credentials never cross the stdio API.
          replies.push({
            binding,
            input: {
              carriage: route.kind === "mcp" ? "mcp-result" : "a2a-result",
              frame: reply,
              ...(route.kind === "mcp" ? { token: route.token } : {}),
            } satisfies CarriageDelivery,
          });
          declined = await declinesReceipt(runtime, id, () =>
            route.kind === "mcp"
              ? readMcpResult(reply, route.token).message
              : readA2a(reply).message,
          );
          return declined
            ? { outcome: "rejected", detail: "The peer did not take the receipt" }
            : { outcome: "accepted", providerRef: digestBytes(id) };
        },
      },
    );
    if (failed) return "uncertain";
    // The peer's reason is read like any other reply, and the engine keeps the receipt.
    return declined ? replies : carried(result, replies);
  });
}
