// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it, test, vi } from "vitest";
import { StorageError } from "./errors.js";
import { applyJsonPatch, discoveryScopedFetch, retryOnConflict } from "./helpers.js";

const conflict = () =>
  new StorageError("precondition-failed", { url: "https://p/a", method: "PUT", status: 412 });

describe("retryOnConflict", () => {
  test("passes the read ETag and returns on success", async () => {
    const read = vi.fn(async () => ({ etag: '"1"' }));
    const fn = vi.fn(async (etag: string | null) => `wrote with ${etag}`);
    await expect(retryOnConflict(fn, read)).resolves.toBe('wrote with "1"');
    expect(read).toHaveBeenCalledOnce();
  });

  test("re-reads before each retry after a 412", async () => {
    let version = 0;
    const read = vi.fn(async () => ({ etag: `"${++version}"` }));
    const fn = vi.fn(async (etag: string | null) => {
      if (etag !== '"3"') throw conflict();
      return "ok";
    });
    await expect(retryOnConflict(fn, read)).resolves.toBe("ok");
    expect(fn.mock.calls.map(([etag]) => etag)).toEqual(['"1"', '"2"', '"3"']);
  });

  test("gives up after `attempts` and rethrows the last 412", async () => {
    const read = vi.fn(async () => ({ etag: null }));
    const fn = vi.fn(async () => {
      throw conflict();
    });
    await expect(retryOnConflict(fn, read, 2)).rejects.toMatchObject({
      code: "precondition-failed",
    });
    expect(fn).toHaveBeenCalledTimes(2);
    expect(read).toHaveBeenCalledTimes(2);
  });

  test("other errors propagate immediately", async () => {
    const read = vi.fn(async () => ({ etag: '"1"' }));
    const forbidden = new StorageError("forbidden", { url: "u", method: "PUT", status: 403 });
    await expect(retryOnConflict(async () => Promise.reject(forbidden), read)).rejects.toBe(
      forbidden,
    );
    await expect(retryOnConflict(async () => Promise.reject(new Error("x")), read)).rejects.toThrow(
      "x",
    );
    expect(read).toHaveBeenCalledTimes(2);
  });

  test.each([0, -1, 1.5, Number.NaN])("rejects attempts=%s", async (attempts) => {
    await expect(
      retryOnConflict(
        async () => 1,
        async () => ({ etag: null }),
        attempts,
      ),
    ).rejects.toThrow(RangeError);
  });

  test("re-exports the JSON Patch applier", () => {
    expect(applyJsonPatch({}, [{ op: "add", path: "/a", value: 1 }])).toEqual({ a: 1 });
  });
});

describe("discoveryScopedFetch", () => {
  const root = "https://host.example/alice/";
  const setup = () => {
    const transport = vi.fn<typeof fetch>(async () => new Response("ok"));
    return { transport, ...discoveryScopedFetch(root, transport) };
  };

  it("reads the server's description outside the pod's folder, without following redirects", async () => {
    const { fetch, transport } = setup();
    await fetch("https://host.example/.well-known/solid", { redirect: "follow" });
    expect(transport).toHaveBeenCalledExactlyOnceWith("https://host.example/.well-known/solid", {
      method: "GET",
      redirect: "manual",
    });
  });

  it("lets only one address outside the folder through, however often it is read", async () => {
    const { fetch, transport } = setup();
    await fetch("https://host.example/.well-known/solid");
    await fetch("https://host.example/.well-known/solid");
    await expect(fetch("https://host.example/bob/diary")).rejects.toThrow(/escapes/);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("never sends a relative address, which a browser would resolve against its own page", async () => {
    const { fetch, transport } = setup();
    await fetch("/bob/diary").catch(() => {});
    await fetch("../bob/diary").catch(() => {});
    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    ["another origin", "https://evil.example/.well-known/solid", undefined],
    ["a write", "https://host.example/bob/", { method: "PUT" }],
    ["a probe", "https://host.example/bob/", { method: "HEAD" }],
    ["a scheme-relative address", "//host.example/.well-known/solid", undefined],
  ])("refuses %s outside the folder", async (_name, url, init) => {
    const { fetch, transport } = setup();
    await expect(fetch(url, init)).rejects.toThrow();
    expect(transport).not.toHaveBeenCalled();
  });

  it("keeps every request inside the folder once discovery is over", async () => {
    const { fetch, transport, confine } = setup();
    confine();
    await expect(fetch("https://host.example/.well-known/solid")).rejects.toThrow(/escapes/);
    expect(transport).not.toHaveBeenCalled();
    expect((await fetch(`${root}events/`)).ok).toBe(true);
  });
});
