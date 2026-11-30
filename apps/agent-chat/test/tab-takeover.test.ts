// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
import { afterEach, expect, it, vi } from "vitest";
import { EngineHost } from "../src/engine/host/host.js";
import { Session } from "../src/engine/session.js";
import { WorkerHost } from "../src/engine/worker/proxy.js";
import { sessionStorage } from "./helpers/session-storage.js";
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
  const open = async (demoMode = true, modeStorage = storage) => {
    const options = { commit: "tab-takeover", demoMode };
    const endpoint = channelWorker((request) =>
      EngineHost.open({ ...request, storage: modeStorage }),
    );
    const tab = await WorkerHost.open(endpoint, options);
    tabs.push(tab);
    return tab;
  };
  return {
    ...tabBrowser,
    open,
    session: () => new Session({ storage, demoMode: true, openHost: () => open() }),
    close: async () => {
      await Promise.all(tabs.map((tab) => tab.close()));
    },
  };
}

const presence = (tab: WorkerHost, hidden: boolean, verificationOpen = false, takeOver = false) =>
  tab.updateTab(hidden, verificationOpen, takeOver);

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

afterEach(() => vi.unstubAllGlobals());

it("returns the lock to a reloaded active tab after its waiting peer acquired it", async () => {
  const f = fixture();
  try {
    const original = await f.open();
    await original.setMandate(await original.mandateDraft());
    const kid = original.deviceKid;
    const waiting = await f.open();
    expect(waiting.readOnly).toBe(true);
    presence(waiting, true);
    await original.close();
    await vi.waitFor(() => expect(waiting.readOnly).toBe(false));

    const reloaded = await f.open();
    presence(reloaded, false, false, true);
    await vi.waitFor(() => expect(reloaded.readOnly).toBe(false));
    expect(waiting.readOnly).toBe(true);
    expect(reloaded.deviceKid).toBe(kid);
    expect(reloaded.hasMandate).toBe(true);
  } finally {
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
    await vi.waitFor(() => expect(follower.readOnly).toBe(false));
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
    await vi.waitFor(() =>
      expect(f.post).toHaveBeenCalledWith({ demoMode: true, event: "takeover" }),
    );
    expect(owner.readOnly).toBe(false);
    expect(follower.readOnly).toBe(true);

    presence(owner, false);
    await owner.exportRecords();
    presence(follower, false, false, true);
    await vi.waitFor(() => expect(follower.readOnly).toBe(false));
  } finally {
    await f.close();
  }
});

it("keeps a visible owner during a pending call and waits for its checkpoint once hidden", async () => {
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

    presence(follower, false, false, true);
    await vi.waitFor(() => expect(f.post).toHaveBeenCalledTimes(1));
    expect(follower.readOnly).toBe(true);
    expect(owner.readOnly).toBe(false);
    // The old tab's visibility event can arrive after the new tab's focus request.
    presence(owner, true);
    await expect(owner.mandateDraft()).rejects.toThrow(/busy/);
    expect(follower.readOnly).toBe(true);
    expect(commit).toHaveBeenCalledTimes(3);
    expect(f.released).not.toHaveBeenCalled();

    finish.resolve();
    await update;
    await vi.waitFor(() => expect(follower.readOnly).toBe(false));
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
    expect(f.post).toHaveBeenCalledWith({ demoMode: true, event: "takeover" });
    expect(f.released).not.toHaveBeenCalled();

    finish.resolve();
    await owner.engine.flushPersistence();
    await vi.waitFor(() => expect(follower?.engine.getState().readOnly).toBe(false));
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

it("only deletes the other mode's session after acquiring that mode's lock", async () => {
  const demo = sessionStorage();
  const standard = sessionStorage();
  const clear = vi.fn(demo.clear);
  const clearOtherMode = vi.fn(async () => {
    await standard.clear();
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
