// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.5 (L2 S1)
import { MemoryLedger } from "@jeswr/agent-audit";
import {
  composeApprovalPreview,
  type OutboxEntry,
  ProposalRefusedError,
  proposalTermsDigest,
} from "@jeswr/agent-executor";
import {
  type ActionProposal,
  type ConversationTurn,
  canonicalJson,
  digestBytes,
  recordFromTurtle,
  recordToTurtle,
} from "@jeswr/agent-model";
import { exampleRecords } from "@jeswr/agent-model/testing";
import {
  type ConversationInput,
  type Gateway,
  GatewayError,
  type ModelCall,
} from "@jeswr/agent-model-gateway";
import type { ChangeEvent, NotificationsClient, Subscription } from "@jeswr/pod-notifications";
import { createAt } from "@jeswr/storage-client/helpers";
import { mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, expect, it, vi } from "vitest";
import { harness as memoryHarness } from "../../../packages/agent-memory/test/helpers.js";
import {
  CONTEXT_TEXT_LIMIT,
  CONTEXT_TURNS,
  MAX_ATTEMPTS,
  parseCommand,
  REPLIES,
} from "../src/conversations.js";
import { createDaemon } from "../src/daemon.js";
import { createRememberApprovals } from "../src/remember.js";
import { createMemoryPod, createMemoryState, createTestMemory } from "../src/testing.js";
import type { DaemonOptions, ProposalResult } from "../src/types.js";
import { PodWorkspace } from "../src/workspace.js";
import { fixtureBindings } from "./fixture-binding.js";
import { testRecordPort } from "./record-port.js";

const ROOT = "https://pod.example/";
const OWNER = `${ROOT}profile/card#me`;
const AGENT_ID = `${ROOT}profile/agent#me`;
const AT = Date.parse("2026-11-01T12:00:00.000Z");
const CONVERSATION = `${ROOT}agent/conversations/c1/`;
const sendProposal = {
  ...exampleRecords["action-proposal"],
  id: "urn:proposal:chat",
  intent: {
    ...exampleRecords["action-proposal"].intent,
    action: "https://jeswr.org/ns/agent#SendMessage",
    recipientHash: `sha256:${"a".repeat(64)}`,
  },
} as ActionProposal;
const call = (id: string): ModelCall => ({
  id: `urn:model-call:${id}`,
  context: "proposer",
  provider: "openai",
  model: "fixture",
  tokens: { input: 7, output: 3 },
  inputTokens: 7,
  outputTokens: 3,
  toolCalls: 1,
  latencyMs: 5,
  retries: 0,
});
type Converse = NonNullable<Gateway["proposer"]["converse"]>;

function harness() {
  const pod = createMemoryPod();
  const workspace = new PodWorkspace({
    io: pod.io,
    storage: pod.storage,
    root: ROOT,
    ownerWebId: OWNER,
    privateTypeIndex: `${ROOT}settings/privateTypeIndex.ttl`,
  });
  const state = createMemoryState();
  const ledger = new MemoryLedger();
  const changes: ((change: ChangeEvent) => void)[] = [];
  const subscription: Subscription = {
    topics: [],
    state: "live",
    channel: "websocket",
    on: vi.fn((event: string, handler: (value: ChangeEvent) => void) => {
      if (event === "change") changes.push(handler);
      return vi.fn();
    }) as unknown as Subscription["on"],
    close: vi.fn(async () => undefined),
    async *[Symbol.asyncIterator]() {},
  };
  const notifications: NotificationsClient = {
    subscribe: vi.fn(async () => subscription),
    plan: () => ({ channel: "websocket", reason: "fixture" }),
  };
  const executor = {
    status: vi.fn(async (): Promise<"running" | "paused" | "stopped"> => "running"),
    runOutboxOnce: vi.fn(async () => ({})),
    onControlOrMandateChange: vi.fn(async () => ({})),
    onApprovalChange: vi.fn(async () => ({})),
    transmit: vi.fn(),
    drain: vi.fn(async (): Promise<void> => undefined),
  };
  let calls = 0;
  const converse = vi.fn<Converse>(async () => ({
    reply: "Here is my answer.",
    proposals: [],
    calls: [call(`default-${calls++}`)],
  }));
  const render = (proposal: OutboxEntry["proposal"]): OutboxEntry["renderable"] => ({
    compactJws: "fixture.signed.carrier",
    message: {
      profile: "urn:profile:fixture",
      configuration: "urn:config:fixture",
      id: "urn:message:fixture",
      conversation: proposal.intent.conversation,
      kind: "invoke",
      from: { actor: AGENT_ID },
      createdAt: new Date(AT).toISOString(),
      expiresAt: "2026-11-02T12:00:00.000Z",
      body: {
        operation: { id: proposal.intent.operation, version: "1" },
        input: {},
        basis: { kind: "public" },
      },
    },
  });
  const release = vi.fn(async (proposal: ActionProposal) => ({
    ok: true as const,
    renderable: render(proposal),
    preview: "Fixture preview",
  }));
  const options: DaemonOptions = {
    gate: {
      ...testRecordPort(AGENT_ID, OWNER),
      release,
      async check() {
        throw new Error("No channel messages in conversation fixtures");
      },
    },
    workspace,
    notifications,
    executor,
    bindings: fixtureBindings("direct"),
    lease: state.lease,
    checkpoints: state.checkpoints,
    proposalResults: state.proposalResults,
    accounts: [],
    ownerWebId: OWNER,
    agentWebId: AGENT_ID,
    audit: {
      append: async (r, at) => ledger.append(r, at),
      entries: () => ledger.entries(),
      sync: async () => undefined,
    },
    project: async (proposal, sign) => {
      const released = await sign();
      if (!released.ok) throw new ProposalRefusedError(released.reason);
      const { renderable } = released;
      const bytes = canonicalJson(renderable);
      const wire = { bytes, digest: digestBytes(bytes), mediaType: "application/json" };
      const entry: OutboxEntry = {
        proposal: {
          ...proposal,
          renderedPreview: composeApprovalPreview(released.preview, wire.bytes),
          intent: { ...proposal.intent },
        },
        renderable,
        account: { id: "fixture" },
        wire,
        wireDigest: wire.digest,
      };
      entry.proposal.intent.termsDigest = proposalTermsDigest(entry);
      return entry;
    },
    gateway: {
      reader: { extract: vi.fn() },
      proposer: {
        propose: vi.fn(async () => {
          throw new Error("Channel proposer unused here");
        }),
        converse,
      },
    },
    memory: createTestMemory(),
    proposerContext: {
      pod: {
        root: ROOT,
        webId: OWNER,
        read: vi.fn(),
        write: vi.fn(),
        delete: vi.fn(),
        list: vi.fn(),
      },
      instructions: "Synthetic fixture",
    },
    isFlagged: vi.fn(async () => false),
    now: () => AT,
  };
  /** Write a turn exactly as the suite's appendOwnerTurn does: Turtle at `<n>.ttl`, If-None-Match. */
  async function turn(n: number, text: string, changes: Partial<ConversationTurn> = {}) {
    const record: ConversationTurn = {
      type: "conversation-turn",
      id: `${CONVERSATION}${n}.ttl`,
      conversation: CONVERSATION,
      attributedTo: OWNER,
      role: "owner",
      text,
      createdAt: new Date(AT - 60_000 + n).toISOString(),
      refersToProposal: [],
      ...changes,
    };
    await createAt(pod.storage, `${CONVERSATION}${n}.ttl`, await recordToTurtle(record), {
      contentType: "text/turtle",
    });
    return record;
  }
  async function turns() {
    const all: ConversationTurn[] = [];
    for (const { url } of await workspace.turns(CONVERSATION)) {
      const read = await pod.storage.read(url);
      const record = await recordFromTurtle(await read.text(), url).catch(() => undefined);
      if (record?.type === "conversation-turn") all.push(record);
    }
    return all;
  }
  const records = (type: string) =>
    ledger
      .entries()
      .filter((e) => e.record.type === type)
      .map((e) => ({ record: e.record as Record<string, unknown> }));
  return {
    pod,
    workspace,
    state,
    ledger,
    options,
    executor,
    converse,
    release,
    changes,
    turn,
    turns,
    records,
    daemon: () => createDaemon(options),
  };
}
afterEach(() => {
  vi.restoreAllMocks();
});

it("parses the composer commands", () => {
  expect(parseCommand("/stop")).toEqual({ kind: "stop" });
  expect(parseCommand("  /remember  I like tea ")).toEqual({
    kind: "remember",
    text: "I like tea",
  });
  expect(parseCommand("/remember")).toEqual({ kind: "remember", text: "" });
  expect(parseCommand("/propose a lunch")).toEqual({ kind: "converse", mode: "propose" });
  expect(parseCommand("/proposed lunch")).toEqual({ kind: "converse", mode: "reply" });
  expect(parseCommand("say /stop")).toEqual({ kind: "converse", mode: "reply" });
});

it("answers the newest owner turn with an agent turn in the suite's shape, oldest context first", async () => {
  const h = harness();
  h.converse.mockResolvedValueOnce({
    reply: "I drafted a reply for you to approve.",
    proposals: [{ ...sendProposal, wasGeneratedBy: "urn:model-call:one" }],
    calls: [call("one")],
  });
  await h.daemon().once();
  expect(h.converse).not.toHaveBeenCalled();
  await h.turn(0, "Hello");
  await h.workspace.appendTurn({
    type: "conversation-turn",
    id: `${CONVERSATION}1.ttl`,
    conversation: CONVERSATION,
    attributedTo: AGENT_ID,
    role: "agent",
    text: "Hi, how can I help?",
    createdAt: new Date(AT - 30_000).toISOString(),
    refersToProposal: [],
  });
  await h.turn(2, "Please reply to Sam");
  await h.daemon().once();
  expect(h.converse).toHaveBeenCalledOnce();
  const [input, ctx] = h.converse.mock.calls[0] as [ConversationInput, unknown];
  expect(input).toEqual({
    kind: "owner-conversation",
    mode: "reply",
    turns: [
      { role: "owner", text: "Hello", createdAt: new Date(AT - 60_000).toISOString() },
      {
        role: "agent",
        text: "Hi, how can I help?",
        createdAt: new Date(AT - 30_000).toISOString(),
      },
      {
        role: "owner",
        text: "Please reply to Sam",
        createdAt: new Date(AT - 60_000 + 2).toISOString(),
      },
    ],
  });
  expect(ctx).toMatchObject({ instructions: "Synthetic fixture" });
  expect(typeof (ctx as { memoryRecall: unknown }).memoryRecall).toBe("function");
  const proposalId = h.workspace.proposalLocation(sendProposal.id);
  const all = await h.turns();
  expect(all).toHaveLength(4);
  expect(all[3]).toEqual({
    type: "conversation-turn",
    id: `${CONVERSATION}3.ttl`,
    conversation: CONVERSATION,
    attributedTo: AGENT_ID,
    role: "agent",
    text: "I drafted a reply for you to approve.",
    createdAt: new Date(AT).toISOString(),
    refersToProposal: [proposalId],
  });
  // The proposal took the channel path: gate release, projection, publication and audit.
  expect(h.release).toHaveBeenCalledOnce();
  expect((await h.pod.storage.read(proposalId)).status).toBe(200);
  expect(h.records("proposal").map((e) => e.record.id)).toEqual([proposalId]);
  expect(h.records("ingest").map((e) => e.record.conversation)).toEqual([CONVERSATION]);
  expect(h.records("model-call").map((e) => e.record.id)).toEqual(["urn:model-call:one"]);
  // Answered: later passes neither call the model nor write again.
  await h.daemon().once();
  expect(h.converse).toHaveBeenCalledOnce();
  expect(await h.turns()).toHaveLength(4);
});

it("refuses a gate-refused chat proposal and still replies without referencing it", async () => {
  const h = harness();
  h.release.mockResolvedValueOnce({ ok: false, reason: "prohibited" } as never);
  h.converse.mockResolvedValueOnce({
    reply: "I could not do that.",
    proposals: [{ ...sendProposal, wasGeneratedBy: "urn:model-call:unknown" }],
    calls: [call("one")],
  });
  await h.turn(0, "/propose a payment");
  await h.daemon().once();
  expect(h.converse.mock.calls[0]?.[0].mode).toBe("propose");
  const [, reply] = await h.turns();
  expect(reply).toMatchObject({ role: "agent", refersToProposal: [] });
  expect(h.records("decision").map((e) => e.record.status)).toEqual(["refused"]);
  expect(h.records("proposal")).toEqual([]);
});

it("bounds the context to the last 20 kept turns, each earlier one shortened", async () => {
  const h = harness();
  for (let n = 0; n < 30; n++) await h.turn(n, `${n}:${"x".repeat(3000)}`);
  await h.turn(30, `latest ${"y".repeat(5000)}`);
  await h.daemon().once();
  const input = h.converse.mock.calls[0]?.[0] as ConversationInput;
  expect(input.turns).toHaveLength(CONTEXT_TURNS);
  expect(input.turns[0]?.text.startsWith("11:")).toBe(true);
  expect(input.turns.slice(0, -1).every((t) => t.text.length === CONTEXT_TEXT_LIMIT)).toBe(true);
  expect(input.turns.at(-1)?.text.length).toBe(5007);
  expect(input.turns.at(-1)?.text).toBe(`latest ${"y".repeat(5000)}`);
});

it("ignores turns not from the owner, in the wrong role or stored at another name", async () => {
  const h = harness();
  await h.turn(0, "From someone else", { attributedTo: "https://mallory.example/card#me" });
  await h.daemon().once();
  await h.turn(1, "Owner in the agent role", { role: "agent" });
  await h.daemon().once();
  await h.turn(2, "Moved", { id: `${CONVERSATION}9.ttl` });
  await h.daemon().once();
  await h.pod.storage.create(CONVERSATION, "not turtle {", {
    name: "3.ttl",
    contentType: "text/turtle",
  });
  await h.daemon().once();
  expect(h.converse).not.toHaveBeenCalled();
  // The moved record does not parse at its own URL, the malformed one not at all.
  expect((await h.workspace.turns(CONVERSATION)).length).toBe(4);
  // A real owner turn after them is answered, and the ignored turns are not context.
  await h.turn(4, "Real request");
  await h.daemon().once();
  expect(h.converse.mock.calls[0]?.[0].turns.map((t) => t.text)).toEqual(["Real request"]);
});

it("does not reply while halted, and re-checks the halt before writing", async () => {
  const h = harness();
  await h.turn(0, "Are you there?");
  h.executor.status.mockResolvedValue("stopped");
  await h.daemon().once();
  expect(h.converse).not.toHaveBeenCalled();
  expect(await h.turns()).toHaveLength(1);
  // Halted between the model call and the write: nothing is written until it resumes.
  h.executor.status.mockResolvedValue("running");
  h.converse.mockImplementationOnce(async () => {
    h.executor.status.mockResolvedValue("stopped");
    return { reply: "Yes.", proposals: [], calls: [] };
  });
  await h.daemon().once();
  expect(await h.turns()).toHaveLength(1);
  h.executor.status.mockResolvedValue("running");
  await h.daemon().once();
  expect(h.converse).toHaveBeenCalledOnce();
  expect((await h.turns()).map((t) => t.text)).toEqual(["Are you there?", "Yes."]);
});

it("writes nothing when the model fails, audits its counters and stops retrying", async () => {
  const h = harness();
  const put = vi.spyOn(h.state.proposalResults, "put");
  h.converse.mockRejectedValue(new GatewayError([call("failed")]));
  await h.turn(0, "Hello");
  const log = vi.fn();
  for (let i = 0; i < MAX_ATTEMPTS + 2; i++) await createDaemon({ ...h.options, log }).once();
  // Each session counts afresh; within one session the turn is retried at most MAX_ATTEMPTS times.
  expect(await h.turns()).toHaveLength(1);
  expect(put).not.toHaveBeenCalled();
  expect(h.records("model-call").map((e) => e.record.id)).toEqual(["urn:model-call:failed"]);
  expect(log).toHaveBeenCalledWith("Conversation model call failed; nothing was written");
  h.converse.mockClear();
  const daemon = h.daemon();
  const controller = new AbortController();
  // Bounded within one running session too.
  const running = daemon.run(controller.signal);
  for (let i = 0; i < MAX_ATTEMPTS + 2; i++) {
    await vi.waitFor(() => expect(h.converse.mock.calls.length).toBeGreaterThanOrEqual(1));
    for (const change of h.changes) change({ object: CONVERSATION } as ChangeEvent);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  controller.abort();
  await running;
  expect(h.converse).toHaveBeenCalledTimes(MAX_ATTEMPTS);
  // A non-gateway error is not swallowed.
  h.converse.mockRejectedValueOnce(new Error("bug"));
  await expect(h.daemon().once()).rejects.toThrow("bug");
});

it("replays after a crash without a second model call or a second turn", async () => {
  const h = harness();
  await h.turn(0, "Hello");
  const append = vi.spyOn(h.workspace, "appendTurn").mockRejectedValueOnce(new Error("crash"));
  await expect(h.daemon().once()).rejects.toThrow("crash");
  expect(await h.turns()).toHaveLength(1);
  append.mockRestore();
  await h.daemon().once();
  expect(h.converse).toHaveBeenCalledOnce();
  expect((await h.turns()).map((t) => t.role)).toEqual(["owner", "agent"]);
  // Crash after the write but before its bookkeeping: the agent turn already answers it.
  await h.turn(2, "Thanks");
  const real = h.state.proposalResults.put.bind(h.state.proposalResults);
  const put = vi
    .spyOn(h.state.proposalResults, "put")
    .mockImplementation(async (key: string, result: ProposalResult) => {
      if (result.reply?.state === "written") throw new Error("crash");
      return real(key, result);
    });
  await expect(h.daemon().once()).rejects.toThrow("crash");
  put.mockRestore();
  await h.daemon().once();
  expect(h.converse).toHaveBeenCalledTimes(2);
  expect((await h.turns()).map((t) => t.role)).toEqual(["owner", "agent", "owner", "agent"]);
});

it("re-lists on a 412 race and answers the newest owner turn instead of an out-of-order reply", async () => {
  const h = harness();
  await h.turn(0, "First");
  const create = h.pod.storage.create.bind(h.pod.storage);
  let raced = false;
  vi.spyOn(h.pod.storage, "create").mockImplementation(async (parent, body, options) => {
    if (!raced && `${parent}${options?.name}` === `${CONVERSATION}1.ttl`) {
      raced = true;
      // The owner's next turn wins the same number first.
      await h.turn(1, "Second, sent while you were thinking");
    }
    return create(parent, body, options);
  });
  await h.daemon().once();
  expect(raced).toBe(true);
  // The stale reply is never written; the newer turn is answered on the next pass.
  expect((await h.turns()).map((t) => t.text)).toEqual([
    "First",
    "Second, sent while you were thinking",
  ]);
  await h.daemon().once();
  expect((await h.turns()).map((t) => t.text)).toEqual([
    "First",
    "Second, sent while you were thinking",
    "Here is my answer.",
  ]);
  expect(h.converse).toHaveBeenCalledTimes(2);
  expect(h.converse.mock.calls[1]?.[0].turns.map((t) => t.text)).toEqual([
    "First",
    "Second, sent while you were thinking",
  ]);
});

it("takes the next number when a turn it does not answer to wins the race", async () => {
  const h = harness();
  await h.turn(0, "First");
  const create = h.pod.storage.create.bind(h.pod.storage);
  let raced = false;
  vi.spyOn(h.pod.storage, "create").mockImplementation(async (parent, body, options) => {
    if (!raced && `${parent}${options?.name}` === `${CONVERSATION}1.ttl`) {
      raced = true;
      await h.turn(1, "Not from the owner", { attributedTo: "https://mallory.example/card#me" });
    }
    return create(parent, body, options);
  });
  await h.daemon().once();
  expect((await h.turns()).map((t) => t.id)).toEqual(
    [0, 1, 2].map((n) => `${CONVERSATION}${n}.ttl`),
  );
  expect(h.converse).toHaveBeenCalledOnce();
});

it("gives up reserving after repeated conflicts and finishes on the next pass", async () => {
  const h = harness();
  await h.turn(0, "First");
  vi.spyOn(h.workspace, "appendTurn").mockResolvedValue(false);
  const log = vi.fn();
  await createDaemon({ ...h.options, log }).once();
  expect(log).toHaveBeenCalledWith("Conversation busy; reply left for the next pass");
  vi.mocked(h.workspace.appendTurn).mockRestore();
  await h.daemon().once();
  expect(h.converse).toHaveBeenCalledOnce();
  expect(await h.turns()).toHaveLength(2);
});

it("stages /remember into the approvals queue, ignores /stop and never calls the model for either", async () => {
  const h = harness();
  const directory = await mkdtemp(join(tmpdir(), "s1-remember-"));
  try {
    let approvals = undefined as unknown as ReturnType<typeof createRememberApprovals>;
    const memory = await memoryHarness({ queueApproval: (p) => approvals.queueApproval(p) });
    approvals = createRememberApprovals({
      directory,
      ownerWebId: memory.options.ownerWebId,
      approvals: { findVerified: async () => [] },
      memory: memory.memory,
    });
    const options = { ...h.options, conversationMemory: memory.memory };
    await h.turn(0, "/stop");
    await createDaemon(options).once();
    expect(await h.turns()).toHaveLength(1);
    await h.turn(1, "/remember I prefer window seats");
    await createDaemon(options).once();
    const pending = await approvals.pending();
    expect(pending).toHaveLength(1);
    const staged = await memory.storage.read(pending[0]?.proposal as string);
    expect(await staged.text()).toContain("I prefer window seats");
    await h.turn(3, "/remember   ");
    await createDaemon(options).once();
    await h.turn(5, "/remember no memory here");
    await h.daemon().once();
    expect((await h.turns()).filter((t) => t.role === "agent").map((t) => t.text)).toEqual([
      REPLIES.remembered,
      REPLIES.rememberEmpty,
      REPLIES.rememberUnavailable,
    ]);
    expect(h.converse).not.toHaveBeenCalled();
    expect(await approvals.pending()).toHaveLength(1);
    // A staging failure writes nothing.
    await h.turn(7, "/remember fails");
    const log = vi.fn();
    await createDaemon({
      ...h.options,
      log,
      conversationMemory: { proposeRemember: vi.fn().mockRejectedValue(new Error("no")) },
    }).once();
    expect(await h.turns()).toHaveLength(8);
    expect(log).toHaveBeenCalledWith("Remember staging failed; nothing was written");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it("subscribes to conversations and answers a notified turn without waiting for a poll", async () => {
  const h = harness();
  const controller = new AbortController();
  const running = h.daemon().run(controller.signal);
  await vi.waitFor(() => expect(h.executor.runOutboxOnce).toHaveBeenCalled());
  expect(vi.mocked(h.options.notifications.subscribe).mock.calls[0]?.[0]).toContain(
    `${ROOT}agent/conversations/`,
  );
  await h.turn(0, "Quick question");
  const started = Date.now();
  for (const change of h.changes) change({ object: `${CONVERSATION}0.ttl` } as ChangeEvent);
  await vi.waitFor(async () => expect(await h.turns()).toHaveLength(2), { timeout: 5_000 });
  expect(Date.now() - started).toBeLessThan(5_000);
  controller.abort();
  await running;
});

it("leaves conversations alone when the gateway cannot converse", async () => {
  const h = harness();
  await h.turn(0, "Hello");
  const { converse: _unused, ...proposer } = h.options.gateway.proposer;
  const list = vi.spyOn(h.workspace, "conversations");
  await createDaemon({ ...h.options, gateway: { ...h.options.gateway, proposer } }).once();
  expect(list).not.toHaveBeenCalled();
  expect(await h.turns()).toHaveLength(1);
});
