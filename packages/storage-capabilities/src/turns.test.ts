// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, test, vi } from "vitest";
import { createMemoryCache } from "./cache.js";
import { capabilities } from "./capabilities.js";
import { resolveStorageDescription } from "./resolve.js";
import { cssStorage, fixtureFetch } from "./testing.js";

const { root } = cssStorage;
afterEach(() => vi.useRealTimers());

describe("callers that want to know the same at the same time", () => {
  // Opening an app starts several clients of one pod, and each asked it all of this.
  test("the server is asked once", async () => {
    const alone = fixtureFetch(cssStorage);
    await capabilities(root, { fetch: alone, cache: createMemoryCache() });
    const fetch = fixtureFetch(cssStorage);
    const cache = createMemoryCache();
    const [first, ...others] = await Promise.all(
      [1, 2, 3].map(async () => {
        await resolveStorageDescription(root, { fetch, cache });
        return capabilities(root, { fetch, cache });
      }),
    );
    expect(fetch.calls).toEqual(alone.calls);
    for (const other of others) expect(other).toEqual(first);
  });

  test("another cache is not made to wait", async () => {
    const hangs = vi.fn<typeof globalThis.fetch>(() => new Promise(() => {}));
    void capabilities(root, { fetch: hangs, cache: createMemoryCache() });
    const options = { fetch: fixtureFetch(cssStorage), cache: createMemoryCache() };
    expect(await capabilities(root, options)).toMatchObject({ protocol: "solid" });
  });

  test("after a failure each asks with its own transport", async () => {
    const cache = createMemoryCache();
    const fails = vi.fn<typeof globalThis.fetch>().mockRejectedValue(new TypeError("offline"));
    const failing = capabilities(root, { fetch: fails, cache });
    const working = capabilities(root, { fetch: fixtureFetch(cssStorage), cache });
    await expect(failing).rejects.toMatchObject({ code: "network" });
    expect(await working).toMatchObject({ protocol: "solid" });
  });

  test("one that hangs holds the others up for two seconds at most", async () => {
    vi.useFakeTimers();
    const cache = createMemoryCache();
    const hangs = vi.fn<typeof globalThis.fetch>(() => new Promise(() => {}));
    void resolveStorageDescription(root, { fetch: hangs, cache });
    const fetch = fixtureFetch(cssStorage);
    const waiting = resolveStorageDescription(root, { fetch, cache });
    await vi.advanceTimersByTimeAsync(1_900);
    expect(fetch.calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(await waiting).toMatchObject({ root });
  });

  test.each(["before", "while"])("a signal aborted %s waiting ends the wait", async (when) => {
    const cache = createMemoryCache();
    const hangs = vi.fn<typeof globalThis.fetch>(() => new Promise(() => {}));
    void resolveStorageDescription(root, { fetch: hangs, cache });
    const controller = new AbortController();
    if (when === "before") controller.abort();
    const fetch = vi.fn<typeof globalThis.fetch>(async (_, init) => {
      init?.signal?.throwIfAborted();
      return new Response();
    });
    const waiting = resolveStorageDescription(root, { fetch, cache, signal: controller.signal });
    controller.abort();
    await expect(waiting).rejects.toMatchObject({ code: "network" });
  });
});
