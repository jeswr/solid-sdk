// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
import { expect, it, vi } from "vitest";
import { EngineHost } from "../src/engine/host/host.js";
import { Session } from "../src/engine/session.js";
import type { PeerEvent, SessionPeers } from "../src/engine/storage.js";
import { sessionStorage } from "./helpers/session-storage.js";

const STOP_ERROR = "Stop could not be saved. Please try again.";

function fixture() {
  const store = sessionStorage();
  const queueStop = vi.fn(store.queueStop);
  const loadControl = vi.fn(store.loadControl);
  const storage = {
    ...store,
    loadControl,
    queueStop,
    clear: vi.fn(store.clear),
    clearOtherMode: vi.fn(store.clearOtherMode),
  };
  const listeners = new Set<(event: PeerEvent) => void>();
  function options(owner: boolean) {
    let listener: ((event: PeerEvent) => void) | undefined;
    const peers: SessionPeers = {
      acquire: async () => owner,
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
  return { storage, options, open: (owner: boolean) => new Session(options(owner)) };
}

const authorize = async (_bytes: Uint8Array, _kind: string, challenge: string) =>
  ({ status: "verified", challenge }) as const;

it("keeps a paid order's chat, Activity and signed records when all Stop writes fail", async () => {
  const f = fixture();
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

    reader = f.open(false);
    await reader.engine.ready;
    expect(reader.engine.getState().readOnly).toBe(true);
    f.storage.queueStop.mockRejectedValue(new DOMException("I/O fault", "UnknownError"));
    f.storage.loadControl.mockClear();
    await reader.engine.stop();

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

    await owner.engine.close();
    reloaded = f.open(true);
    await reloaded.engine.ready;
    expect(reloaded.engine.getState()).toMatchObject({
      deviceKid: before.deviceKid,
      readOnly: false,
      stopped: false,
      chats: before.chats,
      activity: before.activity,
    });
    expect(await reloaded.engine.exportRecords()).toEqual(records);
  } finally {
    await reader?.engine.close();
    await reloaded?.engine.close();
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
    await vi.waitFor(() => expect(owner.engine.getState().stopped).toBe(true));
    expect(reader.engine.getState()).toMatchObject({ stopped: true, storageNotice: "" });
    expect(f.storage.queueStop).toHaveBeenCalledTimes(3);
    expect(f.storage.clear).not.toHaveBeenCalled();
    expect((await owner.engine.exportRecords())?.records).toHaveLength(1);
  } finally {
    await reader.engine.close();
    await owner.engine.close();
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
