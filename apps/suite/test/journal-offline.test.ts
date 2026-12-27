// AUTHORED-BY Codex GPT-6
import { createRequire } from "node:module";
import type { EntryData, JournalEntry } from "@jeswr/solid-journal";
import { createPodClient, StorageError } from "@jeswr/storage-client";
import { createOutbox, type GuardedDelivery, type Outbox } from "@jeswr/suite-sdk/offline";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openJournalData } from "../src/apps/journal/lib/data/store";
import {
  decodeEntry,
  isWaitingEntry,
  JOURNAL_REPLAY,
  keepEntry,
} from "../src/apps/journal/offline/entry";
import { journalReplay, reviewJournal } from "../src/apps/journal/offline/replay";
import { EditableJournal } from "../src/apps/journal/offline/session";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { editNamespace } from "../src/lib/session/edit-scope";
import type { PodSession } from "../src/lib/session/pod-session";
import { createRealOutbox } from "../src/shell/lib/real-outbox";
import type { EditSession } from "../src/shell/sync/edit-context";

const { IDBFactory } = createRequire(
  new URL("../../../packages/solid-offline/package.json", import.meta.url),
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory };
const owner = { webId: DEMO_WEBID, storageUrl: DEMO_ROOT };
const words = "A walk through the trees";
const data: EntryData = {
  text: words,
  created: new Date("2026-12-03T15:00:00Z"),
  modified: new Date("2026-12-03T15:30:00Z"),
  tags: ["Walk", "Afternoon"],
  mood: "good",
};
let idb: IDBFactory;
let queue: Outbox;
function open() {
  return createOutbox({ idb, webId: owner.webId, namespace: editNamespace(owner.storageUrl) });
}
beforeEach(async () => {
  idb = new IDBFactory();
  queue = open();
  await queue.ready;
});
afterEach(() => {
  queue.close();
  vi.restoreAllMocks();
});

async function fixture(
  intercept?: (url: string, init: RequestInit, send: () => Promise<Response>) => Promise<Response>,
  initialize = true,
) {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(data.created.getTime(), { calendar: false }),
  });
  const session: PodSession = {
    ...owner,
    mode: "demo",
    displayName: "Demo",
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const journal = await openJournalData(session);
  if (initialize) await journal.initialize();
  const fetch: typeof globalThis.fetch = vi.fn(async (input, init) =>
    intercept
      ? intercept(String(input), init ?? {}, () => pod.fetch(input, init))
      : pod.fetch(input, init),
  );
  const { storage } = await createPodClient({ fetch, storage: DEMO_ROOT });
  const register = () => queue.registerDelegate(JOURNAL_REPLAY, journalReplay(owner, fetch, true));
  register();
  const sync = () => queue.replay(storage);
  return { journal, storage, fetch, register, sync, pod, session };
}

function editSession(signal: AbortSignal): EditSession {
  return {
    account: { ...owner, id: "alice", kind: "demo", name: "Alice" },
    outbox: queue,
    signal,
    adapter: createRealOutbox({ outbox: queue, storage: () => null, signal }),
    choose: vi.fn(),
    review: vi.fn(),
    followTasks: vi.fn(),
  };
}

it("shows the waiting entry and photo again without making an access change or deleting anything", async () => {
  const f = await fixture();
  const original = await f.journal.save(data);
  const onDevice = new AbortController();
  const edits = editSession(onDevice.signal);
  const fetch = vi.fn(f.session.fetch);
  const reopen = () =>
    new EditableJournal({ ...f.session, fetch }, () => ({ online: false, edits }));
  const first = reopen();
  await first.initialize();
  const photo = new Blob(["picture"], { type: "image/jpeg" });
  const entry = await first.stage({ ...data, title: "In the garden" }, original, [photo]);
  if (!entry?.images?.[0]) throw new Error("The photo wasn't saved");
  const cold = reopen();
  await cold.initialize();
  await cold.register();
  expect(await cold.list()).toEqual([entry]);
  expect(await (await cold.photo(entry.images[0])).text()).toBe("picture");
  await expect(cold.makePrivate()).rejects.toThrow("Reconnect");
  await expect(cold.remove(original)).rejects.toThrow("Reconnect");
  await expect(cold.remove(entry)).rejects.toThrow("Wait");
  await expect(cold.attach(photo)).rejects.toThrow("Reconnect");
  expect(fetch).not.toHaveBeenCalled();
  expect(queue.pending()).toHaveLength(1);
  expect((await f.journal.read(original.url)).text).toBe(words);
  onDevice.abort();
  await expect(cold.stage(data, entry, [])).rejects.toThrow("Reconnect");
  expect(await cold.list()).toEqual([]);
});

it("refuses a late save, a different pod or person, and a failed device write", async () => {
  const f = await fixture();
  const onDevice = new AbortController();
  const edits = editSession(onDevice.signal);
  let active = false;
  let current: EditSession | null = edits;
  const local = new EditableJournal({ ...f.session, active: () => active }, () => ({
    online: false,
    edits: current,
  }));
  const save = () => local.stage(data, undefined, []);
  await expect(save()).rejects.toThrow("Reconnect");
  active = true;
  for (const changed of [{ webId: "another" }, { storageUrl: "https://other.test/" }]) {
    current = { ...edits, account: { ...edits.account, ...changed } };
    await expect(save()).rejects.toThrow("Reconnect");
  }
  current = null;
  await expect(save()).rejects.toThrow("Reconnect");
  current = edits;
  vi.spyOn(queue, "enqueue").mockRejectedValueOnce(new Error("Out of space"));
  await expect(save()).rejects.toThrow("Out of space");
  expect(queue.pending()).toEqual([]);
  expect(await local.list()).toEqual([]);
  onDevice.abort();
});

it("rechecks the connection before removing an entry even after the journal opened online", async () => {
  const f = await fixture();
  const entry = await f.journal.save(data);
  let online = true;
  const journal = new EditableJournal(f.session, () => ({ online, edits: null }));
  await journal.initialize();
  await expect(journal.stage(data, entry, [])).resolves.toBeUndefined();
  await expect(journal.list()).resolves.toHaveLength(1);
  const removing = journal.remove(entry);
  online = false;
  await expect(removing).rejects.toThrow("Reconnect");
  await expect(journal.makePrivate()).rejects.toThrow("Reconnect");
  expect((await f.journal.read(entry.url)).text).toBe(words);
  expect(queue.pending()).toEqual([]);
});

it("forwards connected changes to the private journal and keeps the list after going offline", async () => {
  const f = await fixture();
  let online = true;
  const live = new EditableJournal(f.session, () => ({ online, edits: null }));
  expect(live.container).toBe(f.journal.container);
  await expect(live.makePrivate()).rejects.toThrow("Open your journal");
  await live.initialize();
  expect(live.container).toBe(f.journal.container);
  await live.makePrivate();
  await live.register();
  expect(live.registrationWarning).toBe(f.journal.registrationWarning);
  const photo = new Blob(["a garden"], { type: "image/png" });
  const url = await live.attach(photo);
  expect(await (await live.photo(url)).text()).toBe("a garden");
  const entry = await live.save({ ...data, images: [url] });
  const other = await live.save({ ...data, text: "A different walk" });
  expect((await live.read(entry.url)).text).toBe(words);
  await expect(live.list()).resolves.toHaveLength(2);
  await live.remove(other);
  online = false;
  expect((await live.list()).map(({ url }) => url)).toEqual([entry.url]);
  await expect(live.save(data)).rejects.toThrow("Reconnect");
  expect(queue.pending()).toEqual([]);
});

it("retries a failed opening, and hides an old list after an access refusal", async () => {
  const f = await fixture();
  const entry = await f.journal.save(data);
  let online = true;
  let refused = true;
  const live = new EditableJournal(
    {
      ...f.session,
      fetch: async (input, init) =>
        refused ? new Response(null, { status: 403 }) : f.session.fetch(input, init),
    },
    () => ({ online, edits: null }),
  );
  await expect(live.initialize()).rejects.toBeDefined();
  refused = false;
  await live.initialize();
  expect(await live.list()).toMatchObject([{ url: entry.url }]);
  refused = true;
  await expect(live.list()).rejects.toBeDefined();
  online = false;
  expect(await live.list()).toEqual([]);
});

it("lets the phone save discovery through this session without blocking a private list", async () => {
  const f = await fixture();
  const saved = await f.journal.save(data);
  const session: PodSession = { ...f.session, mode: "solid", publicFetch: f.fetch };
  const discovery = vi
    .spyOn(await import("../src/lib/session/pod-client"), "openPodClient")
    .mockRejectedValueOnce(new TypeError("Discovery unavailable"));
  vi.spyOn(
    await import("../src/apps/journal/lib/data/store"),
    "openJournalData",
  ).mockResolvedValueOnce(f.journal);
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  try {
    const connected = new EditableJournal(session, () => ({ online: true, edits: null }));
    await connected.initialize();
    expect(discovery).toHaveBeenCalledExactlyOnceWith(session);
    expect(await connected.list()).toMatchObject([{ url: saved.url }]);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("opens from saved Solid reads only, even when the queue is unavailable", async () => {
  const f = await fixture();
  const saved = await f.journal.save(data);
  const reads: string[] = [];
  const edits = editSession(new AbortController().signal);
  const cached = new EditableJournal(
    {
      ...f.session,
      mode: "solid",
      publicFetch: f.fetch,
      fetch(input, init) {
        reads.push(init?.method ?? "GET");
        return f.fetch(input, init);
      },
    },
    () => ({ online: false, edits }),
  );
  const store = vi.spyOn(await import("../src/apps/journal/lib/data/store"), "openJournalData");
  store.mockResolvedValueOnce(f.journal);
  await cached.initialize();
  await cached.register();
  const original = queue.ready;
  const unavailable = Promise.reject(new Error("Storage unavailable"));
  Object.defineProperty(queue, "ready", { configurable: true, value: unavailable });
  try {
    expect(await cached.list()).toMatchObject([{ url: saved.url }]);
  } finally {
    Object.defineProperty(queue, "ready", { configurable: true, value: original });
  }
  expect(reads).toEqual([]);
  const cold = new EditableJournal(
    {
      ...f.session,
      mode: "solid",
      publicFetch: f.fetch,
      fetch: vi.fn().mockRejectedValue(new TypeError("Offline")),
    },
    () => ({ online: false, edits }),
  );
  await cold.initialize();
  await expect(cold.list()).resolves.toEqual([]);
});

it("keeps an interrupted edit and recognises its missing reply without rewriting it", async () => {
  const f = await fixture();
  const current = await f.journal.save(data);
  const edits = editSession(new AbortController().signal);
  const sent: string[] = [];
  const live = new EditableJournal(
    {
      ...f.session,
      fetch: async (input, init) => {
        const result = await f.session.fetch(input, init);
        if (init?.method === "PUT" && String(input) === current.url) {
          sent.push(String(input));
          throw new TypeError("Lost reply");
        }
        return result;
      },
    },
    () => ({ online: true, edits }),
  );
  await live.initialize();
  const next = { ...data, text: "Blue sky" };
  const pending = await live.save(next, current);
  expect(sent).toEqual([current.url]);
  expect(isWaitingEntry(pending)).toBe(true);
  const written = await f.journal.read(current.url);
  expect(written.text).toBe(next.text);
  await f.sync();
  expect(queue.pending()).toEqual([]);
  expect(await f.journal.read(current.url)).toEqual(written);
});

it.each([
  "network",
  "forbidden",
] as const)("handles %s arriving as a list goes offline", async (reason) => {
  const f = await fixture();
  const saved = await f.journal.save(data);
  const model = await import("../src/apps/journal/lib/data/store");
  vi.spyOn(model, "openJournalData").mockResolvedValueOnce(f.journal);
  let online = true;
  const live = new EditableJournal(f.session, () => ({ online, edits: null }));
  await live.initialize();
  expect(await live.list()).toMatchObject([{ url: saved.url }]);
  const error = new StorageError(reason, { url: f.journal.container, method: "GET" });
  vi.spyOn(f.journal, "list").mockImplementationOnce(async () => {
    online = false;
    throw error;
  });
  if (reason === "network") expect(await live.list()).toMatchObject([{ url: saved.url }]);
  else await expect(live.list()).rejects.toBe(error);
  expect(await live.list()).toHaveLength(reason === "network" ? 1 : 0);
});

it("refreshes the waiting entry during reconnection and leaves unrelated or unreadable work alone", async () => {
  const f = await fixture();
  const edits = editSession(new AbortController().signal);
  let online = false;
  const reconnect = vi.spyOn(edits.adapter, "reconnected").mockRejectedValue(new Error("Waiting"));
  const local = new EditableJournal(f.session, () => ({ online, edits }));
  await queue.enqueue({ op: "write", url: `${DEMO_ROOT}other.ttl`, body: "Unrelated" });
  const first = await local.stage(data, undefined, []);
  if (!first) throw new Error("Missing entry");
  online = true;
  const last = await local.stage({ ...data, text: "And a squirrel" }, first, []);
  expect(reconnect).toHaveBeenCalledOnce();
  online = false;
  const body = vi.spyOn(queue, "localBody");
  body.mockResolvedValueOnce(null);
  expect(await local.list()).toEqual([last]);
  body.mockResolvedValueOnce(new Uint8Array([1]));
  expect(await local.list()).toEqual([last]);
  expect(queue.pending()).toHaveLength(3);
});

it("prepares a first private journal on reconnect, then leaves its access alone", async () => {
  const changes: string[] = [];
  const f = await fixture(async (url, init, send) => {
    if (/\.acl$/.test(url) && init.method === "PUT") changes.push(url);
    return send();
  }, false);
  const first = await keepEntry(owner, queue, data, undefined, []);
  expect(changes).toEqual([]);
  await f.sync();
  expect(queue.pending()).toEqual([]);
  expect((await f.journal.read(first.url)).text).toBe(words);
  expect(changes).toEqual([`${DEMO_ROOT}journal/.acl`]);
  await keepEntry(owner, queue, { ...data, text: "Another day" }, undefined, []);
  await f.sync();
  expect(queue.pending()).toEqual([]);
  expect(changes).toEqual([`${DEMO_ROOT}journal/.acl`]);
});

it.each([
  "folder",
  "access",
  "verify",
])("keeps the words off the pod when first use fails at %s", async (step) => {
  const writes: string[] = [];
  let changed = false;
  const folder = `${DEMO_ROOT}journal/`;
  const f = await fixture(async (url, init, send) => {
    if (init.method === "PUT" || init.method === "DELETE") writes.push(url);
    if (step === "folder" && url === folder && init.method === "PUT")
      return new Response(null, { status: 403 });
    if (url === `${folder}.acl`) {
      if (step === "verify" && changed) return new Response(null, { status: 403 });
      if (init.method === "PUT") {
        changed = true;
        if (step === "access") return new Response(null, { status: 403 });
      }
    }
    return send();
  }, false);
  const entry = await keepEntry(owner, queue, data, undefined, []);
  await f.sync();
  expect(queue.pending()).toHaveLength(1);
  expect(writes).not.toContain(entry.url);
  expect(f.pod.has(entry.url)).toBe(false);
  expect(writes).toContain(step === "folder" ? folder : `${folder}.acl`);
});

it.each(["upload", "verify", "delete"])("protects a queued photo when %s fails", async (step) => {
  let uploaded = false;
  const deletes: { url: string; etag: string | null }[] = [];
  const f = await fixture(async (url, init, send) => {
    if (url.endsWith(".png") && init.method === "PUT") {
      if (step === "upload") return new Response(null, { status: 403 });
      uploaded = true;
    }
    if (uploaded && url.endsWith(".acl")) return new Response(null, { status: 403 });
    if (init.method === "DELETE") {
      deletes.push({ url, etag: new Headers(init.headers).get("If-Match") });
      if (step === "delete") return new Response(null, { status: 403 });
    }
    return send();
  });
  const entry = await keepEntry(owner, queue, data, undefined, [
    new Blob(["pic"], { type: "image/png" }),
  ]);
  await f.sync();
  const [item] = queue.pending();
  if (!item) throw new Error("The change should still be waiting");
  expect(decodeEntry(owner, entry.url, await queue.localBody(item.id)).entry.text).toBe(words);
  expect(f.pod.has(entry.url)).toBe(false);
  expect(deletes).toEqual(
    step === "upload" ? [] : [{ url: entry.images?.[0], etag: expect.stringMatching(/^".+"$/) }],
  );
  if (step === "delete") expect(item.error).toContain("other people may be able to see it");
});

it("restores an entry with a photo and sends the later edit only after the first one", async () => {
  const f = await fixture();
  const photo = new Blob(["picture"], { type: "image/jpeg" });
  const first = await keepEntry(owner, queue, data, undefined, [photo]);
  expect(isWaitingEntry(first)).toBe(true);
  expect(first.images?.[0]).toMatch(/\.jpg$/);
  const second = await keepEntry(owner, queue, { ...first, text: "Another walk" }, first, []);
  expect(second.url).toBe(first.url);
  queue.close();
  queue = open();
  await queue.ready;
  f.register();
  const [item] = queue.pending();
  expect(item?.label).toEqual("Journal entry");
  expect(JSON.stringify(queue.pending())).not.toContain(words);
  if (!item) throw new Error("Missing entry");
  const restored = decodeEntry(owner, first.url, await queue.localBody(item.id));
  expect(restored.entry).toEqual(first);
  expect(await restored.pictures[0]?.blob.text()).toBe("picture");
  await f.sync();
  expect(queue.pending()).toEqual([]);
  const list = await f.journal.list();
  expect(list).toHaveLength(1);
  expect(list[0]).toMatchObject({ url: first.url, text: "Another walk", images: first.images });
  expect(await (await f.journal.photo(first.images?.[0] as string)).text()).toBe("picture");
});

it.each([
  "mine",
  "theirs",
  "both",
] as const)("stops at a changed version, then keeps %s", async (choice) => {
  const f = await fixture();
  const original = await f.journal.save(data);
  await keepEntry(owner, queue, { ...data, text: "Mine" }, original, []);
  await f.journal.save({ ...data, text: "Theirs" }, original);
  await f.sync();
  expect((await f.journal.read(original.url)).text).toBe("Theirs");
  expect(queue.conflicts()).toHaveLength(1);
  const conflict = queue.conflicts()[0];
  if (!conflict) throw new Error("Missing conflict");
  await queue.resolve(conflict.id, choice);
  expect(queue.pending()).toEqual([]);
  expect((await f.journal.list()).map((entry) => entry.text).sort()).toEqual(
    choice === "both" ? ["Mine", "Theirs"] : [choice === "mine" ? "Mine" : "Theirs"],
  );
});

it("recovers lost answers without creating another entry or photo", async () => {
  let lost = false;
  const f = await fixture(async (url, init, send) => {
    const response = await send();
    if (
      !lost &&
      url.endsWith(".ttl") &&
      init.method === "PUT" &&
      new Headers(init.headers).has("If-Match")
    ) {
      lost = true;
      throw new TypeError("Offline");
    }
    return response;
  });
  const entry = await keepEntry(owner, queue, data, undefined, [
    new Blob(["picture"], { type: "image/png" }),
  ]);
  await f.sync();
  expect(lost).toBe(true);
  expect(queue.pending()).toHaveLength(1);
  await f.sync();
  expect(queue.pending()).toEqual([]);
  expect((await f.journal.list()).map((item) => item.url)).toEqual([entry.url]);
});

it("does not send when the fresh permission check fails", async () => {
  const writes: string[] = [];
  const f = await fixture(async (url, init, send) => {
    if (url.endsWith(".acl")) return new Response(null, { status: 403 });
    if (["POST", "PUT", "PATCH", "DELETE"].includes(init.method ?? "GET")) writes.push(url);
    return send();
  });
  await keepEntry(owner, queue, data, undefined, []);
  await f.sync();
  expect(writes).toEqual([]);
  expect(queue.pending()).toMatchObject([{ status: "failed" }]);
});

async function deliveryFor(entry: JournalEntry): Promise<GuardedDelivery> {
  const row = queue.pending().findLast(({ url }) => url === entry.url);
  if (!row) throw new Error("No waiting entry");
  const body = await queue.localBody(row.id);
  const { revision, original } = decodeEntry(owner, entry.url, body);
  return {
    op: row.op,
    url: entry.url,
    purpose: "replay",
    body,
    assertions: { url: entry.url, revision },
    ...(row.container ? { container: row.container } : {}),
    ...(original && !original.previous ? { ifMatch: original.etag } : {}),
  };
}

it("compares the words only on request and tells the person about saved photos", async () => {
  const f = await fixture();
  const review = (entry: JournalEntry, body: Uint8Array | null, demo = true) =>
    reviewJournal(owner, entry.url, body, f.storage, f.fetch, demo, new AbortController().signal);
  const photo = new Blob(["garden"], { type: "image/jpeg" });
  const one = await f.journal.attach(photo);
  const theirs = await f.journal.save({ text: "Outside", created: data.created, images: [one] });
  const mine = await keepEntry(owner, queue, { ...data, title: "My walk", images: [one] }, theirs, [
    photo,
  ]);
  const { body } = await deliveryFor(mine);
  expect(await review(mine, body)).toMatchObject({
    mine: `My walk\n${words}\ngood\nAfternoon\nWalk\n2 photos`,
    theirs: "Outside\n1 photo",
    etag: theirs.etag,
    canCopy: true,
  });
  const fresh = await keepEntry(owner, queue, data, undefined, []);
  const second = await deliveryFor(fresh);
  const unavailable = await review(fresh, second.body, false);
  expect(unavailable.mine).toContain(words);
  expect(unavailable.theirs).toBeUndefined();
  expect(unavailable.etag).toBeUndefined();
  expect(queue.pending()).toHaveLength(2);
  expect(await f.journal.read(theirs.url)).toEqual(theirs);
});

it("refuses a changed operation, revision, folder, storage, version or photo reference before a request", async () => {
  const f = await fixture();
  const entry = await f.journal.save(data);
  const mine = await keepEntry(owner, queue, { ...data, text: "Mine" }, entry, [
    new Blob(["garden"], { type: "image/png" }),
  ]);
  const current = await deliveryFor(mine);
  const send = journalReplay(owner, f.fetch, true);
  const signal = new AbortController().signal;
  const ctx = { storage: f.storage, signal };
  vi.mocked(f.fetch).mockClear();
  for (const edit of [
    { assertions: { url: mine.url, revision: "other" } },
    { url: `${mine.url}.acl` },
    { op: "delete" },
    { ifMatch: '"another"' },
    { purpose: "resolve-mine", ifMatch: "*" },
    { purpose: "resolve-both", container: DEMO_ROOT },
  ] satisfies Partial<GuardedDelivery>[])
    await expect(send({ ...current, ...edit }, ctx)).rejects.toThrow("does not match");
  await expect(
    send(current, { ...ctx, storage: { ...f.storage, root: `${DEMO_ROOT}other/` } }),
  ).rejects.toThrow("does not match");
  if (!current.body) throw new Error("Missing bytes");
  const split = current.body.indexOf(10);
  const record = JSON.parse(new TextDecoder().decode(current.body.slice(0, split)));
  record.data.images = [];
  const corrupt = new Uint8Array([
    ...new TextEncoder().encode(JSON.stringify(record)),
    ...current.body.slice(split),
  ]);
  await expect(send({ ...current, body: corrupt }, ctx)).rejects.toThrow("safely");
  expect(f.fetch).not.toHaveBeenCalled();
});

it("doesn't send a later queued version over a separately changed or missing earlier version", async () => {
  const f = await fixture();
  const original = await f.journal.save(data);
  const first = await keepEntry(owner, queue, { ...data, text: "First" }, original, []);
  const second = await keepEntry(owner, queue, { ...data, text: "Second" }, first, []);
  const changed = await f.journal.save({ ...data, text: "Different" }, original);
  const send = journalReplay(owner, f.fetch, true);
  const ctx = { storage: f.storage, signal: new AbortController().signal };
  const next = await deliveryFor(second);
  await expect(send(next, ctx)).rejects.toMatchObject({ code: "precondition-failed" });
  expect((await f.journal.read(original.url)).text).toBe("Different");
  await f.journal.remove(changed);
  await expect(send(next, ctx)).rejects.toMatchObject({ code: "precondition-failed" });
  expect(await f.journal.list()).toHaveLength(0);
});

it("does not initialise the folder when it could not check it, even on first use", async () => {
  const f = await fixture();
  const entry = await keepEntry(owner, queue, data, undefined, []);
  const error = new StorageError("forbidden", {
    url: f.journal.container,
    method: "HEAD",
    status: 403,
  });
  const storage = { ...f.storage, head: vi.fn().mockRejectedValue(error), create: vi.fn() };
  const send = journalReplay(owner, f.fetch, true);
  await expect(
    send(await deliveryFor(entry), { storage, signal: new AbortController().signal }),
  ).rejects.toBe(error);
  expect(storage.create).not.toHaveBeenCalled();
});

it.each([
  "missing",
  "weak",
  "forbidden",
])("keeps the edit when a journal entry is %s at delivery", async (condition) => {
  const f = await fixture();
  const current = await f.journal.save(data);
  const pending = await keepEntry(owner, queue, { ...data, text: "A new walk" }, current, []);
  const storage: typeof f.storage = {
    ...f.storage,
    async readRdf(url, options) {
      if (url === current.url && condition === "missing")
        throw new StorageError("not-found", { url, method: "GET", status: 404 });
      const answer = await f.storage.readRdf(url, options);
      return url === current.url ? { ...answer, etag: 'W/"shared"' } : answer;
    },
    async head(url, options) {
      if (url === current.url && condition === "forbidden")
        throw new StorageError("forbidden", { url, method: "HEAD", status: 403 });
      return f.storage.head(url, options);
    },
    write: vi.fn(),
  };
  const send = journalReplay(owner, f.fetch, true);
  const result = send(await deliveryFor(pending), {
    storage,
    signal: new AbortController().signal,
  });
  if (condition === "forbidden") await expect(result).rejects.toThrow("verify private");
  else await expect(result).rejects.toMatchObject({ code: "precondition-failed" });
  expect(storage.write).not.toHaveBeenCalled();
  expect(queue.pending()).toHaveLength(1);
  expect((await f.journal.read(current.url)).text).toBe(words);
});

it.each([
  "entry",
  "photo",
])("never cleans up or replaces a %s with a weak validator", async (kind) => {
  let uploaded = false;
  const f = await fixture(async (url, init, send) => {
    if (url.endsWith(".png") && init.method === "PUT") uploaded = true;
    if (uploaded && url.endsWith(".acl")) return new Response(null, { status: 403 });
    return send();
  });
  const photos = kind === "photo" ? [new Blob(["garden"], { type: "image/png" })] : [];
  await keepEntry(owner, queue, data, undefined, photos);
  const weak = 'W/"weak"';
  const storage: typeof f.storage = {
    ...f.storage,
    async create(parent, body, options) {
      const created = await f.storage.create(parent, body, options);
      return { ...created, etag: weak, etagSource: "response" };
    },
    async read(url, options) {
      const read = await f.storage.read(url, options);
      return url.endsWith(".ttl") ? { ...read, etag: weak } : read;
    },
    write: vi.fn(),
    delete: vi.fn(),
  };
  await queue.replay(storage);
  expect(queue.pending()).toHaveLength(1);
  expect(storage.write).not.toHaveBeenCalled();
  expect(storage.delete).not.toHaveBeenCalled();
  if (kind === "photo")
    expect(queue.pending()[0]?.error).toContain("other people may be able to see it");
  else expect(queue.conflicts()).toHaveLength(1);
});

it("will not use a photo that happens to have the same address or an unrelated reservation", async () => {
  const f = await fixture();
  const photo = new Blob(["photo"], { type: "image/png" });
  const mine = await keepEntry(owner, queue, data, undefined, [photo]);
  const first = mine.images?.[0];
  if (!first) throw new Error("Missing photo");
  await f.storage.create(f.journal.container, new Blob(["other"]), {
    exactUrl: first,
    contentType: "image/png",
  });
  await f.sync();
  expect(queue.conflicts()).toHaveLength(1);
  expect(await (await f.journal.photo(first)).text()).toBe("other");
  expect(f.pod.has(mine.url)).toBe(false);
  const other = await keepEntry(owner, queue, data, undefined, []);
  await f.storage.create(f.journal.container, "", {
    exactUrl: other.url,
    contentType: "text/turtle",
  });
  const send = journalReplay(owner, f.fetch, true);
  await expect(
    send(await deliveryFor(other), { storage: f.storage, signal: new AbortController().signal }),
  ).rejects.toMatchObject({ code: "precondition-failed" });
  expect(await (await f.storage.read(other.url)).text()).toBe("");
});

it("refuses unreliable versions, non-entry destinations and unreadable local records", async () => {
  const url = `${DEMO_ROOT}journal/a.ttl`;
  for (const etag of [null, "*", 'W/"weak"', '"one", "two"'])
    await expect(keepEntry(owner, queue, data, { ...data, url, etag }, [])).rejects.toThrow(
      "Reload",
    );
  const outside: JournalEntry = { ...data, url: `${DEMO_ROOT}notes/a.ttl`, etag: '"one"' };
  await expect(keepEntry(owner, queue, data, outside, [])).rejects.toThrow("safely");
  for (const body of [null, new Uint8Array(), new TextEncoder().encode("{}\n")])
    expect(() => decodeEntry(owner, url, body)).toThrow("safely");
  const entry = await keepEntry(owner, queue, data, undefined, []);
  const row = queue.pending()[0];
  if (!row) throw new Error("Missing entry");
  const body = await queue.localBody(row.id);
  for (const other of [
    { ...owner, webId: "someone else" },
    { ...owner, storageUrl: "https://elsewhere.example/" },
  ])
    expect(() => decodeEntry(other, entry.url, body)).toThrow("safely");
  expect(() => decodeEntry(owner, url, body)).toThrow("safely");
  expect(() => decodeEntry(owner, entry.url, new Uint8Array([...(body ?? []), 1]))).toThrow(
    "safely",
  );
});
