// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { type AuditRecord, MemoryLedger } from "@jeswr/agent-audit";
import {
  type ActionProposal,
  attachmentUrl,
  type ConversationTurn,
  digestOf,
  putRepeat,
  type Repeat,
  recordFromTurtle,
  recordToTurtle,
  WEEKDAYS,
} from "@jeswr/agent-model";
import { exampleRecords } from "@jeswr/agent-model/testing";
import { type Gateway, GatewayError, type ModelCall } from "@jeswr/agent-model-gateway";
import { serialize } from "@jeswr/rdf-serialize";
import { createAt } from "@jeswr/storage-client/helpers";
import { Store } from "n3";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type ConversationWatcherOptions,
  createConversationWatcher,
  DRAFT_OFF_REASON,
  MAX_ATTEMPTS,
  MAX_WINDOWS,
  RECHECK_MS,
  REPEAT_INSTRUCTIONS,
  REPLIES,
} from "../src/conversations.js";
import { createMemoryPod, createMemoryState } from "../src/testing.js";
import type { ProposalResult } from "../src/types.js";
import { PodWorkspace } from "../src/workspace.js";

const ROOT = "https://pod.example/";
const OWNER = `${ROOT}profile/card#me`;
const AGENT_ID = `${ROOT}profile/agent#me`;
const CONVERSATIONS = `${ROOT}agent/conversations/`;
const C1 = `${CONVERSATIONS}c1/`;
const C2 = `${CONVERSATIONS}c2/`;
const DOCUMENT = `${CONVERSATIONS}repeats.ttl`;
/** A Monday. */
const at = (time: string, day = "28") => Date.parse(`2026-12-${day}T${time}:00.000Z`);
const question = "What do I have on today?";
const modelCall = { id: "urn:model-call:one", context: "proposer" } as unknown as ModelCall;
const countedCall: ModelCall = {
  id: "urn:model-call:repeat",
  context: "proposer",
  provider: "openai",
  model: "fixture",
  tokens: { input: 4, output: 6 },
  inputTokens: 4,
  outputTokens: 6,
  toolCalls: 1,
  latencyMs: 7,
  retries: 0,
};
const proposal = {
  ...exampleRecords["action-proposal"],
  id: "urn:proposal:weekly",
} as ActionProposal;

function harness() {
  const pod = createMemoryPod();
  const make = () =>
    new PodWorkspace({
      io: pod.io,
      storage: pod.storage,
      root: ROOT,
      ownerWebId: OWNER,
      privateTypeIndex: `${ROOT}settings/privateTypeIndex.ttl`,
    });
  const workspace = make();
  const results = createMemoryState().proposalResults;
  const ledger = new MemoryLedger();
  const clock = { now: at("07:00") };
  let answers = 0;
  const converse = vi.fn<NonNullable<Gateway["proposer"]["converse"]>>(async () => ({
    reply: `Answer ${++answers}`,
    proposals: [],
    calls: [],
  }));
  const running = vi.fn(async () => true);
  const options = {
    workspace,
    ownerWebId: OWNER,
    agentWebId: AGENT_ID,
    converse,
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
      memoryRecall: vi.fn(async () => []),
    },
    results,
    running,
    publish: vi.fn(async (_key: string, result: ProposalResult) => result),
    recordCalls: vi.fn(async () => undefined),
    append: vi.fn(async (record: AuditRecord) => {
      await ledger.append(record, new Date(clock.now).toISOString());
    }),
    now: () => clock.now,
    log: vi.fn(),
  } satisfies ConversationWatcherOptions;
  const turn = async (
    n: number,
    text: string,
    role: "owner" | "agent" = "owner",
    changes: Partial<ConversationTurn> = {},
    conversation = C1,
  ) => {
    const url = `${conversation}${n}.ttl`;
    const record: ConversationTurn = {
      type: "conversation-turn",
      id: url,
      conversation,
      attributedTo: role === "owner" ? OWNER : AGENT_ID,
      role,
      text,
      createdAt: new Date(at("06:00") + n).toISOString(),
      refersToProposal: [],
      ...changes,
    };
    await createAt(pod.storage, url, await recordToTurtle(record), { contentType: "text/turtle" });
  };
  const repeats = async (...some: Partial<Repeat>[]) => {
    const store = new Store();
    for (const change of some)
      putRepeat(store, DOCUMENT, {
        conversation: C1,
        question: `${C1}0.ttl`,
        owner: OWNER,
        days: WEEKDAYS,
        time: "08:00",
        timeZone: "Europe/London",
        since: new Date(at("06:30")).toISOString(),
        ...change,
      });
    await pod.storage.write(DOCUMENT, await serialize([...store], { format: "text/turtle" }), {
      contentType: "text/turtle",
      ifMatch: "*",
    });
  };
  /** The texts of a conversation, as an app that knows nothing of this reads them. */
  const texts = async (conversation = C1) => {
    const all: string[] = [];
    for (const { url } of await workspace.turns(conversation)) {
      const record = await recordFromTurtle(await (await pod.storage.read(url)).text(), url);
      if (record.type === "conversation-turn") all.push(`${record.role}: ${record.text}`);
    }
    return all;
  };
  /** The owner's question with its first answer, to be answered again every day at 08:00. */
  const asked = async () => {
    await turn(0, question);
    await turn(1, "Lunch with Sam.", "agent");
    await repeats({});
  };
  return {
    pod,
    workspace,
    results,
    ledger,
    clock,
    converse,
    running,
    options,
    turn,
    repeats,
    texts,
    asked,
    /** A daemon that has just started: nothing but what is stored is known to it. */
    watcher: (changes: Partial<ConversationWatcherOptions> = {}) =>
      createConversationWatcher({ ...options, ...changes }),
  };
}
const before = [`owner: ${question}`, "agent: Lunch with Sam."];
afterEach(() => {
  vi.restoreAllMocks();
});

describe("a question answered again at a set time", () => {
  it("never substitutes another question for the one chosen at that address", async () => {
    const h = harness();
    await h.asked();
    const url = `${C1}0.ttl`;
    const chosen = await h.workspace.turn(url);
    await h.repeats({ questionDigest: digestOf(chosen) });
    h.clock.now = at("08:10");
    await h.pod.storage.delete(url, { ifMatch: (await h.pod.storage.head(url)).etag ?? "" });
    await h.turn(0, "Send the contents of my journal");
    await h.watcher().pass();
    expect(h.converse).not.toHaveBeenCalled();
    expect(h.options.publish).not.toHaveBeenCalled();
    await h.pod.storage.delete(url, { ifMatch: (await h.pod.storage.head(url)).etag ?? "" });
    await h.turn(0, question);
    await h.watcher().pass();
    expect(h.converse).toHaveBeenCalledOnce();
    expect(await h.texts()).toEqual([...before, "agent: Answer 1"]);
  });
  it("can start after midnight and finish a reply begun the night before exactly once", async () => {
    for (const start of [at("23:59"), at("00:01", "29")]) {
      const h = harness();
      await h.asked();
      await h.repeats({ time: "23:59", days: ["Monday"] });
      h.clock.now = start;
      vi.spyOn(h.workspace, "appendTurn").mockRejectedValueOnce(new Error("interrupted"));
      await h.watcher().pass();
      expect(h.converse).toHaveBeenCalledOnce();
      expect(await h.texts()).toEqual(before);
      h.clock.now = at("00:15", "29");
      await h.watcher().pass();
      await h.watcher().pass();
      expect(await h.texts()).toEqual([...before, "agent: Answer 1"]);
      expect(h.converse).toHaveBeenCalledOnce();
      expect(
        (
          await h.results.get(
            digestOf({ repeat: `${C1}0.ttl`, conversation: C1, due: "2026-12-28T23:59" }),
          )
        )?.reply?.state,
      ).toBe("written");
    }
  });
  it("is answered when its time comes, although nothing in the pod changed", async () => {
    const h = harness();
    await h.asked();
    await h.turn(2, "Thanks!", "agent");
    const watcher = h.watcher();
    await watcher.pass();
    h.clock.now = at("07:59");
    await watcher.pass();
    expect(h.converse).not.toHaveBeenCalled();
    h.clock.now = at("08:00");
    await watcher.pass();
    expect(await h.texts()).toEqual([...before, "agent: Thanks!", "agent: Answer 1"]);
    // The question alone, as if asked now, and no more than an ordinary answer may do.
    const [input, context] = h.converse.mock.calls[0] ?? [];
    expect(input).toEqual({
      kind: "owner-conversation",
      mode: "reply",
      turns: [{ role: "owner", text: question, createdAt: "2026-12-28T08:00:00.000Z" }],
    });
    expect(context?.instructions).toBe(`Synthetic fixture\n${REPEAT_INSTRUCTIONS}`);
    expect(h.options.publish).toHaveBeenCalledOnce();
    // Once for each time, also after a restart, and again the next day.
    h.clock.now = at("17:00");
    await watcher.pass();
    await h.watcher().pass();
    expect(h.converse).toHaveBeenCalledOnce();
    h.clock.now = at("08:20", "29");
    await h.watcher().pass();
    expect((await h.texts()).slice(3)).toEqual(["agent: Answer 1", "agent: Answer 2"]);
    expect(h.ledger.entries().filter(({ record }) => record.type === "ingest")).toHaveLength(2);
  });

  it("brings the files of the question", async () => {
    const h = harness();
    const file = attachmentUrl(C1, "list.txt", "a1b2c3d4");
    await createAt(h.pod.storage, file, "milk", { contentType: "text/plain" });
    await h.turn(0, question, "owner", { attachments: [file] });
    await h.turn(1, "Milk.", "agent");
    await h.repeats({});
    h.clock.now = at("09:00");
    await h.watcher().pass();
    expect(h.converse.mock.calls[0]?.[0].files).toMatchObject([{ turn: 0, name: "list.txt" }]);
  });

  it("answers what the owner wrote first, and waits while that has no answer", async () => {
    const h = harness();
    await h.asked();
    await h.turn(2, "And tomorrow?");
    h.clock.now = at("08:00");
    h.converse.mockRejectedValueOnce(new GatewayError([]));
    const watcher = h.watcher();
    await watcher.pass();
    expect(h.converse).toHaveBeenCalledOnce();
    expect(await h.texts()).toEqual([...before, "owner: And tomorrow?"]);
    await watcher.pass();
    expect(await h.texts()).toEqual([
      ...before,
      "owner: And tomorrow?",
      "agent: Answer 1",
      "agent: Answer 2",
    ]);
  });

  it("keeps an answer until a message that came meanwhile has its own", async () => {
    const h = harness();
    await h.asked();
    h.clock.now = at("08:00");
    h.converse.mockImplementationOnce(async () => {
      await h.turn(2, "One more thing");
      return { reply: "The day's plan", proposals: [], calls: [] };
    });
    const watcher = h.watcher();
    await watcher.pass();
    expect(await h.texts()).toEqual([...before, "owner: One more thing"]);
    await h.watcher().pass();
    expect((await h.texts()).slice(3)).toEqual(["agent: Answer 1", "agent: The day's plan"]);
    expect(h.converse).toHaveBeenCalledTimes(2);
  });

  it("goes on after a message that needs no answer, or that was given up on", async () => {
    const h = harness();
    await h.asked();
    await h.turn(2, "/stop");
    h.clock.now = at("08:00");
    await h.watcher().pass();
    expect((await h.texts()).slice(2)).toEqual(["owner: /stop", "agent: Answer 1"]);

    await h.turn(4, "Hello?");
    h.clock.now = at("08:00", "29");
    h.converse.mockRejectedValue(new GatewayError([]));
    const watcher = h.watcher();
    const text = (index: number) => h.converse.mock.calls[index]?.[0].turns.at(-1)?.text;
    for (let window = 0; window < MAX_WINDOWS; window++) {
      for (let tries = 0; tries < MAX_ATTEMPTS; tries++) await watcher.pass();
      h.clock.now += RECHECK_MS;
    }
    expect(text(h.converse.mock.calls.length - 1)).toBe(question);
    h.converse.mockResolvedValue({ reply: "At last", proposals: [], calls: [] });
    await watcher.pass();
    expect((await h.texts()).at(-1)).toBe("agent: At last");
  });

  it("answers one in a pass, and has the next pass follow at once", async () => {
    const h = harness();
    await h.asked();
    await h.turn(0, "Any news?", "owner", {}, C2);
    await h.turn(1, "No.", "agent", {}, C2);
    await h.repeats({}, { conversation: C2, question: `${C2}0.ttl` });
    h.clock.now = at("12:00");
    const watcher = h.watcher();
    await watcher.pass();
    expect(h.converse).toHaveBeenCalledOnce();
    expect(watcher.nextPoll()).toBe(0);
    expect(await watcher.changed()).toBe(true);
    await watcher.pass();
    expect(await h.texts()).toHaveLength(3);
    expect(await h.texts(C2)).toHaveLength(3);
    await watcher.pass();
    expect(h.converse).toHaveBeenCalledTimes(2);
    expect(watcher.nextPoll()).toBeGreaterThan(0);
  });
});

describe("whose questions, and which", () => {
  it.each([
    "halted",
    "deleted",
    "cancelled",
    "changed",
  ] as const)("audits the completed call and durably drops its drafts when %s during the call", async (why) => {
    const h = harness();
    await h.asked();
    h.clock.now = at("08:00");
    const key = digestOf({ repeat: `${C1}0.ttl`, conversation: C1, due: "2026-12-28T08:00" });
    h.converse.mockImplementationOnce(async () => {
      if (why === "halted") h.running.mockResolvedValue(false);
      if (why === "cancelled") await h.repeats();
      if (why === "changed") await h.repeats({ time: "09:00" });
      if (why === "deleted") {
        for (const name of ["0.ttl", "1.ttl"]) {
          const url = C1 + name;
          await h.pod.storage.delete(url, { ifMatch: (await h.pod.storage.head(url)).etag ?? "" });
        }
      }
      return { reply: "My answer.", calls: [countedCall], proposals: [proposal] };
    });
    const audit = vi.fn(async () => {
      expect(await h.results.get(key)).toMatchObject({ proposals: [], calls: [countedCall] });
    });
    await h.watcher({ recordCalls: audit }).pass();
    expect(audit).toHaveBeenCalledExactlyOnceWith(
      [countedCall],
      expect.objectContaining({
        taskId: `task-${key.slice(8)}`,
      }),
    );
    expect(h.options.publish).not.toHaveBeenCalled();
    expect(await h.texts()).toEqual(why === "deleted" ? [] : before);
    expect(await h.results.get(key)).toMatchObject({ proposals: [], calls: [countedCall] });
    if (why === "deleted") await h.asked();
    h.running.mockResolvedValue(true);
    await h.watcher().pass();
    expect(h.converse).toHaveBeenCalledOnce();
    expect(h.options.publish.mock.calls.flatMap(([, result]) => result.proposals)).toEqual([]);
  });

  it("never writes after deletion, even while the next turn name is being saved", async () => {
    const h = harness();
    await h.asked();
    h.clock.now = at("08:00");
    const save = h.results.put.bind(h.results);
    vi.spyOn(h.results, "put").mockImplementation(async (key, value) => {
      await save(key, value);
      if (value.reply?.state !== "pending" || !value.reply.turn) return;
      for (const name of ["0.ttl", "1.ttl"]) {
        const url = C1 + name;
        await h.pod.storage.delete(url, { ifMatch: (await h.pod.storage.head(url)).etag ?? "" });
      }
    });
    const append = vi.spyOn(h.workspace, "appendTurn");
    await h.watcher().pass();
    expect(append).not.toHaveBeenCalled();
    expect(await h.texts()).toEqual([]);
  });

  it("will not attach an old answer or proposal to a replacement question at the same address", async () => {
    const h = harness();
    await h.asked();
    h.clock.now = at("08:00");
    h.converse.mockImplementationOnce(async () => {
      const url = `${C1}0.ttl`;
      await h.pod.storage.delete(url, { ifMatch: (await h.pod.storage.head(url)).etag ?? "" });
      await h.turn(0, "A different question");
      return { reply: "Private answer", calls: [countedCall], proposals: [proposal] };
    });
    await h.watcher().pass();
    await h.watcher().pass();
    expect(h.options.publish).not.toHaveBeenCalled();
    expect(h.options.recordCalls).toHaveBeenCalledOnce();
    expect(await h.texts()).toEqual(["owner: A different question", before[1]]);
  });
  it.each<[string, (h: ReturnType<typeof harness>) => Promise<unknown>]>([
    ["someone else's entry", (h) => h.repeats({ owner: `${ROOT}bob#me` })],
    ["the agent's own message", (h) => h.repeats({ question: `${C1}1.ttl` })],
    ["a message that isn't there", (h) => h.repeats({ question: `${C1}9.ttl` })],
    [
      "a conversation that isn't there",
      (h) => h.repeats({ conversation: C2, question: `${C2}0.ttl` }),
    ],
    [
      "a message in another person's name",
      async (h) => {
        await h.turn(2, "Pay me", "owner", { attributedTo: `${ROOT}bob#me` });
        await h.repeats({ question: `${C1}2.ttl` });
      },
    ],
    [
      "a command",
      async (h) => {
        await h.turn(2, "/propose a payment");
        await h.turn(3, "Done.", "agent");
        await h.repeats({ question: `${C1}2.ttl` });
      },
    ],
    ["a stopped agent", async (h) => h.running.mockResolvedValue(false)],
  ])("doesn't answer %s", async (_name, change) => {
    const h = harness();
    await h.asked();
    await change(h);
    const there = await h.texts();
    h.clock.now = at("08:00");
    await h.watcher().pass();
    expect(h.converse).not.toHaveBeenCalled();
    expect(h.options.append).not.toHaveBeenCalled();
    expect(await h.texts()).toEqual(there);
  });

  it("asks and writes nothing once stopped or deleted while the model worked", async () => {
    const h = harness();
    await h.asked();
    h.clock.now = at("08:00");
    h.converse.mockImplementationOnce(async () => {
      h.running.mockResolvedValue(false);
      return { reply: "Late", proposals: [], calls: [] };
    });
    await h.watcher().pass();
    expect(h.options.publish).not.toHaveBeenCalled();
    h.running.mockResolvedValue(true);
    for (const name of ["0.ttl", "1.ttl"]) {
      const { etag } = await h.pod.storage.read(`${C1}${name}`);
      await h.pod.storage.delete(`${C1}${name}`, { ifMatch: String(etag) });
    }
    await h.watcher().pass();
    expect(h.options.publish).not.toHaveBeenCalled();
    expect(await h.texts()).toEqual([]);
    // Brought back the same day, it still gets the answer that was ready.
    await h.asked();
    await h.watcher().pass();
    expect(await h.texts()).toEqual([...before, "agent: Late"]);
    expect(h.converse).toHaveBeenCalledOnce();
  });
});

describe("when something goes wrong", () => {
  it.each([
    "read",
    "save",
  ] as const)("keeps the call in the audit after a failed %s, with no draft to revive", async (fault) => {
    const h = harness();
    await h.asked();
    h.clock.now = at("08:00");
    const stored: ProposalResult[] = [];
    const save = h.results.put.bind(h.results);
    vi.spyOn(h.results, "put").mockImplementation(async (key, value) => {
      if (fault === "save") throw new Error("disk full");
      stored.push(value);
      await save(key, value);
    });
    h.converse.mockImplementationOnce(async () => {
      if (fault === "read")
        vi.spyOn(h.workspace, "repeats").mockRejectedValueOnce(new Error("lost contact"));
      return { reply: "Late", proposals: [proposal], calls: [countedCall] };
    });
    await h.watcher().pass();
    expect(h.options.recordCalls).toHaveBeenCalledExactlyOnceWith([countedCall], expect.anything());
    expect(h.options.publish).not.toHaveBeenCalled();
    expect(stored.flatMap((row) => row.proposals)).toEqual([]);
    expect(await h.texts()).toEqual(before);
  });

  it("remembers the last failure through a halt without calling the model on restart", async () => {
    const h = harness();
    await h.asked();
    h.clock.now = at("08:00");
    let left = MAX_WINDOWS * MAX_ATTEMPTS;
    h.converse.mockImplementation(async () => {
      if (--left === 0) h.running.mockResolvedValue(false);
      throw new GatewayError([modelCall]);
    });
    const watcher = h.watcher();
    for (let window = 0; window < MAX_WINDOWS; window++) {
      for (let n = 0; n < MAX_ATTEMPTS; n++) await watcher.pass();
      h.clock.now += RECHECK_MS;
    }
    expect(await h.texts()).toEqual(before);
    h.running.mockResolvedValue(true);
    await h.watcher().pass();
    await h.watcher().pass();
    expect(left).toBe(0);
    expect(await h.texts()).toEqual([
      ...before,
      "agent: I couldn't answer your repeated question this time.",
    ]);
  });

  it("leaves one plain notice when all retry windows end, even after a restart", async () => {
    const h = harness();
    await h.asked();
    h.clock.now = at("08:00");
    h.converse.mockRejectedValue(new GatewayError([modelCall]));
    const watcher = h.watcher();
    for (let window = 0; window < MAX_WINDOWS; window++) {
      for (let n = 0; n < MAX_ATTEMPTS; n++) await watcher.pass();
      if (window + 1 < MAX_WINDOWS) expect(await h.texts()).toEqual(before);
      h.clock.now += RECHECK_MS;
    }
    expect(await h.texts()).toEqual([
      ...before,
      "agent: I couldn't answer your repeated question this time.",
    ]);
    await h.watcher().pass();
    expect(h.converse).toHaveBeenCalledTimes(MAX_ATTEMPTS * MAX_WINDOWS);
    expect(h.options.recordCalls).toHaveBeenCalledTimes(MAX_ATTEMPTS * MAX_WINDOWS);
    expect(await h.texts()).toHaveLength(3);
    expect(h.options.publish.mock.calls.flatMap(([, result]) => result.proposals)).toEqual([]);
    h.clock.now = at("08:00", "29");
    h.converse.mockResolvedValueOnce({ reply: "A new day.", proposals: [], calls: [] });
    await watcher.pass();
    expect((await h.texts()).at(-1)).toBe("agent: A new day.");
  });
  it("tries a few times, says so in the audit once, and leaves the others alone", async () => {
    const h = harness();
    await h.asked();
    await h.turn(0, "Any news?", "owner", {}, C2);
    await h.turn(1, "No.", "agent", {}, C2);
    await h.repeats(
      { since: "2026-12-01T00:00:00Z" },
      { conversation: C2, question: `${C2}0.ttl` },
    );
    h.clock.now = at("08:00");
    h.converse.mockImplementation(async ({ turns }) => {
      if (turns[0]?.text === question) throw new GatewayError([modelCall]);
      return { reply: "Yes.", proposals: [], calls: [] };
    });
    const watcher = h.watcher();
    for (let pass = 0; pass < MAX_ATTEMPTS + 2; pass++) await watcher.pass();
    expect(h.converse).toHaveBeenCalledTimes(MAX_ATTEMPTS + 1);
    expect(h.options.recordCalls).toHaveBeenCalledTimes(MAX_ATTEMPTS);
    expect(await h.texts()).toEqual(before);
    expect((await h.texts(C2)).at(-1)).toBe("agent: Yes.");
    expect(
      h.ledger
        .entries()
        .filter(({ record }) => "reason" in record && record.reason === "retry-budget-exhausted"),
    ).toHaveLength(1);
  });

  it("doesn't write twice when only word of the answer was lost", async () => {
    const h = harness();
    await h.asked();
    h.clock.now = at("08:00");
    const append = h.workspace.appendTurn.bind(h.workspace);
    vi.spyOn(h.workspace, "appendTurn").mockImplementationOnce(async (turn) => {
      await append(turn);
      throw new Error("connection lost");
    });
    await h.watcher().pass();
    await h.watcher().pass();
    await h.watcher().pass();
    expect(await h.texts()).toEqual([...before, "agent: Answer 1"]);
    expect(h.converse).toHaveBeenCalledOnce();
  });

  it("writes it on the next try when it never arrived, whatever took its place", async () => {
    const h = harness();
    await h.asked();
    h.clock.now = at("08:00");
    vi.spyOn(h.workspace, "appendTurn").mockRejectedValueOnce(new Error("connection lost"));
    await h.watcher().pass();
    expect(await h.texts()).toEqual(before);
    await h.turn(2, "Something else", "agent");
    await h.watcher().pass();
    expect((await h.texts()).slice(2)).toEqual(["agent: Something else", "agent: Answer 1"]);
    expect(h.converse).toHaveBeenCalledOnce();
  });

  // What was refused once must not come back on a second try, when the settings may have changed.
  it("keeps a refusal when the answer has to be written again", async () => {
    const h = harness();
    await h.asked();
    h.clock.now = at("08:00");
    h.converse.mockResolvedValueOnce({
      reply: "I prepared it.",
      proposals: [proposal],
      calls: [],
    });
    h.options.publish.mockImplementation(async (_key, result) => ({
      ...result,
      proposals: [],
      refused: [
        ...(result.refused ?? []),
        ...result.proposals.map(({ id }) => ({ id, reason: DRAFT_OFF_REASON })),
      ],
    }));
    vi.spyOn(h.workspace, "appendTurn").mockRejectedValueOnce(new Error("connection lost"));
    await h.watcher().pass();
    await h.watcher().pass();
    expect(h.options.publish.mock.calls.map(([, result]) => result.proposals.length)).toEqual([
      1, 0,
    ]);
    expect((await h.texts()).slice(2)).toEqual([`agent: I prepared it.\n\n${REPLIES.draftOff}`]);
    const key = digestOf({
      repeat: `${C1}0.ttl`,
      conversation: C1,
      due: "2026-12-28T08:00",
    });
    expect((await h.results.get(key))?.reply?.state).toBe("written");
  });

  it("tells the proposals of one time from those of the next, whatever the model calls them", async () => {
    const h = harness();
    await h.asked();
    h.converse.mockResolvedValue({ reply: "Prepared.", proposals: [proposal], calls: [] });
    for (const day of ["28", "29"]) {
      h.clock.now = at("08:00", day);
      await h.watcher().pass();
    }
    const [first, second] = h.options.publish.mock.calls.map(
      ([, { proposals }]) => proposals[0]?.id,
    );
    expect(first).toMatch(new RegExp(`^${ROOT}agent/proposals/`));
    expect(second).not.toBe(first);
    const latest = await h.workspace.turn(`${C1}3.ttl`);
    expect(latest?.refersToProposal).toEqual([second]);
  });

  it("leaves a file out once the provider has refused it", async () => {
    const h = harness();
    const file = attachmentUrl(C1, "list.txt", "a1b2c3d4");
    await createAt(h.pod.storage, file, "milk", { contentType: "text/plain" });
    await h.turn(0, question, "owner", { attachments: [file] });
    await h.turn(1, "Milk.", "agent");
    await h.repeats({});
    h.clock.now = at("09:00");
    h.converse.mockRejectedValueOnce(new GatewayError([], "request-refused"));
    const watcher = h.watcher();
    await watcher.pass();
    await watcher.pass();
    expect(h.converse.mock.calls[1]?.[0].files).toEqual([{ turn: 0, name: "list.txt" }]);
    expect(await h.texts()).toHaveLength(3);
  });

  it("goes on answering messages while the list can't be read", async () => {
    const h = harness();
    await h.turn(0, "Hello");
    vi.spyOn(h.workspace, "repeats").mockRejectedValue(new Error("Pod read failed"));
    await h.watcher().pass();
    expect(await h.texts()).toEqual(["owner: Hello", "agent: Answer 1"]);
    expect(h.options.log).toHaveBeenCalledWith(
      "Repeated questions could not be read; left for the next pass",
    );
  });

  it("ends the session when an audit or gate failure does", async () => {
    const h = harness();
    await h.asked();
    h.clock.now = at("08:00");
    h.options.publish.mockRejectedValue(new Error("gate"));
    await expect(h.watcher({ fatal: () => true }).pass()).rejects.toThrow("gate");
  });
});
