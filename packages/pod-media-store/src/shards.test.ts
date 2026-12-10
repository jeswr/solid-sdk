// AUTHORED-BY Codex GPT-6
import type { Entry } from "@jeswr/storage-client";
import { describe, expect, it, vi } from "vitest";
import { harness, must, putInput, serverNames, shardOf } from "../test/support.js";
import { encodeCursor } from "./cursor.js";

const aborted = { ok: false, error: { kind: "failed", reason: "aborted" } };
const invalidCursor = { ok: false, error: { kind: "failed", reason: "invalid-cursor" } };
const badListing = { ok: false, error: { kind: "failed", reason: "storage" } };

describe.each(["solid", "lws"] as const)("read-only shard browsing (%s)", (protocol) => {
  it("leaves a missing library absent and honours cancellation", async () => {
    const h = await harness(protocol);
    expect(must(await h.store.listShards())).toEqual([]);
    expect(h.store.library).toBeNull();
    expect(await h.store.listShards({ signal: AbortSignal.abort() })).toEqual(aborted);
  });

  it("includes empty years, filters non-shards and reads no month contents to list folders", async () => {
    const h = await harness(protocol, {}, protocol === "lws" ? serverNames : undefined, 1);
    const a = must(await h.store.put(putInput()));
    const march = must(
      await h.store.put(putInput({ seed: 2, createdAt: new Date("2026-03-01Z") })),
    );
    const mayUrl = (await h.storage.parentOf(a.descriptionUrl)) as string;
    const marchUrl = (await h.storage.parentOf(march.descriptionUrl)) as string;
    const yearUrl = (await h.storage.parentOf(mayUrl)) as string;
    const lib = h.store.library as string;
    const empty = await h.storage.create(lib, null, { kind: "container", name: "2027" });
    await h.storage.create(lib, "x", { name: "2028", contentType: "text/plain" });
    await h.storage.create(yearUrl, "x", { name: "07", contentType: "text/plain" });
    for (const name of ["00", "13", "1", "abc"]) {
      await h.storage.create(yearUrl, null, { kind: "container", name });
    }
    const store = await h.reopen();
    const listAll = vi.spyOn(h.storage, "listAll");
    const read = vi.spyOn(h.storage, "read");
    expect(must(await store.listShards({}))).toEqual([
      { key: "2027", url: empty.url, months: [] },
      {
        key: "2026",
        url: yearUrl,
        months: [
          { key: "2026/05", url: mayUrl },
          { key: "2026/03", url: marchUrl },
        ],
      },
    ]);
    expect(listAll.mock.calls.map(([url]) => url).sort()).toEqual([lib, yearUrl, empty.url].sort());
    expect(read).not.toHaveBeenCalled();
    expect(must(await store.list({ shard: mayUrl })).items.map((x) => x.descriptionUrl)).toEqual([
      a.descriptionUrl,
    ]);
    expect(await store.list({ shard: yearUrl })).toMatchObject({ ok: false });
    expect(await store.list({ shard: "https://elsewhere.example/" })).toMatchObject({ ok: false });
    expect(await store.list({ shard: null as never })).toMatchObject({
      error: { reason: "invalid-input" },
    });
  });

  it("uses only scoped child containers and honours protocol-specific naming", async () => {
    const h = await harness(protocol);
    must(await h.store.put(putInput()));
    const library = h.store.library as string;
    const year = `${library}2026/`;
    const month = shardOf(h.store);
    const folder = (url: string, displayName: string): Entry => ({
      url,
      displayName,
      kind: "container",
      contentType: null,
      size: null,
      types: [],
      modified: null,
    });
    const store = await h.reopen({
      storage: {
        ...h.storage,
        async *listAll(url, opts) {
          yield* h.storage.listAll(url, opts);
          if (url === library) yield folder(year, "2026");
          if (url !== year) return;
          yield folder(month, "05");
          yield folder(year, "01");
          yield folder(library, "02");
          yield folder(h.storage.root, "03");
          yield folder("https://foreign.example/04/", "04");
          yield folder(`${year}09/?q=1`, "09");
          yield folder(`${year}10`, "not a month");
          yield folder(`${year}11/`, "not a month");
          yield folder(`${library}opaque`, "12");
        },
      },
    });
    const [found] = must(await store.listShards());
    expect(found?.months).toEqual([
      protocol === "solid"
        ? { key: "2026/11", url: `${year}11/` }
        : { key: "2026/12", url: `${library}opaque` },
      { key: "2026/05", url: month },
    ]);
  });

  it("keeps skip counts, order and cursors inside the selected month", async () => {
    const h = await harness(protocol, {}, undefined, 1);
    for (const seed of [1, 2, 3]) must(await h.store.put(putInput({ seed })));
    const shard = shardOf(h.store);
    await h.storage.create(shard, "", { name: "pending", contentType: "application/ld+json" });
    await h.storage.create(shard, "?", { name: "broken", contentType: "application/ld+json" });
    await h.storage.create(shard, null, { name: "nested", kind: "container" });
    await h.storage.create(h.store.library as string, null, { name: "other", kind: "container" });
    const before = must(await h.store.list());
    expect(before.skipped).toEqual({ pending: 1, unparseable: 1, foreign: 2, outOfScope: 0 });
    const other = must(
      await h.store.put(putInput({ seed: 9, createdAt: new Date("2025-01-01Z") })),
    );
    expect(must(await h.store.list({ shard }))).toEqual(before);
    let page = must(await h.store.list({ shard, limit: 1 }));
    const first = page.next as string;
    const ids = page.items.map((x) => x.descriptionUrl);
    const fresh = await h.reopen();
    while (page.next !== null) {
      page = must(await fresh.list({ shard, limit: 1, cursor: page.next }));
      ids.push(...page.items.map((x) => x.descriptionUrl));
      expect(ids.length).toBeLessThanOrEqual(3);
    }
    expect(ids).toEqual(before.items.map((x) => x.descriptionUrl));
    expect(
      await fresh.list({
        shard: (await h.storage.parentOf(other.descriptionUrl)) as string,
        cursor: first,
      }),
    ).toEqual(invalidCursor);
    expect(
      await fresh.list({
        shard,
        cursor: encodeCursor({ shard: "2099/12", shardUrl: shard, page: null, offset: 0 }),
      }),
    ).toEqual(invalidCursor);
  });
});

describe("LWS month page walk", () => {
  async function fixture() {
    const h = await harness("lws");
    must(await h.store.put(putInput()));
    const shard = shardOf(h.store);
    const original = await h.storage.list(shard);
    const list = vi.fn(h.storage.list);
    const reopen = () => h.reopen({ storage: { ...h.storage, list } });
    return { store: await reopen(), original, shard, list, reopen };
  }

  it("selects distinct containers sharing a month label by URL", async () => {
    const h = await harness("lws", {}, serverNames);
    const kept = must(await h.store.put(putInput()));
    const first = (await h.storage.parentOf(kept.descriptionUrl)) as string;
    const year = (await h.storage.parentOf(first)) as string;
    const second = await h.storage.create(year, null, { kind: "container", name: "another-id" });
    await h.storage.setMetadata(
      second.url,
      [{ op: "add", rel: "related", href: second.url, title: "05" }],
      {
        ifMatch: (await h.storage.metadata(second.url)).etag as string,
      },
    );
    const store = await h.reopen();
    const years = must(await store.listShards());
    expect(years[0]?.months.map((month) => month.key)).toEqual(["2026/05", "2026/05"]);
    expect(years[0]?.months.map((month) => month.url).sort()).toEqual([first, second.url].sort());
    expect(must(await store.list({ shard: second.url })).items).toHaveLength(0);
    const page = must(await store.list({ shard: first, limit: 1 }));
    expect(page.items.map((item) => item.descriptionUrl)).toEqual([kept.descriptionUrl]);
    expect(page.next).toBeNull();
  });

  it("rejects a cycle even across public cursors and a store reopen", async () => {
    const { store, original, shard, list, reopen } = await fixture();
    const second = `${shard}?page=2`;
    const third = `${shard}?page=3`;
    list.mockImplementation(async (_url, opts) => ({
      ...original,
      next: { url: opts?.cursor?.url === second ? third : second },
    }));
    let page = must(await store.list({ shard, limit: 1 }));
    const reopened = await reopen();
    page = must(await reopened.list({ shard, limit: 1, cursor: page.next as string }));
    const cold = await reopen();
    expect(await cold.list({ shard, limit: 1, cursor: page.next as string })).toEqual(badListing);
    expect(list.mock.calls.slice(-3).map(([, opts]) => opts?.cursor?.url)).toEqual([
      undefined,
      second,
      third,
    ]);
  });

  it.each([
    false,
    true,
  ])("accepts exactly 10,000 pages and rejects a further link (overflow=%s)", async (overflow) => {
    const { store, original, shard, list } = await fixture();
    let pages = 0;
    list.mockImplementation(async () => {
      pages++;
      if (pages > 10000) throw new Error("cap was exceeded");
      return {
        ...original,
        items: [],
        next: pages < 10000 || overflow ? { url: `${shard}?p=${pages}` } : null,
      };
    });
    const result = await store.list();
    expect(pages).toBe(10000);
    if (overflow) expect(result).toEqual(badListing);
    else expect(must(result).next).toBeNull();
  });

  it("checks abort before following a next link from an empty page", async () => {
    const { store, original, shard, list } = await fixture();
    const controller = new AbortController();
    list.mockImplementation(async () => {
      controller.abort();
      return { ...original, items: [], next: { url: `${shard}?page=2` } };
    });
    expect(await store.list({ shard, signal: controller.signal })).toEqual(aborted);
    expect(list).toHaveBeenCalledTimes(1);
  });
});
