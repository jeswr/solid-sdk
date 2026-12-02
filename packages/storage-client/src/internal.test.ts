// AUTHORED-BY Claude Opus 5.5
import { describe, expect, test } from "vitest";
import { StorageError, type StorageErrorCode } from "./errors.js";
import {
  isWithin,
  MAX_PAGES,
  paginate,
  pathParent,
  throwIfAborted,
  toBytes,
  unverifiedCreate,
  validateKeepalive,
} from "./internal.js";
import type { Entry, Page } from "./types.js";

const entry = (url: string): Entry => ({
  url,
  kind: "resource",
  contentType: null,
  size: null,
  modified: null,
  displayName: null,
  types: [],
});

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const items: T[] = [];
  for await (const item of iterable) items.push(item);
  return items;
}

describe("paginate", () => {
  test("follows next cursors until null", async () => {
    const pages: Record<string, Page<Entry>> = {
      first: { items: [entry("a")], next: { url: "p2" }, total: 2, etag: null },
      p2: { items: [entry("b")], next: null, total: 2, etag: null },
    };
    const items = await collect(
      paginate("c/", async (cursor) => pages[cursor?.url ?? "first"] as Page<Entry>, undefined),
    );
    expect(items.map((item) => item.url)).toEqual(["a", "b"]);
  });

  test("refuses a repeated page and a page pointing at the container", async () => {
    const loop = async () => ({ items: [], next: { url: "p" }, total: null, etag: null });
    await expect(collect(paginate("c/", loop, undefined))).rejects.toMatchObject({
      code: "invalid-response",
      url: "p",
    });
    const self = async () => ({ items: [], next: { url: "c/" }, total: null, etag: null });
    await expect(collect(paginate("c/", self, undefined))).rejects.toMatchObject({
      code: "invalid-response",
    });
  });

  test("stops at the page cap", async () => {
    let n = 0;
    const endless = async () => ({ items: [], next: { url: `p${n++}` }, total: null, etag: null });
    await expect(collect(paginate("c/", endless, undefined))).rejects.toThrow(
      `exceeds ${MAX_PAGES} pages`,
    );
    expect(n).toBe(MAX_PAGES);
  });

  test("honours an aborted signal before each page", async () => {
    const controller = new AbortController();
    controller.abort(new Error("stop"));
    await expect(
      collect(
        paginate(
          "c/",
          async () => ({ items: [], next: null, total: 0, etag: null }),
          controller.signal,
        ),
      ),
    ).rejects.toMatchObject({ code: "network", retryable: false });
  });
});

describe("url helpers", () => {
  test("isWithin respects origin, credentials and path boundaries", () => {
    const root = "https://pod.example/alice/";
    expect(isWithin("https://pod.example/alice/", root)).toBe(true);
    expect(isWithin("https://pod.example/alice/x/y", root)).toBe(true);
    expect(isWithin("https://pod.example/alice-other/x", root)).toBe(false);
    expect(isWithin("https://pod.example/", root)).toBe(false);
    expect(isWithin("http://pod.example/alice/x", root)).toBe(false);
    expect(isWithin("https://u:p@pod.example/alice/x", root)).toBe(false);
    expect(isWithin("not a url", root)).toBe(false);
    expect(isWithin("https://pod.example/alice", "https://pod.example/alice")).toBe(true);
    expect(isWithin("https://pod.example/alice/x", "https://pod.example/alice")).toBe(true);
  });

  test("pathParent walks one level up and stops at the root", () => {
    const root = "https://pod.example/";
    expect(pathParent("https://pod.example/a/b", root)).toBe("https://pod.example/a/");
    expect(pathParent("https://pod.example/a/b/", root)).toBe("https://pod.example/a/");
    expect(pathParent("https://pod.example/a?x#y", root)).toBe("https://pod.example/");
    expect(pathParent(root, root)).toBeNull();
  });

  test("throwIfAborted is silent without an aborted signal", () => {
    expect(() => throwIfAborted("GET", "u", undefined)).not.toThrow();
    expect(() => throwIfAborted("GET", "u", new AbortController().signal)).not.toThrow();
  });
});

describe("toBytes cancellation", () => {
  test("an abort cancels a pending stream and stops collection", async () => {
    let cancelled: unknown;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1]));
      },
      cancel(reason) {
        cancelled = reason;
      },
    });
    const controller = new AbortController();
    const pending = toBytes(stream, controller.signal);
    controller.abort("stop");
    expect(await pending).toEqual(new Uint8Array([1]));
    expect(cancelled).toBe("stop");
  });

  test("an already-aborted signal cancels before reading", async () => {
    const controller = new AbortController();
    controller.abort();
    const never = new ReadableStream<Uint8Array>({ pull() {} });
    expect(await toBytes(never, controller.signal)).toEqual(new Uint8Array());
    const failingCancel = new ReadableStream<Uint8Array>({
      pull() {},
      cancel() {
        throw new Error("cancel failed");
      },
    });
    expect(await toBytes(failingCancel, controller.signal)).toEqual(new Uint8Array());
    expect(await toBytes(new Blob(["x"]), new AbortController().signal)).toEqual(
      new TextEncoder().encode("x"),
    );
  });
});

describe("round-2 regressions", () => {
  test("a failing stream becomes a non-retryable network StorageError", async () => {
    const failing = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error("reset"));
      },
    });
    await expect(
      toBytes(failing, undefined, "POST", "https://pod.example/x"),
    ).rejects.toMatchObject({
      name: "StorageError",
      code: "network",
      retryable: false,
      method: "POST",
    });
    const controller = new AbortController();
    const aborting = new ReadableStream<Uint8Array>({
      pull(stream) {
        stream.error(new DOMException("aborted", "AbortError"));
        controller.abort();
      },
    });
    await expect(toBytes(aborting, controller.signal)).rejects.toMatchObject({
      code: "network",
      message: "PUT  aborted",
    });
  });

  test("listAll stops between entries of a page once aborted", async () => {
    const controller = new AbortController();
    const entry = (url: string) => ({
      url,
      kind: "resource" as const,
      contentType: null,
      size: null,
      modified: null,
      displayName: null,
      types: [],
    });
    const pages = paginate(
      "https://pod.example/",
      async () => ({ items: [entry("a"), entry("b")], next: null, total: 2, etag: null }),
      controller.signal,
    );
    const seen: string[] = [];
    await expect(
      (async () => {
        for await (const item of pages) {
          seen.push(item.url);
          controller.abort();
        }
      })(),
    ).rejects.toMatchObject({ code: "network" });
    expect(seen).toEqual(["a"]);
  });
});

describe("toBytes", () => {
  test("accepts every Body type", async () => {
    const expected = new TextEncoder().encode("héllo");
    expect(await toBytes("héllo")).toEqual(expected);
    const source = expected.slice();
    const copy = await toBytes(source);
    source[0] = 0;
    expect(copy).toEqual(expected);
    expect(await toBytes(new Blob([expected]))).toEqual(expected);
    expect(await toBytes(new Blob([expected]).stream())).toEqual(expected);
  });
});

test("keepalive accepts an absent or null body as zero bytes", () => {
  expect(() => validateKeepalive("POST", "https://pod.example/", undefined, true)).not.toThrow();
  expect(() => validateKeepalive("POST", "https://pod.example/", null, true)).not.toThrow();
});

describe("unverifiedCreate", () => {
  const parent = "https://pod.example/notes/";
  const dest = "https://pod.example/notes/new";
  const head = (code: StorageErrorCode) => new StorageError(code, { method: "HEAD", url: dest });

  test.each([
    "network",
    "server",
    "rate-limited",
    "unauthenticated",
    "forbidden",
  ] as const)("carries the destination when HEAD failed with %s", (code) => {
    const cause = head(code);
    const error = unverifiedCreate(parent, dest, cause);
    expect(error).toMatchObject({
      code: "invalid-response",
      committedUrl: dest,
      url: parent,
      method: "POST",
      retryable: false,
    });
    expect(error.cause).toBe(cause);
  });

  test.each([
    head("not-found"),
    head("invalid-response"),
    head("scope"),
    head("bad-request"),
    head("method-not-allowed"),
    new TypeError(`fetch failed for ${dest}`),
    { code: "forbidden" },
    undefined,
  ])("withholds the destination for any other failure (%#)", (cause) => {
    const error = unverifiedCreate(parent, dest, cause);
    expect(error).toMatchObject({
      code: "invalid-response",
      message: "Could not verify created Location",
      url: parent,
      retryable: false,
    });
    expect(error.committedUrl).toBeUndefined();
    expect(error.cause).toBeUndefined();
  });
});
