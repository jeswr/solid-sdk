// AUTHORED-BY GPT-6.3 Astra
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
import { JournalController } from "../src/apps/journal/state/journal-controller";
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
  const register = () =>
    queue.registerDelegate(JOURNAL_REPLAY, journalReplay(owner, fetch, true, queue));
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
  // Recently deleted moves an entry itself, so it must meet the same refusals.
  const move = vi.fn(async () => {});
  await expect(cold.moveAway(original, move)).rejects.toThrow("Reconnect");
  await expect(cold.moveAway(entry, move)).rejects.toThrow("Wait");
  expect(move).not.toHaveBeenCalled();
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
  if (step === "delete") {
    expect(item.error).toContain("other people may be able to see it");
    expect(item.error).toContain("You don't have access.");
  }
});

it("reports a connected 403 during photo clean-up and keeps the file available for retry", async () => {
  let uploaded = "";
  let refused = true;
  const deletes: string[] = [];
  const f = await fixture(async (url, init, send) => {
    if (url.endsWith(".png") && init.method === "PUT") uploaded = url;
    if (refused && uploaded && url.endsWith(".acl")) return new Response(null, { status: 403 });
    if (init.method === "DELETE") {
      deletes.push(url);
      return new Response(null, { status: 403 });
    }
    return send();
  });
  const connected = await openJournalData({ ...f.session, fetch: f.fetch });
  await connected.initialize();
  const controller = new JournalController(connected, vi.fn());
  const picture = new Blob(["a photograph"], { type: "image/png" });
  controller.save(data, undefined, [picture]);
  await controller.settled();
  const first = uploaded;
  expect(deletes).toEqual([first]);
  const [failure] = controller.getSnapshot().failed;
  expect(failure?.photos?.[0]).toBe(picture);
  expect(failure?.privacyMessage).toBe("You don't have access.");
  expect(controller.getSnapshot().unverifiedPhotos).toEqual([first]);
  refused = false;
  controller.retryFailed();
  await controller.settled();
  expect(controller.getSnapshot().failed).toEqual([]);
  expect(uploaded).not.toBe(first);
  expect(await f.journal.list()).toMatchObject([{ text: words, images: [uploaded] }]);
  expect(controller.getSnapshot().unverifiedPhotos).toEqual([first]);
  expect(deletes).toEqual([first]);
});

it("keeps the original photo through refused clean-up, restart and a later successful replay", async () => {
  let uploaded = "";
  let refused = true;
  const deletes: string[] = [];
  const f = await fixture(async (url, init, send) => {
    if (url.endsWith(".png") && init.method === "PUT") uploaded = url;
    if (refused && uploaded && url.endsWith(".acl")) return new Response(null, { status: 403 });
    if (init.method === "DELETE") {
      deletes.push(url);
      return new Response(null, { status: 403 });
    }
    return send();
  });
  const first = await keepEntry(owner, queue, data, undefined, [
    new Blob(["a photograph"], { type: "image/png" }),
  ]);
  await f.sync();
  expect(deletes).toEqual([uploaded]);
  expect(f.pod.has(first.url)).toBe(false);
  queue.close();
  queue = open();
  await queue.ready;
  f.register();
  await f.sync();
  const [item] = queue.pending();
  if (!item) throw new Error("The edit was lost during restart");
  expect(item.error).toContain(uploaded);
  const local = decodeEntry(owner, first.url, await queue.localBody(item.id));
  expect(await local.pictures[0]?.blob.text()).toBe("a photograph");
  refused = false;
  await queue.retry(item.id);
  expect(queue.pending()).toEqual([]);
  expect(await f.journal.list()).toMatchObject([{ text: words, images: [uploaded] }]);
  expect(await (await f.journal.photo(uploaded)).text()).toBe("a photograph");
  expect(deletes).toEqual([uploaded]);
});

it("protects a replacement on a connected photo upload through the same Journal store", async () => {
  const deletes: string[] = [];
  let uploaded = "";
  const f = await fixture(async (url, init, send) => {
    if (url.endsWith(".png") && init.method === "PUT") {
      const answer = await send();
      uploaded = url;
      answer.headers.delete("ETag");
      await f.pod.fetch(url, {
        method: "PUT",
        headers: { "Content-Type": "image/png" },
        body: "dog",
      });
      return answer;
    }
    if (uploaded && url.endsWith(".acl")) return new Response(null, { status: 403 });
    if (init.method === "DELETE") deletes.push(url);
    return send();
  });
  const connected = new EditableJournal({ ...f.session, fetch: f.fetch }, () => ({
    edits: null,
    online: true,
  }));
  await connected.initialize();
  await expect(connected.attach(new Blob(["cat"], { type: "image/png" }))).rejects.toThrow(
    "other people may be able to see it",
  );
  expect(deletes).toEqual([]);
  expect(await (await f.pod.fetch(uploaded)).text()).toBe("dog");
});

it.each([
  "unchanged",
  "replaced",
  "unreadable",
  "changed before DELETE",
])("checks the uploaded picture itself before cleanup after a PUT without an ETag (%s)", async (step) => {
  let uploaded = false;
  const deletes: string[] = [];
  const f = await fixture(async (url, init, send) => {
    if (url.endsWith(".png") && init.method === "PUT") {
      const response = await send();
      uploaded = true;
      if (step === "replaced") await replace(url);
      response.headers.delete("ETag");
      return response;
    }
    if (uploaded && url.endsWith(".acl")) return new Response(null, { status: 403 });
    if (url.endsWith(".png") && (init.method ?? "GET") === "GET" && step === "unreadable")
      return new Response(null, { status: 403 });
    if (init.method === "DELETE") {
      deletes.push(url);
      if (step === "changed before DELETE") await replace(url);
    }
    return send();
  });
  const replace = async (url: string) => {
    expect(
      (
        await f.pod.fetch(url, {
          method: "PUT",
          body: "dog",
          headers: { "Content-Type": "image/png" },
        })
      ).ok,
    ).toBe(true);
  };
  const mine = await keepEntry(owner, queue, data, undefined, [
    new Blob(["cat"], { type: "image/png" }),
  ]);
  const photo = mine.images?.[0];
  if (!photo) throw new Error("No photo");
  await f.sync();
  expect(uploaded).toBe(true);
  expect(queue.pending()).toHaveLength(1);
  expect(f.pod.has(mine.url)).toBe(false);
  expect(deletes).toEqual(step === "unchanged" || step === "changed before DELETE" ? [photo] : []);
  if (step === "unchanged") expect(f.pod.has(photo)).toBe(false);
  else {
    expect(await (await f.pod.fetch(photo)).text()).toBe(step === "unreadable" ? "cat" : "dog");
    expect(queue.pending()[0]?.error).toContain("other people may be able to see it");
  }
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

it("can show a failed journal change for local recovery without reading the pod", async () => {
  const f = await fixture();
  const first = await keepEntry(owner, queue, data, undefined, []);
  vi.mocked(f.fetch).mockClear();
  const review = await reviewJournal(
    owner,
    first.url,
    (await deliveryFor(first)).body,
    null,
    f.fetch,
    true,
    new AbortController().signal,
  );
  expect(review.mine).toContain(words);
  expect(review.theirs).toBeUndefined();
  expect(f.fetch).not.toHaveBeenCalled();
});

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

it.each(["photo", "entry"])("will not delete or fill a renamed %s during replay", async (kind) => {
  let uploaded = false;
  const f = await fixture(async (url, _init, send) => {
    if (uploaded && url.endsWith(".acl")) return new Response(null, { status: 403 });
    return send();
  });
  const photos = kind === "photo" ? [new Blob(["photo"], { type: "image/png" })] : [];
  const entry = await keepEntry(owner, queue, data, undefined, photos);
  const name = kind === "photo" ? "other.png" : "other.ttl";
  const storage: typeof f.storage = {
    ...f.storage,
    async create(parent, body, options) {
      const answer = await f.storage.create(parent, kind === "photo" ? body : "", {
        ...options,
        name,
      });
      uploaded = kind === "photo";
      return answer;
    },
    write: vi.fn(),
    delete: vi.fn(),
  };
  await queue.replay(storage);
  expect(queue.pending()).toHaveLength(1);
  expect(storage.write).not.toHaveBeenCalled();
  expect(storage.delete).not.toHaveBeenCalled();
  expect(f.pod.has(entry.url)).toBe(false);
  expect(f.pod.has(f.journal.container + name)).toBe(true);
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

it.each([
  "mine",
  "both",
] as const)("retains the next version's photos when the earlier change was discarded (%s)", async (choice) => {
  const f = await fixture();
  const original = await f.journal.save(data);
  const first = await keepEntry(owner, queue, { ...data, text: "My first version" }, original, [
    new Blob(["picture to keep"], { type: "image/jpeg" }),
    new Blob(["removed"], { type: "image/png" }),
  ]);
  const image = first.images?.find((url) => url.endsWith(".jpg"));
  if (!image) throw new Error("No photo");
  await keepEntry(
    owner,
    queue,
    { ...first, images: [image], text: "My second version" },
    first,
    [],
  );
  await f.journal.save({ ...data, text: "Elsewhere" }, original);
  await f.sync();
  const conflict = queue.conflicts()[0];
  if (!conflict) throw new Error("Expected a conflict");
  await queue.resolve(conflict.id, "theirs");
  queue.close();
  queue = open();
  await queue.ready;
  f.register();
  await f.sync();
  const later = queue.conflicts()[0];
  if (!later) throw new Error("Expected another conflict");
  await queue.resolve(later.id, choice);
  expect(queue.pending()).toEqual([]);
  const saved = (await f.journal.list()).find(({ text }) => text === "My second version");
  expect(saved?.images).toEqual([image]);
  expect(await (await f.journal.photo(image)).text()).toBe("picture to keep");
  expect(f.pod.has(first.images?.find((url) => url.endsWith(".png")) as string)).toBe(false);
});

it("does not lose the last photo bytes if an edit landed but its image disappeared before retry", async () => {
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
      throw new TypeError("Reply lost");
    }
    return response;
  });
  const original = await f.journal.save(data);
  const entry = await keepEntry(owner, queue, { ...data, text: "With a photo" }, original, [
    new Blob(["walk"], { type: "image/jpeg" }),
  ]);
  const image = entry.images?.[0];
  if (!image) throw new Error("No photo attached");
  await f.sync();
  expect(queue.pending()).toHaveLength(1);
  expect(f.pod.has(image)).toBe(true);
  const version = (await f.journal.read(entry.url)).etag;
  await f.storage.delete(image, { ifMatch: (await f.storage.head(image)).etag as string });
  await f.sync();
  expect(queue.pending()).toHaveLength(0);
  expect((await f.journal.read(entry.url)).etag).toBe(version);
  expect(await (await f.journal.photo(image)).text()).toBe("walk");
});

it("doesn't let a later edit block retry of a failed first entry", async () => {
  let refused = true;
  const f = await fixture(async (url, init, send) =>
    refused && init.method === "PUT" && url.endsWith(".jpg")
      ? new Response(null, { status: 403 })
      : send(),
  );
  const first = await keepEntry(owner, queue, data, undefined, [
    new Blob(["walk"], { type: "image/jpeg" }),
  ]);
  await keepEntry(owner, queue, { ...first, text: "Later" }, first, []);
  const other = await keepEntry(owner, queue, { ...data, text: "Another day" }, undefined, []);
  await f.sync();
  expect((await f.journal.read(other.url)).text).toBe("Another day");
  expect(queue.conflicts()).toEqual([]);
  expect(queue.pending().map(({ status }) => status)).toEqual(["failed", "failed"]);
  refused = false;
  await queue.retry(queue.pending()[0]?.id);
  await vi.waitFor(() => expect(queue.pending()).toEqual([]));
  expect((await f.journal.read(first.url)).text).toBe("Later");
  expect(await (await f.journal.photo(first.images?.[0] as string)).text()).toBe("walk");
});

it.each([
  "reply",
  "words",
])("recovers its own interrupted journal reservation on restart (%s)", async (step) => {
  let lost = false;
  const f = await fixture(async (url, init, send) => {
    if (!lost && url.endsWith(".ttl") && init.method === "PUT") {
      const reserving = new Headers(init.headers).has("If-None-Match");
      if (step === "reply" && reserving) {
        await send();
        lost = true;
        throw new TypeError("Reply lost");
      }
      if (step === "words" && !reserving) {
        lost = true;
        throw new TypeError("Closed before saving words");
      }
    }
    return send();
  });
  const entry = await keepEntry(owner, queue, data, undefined, []);
  await f.sync();
  expect(lost).toBe(true);
  expect(queue.pending()).toHaveLength(1);
  expect((await f.storage.readRdf(entry.url)).dataset.size).toBe(0);
  expect(await f.journal.list()).toHaveLength(0);
  queue.close();
  queue = open();
  await queue.ready;
  f.register();
  await f.sync();
  expect(queue.pending()).toEqual([]);
  expect(await f.journal.list()).toMatchObject([{ url: entry.url, text: words }]);
});

it("drops private local photos immediately when the journal session ends", async () => {
  const f = await fixture();
  const onDevice = new AbortController();
  const edits = editSession(onDevice.signal);
  const local = new EditableJournal(f.session, () => ({ online: false, edits }));
  const entry = await local.stage(data, undefined, [
    new Blob(["only local"], { type: "image/png" }),
  ]);
  const photo = entry?.images?.[0];
  if (!photo) throw new Error("No photo");
  await local.list();
  expect(await (await local.photo(photo)).text()).toBe("only local");
  onDevice.abort();
  await expect(local.photo(photo)).rejects.toThrow();
});

it("does not restore a stale private list after a more recent refusal", async () => {
  const f = await fixture();
  const saved = await f.journal.save(data);
  const first = Promise.withResolvers<JournalEntry[]>();
  const started = Promise.withResolvers<void>();
  let online = true;
  vi.spyOn(
    await import("../src/apps/journal/lib/data/store"),
    "openJournalData",
  ).mockResolvedValueOnce(f.journal);
  const journal = new EditableJournal(f.session, () => ({ online, edits: null }));
  await journal.initialize();
  vi.spyOn(f.journal, "list")
    .mockImplementationOnce(() => {
      started.resolve();
      return first.promise;
    })
    .mockRejectedValueOnce(
      new StorageError("forbidden", { url: f.journal.container, method: "GET", status: 403 }),
    );
  const old = journal.list();
  await started.promise;
  await expect(journal.list()).rejects.toMatchObject({ code: "forbidden" });
  first.resolve([saved]);
  expect(await old).toEqual([]);
  online = false;
  expect(await journal.list()).toEqual([]);
});

it("can actually save both versions after a different photo took the original address", async () => {
  const f = await fixture();
  const blob = new Blob(["my photo"], { type: "image/png" });
  const entry = await keepEntry(owner, queue, data, undefined, [blob]);
  const first = entry.images?.[0];
  if (!first) throw new Error("Missing photo");
  await f.storage.create(f.journal.container, new Blob(["other"]), {
    exactUrl: first,
    contentType: "image/png",
  });
  await f.sync();
  const [conflict] = queue.conflicts();
  if (!conflict) throw new Error("Missing photo conflict");
  await queue.resolve(conflict.id, "both");
  const saved = (await f.journal.list())[0];
  expect(saved?.images).toHaveLength(1);
  expect(await (await f.journal.photo(saved?.images?.[0] as string)).text()).toBe("my photo");
  expect(await (await f.journal.photo(first)).text()).toBe("other");
  expect(queue.pending()).toEqual([]);
});

it.each([
  "missing",
  "weak",
])("sends a new entry once when PUT versions are %s but reads have strong versions", async (kind) => {
  const writes: string[] = [];
  const f = await fixture(async (url, init, send) => {
    const answer = await send();
    if (init.method === "PUT" && url.endsWith(".ttl")) {
      const match = new Headers(init.headers).get("If-Match");
      if (match) writes.push(match);
      if (kind === "missing") answer.headers.delete("ETag");
      else answer.headers.set("ETag", 'W/"weak"');
    }
    return answer;
  });
  const mine = await keepEntry(owner, queue, data, undefined, []);
  await f.sync();
  await f.sync();
  expect(queue.pending()).toEqual([]);
  expect(writes).toEqual([expect.stringMatching(/^".+"$/)]);
  expect(await f.journal.list()).toMatchObject([{ url: mine.url, text: words }]);
});

it("uses the normal conditional write if the server normalizes the new reservation to empty Turtle", async () => {
  const f = await fixture();
  await keepEntry(owner, queue, data, undefined, []);
  const storage: typeof f.storage = {
    ...f.storage,
    create(parent, body, options) {
      return f.storage.create(parent, options?.name?.endsWith(".ttl") ? "" : body, options);
    },
  };
  await queue.replay(storage);
  expect(queue.pending()).toEqual([]);
  expect(await f.journal.list()).toMatchObject([{ text: words }]);
});

it("holds an approved edit when both photo names are occupied, then keeps both photos when possible", async () => {
  const f = await fixture();
  const other = await f.journal.attach(new Blob(["older"], { type: "image/png" }));
  const original = await f.journal.save({ ...data, images: [other] });
  const mine = await keepEntry(owner, queue, { ...original, text: "New photo" }, original, [
    new Blob(["my photo"], { type: "image/png" }),
  ]);
  const first = mine.images?.find((url) => url !== other);
  if (!first) throw new Error("Missing new picture");
  const { revision } = decodeEntry(owner, mine.url, (await deliveryFor(mine)).body);
  const alternate = `${f.journal.container}${revision}-${first.slice(f.journal.container.length)}`;
  for (const exactUrl of [first, alternate])
    await f.storage.create(f.journal.container, new Blob(["other"]), {
      exactUrl,
      contentType: "image/png",
    });
  await f.sync();
  const [conflict] = queue.conflicts();
  if (!conflict) throw new Error("Missing photo conflict");
  await expect(queue.resolve(conflict.id, "mine")).rejects.toThrow();
  expect((await f.journal.read(original.url)).text).toBe(words);
  expect(await (await f.journal.photo(alternate)).text()).toBe("other");
  await f.storage.delete(alternate, { ifMatch: (await f.storage.head(alternate)).etag as string });
  await queue.resolve(conflict.id, "mine");
  const saved = await f.journal.read(original.url);
  expect(saved.images).toEqual(expect.arrayContaining([other, alternate]));
  expect(await (await f.journal.photo(alternate)).text()).toBe("my photo");
  expect(await (await f.journal.photo(first)).text()).toBe("other");
  expect(queue.pending()).toEqual([]);
});

it("recovers retained pictures through older queue entries and skips unrelated and already sent rows", async () => {
  const f = await fixture();
  const remote = await f.journal.attach(new Blob(["on the pod"], { type: "image/png" }));
  const first = await keepEntry(owner, queue, { ...data, images: [remote] }, undefined, [
    new Blob(["local"], { type: "image/png" }),
  ]);
  const next = await keepEntry(owner, queue, { ...first, text: "second" }, first, []);
  await keepEntry(owner, queue, { ...next, text: "in flight" }, next, []);
  await keepEntry(owner, queue, data, undefined, []);
  const localBody = vi.spyOn(queue, "localBody");
  const row = queue.pending()[1];
  if (!row) throw new Error("Missing second edit");
  const original = await queue.localBody(row.id);
  if (!original) throw new Error("Missing second edit body");
  const header = JSON.parse(new TextDecoder().decode(original.slice(0, original.indexOf(10))));
  delete header.reservation;
  header.files = [];
  localBody
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(new TextEncoder().encode(`${JSON.stringify(header)}\n`));
  const fresh = await keepEntry(owner, queue, { ...next, text: "third" }, next, []);
  const restored = decodeEntry(owner, fresh.url, (await deliveryFor(fresh)).body);
  expect(restored.pictures).toHaveLength(1);
  expect(await restored.pictures[0]?.blob.text()).toBe("local");
});

it("does not deliver an offline list to a signed-out account, even when reading is in progress", async () => {
  const f = await fixture();
  const edits = editSession(new AbortController().signal);
  let active = true;
  const journal = new EditableJournal({ ...f.session, active: () => active }, () => ({
    online: false,
    edits,
  }));
  await keepEntry(owner, queue, data, undefined, []);
  const reading = journal.list();
  active = false;
  expect(await reading).toEqual([]);
  expect(await journal.list()).toEqual([]);
});

it("keeps a fresh private list after an outdated request fails", async () => {
  const f = await fixture();
  const saved = await f.journal.save(data);
  let online = true;
  vi.spyOn(
    await import("../src/apps/journal/lib/data/store"),
    "openJournalData",
  ).mockResolvedValueOnce(f.journal);
  const journal = new EditableJournal(f.session, () => ({ online, edits: null }));
  await journal.initialize();
  const old = Promise.withResolvers<JournalEntry[]>();
  vi.spyOn(f.journal, "list").mockReturnValueOnce(old.promise).mockResolvedValueOnce([saved]);
  const stale = journal.list();
  expect(await journal.list()).toEqual([saved]);
  old.reject(new Error("No answer"));
  await expect(stale).rejects.toThrow("No answer");
  online = false;
  expect(await journal.list()).toEqual([saved]);
});
