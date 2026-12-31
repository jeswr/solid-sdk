// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// Uploading many files: order, pausing, a lost connection, a closed page and duplicates. The queue
// runs against a pretend pod, and keeps its files in a real (in-memory) IndexedDB.
import "./drive-ui-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { timeLeft } from "../src/apps/photos/components/upload-panel";
import { isTransient, UploadQueue, type UploadWork } from "../src/apps/photos/state/upload-queue";
import { uploadStore } from "../src/apps/photos/state/upload-store";
import { explainUpload, uploadFetch } from "../src/apps/photos/state/upload-work";
import { settleCopies } from "../src/lib/session/device-databases";
import { exclusiveLocks } from "./drive-locks";

const ME = "https://me.example/#me";
const POD = "https://me.example/";
const file = (name: string, size = 10) =>
  new File([new Uint8Array(size)], name, { type: "image/jpeg" });
const queues: UploadQueue[] = [];

beforeEach(() => {
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: exclusiveLocks(20_000, { query: true }),
  });
});
afterEach(() => {
  for (const queue of queues.splice(0)) queue.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const stored = async () => {
  const store = uploadStore(ME, POD);
  const all = await store.all();
  store.close();
  return all;
};

function setup(overrides: Partial<UploadWork> = {}) {
  /** Uploads on their way, by name, for the test to answer. */
  const sent = new Map<string, (answer: "ok" | Error) => void>();
  const order: string[] = [];
  const library: string[] = [];
  const idle = vi.fn();
  const queue = new UploadQueue(
    {
      upload: ({ id, name }) =>
        new Promise((resolve) => {
          order.push(name);
          sent.set(name, (answer) =>
            resolve(
              answer === "ok"
                ? { ok: true, id, url: `${POD}${id}` }
                : { ok: false, id, error: answer },
            ),
          );
        }),
      duplicate: async () => false,
      recover: async () => false,
      uploaded: async (url) => {
        library.push(url);
      },
      idle,
      explain: (error) => (error as Error).message,
      parallel: 3,
      store: uploadStore(ME, POD),
      ...overrides,
    },
    "test-uploads",
  );
  queues.push(queue);
  const statuses = () => queue.snapshot().items.map(({ status }) => status);
  const answer = async (name: string, value: "ok" | Error = "ok") => {
    await vi.waitFor(() => expect(sent.has(name)).toBe(true));
    sent.get(name)?.(value);
    sent.delete(name);
  };
  return { queue, sent, order, library, idle, statuses, answer };
}
const status = (value: number) => Object.assign(new Error(`HTTP ${value}`), { status: value });

it("sends the first file alone and then a few at a time, and says when all are there", async () => {
  // Two first uploads at once would both try to set up the private folders.
  const s = setup();
  s.queue.add(
    ["a", "b", "c", "d", "e"].map((name) => file(name)),
    true,
  );
  expect(s.order).toEqual([]);
  s.queue.start();
  await vi.waitFor(() => expect(s.order).toEqual(["a"]));
  await s.answer("a");
  await vi.waitFor(() => expect(s.order).toEqual(["a", "b", "c", "d"]));
  expect(s.queue.busy).toBe(true);
  for (const name of ["b", "c", "d", "e"]) await s.answer(name);
  await vi.waitFor(() => expect(s.statuses()).toEqual(Array(5).fill("done")));
  await vi.waitFor(() => expect(s.idle).toHaveBeenCalledTimes(1));
  expect(s.library).toHaveLength(5);
  expect(s.queue.busy).toBe(false);
  s.queue.dismiss();
  expect(s.statuses()).toEqual([]);
});

it("gives files sent side by side times in the order in which they were chosen", async () => {
  // Each used to take the time at which it was sent, so photos without a date changed places.
  const added = new Map<string, number>();
  const s = setup({
    upload: async (sent) => {
      added.set(sent.name, sent.added.getTime());
      return { ok: true, id: sent.id, url: `${POD}${sent.id}` };
    },
  });
  const names = Array.from({ length: 1_200 }, (_, index) => `${index}`);
  s.queue.add(
    names.map((name) => file(name, 1)),
    true,
  );
  s.queue.start();
  await vi.waitFor(() => expect(added.size).toBe(names.length), { timeout: 15_000 });
  const times = names.map((name) => added.get(name) as number);
  expect(times).toEqual([...times].sort((a, b) => a - b));
  expect(new Set(times).size).toBe(names.length);
}, 20_000);

it("pauses after the file on its way, goes on, and stops", async () => {
  const s = setup();
  s.queue.start();
  s.queue.add([file("a"), file("b"), file("c")], true);
  await vi.waitFor(() => expect(s.order).toEqual(["a"]));
  s.queue.pause();
  await s.answer("a");
  await vi.waitFor(() => expect(s.statuses()).toEqual(["done", "queued", "queued"]));
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(s.order).toEqual(["a"]);
  expect(s.queue.busy).toBe(false);
  s.queue.resume();
  await vi.waitFor(() => expect(s.order).toEqual(["a", "b", "c"]));
  s.queue.pause();
  s.queue.add([file("d")], true);
  s.queue.stop();
  expect(s.statuses()).toEqual(["done", "uploading", "uploading"]);
  await s.answer("b");
  await s.answer("c");
  await vi.waitFor(() => expect(s.idle).toHaveBeenCalled());
  expect(s.order).not.toContain("d");
});

it.each([
  "before",
  "after",
])("does not restart a file that failed %s Stop until the person chooses Try again", async (when) => {
  const s = setup();
  s.queue.add([file("a"), file("b")], true);
  s.queue.start();
  await vi.waitFor(() => expect(s.order).toEqual(["a"]));
  await vi.waitFor(async () => expect((await stored()).kept).toHaveLength(2));
  if (when === "before") {
    await s.answer("a", status(507));
    await vi.waitFor(() => expect(s.statuses()).toEqual(["failed", "queued"]));
  }
  s.queue.stop();
  if (when === "after") await s.answer("a", status(503));
  await vi.waitFor(() => expect(s.statuses()).toEqual(["failed"]));
  expect(s.queue.snapshot().waiting).toBe(false);
  await vi.waitFor(async () => expect((await stored()).kept).toEqual([]));
  window.dispatchEvent(new Event("online"));
  expect(s.order).toEqual(["a"]);
  s.queue.tryAgain(true);
  await vi.waitFor(async () => expect((await stored()).kept).toHaveLength(1));
  await s.answer("a");
  await vi.waitFor(() => expect(s.statuses()).toEqual(["done"]));
  expect(s.order).toEqual(["a", "a"]);
});

it("leaves out what the library has and what was chosen twice, and uploads it when asked", async () => {
  const s = setup({ duplicate: async ({ name }) => name === "old" });
  s.queue.start();
  s.queue.add([file("old"), file("new"), file("new"), file("new", 11)], true);
  await s.answer("new");
  await vi.waitFor(() =>
    expect(s.statuses()).toEqual(["duplicate", "done", "duplicate", "uploading"]),
  );
  await s.answer("new");
  s.queue.uploadDuplicates();
  await s.answer("old");
  await s.answer("new");
  await vi.waitFor(() => expect(s.statuses()).toEqual(Array(4).fill("done")));
});

it("waits while there is no connection and goes on when it is back", async () => {
  const s = setup();
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  s.queue.start();
  s.queue.add([file("a"), file("b")], true);
  await s.answer("a", new TypeError("Failed to fetch"));
  await vi.waitFor(() => expect(s.queue.snapshot().waiting).toBe(true));
  expect(s.statuses()).toEqual(["queued", "queued"]);
  online.mockReturnValue(true);
  window.dispatchEvent(new Event("online"));
  await s.answer("a");
  await s.answer("b");
  await vi.waitFor(() => expect(s.statuses()).toEqual(["done", "done"]));
  expect(s.queue.snapshot().waiting).toBe(false);
});

it("tries a pod that doesn't answer again by itself, a few times", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  const s = setup({ store: undefined });
  s.queue.start();
  s.queue.add([file("a")], true);
  for (const wait of [5_000, 10_000, 20_000, 40_000]) {
    await s.answer("a", status(503));
    await vi.waitFor(() => expect(s.queue.snapshot().waiting).toBe(true));
    await vi.advanceTimersByTimeAsync(wait);
  }
  await s.answer("a", status(503));
  await vi.waitFor(() => expect(s.statuses()).toEqual(["failed"]));
  s.queue.tryAgain(false);
  await s.answer("a");
  await vi.waitFor(() => expect(s.statuses()).toEqual(["done"]));
});

it("goes on past a file that can't be uploaded, but stops when the pod is full", async () => {
  const s = setup();
  s.queue.start();
  s.queue.add([file("a"), file("b"), file("c")], true);
  await s.answer("a", new Error("Unreadable"));
  await s.answer("b", status(507));
  await vi.waitFor(() => expect(s.statuses()).toEqual(["failed", "failed", "queued"]));
  expect(s.queue.snapshot()).toMatchObject({
    paused: true,
    items: [{ reason: "Unreadable" }, {}, {}],
  });
  expect(s.order).toEqual(["a", "b"]);
});

it("goes on with what a closed page left, without sending twice what had arrived", async () => {
  // Reloading the page lost every photo that was still waiting.
  const s = setup();
  s.queue.start();
  s.queue.add([file("a"), file("b"), file("c")], false);
  await s.answer("a");
  await vi.waitFor(() => expect(s.order).toContain("b"));
  await vi.waitFor(() => expect(s.queue.snapshot().kept).toBe(true));
  const recover = vi.fn(async (id: string) => id !== "");
  const next = setup({ recover });
  next.queue.start();
  // The page that has the files is still open.
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(next.statuses()).toEqual([]);
  expect(s.queue.close()).toBe(2);
  await s.answer("b", new TypeError("Failed to fetch"));
  await s.answer("c", new TypeError("Failed to fetch"));
  await vi.waitFor(() => expect(next.statuses()).toEqual(["done", "done"]));
  // Both had been started, and both turn out to be there.
  expect(recover).toHaveBeenCalledTimes(2);
  expect(next.order).toEqual([]);
  await vi.waitFor(async () => expect((await uploadStore(ME, POD).all()).kept).toEqual([]));
});

it("asks for a file again that the device had no room for, and takes it when it is chosen", async () => {
  Object.defineProperty(navigator, "storage", {
    configurable: true,
    value: { estimate: async () => ({ quota: 1, usage: 0 }) },
  });
  const s = setup();
  s.queue.add([file("a"), file("b")], false);
  await vi.waitFor(async () => expect((await uploadStore(ME, POD).all()).kept).toHaveLength(2));
  expect(s.queue.snapshot().kept).toBe(false);
  const leaving = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(leaving);
  expect(leaving.defaultPrevented).toBe(true);
  s.queue.close();
  const next = setup();
  next.queue.start();
  await vi.waitFor(() => expect(next.statuses()).toEqual(["missing", "missing"]));
  next.queue.add([file("b"), file("c")], false);
  await next.answer("b");
  await next.answer("c");
  await vi.waitFor(() => expect(next.statuses()).toEqual(["missing", "done", "done"]));
  next.queue.dismiss();
  await vi.waitFor(async () => expect((await uploadStore(ME, POD).all()).kept).toEqual([]));
  Reflect.deleteProperty(navigator, "storage");
});

it("tells a pod that can't be reached from a file that can't be read", () => {
  expect(isTransient(new TypeError("Failed to fetch"))).toBe(true);
  expect(isTransient(new DOMException("late", "TimeoutError"))).toBe(true);
  expect(isTransient(status(503))).toBe(true);
  expect(isTransient(status(507))).toBe(false);
  expect(isTransient(status(403))).toBe(false);
  expect(isTransient(new TypeError("Invalid image dimensions"))).toBe(false);
  expect(explainUpload(status(507), "image/jpeg", true)).toBe("Your pod is full.");
  expect(explainUpload(new TypeError("x"), "text/plain", true)).toBe(
    "This isn't a photo or a video.",
  );
  expect(explainUpload(new Error("x"), "image/heic", true)).toContain("Turn off");
  expect(explainUpload(new Error("x"), "image/jpeg", true)).toBe(
    "This browser couldn't read this photo.",
  );
});

it("asks for a folder once in a while, and again once something was missing", async () => {
  const fetch = vi.fn(
    async (input: RequestInfo | URL) =>
      new Response(null, { status: String(input).endsWith("gone.jpg") ? 404 : 412 }),
  );
  const send = uploadFetch(fetch, `${POD}photos/`);
  const put = (path: string) => send(`${POD}photos/${path}`, { method: "PUT", body: "" });
  await put("items/");
  expect((await put("items/")).status).toBe(412);
  expect(fetch).toHaveBeenCalledTimes(1);
  await put("originals/gone.jpg");
  await put("items/");
  expect(fetch).toHaveBeenCalledTimes(3);
});

it("rounds the time that is left", () => {
  expect(timeLeft(undefined)).toBeUndefined();
  expect(timeLeft(20_000)).toBeUndefined();
  expect(timeLeft(60_000)).toBe("About 1 minute left");
  expect(timeLeft(4.4 * 60_000)).toBe("About 4 minutes left");
  expect(timeLeft(125 * 60_000)).toBe("About 2 hours left");
});

// A pause to save mobile data ended by itself when Photos was opened again.
it("stays paused for the next visit, until the person goes on", async () => {
  const first = setup();
  first.queue.add([file("p1"), file("p2"), file("p3")], true);
  first.queue.start();
  await vi.waitFor(() => expect(first.order).toEqual(["p1"]));
  first.queue.pause();
  await first.answer("p1");
  await vi.waitFor(() => expect(first.statuses()).toEqual(["done", "queued", "queued"]));
  first.queue.close();
  const second = setup();
  second.queue.start();
  await vi.waitFor(() => expect(second.queue.snapshot()).toMatchObject({ paused: true }));
  await vi.waitFor(() => expect(second.statuses()).toEqual(["queued", "queued"]));
  expect(second.order).toEqual([]);
  second.queue.resume();
  await second.answer("p2");
  await second.answer("p3");
  await vi.waitFor(() => expect(second.statuses()).toEqual(["done", "done"]));
  await vi.waitFor(async () => expect((await stored()).kept).toEqual([]));
  second.queue.close();
  await second.queue.settled;
  const { started } = await stored();
  expect([...started].filter((key) => key.startsWith("paused:"))).toEqual([]);
});

// Only the first visit's own files kept a pause: at the third visit they were sent.
it("stays paused at every later visit, also when the pause began with files of an earlier one", async () => {
  const visit = async () => {
    const next = setup();
    next.queue.start();
    await vi.waitFor(() => expect(next.queue.snapshot().items).toHaveLength(2));
    return next;
  };
  const first = setup();
  first.queue.add([file("p1"), file("p2")], true);
  first.queue.close();
  const second = await visit();
  second.queue.pause();
  await second.answer("p1", new Error("No"));
  second.queue.close();
  for (let again = 0; again < 2; again += 1) {
    const next = await visit();
    expect(next.queue.snapshot().paused).toBe(true);
    expect(next.order).toEqual([]);
    next.queue.close();
  }
  // Paused before the files of the earlier visit were read.
  const early = setup();
  early.queue.pause();
  early.queue.start();
  await vi.waitFor(() => expect(early.queue.snapshot().items).toHaveLength(2));
  early.queue.resume();
  await early.answer("p1");
  await early.answer("p2");
  await vi.waitFor(() => expect(early.statuses()).toEqual(["done", "done"]));
});

// Photos still waiting were deleted at sign-out, and by "Clear saved copies", without a word.
it("keeps and counts photos still to upload when the account signs out", async () => {
  const s = setup();
  const settle = (queues?: boolean) =>
    settleCopies([{ webId: ME, storageUrl: POD }], {
      remove: true,
      ...(queues === undefined ? {} : { queues }),
    });
  s.queue.add([file("a"), file("b")], true);
  s.queue.close();
  await s.queue.settled;
  expect(await settle()).toEqual({ documents: 0, spreadsheets: 0, queued: 0, photos: 2 });
  const next = setup();
  next.queue.start();
  await next.answer("a");
  await next.answer("b");
  await vi.waitFor(async () => expect((await stored()).kept).toEqual([]));
  // Nothing waits: it goes, but not while the account is signed in and may use it.
  const name = expect.stringContaining("suite.photos.uploads:");
  expect(await settle(false)).toEqual({ documents: 0, spreadsheets: 0, queued: 0 });
  expect(await indexedDB.databases()).toContainEqual(expect.objectContaining({ name }));
  await settle();
  expect(await indexedDB.databases()).not.toContainEqual(expect.objectContaining({ name }));
});

// The file was sent as it was first chosen, with its location, although the box was ticked since.
it("follows the last choice about the location, also at the next visit", async () => {
  const sent: [string, boolean][] = [];
  const recover = vi.fn(async (_id: string, renew: boolean) => !renew);
  let fail = true;
  const upload: UploadWork["upload"] = async ({ id, name, stripLocation }) => {
    sent.push([name, stripLocation]);
    return fail ? { ok: false, id, error: new Error("No") } : { ok: true, id, url: `${POD}${id}` };
  };
  const first = setup({ upload, recover });
  first.queue.start();
  first.queue.add([file("a")], false);
  await vi.waitFor(() => expect(first.statuses()).toEqual(["failed"]));
  await vi.waitFor(async () => expect((await stored()).kept[0]?.file).toBeDefined());
  first.queue.pause();
  // Closed right after the choice was made, before anything was sent again.
  vi.spyOn(first.queue as unknown as { go: () => void }, "go").mockImplementation(() => {});
  first.queue.tryAgain(true);
  first.queue.close();
  expect(sent).toEqual([["a", false]]);
  fail = false;
  const next = setup({ upload, recover });
  next.queue.start();
  await vi.waitFor(() => expect(next.statuses()).toEqual(["done"]));
  // What the first try may have left is replaced, not taken for the photo.
  expect(recover).toHaveBeenLastCalledWith(expect.any(String), true);
  expect(sent.at(-1)).toEqual(["a", true]);
});

it("follows the choice made with a file that is chosen again", async () => {
  Object.defineProperty(navigator, "storage", {
    configurable: true,
    value: { estimate: async () => ({ quota: 1, usage: 0 }) },
  });
  try {
    const first = setup();
    first.queue.add([file("a")], false);
    first.queue.close();
    const strips: boolean[] = [];
    const next = setup({
      upload: async ({ id, stripLocation }) => {
        strips.push(stripLocation);
        return { ok: true, id, url: `${POD}${id}` };
      },
    });
    next.queue.start();
    await vi.waitFor(() => expect(next.statuses()).toEqual(["missing"]));
    next.queue.add([file("a")], true);
    await vi.waitFor(() => expect(next.statuses()).toEqual(["done"]));
    expect(strips).toEqual([true]);
  } finally {
    Reflect.deleteProperty(navigator, "storage");
  }
});

it("tries a file again without taking its own earlier try for a duplicate", async () => {
  // An upload that couldn't be confirmed private is in the library, and was then left out as known.
  let known = false;
  const s = setup({ duplicate: async () => known });
  s.queue.start();
  s.queue.add([file("a")], true);
  await s.answer("a", new Error("Unconfirmed"));
  await vi.waitFor(() => expect(s.statuses()).toEqual(["failed"]));
  known = true;
  s.queue.tryAgain(true);
  await s.answer("a");
  await vi.waitFor(() => expect(s.statuses()).toEqual(["done"]));
});

it("uploads a duplicate that was asked for also after the page was closed", async () => {
  const duplicate = async () => true;
  const s = setup({ duplicate });
  s.queue.start();
  s.queue.add([file("a")], true);
  await vi.waitFor(() => expect(s.statuses()).toEqual(["duplicate"]));
  s.queue.pause();
  vi.spyOn(s.queue as unknown as { go: () => void }, "go").mockImplementation(() => {});
  s.queue.uploadDuplicates();
  s.queue.close();
  const next = setup({ duplicate });
  next.queue.start();
  await vi.waitFor(() => expect(next.statuses()).toEqual(["queued"]));
  next.queue.resume();
  await next.answer("a");
  await vi.waitFor(() => expect(next.statuses()).toEqual(["done"]));
});

// The next page looked once, while the last one was still writing, and showed only some.
it("shows every file at the next visit, also those still being copied when Photos closed", async () => {
  const store = uploadStore(ME, POD);
  const s = setup({
    store: {
      ...store,
      // A phone takes its time to write a photo.
      keep: async (upload) => {
        await new Promise((resolve) => setTimeout(resolve, 2));
        await store.keep(upload);
      },
    },
  });
  s.queue.add(
    Array.from({ length: 100 }, (_, index) => file(`${index}`)),
    true,
  );
  await vi.waitFor(async () => expect((await stored()).kept.length).toBeGreaterThan(5));
  s.queue.close();
  const next = setup({ parallel: 1 });
  next.queue.start();
  await vi.waitFor(() => expect(next.queue.snapshot().items).toHaveLength(100), {
    timeout: 10_000,
  });
});

// The device's copy was gone, but the page said that closing it would lose nothing.
it("doesn't say that a file is kept once this device's copies were deleted", async () => {
  const s = setup();
  s.queue.add([file("a")], true);
  await vi.waitFor(async () => expect((await stored()).kept).toHaveLength(1));
  const [{ name }] = (await indexedDB.databases()) as [{ name: string }];
  await new Promise((resolve) => {
    indexedDB.deleteDatabase(name).onsuccess = resolve;
  });
  s.queue.add([file("b")], true);
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(s.queue.snapshot().kept).toBe(false);
  expect(await indexedDB.databases()).toEqual([]);
});

it.each(["stop", "dismiss"])("cleans only an unfinished attempt on %s", async (choice) => {
  const abandon = vi.fn(async () => {});
  const s = setup({ abandon });
  s.queue.add([file("one"), file("two")], false);
  s.queue.start();
  await s.answer("one", status(choice === "stop" ? 503 : 507));
  await vi.waitFor(() =>
    expect(s.queue.snapshot().waiting || s.queue.snapshot().paused).toBe(true),
  );
  const first = s.queue.snapshot().items[0];
  if (choice === "stop") s.queue.stop();
  else s.queue.dismiss();
  await vi.waitFor(() => expect(abandon).toHaveBeenCalledExactlyOnceWith(first?.id, "one"));
});

it.each([
  "stop",
  "dismiss",
])("prevents automatic restart after %s even if the pod never answers cleanup", async (choice) => {
  const blocked = Promise.withResolvers<void>();
  const abandon = vi.fn(() => blocked.promise);
  const s = setup({ abandon });
  s.queue.add([file("one")], false);
  s.queue.start();
  await s.answer("one", status(choice === "stop" ? 503 : 507));
  await vi.waitFor(async () => expect((await stored()).kept).toHaveLength(1));
  await vi.waitFor(() =>
    expect(s.queue.snapshot().waiting || s.queue.snapshot().paused).toBe(true),
  );
  if (choice === "stop") s.queue.stop();
  else s.queue.dismiss();
  try {
    await vi.waitFor(() => expect(abandon).toHaveBeenCalledOnce());
    await vi.waitFor(async () => expect((await stored()).kept).toEqual([]));
  } finally {
    blocked.resolve();
  }
});

it("reports a failed device removal and keeps cleaning after a rejected cleanup", async () => {
  const store = uploadStore(ME, POD);
  const forgetFailed = vi.fn();
  const abandon = vi.fn(async () => {
    throw new Error("Offline");
  });
  const s = setup({ store, forgetFailed, abandon });
  s.queue.add([file("one"), file("two")], false);
  s.queue.start();
  await s.answer("one", status(413));
  await s.answer("two", status(413));
  await vi.waitFor(() => expect(s.statuses()).toEqual(["failed", "failed"]));
  vi.spyOn(store, "forget").mockRejectedValueOnce(new Error("Could not write"));
  s.queue.dismiss();
  await vi.waitFor(() => expect(forgetFailed).toHaveBeenCalledOnce());
  expect(abandon).toHaveBeenCalledTimes(2);
});
