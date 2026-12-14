// AUTHORED-BY Claude Fable 5.2
/**
 * The owner-only link store fails closed on malformed, misplaced or tampered records, keeps
 * its bounds, and survives concurrent writers. Stored documents are altered directly in the
 * memory pod to model another process or a hostile co-writer.
 */
import { DataFactory, Store } from "n3";
import { describe, expect, it } from "vitest";
import { ResourceWriteError } from "../../pod/resource.js";
import type { NormalisedDoc, WriteConditions } from "../types.js";
import { createMemorySyncPod } from "./fake-platform.js";
import { sha256 } from "./hash.js";
import {
  createLinkStore,
  DuplicateSyncIdentityError,
  LinkCapError,
  MAX_LINK_DOCUMENTS,
  MAX_LINKS_PER_SHARD,
  MAX_PENDING_ITEMS,
  rememberBounded,
  WeakEtagError,
} from "./link-store.js";
import type { SyncLink, SyncPodWriter, SyncSkip } from "./types.js";
import { LinkManifest, LinkRecord, LinkShardHeader, PendingItemRecord, SYNC } from "./vocab.js";

const { namedNode, blankNode, literal } = DataFactory;
type Pod = ReturnType<typeof createMemorySyncPod>;

const itemUrl = (pod: Pod, name: string) => pod.writer.resolve(`account/items/${name}.ttl`);
const link = (pod: Pod, name: string, extra: Partial<SyncLink> = {}): SyncLink => ({
  podUrl: itemUrl(pod, name),
  remoteId: `remote-${name}`,
  remoteVersion: "v1",
  ...extra,
});
async function loaded(pod: Pod, writer: SyncPodWriter = pod.writer, maxLinks?: number) {
  const links = createLinkStore(writer, "account", "sync", maxLinks ? { maxLinks } : {});
  await links.load();
  return links;
}
/** A pod with one stored link; returns the document holding it and the record's subject. */
async function seeded(name = "a") {
  const pod = createMemorySyncPod();
  const links = await loaded(pod);
  const stored = link(pod, name);
  await links.put(stored);
  const slug = links.documentOf(stored.podUrl) as string;
  const docUrl = pod.writer.resolve(slug);
  return {
    pod,
    links,
    stored,
    slug,
    docUrl,
    subject: `${docUrl}#${await sha256(stored.podUrl)}`,
    shard: await links.shardOf(stored.podUrl),
  };
}
const dataset = (pod: Pod, url: string) => pod.documents.get(url)?.dataset as Store;
const manifestUrl = (pod: Pod) => pod.writer.resolve("account/links/manifest.ttl");
const shardSlug = (shard: number, index = 0) =>
  `account/links/${shard.toString(16).padStart(2, "0")}${index ? `-${index}` : ""}.ttl`;
const hash64 = "a".repeat(64);

/** Wrap the pod's writer so chosen writes fail like a lost precondition or a server error. */
function failingWrites(
  pod: Pod,
  fail: (doc: NormalisedDoc, attempt: number) => number | undefined,
) {
  const attempts = new Map<string, number>();
  const writer: SyncPodWriter = {
    ...pod.writer,
    async write(doc: NormalisedDoc, conditions?: WriteConditions) {
      const attempt = (attempts.get(doc.slug) ?? 0) + 1;
      attempts.set(doc.slug, attempt);
      const status = fail(doc, attempt);
      if (status !== undefined) throw new ResourceWriteError(pod.writer.resolve(doc.slug), status);
      return pod.writer.write(doc, conditions);
    },
  };
  return { writer, attempts };
}

describe("link validation before any write", () => {
  it("requires a load, a sane cap and a valid account key", async () => {
    const pod = createMemorySyncPod();
    const links = createLinkStore(pod.writer, "account");
    expect(() => links.all()).toThrow("Load sync links first.");
    await expect(links.put(link(pod, "a"))).rejects.toThrow("Load sync links first.");
    for (const maxLinks of [0, 1.5, 50_001])
      expect(() => createLinkStore(pod.writer, "account", "sync", { maxLinks })).toThrow(
        "Invalid sync link cap.",
      );
    expect(pod.documents.size).toBe(0);
  });

  it.each<[string, (pod: Pod) => SyncLink, string]>([
    [
      "a remote id without a version",
      (pod) => link(pod, "a", { remoteVersion: undefined }),
      "Incomplete remote sync identity.",
    ],
    [
      "an out-of-range attempt counter",
      (pod) =>
        link(pod, "a", {
          pendingCreate: {
            key: "k",
            hash: "h",
            podEtag: '"e"',
            resourceUrl: `${pod.writer.resolve("account/conflicts/")}${hash64}.ttl`,
            attempts: 1_001,
          },
        }),
      "Invalid sync counter.",
    ],
    [
      "a fractional held-delete counter",
      (pod) => link(pod, "a", { deleteHeldRuns: 0.5 }),
      "Invalid sync counter.",
    ],
    [
      "an unknown conflict resolution",
      (pod) =>
        link(pod, "a", {
          conflict: {
            snapshotUrl: `${pod.writer.resolve("account/conflicts/")}${hash64}.ttl`,
            remoteVersion: "v2",
            resolution: "newest" as "manual",
          },
        }),
      "Invalid conflict resolution.",
    ],
    [
      "neither identity nor intent",
      (pod) => ({ podUrl: itemUrl(pod, "a") }),
      "Link has no remote identity or intent.",
    ],
    [
      "an unknown status",
      (pod) => link(pod, "a", { status: "gone" as "trashed" }),
      "Invalid sync link status.",
    ],
    [
      "an unparseable deletion time",
      (pod) => link(pod, "a", { deletedAt: "yesterday" }),
      "Invalid sync deletion time.",
    ],
    [
      "a non-boolean delete intent",
      (pod) => link(pod, "a", { pendingDelete: "yes" as unknown as boolean }),
      "Invalid delete intent.",
    ],
    [
      "a non-boolean inbound flag",
      (pod) => link(pod, "a", { needsInbound: 1 as unknown as boolean }),
      "Invalid inbound verification flag.",
    ],
    [
      "a record larger than 16 KiB",
      (pod) => {
        const long = "x".repeat(2_048);
        return link(pod, "a", {
          remoteId: long,
          remoteVersion: long,
          lastSyncedHash: long,
          trashUrl: long,
          movedFrom: long,
          pendingCreate: { key: long, hash: long, podEtag: '"e"', resourceUrl: long },
          conflict: { snapshotUrl: long, remoteVersion: long, resolution: "manual" },
        });
      },
      "Sync link byte cap exceeded.",
    ],
    [
      "a pod URL outside the account",
      (pod) => link(pod, "a", { podUrl: pod.writer.resolve("other/items/a.ttl") }),
      "Sync link URL escapes its account.",
    ],
    [
      "a pod URL naming a container",
      (pod) => link(pod, "a", { podUrl: pod.writer.resolve("account/items/") }),
      "Sync link URL escapes its account.",
    ],
    [
      "a trash URL outside the trash tree",
      (pod) => link(pod, "a", { trashUrl: itemUrl(pod, "b") }),
      "Invalid sync metadata URL.",
    ],
  ])("refuses %s", async (_name, build, message) => {
    const pod = createMemorySyncPod();
    const links = await loaded(pod);
    const before = pod.documents.size;
    await expect(links.put(build(pod))).rejects.toThrow(message);
    expect(pod.documents.size).toBe(before);
    expect(links.size).toBe(0);
  });

  it("treats deleting an unknown link and loading twice as no-ops", async () => {
    const { pod, links, stored } = await seeded();
    const etags = () => [...pod.documents.values()].map((doc) => doc.etag).join();
    const before = etags();
    await links.delete(itemUrl(pod, "never-linked"));
    await links.load();
    expect(etags()).toBe(before);
    expect(links.byPodUrl(stored.podUrl)).toEqual(stored);
  });

  it("refuses a move that changes identity or goes nowhere", async () => {
    const { pod, links, stored } = await seeded();
    const target = link(pod, "moved", { remoteId: stored.remoteId });
    await expect(links.move(itemUrl(pod, "unknown"), target)).rejects.toThrow(
      "Invalid sync link move.",
    );
    await expect(links.move(stored.podUrl, link(pod, "moved"))).rejects.toThrow(
      "Invalid sync link move.",
    );
    await expect(links.move(stored.podUrl, stored)).rejects.toThrow("Invalid sync link move.");
    expect(links.byRemoteId(stored.remoteId as string)?.podUrl).toBe(stored.podUrl);
  });
});

describe("tampered link shards", () => {
  it.each<
    [string, (f: Awaited<ReturnType<typeof seeded>>) => void | Promise<void>, string | RegExp]
  >([
    [
      "a blank-node subject",
      (f) =>
        void dataset(f.pod, f.docUrl).addQuad(
          blankNode("x"),
          namedNode(SYNC.status),
          literal("trashed"),
        ),
      "Unexpected sync link RDF.",
    ],
    [
      "an unknown predicate",
      (f) =>
        void dataset(f.pod, f.docUrl).addQuad(
          namedNode(f.subject),
          namedNode("https://example.test/extra"),
          literal("x"),
        ),
      "Unexpected sync link RDF.",
    ],
    [
      "a repeated predicate",
      (f) =>
        void dataset(f.pod, f.docUrl).addQuad(
          namedNode(f.subject),
          namedNode(SYNC.remoteId),
          literal("second"),
        ),
      "Unexpected sync link RDF.",
    ],
    [
      "a subject that is not a record",
      (f) =>
        void new LinkRecord(`${f.docUrl}#stray`, dataset(f.pod, f.docUrl), DataFactory).types.add(
          SYNC.Link,
        ),
      "Unexpected sync link RDF.",
    ],
    [
      "a header without its class",
      (f) => {
        new LinkShardHeader(
          `${f.docUrl}#shard`,
          dataset(f.pod, f.docUrl),
          DataFactory,
        ).overflowCount = 1;
      },
      "Invalid sync shard header.",
    ],
    [
      "a header with an impossible overflow count",
      (f) => {
        const header = new LinkShardHeader(
          `${f.docUrl}#shard`,
          dataset(f.pod, f.docUrl),
          DataFactory,
        );
        header.types.add(SYNC.LinkShard);
        header.overflowCount = MAX_LINK_DOCUMENTS + 1;
      },
      "Invalid sync shard header.",
    ],
    [
      "a record without its class",
      (f) =>
        void new LinkRecord(f.subject, dataset(f.pod, f.docUrl), DataFactory).types.delete(
          SYNC.Link,
        ),
      "Invalid sync record class.",
    ],
    [
      "a record under another subject",
      (f) => {
        const store = dataset(f.pod, f.docUrl);
        new LinkRecord(f.subject, store, DataFactory).record = undefined;
        store.removeQuads(store.getQuads(f.subject, null, null, null));
        const moved = new LinkRecord(`${f.docUrl}#${hash64}`, store, DataFactory);
        moved.types.add(SYNC.Link);
        moved.record = f.stored;
      },
      "Invalid sync record identity.",
    ],
    [
      "a record in another shard's document",
      (f) => {
        const other = f.pod.writer.resolve(shardSlug((f.shard + 1) % 64));
        const entry = f.pod.documents.get(f.docUrl);
        if (entry) f.pod.documents.set(other, entry);
        f.pod.documents.delete(f.docUrl);
      },
      /Misplaced sync record\.|Invalid sync record identity\./,
    ],
    [
      "a pod URL that is not an IRI",
      (f) => {
        const store = dataset(f.pod, f.docUrl);
        store.removeQuads(store.getQuads(f.subject, SYNC.podUrl, null, null));
        store.addQuad(namedNode(f.subject), namedNode(SYNC.podUrl), literal(f.stored.podUrl));
      },
      "Term type must be NamedNode",
    ],
    [
      "a record with a stored field that fails validation",
      (f) => {
        const store = dataset(f.pod, f.docUrl);
        store.removeQuads(store.getQuads(f.subject, SYNC.remoteVersion, null, null));
      },
      "Incomplete remote sync identity.",
    ],
    [
      "more quads than a full shard can hold",
      (f) => {
        const store = dataset(f.pod, f.docUrl);
        for (let i = 0; i < MAX_LINKS_PER_SHARD * 22 + 3; i++)
          store.addQuad(
            namedNode(`${f.docUrl}#filler-${i}`),
            namedNode(SYNC.status),
            literal("trashed"),
          );
      },
      "Malformed or oversized sync shard.",
    ],
  ])("fails the load on %s", async (_name, tamper, message) => {
    const f = await seeded();
    await tamper(f);
    await expect(loaded(f.pod)).rejects.toThrow(message);
  });

  it("fails the load when a shard has no strong validator", async () => {
    const f = await seeded();
    const entry = f.pod.documents.get(f.docUrl);
    if (entry) entry.etag = 'W/"weak"';
    await expect(loaded(f.pod)).rejects.toBeInstanceOf(WeakEtagError);
  });

  it("rejects a chain longer than the connection may hold, and a record stored twice", async () => {
    const f = await seeded();
    const header = new LinkShardHeader(`${f.docUrl}#shard`, dataset(f.pod, f.docUrl), DataFactory);
    header.types.add(SYNC.LinkShard);
    header.overflowCount = MAX_LINK_DOCUMENTS - 64 + 1;
    await expect(loaded(f.pod)).rejects.toThrow("Malformed or oversized sync links.");
    // The same pod URL in the base document and in its overflow document.
    header.overflowCount = 1;
    const overflowSlug = shardSlug(f.shard, 1);
    const overflowUrl = f.pod.writer.resolve(overflowSlug);
    const copy = new Store();
    const record = new LinkRecord(
      `${overflowUrl}#${await sha256(f.stored.podUrl)}`,
      copy,
      DataFactory,
    );
    record.types.add(SYNC.Link);
    record.record = f.stored;
    await f.pod.writer.write({
      slug: overflowSlug,
      dataset: copy,
      category: "sync-links",
      forClass: SYNC.Link,
    });
    await expect(loaded(f.pod)).rejects.toThrow("Malformed or oversized sync links.");
  });
});

describe("link manifest", () => {
  const inbound: SyncSkip = { direction: "inbound", reason: "mapping-failed", remoteId: "r1" };

  it.each<[string, (store: Store, subject: string, url: string) => void, string]>([
    [
      "no manifest class",
      (store, subject) =>
        void new LinkManifest(subject, store, DataFactory).types.delete(SYNC.LinkManifest),
      "Invalid sync link manifest.",
    ],
    [
      "a malformed salt",
      (store, subject) => {
        new LinkManifest(subject, store, DataFactory).salt = "not-hex";
      },
      "Invalid sync link manifest.",
    ],
    [
      "an unreadable adoption time",
      (store, subject) =>
        void store.addQuad(
          namedNode(subject),
          namedNode(SYNC.adoptedAt),
          literal("someday", namedNode("http://www.w3.org/2001/XMLSchema#dateTime")),
        ),
      "Invalid sync link manifest.",
    ],
    [
      "a foreign subject",
      (store, _subject, url) =>
        void store.addQuad(namedNode(`${url}#other`), namedNode(SYNC.remoteId), literal("r")),
      "Invalid sync link manifest.",
    ],
    [
      "a pending item without its class",
      (store, _subject, url) => {
        new PendingItemRecord(`${url}#pending-x`, store, DataFactory).item = inbound;
      },
      "Invalid pending item.",
    ],
    [
      "a pending item under a foreign subject",
      (store, _subject, url) => {
        const record = new PendingItemRecord(`${url}#pending-x`, store, DataFactory);
        record.types.add(SYNC.PendingItem);
        record.item = inbound;
      },
      "Invalid pending item.",
    ],
    [
      "a pending item with an unknown reason",
      (store, _subject, url) => {
        const record = new PendingItemRecord(`${url}#pending-x`, store, DataFactory);
        record.types.add(SYNC.PendingItem);
        record.item = { ...inbound, reason: "provider said no" as "deferred" };
      },
      "Invalid pending item.",
    ],
    [
      "an inbound pending item without a remote id",
      (store, _subject, url) => {
        const record = new PendingItemRecord(`${url}#pending-x`, store, DataFactory);
        record.types.add(SYNC.PendingItem);
        record.item = { direction: "inbound", reason: "deferred" };
      },
      "Invalid pending item.",
    ],
  ])("fails the load on %s", async (_name, tamper, message) => {
    const pod = createMemorySyncPod();
    await loaded(pod);
    const url = manifestUrl(pod);
    tamper(dataset(pod, url), `${url}#manifest`, url);
    await expect(loaded(pod)).rejects.toThrow(message);
  });

  it("retains each pending item once, drops unretainable ones and caps the list", async () => {
    const pod = createMemorySyncPod();
    const links = await loaded(pod);
    const many = Array.from(
      { length: MAX_PENDING_ITEMS + 5 },
      (_, i): SyncSkip => ({ ...inbound, remoteId: `r${i}` }),
    );
    await links.saveManifest({
      pending: [
        inbound,
        { ...inbound, reason: "remote-failed" },
        {
          direction: "outbound",
          reason: "unsupported-resource",
          podUrl: pod.writer.resolve("account/items/sub/"),
        },
        ...many,
      ],
    });
    const reloaded = await loaded(pod);
    expect(reloaded.pending()).toHaveLength(MAX_PENDING_ITEMS);
    expect(reloaded.pending().filter((item) => item.remoteId === "r1")).toEqual([inbound]);
    expect(reloaded.pending().some((item) => item.direction === "outbound")).toBe(false);
  });

  it("adopts a manifest another process created first", async () => {
    const pod = createMemorySyncPod();
    const other = createMemorySyncPod();
    await loaded(other);
    const { writer } = failingWrites(pod, (doc) => {
      if (!doc.slug.endsWith("manifest.ttl")) return undefined;
      // The concurrent creator wins the race; our create-only write loses with 412.
      const theirs = other.documents.get(manifestUrl(other));
      const moved = new Store();
      const salt = new LinkManifest(
        `${manifestUrl(other)}#manifest`,
        theirs?.dataset as Store,
        DataFactory,
      ).salt;
      const manifest = new LinkManifest(`${manifestUrl(pod)}#manifest`, moved, DataFactory);
      manifest.types.add(SYNC.LinkManifest);
      manifest.salt = salt;
      pod.documents.set(manifestUrl(pod), { dataset: moved, etag: '"theirs"', lastModified: "" });
      return 412;
    });
    const links = await loaded(pod, writer);
    expect(links.size).toBe(0);
    expect(pod.documents.get(manifestUrl(pod))?.etag).toBe('"theirs"');
  });

  it("fails the load when the manifest cannot be created", async () => {
    const pod = createMemorySyncPod();
    await expect(loaded(pod, failingWrites(pod, () => 500).writer)).rejects.toBeInstanceOf(
      ResourceWriteError,
    );
    // A lost create with nothing stored afterwards is not a usable manifest either.
    await expect(loaded(pod, failingWrites(pod, () => 412).writer)).rejects.toThrow(
      "Invalid sync link manifest.",
    );
    expect(pod.documents.size).toBe(0);
  });

  it("retries a lost manifest update, then gives up; other failures are not retried", async () => {
    const pod = createMemorySyncPod();
    await loaded(pod);
    const once = failingWrites(pod, (_doc, attempt) => (attempt === 1 ? 412 : undefined));
    await (await loaded(pod, once.writer)).saveManifest({ pending: [inbound] });
    expect((await loaded(pod)).pending()).toEqual([inbound]);
    const always = failingWrites(pod, () => 412);
    await expect(
      (await loaded(pod, always.writer)).saveManifest({ pending: [] }),
    ).rejects.toMatchObject({ status: 412 });
    expect(always.attempts.get("account/links/manifest.ttl")).toBe(4);
    const broken = failingWrites(pod, () => 500);
    await expect(
      (await loaded(pod, broken.writer)).saveManifest({ pending: [] }),
    ).rejects.toMatchObject({ status: 500 });
    expect(broken.attempts.get("account/links/manifest.ttl")).toBe(1);
    expect((await loaded(pod)).pending()).toEqual([inbound]);
  });

  it("refuses to save over a manifest that vanished or was re-salted", async () => {
    const pod = createMemorySyncPod();
    const links = await loaded(pod);
    const url = manifestUrl(pod);
    new LinkManifest(`${url}#manifest`, dataset(pod, url), DataFactory).salt = "b".repeat(64);
    await expect(links.saveManifest({ pending: [] })).rejects.toThrow(
      "The sync link manifest changed.",
    );
    pod.documents.delete(url);
    await expect(links.saveManifest({ pending: [] })).rejects.toMatchObject({ status: 412 });
  });
});

// These tests write and re-read full 128-link shard documents: under coverage on a loaded CI runner one
// has passed the default 5 s, so the group carries an explicit allowance.
describe("shard capacity and concurrent writers", { timeout: 60_000 }, () => {
  /** 131 pod URLs that share one base shard, with the first 128 stored as one full document. */
  async function fullShard() {
    const pod = createMemorySyncPod();
    const probe = await loaded(pod);
    const shard = await probe.shardOf(itemUrl(pod, "seed"));
    const names: string[] = [];
    for (let i = 0; names.length < MAX_LINKS_PER_SHARD + 3; i++)
      if ((await probe.shardOf(itemUrl(pod, `n${i}`))) === shard) names.push(`n${i}`);
    const slug = shardSlug(shard);
    const docUrl = pod.writer.resolve(slug);
    const write = async (overflowCount = 0) => {
      const store = new Store();
      for (const name of names.slice(0, MAX_LINKS_PER_SHARD)) {
        const record = new LinkRecord(
          `${docUrl}#${await sha256(itemUrl(pod, name))}`,
          store,
          DataFactory,
        );
        record.types.add(SYNC.Link);
        record.record = link(pod, name);
      }
      if (overflowCount) {
        const header = new LinkShardHeader(`${docUrl}#shard`, store, DataFactory);
        header.types.add(SYNC.LinkShard);
        header.overflowCount = overflowCount;
      }
      await pod.writer.write({ slug, dataset: store, category: "sync-links", forClass: SYNC.Link });
    };
    return {
      pod,
      shard,
      slug,
      docUrl,
      write,
      names,
      extra: names[MAX_LINKS_PER_SHARD] as string,
      second: names[MAX_LINKS_PER_SHARD + 1] as string,
      third: names[MAX_LINKS_PER_SHARD + 2] as string,
    };
  }

  it("refuses to overfill a document another writer filled since the load", async () => {
    const f = await fullShard();
    const stale = await loaded(f.pod);
    await f.write();
    await expect(stale.put(link(f.pod, f.extra))).rejects.toThrow("Sync link shard is full.");
    expect((await loaded(f.pod)).size).toBe(MAX_LINKS_PER_SHARD);
  });

  it("spills into an overflow document, announcing it in the base header first", async () => {
    const f = await fullShard();
    await f.write();
    const order: string[] = [];
    const recording = failingWrites(f.pod, (doc) => {
      order.push(doc.slug);
      return undefined;
    });
    const links = await loaded(f.pod, recording.writer);
    await links.put(link(f.pod, f.extra));
    expect(order).toEqual([f.slug, shardSlug(f.shard, 1)]);
    expect(links.documentOf(itemUrl(f.pod, f.extra))).toBe(shardSlug(f.shard, 1));
    const reloaded = await loaded(f.pod);
    expect(reloaded.size).toBe(MAX_LINKS_PER_SHARD + 1);
    expect(reloaded.byRemoteId(`remote-${f.extra}`)?.podUrl).toBe(itemUrl(f.pod, f.extra));
  });

  /** This host's record sits in the overflow document; another host stores it in the base too. */
  async function storedTwice() {
    const f = await fullShard();
    const other = await loaded(f.pod);
    await f.write();
    const links = await loaded(f.pod);
    const [first, next] = f.names as [string, string];
    const twice = itemUrl(f.pod, f.extra);
    await links.put(link(f.pod, f.extra));
    await links.put(link(f.pod, f.second));
    const overflowDoc = shardSlug(f.shard, 1);
    expect(links.documentOf(twice)).toBe(overflowDoc);
    expect(links.documentOf(itemUrl(f.pod, f.second))).toBe(overflowDoc);
    // Room appears in the base document, and the other host (loaded before the chain grew)
    // stores a newer version of the same link there.
    await links.delete(itemUrl(f.pod, first));
    await other.put(link(f.pod, f.extra, { remoteVersion: "v2" }));
    return { ...f, links, next, twice, overflowDoc };
  }
  const storedVersion = async (pod: Pod, slug: string, name: string) =>
    new LinkRecord(
      `${pod.writer.resolve(slug)}#${await sha256(itemUrl(pod, name))}`,
      dataset(pod, pod.writer.resolve(slug)),
      DataFactory,
    ).record?.remoteVersion;

  it("refuses a write that re-reads a document storing a link it holds in another, as a load does", async () => {
    const f = await storedTwice();
    const malformed = "Malformed or oversized sync links.";
    // The base document now stores the link too: nothing is written to it and the index stays.
    await expect(f.links.put(link(f.pod, f.next, { remoteVersion: "v2" }))).rejects.toThrow(
      malformed,
    );
    expect(await storedVersion(f.pod, f.slug, f.next)).toBe("v1");
    expect(f.links.documentOf(f.twice)).toBe(f.overflowDoc);
    expect(f.links.byPodUrl(f.twice)?.remoteVersion).toBe("v1");
    expect(f.links.byPodUrl(itemUrl(f.pod, f.next))?.remoteVersion).toBe("v1");
    expect(f.links.size).toBe(MAX_LINKS_PER_SHARD + 1);
    // The same refusal on every attempt, and for a fresh load of the stored state.
    await expect(f.links.put(link(f.pod, f.next, { remoteVersion: "v2" }))).rejects.toThrow(
      malformed,
    );
    await expect(loaded(f.pod)).rejects.toThrow(malformed);
  });

  it("refuses to place a new link in a document that stores a second copy, instead of reporting a full shard", async () => {
    const pod = createMemorySyncPod();
    const probe = await loaded(pod);
    const shard = await probe.shardOf(itemUrl(pod, "seed"));
    const names: string[] = [];
    for (let i = 0; names.length < 2 * MAX_LINKS_PER_SHARD; i++)
      if ((await probe.shardOf(itemUrl(pod, `n${i}`))) === shard) names.push(`n${i}`);
    const write = async (index: number, members: readonly string[]) => {
      const slug = shardSlug(shard, index);
      const store = new Store();
      for (const name of members) {
        const record = new LinkRecord(
          `${pod.writer.resolve(slug)}#${await sha256(itemUrl(pod, name))}`,
          store,
          DataFactory,
        );
        record.types.add(SYNC.Link);
        record.record = link(pod, name);
      }
      if (index === 0) {
        const header = new LinkShardHeader(`${pod.writer.resolve(slug)}#shard`, store, DataFactory);
        header.types.add(SYNC.LinkShard);
        header.overflowCount = 1;
      }
      await pod.writer.write({ slug, dataset: store, category: "sync-links", forClass: SYNC.Link });
    };
    // A full base document and an overflow document with one free place.
    await write(0, names.slice(0, MAX_LINKS_PER_SHARD));
    await write(1, names.slice(MAX_LINKS_PER_SHARD, 2 * MAX_LINKS_PER_SHARD - 1));
    const links = await loaded(pod);
    expect(links.size).toBe(2 * MAX_LINKS_PER_SHARD - 1);
    // Another host fills the overflow document with a second copy of a base record.
    const overflowUrl = pod.writer.resolve(shardSlug(shard, 1));
    const copy = new LinkRecord(
      `${overflowUrl}#${await sha256(itemUrl(pod, names[0] as string))}`,
      dataset(pod, overflowUrl),
      DataFactory,
    );
    copy.types.add(SYNC.Link);
    copy.record = link(pod, names[0] as string);
    const fresh = names[2 * MAX_LINKS_PER_SHARD - 1] as string;
    const documents = pod.documents.size;
    await expect(links.put(link(pod, fresh))).rejects.toThrow("Malformed or oversized sync links.");
    expect(links.byPodUrl(itemUrl(pod, fresh))).toBeUndefined();
    expect(pod.documents.size).toBe(documents);
    expect(links.documentOf(itemUrl(pod, names[0] as string))).toBe(shardSlug(shard));
    await expect(loaded(pod)).rejects.toThrow("Malformed or oversized sync links.");
  });

  it("takes back the copy another host stored once its own copy is deleted, as origin/main does", async () => {
    // Not prevented: after the delete the link is stored once, which this host cannot tell
    // from a link the other host created. Hosts must serialise runs.
    const f = await storedTwice();
    await f.links.delete(f.twice);
    expect(f.links.byPodUrl(f.twice)).toBeUndefined();
    await f.links.put(link(f.pod, f.next, { remoteVersion: "v2" }));
    expect(f.links.documentOf(f.twice)).toBe(f.slug);
    expect(f.links.byPodUrl(f.twice)?.remoteVersion).toBe("v2");
    expect(f.links.byRemoteId(`remote-${f.extra}`)?.podUrl).toBe(f.twice);
    // The overflow document no longer lists it; writes there and a fresh load agree.
    await f.links.put(link(f.pod, f.second, { remoteVersion: "v2" }));
    expect(f.links.documentOf(f.twice)).toBe(f.slug);
    const reloaded = await loaded(f.pod);
    expect(reloaded.byPodUrl(f.twice)?.remoteVersion).toBe("v2");
    expect(reloaded.size).toBe(f.links.size);
  });

  it("follows a link another host moved to a later document, and keeps writing it there", async () => {
    const f = await fullShard();
    await f.write();
    const links = await loaded(f.pod);
    await links.put(link(f.pod, f.extra));
    await links.put(link(f.pod, f.second));
    const overflowDoc = shardSlug(f.shard, 1);
    const [first, next] = f.names as [string, string];
    const moved = itemUrl(f.pod, first);
    // Another host moves two base records to the overflow document: each is stored once.
    const overflowUrl = f.pod.writer.resolve(overflowDoc);
    for (const name of [first, next]) {
      const base = dataset(f.pod, f.docUrl);
      const digest = await sha256(itemUrl(f.pod, name));
      base.removeQuads(base.getQuads(namedNode(`${f.docUrl}#${digest}`), null, null, null));
      const record = new LinkRecord(
        `${overflowUrl}#${digest}`,
        dataset(f.pod, overflowUrl),
        DataFactory,
      );
      record.types.add(SYNC.Link);
      record.record = link(f.pod, name);
    }
    // This host still indexes both in the base document. A write to the overflow document
    // checks the base once, finds neither there and follows them.
    await links.put(link(f.pod, f.second, { remoteVersion: "v2" }));
    expect(links.documentOf(moved)).toBe(overflowDoc);
    expect(links.documentOf(itemUrl(f.pod, next))).toBe(overflowDoc);
    expect(links.size).toBe(MAX_LINKS_PER_SHARD + 2);
    await links.put(link(f.pod, first, { remoteVersion: "v2" }));
    expect(links.documentOf(moved)).toBe(overflowDoc);
    expect(await storedVersion(f.pod, overflowDoc, first)).toBe("v2");
    // The base document's member set gave both up: a new link takes a freed place there.
    await links.put(link(f.pod, f.third));
    expect(links.documentOf(itemUrl(f.pod, f.third))).toBe(f.slug);
    const reloaded = await loaded(f.pod);
    expect(reloaded.byPodUrl(moved)?.remoteVersion).toBe("v2");
    expect(reloaded.documentOf(moved)).toBe(overflowDoc);
    expect(reloaded.size).toBe(MAX_LINKS_PER_SHARD + 3);
  });

  it("uses a chain another writer already extended without rewriting the header", async () => {
    const f = await fullShard();
    await f.write();
    const order: string[] = [];
    const recording = failingWrites(f.pod, (doc) => {
      order.push(doc.slug);
      return undefined;
    });
    const links = await loaded(f.pod, recording.writer);
    await f.write(1);
    await links.put(link(f.pod, f.extra));
    expect(order).toEqual([shardSlug(f.shard, 1)]);
  });

  it("retries a lost header update and stops after four attempts or any other failure", async () => {
    const f = await fullShard();
    await f.write();
    const once = failingWrites(f.pod, (doc, attempt) =>
      doc.slug === f.slug && attempt === 1 ? 412 : undefined,
    );
    await (await loaded(f.pod, once.writer)).put(link(f.pod, f.extra));
    expect(once.attempts.get(f.slug)).toBe(2);

    const g = await fullShard();
    await g.write();
    const always = failingWrites(g.pod, (doc) => (doc.slug === g.slug ? 412 : undefined));
    await expect(
      (await loaded(g.pod, always.writer)).put(link(g.pod, g.extra)),
    ).rejects.toMatchObject({ status: 412 });
    expect(always.attempts.get(g.slug)).toBe(4);
    const broken = failingWrites(g.pod, (doc) => (doc.slug === g.slug ? 500 : undefined));
    await expect(
      (await loaded(g.pod, broken.writer)).put(link(g.pod, g.extra)),
    ).rejects.toMatchObject({ status: 500 });
    expect(broken.attempts.get(g.slug)).toBe(1);
    expect((await loaded(g.pod)).size).toBe(MAX_LINKS_PER_SHARD);
  });

  it("reports the link cap instead of growing past the document limit", async () => {
    const f = await fullShard();
    await f.write();
    // Another shard's header already claims every remaining overflow document.
    const otherSlug = shardSlug((f.shard + 1) % 64);
    const store = new Store();
    const header = new LinkShardHeader(
      `${f.pod.writer.resolve(otherSlug)}#shard`,
      store,
      DataFactory,
    );
    header.types.add(SYNC.LinkShard);
    header.overflowCount = MAX_LINK_DOCUMENTS - 64;
    await f.pod.writer.write({
      slug: otherSlug,
      dataset: store,
      category: "sync-links",
      forClass: SYNC.Link,
    });
    const links = await loaded(f.pod);
    await expect(links.put(link(f.pod, f.extra))).rejects.toBeInstanceOf(LinkCapError);
    expect(links.size).toBe(MAX_LINKS_PER_SHARD);
  });

  it("refuses a merge that would give one remote identity to two pod resources", async () => {
    const pod = createMemorySyncPod();
    const ours = await loaded(pod);
    const theirs = await loaded(pod);
    await ours.put(link(pod, "first", { remoteId: "shared" }));
    // Find a second and third URL in one shard that differs from the first link's shard.
    const firstShard = await ours.shardOf(itemUrl(pod, "first"));
    const names: string[] = [];
    let shard = -1;
    for (let i = 0; names.length < 2; i++) {
      const candidate = await ours.shardOf(itemUrl(pod, `c${i}`));
      if (candidate === firstShard) continue;
      if (shard === -1) shard = candidate;
      if (candidate === shard) names.push(`c${i}`);
    }
    // A stale process links the same provider item to another resource.
    await theirs.put(link(pod, names[0] as string, { remoteId: "shared" }));
    await expect(ours.put(link(pod, names[1] as string))).rejects.toBeInstanceOf(
      DuplicateSyncIdentityError,
    );
    expect(ours.byPodUrl(itemUrl(pod, names[1] as string))).toBeUndefined();
  });

  it("hands every duplicate of an identity but the first pod URL to the runner", async () => {
    const pod = createMemorySyncPod();
    // Three processes that loaded before any link existed each link the same provider item.
    const stale = [await loaded(pod), await loaded(pod), await loaded(pod)];
    const probe = stale[0] as (typeof stale)[number];
    const names: string[] = [];
    const shards = new Set<number>();
    for (let i = 0; names.length < 3; i++) {
      const shard = await probe.shardOf(itemUrl(pod, `d${i}`));
      if (shards.has(shard)) continue;
      shards.add(shard);
      names.push(`d${i}`);
    }
    const urls = names.map((name) => itemUrl(pod, name)).sort();
    const order = [urls[1], urls[2], urls[0]] as string[];
    for (const [i, podUrl] of order.entries())
      await stale[i]?.put({ podUrl, remoteId: "shared", remoteVersion: "v1" });
    const links = await loaded(pod);
    expect(links.byRemoteId("shared")?.podUrl).toBe(urls[0]);
    expect(
      links
        .duplicates()
        .map((entry) => entry.podUrl)
        .sort(),
    ).toEqual([urls[1], urls[2]]);
    expect(links.staleMoves()).toEqual([]);
    links.resolved(urls[1] as string);
    expect(links.duplicates().map((entry) => entry.podUrl)).toEqual([urls[2]]);
  });

  it("picks the lowest pod URL whichever order the salted shards store a duplicate pair in", async () => {
    const pod = createMemorySyncPod();
    const probe = await loaded(pod);
    // The per-store salt decides which shard, and so which load position, a URL gets. Find
    // one pair whose lower URL loads first and one whose lower URL loads last, so the load
    // orders the two groups from opposite directions whatever the salt is.
    const pairs: { ascending?: [string, string]; descending?: [string, string] } = {};
    for (let i = 0; !pairs.ascending || !pairs.descending; i += 2) {
      const [low, high] = [itemUrl(pod, `p${i}`), itemUrl(pod, `p${i + 1}`)].sort() as [
        string,
        string,
      ];
      const [lowShard, highShard] = [await probe.shardOf(low), await probe.shardOf(high)];
      if (lowShard < highShard) pairs.ascending ??= [low, high];
      else if (lowShard > highShard) pairs.descending ??= [low, high];
    }
    // Four processes that loaded before any link existed each write one record, so none of
    // them knows the identity another one linked (even where two records share a document).
    const records = Object.entries(pairs).flatMap(([remoteId, pair]) =>
      pair.map((podUrl) => ({ podUrl, remoteId, remoteVersion: "v1" })),
    );
    const stale = [];
    for (const _ of records) stale.push(await loaded(pod));
    for (const [i, record] of records.entries()) await stale[i]?.put(record);
    const links = await loaded(pod);
    // The precondition itself: within each group the load visited the URLs in opposite orders.
    const position = new Map(links.all().map((entry, at) => [entry.podUrl, at]));
    const at = (url: string) => position.get(url) as number;
    expect(at(pairs.ascending[0])).toBeLessThan(at(pairs.ascending[1]));
    expect(at(pairs.descending[0])).toBeGreaterThan(at(pairs.descending[1]));
    expect(links.byRemoteId("ascending")?.podUrl).toBe(pairs.ascending[0]);
    expect(links.byRemoteId("descending")?.podUrl).toBe(pairs.descending[0]);
    expect(
      links
        .duplicates()
        .map((entry) => entry.podUrl)
        .sort(),
    ).toEqual([pairs.ascending[1], pairs.descending[1]].sort());
  });
});

describe("host datasets", () => {
  it("fails the load when a host dataset lists a record it cannot then read", async () => {
    const { pod, slug, docUrl, stored } = await seeded();
    const read = pod.writer.read;
    const writer: SyncPodWriter = {
      ...pod.writer,
      async read(target) {
        const document = await read(target);
        if (!document || target !== slug) return document;
        const real = document.dataset;
        // Lists a second subject with a pod URL, but answers nothing when asked for it.
        const inconsistent = Object.create(real) as typeof real;
        inconsistent.match = (subject, predicate, object, graph) => {
          const found = real.match(subject, predicate, object, graph);
          if (subject || predicate?.value !== SYNC.podUrl) return found;
          const listed = new Store([...found]);
          listed.addQuad(
            namedNode(`${docUrl}#ghost`),
            namedNode(SYNC.podUrl),
            namedNode(stored.podUrl),
          );
          return listed;
        };
        return { ...document, dataset: inconsistent };
      },
    };
    await expect(loaded(pod, writer)).rejects.toThrow("Invalid sync record.");
  });
});

describe("bounded memo caches", () => {
  it("empties a cache that outgrew its bound instead of letting it grow", () => {
    const cache = new Map<string, number>();
    for (let i = 0; i < 4; i++) rememberBounded(cache, `k${i}`, i, 2);
    expect([...cache]).toEqual([["k3", 3]]);
    rememberBounded(cache, "k4", 4, 2);
    expect(cache.size).toBe(2);
  });
});
