// AUTHORED-BY Codex GPT-6.1 Sol
import type { RequestListener } from "node:http";
import { Readable } from "node:stream";
import { expect, it, vi } from "vitest";
import type { AgentHost } from "../host.js";
import { TrustStore } from "../mechanisms/trust.js";
import { CONFIG_ED25519 } from "../profile/configurations.js";
import { PILOT_PROFILE } from "../profile/vocabulary.js";
import { AgentRuntime } from "../runtime/agent.js";
import type { HandlerContext } from "../runtime/operations.js";
import { Cast, craftSigned, mandateOf } from "../scenarios/common.js";
import { MemoryLedger } from "../store/ledger.js";
import { MemoryStateStore } from "../store/state.js";
import { startPublicServer } from "./public-http.js";

const server = vi.hoisted(() => ({ handle: undefined as RequestListener | undefined }));
vi.mock("node:http", async (original) => ({
  ...(await original<typeof import("node:http")>()),
  createServer: (handle: RequestListener) => {
    server.handle = handle;
    return {
      once() {},
      listen(_port: number, _host: string, done: () => void) {
        done();
      },
      close(done: () => void) {
        done();
      },
      closeAllConnections() {},
    };
  },
}));

async function fixture() {
  const now = () => new Date("2026-11-13T09:00:00.000Z");
  const cast = new Cast(now);
  const self = { name: "receiver", actor: "urn:agent:receiver", party: "urn:party:receiver" };
  const other = { name: "sender", actor: "urn:agent:sender", party: "urn:party:sender" };
  const operation = { id: "urn:op:catalogue", version: "0.1" };
  const permission = { type: "permission" as const, action: "use" as const, target: operation.id };
  const receiver = await cast.add(self, mandateOf("receiver", [permission]), [operation.id]);
  const sender = await cast.add(other, mandateOf("sender", [permission]), [operation.id]);
  cast.introduce(self.name, other.name);
  const intent = (ctx: HandlerContext) => ({
    action: "use" as const,
    target: operation.id,
    operation: operation.id,
    recipient: ctx.peer.party,
    conversation: ctx.conversation.id,
    parameters: {},
  });
  let holds = true;
  const trust = await TrustStore.load(cast.trust.get(self.name));
  const rt = await AgentRuntime.create({
    identity: self,
    actorKeys: [receiver.actorKey],
    mandateJws: receiver.mandateJws,
    representationJws: receiver.representationJws,
    trust,
    accepted: [CONFIG_ED25519],
    now,
    core: { id: "urn:test:public-response", kind: "scripted", version: "1" },
    store: new MemoryStateStore(),
    ledger: new MemoryLedger(),
    trackHandOff: true,
    gates: { resolver: cast.ownListResolver(self.name, trust) },
    handlers: [
      {
        description: {
          ...operation,
          label: "catalogue",
          pattern: "invoke",
          access: "public",
          roles: ["initiator", "responder"],
          models: [],
          effects: [],
          outcomes: [],
        },
        requiresRepresentation: false,
        intentForInvoke: intent,
        onInvoke: (ctx) => ({
          type: "deliver",
          output: {},
          intent: intent(ctx),
          conditions: [{ kind: "reply", ref: { id: ctx.conversation.id } }],
        }),
      },
    ],
    disclosureChecks: {
      reply: (ref) =>
        ref.id === "urn:conversation:catalogue:1" && !holds
          ? { ok: false, reason: "lapsed" }
          : { ok: true },
    },
  });
  const receive = (n: number) =>
    craftSigned(sender, {
      id: `urn:request:${n}`,
      conversation: `urn:conversation:catalogue:${n}`,
      profile: PILOT_PROFILE,
      configuration: CONFIG_ED25519,
      kind: "invoke",
      from: { actor: other.actor, onBehalfOf: other.party },
      to: { actor: self.actor, party: self.party },
      createdAt: now().toISOString(),
      expiresAt: "2026-11-13T10:00:00.000Z",
      body: { operation, input: {}, basis: { kind: "public" } },
    }).then((wire) => rt.receive(wire));
  const first = required((await receive(1)).outbound[0]);
  const second = required((await receive(2)).outbound[0]);
  const ack = vi.fn(async (ids: string[]) => rt.markHandedOff(ids));
  const host = {
    call: async (work: () => Promise<unknown>) => work(),
    deliver: async () => ({
      step: { disposition: "accepted", messageId: "urn:request" },
      outbound: rt.undeliveredOutbound().map((out) => ({ id: out.id, envelope: out.wire })),
    }),
    ack,
    agent: { rt },
  } as unknown as AgentHost;
  const log = vi.fn();
  const listener = await startPublicServer(
    host,
    { version: 1, host: "127.0.0.1", port: 4319 },
    log,
  );
  log.mockClear();
  return {
    rt,
    first,
    second,
    ack,
    listener,
    log,
    allow: () => {
      holds = true;
    },
    lapse: () => {
      holds = false;
    },
  };
}

function request(state: "open" | "destroyed" | "ended" = "open") {
  const body = Buffer.from(
    JSON.stringify({ wire: { format: "awp-unsigned-json/0.1", payload: "{}" } }),
  );
  const req = Object.assign(Readable.from([body]), {
    method: "POST",
    url: "/awp/public",
    headers: { host: "127.0.0.1:4319", "content-length": String(body.length) },
  });
  let complete = (_text: string) => {};
  const written = new Promise<string>((resolve) => {
    complete = resolve;
  });
  const res = {
    destroyed: state === "destroyed",
    writableEnded: state === "ended",
    headersSent: false,
    writeHead: vi.fn(() => {
      res.headersSent = true;
    }),
    end: vi.fn((text: string) => complete(text)),
  };
  const handle = server.handle;
  if (!handle) throw new Error("Missing HTTP handler");
  handle(req as Parameters<RequestListener>[0], res as unknown as Parameters<RequestListener>[1]);
  return { written, res };
}

it("writes only current replies, then acknowledges only those written; a withheld reply can leave later", async () => {
  const f = await fixture();
  const transmit = f.rt.transmit.bind(f.rt);
  vi.spyOn(f.rt, "transmit").mockImplementation((req, io) =>
    transmit(req, {
      ...io,
      send: (out, check) => {
        if (req.messageId === f.second.id) f.lapse();
        return io.send(out, check);
      },
    }),
  );
  try {
    const response = request();
    const body = JSON.parse(await response.written);
    expect(body.outbound).toEqual([f.second.wire]);
    await vi.waitFor(() => expect(f.ack).toHaveBeenCalledExactlyOnceWith([f.second.id]));
    expect(response.res.end.mock.invocationCallOrder[0]).toBeLessThan(
      required(f.ack.mock.invocationCallOrder[0]),
    );
    expect(f.rt.transmissions()).toContainEqual(
      expect.objectContaining({ messageId: f.first.id, status: "not-sent" }),
    );
    f.allow();
    expect(f.rt.undeliveredOutbound().map((out) => out.id)).toEqual([f.first.id]);
    const repeated = request();
    expect(JSON.parse(await repeated.written).outbound).toEqual([f.first.wire]);
    await vi.waitFor(() => expect(f.ack).toHaveBeenLastCalledWith([f.first.id]));
    expect(f.rt.undeliveredOutbound()).toEqual([]);
  } finally {
    await f.listener.close();
    f.rt.close();
  }
});

it.each([
  "destroyed",
  "ended",
] as const)("an unwritable public response (%s) stays uncertain and unacknowledged until a resend", async (state) => {
  const f = await fixture();
  try {
    const response = request(state);
    await vi.waitFor(() =>
      expect(f.rt.transmissions().map((record) => record.status)).toEqual([
        "uncertain",
        "uncertain",
      ]),
    );
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(response.res.writeHead).not.toHaveBeenCalled();
    expect(response.res.end).not.toHaveBeenCalled();
    expect(f.ack).not.toHaveBeenCalled();
    expect(f.log).not.toHaveBeenCalled();
    expect(f.rt.undeliveredOutbound().map((out) => out.id)).toEqual([f.first.id, f.second.id]);
    const repeated = request();
    expect(JSON.parse(await repeated.written).outbound).toEqual([f.first.wire, f.second.wire]);
    await vi.waitFor(() =>
      expect(f.ack).toHaveBeenCalledExactlyOnceWith([f.first.id, f.second.id]),
    );
    expect(
      f.rt.transmissions().map((record) => ({ status: record.status, attempts: record.attempts })),
    ).toEqual([
      { status: "sent", attempts: 2 },
      { status: "sent", attempts: 2 },
    ]);
    expect(f.rt.undeliveredOutbound()).toEqual([]);
  } finally {
    await f.listener.close();
    f.rt.close();
  }
});

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing public response fixture value");
  return value;
}
