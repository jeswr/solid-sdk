// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
import { expect, it, vi } from "vitest";
import { EngineHost } from "../src/engine/host/host.js";
import { Session } from "../src/engine/session.js";
import {
  type EngineStorage,
  GenerationConflict,
  indexedDbEngineStorage,
  type PeerEvent,
  type SessionPeers,
} from "../src/engine/storage.js";
import { sessionStorage } from "./helpers/session-storage.js";
import { idbKeyRange, stagedIndexedDb } from "./helpers/staged-indexed-db.js";
import { waitForTakeover } from "./helpers/takeover.js";

const STOP_ERROR = "Stop could not be saved. Please try again.";

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function fixture(store: EngineStorage = sessionStorage()) {
  const queueStop = vi.fn(store.queueStop);
  const loadControl = vi.fn(store.loadControl);
  const load = vi.fn(store.load);
  const storage = {
    ...store,
    load,
    loadControl,
    queueStop,
    clear: vi.fn(store.clear),
    clearOtherMode: vi.fn(store.clearOtherMode),
  };
  const listeners = new Set<(event: PeerEvent) => void>();
  let handover: (() => void) | undefined;
  function options(owner: boolean) {
    let listener: ((event: PeerEvent) => void) | undefined;
    const peers: SessionPeers = {
      acquire: async (onHandover) => {
        if (!owner) handover = onHandover;
        return owner;
      },
      listen: (receive) => {
        listener = receive;
        listeners.add(receive);
      },
      publish: (event) => {
        for (const other of listeners) if (other !== listener) other(event);
      },
      close: () => {
        if (listener) listeners.delete(listener);
      },
    };
    return { commit: "stop-write-retry", demoMode: true, storage, peers };
  }
  return {
    storage,
    options,
    open: (owner: boolean) => new Session(options(owner)),
    grantLock: () => handover?.(),
  };
}

const authorize = async (_bytes: Uint8Array, _kind: string, challenge: string) =>
  ({ status: "verified", challenge }) as const;

it("clears working when the owner's Stop write fails after aborting a turn", async () => {
  const f = fixture();
  const owner = f.open(true);
  const sampling = deferred();
  const finish = deferred();
  try {
    await owner.engine.ready;
    await owner.engine.setup(await owner.engine.draftSetup(), authorize);
    owner.enableLive(async () => {
      sampling.resolve();
      await finish.promise;
      return { text: "Done" };
    });
    owner.engine.setCore("live");
    const turn = owner.send("Buy socks");
    await sampling.promise;
    expect(owner.engine.getState()).toMatchObject({ working: true, readOnly: false });
    f.storage.queueStop.mockRejectedValueOnce(new DOMException("I/O fault", "UnknownError"));

    await owner.engine.stop();
    await turn;
    expect(f.storage.queueStop).toHaveBeenCalledOnce();
    expect(owner.engine.getState()).toMatchObject({
      working: false,
      stopped: false,
      readOnly: false,
      storageNotice: "I/O fault",
    });
  } finally {
    finish.resolve();
    await owner.engine.close();
  }
});

it("keeps a paid order's chat, Activity and signed records when all Stop writes fail", async () => {
  const firstWrite = deferred();
  const abortStop = vi.fn();
  const db = stagedIndexedDb<{ stops?: readonly string[] }>({
    beforeFinish(writes) {
      if (!writes.get("engine-control")?.stops?.length) return;
      abortStop();
      firstWrite.resolve();
      return false;
    },
  });
  vi.stubGlobal("IDBKeyRange", idbKeyRange);
  const f = fixture(indexedDbEngineStorage(true, db));
  const owner = f.open(true);
  let reader: Session | undefined;
  let reloaded: Session | undefined;
  try {
    await owner.engine.ready;
    await owner.engine.setup(await owner.engine.draftSetup(), authorize);
    await owner.send("Buy socks");
    const request = owner.engine.getState().pending?.request;
    if (!request) throw new Error("Expected a purchase approval");
    await owner.engine.respond(request.id, { kind: "approve" }, authorize);
    const before = owner.engine.getState();
    expect(before.chats[0]?.messages).toContainEqual(expect.objectContaining({ type: "receipt" }));
    expect(before.activity).toContainEqual(expect.objectContaining({ filter: "purchases" }));
    const records = await owner.engine.exportRecords();
    expect(records?.records.length).toBeGreaterThanOrEqual(3);
    const checkpoint = await f.storage.load();
    const { deviceKid } = before;
    const { loadChat } = f.storage;
    if (!deviceKid || !loadChat) throw new Error("Expected chat storage for the device");
    const savedChat = await loadChat(deviceKid);
    expect(savedChat).toMatchObject({ chats: before.chats, activity: before.activity });

    reader = f.open(false);
    await reader.engine.ready;
    expect(reader.engine.getState().readOnly).toBe(true);
    f.storage.loadControl.mockClear();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const stop = reader.engine.stop();
      await firstWrite.promise;
      let attempts = 1;
      for (const delay of [25, 50, 100]) {
        await vi.advanceTimersByTimeAsync(delay - 1);
        expect(f.storage.queueStop).toHaveBeenCalledTimes(attempts);
        await vi.advanceTimersByTimeAsync(1);
        expect(f.storage.queueStop).toHaveBeenCalledTimes(++attempts);
        expect(abortStop).toHaveBeenCalledTimes(attempts);
      }
      await stop;
    } finally {
      vi.useRealTimers();
    }

    expect(reader.engine.getState()).toMatchObject({
      stopped: false,
      readOnly: true,
      storageNotice: STOP_ERROR,
    });
    expect(f.storage.queueStop).toHaveBeenCalledTimes(4);
    expect(f.storage.loadControl).toHaveBeenCalledOnce();
    expect(new Set(f.storage.queueStop.mock.calls.map(([jws]) => jws)).size).toBe(1);
    expect(f.storage.clear).not.toHaveBeenCalled();
    expect(f.storage.clearOtherMode).not.toHaveBeenCalled();
    expect(await f.storage.load()).toEqual(checkpoint);
    expect(await loadChat(deviceKid)).toStrictEqual(savedChat);

    await owner.engine.close();
    reloaded = f.open(true);
    await reloaded.engine.ready;
    // A verified reload derives the approved card's caption from the settled order.
    const chats = before.chats.map((chat) => ({
      ...chat,
      messages: chat.messages.map((message) => {
        if (message.type !== "approval" || message.requestId !== request.id) return message;
        const { savedHistory: _saved, ...approval } = message;
        return { ...approval, summary: "Bought Trail socks at Stride & Co" };
      }),
    }));
    expect(reloaded.engine.getState()).toMatchObject({
      deviceKid,
      readOnly: false,
      stopped: false,
      activity: before.activity,
    });
    expect(reloaded.engine.getState().chats).toStrictEqual(chats);
    expect(await reloaded.engine.exportRecords()).toEqual(records);
  } finally {
    await reader?.engine.close();
    await reloaded?.engine.close();
    await owner.engine.close();
    vi.unstubAllGlobals();
  }
});

it("backs off and reports Stop failure after four checkpoint generation conflicts", async () => {
  const store = sessionStorage();
  const f = fixture(store);
  const owner = await EngineHost.open(f.options(true));
  const reader = f.open(false);
  const conflicts: GenerationConflict[] = [];
  const timers = vi.spyOn(globalThis, "setTimeout");
  try {
    await owner.setMandate(owner.mandateDraft(), authorize);
    await reader.engine.ready;
    expect(reader.engine.getState().readOnly).toBe(true);
    const { generation: firstGeneration } = await store.loadControl();
    timers.mockClear();
    f.storage.queueStop.mockImplementation(async (instruction, generation) => {
      // A real owner checkpoint advances the revision between the reader's read and write.
      if (conflicts.length < 5) await owner.recordInstruction("Save an owner checkpoint");
      try {
        return await store.queueStop(instruction, generation);
      } catch (error) {
        if (error instanceof GenerationConflict) conflicts.push(error);
        throw error;
      }
    });
    await reader.engine.stop();
    expect(f.storage.queueStop).toHaveBeenCalledTimes(4);
    expect(conflicts).toHaveLength(4);
    expect(timers.mock.calls.map(([, delay]) => delay)).toEqual([25, 50, 100]);
    const writes = f.storage.queueStop.mock.calls;
    expect(new Set(writes.map(([signature]) => signature)).size).toBe(4);
    expect(writes.map(([, generation]) => generation)).toEqual(
      [0, 1, 2, 3].map((offset) => firstGeneration + offset),
    );
    expect(reader.engine.getState()).toMatchObject({ stopped: false, storageNotice: STOP_ERROR });
    expect((await store.loadControl()).stops).toEqual([]);
  } finally {
    timers.mockRestore();
    await reader.engine.close();
    await owner.close();
  }
});

it("retries Stop while a newly granted writer is still restoring and read-only", async () => {
  const f = fixture();
  const owner = f.open(true);
  const reader = f.open(false);
  const restoreStarted = deferred();
  const finishRestore = deferred();
  const stopWritten = deferred();
  const load = f.storage.load.getMockImplementation();
  const writeStop = f.storage.queueStop.getMockImplementation();
  if (!load || !writeStop) throw new Error("Expected the storage implementations");
  try {
    await Promise.all([owner.engine.ready, reader.engine.ready]);
    await owner.engine.close();
    f.storage.load.mockImplementationOnce(async () => {
      restoreStarted.resolve();
      await finishRestore.promise;
      return load();
    });
    f.grantLock();
    await restoreStarted.promise;
    expect(reader.engine.getState().readOnly).toBe(true);
    f.storage.queueStop
      .mockRejectedValueOnce(new DOMException("I/O fault", "UnknownError"))
      .mockImplementationOnce(async (...args) => {
        const generation = await writeStop(...args);
        stopWritten.resolve();
        return generation;
      });

    const stop = reader.engine.stop();
    try {
      await expect(
        Promise.race([stopWritten.promise.then(() => "written"), stop.then(() => "returned")]),
      ).resolves.toBe("written");
      expect(reader.engine.getState().readOnly).toBe(true);
    } finally {
      finishRestore.resolve();
      await stop;
    }
    expect(f.storage.queueStop).toHaveBeenCalledTimes(2);
    expect(reader.engine.getState()).toMatchObject({ stopped: true, storageNotice: "" });
    expect(f.storage.clear).not.toHaveBeenCalled();
  } finally {
    finishRestore.resolve();
    await reader.engine.close();
    await owner.engine.close();
  }
});

it("applies a Stop from the read-only tab once a retry can write it", async () => {
  const f = fixture();
  const owner = f.open(true);
  const reader = f.open(false);
  try {
    await Promise.all([owner.engine.ready, reader.engine.ready]);
    f.storage.queueStop
      .mockRejectedValueOnce(new DOMException("I/O fault", "UnknownError"))
      .mockRejectedValueOnce(new DOMException("I/O fault", "UnknownError"));

    await reader.engine.stop();
    // The owner learns of the Stop through a peer message and a storage refresh; allow for a loaded runner.
    await vi.waitFor(() => expect(owner.engine.getState().stopped).toBe(true), { timeout: 15_000 });
    expect(reader.engine.getState()).toMatchObject({ stopped: true, storageNotice: "" });
    expect(f.storage.queueStop).toHaveBeenCalledTimes(3);
    expect(f.storage.clear).not.toHaveBeenCalled();
    expect((await owner.engine.exportRecords())?.records).toHaveLength(1);
  } finally {
    await reader.engine.close();
    await owner.engine.close();
  }
});

it("restores a resumed session after the waiting tab misses a Stop control read", async () => {
  const f = fixture();
  const owner = await EngineHost.open(f.options(true));
  const loadControl = vi.fn(() => f.storage.loadControl());
  let reader: EngineHost | undefined;
  try {
    await owner.setMandate(owner.mandateDraft(), authorize);
    reader = await EngineHost.open({ ...f.options(false), storage: { ...f.storage, loadControl } });
    expect(reader.readOnly).toBe(true);
    loadControl.mockClear();
    loadControl.mockRejectedValueOnce(new DOMException("Control read failed", "UnknownError"));

    await owner.stop();
    expect(owner.stopped).toBe(true);
    await reader.exportRecords();
    expect(loadControl).toHaveBeenCalledOnce();

    await owner.resume(authorize);
    expect(owner.stopped).toBe(false);
    const records = await owner.exportRecords();
    expect(records?.records).toHaveLength(4);
    const { deviceKid } = owner;
    await owner.close();
    f.grantLock();
    await waitForTakeover(() => expect(reader?.readOnly).toBe(false));
    expect(reader.deviceKid).toBe(deviceKid);
    expect(reader.halted).toBe(false);
    expect(reader.stopped).toBe(false);
    expect(reader.hasMandate).toBe(true);
    expect(await reader.exportRecords()).toEqual(records);

    await reader.stop();
    expect(reader.stopped).toBe(true);
    expect(reader.halted).toBe(false);
    expect((await f.storage.loadControl()).stopped).toBe(true);
  } finally {
    await reader?.close();
    await owner.close();
  }
});

it("rejects both forms of session deletion when called directly on a read-only host", async () => {
  const f = fixture();
  const owner = await EngineHost.open(f.options(true));
  const reader = await EngineHost.open(f.options(false));
  try {
    expect(reader.readOnly).toBe(true);
    await expect(reader.startOver(true)).rejects.toThrow(/another tab/);
    await expect(reader.startOver()).rejects.toThrow(/another tab/);
    expect(f.storage.clear).not.toHaveBeenCalled();
    expect(f.storage.clearOtherMode).not.toHaveBeenCalled();
  } finally {
    await reader.close();
    await owner.close();
  }
});
