// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { defaultMandate } from "@jeswr/agent-mandate/issue";
import { AGENT } from "@jeswr/agent-mandate/verify";
import {
  type ActionProposal,
  type ConversationTurn,
  shownProposalDigest,
} from "@jeswr/agent-model";
import { exampleRecords } from "@jeswr/agent-model/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DraftFile } from "../src/apps/agent/lib/attachments";
import {
  asChange,
  backInBox,
  bringBackChatWork,
  chatWork,
  createChatWork,
  dropChatWork,
  focusNew,
  keepSearch,
  openChatWork,
  type PendingTurn,
  refusedFor,
  searchedFor,
  takeFocusNew,
  takenBack,
  turnTime,
  withoutChange,
} from "../src/apps/agent/lib/chat-work";
import { type AgentClient, createAgentClient } from "../src/apps/agent/lib/client";
import { appendOwnerTurn, newConversation } from "../src/apps/agent/lib/conversation";
import { signedRecipients } from "../src/apps/agent/lib/mandate-rules";
import { pendingApprovals } from "../src/apps/agent/lib/queue";
import { loadedRecords, readTurns } from "../src/apps/agent/lib/readers";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";

afterEach(() => {
  vi.restoreAllMocks();
});

import { AgentWriteError } from "../src/apps/agent/lib/client";

const [add, remove] = [vi.fn((_type: string) => {}), vi.fn((_type: string) => {})];
vi.stubGlobal("addEventListener", add);
vi.stubGlobal("removeEventListener", remove);

const waiting = (at: string): PendingTurn => ({ key: at, text: "Hello", at, failed: false });

describe("what is being written in a conversation", () => {
  it("is settled once nothing queued is on its way, saved or not", async () => {
    const work = createChatWork("trip");
    await work.settled();
    const sending = Promise.withResolvers<void>();
    const ended = vi.fn();
    const failed = work.queue(() => sending.promise);
    const settled = work.settled().then(ended);
    await Promise.resolve();
    expect(ended).not.toHaveBeenCalled();
    sending.reject(new Error("offline"));
    await expect(failed).rejects.toThrow("offline");
    await settled;
    expect(ended).toHaveBeenCalledOnce();
  });
  it("goes when the conversation is deleted", () => {
    const session = {};
    chatWork(session, "trip").set({ text: "Half a thou" });
    const before = chatWork(session, "trip");
    dropChatWork(session, "trip");
    expect(before.dropped).toBe(true);
    expect(chatWork(session, "trip")).toMatchObject({ dropped: false });
    expect(chatWork(session, "trip").get().text).toBe("");
  });
  it("gives New the focus once", () => {
    const session = {};
    expect(takeFocusNew(session)).toBe(false);
    focusNew(session);
    expect([takeFocusNew(session), takeFocusNew(session)]).toEqual([true, false]);
  });
  it("keeps the next save in order after a failed delete and ignores stale work", async () => {
    const alice = {};
    const current = chatWork(alice, "trip");
    const failed = current.queue(async () => {
      throw new Error("offline");
    });
    const write = vi.fn(async () => {});
    const next = current.queue(write);
    await expect(failed).rejects.toThrow("offline");
    await next;
    expect(write).toHaveBeenCalledOnce();
    const late = current.queue(write);
    dropChatWork(alice, "trip");
    await late;
    expect(write).toHaveBeenCalledOnce();
    const pendingAfterDelete = current.queue(write);
    bringBackChatWork(alice, "trip", current);
    await pendingAfterDelete;
    expect(write).toHaveBeenCalledOnce();
    const waiting = current.queue(write);
    dropChatWork(alice, "trip");
    bringBackChatWork(alice, "trip", current);
    await waiting;
    expect(write).toHaveBeenCalledOnce();
    dropChatWork(alice, "trip");
    const reopened = chatWork(alice, "trip");
    openChatWork(alice, current, "trip");
    expect(chatWork(alice, "trip")).toBe(reopened);
  });
  it("keeps what was searched for, for each session", () => {
    const session = {};
    expect(searchedFor(session)).toBe("");
    keepSearch(session, "ferry");
    expect([searchedFor(session), searchedFor({})]).toEqual(["ferry", ""]);
  });
  it("is kept for each session and conversation, and moves to the page of a new one", () => {
    const [alice, bob] = [{}, {}];
    const fresh = chatWork(alice, undefined);
    fresh.set({ text: "Half a thou" });
    expect(chatWork(alice, undefined)).toBe(fresh);
    expect(chatWork(alice, undefined, "q What's on?")).not.toBe(fresh);
    expect(chatWork(bob, undefined).get().text).toBe("");
    openChatWork(alice, fresh, "talk");
    expect(chatWork(alice, "talk").get().text).toBe("Half a thou");
    expect(chatWork(alice, "talk").slug).toBeUndefined();
    expect(chatWork(alice, "other").slug).toBe("other");
    // The next new conversation starts empty.
    expect(chatWork(alice, undefined).get().text).toBe("");
  });
  it("tells whoever listens, and saves messages in the order they were sent", async () => {
    const work = createChatWork();
    const heard = vi.fn();
    const stop = work.subscribe(heard);
    work.set((state) => ({ text: `${state.text}one` }));
    stop();
    work.set({ text: "two" });
    expect(heard).toHaveBeenCalledTimes(1);
    const order: string[] = [];
    let release = () => {};
    const first = work.queue(
      () =>
        new Promise<void>((resolve) => {
          release = () => {
            order.push("first");
            resolve();
          };
        }),
    );
    const second = work.queue(async () => {
      order.push("second");
    });
    await Promise.resolve();
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(["first", "second"]);
  });
  it("gives each message a time of its own", () => {
    const now = Date.parse("2026-12-24T09:00:00.000Z");
    const state = createChatWork().get();
    expect(turnTime(state, now)).toBe("2026-12-24T09:00:00.000Z");
    expect(turnTime({ ...state, pending: [waiting("2026-12-24T09:00:00.000Z")] }, now)).toBe(
      "2026-12-24T09:00:00.001Z",
    );
    const saved = [{ createdAt: "2026-12-24T09:00:00.005Z" } as ConversationTurn];
    expect(turnTime({ ...state, saved }, now)).toBe("2026-12-24T09:00:00.006Z");
    expect(Date.parse(turnTime(state))).toBeGreaterThan(Date.now() - 60_000);
  });
  it("puts files back once, in front of others that wait", () => {
    const [garden, plan] = ["garden", "plan"].map((key) => ({ key, name: `${key}.png` })) as [
      DraftFile,
      DraftFile,
    ];
    const box = { text: "", files: [plan], pending: [], saved: [] };
    const back = takenBack(box, "", undefined, [garden]);
    expect(back).toEqual({ text: "", about: undefined, files: [garden, plan] });
    expect(takenBack({ ...box, ...back }, "", undefined, [garden]).files).toEqual([garden, plan]);
    // A message without words leaves those in the box as they are.
    expect(takenBack({ ...box, text: "Yes" }, "", undefined, [garden]).text).toBe("Yes");
  });
  it("keeps typed words when a change is asked for, or a message comes back", () => {
    expect(asChange("make it shorter")).toBe("Change: make it shorter");
    expect(asChange("Change: make it shorter")).toBe("Change: make it shorter");
    expect(withoutChange("Change: make it shorter")).toBe("make it shorter");
    expect(backInBox("First", " ")).toBe("First");
    expect(backInBox("First", "Second")).toBe("First\n\nSecond");
    const box = { files: [], pending: [], saved: [] };
    const one = { id: "one" } as ActionProposal;
    const two = { id: "two" } as ActionProposal;
    // With nothing else written, the message brings its own request, or none.
    for (const text of ["", "Change: "]) {
      expect(takenBack({ ...box, text, about: two }, "Hi", one)).toEqual({
        text: "Hi",
        about: one,
        files: [],
      });
      expect(takenBack({ ...box, text, about: two }, "Hi", undefined).about).toBeUndefined();
    }
    expect(takenBack({ ...box, text: "Yes", about: two }, "Hi", one)).toEqual({
      text: "Hi\n\nYes",
      about: two,
      files: [],
    });
    expect(takenBack({ ...box, text: "Yes" }, "Hi", one).about).toBe(one);
    // Asked for twice, it is there once.
    expect(backInBox("First", "First")).toBe("First");
    expect(backInBox("First", "First\n\nSecond")).toBe("First\n\nSecond");
    expect(backInBox("First", "First thing")).toBe("First\n\nFirst thing");
  });
});

describe("saving a message again", () => {
  const now = () => new Date("2026-12-24T09:00:00.000Z");
  async function attempt() {
    const pod = createDemoPod({ root: DEMO_ROOT, seed: [] });
    let deny: ((url: string) => boolean) | undefined;
    const open = () =>
      createAgentClient({
        fetch: async (input, init) =>
          deny?.(String(input)) ? new Response(null, { status: 503 }) : pod.fetch(input, init),
        storage: DEMO_ROOT,
        workspace: `${DEMO_ROOT}agent/`,
      });
    const client = open();
    const id = await newConversation(client);
    const send = (tried: { from?: number }, on: AgentClient = client) =>
      appendOwnerTurn(on, id, DEMO_WEBID, "Once", now, [], tried);
    return {
      send,
      open,
      deny: (test: typeof deny) => {
        deny = test;
      },
      texts: async () => loadedRecords(await readTurns(client, id)).map(({ text }) => text),
    };
  }
  it("finds the copy that landed, instead of writing another", async () => {
    const f = await attempt();
    const tried = {};
    const first = await f.send(tried);
    expect(await f.send(tried)).toEqual(first);
    expect(await f.texts()).toEqual(["Once"]);
  });
  it("writes nothing when it can't tell whether a copy landed", async () => {
    const f = await attempt();
    const tried = {};
    await f.send(tried);
    f.deny((url) => url.endsWith("/0.ttl"));
    await expect(f.send(tried, f.open())).rejects.toThrow("already saved");
    f.deny(undefined);
    expect(await f.texts()).toEqual(["Once"]);
  });
});

it("knows the recipients that signed permissions name, and no others", () => {
  const tried = defaultMandate({
    id: "urn:permissions",
    ownerWebId: DEMO_WEBID,
    agentWebId: `${DEMO_ROOT}agent/#agent`,
    recipientHashes: [`sha256:${"1".repeat(64)}`],
    now: new Date("2026-12-24T09:00:00.000Z"),
  });
  // "Try it out" names every account saved in the pod, whoever saved it, and shows none of them.
  expect(signedRecipients(tried)).toEqual(new Set());
  const mandate: typeof tried = {
    ...tried,
    prohibitions: [
      { type: "prohibition", action: `${AGENT}SendMessage` },
      {
        type: "prohibition",
        action: `${AGENT}SendMessage`,
        constraints: [
          {
            leftOperand: `${AGENT}recipientSet`,
            operator: "isNoneOf",
            rightOperand: `sha256:${"1".repeat(64)}`,
          },
        ],
      },
    ],
  };
  expect(signedRecipients(undefined)).toEqual(new Set());
  expect(signedRecipients(mandate)).toEqual(new Set([`sha256:${"1".repeat(64)}`]));
  const rule = {
    type: "permission" as const,
    action: `${AGENT}SendMessage`,
    constraints: [
      { leftOperand: `${AGENT}recipientSet`, operator: "isNoneOf" as const, rightOperand: "x" },
      { leftOperand: `${AGENT}recipientSet`, operator: "eq" as const, rightOperand: "y" },
    ],
  };
  expect(
    signedRecipients({
      ...mandate,
      autonomous: { id: "urn:auto" },
      withApproval: { id: "urn:ask", permissions: [rule, { ...rule, constraints: undefined }] },
    } as never),
  ).toEqual(new Set(["y"]));
  expect(signedRecipients({ ...mandate, withApproval: { id: "urn:ask" } } as never)).toEqual(
    new Set(),
  );
});

describe("an approved request that failed", () => {
  const at = (minutes: number) => new Date(Date.parse("2026-12-24T09:00:00Z") + minutes * 60_000);
  const proposal: ActionProposal = {
    ...exampleRecords["action-proposal"],
    state: "proposed",
    validUntil: at(600).toISOString(),
  };
  const approval = {
    ...exampleRecords.approval,
    approves: proposal.id,
    termsDigest: proposal.intent.termsDigest,
    shownDigest: shownProposalDigest(proposal),
    decision: "approve" as const,
    verification: "verified" as const,
    createdAt: at(-10).toISOString(),
    expires: at(600).toISOString(),
  };
  const attempt = {
    ...exampleRecords.transmission,
    proposal: proposal.id,
    status: "not-sent" as const,
    underApproval: approval.id,
    startedAt: at(-5).toISOString(),
    endedAt: at(-5).toISOString(),
  };
  const rows = (approvals: unknown[], outbox: unknown[]) =>
    pendingApprovals([proposal], approvals as never, outbox as never, at(0).getTime(), true);
  it("says so in the queue, with the reason, only for the approval it was tried under", () => {
    expect(rows([approval], [attempt])).toMatchObject([{ state: "failed", problem: "not-sent" }]);
    expect(rows([approval], [{ ...attempt, underApproval: "urn:older" }])).toMatchObject([
      { state: "approved" },
    ]);
    // Without a decision of the owner's to stand on, it is still a question.
    expect(rows([], [attempt])).toMatchObject([{ state: "pending" }]);
  });
});

it("asks before the tab closes only while messages are being saved", async () => {
  add.mockClear();
  remove.mockClear();
  const about = (spy: typeof add) =>
    spy.mock.calls.filter(([type]) => type === "beforeunload").length;
  const work = createChatWork();
  const first = work.queue(async () => {});
  const second = work.queue(async () => {});
  expect([about(add), about(remove)]).toEqual([1, 0]);
  await first;
  expect(about(remove)).toBe(0);
  await second;
  expect(about(remove)).toBe(1);
});
it("knows when a pod refused a message for good", () => {
  expect(
    [new AgentWriteError(507), new AgentWriteError(413), new AgentWriteError(500), "lost"].map(
      refusedFor,
    ),
  ).toEqual(["full", "large", undefined, undefined]);
});
