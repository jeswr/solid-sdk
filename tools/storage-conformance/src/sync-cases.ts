// AUTHORED-BY Claude Opus 5.5
import assert from "node:assert/strict";
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { SolidPersistence, SolidUpdateStore, UPDATE_CONTENT_TYPE } from "@jeswr/y-solid";
import * as Y from "yjs";
import { container, entries } from "./case-helpers.js";
import { ConformanceGap } from "./harness.js";
import { serviceAbsent } from "./optional-cases.js";
import type { ConformanceCase, RunningTarget, SupportProbe } from "./types.js";

const refuse: typeof fetch = async () => {
  throw new TypeError("The storage-backed update log performs no direct HTTP");
};

/**
 * The y-solid update log (ADR-006 §D1 encoding: one binary Yjs update per member resource)
 * over the protocol-neutral StorageClient, so log mode runs on Solid and LWS targets alike.
 * Compaction keeps y-solid's own write-before-delete ordering (inherited `compact`).
 */
export class StorageUpdateStore extends SolidUpdateStore {
  private readonly storage: StorageClient;
  private sequence = 0;

  constructor(storage: StorageClient, containerUrl: string) {
    super({ container: containerUrl, fetch: refuse });
    this.storage = storage;
  }

  override async appendUpdate(update: Uint8Array): Promise<{ url: string }> {
    const name = `${String(Date.now()).padStart(15, "0")}-${String(++this.sequence).padStart(6, "0")}-${crypto.randomUUID()}`;
    const created = await this.storage.create(this.container, new Uint8Array(update), {
      name,
      contentType: UPDATE_CONTENT_TYPE,
    });
    return { url: created.url };
  }

  override async listUpdateUrls(): Promise<string[]> {
    return (await entries(this.storage, this.container))
      .filter((entry) => entry.kind !== "container")
      .map((entry) => entry.url)
      .sort();
  }

  override async readUpdate(url: string): Promise<Uint8Array | null> {
    try {
      return await (await this.storage.read(url)).bytes();
    } catch (error) {
      if (error instanceof StorageError && error.code === "not-found") return null;
      throw error;
    }
  }

  override async deleteUpdate(url: string): Promise<void> {
    try {
      // Update resources are immutable once written: delete exactly the version listed.
      const tag = (await this.storage.head(url)).etag;
      assert(tag, "Update resources must carry a validator");
      await this.storage.delete(url, { ifMatch: tag });
    } catch (error) {
      if (error instanceof StorageError && error.code === "not-found") return;
      throw error;
    }
  }
}

async function client(store: SolidUpdateStore) {
  const doc = new Y.Doc();
  const provider = new SolidPersistence({ doc, store });
  await provider.whenSynced;
  return { doc, provider, text: doc.getText("body") };
}

const logConverge: ConformanceCase = {
  id: "SC-SYNC-log-converge",
  requires: [],
  async run(target) {
    const room = await container(target, "sync-log");
    const a = await client(new StorageUpdateStore(target.storage, room));
    const b = await client(new StorageUpdateStore(target.storage, room));
    try {
      a.text.insert(0, "hello");
      await a.provider.flush();
      assert((await b.provider.sync()) > 0, "B must apply A's appended update");
      assert.equal(b.text.toString(), "hello");
      // Concurrent edits from both clients converge to the same state in either order.
      a.text.insert(5, " world");
      b.text.insert(0, ">");
      await Promise.all([a.provider.flush(), b.provider.flush()]);
      await a.provider.sync();
      await b.provider.sync();
      assert.equal(a.text.toString(), b.text.toString());
      assert.equal(a.text.toString(), ">hello world");
      // A Solid HTTP target is also read by y-solid's native fetch store, proving encoding parity.
      const third =
        target.storage.protocol === "solid" && !target.resolveFeatures
          ? new SolidUpdateStore({ container: room, fetch: target.fetch })
          : new StorageUpdateStore(target.storage, room);
      const c = await client(third);
      try {
        assert.equal(c.text.toString(), a.text.toString());
      } finally {
        c.provider.destroy();
      }
    } finally {
      a.provider.destroy();
      b.provider.destroy();
    }
  },
};

const compaction: ConformanceCase = {
  id: "SC-SYNC-compaction",
  requires: [],
  async run(target) {
    const room = await container(target, "sync-compact");
    const a = await client(new StorageUpdateStore(target.storage, room));
    try {
      for (const word of ["one ", "two ", "three"]) {
        a.text.insert(a.text.length, word);
        await a.provider.flush();
      }
      const store = new StorageUpdateStore(target.storage, room);
      assert.equal((await store.listUpdateUrls()).length, 3);
      assert(await a.provider.compact(), "Compaction must write a merged update");
      assert.equal((await store.listUpdateUrls()).length, 1);
      const fresh = await client(store);
      try {
        assert.equal(fresh.text.toString(), "one two three");
        // Updates appended after compaction still load on top of the merged state.
        fresh.text.insert(0, "zero ");
        await fresh.provider.flush();
        await a.provider.sync();
        assert.equal(a.text.toString(), "zero one two three");
      } finally {
        fresh.provider.destroy();
      }
    } finally {
      a.provider.destroy();
    }
  },
};

/** A CRDT sync service ticket request; only 404/405/410/501 establish absence. */
export const realtimeProbe: SupportProbe = async (target: RunningTarget) => {
  const endpoint = target.serviceEndpoints?.realtimeCollab;
  assert(endpoint && target.storage.isWithinStorage(endpoint), "Missing realtime probe route");
  const response = await target.fetch(endpoint, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ room: target.root }),
  });
  await response.body?.cancel();
  return response.ok ? true : serviceAbsent(response.status);
};

const liveMode: ConformanceCase = {
  id: "SC-SYNC-live",
  requires: ["realtimeCollab"],
  checks: { realtimeCollab: realtimeProbe },
  async run() {
    // ADR-006's YSolidProvider live mode is not in the SDK yet; an advertising target must
    // not pass silently. This becomes a real two-client live convergence test with it.
    throw new ConformanceGap("sdk-gap:live-provider");
  },
};

export const syncCases: readonly ConformanceCase[] = [logConverge, compaction, liveMode];
