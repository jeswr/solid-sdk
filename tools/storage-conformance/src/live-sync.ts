// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { createAccessClient } from "@jeswr/pod-access";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient } from "@jeswr/storage-client";
import { Y_PROTOCOL_V1, YSolidProvider, type YWebSocketConstructor } from "@jeswr/y-solid";
import * as Y from "yjs";
import { container } from "./case-helpers.js";
import { ConformanceGap } from "./harness.js";
import { within } from "./observe.js";
import type { RunningTarget } from "./types.js";

function livePeer(target: RunningTarget, room: string, socket?: YWebSocketConstructor) {
  const provider = new YSolidProvider({
    storage: target.storage,
    description: target.description,
    fetch: target.fetch,
    container: room,
    doc: new Y.Doc(),
    mode: "live",
    live: { WebSocket: socket },
    connect: false,
    compaction: false,
  });
  let interrupted = false;
  // The first 'synced' is the initial log load. Only a connected sync step 2 proves a handshake.
  const ready = new Promise<void>((resolve, reject) => {
    const fail = () => {
      interrupted = true;
      reject(new ConformanceGap("sync-failed:connection"));
    };
    provider.on("error", fail);
    provider.on("status", ({ status }) => {
      if (status !== "connected" && status !== "connecting") fail();
    });
    provider.on("synced", () => {
      if (provider.status === "connected") resolve();
    });
    if (provider.mode !== "live") fail();
    else void provider.connect().catch(fail);
  });
  return {
    provider,
    ready,
    check() {
      if (interrupted || provider.mode !== "live" || provider.status !== "connected")
        throw new ConformanceGap("sync-failed:interrupted");
    },
  };
}

async function dispose(provider: YSolidProvider) {
  // Do not let a final client-side log flush supply the relay's persistence evidence.
  await provider.destroy({ flush: false });
  provider.doc.destroy();
}

function state(provider: YSolidProvider) {
  return provider.doc.getMap<string>("edits");
}

function received(provider: YSolidProvider, key: string, value: string) {
  return new Promise<void>((resolve) => {
    const map = state(provider);
    const observer = () => {
      if (map.get(key) === value) {
        map.unobserve(observer);
        resolve();
      }
    };
    map.observe(observer);
  });
}

async function presence(from: YSolidProvider, to: YSolidProvider, marker: string | null) {
  const visible = new Promise<void>((resolve) => {
    const changed = () => {
      const remote = to.awareness.getStates().get(from.doc.clientID);
      if (marker === null ? remote === undefined : remote?.marker === marker) {
        to.awareness.off("change", changed);
        resolve();
      }
    };
    to.awareness.on("change", changed);
  });
  from.awareness.setLocalState(marker === null ? null : { marker });
  await within(visible, 5_000, marker === null ? "sync-failed:absence" : "sync-failed:presence");
}

/** Exercise the advertised service through two independent ticket exchanges and live providers. */
export async function exerciseLive(target: RunningTarget, sq5: boolean) {
  const { state: availability, detail } = target.storage.features.realtimeCollab;
  if (availability !== "available" || !detail.endpoint || !detail.protocols.includes(Y_PROTOCOL_V1))
    throw new ConformanceGap("sync-failed:missing-service");
  const room = await container(target, sq5 ? "sq5-live" : "sync-live");
  const left = livePeer(target, room);
  const right = livePeer(target, room);
  const a = left.provider;
  const b = right.provider;
  try {
    await within(Promise.all([left.ready, right.ready]), 10_000, "sync-failed:handshake");
    // Drain the providers' automatic socket-open log reads before creating the evidence.
    await within(Promise.all([a.sync(), b.sync()]), 10_000, "sync-failed:initial-log");
    left.check();
    right.check();
    assert.equal(state(a).size + state(b).size, 0);
    const alice = crypto.randomUUID();
    const bob = crypto.randomUUID();
    const delivered = Promise.all([received(b, "a", alice), received(a, "b", bob)]);
    const limit = sq5 ? 500 : 5_000;
    const started = performance.now();
    state(a).set("a", alice);
    state(b).set("b", bob);
    await within(delivered, limit, "sync-failed:delivery");
    if (performance.now() - started >= limit) throw new ConformanceGap("sync-failed:delivery");
    left.check();
    right.check();
    assert.deepEqual(state(a).toJSON(), { a: alice, b: bob });
    assert.deepEqual(state(b).toJSON(), state(a).toJSON());
    assert.deepEqual(Y.encodeStateVector(b.doc), Y.encodeStateVector(a.doc));
    if (!sq5) return;

    await presence(a, b, crypto.randomUUID());
    await presence(a, b, null);
    const persisted = await logState(target, room);
    left.check();
    right.check();
    if (
      !isDeepStrictEqual(persisted.edits, state(a).toJSON()) ||
      !isDeepStrictEqual(persisted.vector, Y.encodeStateVector(a.doc))
    )
      throw new ConformanceGap("sync-failed:persistence");
  } finally {
    await Promise.all([dispose(a), dispose(b)]);
  }
}

async function logState(target: RunningTarget, room: string) {
  const reader = new YSolidProvider({
    storage: target.storage,
    container: room,
    doc: new Y.Doc(),
    mode: "log",
    compaction: false,
  });
  try {
    await within(reader.whenSynced, 10_000, "sync-failed:log-load");
    assert.equal(reader.mode, "log");
    return { edits: state(reader).toJSON(), vector: Y.encodeStateVector(reader.doc) };
  } finally {
    await dispose(reader);
  }
}

/** SQ-5 also needs a distinct grantee. A ticket refusal or provider fallback is not a 4403. */
export async function readOnlyLive(target: RunningTarget) {
  assert(target.secondIdentity);
  const bob = await target.secondIdentity();
  assert.notEqual(bob.webId, target.webId);
  const room = await container(target, "sq5-viewer");
  const owner = createAccessClient({
    storage: target.storage,
    storageId: target.description?.id ?? target.root,
    identity: () => target.webId,
  });
  const grant = await owner.share(room, { agent: bob.webId, modes: ["read"] }, {});
  try {
    const { storage, description } = await createPodClient({
      storage: target.root,
      fetch: bob.fetch,
      capabilities: createMemoryCache(),
    });
    let closed!: (code: number) => void;
    const code = new Promise<number>((resolve) => {
      closed = resolve;
    });
    let updateSent = false;
    class ViewerSocket extends WebSocket {
      override send(data: Parameters<WebSocket["send"]>[0]) {
        const open = this.readyState === 1;
        super.send(data);
        // A 4403 at connect time or while closing without an update proves nothing.
        if (open && data instanceof Uint8Array && data[0] === 0 && data[1] === 2) updateSent = true;
      }

      constructor(url: string) {
        super(url);
        this.addEventListener("close", (event) => closed(event.code));
      }
    }
    const peer = livePeer(
      { ...target, storage, description, fetch: bob.fetch },
      room,
      ViewerSocket as unknown as YWebSocketConstructor,
    );
    try {
      await within(peer.ready, 10_000, "sync-failed:viewer-handshake");
      peer.check();
      state(peer.provider).set("forbidden", crypto.randomUUID());
      assert(updateSent, "A viewer must actually send a sync update");
      assert.equal(await within(code, 5_000, "sync-failed:viewer-close"), 4403);
    } finally {
      await dispose(peer.provider);
    }
    assert(
      !Object.hasOwn((await logState(target, room)).edits, "forbidden"),
      "Viewer edit persisted",
    );
  } finally {
    await owner.revoke(room, grant.id ?? bob.webId);
  }
}
