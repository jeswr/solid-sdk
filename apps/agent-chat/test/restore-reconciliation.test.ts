// AUTHORED-BY Codex GPT-6
import { afterEach, expect, it, vi } from "vitest";
import { type Authorize, Engine } from "../src/engine/engine.js";
import { EngineHost } from "../src/engine/host/host.js";
import {
  type EngineStorage,
  indexedDbEngineStorage,
  type SavedChat,
} from "../src/engine/storage.js";

const verified: Authorize = async (_bytes, _kind, challenge) => ({ status: "verified", challenge });
const engines: Engine[] = [];
const hosts: EngineHost[] = [];
afterEach(async () => {
  for (const engine of engines.splice(0)) await engine.close();
  for (const host of hosts.splice(0)) await host.close();
  vi.restoreAllMocks();
});

async function fixture(legacy = false) {
  let at = Date.now();
  const now = () => new Date(at);
  // Node has no IndexedDB: this opens a real host with an in-memory session.
  const host = await EngineHost.open({ demoMode: true, commit: "restore-test", now });
  hosts.push(host);
  await host.setMandate(await host.mandateDraft(), verified);
  await host.tools.buyProduct("p:socks", undefined, "saved-chat");
  const [ask] = host.pending();
  if (!ask) throw new Error("Missing pending approval");
  const saved: SavedChat = {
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
  };
  const saveChat = vi.fn<NonNullable<EngineStorage["saveChat"]>>(async () => {});
  const open = () => {
    const engine = new Engine({
      demoMode: true,
      now,
      openHost: async () => host,
      storage: {
        ...indexedDbEngineStorage(true),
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

it.each([false, true])("preserves a secondary host's saved cards (legacy=%s)", async (legacy) => {
  const { host, open, saved, saveChat } = await fixture(legacy);
  vi.spyOn(host, "readOnly", "get").mockReturnValue(true);
  const pending = vi.spyOn(host, "pending").mockReturnValue([]);
  const engine = open();
  await engine.ready;
  expect(engine.getState().startupError).toBeUndefined();
  expect(engine.getState().readOnly).toBe(true);
  expect(engine.getState().chats).toEqual(saved.chats);
  expect(saveChat).not.toHaveBeenCalled();
  pending.mockRestore();
  expect(host.pending()).toHaveLength(1);
});

it("migrates a legacy waiting card and saves its completion after approval", async () => {
  const { open, saveChat, requestId } = await fixture(true);
  const engine = open();
  await engine.ready;
  expect(engine.getState().pending?.request.id).toBe(requestId);
  expect(engine.getState().chats[0]?.messages[0]).toMatchObject({
    requestId,
    steps: [{ state: "asked" }],
  });
  expect(saveChat.mock.lastCall?.[1].chats[0]?.messages[0]).toMatchObject({ requestId });
  await engine.respond(requestId, { kind: "approve" }, verified);
  expect(engine.getState().chats[0]?.messages[0]).toMatchObject({ steps: [{ state: "done" }] });
  expect(saveChat.mock.lastCall?.[1].chats[0]?.messages[0]).toMatchObject({
    steps: [{ state: "done" }],
  });
});

it.each([
  false,
  true,
])("reconciles an expired approval without guessing legacy progress (legacy=%s)", async (legacy) => {
  const { open, expire, saveChat } = await fixture(legacy);
  expire();
  const engine = open();
  await engine.ready;
  expect(engine.getState().pending).toBeUndefined();
  for (const chat of [engine.getState(), saveChat.mock.lastCall?.[1]]) {
    expect(chat?.chats[0]?.messages[0]).toMatchObject({
      steps: [{ state: legacy ? "asked" : "stopped" }],
    });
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
  expect(engine.getState().chats).toEqual(saved.chats);
});
