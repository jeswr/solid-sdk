// AUTHORED-BY Claude Opus 5.6
import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { coalesceReads, JOIN_WINDOW_MS } from "../src/lib/session/coalesce-reads";

const URL_A = "https://pod.example/a.ttl";

/** A server whose answers wait until released, so requests overlap on demand. */
function server() {
  const calls: Array<{ url: string; init: RequestInit; answer(body?: string): void }> = [];
  const fetch = vi.fn(
    (input: RequestInfo | URL, init: RequestInit = {}) =>
      new Promise<Response>((resolve, reject) => {
        init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
        calls.push({
          url: String(input),
          init,
          answer: (body = "body") => resolve(new Response(body, { headers: { etag: '"1"' } })),
        });
      }),
  );
  return { calls, fetch: coalesceReads(fetch as typeof globalThis.fetch), raw: fetch };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["performance"] });
});
afterEach(() => {
  vi.useRealTimers();
});

it("answers identical simultaneous reads with one request, each with its own body", async () => {
  const { calls, fetch } = server();
  const reads = [
    fetch(URL_A),
    fetch(new URL(URL_A), { method: "GET", headers: {} }),
    fetch(URL_A, { method: "get", signal: new AbortController().signal }),
  ];
  expect(calls).toHaveLength(1);
  calls[0]?.answer("hello");
  const bodies = await Promise.all(reads.map(async (read) => (await read).text()));
  expect(bodies).toEqual(["hello", "hello", "hello"]);
});

it("keeps reads apart when anything that can change the answer differs", async () => {
  const { calls, fetch } = server();
  void fetch(URL_A);
  void fetch(URL_A, { method: "HEAD" });
  void fetch(URL_A, { headers: { accept: "text/turtle" } });
  void fetch(URL_A, { cache: "no-cache" });
  void fetch(URL_A, { redirect: "manual" });
  void fetch(URL_A, { keepalive: true });
  void fetch(URL_A, { keepalive: true });
  void fetch(new Request(URL_A));
  void fetch(new Request(URL_A));
  expect(calls).toHaveLength(9);
});

it("never joins a finished read, or one that is no longer recent", async () => {
  const { calls, fetch } = server();
  const first = fetch(URL_A);
  calls[0]?.answer("old");
  await first;
  const second = fetch(URL_A);
  expect(calls).toHaveLength(2);
  vi.advanceTimersByTime(JOIN_WINDOW_MS);
  void fetch(URL_A);
  expect(calls).toHaveLength(3);
  // The older request finishing must not detach the newer one from later callers.
  calls[1]?.answer();
  await second;
  void fetch(URL_A);
  expect(calls).toHaveLength(3);
});

it.each([
  [
    "options",
    (fetch: typeof globalThis.fetch) => fetch("https://pod.example/b", { method: "PUT" }),
  ],
  [
    "a Request",
    (fetch: typeof globalThis.fetch) =>
      fetch(new Request("https://pod.example/b", { method: "DELETE" })),
  ],
])("reads after a write sent with %s never join a read from before or during it", async (_, send) => {
  const { calls, fetch } = server();
  void fetch(URL_A);
  const write = send(fetch);
  void fetch(URL_A);
  expect(calls).toHaveLength(3);
  calls[1]?.answer("");
  await write;
  void fetch(URL_A);
  expect(calls).toHaveLength(4);
});

it("passes a failure to every joined caller and retries on the next read", async () => {
  const failing = vi.fn().mockRejectedValue(new TypeError("offline"));
  const fetch = coalesceReads(failing);
  const results = await Promise.allSettled([fetch(URL_A), fetch(URL_A)]);
  expect(results.map((result) => result.status)).toEqual(["rejected", "rejected"]);
  expect(failing).toHaveBeenCalledTimes(1);
  await expect(fetch(URL_A)).rejects.toThrow("offline");
  expect(failing).toHaveBeenCalledTimes(2);
});

it("lets one caller give up without cancelling the others, and cancels when all have", async () => {
  const { calls, fetch } = server();
  const [a, b] = [new AbortController(), new AbortController()];
  const first = fetch(URL_A, { signal: a.signal });
  const second = fetch(URL_A, { signal: b.signal });
  a.abort(new Error("left"));
  await expect(first).rejects.toThrow("left");
  expect(calls[0]?.init.signal?.aborted).toBe(false);
  b.abort(new Error("also left"));
  await expect(second).rejects.toThrow("also left");
  expect(calls[0]?.init.signal?.aborted).toBe(true);
  // A cancelled request is never joined, and an already aborted caller sends nothing.
  void fetch(URL_A);
  expect(calls).toHaveLength(2);
  await expect(fetch(URL_A, { signal: a.signal })).rejects.toThrow("left");
  expect(calls).toHaveLength(2);
});

it("ends a joined body once every caller has given up after the headers", async () => {
  const { calls, fetch } = server();
  const callers = [new AbortController(), new AbortController()];
  const reads = callers.map(({ signal }) => fetch(URL_A, { signal }));
  calls[0]?.answer();
  await Promise.all(reads);
  callers[0]?.abort();
  expect(calls[0]?.init.signal?.aborted).toBe(false);
  // A deadline used to be forgotten once the headers arrived, so a stalled body never ended.
  callers[1]?.abort();
  expect(calls[0]?.init.signal?.aborted).toBe(true);
});

it("still ends the body of a lone read when its caller aborts after the headers", async () => {
  const { calls, fetch } = server();
  const controller = new AbortController();
  const read = fetch(URL_A, { signal: controller.signal });
  calls[0]?.answer();
  await read;
  controller.abort();
  expect(calls[0]?.init.signal?.aborted).toBe(true);
});

it("lets go of a joined body while its callers' signal lives on", async () => {
  setFlagsFromString("--expose-gc");
  const collect = runInNewContext("gc") as () => void;
  let original: WeakRef<Response> | undefined;
  const fetch = coalesceReads(async () => {
    const response = new Response("x".repeat(1_000_000));
    original = new WeakRef(response);
    return response;
  });
  const { signal } = new AbortController();
  const read = async () => (await (await fetch(URL_A, { signal })).text()).length;
  expect(await Promise.all([read(), read()])).toEqual([1_000_000, 1_000_000]);
  // The signal's listeners used to reach the unread original, which buffers the whole body.
  await vi.waitFor(() => {
    collect();
    expect(original?.deref() === undefined).toBe(true);
  });
  expect(signal.aborted).toBe(false);
});

describe("a caller's long-lived signal (review 20)", () => {
  /** How many abort listeners a read leaves on its caller's signal. */
  function counted() {
    const { signal } = new AbortController();
    const listeners = new Set<unknown>();
    const { addEventListener, removeEventListener } = signal;
    signal.addEventListener = (type: string, listener: EventListener, options?: object) => {
      listeners.add(listener);
      addEventListener.call(signal, type, listener, options);
    };
    signal.removeEventListener = (type: string, listener: EventListener) => {
      listeners.delete(listener);
      removeEventListener.call(signal, type, listener);
    };
    return { signal, listeners };
  }
  const drain = async (response: Response) => {
    const reader = response.body?.getReader();
    while (reader && !(await reader.read()).done);
  };

  it.each([
    ["text()", (response: Response) => response.text()],
    ["arrayBuffer()", (response: Response) => response.arrayBuffer()],
    ["its stream", drain],
  ])("keeps no listener once the body was read with %s", async (_, read) => {
    const { signal, listeners } = counted();
    const fetch = coalesceReads(async () => new Response("body"));
    const [first, second] = await Promise.all([fetch(URL_A, { signal }), fetch(URL_A, { signal })]);
    expect(listeners.size).toBe(2);
    await read(first);
    await vi.waitFor(() => expect(listeners.size).toBe(1));
    await read(second);
    await vi.waitFor(() => expect(listeners.size).toBe(0));
  });

  it("keeps none for a response without a body", async () => {
    const { signal, listeners } = counted();
    const fetch = coalesceReads(async () => new Response(null, { status: 204 }));
    await fetch(URL_A, { method: "HEAD", signal });
    expect(listeners.size).toBe(0);
  });

  it("keeps it while a reader has let go of an unfinished body", async () => {
    const { signal, listeners } = counted();
    const fetch = coalesceReads(async () => new Response("body"));
    const response = await fetch(URL_A, { signal });
    const reader = response.body?.getReader();
    reader?.releaseLock();
    await Promise.resolve();
    expect(listeners.size).toBe(1);
    expect(await response.text()).toBe("body");
    await vi.waitFor(() => expect(listeners.size).toBe(0));
  });
});
