// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80d, review round 1)
// AUTHORED-BY Claude Opus 5.5 (sst-1ihp)
// End-to-end A2A and MCP send carriage over loopback: the gate releases one message, the real
// executor projector and executor send it through the channels send half to a peer running the
// reference runtime, and the signed reply comes back through createCarriageReplies to the gate.
// This is the only daemon file the layer lint lets import send subpaths (Brief 60-80d).
import { A2A_DATA_PART, MCP_STRUCTURED, type SendGrant } from "@jeswr/agent-channels";
import { createA2aSend } from "@jeswr/agent-channels/a2a/send";
import { createMcpSend } from "@jeswr/agent-channels/mcp/send";
import * as execution from "@jeswr/agent-executor";
import { createMemoryStores } from "@jeswr/agent-executor/testing";
import { AGENT, issueApproval, solidOdrlEngine, verifyApproval } from "@jeswr/agent-mandate";
import { type ActionProposal, canonicalJson, shownProposalDigest } from "@jeswr/agent-model";
import { CONFIG_ED25519, saveAgent } from "@jeswr/agent-reference";
import { A2A_BINDING, a2aRequest, a2aResponse } from "@jeswr/agent-reference/bindings/a2a";
import { envelopeBytes, type HttpExchange } from "@jeswr/agent-reference/bindings/bytes";
import {
  type ChannelToken,
  FictionalAuthorizationServer,
  MCP_BINDING,
  mcpDiscovery,
  mcpResponse,
  mcpToolList,
  readMcpRequest,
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
import { generateKeyPairForSuite } from "@jeswr/solid-vc";
import { mkdtemp, rm } from "fs/promises";
import { createServer, type IncomingMessage, type Server } from "http";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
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
const account = { id: "carriage-account" };
const CONVERSATION = "urn:uuid:00000000-0000-4000-8000-100000000079";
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

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

type Respond = (frame: HttpExchange) => Promise<{ status: number; frame: HttpExchange }>;
async function peerServer(respond: Respond) {
  const server: Server = createServer(async (request: IncomingMessage, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const frame: HttpExchange = {
      method: "POST",
      path: request.url ?? "/",
      headers: Object.fromEntries(
        SPELLINGS.flatMap((name) => {
          const value = request.headers[name.toLowerCase()];
          return typeof value === "string" ? [[name, value]] : [];
        }),
      ),
      body: new Uint8Array(Buffer.concat(chunks)),
    };
    try {
      const out = await respond(frame);
      response.writeHead(out.status, out.frame.headers);
      response.end(out.frame.body);
    } catch (error) {
      response.writeHead(500, { "Content-Type": "text/plain" });
      response.end(String(error));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanup.push(() => {
    server.closeAllConnections();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

type Kind = "a2a" | "mcp-http";
type Answer = (
  reply: { wire: unknown } | undefined,
  id: string,
) => {
  status: number;
  frame: HttpExchange;
};

async function composed(kind: Kind, answer?: Answer) {
  const root = await mkdtemp(join(tmpdir(), "carriage-e2e-"));
  cleanup.push(() => rm(root, { recursive: true, force: true }));
  const cast = new Cast(now);
  const sender = await cast.add(agent, schedulingMandate([peer.party]), [SCHEDULE_OP.id]);
  const receiver = await cast.add(peer, schedulingMandate([agent.party]), [SCHEDULE_OP.id]);
  cast.introduce(agent.name, peer.name);
  for (const provisioned of [sender, receiver]) {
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
  const opening = await craftSigned(receiver, {
    profile: "https://w3id.org/jeswr/awp/profile/pilot/0.1",
    configuration: CONFIG_ED25519,
    id: "urn:uuid:00000000-0000-4000-8000-000000000079",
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

  // The peer: the reference runtime answers the released invoke with a signed deliver.
  let mcp: { server: FictionalAuthorizationServer; token: ChannelToken } | undefined;
  const reply = (step: Awaited<ReturnType<typeof peerRuntime.receive>>, id: string) =>
    step.outbound.find((item) => item.message.inReplyTo === id);
  const base = await peerServer(async (frame) => {
    if (kind === "a2a") {
      const id = (JSON.parse(Buffer.from(frame.body).toString()) as { id: string }).id;
      const step = await peerRuntime.receive(
        { carriage: "a2a-request", frame },
        {
          binding: A2A_BINDING,
        },
      );
      const found = reply(step, id);
      return answer
        ? answer(found, id)
        : {
            status: 200,
            frame: a2aResponse(carriageBytes(found?.wire), id, "/a2a", "TASK_STATE_COMPLETED"),
          };
    }
    if (!mcp) throw new Error("the tool server is not ready");
    const request = readMcpRequest(frame, mcp.server);
    const id = String(request.id);
    if (request.method === "server/discover") return { status: 200, frame: json(mcpDiscovery(id)) };
    if (request.method === "tools/list") return { status: 200, frame: json(mcpToolList(id)) };
    const step = await peerRuntime.receive(
      { carriage: "mcp-request", frame, server: mcp.server },
      { binding: MCP_BINDING },
    );
    const found = reply(step, id);
    return answer
      ? answer(found, id)
      : { status: 200, frame: mcpResponse(carriageBytes(found?.wire), id, mcp.server.resource) };
  });
  const endpoint = `${base}/${kind === "a2a" ? "a2a" : "mcp"}`;
  if (kind === "mcp-http") {
    const server = new FictionalAuthorizationServer(
      "https://issuer.example",
      endpoint,
      await newIssuer(),
    );
    mcp = { server, token: await server.token(server.authorize({ resource: endpoint })) };
  }
  const grant: SendGrant = mcp
    ? { access: "send", accessToken: mcp.token.value, resource: mcp.token.resource }
    : { access: "send", accessToken: "a2a-carries-no-credential" };
  const tokens = { send: vi.fn(async () => grant) };

  // The trusted preload's composition: the send half verifies with the gate and hands every
  // response to the gate through createCarriageReplies.
  const verdicts: GateVerdict[] = [];
  const recorded: Pick<Gate, "receiveCarriage"> = {
    async receiveCarriage(...args) {
      const verdict = await gate.receiveCarriage(...args);
      verdicts.push(verdict);
      return verdict;
    },
  };
  const replies = daemon.createCarriageReplies(recorded);
  const common = {
    account,
    verify: (jws: string, context?: Parameters<Gate["verifyOwn"]>[1]) =>
      gate.verifyOwn(jws, context),
    now: () => now().getTime(),
    transport: { allowLoopback: true },
  };
  const send =
    kind === "a2a"
      ? createA2aSend({
          ...common,
          receiveReply: replies.a2a,
          peers: [{ actor: peer.actor, endpoint }],
        })
      : createMcpSend({
          ...common,
          receiveReply: replies.mcp,
          peer: { actor: peer.actor, endpoint },
        });
  const carriage = kind === "a2a" ? A2A_DATA_PART : MCP_STRUCTURED;
  const proposal: ActionProposal = {
    type: "action-proposal",
    id: "https://pod.example/agent/proposals/meeting.ttl",
    intent: {
      operation: SCHEDULE_OP.id,
      operationVersion: SCHEDULE_OP.version,
      action: `${AGENT}SendMessage`,
      target: SCHEDULE_OP.id,
      binding: kind,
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
  const bindings: Record<string, execution.SendBinding> = {
    [kind]: {
      id: kind,
      carriage,
      send: {
        preview: (wire) => send.preview(wire),
        render: (renderable, profile, expected) => send.render(renderable, profile, expected),
        transmit: (wire, io) => send.transmit(wire, io),
        // The trusted validator binds the intent terms and account, then the channel's wire.
        async validate(wire, { account: destination, intent, renderable, expected }) {
          const { termsDigest: _draft, ...draft } = proposal.intent;
          const { termsDigest: _supplied, ...supplied } = intent;
          if (destination.id !== account.id || canonicalJson(supplied) !== canonicalJson(draft))
            return { ok: false, reason: "terms-digest-mismatch" };
          return send.validate(wire, renderable, expected);
        },
      },
    },
  };
  const stores = createMemoryStores(AT);
  const approvalKey = await generateKeyPairForSuite(`${agent.party}-approval`, "P-256");
  let approval: string | undefined;
  const mandate = {
    id: "urn:test:vc-mandate",
    issuer: agent.party,
    subject: agent.actor,
    validFrom: AT,
    validUntil: UNTIL,
    autonomous: { id: "urn:test:autonomous", permissions: [] },
    withApproval: {
      id: "urn:test:schedule-policy",
      permissions: [
        { type: "permission", action: proposal.intent.action, target: proposal.intent.target },
      ],
    },
    prohibitions: [],
    limits: [],
  } satisfies execution.AccountingMandate;
  const executor = execution.createExecutor({
    ...stores,
    ownerWebId: agent.party,
    agentWebId: agent.actor,
    tokens,
    bindings,
    summarize: daemon.summarizeGateDecision,
    approvals: {
      findVerified: async (context) => {
        if (!approval) return [];
        const result = await verifyApproval(approval, {
          ...context,
          id: `${context.proposal}#approval`,
          now,
          webIdKeyResolver: {
            isControlledBy: async (method, controller) =>
              method === approvalKey.verificationMethod && controller === agent.party,
            resolveKey: async () => approvalKey.publicKey,
          },
        });
        return result.valid ? [result.approval] : [];
      },
    },
    mandates: { load: async () => mandate },
    policy: solidOdrlEngine,
    dryRun: false,
  });
  cleanup.push(() => executor.drain());
  return {
    endpoint,
    verdicts,
    tokens,
    proposal,
    executor,
    /** The real projector, signing through the leased gate: no preview-mismatch. */
    async project() {
      const entry = await daemon.createDaemonOutboxProjector({
        bindings,
        accounts: { [kind]: account },
        sign: (draft) => gate.release(draft),
      })(proposal);
      stores.entries.set(proposal.id, entry);
      return entry;
    },
    async approve(entry: execution.OutboxEntry) {
      approval = await issueApproval(
        {
          id: `${entry.proposal.id}#approval`,
          approves: entry.proposal.id,
          termsDigest: entry.proposal.intent.termsDigest,
          shownDigest: shownProposalDigest(entry.proposal),
          expires: UNTIL,
          decision: "approve",
        },
        approvalKey,
        now(),
      );
    },
  };
}

function json(value: unknown): HttpExchange {
  return {
    method: "POST",
    path: "/",
    headers: { "Content-Type": "application/json" },
    body: envelopeBytes(value),
  };
}

describe.each([
  "a2a",
  "mcp-http",
] as const)("%s send carriage composed with the executor and gate", (kind) => {
  it("projects without preview-mismatch, sends after approval and admits the signed reply", async () => {
    const c = await composed(kind);
    const entry = await c.project();
    const label = kind === "a2a" ? "A2A" : "MCP";
    // The owner reads the pinned endpoint (where it goes) before the signed message.
    expect(entry.proposal.renderedPreview).toContain(
      `\n\nWhere it is sent:\n${label} endpoint the operator pinned: ${c.endpoint}\n\n`,
    );
    expect(await c.executor.transmit(c.proposal.id)).toMatchObject({
      status: "awaiting-approval",
    });
    await c.approve(entry);
    expect(await c.executor.transmit(c.proposal.id)).toMatchObject({ status: "sent" });
    expect(c.verdicts).toMatchObject([{ outcome: "admitted", conversation: CONVERSATION }]);
    expect(await c.executor.transmit(c.proposal.id)).toMatchObject({ status: "duplicate" });
    expect(c.tokens.send).toHaveBeenCalledOnce();
  });

  it("records an unsigned non-result response as uncertain, never as delivered", async () => {
    const c = await composed(kind, (_reply, id) => ({
      status: 500,
      frame: json({ jsonrpc: "2.0", id, error: { code: -32603, message: "refused" } }),
    }));
    const entry = await c.project();
    await c.approve(entry);
    expect(await c.executor.transmit(c.proposal.id)).toMatchObject({ status: "uncertain" });
    expect(c.verdicts).toEqual([]);
  });
});
