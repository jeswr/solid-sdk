// AUTHORED-BY Codex GPT-6.2 Sol
import { expect, it, vi } from "vitest";
import { Session } from "../src/engine/session.js";
import { browserPeers, indexedDbEngineStorage } from "../src/engine/storage.js";
import { waitForTakeover } from "./helpers/takeover.js";

it("works in memory if IndexedDB throws on open", async () => {
  const open = vi.fn(() => {
    throw new DOMException("Denied", "SecurityError");
  });
  const { engine } = new Session({ storage: indexedDbEngineStorage(false, { open }) });
  await engine.ready;
  expect(engine.getState().storageNotice).toBe("This session will not be kept.");
  await engine.setup(await engine.draftSetup(), async (_bytes, _kind, challenge) => ({
    status: "verified",
    challenge,
  }));
  expect(open).toHaveBeenCalledTimes(1);
});

it.each([
  "onerror",
  "onblocked",
])("reports an asynchronous IndexedDB open failure (%s)", async (event) => {
  const request: Record<string, unknown> = { error: new Error("open failed") };
  const open = () => {
    queueMicrotask(() => (request[event] as () => void)());
    return request as unknown as IDBOpenDBRequest;
  };
  await expect(indexedDbEngineStorage(false, { open }).load()).rejects.toThrow(
    /open failed|blocked/,
  );
});

it("stays read-only when the browser offers no Web Locks", async () => {
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("BroadcastChannel", undefined);
  try {
    const peers = browserPeers(false);
    await expect(peers.acquire()).resolves.toBe(false);
    peers.listen(vi.fn());
    expect(() => peers.publish("reset")).not.toThrow();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("queues the next writer and forwards only control messages for the current mode", async () => {
  const runQueued: (() => void)[] = [];
  const request = vi.fn(
    async (
      name: string,
      options: { ifAvailable?: boolean; signal?: AbortSignal },
      callback: (lock: { name: string } | null) => void | Promise<void>,
    ) => {
      if (options.ifAvailable) return callback(null);
      await new Promise<void>((resolve) => runQueued.push(resolve));
      if (!options.signal?.aborted) await callback({ name });
    },
  );
  const messages: { data: unknown }[] = [];
  let channel: Channel | undefined;
  class Channel extends EventTarget {
    constructor() {
      super();
      channel = this;
    }
    postMessage(data: unknown) {
      messages.push({ data });
    }
    close() {}
  }
  vi.stubGlobal("navigator", { locks: { request } });
  vi.stubGlobal("BroadcastChannel", Channel);
  try {
    const peers = browserPeers(true);
    expect(channel).toBeInstanceOf(Channel);
    const handover = vi.fn();
    expect(await peers.acquire(handover)).toBe(false);
    expect(request).toHaveBeenCalledTimes(2);
    const receive = vi.fn();
    peers.listen(receive);
    for (const data of [
      { demoMode: false, event: "stop" },
      { demoMode: true, event: "unknown" },
      { demoMode: true, event: "stop" },
    ])
      channel?.dispatchEvent(new MessageEvent("message", { data }));
    expect(receive).toHaveBeenCalledExactlyOnceWith("stop");
    peers.publish("reset", true);
    expect(messages[0]).toMatchObject({ data: { demoMode: false, event: "reset" } });
    runQueued[0]?.();
    await waitForTakeover(() => expect(handover).toHaveBeenCalledOnce());
    peers.close?.();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("holds and releases an immediately acquired Web Lock", async () => {
  let held: Promise<unknown> | undefined;
  const request = vi.fn(
    async (
      name: string,
      _options: object,
      callback: (lock: { name: string }) => Promise<unknown>,
    ) => {
      held = callback({ name });
      return held;
    },
  );
  vi.stubGlobal("navigator", { locks: { request } });
  vi.stubGlobal("BroadcastChannel", undefined);
  try {
    const peers = browserPeers(false);
    expect(await peers.acquire()).toBe(true);
    expect(held).toBeInstanceOf(Promise);
    peers.close?.();
    await held;
  } finally {
    vi.unstubAllGlobals();
  }
});
