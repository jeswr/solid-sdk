// AUTHORED-BY Codex GPT-6
import { afterEach, expect, it, vi } from "vitest";
import { type Authorize, Engine } from "../src/engine/engine.js";
import { EngineHost } from "../src/engine/host/host.js";
import type { EngineStorage, SavedChat } from "../src/engine/storage.js";
import { sessionStorage } from "./helpers/session-storage.js";

const verified: Authorize = async (_bytes, _kind, challenge) => ({ status: "verified", challenge });
const engines: Engine[] = [];
const hosts: EngineHost[] = [];
afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.close();
  for (const host of hosts.splice(0)) await host.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function fixture(legacy = false) {
  let at = Date.now();
  const now = () => new Date(at);
  const storage = sessionStorage();
  const host = await EngineHost.open({ demoMode: true, commit: "restore-test", now, storage });
  hosts.push(host);
  await host.setMandate(await host.mandateDraft(), verified);
  await host.tools.buyProduct("p:socks", undefined, "saved-chat");
  const [ask] = host.pending();
  if (!ask) throw new Error("Missing pending approval");
  const saved = {
    activeChat: "saved-chat",
    activity: [],
    chats: [
      {
        id: "saved-chat",
        title: "Buy socks",
        messages: [
          {
            id: "progress",
            at: now().toISOString(),
            type: "progress",
            title: "Checking the purchase",
            ...(legacy ? {} : { requestId: ask.actionDigest }),
            steps: [{ id: "step", label: "Checking the purchase", state: "asked" }],
          },
          {
            id: "approval",
            at: now().toISOString(),
            type: "approval",
            summary: ask.chatText,
            requestId: ask.actionDigest,
            state: "pending",
          },
        ],
      },
    ],
  } satisfies SavedChat;
  const saveChat = vi.fn<NonNullable<EngineStorage["saveChat"]>>(async () => {});
  const open = () => {
    const engine = new Engine({
      demoMode: true,
      now,
      openHost: async () => host,
      storage: {
        ...storage,
        loadChat: async () => structuredClone(saved),
        saveChat,
      },
    });
    engines.push(engine);
    return engine;
  };
  return {
    host,
    saved,
    saveChat,
    open,
    requestId: ask.actionDigest,
    expire: () => {
      at += 24 * 60 * 60 * 1000;
    },
  };
}

const unverifiedChats = (saved: SavedChat) =>
  saved.chats.map((chat) => ({
    ...chat,
    messages: chat.messages.map((message) =>
      message.type === "approval" ? { ...message, savedHistory: true } : message,
    ),
  }));

it.each([false, true])("preserves a secondary host's saved cards (legacy=%s)", async (legacy) => {
  const { host, open, saved, saveChat } = await fixture(legacy);
  vi.spyOn(host, "readOnly", "get").mockReturnValue(true);
  const pending = vi.spyOn(host, "pending").mockReturnValue([]);
  const engine = open();
  await engine.ready;
  expect(engine.getState().startupError).toBeUndefined();
  expect(engine.getState().readOnly).toBe(true);
  expect(engine.getState().chats).toEqual(unverifiedChats(saved));
  expect(saveChat).not.toHaveBeenCalled();
  pending.mockRestore();
  expect(host.pending()).toHaveLength(1);
});

it.each([
  "approve",
  "deny",
  "stop",
  "expire",
] as const)("leaves legacy history untouched when a tagged request resolves (%s)", async (outcome) => {
  const { open, saved, saveChat, requestId, expire } = await fixture(true);
  const legacy = saved.chats[0]?.messages[0];
  if (legacy?.type !== "progress") throw new Error("Missing legacy progress");
  saved.chats[0]?.messages.push({ ...legacy, id: "tagged-progress", requestId });
  saved.chats.push({ id: "other-chat", title: "Other chat", messages: [legacy] });
  saved.activeChat = "other-chat";
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const engine = open();
  await engine.ready;
  expect(engine.getState().startupError).toBeUndefined();
  expect(engine.getState().pending?.request.id).toBe(requestId);
  expect(engine.getState().chats).toEqual(saved.chats);
  expect(saveChat).not.toHaveBeenCalled();

  if (outcome === "stop") await engine.stop();
  else if (outcome === "expire") {
    expire();
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000);
  } else await engine.respond(requestId, { kind: outcome }, verified);
  await engine.flushPersistence();

  expect(engine.getState().pending).toBeUndefined();
  for (const state of [engine.getState(), saveChat.mock.lastCall?.[1]]) {
    expect(state?.chats[0]?.messages[0]).toEqual(legacy);
    expect(state?.chats[0]?.messages[0]).not.toHaveProperty("requestId");
    expect(state?.chats[1]?.messages).toEqual([legacy]);
    expect(state?.chats[0]?.messages).toContainEqual(
      expect.objectContaining({
        id: "tagged-progress",
        steps: [expect.objectContaining({ state: outcome === "approve" ? "done" : "stopped" })],
      }),
    );
    expect(state?.chats[0]?.messages[1]).toMatchObject({
      state:
        outcome === "approve"
          ? "approved-once"
          : outcome === "deny"
            ? "denied"
            : outcome === "stop"
              ? "cancelled"
              : "expired",
    });
  }
});

it.each([
  false,
  true,
])("reconciles an expired approval without guessing legacy progress (legacy=%s)", async (legacy) => {
  const { open, expire, saveChat, saved } = await fixture(legacy);
  expire();
  const engine = open();
  await engine.ready;
  expect(engine.getState().pending).toBeUndefined();
  for (const chat of [engine.getState(), saveChat.mock.lastCall?.[1]]) {
    expect(chat?.chats[0]?.messages[0]).toMatchObject({
      steps: [{ state: legacy ? "asked" : "stopped" }],
    });
    if (legacy) {
      expect(chat?.chats[0]?.messages[0]).toEqual(saved.chats[0]?.messages[0]);
      expect(chat?.chats[0]?.messages[0]).not.toHaveProperty("requestId");
    }
    expect(chat?.chats[0]?.messages[1]).toMatchObject({ state: "expired" });
  }
});

it("does not publish reconciled cards if the host becomes read-only during the save", async () => {
  const { host, open, saved, saveChat, expire } = await fixture();
  expire();
  let readOnly = false;
  vi.spyOn(host, "readOnly", "get").mockImplementation(() => readOnly);
  saveChat.mockImplementation(async () => {
    readOnly = true;
  });
  const engine = open();
  await engine.ready;
  expect(saveChat).toHaveBeenCalledOnce();
  expect(engine.getState().readOnly).toBe(true);
  expect(engine.getState().chats).toEqual(unverifiedChats(saved));
});
