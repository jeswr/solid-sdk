// AUTHORED-BY Codex GPT-6.2 Sol
import { A2A_BINDING, a2aRequest } from "@jeswr/agent-reference/bindings/a2a";
import { envelopeJson, type HttpExchange } from "@jeswr/agent-reference/bindings/bytes";
import { DirectBus } from "@jeswr/agent-reference/bindings/direct";
import {
  type ChannelToken,
  MCP_BINDING,
  mcpRequest,
  readMcpDiscovery,
  readMcpToolList,
} from "@jeswr/agent-reference/bindings/mcp";
import { digestBytes } from "@jeswr/agent-reference/core/canonical";
import type { AgentRuntime, OutboundMessage } from "@jeswr/agent-reference/runtime/agent";
import type { CarriageDelivery } from "@jeswr/agent-reference/runtime/carriage-gate";
import { type TransmitResult, wireDigest } from "@jeswr/agent-reference/runtime/transmission";
import { carriageBytes } from "@jeswr/agent-reference/wire/carriage";
import { createNodeGuardedFetch } from "@jeswr/guarded-fetch/node";
import type { Carriage, Carried, Delivery } from "./adapter.js";
import { object } from "./files.js";

export const DIRECT_BINDING = "direct-local/0.1";

export function directCarriage(peer: AgentRuntime): Carriage {
  return async (runtime, out) => {
    if (out.toActor !== peer.identity.actor) throw new Error("No local route for recipient");
    const replies: Delivery[] = [];
    let complete = true;
    /** A send that took too long is over: what the peer still has must stay with the peer. */
    let over = false;
    const deliver = async () => {
      const answers: OutboundMessage[] = [];
      const bus = new DirectBus().register(runtime, peer).send(runtime, [out]);
      await bus.run(({ from, out: reply }) => {
        if (from !== peer) return;
        answers.push(reply);
        return "drop";
      });
      const askedAgain = bus.results.some(({ disposition }) => disposition === "duplicate");
      for (const reply of answers) {
        // The host must supply its admission receipt when it receives a peer reply.
        const take = () => {
          if (over) throw new Error("The send is over");
          replies.push({ input: carriageBytes(reply.wire), binding: DIRECT_BINDING });
        };
        if (!peer.holdsForAgreementUnder(reply.message.configuration)) take();
        else if (over) return;
        else {
          // The peer has to know that its reply was taken, or it sends the reply again later. It
          // keeps a reply that fails here, and those after it.
          const result = await transmitDirect(peer, reply, runtime, take).catch(() => undefined);
          // The peer's own program can have sent this reply already. Only one that is asked for
          // again goes twice.
          if (result?.status === "duplicate") {
            if (askedAgain && peer.mayRepeatReply(reply.id)) take();
            else if (askedAgain) complete = false;
          } else if (result?.status !== "sent") {
            complete = false;
            break;
          }
        }
      }
    };
    if (!runtime.holdsForAgreementUnder(out.message.configuration)) {
      await deliver();
      return replies;
    }
    // The engine checks the agreement right before the send, and records it before and after.
    // What the peer handed over counts, also when the send or its record fails afterwards.
    let status: Carried["status"];
    try {
      status = statusOf(await transmitDirect(runtime, out, peer, deliver));
    } catch {
      status = "failed";
    }
    over = true;
    return { replies, status, complete };
  };
}

function transmitDirect(
  from: AgentRuntime,
  out: OutboundMessage,
  to: AgentRuntime,
  deliver: () => unknown,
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
        await deliver();
        return { outcome: "accepted", providerRef: digestBytes(out.id) };
      },
    },
  );
}

function carried(result: TransmitResult, replies: readonly Delivery[]) {
  const status = statusOf(result);
  if (status === "failed") throw new Error("Peer transmission did not complete");
  return status === "sent" ? replies : status;
}

function statusOf(result: TransmitResult) {
  if (result.status === "waiting" && result.reason === "pending-agreement") return "waiting";
  return result.status === "duplicate" || result.status === "sent" ? result.status : "failed";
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
