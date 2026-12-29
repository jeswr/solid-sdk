// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
import { afterEach, expect, it, vi } from "vitest";
import { EngineHost } from "../src/engine/host/host.js";
import { Session } from "../src/engine/session.js";
import { CHAT_SAVE_TIMEOUT_MS } from "../src/engine/storage.js";
import type { FromHost, ToHost } from "../src/engine/worker/protocol.js";
import { WorkerHost } from "../src/engine/worker/proxy.js";
import { sessionStorage } from "./helpers/session-storage.js";
import { waitForTakeover } from "./helpers/takeover.js";
import { channelWorker } from "./helpers/worker.js";

function browser() {
  const held = new Set<string>();
  const queues = new Map<string, (() => void)[]>();
  const released = vi.fn();
  const request = vi.fn(
    async (
      name: string,
      options: LockOptions,
      callback: (lock: { name: string } | null) => void | Promise<void>,
    ) => {
      expect(options.steal).not.toBe(true);
      if (held.has(name)) {
        if (options.ifAvailable) return callback(null);
        const queue = queues.get(name) ?? [];
        queues.set(name, queue);
        await new Promise<void>((resolve, reject) => {
          const next = () => {
            options.signal?.removeEventListener("abort", abort);
            resolve();
          };
          const abort = () => {
            queue.splice(queue.indexOf(next), 1);
            reject(options.signal?.reason);
          };
          if (options.signal?.aborted) reject(options.signal.reason);
          else {
            queue.push(next);
            options.signal?.addEventListener("abort", abort, { once: true });
          }
        });
      } else held.add(name);
      try {
        await callback({ name });
      } finally {
        released(name);
        const next = queues.get(name)?.shift();
        if (next) next();
        else held.delete(name);
      }
    },
  );
  const channels = new Set<Channel>();
  const post = vi.fn();
  class Channel extends EventTarget {
    constructor(readonly name: string) {
      super();
      channels.add(this);
    }
    postMessage(data: unknown) {
      post(data);
      for (const other of channels) {
        if (other !== this && other.name === this.name)
          queueMicrotask(() => other.dispatchEvent(new MessageEvent("message", { data })));
      }
    }
    close() {
      channels.delete(this);
    }
  }
  vi.stubGlobal("navigator", { locks: { request } });
  vi.stubGlobal("BroadcastChannel", Channel);
  return { post, released };
}

function fixture(storage = sessionStorage()) {
  const tabBrowser = browser();
  const tabs: WorkerHost[] = [];
  const open = async (
    demoMode = true,
    modeStorage = storage,
    inspect?: (message: ToHost) => void,
    inspectHost?: (message: FromHost) => void,
  ) => {
    const options = { commit: "tab-takeover", demoMode };
    const endpoint = channelWorker(
      (request) => EngineHost.open({ ...request, storage: modeStorage }),
      inspect,
    );
    if (inspectHost) endpoint.addEventListener("message", ({ data }) => inspectHost(data));
    const tab = await WorkerHost.open(endpoint, options);
    tabs.push(tab);
    return tab;
  };
  return {
    ...tabBrowser,
    open,
    session: (inspect?: (message: ToHost) => void, inspectHost?: (message: FromHost) => void) =>
      new Session({
        storage,
        demoMode: true,
        openHost: () => open(true, storage, inspect, inspectHost),
      }),
    close: async () => {
      await Promise.all(tabs.map((tab) => tab.close()));
    },
  };
}

const presence = (tab: WorkerHost, hidden: boolean, verificationOpen = false, takeOver = false) =>
  tab.updateTab(hidden, verificationOpen, takeOver);
const takeover = expect.objectContaining({ demoMode: true, event: "takeover" });
const authorize = async (_bytes: Uint8Array, _kind: string, challenge: string) =>
  ({ status: "verified", challenge }) as const;

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("returns the lock when the reloaded tab asks during a visible peer's restore", async () => {
  const storage = sessionStorage();
  const started = deferred();
  const finish = deferred();
  const load = vi.fn(storage.load);
  const f = fixture({ ...storage, load });
  try {
    const original = await f.open();
    await original.setMandate(await original.mandateDraft());
    const kid = original.deviceKid;
    const waiting = await f.open();
    expect(waiting.readOnly).toBe(true);
    presence(waiting, false);
    load.mockImplementationOnce(async () => {
      started.resolve();
      await finish.promise;
      return storage.load();
    });
    await original.close();
    await started.promise;

    const reloaded = await f.open();
    presence(reloaded, false, false, true);
    await reloaded.exportRecords();
    expect(f.post).toHaveBeenCalledWith(takeover);
    expect(reloaded.readOnly).toBe(true);
    finish.resolve();
    await waiting.exportRecords();
    await waitForTakeover(() => expect(f.released).toHaveBeenCalledTimes(2));
    await reloaded.exportRecords();
    expect(reloaded.readOnly).toBe(false);
    expect(waiting.readOnly).toBe(true);
    expect(reloaded.deviceKid).toBe(kid);
    expect(reloaded.hasMandate).toBe(true);
  } finally {
    finish.resolve();
    await f.close();
  }
});

it.each([
  true,
  false,
])("yields to a focused tab when the owner is idle (hidden: %s)", async (hidden) => {
  const f = fixture();
  try {
    const owner = await f.open();
    presence(owner, hidden);
    const follower = await f.open();
    expect(follower.readOnly).toBe(true);
    presence(follower, false, false, true);
    await waitForTakeover(() => expect(follower.readOnly).toBe(false));
    expect(owner.readOnly).toBe(true);
  } finally {
    await f.close();
  }
});

it("keeps the requester read-only while the visible owner has an open verification sheet", async () => {
  const f = fixture();
  try {
    const owner = await f.open();
    presence(owner, false, true);
    const follower = await f.open();
    presence(follower, false, false, true);
    await waitForTakeover(() => expect(f.post).toHaveBeenCalledWith(takeover));
    expect(owner.readOnly).toBe(false);
    expect(follower.readOnly).toBe(true);

    presence(owner, false);
    await waitForTakeover(() => expect(follower.readOnly).toBe(false));
  } finally {
    await f.close();
  }
});

it("keeps the lock when the visible owner reopens a sheet after acknowledging the chat flush", async () => {
  const f = fixture();
  const flushDone = deferred();
  let reopened = false;
  try {
    const owner = await f.open(
      true,
      undefined,
      (message) => {
        if (message.type === "chat-flushed" && message.ok && !reopened) {
          reopened = true;
          // Both messages go through the port with the sheet update behind the ack.
          queueMicrotask(() => presence(owner, false, true));
        }
      },
      (message) => {
        if (message.type === "flush-chat-done") flushDone.resolve();
      },
    );
    const follower = await f.open();
    presence(owner, false);
    presence(follower, false, false, true);
    await flushDone.promise;
    expect(reopened).toBe(true);
    expect(f.released).not.toHaveBeenCalled();
    expect(owner.readOnly).toBe(false);
    expect(follower.readOnly).toBe(true);

    presence(owner, false);
    await waitForTakeover(() => expect(follower.readOnly).toBe(false));
  } finally {
    await f.close();
  }
});

it("publishes a queued owner's checkpoint read failure and releases its lock", async () => {
  const storage = sessionStorage();
  const load = vi.fn(storage.load);
  const f = fixture({ ...storage, load });
  try {
    const owner = await f.open();
    await owner.setMandate(await owner.mandateDraft());
    const kid = owner.deviceKid;
    const failed = await f.open();
    const next = await f.open();
    expect(failed.readOnly && next.readOnly).toBe(true);

    load.mockRejectedValueOnce(new DOMException("I/O fault", "UnknownError"));
    await owner.close();
    // This query waits behind the queued owner's restore.
    await failed.exportRecords();
    expect(failed.notices).toContain("The saved session could not be loaded. Reload to try again.");
    expect(failed.readOnly && failed.halted && failed.stopped).toBe(true);
    expect(failed.ownerGeneration).toBeUndefined();
    await waitForTakeover(() => expect(next.readOnly).toBe(false));
    expect(f.released).toHaveBeenCalledTimes(2);
    expect(next.deviceKid).toBe(kid);
    expect(next.hasMandate).toBe(true);
  } finally {
    await f.close();
  }
});

it.each([
  true,
  false,
])("waits for an in-flight call before yielding (visibility changes: %s)", async (hideOwner) => {
  const storage = sessionStorage();
  const started = deferred();
  const finish = deferred();
  const commit = vi.fn(storage.commit);
  const f = fixture({ ...storage, commit });
  try {
    const owner = await f.open();
    await owner.setMandate(await owner.mandateDraft());
    const follower = await f.open();
    const draft = await owner.mandateDraft({
      kind: "monthly",
      store: "store:stride",
      limit: { minor: 10000, currency: "USD" },
    });
    commit.mockImplementationOnce(async (...args) => {
      started.resolve();
      await finish.promise;
      return storage.commit(...args);
    });
    const update = owner.setMandate(draft);
    await started.promise;

    const posted = deferred();
    f.post.mockImplementationOnce(posted.resolve);
    presence(follower, false, false, true);
    // Observe the first post before the retry timer can post again.
    await posted.promise;
    expect(f.post).toHaveBeenCalledTimes(1);
    expect(follower.readOnly).toBe(true);
    expect(owner.readOnly).toBe(false);
    // The old tab's visibility event can arrive after the new tab's focus request.
    if (hideOwner) presence(owner, true);
    await expect(owner.mandateDraft()).rejects.toThrow(/busy/);
    expect(follower.readOnly).toBe(true);
    expect(commit).toHaveBeenCalledTimes(3);
    expect(f.released).not.toHaveBeenCalled();

    finish.resolve();
    await update;
    await waitForTakeover(() => expect(follower.readOnly).toBe(false));
    expect(follower.meters()).toMatchObject([{ limit: { minor: 10000 } }]);
  } finally {
    finish.resolve();
    await f.close();
  }
});

it("finishes the outgoing tab's chat save before the next owner reads it", async () => {
  const storage = sessionStorage();
  const started = deferred();
  const finish = deferred();
  const saveChat = vi.fn(storage.saveChat);
  const f = fixture({ ...storage, saveChat });
  const owner = f.session();
  let follower: Session | undefined;
  try {
    await owner.engine.ready;
    follower = f.session();
    await follower.engine.ready;
    expect(follower.engine.getState().readOnly).toBe(true);
    owner.engine.updateTab(true, false);
    await owner.engine.exportRecords();
    saveChat.mockImplementationOnce(async (...args) => {
      started.resolve();
      await finish.promise;
      return storage.saveChat?.(...args);
    });
    owner.engine.push(owner.engine.getState().activeChat, {
      type: "text",
      role: "user",
      text: "Save this before switching tabs",
    });
    await started.promise;

    follower.engine.updateTab(false, false, true);
    await follower.engine.exportRecords();
    expect(f.post).toHaveBeenCalledWith(takeover);
    expect(f.released).not.toHaveBeenCalled();

    finish.resolve();
    await owner.engine.flushPersistence();
    await waitForTakeover(() => expect(follower?.engine.getState().readOnly).toBe(false));
    expect(follower.engine.getState().chats[0]?.messages).toContainEqual(
      expect.objectContaining({ text: "Save this before switching tabs" }),
    );
  } finally {
    finish.resolve();
    await follower?.engine.close();
    await owner.engine.close();
    await f.close();
  }
});

it("keeps the visible owner's lock while a Stop write is pending outside the checkpoint queue", async () => {
  const storage = sessionStorage();
  const started = deferred();
  const finish = deferred();
  const f = fixture({
    ...storage,
    async queueStop(...args) {
      started.resolve();
      await finish.promise;
      return storage.queueStop(...args);
    },
  });
  try {
    const owner = await f.open();
    presence(owner, false);
    const follower = await f.open();
    const stop = owner.stop();
    await started.promise;
    try {
      presence(follower, false, false, true);
      await follower.exportRecords();
      expect(f.post).toHaveBeenCalledWith(takeover);
      // This sync point has no checkpoint of its own and waits for any queued handover.
      await owner.exportRecords();
      expect(f.released).not.toHaveBeenCalled();
      expect(owner.readOnly).toBe(false);
      expect(follower.readOnly).toBe(true);
    } finally {
      finish.resolve();
      await stop;
    }
    await waitForTakeover(() => expect(follower.readOnly).toBe(false));
    expect(follower.stopped).toBe(true);
  } finally {
    await f.close();
  }
});

it("keeps the saved chat and Activity when the new owner's chat read fails", async () => {
  const storage = sessionStorage();
  const loadChat = vi.fn(storage.loadChat);
  const failedRead = deferred();
  const f = fixture({ ...storage, loadChat });
  const owner = f.session();
  let follower: Session | undefined;
  try {
    await owner.engine.ready;
    await owner.engine.setup(await owner.engine.draftSetup(), authorize);
    follower = f.session();
    await follower.engine.ready;
    expect(follower.engine.getState()).toMatchObject({ readOnly: true, activity: [] });

    await owner.send("Buy socks");
    const { deviceKid, chats, activity } = owner.engine.getState();
    if (!deviceKid) throw new Error("Expected the saved principal key");
    expect(activity).toContainEqual(expect.objectContaining({ filter: "asked" }));
    const saved = await storage.loadChat?.(deviceKid);
    expect(saved).toMatchObject({ chats, activity });
    loadChat.mockImplementationOnce(async () => {
      failedRead.resolve();
      throw new DOMException("I/O fault", "UnknownError");
    });

    follower.engine.updateTab(false, false, true);
    await failedRead.promise;
    await follower.engine.exportRecords();
    follower.engine.newChat();
    await follower.engine.flushPersistence();
    expect(await storage.loadChat?.(deviceKid)).toEqual(saved);
    expect(follower.engine.getState()).toMatchObject({
      readOnly: true,
      restoreNotice: "Chat could not be loaded. This tab is read-only. Reload to try again.",
    });
  } finally {
    await follower?.engine.close();
    await owner.engine.close();
    await f.close();
  }
});

it("discards the first grant's chat read after another owner saves and yields back", async () => {
  const storage = sessionStorage();
  const loadChat = vi.fn(storage.loadChat);
  const started = deferred();
  const finish = deferred();
  const f = fixture({ ...storage, loadChat });
  const owner = f.session();
  const followerView = vi.fn();
  let follower: Session | undefined;
  try {
    await owner.engine.ready;
    follower = f.session(undefined, (message) => {
      if (message.type === "state" && !message.view.readOnly) followerView();
    });
    await follower.engine.ready;
    expect(owner.engine.getState().readOnly).toBe(false);
    expect(follower.engine.getState().readOnly).toBe(true);
    owner.engine.push(owner.engine.getState().activeChat, {
      type: "text",
      role: "user",
      text: "Saved before the first takeover",
    });
    await owner.engine.flushPersistence();
    loadChat.mockImplementationOnce(async (...args) => {
      const snapshot = await storage.loadChat?.(...args);
      expect(snapshot).toBeDefined();
      started.resolve();
      await finish.promise;
      return snapshot;
    });

    follower.engine.updateTab(false, false, true);
    await started.promise;
    expect(followerView).toHaveBeenCalledOnce();
    await waitForTakeover(() => expect(owner.engine.getState().readOnly).toBe(true));
    owner.engine.updateTab(false, false, true);
    await waitForTakeover(() => expect(owner.engine.getState().readOnly).toBe(false));
    owner.engine.push(owner.engine.getState().activeChat, {
      type: "text",
      role: "user",
      text: "Saved during the second grant",
    });
    await owner.engine.flushPersistence();

    follower.engine.updateTab(false, false, true);
    await waitForTakeover(() => expect(followerView).toHaveBeenCalledTimes(2));
    finish.resolve();
    await waitForTakeover(() => expect(follower?.engine.getState().readOnly).toBe(false));
    follower.engine.newChat();
    await follower.engine.flushPersistence();
    const { deviceKid, activeChat } = follower.engine.getState();
    if (!deviceKid) throw new Error("Expected the saved principal key");
    const saved = await storage.loadChat?.(deviceKid);
    expect(saved?.activeChat).toBe(activeChat);
    expect(saved?.chats.flatMap(({ messages }) => messages)).toContainEqual(
      expect.objectContaining({ text: "Saved during the second grant" }),
    );
  } finally {
    finish.resolve();
    await follower?.engine.close();
    await owner.engine.close();
    await f.close();
  }
});

it("commits the denial to chat when a hidden owner yields after the approval checkpoint", async () => {
  const checkpointed = deferred();
  const finish = deferred();
  const answer = EngineHost.prototype.answerApproval;
  const delay = vi
    .spyOn(EngineHost.prototype, "answerApproval")
    .mockImplementationOnce(async function (this: EngineHost, ...args) {
      const decision = await answer.apply(this, args);
      expect(decision.signedDecision).toBe("deny");
      checkpointed.resolve();
      await finish.promise;
      return decision;
    });
  const f = fixture();
  const owner = f.session();
  const granted = deferred();
  let follower: Session | undefined;
  let denial: Promise<void> | undefined;
  try {
    await owner.engine.ready;
    await owner.engine.setup(await owner.engine.draftSetup(), authorize);
    await owner.send("Buy socks");
    const pending = owner.engine.getState().pending;
    if (!pending) throw new Error("Expected a pending purchase");
    follower = f.session(undefined, (message) => {
      if (message.type === "state" && !message.view.readOnly) granted.resolve();
    });
    await follower.engine.ready;
    owner.engine.updateTab(true, true);
    denial = owner.engine.respond(pending.request.id, { kind: "deny" }, authorize);
    await checkpointed.promise;

    follower.engine.updateTab(false, false, true);
    await waitForTakeover(() => expect(f.post).toHaveBeenCalledWith(takeover));
    // A queue barrier after the takeover request lets the old worker start its flush.
    await owner.engine.exportRecords();
    finish.resolve();
    await denial;
    await granted.promise;
    await waitForTakeover(() => expect(follower?.engine.getState().readOnly).toBe(false));
    const restored = follower.engine.getState();
    expect(restored.pending).toBeUndefined();
    expect(restored.chats.flatMap(({ messages }) => messages)).toContainEqual(
      expect.objectContaining({ type: "approval", requestId: pending.request.id, state: "denied" }),
    );
  } finally {
    finish.resolve();
    await denial;
    delay.mockRestore();
    await follower?.engine.close();
    await owner.engine.close();
    await f.close();
  }
});

it.each([
  [
    "Find shoes",
    expect.objectContaining({
      type: "products",
      items: expect.arrayContaining([expect.objectContaining({ id: "p:roadrunner" })]),
    }),
  ],
  [
    "Find shoes under $1",
    expect.objectContaining({
      type: "text",
      role: "agent",
      text: "I could not find any that fit. Try a higher price.",
    }),
  ],
])("saves the reply to %s when a hidden owner flushes during the completed progress save", async (prompt, reply) => {
  const storage = sessionStorage();
  const started = deferred();
  const finish = deferred();
  const flushRequested = deferred();
  const f = fixture({
    ...storage,
    async saveChat(kid, chat, signal, owner) {
      if (
        chat.chats.some(({ messages }) =>
          messages.some(
            (message) =>
              message.type === "progress" && message.steps.some(({ state }) => state === "done"),
          ),
        )
      ) {
        started.resolve();
        await finish.promise;
      }
      await storage.saveChat?.(kid, chat, signal, owner);
    },
  });
  const owner = f.session(undefined, (message) => {
    if (message.type === "flush-chat") flushRequested.resolve();
  });
  let follower: Session | undefined;
  try {
    await owner.engine.ready;
    await owner.engine.setup(await owner.engine.draftSetup(), authorize);
    follower = f.session();
    await follower.engine.ready;
    owner.engine.updateTab(true, true);
    const turn = owner.send(prompt);
    await started.promise;
    try {
      follower.engine.updateTab(false, false, true);
      await flushRequested.promise;
      expect(f.released).not.toHaveBeenCalled();
    } finally {
      finish.resolve();
      await turn;
    }

    await waitForTakeover(() => expect(follower?.engine.getState().readOnly).toBe(false));
    const { chats, activeChat } = follower.engine.getState();
    expect(chats.find(({ id }) => id === activeChat)?.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "progress",
          title: "Finding products",
          steps: [expect.objectContaining({ state: "done" })],
        }),
        reply,
      ]),
    );
  } finally {
    finish.resolve();
    await follower?.engine.close();
    await owner.engine.close();
    await f.close();
  }
});

it("does not save a New chat click after the outgoing window acknowledges its flush", async () => {
  const storage = sessionStorage();
  let outgoingChat: string | undefined;
  const acknowledged = deferred();
  const allowLateWrite = deferred();
  const saveChat = vi.fn(async (...args: Parameters<NonNullable<typeof storage.saveChat>>) => {
    if (args[1].activeChat === outgoingChat) await allowLateWrite.promise;
    await storage.saveChat?.(...args);
  });
  const f = fixture({ ...storage, saveChat });
  const owner = f.session((message) => {
    if (message.type !== "chat-flushed" || !message.ok) return;
    expect(owner.engine.getState().readOnly).toBe(false);
    owner.engine.newChat();
    outgoingChat = owner.engine.getState().activeChat;
    acknowledged.resolve();
  });
  let follower: Session | undefined;
  try {
    await owner.engine.ready;
    follower = f.session();
    await follower.engine.ready;
    expect(follower.engine.getState().readOnly).toBe(true);
    follower.engine.updateTab(false, false, true);
    await acknowledged.promise;
    await waitForTakeover(() => expect(follower?.engine.getState().readOnly).toBe(false));
    follower.engine.newChat();
    await follower.engine.flushPersistence();
    const { activeChat, deviceKid } = follower.engine.getState();
    if (!deviceKid) throw new Error("Expected the saved principal key");
    allowLateWrite.resolve();
    await owner.engine.flushPersistence();
    expect(await storage.loadChat?.(deviceKid)).toMatchObject({ activeChat });
    expect(saveChat).toHaveBeenCalledOnce();
  } finally {
    allowLateWrite.resolve();
    await f.close();
    await Promise.all([owner.engine.close(), follower?.engine.close()]);
  }
});

it("hands over a hidden owner's live reply that arrives just after the chat flush ack", async () => {
  const f = fixture();
  const sampling = deferred();
  const reply = deferred();
  const acknowledged = deferred();
  const answer = "I have finished checking the catalogue.";
  const owner = f.session((message) => {
    if (message.type === "chat-flushed" && message.ok) {
      reply.resolve();
      acknowledged.resolve();
    }
  });
  let follower: Session | undefined;
  let turn: Promise<void> | undefined;
  try {
    await owner.engine.ready;
    await owner.engine.setup(await owner.engine.draftSetup(), authorize);
    owner.enableLive(async () => {
      sampling.resolve();
      await reply.promise;
      return { text: answer };
    });
    owner.engine.setCore("live");
    turn = owner.send("Check the catalogue");
    await sampling.promise;
    await owner.engine.flushPersistence();
    owner.engine.updateTab(true, true);
    follower = f.session();
    await follower.engine.ready;
    follower.engine.updateTab(false, false, true);
    await acknowledged.promise;
    await turn;
    const message = expect.objectContaining({ type: "text", role: "agent", text: answer });
    expect(owner.engine.getState().chats.flatMap(({ messages }) => messages)).toContainEqual(
      message,
    );

    await waitForTakeover(() => expect(follower?.engine.getState().readOnly).toBe(false));
    expect(follower.engine.getState().chats.flatMap(({ messages }) => messages)).toContainEqual(
      message,
    );
  } finally {
    reply.resolve();
    await turn;
    await follower?.engine.close();
    await owner.engine.close();
    await f.close();
  }
});

it("hands over a hidden owner's saved prompt while its live sample is stalled", async () => {
  const f = fixture();
  const sampling = deferred();
  const reply = deferred();
  const prompt = "Check the catalogue while I switch tabs";
  const answer = "This reply arrived after the handover.";
  const owner = f.session();
  let follower: Session | undefined;
  let turn: Promise<void> | undefined;
  try {
    await owner.engine.ready;
    await owner.engine.setup(await owner.engine.draftSetup(), authorize);
    owner.enableLive(async () => {
      sampling.resolve();
      await reply.promise;
      return { text: answer };
    });
    owner.engine.setCore("live");
    const signal = owner.engine.signal;
    turn = owner.send(prompt);
    await sampling.promise;
    await owner.engine.flushPersistence();

    owner.engine.updateTab(true, true);
    follower = f.session();
    await follower.engine.ready;
    follower.engine.updateTab(false, false, true);
    await waitForTakeover(() => expect(follower?.engine.getState().readOnly).toBe(false));
    await turn;
    expect(signal.aborted).toBe(true);
    expect(owner.engine.getState()).toMatchObject({ readOnly: true, working: false });
    expect(follower.engine.getState().chats[0]?.messages).toContainEqual(
      expect.objectContaining({ type: "text", role: "user", text: prompt }),
    );

    reply.resolve();
    await new Promise<void>((resolve) => setImmediate(resolve));
    await owner.engine.flushPersistence();
    expect(owner.engine.getState().chats[0]?.messages).not.toContainEqual(
      expect.objectContaining({ type: "text", role: "agent", text: answer }),
    );
  } finally {
    reply.resolve();
    await turn;
    await follower?.engine.close();
    await owner.engine.close();
    await f.close();
  }
});

it("re-requests the lock when the outgoing owner focuses before release", async () => {
  const f = fixture();
  let refocused = false;
  try {
    const owner = await f.open(true, undefined, (message) => {
      if (message.type === "chat-confirmed" && message.status === "ready" && !refocused) {
        refocused = true;
        // Queue the focus before the confirmation reaches the still-owning worker.
        presence(owner, false, false, true);
      }
    });
    presence(owner, true);
    const requester = await f.open();
    presence(requester, false, true, true);
    await waitForTakeover(() => expect(requester.readOnly).toBe(false));
    expect(refocused).toBe(true);
    expect(f.released).toHaveBeenCalledTimes(1);
    expect(owner.readOnly).toBe(true);

    presence(requester, true);
    await waitForTakeover(() => expect(owner.readOnly).toBe(false));
    expect(requester.readOnly).toBe(true);
    expect(f.released).toHaveBeenCalledTimes(2);
  } finally {
    await f.close();
  }
});

it("keeps the lock when a requester closes before the visible owner can yield", async () => {
  const f = fixture();
  try {
    const owner = await f.open();
    presence(owner, false, true);
    const follower = await f.open();
    presence(follower, false, false, true);
    await follower.exportRecords();
    expect(f.post).toHaveBeenCalledWith(takeover);
    await follower.close();
    presence(owner, true);
    await owner.exportRecords();
    expect(owner.readOnly).toBe(false);
    expect(f.released).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it("keeps asking when another waiting tab gets the lock first", async () => {
  const f = fixture();
  try {
    const owner = await f.open();
    const background = await f.open();
    presence(background, true);
    const focused = await f.open();
    presence(focused, false, false, true);

    await waitForTakeover(() => expect(f.released).toHaveBeenCalledTimes(2));
    await focused.exportRecords();
    expect(focused.readOnly).toBe(false);
    expect(owner.readOnly).toBe(true);
    expect(background.readOnly).toBe(true);
    expect(f.released).toHaveBeenCalledTimes(2);
  } finally {
    await f.close();
  }
});

it.each([
  "rejected",
  "unanswered",
])("keeps the lock and lets Stop proceed when a chat flush is %s", async (failure) => {
  const f = fixture();
  const started = deferred();
  const finish = deferred();
  try {
    const owner = await f.open();
    owner.beforeTabHandover(async () => {
      started.resolve();
      if (failure === "rejected") throw new Error("I/O fault");
      await finish.promise;
    });
    const follower = await f.open();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    presence(follower, false, false, true);
    await started.promise;
    await vi.advanceTimersByTimeAsync(CHAT_SAVE_TIMEOUT_MS);
    vi.useRealTimers();
    await waitForTakeover(() =>
      expect(owner.notices).toContain("The outgoing tab could not save its chat."),
    );
    expect(follower.readOnly).toBe(true);
    await owner.stop();
    expect(owner.stopped).toBe(true);
  } finally {
    finish.resolve();
    await f.close();
  }
});

it("clears working after Start over aborts a turn and cannot acquire the other mode lock", async () => {
  const f = fixture();
  const owner = f.session();
  const started = deferred();
  const finish = deferred();
  try {
    await owner.engine.ready;
    await owner.engine.setup(await owner.engine.draftSetup(), async (_bytes, _kind, challenge) => ({
      status: "verified",
      challenge,
    }));
    await f.open(false, sessionStorage());
    owner.enableLive(async () => {
      started.resolve();
      await finish.promise;
      return { text: "Done" };
    });
    owner.engine.setCore("live");
    const turn = owner.send("Buy socks");
    await started.promise;
    expect(owner.engine.getState().working).toBe(true);
    await owner.engine.startOver();
    await turn;
    expect(owner.engine.getState()).toMatchObject({
      working: false,
      resetting: false,
      readOnly: false,
      storageNotice: "Close Errand in the other mode to start over.",
    });
  } finally {
    finish.resolve();
    await owner.engine.close();
    await f.close();
  }
});

it("only deletes the other mode's session after acquiring that mode's lock", async () => {
  const demo = sessionStorage();
  const standard = sessionStorage();
  const clear = vi.fn(demo.clear);
  const clearOtherMode = vi.fn(async () => {
    await standard.clear(undefined, undefined, await standard.acquireOwnership());
  });
  const f = fixture({ ...demo, clear, clearOtherMode });
  try {
    const demoTab = await f.open();
    const standardTab = await f.open(false, standard);
    const otherKid = standardTab.deviceKid;
    expect(standardTab.readOnly).toBe(false);
    await expect(demoTab.startOver(true)).rejects.toThrow("Close Errand in the other mode");
    expect(clear).not.toHaveBeenCalled();
    expect(clearOtherMode).not.toHaveBeenCalled();
    expect((await standard.load()).principalKid).toBe(otherKid);
    await standardTab.close();
    await demoTab.startOver(true);
    expect(clear).toHaveBeenCalledOnce();
    expect(clearOtherMode).toHaveBeenCalledOnce();
    expect((await standard.load()).snapshot).toBeUndefined();
  } finally {
    await f.close();
  }
});
