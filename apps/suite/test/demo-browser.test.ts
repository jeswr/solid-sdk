// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { createRequire } from "node:module";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { Doc } from "yjs";
import { deleteDocument, restoreDocument } from "../src/apps/docs/editor/operations";
import { applySharing, loadSharing } from "../src/apps/drive/lib/sharing/adapter";
import { createHealthStore } from "../src/apps/health/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";
import { legacyDemoHealthPod } from "./demo-health-fixture";

// Reuse the workspace's installed IndexedDB fixture; no added dependency.
const { IDBFactory, IDBObjectStore } = createRequire(
  new URL("../../../packages/solid-offline/package.json", import.meta.url),
)("fake-indexeddb") as {
  IDBFactory: new () => IDBFactory;
  IDBObjectStore: { prototype: IDBObjectStore };
};

class TestChannel {
  static peers = new Set<TestChannel>();
  onmessage?: (event: { data: unknown }) => void;
  constructor(readonly name: string) {
    TestChannel.peers.add(this);
  }
  postMessage(data: unknown) {
    for (const peer of TestChannel.peers)
      if (peer !== this && peer.name === this.name)
        queueMicrotask(() => peer.onmessage?.({ data }));
  }
  close() {
    TestChannel.peers.delete(this);
  }
}

function storage(broadcast = false) {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("BroadcastChannel", broadcast ? TestChannel : undefined);
}

async function tab() {
  vi.resetModules();
  return import("../src/lib/demo-pod/browser");
}

/** What a tab on an earlier version does to the saved pod: save its record, or delete it. */
async function stored(value: unknown) {
  const db = await new Promise<IDBDatabase>((resolve) => {
    const request = indexedDB.open("solid-suite-demo", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("pods");
    request.onsuccess = () => resolve(request.result);
  });
  await new Promise<void>((resolve) => {
    const tx = db.transaction("pods", "readwrite");
    if (value === undefined) tx.objectStore("pods").delete(DEMO_ROOT);
    else tx.objectStore("pods").put(value, DEMO_ROOT);
    tx.oncomplete = () => resolve();
  });
  db.close();
}

// The first opening would otherwise count loading every app's sample against its own test.
beforeAll(() => import("../src/lib/demo-pod/story"), 30_000);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
  TestChannel.peers.clear();
});

it("durably upgrades saved demo Health privacy while preserving existing edits", async () => {
  storage();
  const legacy = await legacyDemoHealthPod(Date.UTC(2026, 10, 1));
  await legacy.fetch(`${DEMO_ROOT}drive/keep.txt`, { method: "PUT", body: "Keep this edit" });
  await stored({ revision: "before-health-upgrade", snapshot: legacy.snapshot() });
  const firstTab = await tab();
  const secondTab = await tab();
  const [demo, concurrent] = await Promise.all([firstTab.getDemoPod(), secondTab.getDemoPod()]);
  expect(await (await concurrent.fetch(`${DEMO_ROOT}health/.acl`)).text()).not.toContain(
    "maracoach",
  );
  await createHealthStore(demo.fetch, DEMO_ROOT, DEMO_WEBID).initialize();
  const reloaded = await (await tab()).getDemoPod();
  await createHealthStore(reloaded.fetch, DEMO_ROOT, DEMO_WEBID).initialize();
  expect(await (await reloaded.fetch(`${DEMO_ROOT}drive/keep.txt`)).text()).toBe("Keep this edit");
  expect(await (await reloaded.fetch(`${DEMO_ROOT}health/.acl`)).text()).not.toContain("maracoach");
  expect(await (await reloaded.fetch(`${DEMO_ROOT}health/activity.ttl.acl`)).text()).toContain(
    "maracoach",
  );
});

it.each([
  ["1", "localhost", true],
  ["1", "127.0.0.1", true],
  ["1", "[::1]", true],
  ["1", "suite.example", false],
  ["1", "localhost.evil.example", false],
  ["1", "127.0.0.1.evil.example", false],
  ["0", "localhost", false],
  [undefined, "localhost", false],
] as const)("exposes the demo hook only with fixtures=%s on loopback %s", async (flag, hostname, exposed) => {
  vi.stubEnv("NEXT_PUBLIC_DEV_FIXTURES", flag);
  vi.stubGlobal("indexedDB", undefined);
  vi.stubGlobal("window", { location: { hostname } });
  const pod = await (await tab()).getDemoPod();
  expect(window.__suiteDemoPod).toBe(exposed ? pod : undefined);
});

it("persists the share spec's Editor grant across reload, enables link access and removes the person", async () => {
  storage();
  const file = `${DEMO_ROOT}drive/notes.md`;
  const bob = "https://bob.example.org/profile#me";
  const pod = await (await tab()).getDemoPod();
  const session = { fetch: pod.fetch, storageUrl: DEMO_ROOT, webId: DEMO_WEBID };
  const rootAcl = await (await pod.fetch(`${DEMO_ROOT}.acl`)).text();
  const initial = await loadSharing(session, file);
  expect(initial.canManage).toBe(true);
  expect(initial.state.people).toEqual([
    expect.objectContaining({ webId: DEMO_WEBID, role: "owner", inherited: true }),
  ]);
  await applySharing(session, initial, {
    ...initial.state,
    people: [...initial.state.people, { webId: bob, role: "editor" }],
  });

  const reloaded = await (await tab()).getDemoPod();
  const nextSession = { ...session, fetch: reloaded.fetch };
  let snapshot = await loadSharing(nextSession, file);
  expect(snapshot.state.people).toContainEqual(
    expect.objectContaining({ webId: bob, role: "editor", inherited: false }),
  );
  expect(snapshot.canManage).toBe(true);
  snapshot = await applySharing(nextSession, snapshot, {
    ...snapshot.state,
    link: "viewer",
    public: "viewer",
  });
  expect(snapshot.state.link).toBe("viewer");
  await applySharing(nextSession, snapshot, {
    ...snapshot.state,
    people: snapshot.state.people.filter((person) => person.webId !== bob),
  });

  const finalPod = await (await tab()).getDemoPod();
  const final = await loadSharing({ ...session, fetch: finalPod.fetch }, file);
  expect(final.state.people).toEqual([
    expect.objectContaining({ webId: DEMO_WEBID, role: "owner", inherited: false }),
  ]);
  expect(final.state.link).toBe("viewer");
  expect(final.state.public).toBe("viewer");
  expect(final.canManage).toBe(true);
  expect(await (await finalPod.fetch(`${DEMO_ROOT}.acl`)).text()).toBe(rootAcl);
});

it("preserves uploads from stale tabs and reloads both resources", async () => {
  storage();
  const first = await (await tab()).getDemoPod();
  const second = await (await tab()).getDemoPod();
  await first.fetch(`${DEMO_ROOT}drive/from-a`, { method: "PUT", body: "A" });
  await second.fetch(`${DEMO_ROOT}drive/from-b`, { method: "PUT", body: "B" });
  const reloaded = await (await tab()).getDemoPod();
  expect(await (await reloaded.fetch(`${DEMO_ROOT}drive/from-a`)).text()).toBe("A");
  expect(await (await reloaded.fetch(`${DEMO_ROOT}drive/from-b`)).text()).toBe("B");
});

it("exposes only the demo pod instance, with no reference to a real session fetch or tokens", async () => {
  storage();
  vi.stubEnv("NEXT_PUBLIC_DEV_FIXTURES", "1");
  const session = { fetch: vi.fn(), token: "real-session-token" };
  vi.stubGlobal("fetch", session.fetch);
  vi.stubGlobal("window", { location: { hostname: "localhost" } });
  const pod = await (await tab()).getDemoPod();
  const hook = window.__suiteDemoPod;
  expect(hook).toBe(pod);
  expect(Object.keys(hook as object).sort()).toEqual([
    "fetch",
    "has",
    "root",
    "snapshot",
    "subscribe",
  ]);
  expect(Object.values(hook as object)).not.toContain(session);
  expect(Object.values(hook as object)).not.toContain(session.fetch);
  expect(Object.values(hook as object)).not.toContain(session.token);
  expect(hook?.fetch).not.toBe(session.fetch);
  await hook?.fetch(`${DEMO_ROOT}fixture-only`, { method: "PUT", body: "demo" });
  await hook?.fetch("https://real-pod.example/private");
  expect(session.fetch).not.toHaveBeenCalled();
});

it("retries concurrent snapshot commits without dropping unrelated uploads", async () => {
  storage();
  const moduleA = await tab();
  const pendingA = moduleA.getDemoPod();
  const moduleB = await tab();
  const [a, b] = await Promise.all([pendingA, moduleB.getDemoPod()]);
  expect(a).not.toBe(b);
  const responses = await Promise.all([
    a.fetch(`${DEMO_ROOT}drive/a`, { method: "PUT", body: "A" }),
    b.fetch(`${DEMO_ROOT}drive/b`, { method: "PUT", body: "B" }),
  ]);
  expect(responses.map((r) => r.status)).toEqual([201, 201]);
  const reloaded = await (await tab()).getDemoPod();
  expect(await (await reloaded.fetch(`${DEMO_ROOT}drive/a`)).text()).toBe("A");
  expect(await (await reloaded.fetch(`${DEMO_ROOT}drive/b`)).text()).toBe("B");
});

it("rechecks conditional creates and edits across concurrent tabs", async () => {
  storage();
  const a = await (await tab()).getDemoPod();
  const b = await (await tab()).getDemoPod();
  const url = `${DEMO_ROOT}drive/same`;
  const responses = await Promise.all(
    [a, b].map((pod, i) =>
      pod.fetch(url, {
        method: "PUT",
        body: new Blob([String(i)]),
        headers: { "if-none-match": "*" },
      }),
    ),
  );
  expect(responses.map((r) => r.status).sort()).toEqual([201, 412]);
  const etag = (await a.fetch(url)).headers.get("etag") as string;
  const edits = await Promise.all(
    [a, b].map((pod, i) =>
      pod.fetch(
        new Request(url, {
          method: "PUT",
          body: `edit ${i}`,
          headers: { "if-match": etag, "content-type": "text/custom" },
        }),
      ),
    ),
  );
  expect(edits.map((r) => r.status).sort()).toEqual([205, 412]);
  expect((await b.fetch(url)).headers.get("content-type")).toBe("text/custom");
});

it("does not resurrect files deleted in another tab", async () => {
  storage();
  const a = await (await tab()).getDemoPod();
  const b = await (await tab()).getDemoPod();
  const url = `${DEMO_ROOT}drive/notes.md`;
  expect((await a.fetch(url, { method: "DELETE" })).status).toBe(205);
  await b.fetch(`${DEMO_ROOT}drive/b`, { method: "PUT", body: "B" });
  expect((await (await (await tab()).getDemoPod()).fetch(url)).status).toBe(404);
});

it("answers conditional reads from the durable pod before another tab's change arrives", async () => {
  // No channel: b's view stays stale, as when a broadcast has not been delivered yet.
  storage();
  const a = await (await tab()).getDemoPod();
  const url = `${DEMO_ROOT}drive/survivor`;
  await a.fetch(url, { method: "PUT", body: "S" });
  const b = await (await tab()).getDemoPod();
  const etag = (await b.fetch(url)).headers.get("etag") as string;
  expect((await a.fetch(url, { method: "DELETE" })).status).toBe(205);
  expect((await b.fetch(url, { method: "HEAD", headers: { "if-match": etag } })).status).toBe(404);
  expect((await b.fetch(url, { headers: { "if-none-match": "*" } })).status).toBe(404);
});

it("broadcasts durable changes and reloads other tabs before notifying subscribers", async () => {
  storage(true);
  const a = await (await tab()).getDemoPod();
  const b = await (await tab()).getDemoPod();
  const url = `${DEMO_ROOT}drive/broadcast`;
  const notification = new Promise<void>((resolve) => {
    const unsubscribe = b.subscribe((changed) => {
      expect(changed).toBe(url);
      expect(b.has(url)).toBe(true);
      unsubscribe();
      resolve();
    });
  });
  const listener = vi.fn();
  const unsubscribe = a.subscribe(listener);
  await a.fetch(url, { method: "PUT", body: "broadcast" });
  await notification;
  expect(listener).toHaveBeenCalledWith(url);
  expect(a.snapshot().resources.some(([storedUrl]) => storedUrl === url)).toBe(true);
  unsubscribe();
  expect(await (await b.fetch(url)).text()).toBe("broadcast");
});

it("resets persisted files and invalidates the old facade", async () => {
  storage(true);
  const module = await tab();
  const pod = await module.getDemoPod();
  expect(await module.getDemoPod()).toBe(pod);
  const url = `${DEMO_ROOT}drive/custom`;
  await pod.fetch(url, { method: "PUT", body: "custom" });
  await module.resetDemoPod();
  await expect(pod.fetch(url)).rejects.toThrow("reset");
  const fresh = await module.getDemoPod();
  expect(fresh.has(url)).toBe(false);
  expect(fresh.has(`${DEMO_ROOT}drive/notes.md`)).toBe(true);
});

it("discards the demo account's unsent Chat messages, so none replay into the fresh pod (PR 601 F14)", async () => {
  storage();
  const { createOutbox } = await import("@jeswr/suite-sdk/offline");
  const { chatOutboxNamespace } = await import("../src/apps/chat/state/outbox");
  const namespace = chatOutboxNamespace(DEMO_ROOT);
  const queue = createOutbox({ webId: DEMO_WEBID, namespace });
  await queue.ready;
  await queue.enqueue({
    op: "write",
    url: `${DEMO_ROOT}chat/rooms/a/2026/06/01/chat.ttl`,
    body: "{}",
    contentType: "application/json",
  });
  queue.close();
  await (await tab()).resetDemoPod();
  const after = createOutbox({ webId: DEMO_WEBID, namespace });
  await after.ready;
  expect(after.pending()).toEqual([]);
  after.close();
});

it("migrates a legacy persisted snapshot without losing bytes", async () => {
  storage();
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: [{ path: "legacy", body: "old", contentType: "text/plain" }],
  });
  await stored(pod.snapshot());
  const migrated = await (await tab()).getDemoPod();
  expect(await (await migrated.fetch(`${DEMO_ROOT}legacy`)).text()).toBe("old");
  await migrated.fetch(`${DEMO_ROOT}new`, { method: "PUT", body: "new" });
  expect(await (await (await (await tab()).getDemoPod()).fetch(`${DEMO_ROOT}legacy`)).text()).toBe(
    "old",
  );
});

it("rejects failed durable commits without acknowledging or exposing the trial write", async () => {
  storage();
  const pod = await (await tab()).getDemoPod();
  const url = `${DEMO_ROOT}drive/uncommitted`;
  const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
    this: IDBObjectStore,
  ) {
    this.transaction.abort();
    return {} as IDBRequest<IDBValidKey>;
  });
  await expect(pod.fetch(url, { method: "PUT", body: "uncommitted" })).rejects.toBeDefined();
  expect(pod.has(url)).toBe(false);
  put.mockRestore();
  const reloaded = await (await tab()).getDemoPod();
  expect((await reloaded.fetch(url)).status).toBe(404);
});

it("refuses to start rather than accept edits when IndexedDB cannot open", async () => {
  vi.stubGlobal("indexedDB", {
    open() {
      const request = { error: new DOMException("denied", "SecurityError") } as {
        error: DOMException;
        onerror?: () => void;
      };
      queueMicrotask(() => request.onerror?.());
      return request;
    },
  });
  vi.stubGlobal("BroadcastChannel", undefined);
  const module = await tab();
  await expect(module.getDemoPod()).rejects.toBeInstanceOf(module.DemoStorageError);
});

it("falls back to memory when IndexedDB is unavailable", async () => {
  vi.stubGlobal("indexedDB", undefined);
  vi.stubGlobal("BroadcastChannel", undefined);
  const module = await tab();
  const pod = await module.getDemoPod();
  expect((await pod.fetch(`${DEMO_ROOT}file`, { method: "PUT", body: "memory" })).status).toBe(201);
  expect(await (await pod.fetch(`${DEMO_ROOT}file`)).text()).toBe("memory");
  await module.resetDemoPod();
  expect((await module.getDemoPod()).has(`${DEMO_ROOT}file`)).toBe(false);
});

it("shares one durable snapshot commit for concurrent mutations, including their notifications", async () => {
  storage(true);
  const pod = await (await tab()).getDemoPod();
  const put = vi.spyOn(IDBObjectStore.prototype, "put");
  const notification = vi.fn();
  pod.subscribe(notification);
  const responses = await Promise.all(
    Array.from({ length: 16 }, (_, index) =>
      pod.fetch(`${DEMO_ROOT}drive/batch-${index}`, { method: "PUT", body: String(index) }),
    ),
  );
  expect(responses.every((response) => response.status === 201)).toBe(true);
  expect(put).toHaveBeenCalledTimes(1);
  expect(notification).toHaveBeenCalledTimes(16);
  const reloaded = await (await tab()).getDemoPod();
  for (let index = 0; index < 16; index++)
    expect(reloaded.has(`${DEMO_ROOT}drive/batch-${index}`)).toBe(true);
});

it("gathers Health samples arriving in separate turns during a commit into one following batch", async () => {
  storage();
  const pod = await (await tab()).getDemoPod();
  const writing = Promise.withResolvers<void>();
  const original = IDBObjectStore.prototype.put;
  const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(function (
    this: IDBObjectStore,
    ...args: Parameters<typeof original>
  ) {
    const request = original.apply(this, args);
    writing.resolve();
    return request;
  });
  const changed = vi.fn();
  pod.subscribe(changed);
  const sample = (id: number) =>
    pod.fetch(`${DEMO_ROOT}health/batch-${id}`, { method: "PUT", body: String(id) });
  const first = sample(0);
  await writing.promise;
  // Each body becomes ready separately while the initial IndexedDB transaction is open.
  const waiting: Promise<Response>[] = [];
  for (let index = 1; index <= 8; index++) {
    waiting.push(sample(index));
    await Promise.resolve();
    await Promise.resolve();
  }
  expect(changed).not.toHaveBeenCalled();
  const responses = await Promise.all([first, ...waiting]);
  expect(responses.every((response) => response.status === 201)).toBe(true);
  expect(put).toHaveBeenCalledTimes(2);
  expect(changed).toHaveBeenCalledTimes(9);
  const reloaded = await (await tab()).getDemoPod();
  for (let index = 0; index <= 8; index++)
    expect(await (await reloaded.fetch(`${DEMO_ROOT}health/batch-${index}`)).text()).toBe(
      String(index),
    );
});

it("replays batched conditional creates after another tab wins without losing unrelated writes", async () => {
  storage(true);
  const a = await (await tab()).getDemoPod();
  const b = await (await tab()).getDemoPod();
  const responses = await Promise.all(
    [a, b].map(async (pod, tabIndex) =>
      Promise.all([
        pod.fetch(`${DEMO_ROOT}drive/shared-batch`, {
          method: "PUT",
          body: String(tabIndex),
          headers: { "if-none-match": "*" },
        }),
        ...Array.from({ length: 8 }, (_, index) =>
          pod.fetch(`${DEMO_ROOT}drive/tab-${tabIndex}-${index}`, {
            method: "PUT",
            body: String(index),
          }),
        ),
      ]),
    ),
  );
  expect(responses.map((batch) => batch[0]?.status).sort()).toEqual([201, 412]);
  expect(
    responses.flatMap((batch) => batch.slice(1)).every((response) => response.status === 201),
  ).toBe(true);
  const reloaded = await (await tab()).getDemoPod();
  for (let tabIndex = 0; tabIndex < 2; tabIndex++)
    for (let index = 0; index < 8; index++)
      expect(reloaded.has(`${DEMO_ROOT}drive/tab-${tabIndex}-${index}`)).toBe(true);
});

it("rejects the entire batch after a failed commit and never exposes or broadcasts trial writes", async () => {
  storage(true);
  const pod = await (await tab()).getDemoPod();
  const other = await (await tab()).getDemoPod();
  const changed = vi.fn();
  pod.subscribe(changed);
  other.subscribe(changed);
  const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
    this: IDBObjectStore,
  ) {
    this.transaction.abort();
    return {} as IDBRequest<IDBValidKey>;
  });
  const urls = ["first", "second"].map((name) => `${DEMO_ROOT}drive/failed-${name}`);
  const results = await Promise.allSettled(
    urls.map((url) => pod.fetch(url, { method: "PUT", body: "uncommitted" })),
  );
  expect(results.every((result) => result.status === "rejected")).toBe(true);
  expect(changed).not.toHaveBeenCalled();
  expect(urls.every((url) => !pod.has(url) && !other.has(url))).toBe(true);
  put.mockRestore();
  const reloaded = await (await tab()).getDemoPod();
  expect(urls.every((url) => !reloaded.has(url))).toBe(true);
  expect((await pod.fetch(urls[0] as string, { method: "PUT", body: "retry" })).status).toBe(201);
});

it.each([
  62, 100,
])("profiles compacted Docs trash and Undo with %i updates against durable browser storage", async (updateCount) => {
  storage();
  const doc = new Doc();
  const updates: Uint8Array[] = [];
  doc.on("update", (update: Uint8Array) => updates.push(update));
  for (let index = 0; index < updateCount; index++) doc.getText("body").insert(index, "x");
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: [
      ...(await buildDemoSeed(Date.now())),
      { path: "docs/plan.ttl", body: "snapshot", contentType: "text/turtle" },
      ...updates.map((body, index) => ({
        path: `docs/plan/updates/${index}`,
        body,
        contentType: "application/octet-stream",
      })),
    ],
  });
  await stored({ revision: "profile", snapshot: pod.snapshot() });
  const browser = await (await tab()).getDemoPod();
  const commits = vi.spyOn(IDBObjectStore.prototype, "put");
  // Preserve the existing write budgets, accounting separately for durable deletion intents.
  const deletionIntents = () =>
    commits.mock.calls.filter(
      ([, key]) => typeof key === "string" && key.startsWith("delete-request:"),
    ).length;
  const podCommits = () => commits.mock.calls.length - deletionIntents();
  const session = {
    storageUrl: DEMO_ROOT,
    webId: `${DEMO_ROOT}profile#me`,
    fetch: browser.fetch,
  } as PodSession;
  const start = performance.now();
  const result = await deleteDocument(`${DEMO_ROOT}docs/plan.ttl`, session);
  const trashTime = performance.now() - start;
  const trashCommits = podCommits();
  const trashDeletionIntents = deletionIntents();
  expect(result.failed).toEqual([]);
  commits.mockClear();
  const undoStart = performance.now();
  expect((await restoreDocument(result.done, session)).failed).toEqual([]);
  console.log("Browser Docs profile", {
    updateCount,
    trashTime,
    undoTime: performance.now() - undoStart,
    trashCommits,
    undoCommits: podCommits(),
    trashDeletionIntents,
    undoDeletionIntents: deletionIntents(),
  });
  expect(trashCommits).toBeLessThanOrEqual(16);
  // Undo journals the whole batch's destinations in one additional index commit.
  expect(podCommits()).toBeLessThanOrEqual(12);
  // Each request records both endpoints together; Undo also removes two slots.
  expect(trashDeletionIntents).toBe(4);
  expect(deletionIntents()).toBe(6);
  doc.destroy();
});

/** Every record the browser holds for the demo pod, by key. */
async function records(): Promise<Map<string, unknown>> {
  const db = await new Promise<IDBDatabase>((resolve) => {
    const request = indexedDB.open("solid-suite-demo", 1);
    request.onsuccess = () => resolve(request.result);
  });
  const store = db.transaction("pods").objectStore("pods");
  const [keys, values] = await Promise.all(
    [store.getAllKeys(), store.getAll()].map(
      (request) =>
        new Promise<unknown[]>((resolve) => {
          request.onsuccess = () => resolve(request.result);
        }),
    ),
  );
  db.close();
  return new Map((keys as unknown[]).map((key, i) => [JSON.stringify(key), values?.[i]]));
}

it("saves only what an edit changed, not the whole pod", async () => {
  storage();
  const pod = await (await tab()).getDemoPod();
  const url = `${DEMO_ROOT}drive/small`;
  const put = vi.spyOn(IDBObjectStore.prototype, "put");
  const read = vi.spyOn(IDBObjectStore.prototype, "getAll");
  await pod.fetch(url, { method: "PUT", body: "1" });
  await pod.fetch(url, { method: "PUT", body: "2" });
  await pod.fetch(url, { method: "HEAD", headers: { "if-match": "*" } });
  // Neither a write nor a conditional read loads the saved pod back.
  expect(read).not.toHaveBeenCalled();
  const written = put.mock.calls.map(
    ([value]) => value as { resources: [string, unknown][]; containers: [string, unknown][] },
  );
  expect(written.map((entry) => entry.resources.map(([changed]) => changed))).toEqual([
    [url],
    [url],
  ]);
  expect(written[1]?.containers.map(([changed]) => changed)).toEqual([`${DEMO_ROOT}drive/`]);
});

it("folds a long log of edits into a new snapshot that other tabs still reconcile with", async () => {
  storage();
  const { MAX_LOG_ENTRIES } = await import("../src/lib/demo-pod/storage");
  const pod = await (await tab()).getDemoPod();
  const stale = await (await tab()).getDemoPod();
  const url = (index: number) => `${DEMO_ROOT}drive/log-${index}`;
  for (let index = 0; index < MAX_LOG_ENTRIES; index++)
    await pod.fetch(url(index), { method: "PUT", body: String(index) });
  await pod.fetch(url(0), { method: "DELETE" });
  // The deletion was the commit over the limit: one snapshot remains.
  expect((await records()).size).toBe(1);
  expect((await stale.fetch(url(1), { method: "PUT", body: "late" })).status).toBe(205);
  expect((await records()).size).toBe(2);
  const reloaded = await (await tab()).getDemoPod();
  expect(reloaded.has(url(0))).toBe(false);
  expect(await (await reloaded.fetch(url(1))).text()).toBe("late");
  expect(reloaded.has(url(MAX_LOG_ENTRIES - 1))).toBe(true);
}, 30_000);

it("folds the log when the files in it grow large, not only when it grows long", async () => {
  storage();
  const { MAX_LOG_BYTES } = await import("../src/lib/demo-pod/storage");
  const pod = await (await tab()).getDemoPod();
  const url = `${DEMO_ROOT}drive/large`;
  const put = (size: number) =>
    pod.fetch(url, { method: "PUT", body: new Uint8Array(size).fill(1) });
  await put(MAX_LOG_BYTES - 10);
  expect((await records()).size).toBe(2);
  await put(20);
  expect((await records()).size).toBe(1);
  const saved = await (await (await tab()).getDemoPod()).fetch(url);
  expect((await saved.arrayBuffer()).byteLength).toBe(20);
});

it("makes room by folding the log when the browser's storage is full", async () => {
  storage();
  const pod = await (await tab()).getDemoPod();
  const url = `${DEMO_ROOT}drive/kept`;
  await pod.fetch(url, { method: "PUT", body: "1" });
  const put = IDBObjectStore.prototype.put;
  let error = "QuotaExceededError";
  vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
    this: IDBObjectStore,
    value: unknown,
    key?: IDBValidKey,
  ) {
    if (value && typeof value === "object" && "snapshot" in value)
      return put.call(this, value, key);
    Object.defineProperty(this.transaction, "error", {
      get: () => new DOMException("No more commits", error),
      set: () => {},
    });
    this.transaction.abort();
    return {} as IDBRequest<IDBValidKey>;
  });
  expect((await pod.fetch(url, { method: "PUT", body: "2" })).ok).toBe(true);
  expect((await records()).size).toBe(1);
  error = "UnknownError";
  await expect(pod.fetch(url, { method: "PUT", body: "3" })).rejects.toThrow("No more commits");
  vi.restoreAllMocks();
  expect(await (await (await (await tab()).getDemoPod()).fetch(url)).text()).toBe("2");
});

it.each([
  ["resets the demo", undefined],
  ["saves its own copy", { revision: "old-tab", snapshot: { version: 1 } }],
])("keeps working when a tab on the version before this storage format %s", async (_, value) => {
  storage();
  const seed = await buildDemoSeed(Date.now());
  const old = createDemoPod({ root: DEMO_ROOT, seed });
  await stored({ revision: "old", snapshot: old.snapshot() });
  const pod = await (await tab()).getDemoPod();
  const url = `${DEMO_ROOT}drive/mine`;
  await pod.fetch(url, { method: "PUT", body: "1" });
  // The old record shared a key with the new snapshot, so this left commits without one:
  // every later save waited for ever, and the edits before it were lost.
  await stored(value);
  expect((await pod.fetch(url, { method: "PUT", body: "2" })).ok).toBe(true);
  const reopened = await (await tab()).getDemoPod();
  expect(await (await reopened.fetch(url)).text()).toBe("2");
});

it("replays a deleted folder and starts again after another tab resets the pod", async () => {
  storage();
  const module = await tab();
  const pod = await module.getDemoPod();
  const other = await (await tab()).getDemoPod();
  const folder = `${DEMO_ROOT}drive/temporary/`;
  await pod.fetch(folder, { method: "PUT" });
  await pod.fetch(folder, { method: "DELETE" });
  expect((await (await tab()).getDemoPod()).has(folder)).toBe(false);
  await module.resetDemoPod();
  expect((await records()).size).toBe(0);
  expect((await other.fetch(`${DEMO_ROOT}drive/new`, { method: "PUT", body: "n" })).status).toBe(
    201,
  );
  expect((await (await tab()).getDemoPod()).has(`${DEMO_ROOT}drive/new`)).toBe(true);
});

it("keeps the demo working when the saved pod can't be cleared", async () => {
  storage();
  const module = await tab();
  const pod = await module.getDemoPod();
  const refuse = vi.spyOn(IDBObjectStore.prototype, "clear").mockImplementation(() => {
    throw new DOMException("Blocked", "UnknownError");
  });
  await expect(module.resetDemoPod()).rejects.toThrow();
  refuse.mockRestore();
  const saved = await pod.fetch(`${DEMO_ROOT}drive/still`, { method: "PUT", body: "here" });
  expect(saved.status).toBe(201);
  await module.resetDemoPod();
  expect((await records()).size).toBe(0);
});

it("gives every open tab the same new pod after one of them resets the demo", async () => {
  storage(true);
  const [first, second] = [await tab(), await tab()];
  await first.getDemoPod();
  const other = await second.getDemoPod();
  await first.resetDemoPod();
  await vi.waitFor(async () => {
    const [mine, theirs] = [(await first.getDemoPod()).snapshot(), other.snapshot()];
    // The second tab used to keep a story of its own, whose items nothing had saved.
    expect(theirs.resources.map(([url]) => url)).toEqual(mine.resources.map(([url]) => url));
    expect(theirs.resources[0]?.[1].modified).toBe(mine.resources[0]?.[1].modified);
  }, 15_000);
  const [url] = other
    .snapshot()
    .resources.find(([address]) => address.includes("/photos/items/")) as [string, unknown];
  const read = await other.fetch(url);
  const saved = await other.fetch(url, {
    method: "PUT",
    headers: { "content-type": "text/turtle", "if-match": read.headers.get("etag") ?? "" },
    body: await read.text(),
  });
  expect(saved.ok).toBe(true);
});

it("tries again after the demo could not be built", async () => {
  storage();
  const browser = await tab();
  const build = vi.fn(async () => {
    throw new Error("Loading chunk failed");
  });
  vi.doMock("../src/lib/demo-pod/story", () => ({ buildDemoStory: build }));
  await expect(browser.getDemoPod()).rejects.toThrow("Loading chunk failed");
  build.mockResolvedValueOnce(
    createDemoPod({
      root: DEMO_ROOT,
      seed: await buildDemoSeed(Date.now()),
    }).snapshot() as never,
  );
  await expect(browser.getDemoPod()).resolves.toHaveProperty("root", DEMO_ROOT);
  vi.doUnmock("../src/lib/demo-pod/story");
});

it("serves the story's people read-only", async () => {
  storage();
  const demo = await (await tab()).getDemoPod();
  const bob = "https://bob.demo.pod/profile/card";
  expect(await (await demo.fetch(bob)).text()).toContain("Bob Meadow");
  for (const method of ["PUT", "DELETE"])
    expect((await demo.fetch(bob, { method })).status).toBe(405);
});

it("serves the friends' shares without the network, letting only the shared task list change", async () => {
  storage();
  const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network"));
  const demo = await (await tab()).getDemoPod();
  const friends = "https://friends.demo.pod/";
  const doc = await demo.fetch(`${friends}docs/launch.ttl`, { method: "HEAD" });
  expect(doc.status).toBe(200);
  expect(doc.headers.get("wac-allow")).toBe('user="read",public=""');
  const put = (url: string) =>
    demo.fetch(new Request(url, { method: "PUT", body: "<#it> a <x:y>.", headers }));
  const headers = { "content-type": "text/turtle" };
  expect((await put(`${friends}docs/launch.ttl`)).status).toBe(405);
  const task = `${friends}tasks/projects/weekend-plans/picnic.ttl`;
  expect((await put(task)).ok).toBe(true);
  const saved = await demo.fetch(task);
  expect(await saved.text()).toContain("<x:y>");
  expect(saved.headers.get("wac-allow")).toContain("write");
  expect(network).not.toHaveBeenCalled();
  network.mockRestore();
});

it("opens the shared task list in Tasks, which can add a task to it for the visit", async () => {
  storage();
  const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network"));
  const demo = await (await tab()).getDemoPod();
  const { TaskStore } = await import("../src/apps/tasks/lib/model/store");
  const tasks = new TaskStore({ storage: DEMO_ROOT, webId: DEMO_WEBID, fetch: demo.fetch });
  const project = await tasks.readProject(
    "https://friends.demo.pod/tasks/projects/weekend-plans.ttl",
  );
  expect(project.tracker.title).toBe("Weekend plans");
  await tasks.createTask(project, { title: "Pack a picnic", state: "open" });
  const listed = await tasks.listTasks(project.tracker.stateStore as string);
  expect(listed.map((item) => item.task.title)).toEqual(["Pack a picnic"]);
  expect(network).not.toHaveBeenCalled();
  network.mockRestore();
});
