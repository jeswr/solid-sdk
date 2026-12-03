// AUTHORED-BY Claude Fable 5.2
import { afterEach, describe, expect, it } from "vitest";
import { Doc, encodeStateVector } from "yjs";
import * as api from "./index.js";
import {
  fakeNotifications,
  ManualTimers,
  makeStorage,
  members,
  override,
  PROTOCOLS,
  settle,
} from "./testStorage.js";
import { type YSolidOptions, YSolidProvider } from "./ysolid.js";

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
});

function text(doc: Doc): string {
  return doc.getText("body").toString();
}

describe.each(PROTOCOLS)("YSolidProvider in log mode (%s)", (protocol) => {
  async function setup() {
    const { storage, container } = await makeStorage(protocol);
    const open = (options: Partial<YSolidOptions> = {}) => {
      const doc = new Doc();
      const provider = new YSolidProvider({
        storage,
        container,
        doc,
        compaction: false,
        debounceMs: 0,
        ...options,
      });
      cleanup.push(() => provider.destroy());
      const errors: string[] = [];
      provider.on("error", (error) => errors.push(error.message));
      return { doc, provider, errors };
    };
    return { storage, container, open };
  }

  it("loads, persists, syncs and compacts through one object", async () => {
    const { storage, container, open } = await setup();
    const a = open();
    const synced: boolean[] = [];
    a.provider.on("synced", (value) => synced.push(value));
    expect(a.provider.mode).toBe("log");
    expect(a.provider.status).toBe("connecting");
    expect(a.provider.synced).toBe(false);
    await a.provider.whenSynced;
    expect(a.provider.status).toBe("connected");
    expect(a.provider.synced).toBe(true);
    expect(synced).toEqual([true]);
    expect(a.provider.store.container).toBe(container);

    a.doc.getText("body").insert(0, "hello");
    expect(a.provider.hasPendingWrites).toBe(true);
    await a.provider.flush();
    expect(a.provider.hasPendingWrites).toBe(false);
    a.doc.getText("body").insert(5, " world");
    await a.provider.flush();
    const b = open();
    await b.provider.whenSynced;
    expect(text(b.doc)).toBe("hello world");
    b.doc.getText("body").insert(0, "> ");
    await b.provider.flush();
    expect(await a.provider.sync()).toBe(1);
    expect(encodeStateVector(a.doc)).toEqual(encodeStateVector(b.doc));

    expect(await a.provider.compact()).toBeUndefined();
    const left = await members(storage, container);
    expect(left).toHaveLength(1);
    const c = open();
    await c.provider.whenSynced;
    expect(text(c.doc)).toBe("> hello world");
    // connect() on a connected provider is a no-op.
    await a.provider.connect();
    expect(await members(storage, container)).toEqual(left);
  });

  it("keeps edits made while disconnected and writes them on the next connect", async () => {
    const { storage, container, open } = await setup();
    const a = open({ connect: false });
    expect(a.provider.status).toBe("disconnected");
    a.doc.getText("body").insert(0, "before connecting. ");
    expect(a.provider.hasPendingWrites).toBe(true);
    await a.provider.flush();
    expect(await members(storage, container)).toEqual([]);
    await expect(a.provider.compact()).rejects.toThrow(/not connected/);
    await expect(a.provider.sync()).rejects.toThrow(/not connected/);
    await expect(a.provider.persistFullState()).rejects.toThrow(/not connected/);
    await a.provider.disconnect();

    await a.provider.connect();
    await a.provider.flush();
    expect(await members(storage, container)).toHaveLength(1);
    const statuses: string[] = [];
    const synced: boolean[] = [];
    a.provider.on("status", ({ status }) => statuses.push(status));
    a.provider.on("synced", (value) => synced.push(value));
    await a.provider.disconnect();
    expect(statuses).toEqual(["disconnected"]);
    expect(synced).toEqual([false]);
    a.doc.getText("body").insert(0, "while away. ");
    await a.provider.connect();
    await a.provider.flush();
    expect(statuses).toEqual(["disconnected", "connecting", "connected"]);
    const reader = open();
    await reader.provider.whenSynced;
    expect(text(reader.doc)).toBe("while away. before connecting. ");
  });

  it("keeps a batch that could not be written across disconnect and connect", async () => {
    const { storage, container } = await makeStorage(protocol);
    let failing = true;
    const flaky = override(storage, {
      create(...args) {
        if (failing) return Promise.reject(new Error("offline"));
        return storage.create(...args);
      },
    });
    const doc = new Doc();
    const provider = new YSolidProvider({ storage: flaky, container, doc, compaction: false });
    cleanup.push(() => provider.destroy());
    const errors: string[] = [];
    provider.on("error", (error) => errors.push(error.message));
    await provider.whenSynced;
    doc.getText("body").insert(0, "unsaved");
    await provider.disconnect();
    expect(errors).toEqual(["offline"]);
    expect(provider.hasPendingWrites).toBe(true);
    failing = false;
    await provider.connect();
    await provider.flush();
    expect(provider.hasPendingWrites).toBe(false);
    expect(await members(storage, container)).toHaveLength(1);
  });

  it("rejects connect() when the log cannot be loaded, and can be retried", async () => {
    const { storage, container } = await makeStorage(protocol);
    let failing = true;
    const flaky = override(storage, {
      listAll(target, options) {
        if (!failing) return storage.listAll(target, options);
        return (async function* () {
          yield* [];
          throw new Error("listing unavailable");
        })();
      },
    });
    const doc = new Doc();
    const provider = new YSolidProvider({
      storage: flaky,
      container,
      doc,
      connect: false,
      debounceMs: 0,
    });
    cleanup.push(() => provider.destroy());
    doc.getText("body").insert(0, "typed offline");
    await expect(provider.connect()).rejects.toThrow("listing unavailable");
    expect(provider.status).toBe("disconnected");
    expect(provider.synced).toBe(false);
    // Appending needs no listing, so the edit is already in the log.
    await settle();
    expect(await members(storage, container)).toHaveLength(1);
    failing = false;
    await provider.connect();
    await provider.flush();
    expect(provider.synced).toBe(true);
    expect(await members(storage, container)).toHaveLength(1);
  });

  it("ingests through a notifications client and relays compaction conflicts", async () => {
    const { storage, container } = await makeStorage(protocol);
    const notifications = fakeNotifications();
    const doc = new Doc();
    let conflict = "";
    const guarded = override(storage, {
      async delete(url, options) {
        if (url === conflict)
          throw Object.assign(new Error("changed"), { code: "precondition-failed" });
        return storage.delete(url, options);
      },
    });
    const provider = new YSolidProvider({
      storage: guarded,
      container,
      doc,
      notifications: notifications.client,
      compaction: false,
      debounceMs: 0,
    });
    cleanup.push(() => provider.destroy());
    const conflicts: string[] = [];
    const off = provider.on("conflict", ({ url }) => conflicts.push(url));
    await provider.whenSynced;
    await settle();
    const remote = new Doc();
    const writer = new YSolidProvider({
      storage,
      container,
      doc: remote,
      compaction: false,
      debounceMs: 0,
    });
    cleanup.push(() => writer.destroy());
    await writer.whenSynced;
    remote.getText("body").insert(0, "pushed");
    await writer.flush();
    [conflict] = (await members(storage, container)) as [string];
    notifications.change({ type: "Create", object: conflict });
    await settle();
    expect(text(doc)).toBe("pushed");
    doc.getText("body").insert(0, "x");
    await provider.compact();
    expect(conflicts).toEqual([conflict]);
    off();
    await provider.persistFullState();
    await provider.compact();
    expect(conflicts).toEqual([conflict]);
    provider.destroy();
    await settle();
    expect(notifications.calls.close).toBe(1);
  });

  it("destroy() writes the open batch, is idempotent and silences listeners", async () => {
    const { storage, container, open } = await setup();
    const timers = new ManualTimers();
    const a = open({ debounceMs: 300, timers });
    await a.provider.whenSynced;
    const statuses: string[] = [];
    const listener = ({ status }: { status: string }) => statuses.push(status);
    a.provider.on("status", listener);
    a.provider.off("status", listener);
    a.provider.off("error", () => {});
    a.doc.getText("body").insert(0, "last");
    a.provider.destroy();
    a.provider.destroy();
    expect(a.provider.destroyed).toBe(true);
    expect(a.provider.status).toBe("disconnected");
    expect(a.provider.synced).toBe(false);
    a.doc.getText("body").insert(0, "ignored");
    await settle();
    expect(await members(storage, container)).toHaveLength(1);
    expect(statuses).toEqual([]);
    a.provider.reconnect();
    await a.provider.flush();
    await a.provider.disconnect();
  });

  it("disconnect() during a connect waits for it", async () => {
    const { open } = await setup();
    const a = open();
    await a.provider.disconnect();
    expect(a.provider.status).toBe("disconnected");
    const again = a.provider.connect();
    expect(a.provider.connect()).toBe(again);
    await again;
    expect(a.provider.synced).toBe(true);
  });
});

describe("package surface", () => {
  it("keeps the v1 names and adds the v2 ones", () => {
    expect(Object.keys(api).sort()).toEqual(
      [
        "HEADER_BYTES",
        "IncompleteLogError",
        "LiveUnavailableError",
        "PodScopeError",
        "SNAPSHOT_MAGIC",
        "SolidPersistence",
        "SolidUpdateStore",
        "UPDATE_CONTENT_TYPE",
        "UPDATE_MAGIC",
        "YSolidProvider",
        "Y_PROTOCOL_V1",
        "applyUntrusted",
        "assertWithinPodScope",
        "expandRoomTemplate",
        "frameLogResource",
        "isContainerUrl",
        "normalizePodBase",
        "parseLogResource",
        "validateTicketEndpoint",
      ].sort(),
    );
  });
});
