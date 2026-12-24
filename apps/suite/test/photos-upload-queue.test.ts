// AUTHORED-BY Claude Opus 5.6
// Uploading many files: order, pausing, a lost connection, a closed page and duplicates. The queue
// runs against a pretend pod, and keeps its files in a real (in-memory) IndexedDB.
import "./drive-ui-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { timeLeft } from "../src/apps/photos/components/upload-panel";
import { isTransient, UploadQueue, type UploadWork } from "../src/apps/photos/state/upload-queue";
import { uploadStore } from "../src/apps/photos/state/upload-store";
import { explainUpload, uploadFetch } from "../src/apps/photos/state/upload-work";
import { exclusiveLocks } from "./drive-locks";

const ME = "https://me.example/#me";
const POD = "https://me.example/";
const file = (name: string, size = 10) =>
  new File([new Uint8Array(size)], name, { type: "image/jpeg" });
const queues: UploadQueue[] = [];

beforeEach(() => {
  Object.defineProperty(navigator, "locks", { configurable: true, value: exclusiveLocks(20_000) });
});
afterEach(() => {
  for (const queue of queues.splice(0)) queue.close();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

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
  second.queue.close();
  const { started } = await uploadStore(ME, POD).all();
  expect([...started].filter((key) => key.startsWith("paused:"))).toEqual([]);
});
