// AUTHORED-BY Codex GPT-6.2 Sol
import { A2A_BINDING, a2aRequest } from "@jeswr/agent-reference/bindings/a2a";
import { envelopeJson, type HttpExchange } from "@jeswr/agent-reference/bindings/bytes";
import {
  type ChannelToken,
  MCP_BINDING,
  mcpRequest,
  readMcpDiscovery,
  readMcpToolList,
} from "@jeswr/agent-reference/bindings/mcp";
import { digestBytes } from "@jeswr/agent-reference/core/canonical";
import type {
  AgentRuntime,
  OutboundMessage,
  StepResult,
} from "@jeswr/agent-reference/runtime/agent";
import type { CarriageDelivery } from "@jeswr/agent-reference/runtime/carriage-gate";
import { type TransmitResult, wireDigest } from "@jeswr/agent-reference/runtime/transmission";
import { carriageBytes } from "@jeswr/agent-reference/wire/carriage";
import { createNodeGuardedFetch } from "@jeswr/guarded-fetch/node";
import type { Carriage, Delivery, Take } from "./adapter.js";
import { object } from "./files.js";

export const DIRECT_BINDING = "direct-local/0.1";

/**
 * Carry messages to an agent in this process. `receive` is that agent's way in: `take` of its
 * adapter where it has one, so that its host has the admission receipt too.
 */
export function directCarriage(
  peer: AgentRuntime,
  receive: (delivery: Delivery) => Promise<StepResult> = ({ input, binding }) =>
    peer.receive(input, { binding }),
): Carriage {
  return async (runtime, out, take) => {
    if (out.toActor !== peer.identity.actor) throw new Error("No local route for recipient");
    const holds = runtime.holdsForAgreementUnder(out.message.configuration);
    const replies: Delivery[] = [];
    /** Whether the peer still has a reply, or gave one that cannot be read again. */
    let missing = false;
    const deliver = async () => {
      const step = await receive(deliveryOf(out));
      const askedAgain = step.disposition === "duplicate";
      for (const reply of step.outbound) {
        if (reply.toActor && reply.toActor !== runtime.identity.actor) continue;
        if (holds || peer.holdsForAgreementUnder(reply.message.configuration)) {
          // The peer keeps a reply that is not taken in here, and those after it.
          missing = !(await handOver(peer, reply, runtime, take, askedAgain));
          if (missing) return;
        } else replies.push(deliveryOf(reply));
      }
    };
    if (!holds) {
      await deliver();
      return missing ? "uncertain" : replies;
    }
    // The engine checks the agreement right before the send, and records it before and after.
    const result = await transmitDirect(runtime, out, peer, async () => {
      await deliver();
      return true;
    });
    return missing && result.status === "sent" ? "uncertain" : carried(result, replies);
  };
}

const deliveryOf = ({ wire }: OutboundMessage): Delivery => ({
  input: carriageBytes(wire),
  binding: DIRECT_BINDING,
});

/** Let the receiver take in this reply. The peer counts it as sent only once that is done. */
async function handOver(
  peer: AgentRuntime,
  reply: OutboundMessage,
  to: AgentRuntime,
  take: Take,
  askedAgain: boolean,
): Promise<boolean> {
  const taken = () =>
    take(deliveryOf(reply)).then(
      () => true,
      () => false,
    );
  if (!peer.holdsForAgreementUnder(reply.message.configuration)) return taken();
  const result = await transmitDirect(peer, reply, to, taken).catch(() => undefined);
  if (result?.status !== "duplicate") return result?.status === "sent";
  // The peer's own program has sent this reply already. Only one that is asked for again goes
  // twice.
  return !askedAgain || (peer.mayRepeatReply(reply.id) && taken());
}

/** `deliver` says whether the message was handed over. Otherwise it stays with its sender. */
function transmitDirect(
  from: AgentRuntime,
  out: OutboundMessage,
  to: AgentRuntime,
  deliver: () => Promise<boolean>,
): Promise<TransmitResult> {
  return from.transmit(
    {
      messageId: out.id,
      binding: DIRECT_BINDING,
      externalId: to.identity.actor,
      wireDigest: wireDigest(out.wire),
    },
    {
      idempotentResend: true,
      async send(_outbound, lastCheck) {
        lastCheck();
        return (await deliver())
          ? { outcome: "accepted", providerRef: digestBytes(out.id) }
          : { outcome: "rejected", detail: "The receiver did not take it in.", again: true };
      },
    },
  );
}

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
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error("Peer did not return a JSON response");
  }
  const headers: Record<string, string> = {};
  for (const name of ["Content-Type", "A2A-Version", "A2A-Extensions"]) {
    const value = response.headers.get(name);
    if (value !== null) headers[name] = value;
  }
  return {
    method: request.method,
    path: request.path,
    headers,
    body: new Uint8Array(await response.arrayBuffer()),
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
  ): Promise<HttpExchange> {
    let reply: HttpExchange;
    if (exchange) {
      lastCheck?.();
      reply = await exchange(endpoint, frame);
    } else reply = await exchangeHttp(endpoint, frame, lastCheck);
    if (reply.body.length > maxReply) throw new Error("Peer response exceeds limit");
    const result = envelopeJson(reply.body);
    if (!object(result) || result.jsonrpc !== "2.0" || result.id !== id)
      throw new Error("Peer response does not correlate to the request");
    return reply;
  }

  async function discover(token: ChannelToken, runtime: AgentRuntime) {
    for (const method of ["server/discover", "tools/list"] as const) {
      if (runtime.principalControl().stopped) throw new Error("The principal stopped the agent");
      const frame = mcpRequest(method, method, path, token, endpoint.href);
      const body = envelopeJson((await request(frame, method)).body);
      if (method === "server/discover") readMcpDiscovery(body);
      else readMcpToolList(body);
    }
    discovered = true;
  }

  return async (runtime, out) => {
    if (out.toActor !== actor || !out.endpoints.includes(endpoint.href))
      throw new Error("No pinned route for recipient");
    const id = out.id;
    const bytes = carriageBytes(out.wire);
    const replies: Delivery[] = [];
    const holds = runtime.holdsForAgreementUnder(out.message.configuration);
    let notReady: string | undefined;
    let failed = false;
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
          const reply = await request(frame, id, lastCheck);
          // An error at this level does not show that the peer's agent got the message.
          const answer = envelopeJson(reply.body);
          if (
            object(answer) &&
            (answer.result === undefined || (answer.error ?? undefined) !== undefined)
          ) {
            failed = true;
            // Under version 0.1 the engine's record of the send stays as it always was.
            if (holds) throw new Error("Peer returned an error");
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
          return { outcome: "accepted", providerRef: digestBytes(id) };
        },
      },
    );
    return failed ? "uncertain" : carried(result, replies);
  };
}
