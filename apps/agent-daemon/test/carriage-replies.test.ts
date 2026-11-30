// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80d)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80d, review round 1)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80d, review round 2)
// Reply intake for the A2A and MCP send carriage (TR-4, TR-8), over loopback HTTP only.

import type { CarriageResponse, SentMessage } from "@jeswr/agent-channels";
import { AGENT } from "@jeswr/agent-mandate";
import type { ActionProposal } from "@jeswr/agent-model";
import { CONFIG_ED25519, saveAgent } from "@jeswr/agent-reference";
import { A2A_BINDING, a2aRequest, a2aResponse } from "@jeswr/agent-reference/bindings/a2a";
import { envelopeBytes, type HttpExchange } from "@jeswr/agent-reference/bindings/bytes";
import {
  type ChannelToken,
  FictionalAuthorizationServer,
  MCP_BINDING,
  mcpRequest,
  mcpResponse,
} from "@jeswr/agent-reference/bindings/mcp";
import {
  SCHEDULE_OP,
  SchedulingHandler,
  SyntheticCalendar,
} from "@jeswr/agent-reference/domains/scheduling";
import { schedulingMandate } from "@jeswr/agent-reference/mandates";
import { PURPOSE } from "@jeswr/agent-reference/profile/vocabulary";
import { Cast, craftSigned, newIssuer } from "@jeswr/agent-reference/scenarios/common";
import { carriageBytes } from "@jeswr/agent-reference/wire/carriage";
import { mkdtemp, rm } from "fs/promises";
import { createServer, type IncomingMessage, request, type Server } from "http";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, describe, expect, it } from "vitest";
import { createCarriageReplies } from "../src/cloud-receivers.js";
import type { Gate, GateVerdict, OutboundMapping } from "../src/gate.js";
import * as daemon from "../src/index.js";

const AT = "2026-11-21T12:00:00.000Z";
const UNTIL = "2026-11-22T12:00:00.000Z";
const now = () => new Date(AT);
const agent = {
  name: "gate",
  actor: "https://agent.example/#id",
  party: "https://owner.example/#id",
};
const peer = {
  name: "peer",
  actor: "https://peer.example/#agent",
  party: "https://peer.example/#id",
};
/** Another pinned peer of the gate, never the recipient of the released message. */
const third = {
  name: "third",
  actor: "https://third.example/#agent",
  party: "https://third.example/#id",
};
const CONVERSATION = "urn:uuid:00000000-0000-4000-8000-100000000077";
const OTHER_CONVERSATION = "urn:uuid:00000000-0000-4000-8000-100000000078";
const UNSENT = "urn:uuid:00000000-0000-4000-8000-0000000000ee";
// The reference reader checks these canonical spellings; node lower-cases request headers.
const SPELLINGS = [
  "Content-Type",
  "Accept",
  "Authorization",
  "MCP-Protocol-Version",
  "Mcp-Method",
  "Mcp-Name",
  "A2A-Version",
  "A2A-Extensions",
];

type Respond = (frame: HttpExchange) => Promise<{ status: number; frame: HttpExchange }>;
const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function peerServer(respond: Respond): Promise<string> {
  const server: Server = createServer(async (request: IncomingMessage, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const headers = Object.fromEntries(
      SPELLINGS.flatMap((name) => {
        const value = request.headers[name.toLowerCase()];
        return typeof value === "string" ? [[name, value]] : [];
      }),
    );
    const frame: HttpExchange = {
      method: "POST",
      path: request.url ?? "/",
      headers,
      body: new Uint8Array(Buffer.concat(chunks)),
    };
    try {
      const out = await respond(frame);
      response.writeHead(out.status, out.frame.headers);
      response.end(out.frame.body);
    } catch (error) {
      // A fixture failure surfaces as an unsigned 500, never as a hung request.
      response.writeHead(500, { "Content-Type": "text/plain" });
      response.end(String(error));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanup.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Test-local stand-in for the channels send halves: POST the reference frame, read the reply. */
function post(endpoint: string, frame: HttpExchange): Promise<CarriageResponse> {
  return new Promise((resolve, reject) => {
    const outgoing = request(endpoint, { method: "POST", headers: frame.headers }, (incoming) => {
      const chunks: Buffer[] = [];
      incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
      incoming.on("end", () =>
        resolve({
          status: incoming.statusCode ?? 0,
          headers: Object.fromEntries(
            Object.entries(incoming.headers).flatMap(([name, value]) =>
              typeof value === "string" ? [[name, value]] : [],
            ),
          ),
          body: new Uint8Array(Buffer.concat(chunks)),
        }),
      );
    });
    outgoing.on("error", reject);
    outgoing.end(frame.body);
  });
}

function recording(gate: Gate) {
  const verdicts: GateVerdict[] = [];
  return {
    verdicts,
    gate: {
      async receiveCarriage(...args: Parameters<Gate["receiveCarriage"]>) {
        const verdict = await gate.receiveCarriage(...args);
        verdicts.push(verdict);
        return verdict;
      },
    },
  };
}

async function world() {
  const root = await mkdtemp(join(tmpdir(), "carriage-replies-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const cast = new Cast(now);
  const sender = await cast.add(agent, schedulingMandate([peer.party]), [SCHEDULE_OP.id]);
  const receiver = await cast.add(peer, schedulingMandate([agent.party]), [SCHEDULE_OP.id]);
  const other = await cast.add(third, schedulingMandate([agent.party]), [SCHEDULE_OP.id]);
  cast.introduce(agent.name, peer.name);
  cast.introduce(agent.name, third.name);
  for (const provisioned of [sender, receiver, other]) {
    const trust = cast.trust.get(provisioned.identity.name);
    if (!trust) throw new Error("the cast has no trust store");
    await saveAgent(root, { ...provisioned, trust }, [CONFIG_ED25519], {
      ownerDir: join(root, "owner"),
    });
  }
  const scheduling = new SchedulingHandler(
    new SyntheticCalendar({
      timeZone: "UTC",
      workingHours: { start: "09:00", end: "17:00", days: [1, 2, 3, 4, 5] },
      busy: [],
      holds: {},
    }),
  );
  const handler: OutboundMapping["handlers"][number] = {
    description: { ...scheduling.description, pattern: "invoke", access: "public" },
    contentProfile: {
      ...scheduling.contentProfile,
      vocabulary: {
        ...scheduling.contentProfile.vocabulary,
        "output.durationMinutes": { type: "number" },
      },
    },
    requiresRepresentation: false,
    onInvoke: () => ({ type: "none" }),
    intentForInvoke: ({ conversation }) => ({
      action: "use",
      operation: SCHEDULE_OP.id,
      target: SCHEDULE_OP.id,
      purpose: PURPOSE.scheduling,
      recipient: agent.party,
      parameters: {},
      conversation: conversation.id,
    }),
  };
  const peerHandler = {
    ...handler,
    onInvoke: (context: Parameters<NonNullable<typeof handler.intentForInvoke>>[0]) => ({
      type: "deliver",
      output: { durationMinutes: 30 },
      intent: handler.intentForInvoke?.(context, {} as never),
    }),
  };
  const { runtime: peerRuntime } = await cast.runtime(peer.name, [peerHandler as never]);
  cleanup.push(() => peerRuntime.close());
  const outbound: OutboundMapping = {
    handlers: [handler],
    plan: (draft) => ({
      conversation: draft.intent.conversation,
      plan: {
        kind: "invoke",
        intent: {
          action: "use",
          operation: draft.intent.operation,
          target: draft.intent.target,
          purpose: draft.intent.purpose,
          recipient: peer.party,
          parameters: draft.intent.parameters,
          conversation: draft.intent.conversation,
        },
        body: {
          operation: SCHEDULE_OP,
          input: {},
          basis: { kind: "public" },
          purpose: PURPOSE.scheduling,
        },
      },
    }),
  };
  const gate = await daemon.openGate({
    directory: join(root, agent.name),
    now,
    admission: { handlers: [handler], taskId: "meeting" },
    outbound,
  });
  cleanup.push(() => gate.close());
  // The peer opens the conversation; the gate admits its signed describe.
  const opening = await craftSigned(receiver, {
    profile: "https://w3id.org/jeswr/awp/profile/pilot/0.1",
    configuration: CONFIG_ED25519,
    id: "urn:uuid:00000000-0000-4000-8000-000000000077",
    conversation: CONVERSATION,
    kind: "describe",
    from: { actor: peer.actor, onBehalfOf: peer.party },
    to: { actor: agent.actor, party: agent.party },
    createdAt: AT,
    expiresAt: UNTIL,
    body: {},
  });
  const opened = await gate.receiveCarriage(
    {
      binding: A2A_BINDING,
      delivery: {
        carriage: "a2a-request",
        frame: a2aRequest(carriageBytes(opening), "d1", "/a2a"),
      },
    },
    new AbortController().signal,
  );
  expect(opened.outcome).toBe("admitted");
  const proposal: ActionProposal = {
    type: "action-proposal",
    id: "https://pod.example/agent/proposals/meeting.ttl",
    intent: {
      operation: SCHEDULE_OP.id,
      operationVersion: SCHEDULE_OP.version,
      action: `${AGENT}SendMessage`,
      target: SCHEDULE_OP.id,
      binding: "a2a",
      recipientHash: `sha256:${"a".repeat(64)}`,
      amount: { value: 0, currency: "GBP" },
      purpose: PURPOSE.scheduling,
      termsDigest: "model-draft",
      parameters: { durationMinutes: 30 },
      conversation: CONVERSATION,
    },
    renderedPreview: "Ask the peer for a 30 minute meeting.",
    wasGeneratedBy: "urn:test:model-call",
    createdAt: AT,
    validUntil: UNTIL,
    state: "proposed",
  };
  const released = await gate.release(proposal);
  if (!released.ok) throw new Error(`release refused: ${released.reason}`);
  const sent = released.renderable;
  /** The peer runtime answers the released invoke; its signed deliver is the reply. */
  async function peerReply(message: Parameters<typeof peerRuntime.receive>[0], binding: string) {
    const step = await peerRuntime.receive(message, { binding });
    const reply = step.outbound.find((item) => item.message.inReplyTo === sent.message.id);
    if (!reply) throw new Error(`the peer did not reply: ${step.reason ?? step.disposition}`);
    return reply;
  }
  return { gate, receiver, other, sent, peerReply };
}

type World = Awaited<ReturnType<typeof world>>;

function sentTo(w: World, endpoint: string, id = w.sent.message.id): SentMessage {
  return { id, conversation: CONVERSATION, recipient: peer.actor, endpoint };
}

/**
 * The resource the fictional channel token is issued for (RFC 8707). It deliberately differs
 * from the loopback endpoint, so an intake that checked the endpoint instead would fail.
 */
const RESOURCE = "https://tools.example/mcp";
/** The MCP send half reports the resource its grant was issued for. */
function mcpSent(w: World, endpoint: string, id = w.sent.message.id): SentMessage {
  return { ...sentTo(w, endpoint, id), resource: RESOURCE };
}

/** A signed reply variant crafted by the peer's own key. */
async function variant(w: World, reply: { message: object }, changes: object) {
  return craftSigned(w.receiver, {
    ...reply.message,
    id: "urn:uuid:00000000-0000-4000-8000-0000000000aa",
    ...changes,
  });
}

/** Alter one signed byte: a compact JWS signature character, or the document's signed output. */
function tampered(wire: unknown) {
  const value = wire as { jws?: string; jsonld?: string };
  if (value.jws !== undefined) {
    const at = value.jws.length - 12;
    const flipped = value.jws[at] === "A" ? "B" : "A";
    return { ...value, jws: `${value.jws.slice(0, at)}${flipped}${value.jws.slice(at + 1)}` };
  }
  const jsonld = String(value.jsonld).replace('"@value":"30"', '"@value":"31"');
  if (jsonld === value.jsonld) throw new Error("the reply document has no output to tamper with");
  return { ...value, jsonld };
}

describe("A2A send carriage replies", () => {
  async function a2aPeer(
    w: World,
    answer: (
      reply: { wire: unknown; message: object },
      id: string,
    ) => Promise<{ status: number; frame: HttpExchange }>,
  ) {
    return `${await peerServer(async (frame) => {
      const reply = await w.peerReply({ carriage: "a2a-request", frame }, A2A_BINDING);
      return answer(reply as never, w.sent.message.id);
    })}/a2a`;
  }
  const request = (w: World) =>
    a2aRequest(
      carriageBytes({ format: "awp-jws-compact/0.1", jws: w.sent.compactJws }),
      w.sent.message.id,
      "/a2a",
    );

  it("releases one message and admits the peer's signed reply through the gate", async () => {
    const w = await world();
    const endpoint = await a2aPeer(w, async (reply, id) => ({
      status: 200,
      frame: a2aResponse(carriageBytes(reply.wire), id, "/a2a", "TASK_STATE_COMPLETED"),
    }));
    const { gate, verdicts } = recording(w.gate);
    const response = await post(endpoint, request(w));
    expect(response.status).toBe(200);
    await expect(createCarriageReplies(gate).a2a(response, sentTo(w, endpoint))).resolves.toEqual({
      admitted: true,
    });
    expect(verdicts).toMatchObject([{ outcome: "admitted", conversation: CONVERSATION }]);
  });

  it("admits a valid signed reply carried by HTTP 500 and a failed task state", async () => {
    const w = await world();
    const endpoint = await a2aPeer(w, async (reply, id) => ({
      status: 500,
      frame: a2aResponse(carriageBytes(reply.wire), id, "/a2a", "TASK_STATE_FAILED"),
    }));
    const response = await post(endpoint, request(w));
    expect(response.status).toBe(500);
    await expect(createCarriageReplies(w.gate).a2a(response, sentTo(w, endpoint))).resolves.toEqual(
      { admitted: true },
    );
  });

  it("never treats HTTP 200 with an unsigned refusal as a reply", async () => {
    const w = await world();
    const endpoint = `${await peerServer(async () => ({
      status: 200,
      frame: {
        method: "POST",
        path: "/a2a",
        headers: { "Content-Type": "application/json" },
        body: envelopeBytes({
          jsonrpc: "2.0",
          id: w.sent.message.id,
          result: { message: { parts: [{ data: { reason: "refused" } }] }, outcome: "admitted" },
        }),
      },
    }))}/a2a`;
    const { gate, verdicts } = recording(w.gate);
    const response = await post(endpoint, request(w));
    expect(response.status).toBe(200);
    await expect(createCarriageReplies(gate).a2a(response, sentTo(w, endpoint))).resolves.toEqual({
      admitted: false,
    });
    expect(verdicts).toEqual([]);
    // Bodies that are not JSON-RPC at all are not replies either.
    for (const body of [new TextEncoder().encode("ok"), envelopeBytes({ result: null })])
      await expect(
        createCarriageReplies(gate).a2a({ status: 200, headers: {}, body }, sentTo(w, endpoint)),
      ).resolves.toEqual({ admitted: false });
    expect(verdicts).toEqual([]);
  });

  it("refuses a signed reply that correlates with no sent message", async () => {
    const w = await world();
    const endpoint = await a2aPeer(w, async (reply, id) => ({
      status: 200,
      frame: a2aResponse(carriageBytes(reply.wire), id, "/a2a"),
    }));
    const { gate, verdicts } = recording(w.gate);
    const response = await post(endpoint, request(w));
    await expect(
      createCarriageReplies(gate).a2a(response, sentTo(w, endpoint, UNSENT)),
    ).resolves.toEqual({ admitted: false });
    expect(verdicts).toMatchObject([{ outcome: "refused", reason: "wrong-audience" }]);
  });

  it("refuses a signed reply whose inReplyTo names another message", async () => {
    const w = await world();
    const endpoint = await a2aPeer(w, async (reply, id) => ({
      status: 200,
      frame: a2aResponse(carriageBytes(await variant(w, reply, { inReplyTo: UNSENT })), id, "/a2a"),
    }));
    const { gate, verdicts } = recording(w.gate);
    const response = await post(endpoint, request(w));
    await expect(createCarriageReplies(gate).a2a(response, sentTo(w, endpoint))).resolves.toEqual({
      admitted: false,
    });
    expect(verdicts).toMatchObject([{ outcome: "refused", reason: "wrong-audience" }]);
  });

  it("refuses a signed reply that moves to another conversation", async () => {
    const w = await world();
    const endpoint = await a2aPeer(w, async (reply, id) => ({
      status: 200,
      frame: a2aResponse(
        carriageBytes(await variant(w, reply, { conversation: OTHER_CONVERSATION })),
        id,
        "/a2a",
      ),
    }));
    const { gate, verdicts } = recording(w.gate);
    const response = await post(endpoint, request(w));
    await expect(createCarriageReplies(gate).a2a(response, sentTo(w, endpoint))).resolves.toEqual({
      admitted: false,
    });
    expect(verdicts).toMatchObject([{ outcome: "refused", reason: "wrong-audience" }]);
  });

  it("admits a correlated signed refusal carried by HTTP 200 as the gate's verdict", async () => {
    const w = await world();
    const endpoint = await a2aPeer(w, async (reply, id) => ({
      status: 200,
      frame: a2aResponse(
        carriageBytes(
          await variant(w, reply, {
            kind: "refuse",
            body: { ref: id, reason: "unsupported-operation" },
          }),
        ),
        id,
        "/a2a",
        "TASK_STATE_COMPLETED",
      ),
    }));
    const { gate, verdicts } = recording(w.gate);
    const response = await post(endpoint, request(w));
    expect(response.status).toBe(200);
    // The refusal is the peer's signed answer: the gate admits it as the reply, whatever HTTP says.
    await expect(createCarriageReplies(gate).a2a(response, sentTo(w, endpoint))).resolves.toEqual({
      admitted: true,
    });
    expect(verdicts).toMatchObject([{ outcome: "admitted", conversation: CONVERSATION }]);
  });

  it("refuses a correlated reply signed by another pinned actor", async () => {
    const w = await world();
    const endpoint = await a2aPeer(w, async (reply, id) => ({
      status: 200,
      frame: a2aResponse(
        carriageBytes(
          await craftSigned(w.other, {
            ...reply.message,
            id: "urn:uuid:00000000-0000-4000-8000-0000000000ab",
            from: { actor: third.actor, onBehalfOf: third.party },
          }),
        ),
        id,
        "/a2a",
      ),
    }));
    const { gate, verdicts } = recording(w.gate);
    const response = await post(endpoint, request(w));
    await expect(createCarriageReplies(gate).a2a(response, sentTo(w, endpoint))).resolves.toEqual({
      admitted: false,
    });
    expect(verdicts).toMatchObject([{ outcome: "refused", reason: "wrong-audience" }]);
  });

  it("refuses tampered reply bytes", async () => {
    const w = await world();
    const endpoint = await a2aPeer(w, async (reply, id) => ({
      status: 200,
      frame: a2aResponse(carriageBytes(tampered(reply.wire)), id, "/a2a"),
    }));
    const { gate, verdicts } = recording(w.gate);
    const response = await post(endpoint, request(w));
    await expect(createCarriageReplies(gate).a2a(response, sentTo(w, endpoint))).resolves.toEqual({
      admitted: false,
    });
    expect(verdicts).toMatchObject([{ outcome: "refused", reason: "bad-signature" }]);
  });

  it("refuses a reply whose A2A headers omit the required extension", async () => {
    const w = await world();
    const endpoint = await a2aPeer(w, async (reply, id) => {
      const frame = a2aResponse(carriageBytes(reply.wire), id, "/a2a");
      return { status: 200, frame: { ...frame, headers: { "Content-Type": "application/json" } } };
    });
    const { gate, verdicts } = recording(w.gate);
    const response = await post(endpoint, request(w));
    await expect(createCarriageReplies(gate).a2a(response, sentTo(w, endpoint))).resolves.toEqual({
      admitted: false,
    });
    expect(verdicts).toMatchObject([{ outcome: "refused", reason: "malformed" }]);
  });
});

describe("MCP send carriage replies", () => {
  async function mcpWorld() {
    const w = await world();
    let mcp: { server: FictionalAuthorizationServer; token: ChannelToken } | undefined;
    let answer: (reply: { wire: unknown; message: object }, id: string) => HttpExchange = (
      reply,
      id,
    ) => mcpResponse(carriageBytes(reply.wire), id);
    const base = await peerServer(async (frame) => {
      if (!mcp) throw new Error("the tool server is not ready");
      const reply = await w.peerReply(
        { carriage: "mcp-request", frame, server: mcp.server },
        MCP_BINDING,
      );
      return { status: 200, frame: answer(reply as never, w.sent.message.id) };
    });
    const endpoint = `${base}/mcp`;
    const server = new FictionalAuthorizationServer(
      "https://issuer.example",
      RESOURCE,
      await newIssuer(),
    );
    mcp = { server, token: await server.token(server.authorize({ resource: RESOURCE })) };
    const token = mcp.token;
    const call = () =>
      post(
        endpoint,
        mcpRequest(
          "tools/call",
          w.sent.message.id,
          "/mcp",
          token,
          RESOURCE,
          carriageBytes({ format: "awp-jws-compact/0.1", jws: w.sent.compactJws }),
        ),
      );
    return {
      w,
      endpoint,
      call,
      answer: (next: typeof answer) => {
        answer = next;
      },
    };
  }

  it("releases one message and admits the peer's signed tool result through the gate", async () => {
    const { w, endpoint, call } = await mcpWorld();
    const { gate, verdicts } = recording(w.gate);
    await expect(
      createCarriageReplies(gate).mcp(await call(), mcpSent(w, endpoint)),
    ).resolves.toEqual({ admitted: true });
    expect(verdicts).toMatchObject([{ outcome: "admitted", conversation: CONVERSATION }]);
  });

  it("admits a result naming the token's own resource and refuses one naming another server", async () => {
    const own = await mcpWorld();
    expect(own.endpoint).not.toBe(RESOURCE);
    own.answer((reply, id) => mcpResponse(carriageBytes(reply.wire), id, RESOURCE));
    await expect(
      createCarriageReplies(own.w.gate).mcp(await own.call(), mcpSent(own.w, own.endpoint)),
    ).resolves.toEqual({ admitted: true });

    // A result naming the endpoint, not the resource the grant was issued for, is refused.
    const byEndpoint = await mcpWorld();
    byEndpoint.answer((reply, id) =>
      mcpResponse(carriageBytes(reply.wire), id, byEndpoint.endpoint),
    );
    const named = recording(byEndpoint.w.gate);
    await expect(
      createCarriageReplies(named.gate).mcp(
        await byEndpoint.call(),
        mcpSent(byEndpoint.w, byEndpoint.endpoint),
      ),
    ).resolves.toEqual({ admitted: false });
    expect(named.verdicts).toMatchObject([{ outcome: "refused", reason: "not-authorised" }]);

    // Without the grant's resource there is nothing to check the result against: not a reply.
    const unbound = await mcpWorld();
    const quiet = recording(unbound.w.gate);
    await expect(
      createCarriageReplies(quiet.gate).mcp(
        await unbound.call(),
        sentTo(unbound.w, unbound.endpoint),
      ),
    ).resolves.toEqual({ admitted: false });
    expect(quiet.verdicts).toEqual([]);

    const other = await mcpWorld();
    other.answer((reply, id) =>
      mcpResponse(carriageBytes(reply.wire), id, "https://tools.elsewhere.example/mcp"),
    );
    const { gate, verdicts } = recording(other.w.gate);
    await expect(
      createCarriageReplies(gate).mcp(await other.call(), mcpSent(other.w, other.endpoint)),
    ).resolves.toEqual({ admitted: false });
    expect(verdicts).toMatchObject([{ outcome: "refused", reason: "not-authorised" }]);
  });

  it("refuses a signed result that correlates with no sent message", async () => {
    const { w, endpoint, call } = await mcpWorld();
    const { gate, verdicts } = recording(w.gate);
    await expect(
      createCarriageReplies(gate).mcp(await call(), mcpSent(w, endpoint, UNSENT)),
    ).resolves.toEqual({ admitted: false });
    expect(verdicts).toMatchObject([{ outcome: "refused", reason: "wrong-audience" }]);
  });

  it("refuses tampered result bytes and never treats an error result without a copy as a reply", async () => {
    const tamper = await mcpWorld();
    tamper.answer((reply, id) => mcpResponse(carriageBytes(tampered(reply.wire)), id));
    const { gate, verdicts } = recording(tamper.w.gate);
    await expect(
      createCarriageReplies(gate).mcp(await tamper.call(), mcpSent(tamper.w, tamper.endpoint)),
    ).resolves.toEqual({ admitted: false });
    expect(verdicts).toMatchObject([{ outcome: "refused", reason: "bad-signature" }]);

    const unsigned = await mcpWorld();
    unsigned.answer((_reply, id) => ({
      method: "POST",
      path: "/mcp",
      headers: { "Content-Type": "application/json" },
      body: envelopeBytes({
        jsonrpc: "2.0",
        id,
        result: {
          resultType: "complete",
          content: [{ type: "text", text: "Delivered." }],
          isError: false,
        },
      }),
    }));
    const quiet = recording(unsigned.w.gate);
    await expect(
      createCarriageReplies(quiet.gate).mcp(
        await unsigned.call(),
        mcpSent(unsigned.w, unsigned.endpoint),
      ),
    ).resolves.toEqual({ admitted: false });
    expect(quiet.verdicts).toEqual([]);
  });
});
