// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Codex GPT-6
import { DataFactory, Parser, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { PrivateDestinationError } from "../errors.js";
import type { ConnectorState } from "../types.js";
import { PodThing, SCHEMA } from "../vocab.js";
import {
  createFakeTwoWayAdapter,
  createMemorySyncPod,
  type FakeTwoWayOptions,
  fakeSyncDocument,
} from "./fake-platform.js";
import { canonicalHash, sha256, syncItemSlug } from "./hash.js";
import { createLinkStore } from "./link-store.js";
import { runTwoWaySync } from "./runner.js";
import type { SyncConnection, SyncLink, SyncPorts, TwoWaySyncReport } from "./types.js";
import { LinkRecord, SYNC, SyncMetadata } from "./vocab.js";

const PROV = "http://www.w3.org/ns/prov#";
const ITEM = await syncItemSlug("account/items", "remote-1");
const NEW = "account/items/new.ttl";

function present<T>(value: T | undefined | null): T {
  if (value == null) throw new Error("Missing expected fixture value.");
  return value;
}
function fixture(connection: Partial<SyncConnection> = {}, fake: FakeTwoWayOptions = {}) {
  const pod = createMemorySyncPod();
  const { adapter, platform } = createFakeTwoWayAdapter("account", fake);
  const ports: SyncPorts = {
    podWriter: pod.writer,
    sourceAuth: { fetch: vi.fn() },
    scopes: ["fake:write"],
  };
  const options = { account: "account", ...connection };
  return {
    pod,
    adapter,
    platform,
    ports,
    url: (slug: string) => pod.writer.resolve(slug),
    run: (extra: Partial<SyncPorts> = {}, settings: Partial<SyncConnection> = {}) =>
      runTwoWaySync(adapter, { ...options, ...settings }, { ...ports, ...extra }),
  };
}
type Fixture = ReturnType<typeof fixture>;
async function readLinks(f: Fixture) {
  const links = createLinkStore(f.pod.writer, "account");
  await links.load();
  return links;
}
const liveRemote = (f: Fixture) => [...f.platform.items.values()].filter((i) => !i.deleted);
const under = (f: Fixture, tree: string) =>
  [...f.pod.documents.keys()].filter((u) => u.includes(`/account/${tree}/`));
const skipsOf = (report: TwoWaySyncReport) =>
  report.skippedItems.map((item) => `${item.direction}:${item.reason}`);
/** Store Turtle at `slug` directly, as the owner editing the pod would. */
async function putTurtle(f: Fixture, slug: string, turtle: string) {
  const url = f.url(slug);
  const dataset = new Store(
    new Parser({ baseIRI: url }).parse(
      `@prefix s: <${SCHEMA}>. @prefix prov: <${PROV}>. ${turtle}`,
    ),
  );
  await f.pod.writer.write({ ...fakeSyncDocument(url, ""), dataset });
  return url;
}
/** The delta omits everything: only the outbound half of the run acts. */
const quietImport = (f: Fixture) => {
  f.adapter.import = async () => ({});
};
/** List the container as the host does, minus `omit` and plus `extra` phantom entries. */
function relist(f: Fixture, change: { omit?: string; extra?: string[]; etags?: boolean }) {
  const list = f.pod.writer.list;
  f.pod.writer.list = async function* (container) {
    for await (const entry of list(container)) {
      if (entry.url === change.omit) continue;
      yield change.etags === false ? { url: entry.url } : entry;
    }
    for (const url of change.extra ?? []) yield { url, etag: '"phantom"' };
  };
}
/** Fail reads of one pod URL. */
function failRead(f: Fixture, url: string, error: Error) {
  const read = f.pod.writer.read;
  f.pod.writer.read = async (slug) => {
    if (f.url(slug) === url) throw error;
    return read(slug);
  };
}
/** A linked item, then an open create intent left by a crash after the provider stored it. */
async function crashedCreate(f: Fixture) {
  await f.pod.put(NEW, "new");
  f.platform.crashAfterCreate = true;
  await f.run();
  const link = present((await readLinks(f)).byPodUrl(f.url(NEW)));
  expect(link.pendingCreate).toBeDefined();
  return link;
}
/** An item both sides edited under the manual policy. */
async function manualConflict(f: Fixture) {
  f.platform.set("old");
  await f.run();
  await f.pod.put(ITEM, "pod");
  f.platform.set("remote");
  await f.run({}, { conflictPolicy: "manual" });
  return present((await readLinks(f)).byRemoteId("remote-1"));
}

describe("declarations and options are validated before any pod I/O", () => {
  it.each<[string, (f: Fixture) => Promise<unknown>, string]>([
    [
      "a non-boolean opt-in",
      (f) => f.run({}, { writeBack: "yes" as never }),
      "Invalid sync opt-in.",
    ],
    [
      "run limits without a request cap",
      (f) => f.run({ limits: { maxItems: 1 } as never }),
      "Invalid sync run limit.",
    ],
    ["a zero resource cap", (f) => f.run({ maxResources: 0 }), "Invalid sync resource cap."],
    [
      "a non-boolean deduplication declaration",
      (f) => {
        Object.assign(f.adapter, { deduplicatesCreateKeys: "no" });
        return f.run();
      },
      "Invalid create deduplication declaration.",
    ],
    [
      "item subjects that are not a function",
      (f) => {
        Object.assign(f.adapter, { itemSubjects: [] });
        return f.run();
      },
      "Invalid item subject declaration.",
    ],
    [
      "no write-back container",
      (f) => {
        Object.assign(f.adapter, { writeBackContainers: [] });
        return f.run();
      },
      "Declare 1–32 write-back containers.",
    ],
    [
      "a reserved container",
      (f) => {
        Object.assign(f.adapter, { writeBackContainers: ["links/"] });
        return f.run();
      },
      "Invalid write-back container.",
    ],
    [
      "a traversing container",
      (f) => {
        Object.assign(f.adapter, { writeBackContainers: ["../items/"] });
        return f.run();
      },
      "Invalid write-back container.",
    ],
    [
      "a repeated container",
      (f) => {
        Object.assign(f.adapter, { writeBackContainers: ["items/", "items/"] });
        return f.run();
      },
      "Overlapping write-back containers.",
    ],
    [
      "a nested container",
      (f) => {
        Object.assign(f.adapter, { writeBackContainers: ["items/", "items/archive/"] });
        return f.run();
      },
      "Overlapping write-back containers.",
    ],
  ])("rejects %s", async (_name, run, message) => {
    const f = fixture();
    f.platform.set("initial");
    await expect(run(f)).rejects.toThrow(message);
    expect(f.pod.documents.size).toBe(0);
    expect(f.pod.verified).toEqual([]);
  });
  it("reports the previous health counts when the run is cancelled before the links load", async () => {
    const f = fixture();
    const sync = { conflicts: 2, pendingDeletes: 1, failed: 0, unlinkedImports: 0, deferred: 0 };
    const state: ConnectorState = {
      connectedAt: "2026-01-01T00:00:00.000Z",
      lastOutcome: "success",
      counts: { documents: 1, items: 1, skipped: 0 },
      sync,
    };
    const onState = vi.fn();
    await expect(
      f.run({ signal: AbortSignal.abort(new Error("stop")), state, onState }),
    ).rejects.toThrow("stop");
    expect(onState.mock.calls[0]?.[0].sync).toEqual(sync);
    expect(f.pod.documents.size).toBe(0);
  });
});

describe("import context ports", () => {
  it("keeps mapped resources behind ctx.sync and passes other writes to the session", async () => {
    const f = fixture();
    const writeBinary = vi.fn(async (doc: { slug: string }) => ({
      url: f.url(doc.slug),
      created: true,
    }));
    const outcomes: string[] = [];
    f.adapter.import = async (ctx) => {
      const body = new Uint8Array([1]);
      const binary = (slug: string) => ({ slug, body, contentType: "application/octet-stream" });
      for (const attempt of [
        () => ctx.write(fakeSyncDocument(f.url("account/items/x.ttl"), "x")),
        () => present(ctx.writeBinary)(binary("account/items/x.bin")),
        () => present(ctx.remove)("account/items/x.ttl"),
        () => ctx.sync.resolve("remote-9", 5 as never),
        () => ctx.sync.resolve("remote-9", "account/elsewhere"),
        // Access-control resources beside the items are not mapped items.
        () => present(ctx.remove)("account/items/x.ttl.acl"),
      ])
        outcomes.push(
          await attempt().then(
            () => "accepted",
            (error: Error) => error.message,
          ),
        );
      await ctx.write(fakeSyncDocument(f.url("account/notes/n.ttl"), "note"));
      await ctx.write(fakeSyncDocument(f.url("account/notes/gone.ttl"), "gone"));
      await present(ctx.writeBinary)(binary("account/files/a.bin"));
      await present(ctx.remove)("account/notes/gone.ttl");
      return {};
    };
    const report = await f.run({ podWriter: { ...f.pod.writer, writeBinary } as never });
    expect(outcomes).toEqual([
      "Use ctx.sync.upsert for mapped resources.",
      "Mapped resources must be RDF and use ctx.sync.upsert.",
      "Use ctx.sync.delete for mapped resources.",
      "Invalid sync item prefix.",
      "Sync item prefix must be a declared write-back container.",
      "accepted",
    ]);
    expect(f.pod.name("account/notes/n.ttl")).toBe("note");
    expect(f.pod.documents.has(f.url("account/notes/gone.ttl"))).toBe(false);
    expect(writeBinary).toHaveBeenCalledOnce();
    expect(under(f, "items")).toEqual([]);
    expect(report.failed).toBe(0);
  });
  it("holds the cursor for a delete without a usable remote identity", async () => {
    const f = fixture();
    f.adapter.import = async (ctx) => {
      await ctx.sync.delete(5 as never, "v1");
      return { cursor: "next" };
    };
    const report = await f.run({ state: undefined });
    expect(report).toMatchObject({ failed: 1, cursorHeld: true, skippedItems: [] });
    expect(report.cursor).toBeUndefined();
  });
  it("skips an item mapped outside the declared containers or onto another identity's URL", async () => {
    const f = fixture();
    f.platform.set("initial");
    await f.run();
    f.adapter.import = async (ctx) => {
      const item = (remoteId: string, slug: string) => ({
        remoteId,
        remoteVersion: "v2",
        document: fakeSyncDocument(f.url(slug), "moved"),
      });
      await ctx.sync.upsert(item("remote-1", "account/items/elsewhere.ttl"));
      await ctx.sync.upsert(item("remote-2", ITEM));
      await ctx.sync.upsert(item("remote-3", "account/other/x.ttl"));
      return {};
    };
    const report = await f.run();
    expect(report.skippedItems).toEqual([
      { direction: "inbound", remoteId: "remote-1", reason: "mapping-failed" },
      { direction: "inbound", remoteId: "remote-2", reason: "mapping-failed" },
      { direction: "inbound", remoteId: "remote-3", reason: "read-failed" },
    ]);
    expect(f.pod.name(ITEM)).toBe("initial");
    expect(under(f, "items")).toHaveLength(1);
    expect(under(f, "other")).toEqual([]);
  });
  it("lists failures inbound first and offers only inbound identities for retry", async () => {
    const f = fixture({ writeBack: true });
    await crashedCreate(f);
    await f.pod.put("account/items/bad.ttl", "bad");
    f.adapter.findByIdempotencyKey = async () => {
      throw new Error("lookup unavailable");
    };
    const toRemote = f.adapter.toRemote;
    f.adapter.toRemote = (resource) => {
      if (resource.url.endsWith("bad.ttl")) throw new Error("unmappable");
      return toRemote(resource);
    };
    let pending: readonly string[] = [];
    f.adapter.import = async (ctx) => {
      ctx.sync.fail("remote-7");
      pending = ctx.sync.pendingRemoteIds();
      return {};
    };
    const report = await f.run();
    expect(pending).toEqual(["remote-7"]);
    expect(skipsOf(report)).toEqual([
      "inbound:mapping-failed",
      "outbound:remote-failed",
      "outbound:mapping-failed",
    ]);
  });
});

describe("host capability gaps", () => {
  it("keeps the pod item when the host cannot delete resources", async () => {
    const f = fixture();
    f.platform.set("initial");
    await f.run();
    f.platform.remove();
    const report = await f.run({ podWriter: { ...f.pod.writer, remove: undefined } });
    expect(skipsOf(report)).toEqual(["inbound:write-failed"]);
    expect(f.pod.name(ITEM)).toBe("initial");
  });
  it("verifies a write whose host returned no validator by reading it back", async () => {
    const f = fixture();
    const write = f.pod.writer.write;
    let concurrent = false;
    f.pod.writer.write = async (doc, ...rest) => {
      const written = await write(doc, ...rest);
      if (!written.url.includes("/items/")) return written;
      if (concurrent) await write(fakeSyncDocument(written.url, "someone else"));
      return { ...written, etag: undefined };
    };
    f.platform.set("initial");
    expect((await f.run()).failed).toBe(0);
    const link = present((await readLinks(f)).byRemoteId("remote-1"));
    expect(link.podEtag).toBe(f.pod.documents.get(f.url(ITEM))?.etag);
    // A different representation is there when the runner reads back: the link keeps its
    // previous validator and the item is retried.
    concurrent = true;
    f.platform.set("changed");
    expect(skipsOf(await f.run())).toEqual(["inbound:write-failed"]);
    expect(present((await readLinks(f)).byRemoteId("remote-1")).podEtag).toBe(link.podEtag);
  });
  it("skips an item whose host-resolved URL carries a query", async () => {
    const f = fixture();
    const resolve = f.pod.writer.resolve;
    const podWriter = {
      ...f.pod.writer,
      resolve: (slug: string) =>
        slug.includes("?")
          ? `${resolve("account/")}${slug.slice("account/".length)}`
          : resolve(slug),
    };
    f.adapter.import = async (ctx) => {
      await ctx.sync.upsert({
        remoteId: "remote-1",
        remoteVersion: "v1",
        document: { ...fakeSyncDocument(f.url(ITEM), "x"), slug: `${ITEM}?version=2` },
      });
      return {};
    };
    const report = await f.run({ podWriter });
    expect(skipsOf(report)).toEqual(["inbound:read-failed"]);
    expect(under(f, "items")).toEqual([]);
  });
});

describe("inbound edges", () => {
  it("keeps an unmapped pod fact over the provider's value for the same property", async () => {
    const f = fixture();
    const url = f.url(ITEM);
    let turtle = `<#item> s:name "one"; s:description "from provider".`;
    f.adapter.import = async (ctx) => {
      await ctx.sync.resolve("remote-1", "account/items");
      const dataset = new Store(
        new Parser({ baseIRI: url }).parse(`@prefix s: <${SCHEMA}>. ${turtle}`),
      );
      await ctx.sync.upsert({
        remoteId: "remote-1",
        remoteVersion: turtle,
        document: { ...fakeSyncDocument(url, ""), dataset },
      });
      return {};
    };
    await f.run();
    const stored = present(await f.pod.writer.read(ITEM));
    new PodThing(`${url}#item`, stored.dataset, DataFactory).description = "mine";
    await f.pod.writer.write({ ...fakeSyncDocument(url, ""), dataset: stored.dataset });
    turtle = `<#item> s:name "two"; s:description "provider again"; s:url <https://example.test/>.`;
    await f.run();
    const after = present(f.pod.documents.get(url)).dataset;
    const item = new PodThing(`${url}#item`, after, DataFactory);
    expect([item.name, item.description]).toEqual(["two", "mine"]);
    expect([...after].map((q) => q.object.value)).toContain("https://example.test/");
  });
  it("ignores provider activity while a remote delete is still being applied to the pod", async () => {
    const f = fixture();
    f.platform.set("initial");
    await f.run();
    f.platform.remove();
    f.pod.writer.remove = async () => {
      throw new Error("storage unavailable");
    };
    expect(skipsOf(await f.run())).toEqual(["inbound:write-failed"]);
    f.platform.set("restored");
    const report = await f.run();
    expect(report.conflicts).toBe(0);
    expect(f.pod.name(ITEM)).toBe("initial");
    expect((await readLinks(f)).byRemoteId("remote-1")).toMatchObject({
      status: "remote-deleted",
      pendingDelete: true,
    });
  });
  it("does not raise a conflict when a tombstone's own last version is replayed", async () => {
    const f = fixture();
    f.platform.set("initial");
    await f.run();
    f.platform.remove();
    await f.run();
    const tombstone = present((await readLinks(f)).byRemoteId("remote-1"));
    expect(tombstone.status).toBe("trashed");
    f.adapter.import = async (ctx) => {
      await ctx.sync.upsert({
        remoteId: "remote-1",
        remoteVersion: present(tombstone.remoteVersion),
        document: fakeSyncDocument(await ctx.sync.resolve("remote-1", "account/items"), "initial"),
      });
      return {};
    };
    const report = await f.run();
    expect(report).toMatchObject({ conflicts: 0, failed: 0 });
    expect(f.pod.name(ITEM)).toBeUndefined();
    expect(under(f, "conflicts")).toEqual([]);
  });
  it("keeps a remote edit of an item the owner removed as a manual conflict, not a re-import", async () => {
    const f = fixture();
    f.platform.set("initial");
    await f.run();
    f.pod.documents.delete(f.url(ITEM));
    f.platform.set("changed");
    const report = await f.run();
    expect(report).toMatchObject({ conflicts: 1, pendingDeletes: 1 });
    expect(f.pod.name(ITEM)).toBeUndefined();
    expect(report.issues[0]).toMatchObject({ conflict: { resolution: "manual" } });
  });
  it("tombstones a remote delete of an item that is already gone from the pod", async () => {
    const f = fixture();
    f.platform.set("initial");
    await f.run();
    f.pod.documents.delete(f.url(ITEM));
    f.platform.remove();
    const report = await f.run();
    expect(report.failed).toBe(0);
    const link = present((await readLinks(f)).byRemoteId("remote-1"));
    expect(link).toMatchObject({ status: "trashed", pendingDelete: false });
    expect(link.trashUrl).toBeUndefined();
    expect(under(f, "trash")).toEqual([]);
  });
});

describe("create intents", () => {
  it("records a duplicate when the key lookup returns an identity linked elsewhere", async () => {
    const f = fixture({ writeBack: true });
    const linked = f.platform.set("first");
    await f.run();
    await crashedCreate(f);
    quietImport(f);
    f.adapter.findByIdempotencyKey = async () => ({
      remoteId: "remote-1",
      remoteVersion: present(f.platform.items.get("remote-1")).version,
    });
    const report = await f.run();
    expect(skipsOf(report)).toEqual(["outbound:duplicate-identity"]);
    const links = await readLinks(f);
    expect(links.byPodUrl(f.url(NEW))).toMatchObject({
      conflict: { remoteId: "remote-1", resolution: "manual" },
    });
    expect(links.byRemoteId("remote-1")?.podUrl).toBe(f.url(ITEM));
    expect(f.platform.items.get("remote-1")?.name).toBe(linked.name);
    expect(f.platform.calls.create).toBe(1);
  });
  it("adopts a create the provider only reports on the second lookup, without re-sending it", async () => {
    const f = fixture({ writeBack: true });
    await crashedCreate(f);
    quietImport(f);
    const find = f.adapter.findByIdempotencyKey;
    let lookups = 0;
    f.adapter.findByIdempotencyKey = async (key, options) =>
      ++lookups === 1 ? undefined : find(key, options);
    const report = await f.run();
    expect(lookups).toBe(2);
    expect(report.outbound.created).toBe(0);
    expect(f.platform.calls.create).toBe(1);
    expect((await readLinks(f)).byPodUrl(f.url(NEW))).toMatchObject({
      remoteId: "created-1",
      needsInbound: true,
    });
  });
  it.each([
    ["missing", (f: Fixture, snapshot: string) => void f.pod.documents.delete(snapshot)],
    [
      "altered",
      (f: Fixture, snapshot: string) => {
        const stored = present(f.pod.documents.get(snapshot));
        new PodThing(`${f.url(NEW)}#item`, stored.dataset, DataFactory).name = "tampered";
      },
    ],
  ])("never sends a create whose snapshot is %s", async (_name, damage) => {
    const f = fixture({ writeBack: true });
    const intent = present((await crashedCreate(f)).pendingCreate);
    quietImport(f);
    f.adapter.findByIdempotencyKey = async () => undefined;
    damage(f, intent.resourceUrl);
    const report = await f.run();
    expect(skipsOf(report)).toEqual(["outbound:read-failed"]);
    expect(f.platform.calls.apply).toBe(1);
  });
  it("looks nothing up for a stored intent that already carries its remote identity", async () => {
    const f = fixture({ writeBack: true });
    const intent = await crashedCreate(f);
    const created = present(f.platform.items.get("created-1"));
    // Another writer recorded the identity but left the intent in place.
    await (await readLinks(f)).put({
      ...intent,
      remoteId: "created-1",
      remoteVersion: created.version,
    });
    quietImport(f);
    const report = await f.run();
    expect(skipsOf(report)).toEqual([]);
    expect(f.platform.calls).toMatchObject({ find: 0, create: 1, update: 1 });
    const link = present((await readLinks(f)).byPodUrl(f.url(NEW)));
    expect(link).toMatchObject({ remoteId: "created-1", needsInbound: true });
    expect(link.pendingCreate).toBeUndefined();
  });
  it("does not push an edit while its create still awaits inbound verification", async () => {
    const f = fixture({ writeBack: true });
    await f.pod.put(NEW, "new");
    expect((await f.run()).outbound.created).toBe(1);
    await f.pod.put(NEW, "edited");
    f.adapter.import = async (ctx) => {
      ctx.sync.fail("created-1");
      return {};
    };
    const report = await f.run();
    expect(report.outbound.updated).toBe(0);
    expect(f.platform.calls.update).toBe(0);
    expect(f.platform.items.get("created-1")?.name).toBe("new");
  });
  it("refuses a pod document that already uses its own snapshot URL as a subject", async () => {
    const f = fixture({ writeBack: true });
    await f.pod.put(NEW, "new");
    const url = f.url(NEW);
    const stored = present(f.pod.documents.get(url));
    const digest = await canonicalHash(stored.dataset, f.adapter.fieldsForHash, url, [
      `${url}#item`,
    ]);
    const key = await sha256(JSON.stringify([url, stored.etag, digest]));
    const snapshotUrl = f.url(`account/conflicts/${key}.ttl`);
    new PodThing(snapshotUrl, stored.dataset, DataFactory).name = "planted";
    const report = await f.run();
    expect(skipsOf(report)).toEqual(["outbound:write-failed"]);
    expect(f.platform.calls.apply).toBe(0);
    expect(f.pod.documents.has(snapshotUrl)).toBe(false);
  });
  it("refuses to reuse a snapshot slot holding different content", async () => {
    const f = fixture({ writeBack: true });
    await f.pod.put(NEW, "new");
    const url = f.url(NEW);
    const stored = present(f.pod.documents.get(url));
    const digest = await canonicalHash(stored.dataset, f.adapter.fieldsForHash, url, [
      `${url}#item`,
    ]);
    const slug = `account/conflicts/${await sha256(JSON.stringify([url, stored.etag, digest]))}.ttl`;
    const planted = fakeSyncDocument(url, "something else");
    new SyncMetadata(f.url(slug), planted.dataset, DataFactory).revisionOf = url;
    await f.pod.writer.write({ ...planted, slug });
    const report = await f.run();
    expect(skipsOf(report)).toEqual(["outbound:write-failed"]);
    expect(f.platform.calls.apply).toBe(0);
  });
});

describe("interrupted moves found on load", () => {
  const LinkDoc = /\/links\/[0-9a-f]{2}/;
  it("drops a stale record whose replacement a concurrent host removed meanwhile", async () => {
    const f = fixture();
    await f.run();
    const probe = await readLinks(f);
    const shard = await probe.shardOf(f.url("account/items/n0.ttl"));
    const urls: string[] = [];
    for (let i = 0; urls.length < 4; i++) {
      const url = f.url(`account/items/n${i}.ttl`);
      if ((await probe.shardOf(url)) === shard) urls.push(url);
    }
    const [from1, to1, from2, to2] = urls as [string, string, string, string];
    const write = f.pod.writer.write;
    // Two moves in one link document, each interrupted before its old record was dropped.
    for (const [from, to, remoteId] of [
      [from1, to1, "r1"],
      [from2, to2, "r2"],
    ] as const) {
      const links = await readLinks(f);
      await links.put({ podUrl: from, remoteId, remoteVersion: "v1" });
      let linkWrites = 0;
      f.pod.writer.write = async (doc, conditions) => {
        if (LinkDoc.test(doc.slug) && ++linkWrites === 2) throw new Error("interrupted");
        return write(doc, conditions);
      };
      await expect(links.move(from, { podUrl: to, remoteId, remoteVersion: "v1" })).rejects.toThrow(
        "interrupted",
      );
      f.pod.writer.write = write;
    }
    const other = await readLinks(f);
    expect(other.staleMoves().map((link) => link.podUrl)).toEqual([from1, from2]);
    // The other host removes both replacements just before this run's first link write.
    f.pod.writer.write = async (doc, conditions) => {
      if (LinkDoc.test(doc.slug)) {
        f.pod.writer.write = write;
        await other.delete(to1);
        await other.delete(to2);
      }
      return write(doc, conditions);
    };
    quietImport(f);
    const report = await f.run();
    expect(skipsOf(report)).toEqual([]);
    expect(report.failed).toBe(0);
    // The first replacement was already in hand and is kept; the second is not re-created
    // from a record this run no longer holds.
    expect((await readLinks(f)).all()).toEqual([
      expect.objectContaining({ podUrl: to1, remoteId: "r1" }),
    ]);
  });
});

describe("duplicate identities found on load", () => {
  it("drops a duplicate record whose pod resource does not exist", async () => {
    const f = fixture();
    f.platform.set("one");
    await f.run();
    const store = await readLinks(f);
    const copyUrl = f.url("account/items/copy.ttl");
    // A second record with the same identity, as a cross-process race could leave.
    const shard = await store.shardOf(copyUrl);
    const slug = `account/links/${shard.toString(16).padStart(2, "0")}.ttl`;
    const stored = await f.pod.writer.read(slug);
    const dataset = stored?.dataset ?? new Store();
    const record = new LinkRecord(`${f.url(slug)}#${await sha256(copyUrl)}`, dataset, DataFactory);
    record.types.add(SYNC.Link);
    record.record = { ...present(store.byRemoteId("remote-1")), podUrl: copyUrl };
    await f.pod.writer.write(
      { slug, dataset, category: "sync-links", forClass: SYNC.Link },
      stored?.etag ? { ifMatch: stored.etag } : { ifNoneMatch: "*" },
    );
    expect((await readLinks(f)).duplicates()).toHaveLength(1);
    const report = await f.run();
    expect(report).toMatchObject({ conflicts: 0, failed: 0 });
    const fresh = await readLinks(f);
    expect(fresh.duplicates()).toEqual([]);
    expect(fresh.all().map((link) => link.podUrl)).toEqual([f.url(ITEM)]);
  });
});

describe("outbound edges", () => {
  it("creates an owner's item that has blank-node structure and no import provenance", async () => {
    const f = fixture({ writeBack: true });
    await putTurtle(f, NEW, `<#item> s:name "mine"; s:review [ s:description "note" ].`);
    const report = await f.run();
    expect(report.outbound.created).toBe(1);
    expect(liveRemote(f).map((item) => item.name)).toEqual(["mine"]);
  });
  it("treats an item generated by one of this connector's import runs as an unlinked import", async () => {
    const f = fixture({ writeBack: true });
    const run = `${f.url("_provenance.ttl")}#run-2026`;
    await putTurtle(f, NEW, `<#item> s:name "imported"; prov:wasGeneratedBy <${run}>.`);
    const report = await f.run();
    expect(report).toMatchObject({ unlinkedImports: 1, failed: 0 });
    expect(f.platform.calls.apply).toBe(0);
  });
  it("skips a listed resource that is gone when it is read", async () => {
    const f = fixture({ writeBack: true });
    relist(f, { extra: [f.url("account/items/ghost.ttl")] });
    const report = await f.run();
    expect(report).toMatchObject({ failed: 0, outbound: { created: 0 } });
    expect(f.platform.calls.apply).toBe(0);
  });
  it("sends nothing for an unchanged item when the listing carries no validators", async () => {
    const f = fixture({ writeBack: true });
    f.platform.set("initial");
    await f.run();
    const before = present((await readLinks(f)).byRemoteId("remote-1"));
    relist(f, { etags: false });
    const writes = vi.spyOn(f.pod.writer, "write");
    const report = await f.run();
    expect(report.outbound).toEqual({ created: 0, updated: 0, deleted: 0 });
    expect(f.platform.calls.apply).toBe(0);
    expect(
      writes.mock.calls.filter(([doc]) => /\/links\/[0-9a-f]{2}\.ttl$/.test(doc.slug)),
    ).toEqual([]);
    expect((await readLinks(f)).byRemoteId("remote-1")?.podEtag).toBe(before.podEtag);
  });
  it("fails an update whose provider response names a different item", async () => {
    const f = fixture({ writeBack: true });
    f.platform.set("initial");
    await f.run();
    await f.pod.put(ITEM, "edited");
    quietImport(f);
    const apply = f.adapter.applyRemote;
    f.adapter.applyRemote = async (op, options) => ({
      ...(await apply(op, options)),
      remoteId: "someone-else",
    });
    const report = await f.run();
    expect(skipsOf(report)).toEqual(["outbound:write-failed"]);
    expect(report.outbound.updated).toBe(0);
    expect((await readLinks(f)).byRemoteId("someone-else")).toBeUndefined();
  });
});

describe("manual conflict resolution from the snapshot", () => {
  it.each([
    ["missing", (f: Fixture, snapshot: string) => void f.pod.documents.delete(snapshot)],
    [
      "for another resource",
      (f: Fixture, snapshot: string) => {
        const stored = present(f.pod.documents.get(snapshot));
        new SyncMetadata(snapshot, stored.dataset, DataFactory).revisionOf = f.url(NEW);
      },
    ],
  ])("keeps the pod version when the remote snapshot is %s", async (_name, damage) => {
    const f = fixture({ writeBack: true });
    const link = await manualConflict(f);
    damage(f, present(link.conflict).snapshotUrl);
    quietImport(f);
    const report = await f.run({}, { conflictPolicy: "remote-wins" });
    expect(skipsOf(report)).toEqual(["outbound:read-failed"]);
    expect(f.pod.name(ITEM)).toBe("pod");
    expect(report.issues[0]?.conflict?.resolution).toBe("manual");
  });
  it("leaves the conflict for the owner when the pod item is gone", async () => {
    const f = fixture({ writeBack: true });
    await manualConflict(f);
    f.pod.documents.delete(f.url(ITEM));
    // The host's listing still names it.
    relist(f, { extra: [f.url(ITEM)] });
    quietImport(f);
    const report = await f.run({}, { conflictPolicy: "remote-wins" });
    expect(report).toMatchObject({ conflicts: 1, failed: 0 });
    expect(f.pod.name(ITEM)).toBeUndefined();
    expect(liveRemote(f)).toHaveLength(1);
  });
  it("keeps no trash copy when the pod already matches the winning remote version", async () => {
    const f = fixture({ writeBack: true, conflictPolicy: "manual" });
    const fields = [`${SCHEMA}name`, `${SCHEMA}location`];
    Object.assign(f.adapter, { fieldsForHash: fields });
    const url = f.url(ITEM);
    const turtle = (place: string) => `<#item> s:name "n"; s:location [ s:name "${place}" ].`;
    let place = "first";
    f.adapter.import = async (ctx) => {
      await ctx.sync.resolve("remote-1", "account/items");
      const dataset = new Store(
        new Parser({ baseIRI: url }).parse(`@prefix s: <${SCHEMA}>. ${turtle(place)}`),
      );
      await ctx.sync.upsert({
        remoteId: "remote-1",
        remoteVersion: place,
        document: { ...fakeSyncDocument(url, ""), dataset },
      });
      return {};
    };
    await f.run();
    await putTurtle(f, ITEM, turtle("pod"));
    place = "second";
    expect((await f.run()).conflicts).toBe(1);
    // The owner makes the same edit by hand, then lets the remote version win.
    await putTurtle(f, ITEM, turtle("second"));
    quietImport(f);
    const report = await f.run({}, { conflictPolicy: "remote-wins" });
    expect(report.failed).toBe(0);
    expect(report.issues[0]?.conflict?.resolution).toBe("remote");
    expect(under(f, "trash")).toEqual([]);
    const texts = [...present(f.pod.documents.get(url)).dataset].map((q) => q.object.value);
    expect(texts).toContain("second");
  });
});

describe("move detection", () => {
  async function linked(settings: Partial<SyncConnection> = { writeBack: true }) {
    const f = fixture(settings);
    f.platform.set("initial");
    await f.run();
    return f;
  }
  it("re-points a renamed and edited item that names its old URL only through PROV", async () => {
    const f = await linked();
    const old = f.url(ITEM);
    f.pod.documents.delete(old);
    const to = await putTurtle(
      f,
      "account/items/moved.ttl",
      `<#item> s:name "edited"; prov:wasDerivedFrom <${old}>; s:review [ s:description "n" ].`,
    );
    const etag = f.pod.documents.get(to)?.etag;
    const report = await f.run();
    expect(report).toMatchObject({ moved: 1, outbound: { created: 0, updated: 1, deleted: 0 } });
    expect(liveRemote(f).map((item) => item.name)).toEqual(["edited"]);
    // Nothing in the document described the old URL, so it was not rewritten.
    expect(f.pod.documents.get(to)?.etag).toBe(etag);
    expect((await readLinks(f)).byRemoteId("remote-1")?.podUrl).toBe(to);
  });
  it("pairs nothing and holds the delete when two arrivals carry the vanished item's content", async () => {
    const f = await linked({ writeBack: true, propagateDeletes: true });
    f.pod.documents.delete(f.url(ITEM));
    await f.pod.put("account/items/a.ttl", "initial");
    await f.pod.put("account/items/b.ttl", "initial");
    const report = await f.run();
    expect(report).toMatchObject({ moved: 0, pendingDeletes: 1 });
    expect(report.outbound.deleted).toBe(0);
    expect(f.platform.items.get("remote-1")?.deleted).toBeUndefined();
  });
  it("lets an exact content match win over an arrival that only refers to the old URL", async () => {
    const f = await linked();
    const old = f.url(ITEM);
    f.pod.documents.delete(old);
    await f.pod.put("account/items/a.ttl", "initial");
    await putTurtle(
      f,
      "account/items/b.ttl",
      `<#item> s:name "other"; prov:wasDerivedFrom <${old}>.`,
    );
    const report = await f.run();
    expect(report).toMatchObject({ moved: 1, outbound: { created: 1, updated: 0 } });
    expect((await readLinks(f)).byRemoteId("remote-1")?.podUrl).toBe(f.url("account/items/a.ttl"));
  });
  it("does not treat a linked item the listing merely omitted as vanished", async () => {
    const f = await linked({});
    await f.pod.put("account/items/a.ttl", "initial");
    relist(f, { omit: f.url(ITEM) });
    const report = await f.run();
    expect(report).toMatchObject({ moved: 0, pendingDeletes: 0 });
    expect((await readLinks(f)).byRemoteId("remote-1")?.podUrl).toBe(f.url(ITEM));
  });
  it("leaves a link alone when its old resource cannot be read, and fails the run on a refusal", async () => {
    const f = await linked({});
    await f.pod.put("account/items/a.ttl", "initial");
    relist(f, { omit: f.url(ITEM) });
    quietImport(f);
    const read = f.pod.writer.read;
    failRead(f, f.url(ITEM), new Error("storage unavailable"));
    const report = await f.run();
    expect(report.moved).toBe(0);
    expect(skipsOf(report)).toEqual(["outbound:read-failed"]);
    expect((await readLinks(f)).byRemoteId("remote-1")?.podUrl).toBe(f.url(ITEM));
    f.pod.writer.read = read;
    failRead(f, f.url(ITEM), Object.assign(new Error("forbidden"), { status: 403 }));
    await expect(f.run()).rejects.toThrow("forbidden");
  });
  it("ignores arrivals that are gone or unreadable, and fails the run on a refusal", async () => {
    const f = await linked({});
    f.pod.documents.delete(f.url(ITEM));
    await f.pod.put("account/items/bad.ttl", "initial");
    relist(f, { extra: [f.url("account/items/ghost.ttl")] });
    quietImport(f);
    const read = f.pod.writer.read;
    failRead(f, f.url("account/items/bad.ttl"), new Error("storage unavailable"));
    const report = await f.run();
    expect(report).toMatchObject({ moved: 0, pendingDeletes: 1 });
    f.pod.writer.read = read;
    failRead(
      f,
      f.url("account/items/bad.ttl"),
      Object.assign(new Error("denied"), { status: 401 }),
    );
    await expect(f.run()).rejects.toThrow("denied");
  });
});

describe("tombstones and held deletes", () => {
  async function trashed() {
    const f = fixture();
    f.platform.set("initial");
    await f.run();
    f.platform.remove();
    await f.run();
    return f;
  }
  it("ignores a listed tombstone URL whose resource is gone", async () => {
    const f = await trashed();
    relist(f, { extra: [f.url(ITEM)] });
    const report = await f.run();
    expect(report).toMatchObject({ conflicts: 0, failed: 0 });
  });
  it("records a recreated tombstone's conflict once", async () => {
    const f = fixture({ writeBack: true, propagateDeletes: true });
    f.platform.set("initial");
    await f.run();
    await present(f.pod.writer.remove)(ITEM);
    await f.run();
    await f.pod.put(ITEM, "recreated");
    expect((await f.run()).conflicts).toBe(1);
    const snapshots = under(f, "conflicts");
    const writes = vi.spyOn(f.pod.writer, "write");
    expect((await f.run()).conflicts).toBe(1);
    expect(under(f, "conflicts")).toEqual(snapshots);
    expect(
      writes.mock.calls.filter(([doc]) => /\/links\/[0-9a-f]{2}\.ttl$/.test(doc.slug)),
    ).toEqual([]);
  });
  it("records a conflict for a recreated tombstone that carries no remote identity", async () => {
    const f = fixture({ writeBack: true });
    await f.run();
    const podUrl = f.url("account/items/odd.ttl");
    // Stored by another writer: a tombstone with neither a remote id nor a remote version.
    await (await readLinks(f)).put({
      podUrl,
      status: "trashed",
      conflict: {
        snapshotUrl: f.url(`account/conflicts/${"a".repeat(64)}.ttl`),
        remoteVersion: "v1",
        resolution: "manual",
      },
    });
    await f.pod.put("account/items/odd.ttl", "recreated");
    quietImport(f);
    const report = await f.run();
    expect(skipsOf(report)).toEqual([]);
    expect(report).toMatchObject({ conflicts: 1, failed: 0 });
    const conflict = present((await readLinks(f)).byPodUrl(podUrl)?.conflict);
    // With no provider version to cite, the conflict names the pod version it captured.
    expect(conflict.remoteVersion).toBe(f.pod.documents.get(podUrl)?.etag);
    expect(under(f, "conflicts")).toContain(conflict.snapshotUrl);
  });
  it("stamps a tombstone that has no deletion time so it can expire later", async () => {
    const f = await trashed();
    const links = await readLinks(f);
    await links.put({ ...present(links.byRemoteId("remote-1")), deletedAt: undefined });
    const at = new Date("2026-06-01T00:00:00.000Z");
    await f.run({ now: () => at });
    expect((await readLinks(f)).byRemoteId("remote-1")?.deletedAt).toBe(at.toISOString());
  });
  it("drops a conflict-only record once its pod resource is gone, but not on a listing omission", async () => {
    const f = fixture();
    const podUrl = f.url("account/items/dup.ttl");
    const record: SyncLink = {
      podUrl,
      conflict: {
        snapshotUrl: f.url(`account/conflicts/${"a".repeat(64)}.ttl`),
        remoteVersion: "v1",
        resolution: "manual",
      },
    };
    await f.pod.put("account/items/dup.ttl", "copy");
    await f.run();
    const links = await readLinks(f);
    await links.put(record);
    relist(f, { omit: podUrl });
    expect((await f.run()).conflicts).toBe(1);
    expect((await readLinks(f)).byPodUrl(podUrl)).toBeDefined();
    f.pod.documents.delete(podUrl);
    expect((await f.run()).conflicts).toBe(0);
    expect((await readLinks(f)).byPodUrl(podUrl)).toBeUndefined();
  });
  it.each([
    ["listed again", false],
    ["present but omitted by the listing", true],
  ])("clears a pending delete once the item is %s", async (_name, omitted) => {
    const f = fixture();
    f.platform.set("initial");
    await f.run();
    const saved = present(f.pod.documents.get(f.url(ITEM)));
    f.pod.documents.delete(f.url(ITEM));
    expect((await f.run()).pendingDeletes).toBe(1);
    f.pod.documents.set(f.url(ITEM), saved);
    if (omitted) relist(f, { omit: f.url(ITEM) });
    expect((await f.run()).pendingDeletes).toBe(0);
    expect((await readLinks(f)).byRemoteId("remote-1")?.pendingDelete).toBe(false);
  });
});

describe("private-destination refusals during a failing run", () => {
  it("surfaces an after-write refusal of the closing provenance over the original failure", async () => {
    const f = fixture();
    f.platform.set("initial");
    const real = f.adapter.import;
    f.adapter.import = async (ctx) => {
      await real(ctx);
      throw new Error("provider exploded");
    };
    f.pod.privacy.confirm = (url) => !url.includes("_provenance");
    const failure = await f.run().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PrivateDestinationError);
    expect((failure as PrivateDestinationError).phase).toBe("after-write");
  });
  it("surfaces an after-write refusal of an item itself", async () => {
    const f = fixture();
    f.platform.set("initial");
    f.pod.privacy.confirm = (url) => !url.includes("/items/");
    const failure = await f.run().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PrivateDestinationError);
    expect((failure as PrivateDestinationError).phase).toBe("after-write");
    expect(f.pod.name(ITEM)).toBeUndefined();
  });
  it.each([
    ["item", ITEM],
    ["run provenance", "_provenance.ttl"],
  ])("surfaces a host's after-write refusal for the %s even when the run was cancelled meanwhile", async (_name, slug) => {
    const f = fixture();
    f.platform.set("initial");
    const controller = new AbortController();
    const onState = vi.fn();
    const url = f.url(slug);
    const refusal = new PrivateDestinationError("fake-platform", { url, removed: false });
    const write = f.pod.writer.write;
    f.pod.writer.write = async (doc, ...rest) => {
      const written = await write(doc, ...rest);
      if (written.url !== url) return written;
      controller.abort(new Error("cancelled"));
      throw refusal;
    };
    const failure = await f
      .run({ signal: controller.signal, onState })
      .catch((error: unknown) => error);
    expect(failure).toBe(refusal);
    expect(failure).toBeInstanceOf(PrivateDestinationError);
    expect((failure as PrivateDestinationError).phase).toBe("after-write");
    expect(f.pod.documents.has(url)).toBe(true);
    expect(onState).not.toHaveBeenCalled();
  });
});
