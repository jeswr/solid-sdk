// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Claude Opus 5.5 (L2 S1)
import { type AuditRecord, MemoryLedger } from "@jeswr/agent-audit";
import {
  composeApprovalPreview,
  type OutboxEntry,
  ProposalRefusedError,
  proposalTermsDigest,
} from "@jeswr/agent-executor";
import {
  type ActionProposal,
  attachmentUrl,
  type ConversationTurn,
  canonicalJson,
  digestBytes,
  digestOf,
  MAX_ATTACHMENT_BYTES,
  MAX_PICTURE_BYTES,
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
import { afterEach, describe, expect, it, vi } from "vitest";
import { harness as memoryHarness } from "../../../packages/agent-memory/test/helpers.js";
import {
  CONTEXT_FILES,
  CONTEXT_TEXT_LIMIT,
  CONTEXT_TURNS,
  type ConversationWatcherOptions,
  createConversationWatcher,
  MAX_ATTEMPTS,
  MAX_CONVERSATIONS_PER_PASS,
  MAX_WINDOWS,
  MODIFIED_MARGIN_MS,
  parseCommand,
  RECHECK_MS,
  REPLIES,
} from "../src/conversations.js";
import { createDaemon } from "../src/daemon.js";
import { createRememberApprovals } from "../src/remember.js";
import { MAX_REMEMBER_FACT_LENGTH } from "../src/remember-command.js";
import { createMemoryPod, createMemoryState, createTestMemory } from "../src/testing.js";
import type { DaemonOptions, ProposalResult } from "../src/types.js";
import { PodWorkspace } from "../src/workspace.js";
import { fixtureBindings, fixtureEntryCheck } from "./fixture-binding.js";
import { testRecordPort } from "./record-port.js";

const ROOT = "https://pod.example/";
const OWNER = `${ROOT}profile/card#me`;
const AGENT_ID = `${ROOT}profile/agent#me`;
const AT = Date.parse("2026-11-01T12:00:00.000Z");
const CONVERSATION = `${ROOT}agent/conversations/c1/`;
const OTHER = `${ROOT}agent/conversations/c2/`;
/** The audit trail names a conversation by digest, as it does channel threads. */
const hashed = (conversation: string) => `urn:sha256:${digestOf({ conversation }).slice(8)}`;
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
    accountAccess: vi.fn(async (_account: { id: string }, _binding: string) => ({
      read: true,
      triage: true,
      draft: true,
      send: true,
    })),
    appliedControls: vi.fn(async (): Promise<string[]> => []),
    status: vi.fn(async (): Promise<"running" | "paused" | "stopped"> => "running"),
    runOutboxOnce: vi.fn(async () => ({})),
    onControlOrMandateChange: vi.fn(async () => ({})),
    onApprovalChange: vi.fn(async () => ({})),
    checkEntry: vi.fn(fixtureEntryCheck(fixtureBindings("direct"))),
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
    enqueue: vi.fn(async () => undefined),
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
  async function turn(
    n: number,
    text: string,
    changes: Partial<ConversationTurn> = {},
    conversation = CONVERSATION,
  ) {
    const record: ConversationTurn = {
      type: "conversation-turn",
      id: `${conversation}${n}.ttl`,
      conversation,
      attributedTo: OWNER,
      role: "owner",
      text,
      createdAt: new Date(AT - 60_000 + n).toISOString(),
      refersToProposal: [],
      ...changes,
    };
    await createAt(pod.storage, `${conversation}${n}.ttl`, await recordToTurtle(record), {
      contentType: "text/turtle",
    });
    return record;
  }
  async function turns(conversation = CONVERSATION) {
    const all: ConversationTurn[] = [];
    for (const { url } of await workspace.turns(conversation)) {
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
/** The watcher on its own, for several passes in one process with a controllable clock. */
function watcher(h: ReturnType<typeof harness>, changes: Partial<ConversationWatcherOptions> = {}) {
  const options = {
    workspace: h.workspace,
    ownerWebId: OWNER,
    agentWebId: AGENT_ID,
    converse: h.converse,
    proposerContext: { ...h.options.proposerContext, memoryRecall: vi.fn(async () => []) },
    results: h.state.proposalResults,
    running: async () => (await h.executor.status()) !== "stopped",
    publish: vi.fn(async (_key: string, result: ProposalResult) => result),
    recordCalls: vi.fn(async () => undefined),
    append: vi.fn(async (record: AuditRecord) => {
      await h.ledger.append(record, new Date(AT).toISOString());
    }),
    now: () => AT,
    log: vi.fn(),
    ...changes,
  } satisfies ConversationWatcherOptions;
  return { ...createConversationWatcher(options), options };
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
  expect(h.records("ingest").map((e) => e.record.conversation)).toEqual([hashed(CONVERSATION)]);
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

it.each([
  [false, 1],
  [true, 0],
])("prepares a message from a conversation only where Draft is on (%s)", async (draft, refusals) => {
  const h = harness();
  const binding = sendProposal.intent.binding;
  h.executor.accountAccess.mockImplementation(async ({ id }) => ({
    read: true,
    triage: true,
    draft: draft || id !== "off",
    send: true,
  }));
  h.converse.mockResolvedValueOnce({
    reply: "I drafted a reply for you to approve.",
    proposals: [{ ...sendProposal, wasGeneratedBy: "urn:model-call:one" }],
    calls: [call("one")],
  });
  const account = (id: string) =>
    ({ id, binding: { id: binding }, category: "chat", enabled: false }) as never;
  await h.turn(0, "/propose a message to Sam");
  await createDaemon({ ...h.options, accounts: [account("on"), account("off")] }).once();
  expect(h.executor.accountAccess).toHaveBeenCalledWith({ id: "off" }, binding);
  expect(h.release).toHaveBeenCalledTimes(1 - refusals);
  expect(h.records("proposal")).toHaveLength(1 - refusals);
  expect(h.records("decision").filter((e) => e.record.status === "refused")).toHaveLength(refusals);
  const [, reply] = await h.turns();
  expect(reply?.refersToProposal).toHaveLength(1 - refusals);
  expect(reply?.text.includes(REPLIES.draftOff)).toBe(!draft);
});

// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
it.each([
  { enabled: false, legacy: false },
  { enabled: true, legacy: false },
  { enabled: true, legacy: true },
])("a recorded call never releases a refused repeat on retry (Draft now $enabled, old cache $legacy)", async ({
  enabled,
  legacy,
}) => {
  const h = harness();
  const first = await h.turn(0, "Any news?");
  await h.turn(1, "No.", { role: "agent", attributedTo: AGENT_ID });
  vi.spyOn(h.workspace, "repeats").mockResolvedValue([
    {
      conversation: CONVERSATION,
      question: first.id,
      owner: OWNER,
      days: ["Sunday"],
      time: "12:00",
      timeZone: "UTC",
      since: first.createdAt,
    },
  ]);
  let draft = false;
  h.executor.accountAccess.mockImplementation(async () => ({
    read: true,
    triage: true,
    draft,
    send: true,
  }));
  const once = () =>
    createDaemon({
      ...h.options,
      accounts: [
        {
          id: "off",
          binding: { id: sendProposal.intent.binding },
          category: "chat",
          enabled: false,
        } as never,
      ],
    }).once();
  h.converse.mockResolvedValueOnce({
    reply: "Done.",
    proposals: [{ ...sendProposal, wasGeneratedBy: "urn:model-call:r" }],
    calls: [call("r")],
  });
  vi.spyOn(h.workspace, "appendTurn").mockRejectedValueOnce(new Error("connection lost"));
  const saved = vi.spyOn(h.state.proposalResults, "put");
  await once();
  expect(h.records("decision").map(({ record }) => record.reason)).toContain("account-draft-off");
  expect(h.records("model-call")).toHaveLength(1);
  expect(h.release).not.toHaveBeenCalled();
  const [key, initial] = saved.mock.calls[0] as [string, ProposalResult];
  if (legacy) {
    // Older daemons reserved a name by overwriting the decision with the model output.
    if (!initial.reply) throw new Error("Missing reply");
    await h.state.proposalResults.put(key, {
      ...initial,
      reply: { ...initial.reply, turn: `${CONVERSATION}2.ttl` },
    });
  } else {
    expect(await h.state.proposalResults.get(key)).toMatchObject({
      proposals: [],
      refused: [{ reason: "account-draft-off" }],
    });
  }
  draft = enabled;
  await once();
  expect(h.release).not.toHaveBeenCalled();
  expect(h.records("model-call")).toHaveLength(1);
  expect(h.records("proposal")).toEqual([]);
  expect(h.converse).toHaveBeenCalledOnce();
  expect((await h.turns()).at(-1)).toMatchObject({
    text: `Done.\n\n${REPLIES.draftOff}`,
    refersToProposal: [],
  });
});

it("re-checks Draft after an audited call when the proposal never reached the pod", async () => {
  const h = harness();
  await h.turn(0, "/propose a reply");
  let draft = true;
  h.executor.accountAccess.mockImplementation(async () => ({
    read: true,
    triage: true,
    draft,
    send: true,
  }));
  const once = () =>
    createDaemon({
      ...h.options,
      accounts: [
        {
          id: "personal",
          binding: { id: sendProposal.intent.binding },
          category: "chat",
          enabled: false,
        } as never,
      ],
    }).once();
  h.converse.mockResolvedValueOnce({
    reply: "Done.",
    proposals: [{ ...sendProposal, wasGeneratedBy: "urn:model-call:interrupted" }],
    calls: [call("interrupted")],
  });
  const publish = vi.spyOn(h.workspace, "proposal").mockRejectedValueOnce(new Error("offline"));
  await once();
  expect(h.records("model-call")).toHaveLength(1);
  expect(h.records("proposal")).toEqual([]);
  expect(h.release).toHaveBeenCalledOnce();
  draft = false;
  await once();
  expect(h.records("model-call")).toHaveLength(1);
  expect(h.records("proposal")).toEqual([]);
  expect(h.release).toHaveBeenCalledOnce();
  expect(publish).toHaveBeenCalledOnce();
  expect((await h.turns()).at(-1)).toMatchObject({
    text: `Done.\n\n${REPLIES.draftOff}`,
    refersToProposal: [],
  });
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

const Progress = `${ROOT}agent/progress.ttl`;
describe("showing what the agent is doing", () => {
  const shown = (h: ReturnType<typeof harness>) => h.pod.resources.get(Progress)?.body ?? "";
  it("shows it while the owner waits, and leaves nothing behind", async () => {
    const h = harness();
    await h.workspace.progress({ turn: `${OTHER}4.ttl`, step: "writing", text: "Left behind" });
    const turn = await h.turn(0, "How is my week?");
    const seen: string[] = [];
    h.converse.mockImplementation(async (_, { onProgress }) => {
      seen.push(shown(h));
      onProgress?.({ step: "looking" });
      await vi.waitFor(() => expect(shown(h)).toContain("looking"));
      seen.push(shown(h));
      // Only the newest is worth writing.
      onProgress?.({ step: "writing" });
      onProgress?.({ step: "writing", text: "You have two" });
      await vi.waitFor(() => expect(shown(h)).toContain("You have two"), 3000);
      onProgress?.({ step: "writing", text: "You have two meetings" });
      return { reply: "You have two meetings.", proposals: [], calls: [] };
    });
    const w = watcher(h);
    await w.pass();
    expect(seen[0]).not.toContain("Left behind");
    expect(seen[1]).toContain(turn.id);
    expect((await h.turns()).at(-1)?.text).toBe("You have two meetings.");
    expect(shown(h)).toContain("Progress");
    expect(shown(h)).not.toMatch(/answering|two/);
    const writes = () => h.pod.requests.filter(({ url }) => url === Progress).length;
    const before = writes();
    // A stream that is still running after the answer shows nothing more.
    h.converse.mock.calls[0]?.[1].onProgress?.({ step: "writing", text: "Late" });
    await w.pass();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(writes()).toBe(before);
  });
  it("shows nothing once the agent is stopped, and answers all the same when it can't", async () => {
    const h = harness();
    await h.turn(0, "Hello");
    const progress = vi.spyOn(h.workspace, "progress");
    let running = true;
    h.converse.mockImplementationOnce(async (_, { onProgress }) => {
      running = false;
      onProgress?.({ step: "looking" });
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { reply: "Hello.", proposals: [], calls: [] };
    });
    const w = watcher(h, { running: async () => running });
    await w.pass();
    expect(progress.mock.calls).toEqual([[undefined, expect.any(AbortSignal)]]);
    running = true;
    progress.mockRejectedValue(new Error("Pod write failed"));
    await h.turn(1, "And now?");
    h.converse.mockImplementationOnce(async (_, { onProgress }) => {
      onProgress?.({ step: "looking" });
      await vi.waitFor(() => expect(progress.mock.calls.length).toBeGreaterThan(1));
      return { reply: "Here.", proposals: [], calls: [] };
    });
    w.invalidate();
    await w.pass();
    expect((await h.turns()).at(-1)?.text).toBe("Here.");
  });
});

it("empties what it showed even when the pod is slow or fails at first", async () => {
  const h = harness();
  const w = watcher(h);
  await w.pass();
  await h.turn(0, "Hello");
  h.converse.mockImplementationOnce(async (_, { onProgress }) => {
    onProgress?.({ step: "writing", text: "Private words" });
    await vi.waitFor(async () => expect(h.pod.resources.get(Progress)?.body).toContain("Private"));
    return { reply: "Hello.", proposals: [], calls: [] };
  });
  const write = h.pod.storage.write;
  let failing = 1;
  vi.spyOn(h.pod.storage, "write").mockImplementation(async (url, body, options) => {
    if (url === Progress && !String(body).includes("Private") && failing-- > 0)
      throw new Error("offline");
    return write(url, body, options);
  });
  await w.pass();
  expect(h.pod.resources.get(Progress)?.body).toContain("Private");
  await w.pass();
  expect(h.pod.resources.get(Progress)?.body).not.toContain("Private");
});
it("doesn't wait for a pod that never answers about it", async () => {
  vi.spyOn(AbortSignal, "timeout").mockImplementation(() => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);
    return controller.signal;
  });
  const h = harness();
  await h.turn(0, "Hello");
  vi.spyOn(h.workspace, "progress").mockImplementation(
    (_, signal) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(new Error("aborted")));
      }),
  );
  h.converse.mockImplementationOnce(async (_, { onProgress }) => {
    onProgress?.({ step: "looking" });
    await new Promise((resolve) => setTimeout(resolve, 5));
    return { reply: "Hello.", proposals: [], calls: [] };
  });
  await watcher(h).pass();
  expect((await h.turns()).at(-1)?.text).toBe("Hello.");
  vi.restoreAllMocks();
});

describe("pictures and files in a message", () => {
  const Png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const bytes = (start: number[], size = start.length) => {
    const all = new Uint8Array(size);
    all.set(start);
    return all;
  };
  let next = 0;
  async function file(h: ReturnType<typeof harness>, name: string, body: string | Uint8Array) {
    const url = attachmentUrl(CONVERSATION, name, String(next++).padStart(8, "0"));
    await createAt(h.pod.storage, url, body as Uint8Array<ArrayBuffer>, {
      contentType: "application/octet-stream",
    });
    return url;
  }
  const given = (h: ReturnType<typeof harness>, call = 0) =>
    (h.converse.mock.calls[call]?.[0].files ?? []).map(({ name, turn, content }) => [
      turn,
      name,
      content?.type,
    ]);

  it("gives the model what each one is, by its bytes", async () => {
    const h = harness();
    await h.turn(0, "What is this?", {
      attachments: [
        await file(h, "Garden.png", bytes(Png)),
        await file(h, "list.png", "Milk, eggs"),
        await file(h, "old.doc", bytes([0xd0, 0xcf, 0x11, 0xe0])),
      ],
    });
    await h.daemon().once();
    expect(given(h)).toEqual([
      [0, "Garden.png", "image/png"],
      [0, "list.png", "text/plain"],
      [0, "old.doc", undefined],
    ]);
    expect(h.converse.mock.calls[0]?.[0].files?.[0]?.content?.bytes).toEqual(
      Buffer.from(bytes(Png)),
    );
  });
  it("never reads a file outside the conversation's own folder", async () => {
    const h = harness();
    const diary = `${ROOT}private/00000000-diary.txt`;
    const elsewhere = attachmentUrl(OTHER, "diary.txt", "00000000");
    for (const url of [diary, elsewhere])
      await createAt(h.pod.storage, url, "Dear diary", { contentType: "text/plain" });
    await h.turn(0, "Read these", {
      attachments: [diary, elsewhere, `${CONVERSATION}files/../0.ttl`, "https://evil.example/x"],
    });
    await h.daemon().once();
    expect(h.converse).toHaveBeenCalledOnce();
    expect(h.converse.mock.calls[0]?.[0].files).toBeUndefined();
    const read = h.pod.requests.filter(({ method }) => method === "GET").map(({ url }) => url);
    expect(read).not.toContain(diary);
    expect(read).not.toContain(elsewhere);
    expect(await h.workspace.attachment(CONVERSATION, elsewhere)).toBeUndefined();
    await expect(h.workspace.attachment(ROOT, diary)).rejects.toThrow("Invalid conversation");
  });
  it("names a file that is gone, too large or not to be opened, without its content", async () => {
    const h = harness();
    await h.turn(0, "And these?", {
      attachments: [
        attachmentUrl(CONVERSATION, "gone.pdf", "99999999"),
        await file(h, "huge.txt", "x".repeat(MAX_ATTACHMENT_BYTES + 1)),
        await file(h, "huge.png", bytes(Png, MAX_PICTURE_BYTES + 1)),
      ],
    });
    await h.daemon().once();
    expect(given(h)).toEqual([
      [0, "gone.pdf", undefined],
      [0, "huge.txt", undefined],
      [0, "huge.png", undefined],
    ]);
  });
  it("keeps earlier files in view while they fit, the newest first", async () => {
    const h = harness();
    const many = async (start: number) =>
      Promise.all([0, 1, 2, 3, 4].map((n) => file(h, `${start + n}.txt`, "words")));
    await h.turn(0, "Zero", { attachments: await many(0) });
    await h.turn(1, "One", { attachments: await many(10) });
    await h.turn(2, "Two", { attachments: await many(20) });
    await h.daemon().once();
    expect(given(h)).toHaveLength(CONTEXT_FILES);
    expect(new Set(given(h).map(([turn]) => turn))).toEqual(new Set([1, 2]));

    const large = harness();
    const big = "x".repeat(MAX_ATTACHMENT_BYTES);
    await large.turn(0, "Before", { attachments: [await file(large, "before.txt", big)] });
    const middle = await file(large, "middle.txt", big);
    await large.turn(1, "Between", { attachments: [middle] });
    await large.turn(2, "Now", { attachments: [await file(large, "now.txt", big)] });
    await large.daemon().once();
    // The earlier one no longer fits, and was already answered.
    expect(given(large)).toEqual([[2, "now.txt", "text/plain"]]);
    // Nor is anything older downloaded only to be left out.
    const read = large.pod.requests.filter(({ method }) => method === "GET");
    expect(read.map(({ url }) => url).filter((url) => url.endsWith("before.txt"))).toEqual([]);
  });
  it("speaks of a file that the provider refuses, and leaves the others alone", async () => {
    const h = harness();
    await h.turn(0, "Sum this up", { attachments: [await file(h, "damaged.pdf", "%PDF-1.7")] });
    h.converse.mockImplementation(async ({ files }) => {
      if (files?.some(({ name, content }) => content && name === "damaged.pdf"))
        throw new GatewayError([], "request-refused");
      return { reply: "Done.", proposals: [], calls: [] };
    });
    const w = watcher(h);
    await w.pass();
    await w.pass();
    expect(given(h, 0)).toEqual([[0, "damaged.pdf", "application/pdf"]]);
    expect(given(h, 1)).toEqual([[0, "damaged.pdf", undefined]]);
    expect((await h.turns()).at(-1)?.text).toBe("Done.");
    // The next message brings a sound one, and isn't held up by the damaged one.
    await h.turn(2, "And this", { attachments: [await file(h, "good.txt", "words")] });
    w.invalidate();
    await w.pass();
    expect(h.converse).toHaveBeenCalledTimes(3);
    expect(given(h, 2)).toEqual([[2, "good.txt", "text/plain"]]);
  });
  it("answers without a file that makes every try run out of time", async () => {
    const h = harness();
    await h.turn(0, "Sum this up", { attachments: [await file(h, "slow.pdf", "%PDF-1.7")] });
    h.converse.mockImplementation(async ({ files }) => {
      if (files?.some(({ content }) => content)) throw new GatewayError();
      return { reply: "I couldn't open slow.pdf.", proposals: [], calls: [] };
    });
    let clock = AT;
    const w = watcher(h, { now: () => clock });
    for (let round = 0; round < 2; round++) {
      for (let pass = 0; pass < MAX_ATTEMPTS; pass++) await w.pass();
      clock += RECHECK_MS;
    }
    expect(h.converse).toHaveBeenCalledTimes(2 * MAX_ATTEMPTS);
    expect((await h.turns()).at(-1)?.text).toBe("I couldn't open slow.pdf.");
  });
  it("keeps older files in view when one between them is gone", async () => {
    const h = harness();
    await h.turn(0, "Zero", { attachments: [await file(h, "a.txt", "words")] });
    await h.turn(1, "One", { attachments: [attachmentUrl(CONVERSATION, "gone.txt", "99999998")] });
    await h.turn(2, "Two");
    await h.daemon().once();
    expect(given(h)).toEqual([[0, "a.txt", "text/plain"]]);
  });
  it("doubts the files of earlier messages before those of the newest", async () => {
    const h = harness();
    await h.turn(0, "First", { attachments: [await file(h, "damaged.pdf", "%PDF-1.7")] });
    await h.turn(1, "Second", { attachments: [await file(h, "good.txt", "words")] });
    h.converse.mockImplementation(async ({ files }) => {
      if (files?.some(({ name }) => name === "damaged.pdf"))
        throw new GatewayError([], "request-refused");
      return { reply: "Done.", proposals: [], calls: [] };
    });
    const w = watcher(h);
    await w.pass();
    await w.pass();
    expect(given(h, 1)).toEqual([[1, "good.txt", "text/plain"]]);
    expect((await h.turns()).at(-1)?.text).toBe("Done.");
  });
  it("keeps a file through failures that it has nothing to do with", async () => {
    const h = harness();
    await h.turn(0, "Look", { attachments: [await file(h, "a.txt", "words")] });
    h.converse
      .mockRejectedValueOnce(new GatewayError([], "rate-limited"))
      .mockRejectedValueOnce(new GatewayError())
      .mockResolvedValue({ reply: "Words.", proposals: [], calls: [] });
    const w = watcher(h);
    for (let pass = 0; pass < MAX_ATTEMPTS; pass++) await w.pass();
    expect(given(h, MAX_ATTEMPTS - 1)).toEqual([[0, "a.txt", "text/plain"]]);
  });
  it("tries again when the pod can't be reached for one", async () => {
    const h = harness();
    const url = await file(h, "a.txt", "words");
    await h.turn(0, "Look", { attachments: [url] });
    const read = h.pod.storage.read;
    vi.spyOn(h.pod.storage, "read").mockImplementation(async (target, options) => {
      if (target === url) throw new Error("offline");
      return read(target, options);
    });
    const w = watcher(h);
    await w.pass();
    expect(h.converse).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    h.converse.mockResolvedValue({ reply: "Words.", proposals: [], calls: [] });
    await w.pass();
    expect(given(h)).toEqual([[0, "a.txt", "text/plain"]]);
  });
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
  // The give-up is visible in the audit trail; no turn says anything.
  expect(h.records("conversation").map((e) => e.record)).toEqual([
    expect.objectContaining({
      status: "not-sent",
      reason: "retry-budget-exhausted",
      conversation: hashed(CONVERSATION),
    }),
  ]);
  expect(await h.turns()).toHaveLength(1);
});

it("replays after a crash without a second model call or a second turn", async () => {
  const h = harness();
  await h.turn(0, "Hello");
  const append = vi.spyOn(h.workspace, "appendTurn").mockRejectedValueOnce(new Error("crash"));
  // The failure is contained to the conversation; the next session replays it.
  await h.daemon().once();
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
  await h.daemon().once();
  put.mockRestore();
  await h.daemon().once();
  expect(h.converse).toHaveBeenCalledTimes(2);
  expect((await h.turns()).map((t) => t.role)).toEqual(["owner", "agent", "owner", "agent"]);
});

it("does not bring back a conversation that was deleted while it was thinking", async () => {
  const h = harness();
  await h.turn(0, "Forget it");
  h.converse.mockImplementationOnce(async () => {
    const first = `${CONVERSATION}0.ttl`;
    await h.pod.storage.delete(first, { ifMatch: (await h.pod.storage.head(first)).etag ?? "" });
    return {
      reply: "Here you are.",
      proposals: [{ ...sendProposal, wasGeneratedBy: "urn:model-call:one" }],
      calls: [call("one")],
    };
  });
  await h.daemon().once();
  await h.daemon().once();
  expect(h.converse).toHaveBeenCalledOnce();
  expect(await h.turns()).toEqual([]);
  // Nor is the owner asked to approve what came of it.
  expect(h.records("proposal")).toEqual([]);
});

// An answer that had been given up, or was deleted unseen, left the question open for good.
it("writes an answer again when an owner brings back what they had deleted", async () => {
  const h = harness();
  const remove = async (n: number) => {
    const url = `${CONVERSATION}${n}.ttl`;
    await h.pod.storage.delete(url, { ifMatch: (await h.pod.storage.head(url)).etag ?? "" });
  };
  await h.turn(0, "Think about it");
  h.converse.mockImplementationOnce(async () => {
    await remove(0);
    return { reply: "Here you are.", proposals: [], calls: [call("one")] };
  });
  const daemon = h.daemon();
  await daemon.once();
  expect(await h.turns()).toEqual([]);
  await h.turn(0, "Think about it");
  await daemon.once();
  const answered = ["Think about it", "Here you are."];
  expect((await h.turns()).map((t) => t.text)).toEqual(answered);
  // Deleted after it was written, and brought back without it.
  await remove(1);
  await daemon.once();
  expect((await h.turns()).map((t) => t.text)).toEqual(answered);
  await daemon.once();
  expect(await h.turns()).toHaveLength(2);
  expect(h.converse).toHaveBeenCalledOnce();
});

// The reply used to say that a message was waiting for approval, when none was.
it("says that a draft was dropped when its conversation is deleted and brought back", async () => {
  const h = harness();
  await h.turn(0, "Ask Sam to lunch");
  h.converse.mockImplementationOnce(async () => {
    const first = `${CONVERSATION}0.ttl`;
    await h.pod.storage.delete(first, { ifMatch: (await h.pod.storage.head(first)).etag ?? "" });
    return {
      reply: "I drafted a message to Sam for you to approve.",
      proposals: [{ ...sendProposal, wasGeneratedBy: "urn:model-call:one" }],
      calls: [call("one")],
    };
  });
  const daemon = h.daemon();
  await daemon.once();
  await h.turn(0, "Ask Sam to lunch");
  await daemon.once();
  expect(h.records("proposal")).toEqual([]);
  expect((await h.turns()).at(-1)?.text).toBe(
    `I drafted a message to Sam for you to approve.\n\n${REPLIES.draftDropped}`,
  );
});

it("does not release a draft or write to a conversation replaced at the same address", async () => {
  const h = harness();
  const request = await h.turn(0, "First question");
  h.converse.mockImplementationOnce(async () => {
    await h.pod.storage.delete(request.id, {
      ifMatch: (await h.pod.storage.head(request.id)).etag ?? "",
    });
    await h.turn(0, "New question");
    return {
      reply: "Private answer.",
      proposals: [{ ...sendProposal, wasGeneratedBy: "urn:model-call:first" }],
      calls: [call("first")],
    };
  });
  await h.daemon().once();
  expect(h.records("model-call")).toHaveLength(1);
  expect(h.release).not.toHaveBeenCalled();
  expect((await h.turns()).map((turn) => turn.text)).toEqual(["New question"]);
  await h.daemon().once();
  expect(h.converse).toHaveBeenCalledTimes(2);
  expect((await h.turns()).at(-1)?.text).toBe("Here is my answer.");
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

it("contains a poisoned conversation: the others are answered and the outbox still runs", async () => {
  const h = harness();
  await h.turn(0, "Poisoned", {}, OTHER);
  await h.turn(0, "Healthy");
  const read = h.workspace.turn.bind(h.workspace);
  vi.spyOn(h.workspace, "turn").mockImplementation(async (url) => {
    if (url.startsWith(OTHER)) throw new Error("Pod read failed");
    return read(url);
  });
  const log = vi.fn();
  await createDaemon({ ...h.options, log }).once();
  expect(log).toHaveBeenCalledWith("Conversation pass failed; left for the next pass");
  expect((await h.turns()).map((t) => t.role)).toEqual(["owner", "agent"]);
  expect(await h.turns(OTHER)).toHaveLength(1);
  expect(h.executor.runOutboxOnce).toHaveBeenCalledOnce();
  // A publication invariant (here a proposal conflict) is contained in the same way.
  vi.mocked(h.workspace.turn).mockRestore();
  vi.spyOn(h.workspace, "proposal").mockRejectedValueOnce(new Error("Proposal conflict"));
  h.converse.mockResolvedValueOnce({
    reply: "Drafted.",
    proposals: [{ ...sendProposal, wasGeneratedBy: "urn:model-call:p" }],
    calls: [call("p")],
  });
  await h.daemon().once();
  expect(h.executor.runOutboxOnce).toHaveBeenCalledTimes(2);
  expect(await h.turns(OTHER)).toHaveLength(1);
  // The next session replays the cached result: no second model call.
  await h.daemon().once();
  expect((await h.turns(OTHER)).map((t) => t.text)).toEqual(["Poisoned", "Drafted."]);
  expect(h.converse).toHaveBeenCalledTimes(2);
});

it("keeps audit and gate failures fatal", async () => {
  const h = harness();
  await h.turn(0, "Hello");
  const append = vi
    .spyOn(h.options.audit, "append")
    .mockRejectedValueOnce(new Error("Audit write failed"));
  await expect(h.daemon().once()).rejects.toThrow("Audit write failed");
  expect(h.executor.runOutboxOnce).not.toHaveBeenCalled();
  append.mockRestore();
  h.release.mockRejectedValueOnce(new Error("Gate unavailable"));
  h.converse.mockResolvedValueOnce({
    reply: "Drafted.",
    proposals: [{ ...sendProposal, wasGeneratedBy: "urn:model-call:g" }],
    calls: [call("g")],
  });
  await expect(h.daemon().once()).rejects.toThrow("Gate unavailable");
  expect(h.executor.runOutboxOnce).not.toHaveBeenCalled();
  // Nothing was lost: the cached result is published on the next session.
  await h.daemon().once();
  expect(h.converse).toHaveBeenCalledOnce();
  expect((await h.turns()).map((t) => t.text)).toEqual(["Hello", "Drafted."]);
});

it("counts contained failures against the turn's budget and audits the give-up once spent", async () => {
  const h = harness();
  h.converse.mockRejectedValue(new Error("bug"));
  await h.turn(0, "Hello");
  const w = watcher(h);
  for (let i = 0; i < MAX_ATTEMPTS + 2; i++) await w.pass();
  expect(h.converse).toHaveBeenCalledTimes(MAX_ATTEMPTS);
  expect(w.options.log).toHaveBeenCalledWith("Conversation pass failed; left for the next pass");
  expect(h.records("conversation")).toHaveLength(1);
  expect(await h.turns()).toHaveLength(1);
  // A failure before any turn is known counts against the conversation listing instead.
  const listing = vi.spyOn(h.workspace, "turns").mockRejectedValue(new Error("Pod read failed"));
  const v = watcher(h);
  for (let i = 0; i < MAX_ATTEMPTS + 2; i++) await v.pass();
  expect(listing).toHaveBeenCalledTimes(MAX_ATTEMPTS);
  expect(h.records("conversation")).toHaveLength(1);
});

it("re-checks the halt after the model returns, before any proposal is released", async () => {
  const h = harness();
  await h.turn(0, "/propose a reply to Sam");
  h.converse.mockImplementationOnce(async () => {
    h.executor.status.mockResolvedValue("stopped");
    return {
      reply: "Drafted.",
      proposals: [{ ...sendProposal, wasGeneratedBy: "urn:model-call:h" }],
      calls: [call("h")],
    };
  });
  await h.daemon().once();
  expect(h.release).not.toHaveBeenCalled();
  expect(h.records("proposal")).toEqual([]);
  expect(await h.turns()).toHaveLength(1);
  expect(h.records("model-call")).toHaveLength(1);
  h.executor.status.mockResolvedValue("running");
  await h.daemon().once();
  expect(h.converse).toHaveBeenCalledOnce();
  expect(h.release).toHaveBeenCalledOnce();
  expect(h.records("model-call")).toHaveLength(1);
  expect((await h.turns()).map((t) => t.text)).toEqual(["/propose a reply to Sam", "Drafted."]);
});

it("stages /remember once when a crash lands between staging and caching the result", async () => {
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
    await h.turn(0, "/remember I prefer aisle seats");
    const put = vi.spyOn(h.state.proposalResults, "put").mockRejectedValueOnce(new Error("crash"));
    await createDaemon(options).once();
    expect(await h.turns()).toHaveLength(1);
    put.mockRestore();
    await createDaemon(options).once();
    expect(await approvals.pending()).toHaveLength(1);
    let staged = 0;
    for await (const entry of memory.storage.listAll(`${memory.options.container}pending/`))
      if (entry.kind === "resource") staged++;
    expect(staged).toBe(1);
    expect((await h.turns()).map((t) => t.text)).toEqual([
      "/remember I prefer aisle seats",
      REPLIES.remembered,
    ]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

it("reads no context for a turn that needs no model call, and none again once cached", async () => {
  const h = harness();
  for (let n = 0; n < 10; n++) await h.turn(n, `turn ${n}`, { role: n % 2 ? "agent" : "owner" });
  await h.turn(10, "/stop");
  const read = vi.spyOn(h.workspace, "turn");
  await watcher(h).pass();
  expect(read).toHaveBeenCalledOnce();
  read.mockClear();
  // A new process finds the cached result before reading any context.
  await watcher(h).pass();
  expect(read).toHaveBeenCalledOnce();
});

it("skips settled conversations whose container is unchanged, and lists them again when it changes", async () => {
  const h = harness();
  await h.turn(0, "Hello");
  await h.turn(0, "Hi there", {}, OTHER);
  // A clock well past the listing's modified times, so they are trusted.
  let clock = Date.now() + 60_000;
  const w = watcher(h, { now: () => clock });
  await w.pass();
  expect(h.converse).toHaveBeenCalledTimes(2);
  // The agent's own replies changed both containers: one listing and one read each.
  const list = vi.spyOn(h.workspace, "turns");
  const read = vi.spyOn(h.workspace, "turn");
  await w.pass();
  expect(list).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenCalledTimes(2);
  list.mockClear();
  read.mockClear();
  // Unchanged: no request at all.
  await w.pass();
  expect(list).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
  // A new owner turn changes the container's modified time.
  await new Promise((resolve) => setTimeout(resolve, 5));
  await h.turn(2, "One more thing");
  clock = Date.now() + 60_000;
  await w.pass();
  // Listed to find the turn, and again before the reply is written.
  expect(list.mock.calls).toEqual([[CONVERSATION], [CONVERSATION]]);
  expect(h.converse).toHaveBeenCalledTimes(3);
  await w.pass();
  list.mockClear();
  read.mockClear();
  // A notification for one conversation forgets only that one; it is listed but not read.
  w.invalidate(`${OTHER}0.ttl`);
  await w.pass();
  expect(list.mock.calls).toEqual([[OTHER]]);
  expect(read).not.toHaveBeenCalled();
  list.mockClear();
  // After RECHECK_MS every conversation is listed again; a resync forgets them all.
  clock += RECHECK_MS;
  await w.pass();
  expect(list).toHaveBeenCalledTimes(2);
  list.mockClear();
  w.invalidate();
  await w.pass();
  expect(list).toHaveBeenCalledTimes(2);
  expect(read).not.toHaveBeenCalled();
  expect(h.converse).toHaveBeenCalledTimes(3);
});

it("does not trust a modified time too recent to show the container unchanged", async () => {
  const h = harness();
  await h.turn(0, "Hello");
  const at = (await h.workspace.conversations())[0]?.modified?.getTime() as number;
  // Observed within the margin: the next pass lists the conversation again, but reads nothing.
  const w = watcher(h, { now: () => at + MODIFIED_MARGIN_MS - 1 });
  await w.pass();
  await w.pass();
  const list = vi.spyOn(h.workspace, "turns");
  const read = vi.spyOn(h.workspace, "turn");
  await w.pass();
  expect(list).toHaveBeenCalledOnce();
  expect(read).not.toHaveBeenCalled();
});

it("lists at most MAX_CONVERSATIONS_PER_PASS conversations per pass, changed ones first", async () => {
  const h = harness();
  const total = MAX_CONVERSATIONS_PER_PASS + 8;
  for (let i = 0; i < total; i++)
    await h.turn(0, `Hello ${i}`, {}, `${ROOT}agent/conversations/k${i}/`);
  const w = watcher(h);
  const list = vi.spyOn(h.workspace, "turns");
  await w.pass();
  expect(h.converse).toHaveBeenCalledTimes(MAX_CONVERSATIONS_PER_PASS);
  expect(list).toHaveBeenCalledTimes(MAX_CONVERSATIONS_PER_PASS * 2);
  await w.pass();
  expect(h.converse).toHaveBeenCalledTimes(total);
});

it("waits to answer the owner while an outbox proposal waits for its agreement", async () => {
  const h = harness();
  await h.turn(0, "Hello");
  const publish = vi
    .fn<ConversationWatcherOptions["publish"]>()
    .mockResolvedValueOnce(undefined)
    .mockImplementationOnce(async (_key, result) => result);
  const w = watcher(h, { publish });
  await w.pass();
  expect(await h.turns()).toHaveLength(1);
  await w.pass();
  expect(await h.turns()).toHaveLength(2);
  expect(h.converse).toHaveBeenCalledOnce();
  expect(publish).toHaveBeenCalledTimes(2);
});

it("writes no second reply when another writer answered first, and none after a late halt", async () => {
  const h = harness();
  await h.turn(0, "Hello");
  h.converse.mockImplementationOnce(async () => {
    // Another writer answers while the model runs.
    await h.workspace.appendTurn({
      type: "conversation-turn",
      id: `${CONVERSATION}1.ttl`,
      conversation: CONVERSATION,
      attributedTo: AGENT_ID,
      role: "agent",
      text: "Answered elsewhere.",
      createdAt: new Date(AT).toISOString(),
      refersToProposal: [],
    });
    return { reply: "Mine.", proposals: [], calls: [] };
  });
  await watcher(h).pass();
  expect((await h.turns()).map((t) => t.text)).toEqual(["Hello", "Answered elsewhere."]);
  // A Halt that lands during publication stops the write.
  await h.turn(2, "Again");
  const w = watcher(h, {
    publish: vi.fn(async (_key: string, result: ProposalResult) => {
      h.executor.status.mockResolvedValue("stopped");
      return result;
    }),
  });
  await w.pass();
  expect(await h.turns()).toHaveLength(3);
});

it("handles empty conversations and listings without modified times", async () => {
  const h = harness();
  await h.pod.storage.create(`${ROOT}agent/conversations/`, "", {
    name: "empty",
    kind: "container",
  });
  await h.turn(0, "Hello");
  const list = h.workspace.conversations.bind(h.workspace);
  vi.spyOn(h.workspace, "conversations").mockImplementation(async () =>
    (await list()).map(({ url }) => ({ url, modified: null })),
  );
  const w = watcher(h);
  await w.pass();
  await w.pass();
  expect(h.converse).toHaveBeenCalledOnce();
  expect(await h.turns()).toHaveLength(2);
});

it("checks /remember as the /remember hook does and stages the same claim, keyed by the turn", async () => {
  const h = harness();
  const proposeRemember = vi.fn(async () => ({}) as never);
  const options = { ...h.options, conversationMemory: { proposeRemember } };
  await h.turn(0, `/remember ${"a".repeat(MAX_REMEMBER_FACT_LENGTH + 1)}`);
  await createDaemon(options).once();
  await h.turn(2, "/remember tea \u202Eeeffoc");
  await createDaemon(options).once();
  await h.turn(4, "/remember \u200B");
  await createDaemon(options).once();
  // The cap counts code points, not UTF-16 units.
  const fact = "\u{1F375}".repeat(MAX_REMEMBER_FACT_LENGTH);
  await h.turn(6, `/remember ${fact}`);
  await createDaemon(options).once();
  expect((await h.turns()).filter((t) => t.role === "agent").map((t) => t.text)).toEqual([
    REPLIES.rememberTooLong,
    REPLIES.rememberRefused,
    REPLIES.rememberEmpty,
    REPLIES.remembered,
  ]);
  expect(proposeRemember).toHaveBeenCalledOnce();
  expect(proposeRemember).toHaveBeenCalledWith({
    fact: { template: "preference", value: { propertyID: "note", value: fact } },
    categories: ["pd:Preference"],
    origin: { kind: "owner-conversation", source: `${CONVERSATION}6.ttl`, quote: fact },
    idempotencyKey: expect.stringMatching(/^sha-256:[0-9a-f]{64}$/),
  });
  expect(h.converse).not.toHaveBeenCalled();
});

it("rotates through conversations whose listing gives no modified times", async () => {
  const h = harness();
  const total = MAX_CONVERSATIONS_PER_PASS + 8;
  for (let i = 0; i < total; i++)
    await h.turn(0, `Hello ${i}`, {}, `${ROOT}agent/conversations/k${i}/`);
  const list = h.workspace.conversations.bind(h.workspace);
  vi.spyOn(h.workspace, "conversations").mockImplementation(async () =>
    (await list()).map(({ url }) => ({ url, modified: null })),
  );
  const w = watcher(h);
  for (let i = 0; i < 3; i++) await w.pass();
  expect(h.converse).toHaveBeenCalledTimes(total);
  // A new owner turn in the conversation listed last, which no modified time reveals.
  const last = (await list()).at(-1)?.url as string;
  await h.turn(2, "One more thing", {}, last);
  const turns = vi.spyOn(h.workspace, "turns");
  let passes = 0;
  while (h.converse.mock.calls.length === total && passes < 10) {
    turns.mockClear();
    await w.pass();
    passes++;
    // The cap holds: at most one listing per conversation, plus one before the reply is written.
    expect(turns.mock.calls.length).toBeLessThanOrEqual(MAX_CONVERSATIONS_PER_PASS + 1);
  }
  // Every conversation is listed within ceil(total / cap) passes.
  expect(passes).toBeLessThanOrEqual(Math.ceil(total / MAX_CONVERSATIONS_PER_PASS));
  expect(h.converse).toHaveBeenCalledTimes(total + 1);
  expect((await h.turns(last)).map((t) => t.text)).toEqual([
    expect.stringMatching(/^Hello \d+$/),
    "Here is my answer.",
    "One more thing",
    "Here is my answer.",
  ]);
});

it("renews a spent failure budget after RECHECK_MS, auditing the give-up once per window", async () => {
  const h = harness();
  let clock = AT;
  h.converse.mockRejectedValue(new Error("bug"));
  await h.turn(0, "Hello");
  const w = watcher(h, { now: () => clock });
  const giveUps = () =>
    vi
      .mocked(w.options.append)
      .mock.calls.map(([record]) => record)
      .filter((record) => record.type === "conversation");
  for (let i = 0; i < MAX_ATTEMPTS + 2; i++) await w.pass();
  expect(h.converse).toHaveBeenCalledTimes(MAX_ATTEMPTS);
  expect(giveUps()).toHaveLength(1);
  // Still within the window: nothing is retried.
  clock += RECHECK_MS - 1;
  await w.pass();
  expect(h.converse).toHaveBeenCalledTimes(MAX_ATTEMPTS);
  // A new window: the turn is retried, and a second give-up repeats the same record (a replay).
  clock += 1;
  for (let i = 0; i < MAX_ATTEMPTS + 2; i++) await w.pass();
  expect(h.converse).toHaveBeenCalledTimes(2 * MAX_ATTEMPTS);
  expect(giveUps()).toHaveLength(2);
  expect(giveUps()[1]).toEqual(giveUps()[0]);
  // The pod recovers: the next window answers it.
  h.converse.mockResolvedValue({ reply: "Back.", proposals: [], calls: [] });
  clock += RECHECK_MS;
  await w.pass();
  expect((await h.turns()).map((t) => t.text)).toEqual(["Hello", "Back."]);
});

it("stops renewing a failing turn's budget after MAX_WINDOWS, bounding model calls", async () => {
  const h = harness();
  let clock = AT;
  h.converse.mockRejectedValue(new Error("bug"));
  await h.turn(0, "Hello");
  const w = watcher(h, { now: () => clock });
  for (let round = 0; round < MAX_WINDOWS + 3; round++) {
    for (let i = 0; i < MAX_ATTEMPTS + 2; i++) await w.pass();
    clock += RECHECK_MS;
  }
  expect(h.converse).toHaveBeenCalledTimes(MAX_ATTEMPTS * MAX_WINDOWS);
  // A new owner turn has its own budget.
  h.converse.mockResolvedValue({ reply: "Back.", proposals: [], calls: [] });
  await h.turn(1, "Are you there?");
  await w.pass();
  expect((await h.turns()).map((t) => t.text)).toEqual(["Hello", "Are you there?", "Back."]);
});

it("audits the model calls when the model's output fails validation", async () => {
  const h = harness();
  h.converse.mockResolvedValue({
    reply: "Here.",
    proposals: [{ ...sendProposal, intent: "not an intent" } as never],
    calls: [call("bad")],
  });
  await h.turn(0, "Hello");
  const w = watcher(h);
  await w.pass();
  expect(w.options.recordCalls).toHaveBeenCalledWith([call("bad")], expect.anything());
  expect(await h.turns()).toHaveLength(1);
});

it("renews a spent listing budget after RECHECK_MS, so a conversation is not silenced", async () => {
  const h = harness();
  let clock = AT;
  await h.turn(0, "Hello");
  const list = h.workspace.conversations.bind(h.workspace);
  vi.spyOn(h.workspace, "conversations").mockImplementation(async () =>
    (await list()).map(({ url }) => ({ url, modified: null })),
  );
  const turns = vi.spyOn(h.workspace, "turns").mockRejectedValue(new Error("Pod read failed"));
  const w = watcher(h, { now: () => clock });
  for (let i = 0; i < MAX_ATTEMPTS + 2; i++) await w.pass();
  expect(turns).toHaveBeenCalledTimes(MAX_ATTEMPTS);
  turns.mockRestore();
  await w.pass();
  expect(h.converse).not.toHaveBeenCalled();
  clock += RECHECK_MS;
  await w.pass();
  expect((await h.turns()).map((t) => t.text)).toEqual(["Hello", "Here is my answer."]);
});

it("reads the newest listed turn again when it read as missing", async () => {
  const h = harness();
  await h.turn(0, "Hello");
  const w = watcher(h);
  await w.pass();
  await h.turn(2, "Late");
  const read = h.workspace.turn.bind(h.workspace);
  const turn = vi
    .spyOn(h.workspace, "turn")
    .mockImplementation(async (url) => (url === `${CONVERSATION}2.ttl` ? undefined : read(url)));
  await w.pass();
  expect(h.converse).toHaveBeenCalledOnce();
  turn.mockRestore();
  await w.pass();
  expect((await h.turns()).map((t) => t.text)).toEqual([
    "Hello",
    "Here is my answer.",
    "Late",
    "Here is my answer.",
  ]);
});

it("ends the session on an outbox terms mismatch from a conversation proposal", async () => {
  const h = harness();
  await h.turn(0, "/propose a reply to Sam");
  h.converse.mockResolvedValueOnce({
    reply: "Drafted.",
    proposals: [{ ...sendProposal, wasGeneratedBy: "urn:model-call:m" }],
    calls: [call("m")],
  });
  const project: DaemonOptions["project"] = async (proposal, sign) => {
    const entry = await h.options.project(proposal, sign);
    Object.assign(entry.proposal.intent, { target: "urn:target:elsewhere" });
    entry.proposal.intent.termsDigest = proposalTermsDigest(entry);
    return entry;
  };
  const publish = vi.spyOn(h.workspace, "proposal");
  await expect(createDaemon({ ...h.options, project }).once()).rejects.toThrow(
    "Outbox proposal mismatch",
  );
  expect(publish).not.toHaveBeenCalled();
  expect(h.executor.runOutboxOnce).not.toHaveBeenCalled();
  expect(await h.turns()).toHaveLength(1);
});

it("looks at a conversation in use every two seconds, then less often, then not at all", async () => {
  const h = harness();
  let now = AT;
  const w = watcher(h, { now: () => now });
  await w.pass();
  expect(w.nextPoll()).toBeUndefined();
  await h.turn(0, "Hello");
  await w.pass();
  expect(h.converse).toHaveBeenCalledOnce();
  expect(w.nextPoll()).toBe(2_000);
  // The pass that follows its own reply finds nothing left to answer.
  await w.pass();
  expect(await w.changed()).toBe(false);
  // A new turn is reported once: the ordinary pass answers it, with all its checks.
  await h.turn(2, "And another thing");
  expect(await w.changed()).toBe(true);
  expect(await w.changed()).toBe(false);
  expect(h.converse).toHaveBeenCalledOnce();
  await w.pass();
  expect(h.converse).toHaveBeenCalledTimes(2);
  now = AT + 3 * 60_000;
  expect(w.nextPoll()).toBe(5_000);
  now = AT + 11 * 60_000;
  expect(w.nextPoll()).toBeUndefined();
});
