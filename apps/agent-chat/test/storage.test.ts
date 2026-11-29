// AUTHORED-BY Codex GPT-6.2 Sol
import { createDeviceKey, signRecord } from "@jeswr/agent-consent";
import { describe, expect, it, vi } from "vitest";
import { Session } from "../src/engine/session.js";
import {
  browserPeers,
  GenerationConflict,
  indexedDbStorage,
  restoreSnapshot,
  type Snapshot,
} from "../src/engine/storage.js";

const at = "2026-11-13T12:00:00.000Z";

async function fixture(): Promise<Snapshot> {
  return {
    version: 1,
    key: await createDeviceKey(),
    chats: [{ id: "chat-1", title: "New chat", messages: [] }],
    activeChat: "chat-1",
    activity: [],
    ruleRecords: [],
    consumedApprovals: [],
    revokedRules: [],
    retiredRules: [],
    ledger: [],
    declined: [],
    stopped: false,
    seq: 1,
    ordinal: 20418,
  };
}

describe("stored snapshot admission", () => {
  it.each([
    { version: 2 },
    { seq: -1 },
    { activeChat: "missing" },
    { chats: [{ id: "chat-1", title: "Chat", messages: [{ id: "m-1", at, type: "products" }] }] },
    {
      ledger: [
        { id: "order", merchant: "store:stride", amount: { minor: -1, currency: "USD" }, at },
      ],
    },
  ])("discards the whole snapshot for %j", async (patch) => {
    expect(await restoreSnapshot({ ...(await fixture()), ...patch })).toBeUndefined();
  });

  it("drops a tampered spending rule and invalid activity proof, keeping good signed records", async () => {
    const base = await fixture();
    const good = await signRecord(base.key, {
      type: "spending-rule",
      issuedAt: at,
      rule: {
        id: "rule",
        kind: "allowance",
        limit: { minor: 2500, currency: "USD" },
        scope: { kind: "any" },
        createdAt: at,
      },
    });
    const tampered = `${good.slice(0, good.lastIndexOf(".") + 1)}invalid-signature`;
    const result = await restoreSnapshot({
      ...base,
      ruleRecords: [tampered, good],
      activity: [
        {
          id: "rec",
          at,
          outcome: "go",
          filter: "asked",
          summary: "Limit",
          checks: [],
          consentJws: tampered,
        },
      ],
    });
    expect(result?.discardedRecords).toBe(true);
    expect(result?.snapshot.ruleRecords).toEqual([good]);
    expect(result?.snapshot.activity).toEqual([]);
    expect(result?.snapshot.key.privateKey.extractable).toBe(false);
  });

  it("discards a key that cannot sign for the pinned public key", async () => {
    const base = await fixture();
    const other = await createDeviceKey();
    expect(
      await restoreSnapshot({ ...base, key: { ...base.key, privateKey: other.privateKey } }),
    ).toBeUndefined();
  });
});

it("works in memory if IndexedDB throws on open", async () => {
  const open = vi.fn(() => {
    throw new DOMException("Denied", "SecurityError");
  });
  const session = new Session({ pace: 0, storage: indexedDbStorage(false, { open }) });
  await session.engine.ready;
  await session.send("help");
  expect(session.engine.getState().storageNotice).toBe("This session will not be kept.");
  expect(session.engine.getState().chats[0]?.messages.length).toBeGreaterThan(1);
  expect(open).toHaveBeenCalledTimes(1);
});

it("commits a single structured-cloned value per mode and awaits transaction completion", async () => {
  const databases = new Map<string, Map<IDBValidKey, unknown>>();
  const close = vi.fn();
  let versionChange: (() => void) | undefined;
  let failWrite = false;
  const createObjectStore = vi.fn();
  const open = vi.fn((name: string) => {
    const values = databases.get(name) ?? new Map<IDBValidKey, unknown>();
    const request = {
      result: {
        createObjectStore,
        close,
        set onversionchange(callback: () => void) {
          versionChange = callback;
        },
        transaction: (name: string, mode: IDBTransactionMode, options?: IDBTransactionOptions) => {
          expect(name).toBe("session");
          if (mode === "readwrite") expect(options).toEqual({ durability: "strict" });
          let aborted = false;
          let write: (() => void) | undefined;
          const tx = {
            error: new Error("write aborted"),
            oncomplete: () => {},
            onabort: () => {},
            abort: () => {
              aborted = true;
              tx.onabort();
            },
          };
          return Object.assign(tx, {
            objectStore: () => ({
              get: (key: IDBValidKey) => {
                const read = { result: undefined as unknown, onsuccess: () => {} };
                queueMicrotask(() => {
                  read.result = structuredClone(values.get(key));
                  read.onsuccess();
                  if (aborted) return;
                  if (write && failWrite) tx.abort();
                  else {
                    write?.();
                    tx.oncomplete();
                  }
                });
                return read;
              },
              put: (value: unknown, key: IDBValidKey) => {
                expect(mode).toBe("readwrite");
                write = () => values.set(key, structuredClone(value));
                return {};
              },
            }),
          });
        },
      },
      onupgradeneeded: () => {},
      onsuccess: () => {},
    };
    queueMicrotask(() => {
      if (!databases.has(name)) request.onupgradeneeded();
      databases.set(name, values);
      request.onsuccess();
    });
    return request as unknown as IDBOpenDBRequest;
  });
  const initial = await fixture();
  const demo = indexedDbStorage(true, { open });
  const standard = indexedDbStorage(false, { open });
  // A raw snapshot from before the generation envelope is read as generation zero.
  databases.set("errand-simulated", new Map([["current", initial]]));
  expect((await demo.load()).generation).toBe(0);
  await expect(demo.save(initial, 0)).resolves.toBe(1);
  expect(await standard.load()).toEqual({ generation: 0, snapshot: undefined });
  versionChange?.();
  expect(close).toHaveBeenCalledOnce();
  expect((await standard.load()).snapshot).toBeUndefined();
  expect(createObjectStore.mock.calls).toEqual([["session"]]);
  const loaded = await restoreSnapshot((await demo.load()).snapshot);
  expect(loaded?.snapshot.key.kid).toBe(initial.key.kid);
  expect(loaded?.snapshot.key.privateKey.extractable).toBe(false);

  await expect(demo.save(initial, 0)).rejects.toBeInstanceOf(GenerationConflict);
  failWrite = true;
  await expect(demo.save({ ...initial, stopped: true }, 1)).rejects.toThrow("write aborted");
  expect(await demo.load()).toMatchObject({ generation: 1, snapshot: { stopped: false } });
  failWrite = false;
  await standard.save(initial, 0);
  await demo.clear(1);
  await demo.clearOtherMode?.();
  expect(await demo.load()).toEqual({ generation: 2, stopped: false, snapshot: undefined });
  expect(await standard.load()).toEqual({ generation: 2, stopped: false, snapshot: undefined });
  await expect(standard.save(initial, 1)).rejects.toBeInstanceOf(GenerationConflict);
  await standard.clear(2, true);
  expect(await standard.load()).toEqual({ generation: 3, stopped: true, snapshot: undefined });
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
  await expect(indexedDbStorage(false, { open }).load()).rejects.toThrow(/open failed|blocked/);
});

it("uses the generation fallback when the browser offers no Web Locks", async () => {
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("BroadcastChannel", undefined);
  try {
    const peers = browserPeers(false);
    await expect(peers.acquire()).resolves.toBe(true);
    peers.listen(vi.fn());
    expect(() => peers.publish("reset")).not.toThrow();
  } finally {
    vi.unstubAllGlobals();
  }
});
