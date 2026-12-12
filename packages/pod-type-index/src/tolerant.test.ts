// AUTHORED-BY Claude Opus 5.5
import { type StorageClient, StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { NS } from "@jeswr/suite-vocab";
import { describe, expect, it, vi } from "vitest";
import { createTypeIndex, findTolerant, isIndexDegraded, isIndexUnusable } from "./index.js";
import type { TypeIndex } from "./types.js";

const ROOT = "https://pod.example/alice/";
const WEBID = `${ROOT}profile/card#me`;
const PREFS = `${ROOT}settings/prefs.ttl`;
const PRIVATE = `${ROOT}settings/privateTypeIndex.ttl`;
const PUBLIC = `${ROOT}settings/publicTypeIndex.ttl`;
const CLASS = `${NS.POD_DOCS}Document`;
const REGISTERED = `${ROOT}custom-folder/`;
const prefix = `@prefix solid: <${NS.SOLID}>. @prefix pim: <${NS.PIM}>. `;
const fail = (code: ConstructorParameters<typeof StorageError>[0]) =>
  new StorageError(code, { url: ROOT, method: "GET" });

async function put(storage: StorageClient, url: string, body: string) {
  await storage.write(url, prefix + body, { contentType: "text/turtle", ifMatch: "*" });
}

describe("index error classifiers", () => {
  it("separates definite, degraded and transient outcomes", () => {
    for (const code of ["not-found", "scope", "unsupported"] as const) {
      expect(isIndexUnusable(fail(code))).toBe(true);
      expect(isIndexDegraded(fail(code))).toBe(false);
    }
    for (const code of ["forbidden", "invalid-response", "not-rdf"] as const) {
      expect(isIndexUnusable(fail(code))).toBe(true);
      expect(isIndexDegraded(fail(code))).toBe(true);
    }
    for (const error of [
      fail("network"),
      fail("unauthenticated"),
      new DOMException("slow", "TimeoutError"),
      new Error("boom"),
      undefined,
    ]) {
      expect(isIndexUnusable(error)).toBe(false);
      expect(isIndexDegraded(error)).toBe(false);
    }
  });
});

describe("findTolerant", () => {
  it("returns no locations without an index, and the full lookup when it succeeds", async () => {
    expect(await findTolerant(undefined, CLASS)).toEqual({ locations: [] });
    const find = vi.fn(async () => [REGISTERED]);
    const signal = new AbortController().signal;
    expect(await findTolerant({ find } as unknown as TypeIndex, CLASS, { signal })).toEqual({
      locations: [REGISTERED],
    });
    expect(find).toHaveBeenCalledWith(CLASS, { signal });
  });

  it("treats a definite absence as no locations and rethrows transient failures", async () => {
    const absent = { find: vi.fn(async () => Promise.reject(fail("not-found"))) };
    expect(await findTolerant(absent as unknown as TypeIndex, CLASS)).toEqual({ locations: [] });
    expect(absent.find).toHaveBeenCalledTimes(1);
    const offline = { find: vi.fn(async () => Promise.reject(fail("network"))) };
    await expect(findTolerant(offline as unknown as TypeIndex, CLASS)).rejects.toThrow(
      StorageError,
    );
  });

  it("finds a private registration when the public index is forbidden (sst-6n0m)", async () => {
    const storage = createMemoryStorage({ root: ROOT });
    await put(
      storage,
      `${ROOT}profile/card`,
      `<${WEBID}> pim:preferencesFile <${PREFS}>; solid:publicTypeIndex <${PUBLIC}>.`,
    );
    await put(storage, PREFS, `<${WEBID}> solid:privateTypeIndex <${PRIVATE}>.`);
    await put(
      storage,
      PRIVATE,
      `<#r> a solid:TypeRegistration; solid:forClass <${CLASS}>; solid:instanceContainer <${REGISTERED}>.`,
    );
    await put(storage, PUBLIC, "");
    const readRdf = storage.readRdf.bind(storage);
    storage.readRdf = async (url, options) => {
      if (url === PUBLIC) throw new StorageError("forbidden", { url, method: "GET" });
      return readRdf(url, options);
    };
    const index = createTypeIndex({ storage, features: storage.features, profile: WEBID });
    expect(await findTolerant(index, CLASS)).toEqual({
      locations: [REGISTERED],
      degraded: "forbidden",
    });
  });

  it("stays degraded with no locations when the private retry is unusable too", async () => {
    const find = vi.fn(async () => Promise.reject(fail("not-rdf")));
    expect(await findTolerant({ find } as unknown as TypeIndex, CLASS)).toEqual({
      locations: [],
      degraded: "not-rdf",
    });
    expect(find).toHaveBeenLastCalledWith(CLASS, { sources: ["private", "lws-search"] });
    const flaky = vi
      .fn()
      .mockRejectedValueOnce(fail("forbidden"))
      .mockRejectedValueOnce(fail("network"));
    await expect(findTolerant({ find: flaky } as unknown as TypeIndex, CLASS)).rejects.toThrow(
      StorageError,
    );
  });
});
