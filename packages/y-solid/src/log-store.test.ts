// AUTHORED-BY Claude Opus 5.5
import type { StorageClient } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { encodeLogBody } from "./header.js";
import { SolidLogStore } from "./log-store.js";
import { hooked, makeStorage, members, ROOT } from "./testStorage.js";

function update(text: string): Uint8Array {
  const doc = new Y.Doc();
  doc.getText("t").insert(0, text);
  return Y.encodeStateAsUpdate(doc);
}

function storageError(code: string): Error {
  return Object.assign(new Error(code), { code });
}

describe("SolidLogStore construction and containment", () => {
  it("rejects non-canonical, foreign or slashless containers", async () => {
    const { storage } = await makeStorage();
    expect(() => new SolidLogStore({ storage, container: "not a url" })).toThrow(TypeError);
    expect(() => new SolidLogStore({ storage, container: `${ROOT}doc/?q` })).toThrow(TypeError);
    expect(() => new SolidLogStore({ storage, container: `${ROOT}doc` })).toThrow(/end with/);
    expect(() => new SolidLogStore({ storage, container: "https://evil.example/doc/" })).toThrow(
      /outside the storage/,
    );
  });

  it("accepts only direct, canonical children on Solid", async () => {
    const { storage, container } = await makeStorage();
    const store = new SolidLogStore({ storage, container });
    expect(store.isMember(`${container}a.yupdate`)).toBe(true);
    for (const url of [
      container,
      `${container}sub/`,
      `${container}sub/a`,
      `${ROOT}other/a`,
      `https://evil.example/doc/a`,
      `${container}a?x=1`,
      `${container}a#f`,
      `${container}../a`,
      "::",
    ]) {
      expect(store.isMember(url), url).toBe(false);
    }
  });

  it("accepts listed same-origin members within the storage on LWS", async () => {
    const storage = createMemoryStorage({ protocol: "lws", root: ROOT });
    const store = new SolidLogStore({ storage, container: `${ROOT}doc` });
    expect(store.isMember(`${ROOT}anywhere/x`)).toBe(true);
    expect(store.isMember(`${ROOT}doc`)).toBe(false);
    expect(store.isMember("https://evil.example/x")).toBe(false);
  });
});

describe("SolidLogStore I/O", () => {
  it("appends headered updates with name hints and reads them back", async () => {
    for (const protocol of ["solid", "lws"] as const) {
      const { storage, container } = await makeStorage(protocol);
      const store = new SolidLogStore({ storage, container, clock: () => 1234 });
      const url = await store.append(update("hi"));
      expect(url).toMatch(/0000000001234-[a-z2-7]{8}\.yupdate$/);
      const snap = await store.writeSnapshot(update("snap"));
      expect(snap).toMatch(/snapshot-0000000001234-[a-z2-7]{8}\.ysnap$/);
      expect(await store.list()).toEqual([url, snap].sort());
      const read = await store.read(url);
      expect(read).toMatchObject({ status: "ok", item: { kind: "update", order: { ms: 1234 } } });
      const readSnap = await store.read(snap);
      expect(readSnap).toMatchObject({ status: "ok", item: { kind: "snapshot" } });
    }
  });

  it("returns an empty list for a missing container and rethrows other list failures", async () => {
    const storage = createMemoryStorage({ root: ROOT });
    const store = new SolidLogStore({ storage, container: `${ROOT}missing/` });
    expect(await store.list()).toEqual([]);
    const failing = hooked(storage, (method) => {
      if (method === "listAll") throw storageError("forbidden");
    });
    await expect(
      new SolidLogStore({ storage: failing, container: `${ROOT}missing/` }).list(),
    ).rejects.toThrow("forbidden");
  });

  it("skips sub-containers and caps the member count", async () => {
    const { storage, container } = await makeStorage();
    await storage.create(container, null, { kind: "container", name: "nested" });
    const store = new SolidLogStore({ storage, container, maxMembers: 2 });
    await store.append(update("a"));
    await store.append(update("b"));
    expect(await store.list()).toHaveLength(2);
    await store.append(update("c"));
    await expect(store.list()).rejects.toThrow(/more than 2 members/);
  });

  it("classifies gone, oversized, foreign and non-member reads without throwing", async () => {
    const { storage, container } = await makeStorage();
    const store = new SolidLogStore({ storage, container, maxUpdateBytes: 64 });
    expect(await store.read(`${container}nope`)).toEqual({ status: "gone" });
    const big = await storage.create(container, new Uint8Array(100), {
      contentType: "application/octet-stream",
      name: "big",
    });
    const bigRead = await store.read(big.url);
    expect(bigRead.status).toBe("invalid");
    const turtle = await storage.create(container, "<a> <b> <c> .", {
      contentType: "text/turtle",
      name: "foreign.ttl",
    });
    expect((await store.read(turtle.url)).status).toBe("invalid");
    const outside = await store.read("https://evil.example/x");
    expect(outside.status).toBe("invalid");
    const failing = hooked(storage, (method) => {
      if (method === "read") throw storageError("forbidden");
    });
    await expect(new SolidLogStore({ storage: failing, container }).read(big.url)).rejects.toThrow(
      "forbidden",
    );
  });

  it("falls back to the legacy reading when a headered body does not decode", async () => {
    const { storage, container } = await makeStorage();
    const store = new SolidLogStore({ storage, container });
    // A valid v1 update, and a JYU1 header followed by garbage.
    const legacy = await storage.create(container, update("v1"), {
      contentType: "application/octet-stream",
      name: "000001700000000-legacy",
    });
    const garbage = encodeLogBody("update", new Uint8Array([255, 255, 255]), 1, new Uint8Array(5));
    const bad = await storage.create(container, garbage, {
      contentType: "application/octet-stream",
      name: "bad.yupdate",
    });
    expect(await store.read(legacy.url)).toMatchObject({
      status: "ok",
      item: { kind: "legacy", order: { ms: 1_700_000_000 } },
    });
    expect((await store.read(bad.url)).status).toBe("invalid");
  });

  it("reads a member whose name has a malformed percent escape", async () => {
    const { storage, container } = await makeStorage();
    const body = new SolidLogStore({ storage, container });
    const real = await body.append(update("x"));
    const odd = `${container}a%ZZ`;
    const stub: StorageClient = {
      ...storage,
      read: (url, opts) => storage.read(url === odd ? real : url, opts),
    };
    expect(await new SolidLogStore({ storage: stub, container }).read(odd)).toMatchObject({
      status: "ok",
      item: { url: odd, kind: "update" },
    });
  });

  it("retries a taken name once, then fails", async () => {
    const { storage, container } = await makeStorage();
    let calls = 0;
    const fixed = () => new Uint8Array([1, 2, 3, 4, 5]);
    const store = new SolidLogStore({ storage, container, clock: () => 7, random: fixed });
    await store.append(update("a"));
    await expect(store.append(update("b"))).rejects.toMatchObject({ code: "conflict" });
    const flaky = new SolidLogStore({
      storage,
      container,
      clock: () => 7,
      random: () => (calls++ === 0 ? fixed() : new Uint8Array([9, 9, 9, 9, 9])),
    });
    await expect(flaky.append(update("c"))).resolves.toMatch(/\.yupdate$/);
  });

  it("refuses an unconfirmed create and a server-chosen URL outside the log", async () => {
    const { storage, container } = await makeStorage();
    const notCreated: StorageClient = {
      ...storage,
      create: async () => ({ url: `${container}x`, etag: null, created: false }),
    };
    await expect(
      new SolidLogStore({ storage: notCreated, container }).writeSnapshot(update("s")),
    ).rejects.toThrow(/not confirmed/);
    const escaped: StorageClient = {
      ...storage,
      create: async () => ({ url: `${ROOT}elsewhere`, etag: null, created: true }),
    };
    await expect(
      new SolidLogStore({ storage: escaped, container }).append(update("s")),
    ).rejects.toThrow(/outside the log/);
  });

  it("deletes only with the read ETag", async () => {
    const { storage, container } = await makeStorage();
    const store = new SolidLogStore({ storage, container });
    const url = await store.append(update("a"));
    const read = await store.read(url);
    if (read.status !== "ok" || read.item.etag === null) throw new Error("unreadable");
    expect(await store.remove(url, '"stale"')).toBe("changed");
    expect(await members(storage, container)).toEqual([url]);
    expect(await store.remove(url, read.item.etag)).toBe("deleted");
    expect(await store.remove(url, read.item.etag)).toBe("gone");
    await expect(store.remove(`${ROOT}other`, read.item.etag)).rejects.toThrow(/non-member/);
    const failing = hooked(storage, (method) => {
      if (method === "delete") throw storageError("forbidden");
    });
    await expect(
      new SolidLogStore({ storage: failing, container }).remove(url, "e"),
    ).rejects.toThrow("forbidden");
  });

  it("passes abort signals through", async () => {
    const { storage, container } = await makeStorage();
    const seen: unknown[] = [];
    const spy = hooked(storage, (_method, args) => {
      seen.push(args.at(-1));
    });
    const store = new SolidLogStore({ storage: spy, container });
    const signal = new AbortController().signal;
    const url = await store.append(update("a"), signal);
    await store.writeSnapshot(update("b"), signal);
    await store.list(signal);
    const read = await store.read(url, signal);
    if (read.status !== "ok") throw new Error("unreadable");
    await store.remove(url, read.item.etag as string, signal);
    expect(seen.filter((arg) => (arg as { signal?: unknown })?.signal === signal)).toHaveLength(5);
  });
});
