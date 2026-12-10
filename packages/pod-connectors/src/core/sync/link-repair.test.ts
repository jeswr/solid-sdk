// AUTHORED-BY Claude Fable 5.2
/**
 * Explicit repair of a pod URL stored in two documents of one shard chain. `load()` and every
 * write keep refusing that state; `repair()` keeps one stored copy by a fixed rule or refuses,
 * writes conditionally, and reports every copy it kept, dropped or left alone.
 */

import { inspect } from "node:util";
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { ResourceWriteError } from "../../pod/resource.js";
import type { NormalisedDoc, WriteConditions } from "../types.js";
import {
  createFakeTwoWayAdapter,
  createMemorySyncPod,
  fakeSyncDocument,
  fakeSyncName,
} from "./fake-platform.js";
import { sha256, syncItemSlug } from "./hash.js";
import {
  carryLinkRepairInterruption,
  createLinkStore,
  interruptedLinkRepair,
  LinkRepairRefusedError,
  type LinkRepairReport,
  MAX_LINK_DOCUMENTS,
  MAX_LINKS_PER_SHARD,
  MAX_SYNC_LINKS,
} from "./link-store.js";
import { runTwoWaySync } from "./runner.js";
import type { SyncConnection, SyncLink, SyncPodWriter, SyncPorts } from "./types.js";
import { LinkRecord, LinkShardHeader, SYNC } from "./vocab.js";

type Pod = ReturnType<typeof createMemorySyncPod>;
const MALFORMED = "Malformed or oversized sync links.";
const hash64 = "c".repeat(64);

const itemUrl = (pod: Pod, name: string) => pod.writer.resolve(`account/items/${name}.ttl`);
const link = (pod: Pod, name: string, extra: Partial<SyncLink> = {}): SyncLink => ({
  podUrl: itemUrl(pod, name),
  remoteId: `remote-${name}`,
  remoteVersion: "v1",
  ...extra,
});
const shardSlug = (shard: number, index = 0) =>
  `account/links/${shard.toString(16).padStart(2, "0")}${index ? `-${index}` : ""}.ttl`;
const unloaded = (pod: Pod, writer: SyncPodWriter = pod.writer) =>
  createLinkStore(writer, "account");
async function loaded(pod: Pod, writer: SyncPodWriter = pod.writer) {
  const links = unloaded(pod, writer);
  await links.load();
  return links;
}
/** Store one link document directly, as another host or a hostile co-writer would. */
async function storeDocument(
  pod: Pod,
  slug: string,
  records: readonly SyncLink[],
  overflowCount = 0,
  subject: (link: SyncLink) => Promise<string> | string = async (item) =>
    `${pod.writer.resolve(slug)}#${await sha256(item.podUrl)}`,
) {
  const dataset = new Store();
  for (const item of records) {
    const record = new LinkRecord(await subject(item), dataset, DataFactory);
    record.types.add(SYNC.Link);
    record.record = item;
  }
  if (overflowCount) {
    const header = new LinkShardHeader(`${pod.writer.resolve(slug)}#shard`, dataset, DataFactory);
    header.types.add(SYNC.LinkShard);
    header.overflowCount = overflowCount;
  }
  await pod.writer.write({ slug, dataset, category: "sync-links", forClass: SYNC.Link });
}
/** Every link record a stored document holds, by pod URL. */
function storedRecords(pod: Pod, slug: string): Map<string, SyncLink> {
  const dataset = pod.documents.get(pod.writer.resolve(slug))?.dataset as Store;
  const records = new Map<string, SyncLink>();
  for (const quad of dataset.match(null, DataFactory.namedNode(SYNC.podUrl), null)) {
    const record = new LinkRecord(quad.subject.value, dataset, DataFactory).record as SyncLink;
    records.set(record.podUrl, JSON.parse(JSON.stringify(record)));
  }
  return records;
}
const etags = (pod: Pod) => new Map([...pod.documents].map(([url, doc]) => [url, doc.etag]));
/** Record every write; `before` runs ahead of one and may fail it with a status. */
function watched(
  pod: Pod,
  before: (doc: NormalisedDoc, count: number) => Promise<number | undefined> | number | undefined,
) {
  const slugs: string[] = [];
  const writer: SyncPodWriter = {
    ...pod.writer,
    async write(doc: NormalisedDoc, conditions?: WriteConditions) {
      slugs.push(doc.slug);
      const status = await before(doc, slugs.length);
      if (status !== undefined) throw new ResourceWriteError(pod.writer.resolve(doc.slug), status);
      return pod.writer.write(doc, conditions);
    },
  };
  return { writer, slugs };
}
/**
 * A pod with a manifest and `count` item names sharing one base shard. `copies(a, b, c)`
 * stores the first name's link in the base document (a), overflow document 1 (b) and, when
 * given, overflow document 2 (c), beside an unrelated link in each document.
 */
async function chain(count = 4) {
  const pod = createMemorySyncPod();
  const probe = await loaded(pod);
  const shard = await probe.shardOf(itemUrl(pod, "seed"));
  const names: string[] = [];
  for (let i = 0; names.length < count; i++)
    if ((await probe.shardOf(itemUrl(pod, `n${i}`))) === shard) names.push(`n${i}`);
  const [twiceName, ...others] = names as [string, ...string[]];
  const twice = itemUrl(pod, twiceName);
  const slugs = [shardSlug(shard), shardSlug(shard, 1), shardSlug(shard, 2)] as const;
  /** One copy of the link stored twice; every copy shares the baseline `h1` unless told. */
  const copy = (extra: Partial<SyncLink> = {}) =>
    link(pod, twiceName, { lastSyncedHash: "h1", ...extra });
  async function copies(...stored: readonly SyncLink[]) {
    for (const [i, record] of stored.entries())
      await storeDocument(
        pod,
        slugs[i] as string,
        [record, link(pod, others[i] as string)],
        i === 0 ? stored.length - 1 : 0,
      );
  }
  return { pod, shard, names, others, twice, slugs, copy, copies };
}
const snapshotUrl = (pod: Pod) => `${pod.writer.resolve("account/conflicts/")}${hash64}.ttl`;

describe("repairing a link stored twice by overlapping hosts", () => {
  it("repairs the duplicate two hosts stored through the public API, once", async () => {
    const pod = createMemorySyncPod();
    // The other host loads first, while the store is empty.
    const other = await loaded(pod);
    const links = await loaded(pod);
    const shard = await links.shardOf(itemUrl(pod, "seed"));
    const names: string[] = [];
    for (let i = 0; names.length < MAX_LINKS_PER_SHARD + 2; i++)
      if ((await links.shardOf(itemUrl(pod, `n${i}`))) === shard) names.push(`n${i}`);
    for (const name of names)
      await links.put(link(pod, name, { lastSyncedHash: "h1", podEtag: '"p1"' }));
    const first = names[0] as string;
    const extra = names[MAX_LINKS_PER_SHARD] as string;
    const twice = itemUrl(pod, extra);
    const overflowDoc = shardSlug(shard, 1);
    expect(links.documentOf(twice)).toBe(overflowDoc);
    // An ordinary delete frees a place in the base document; the other host, which still
    // sees an empty store, puts a newer version of the same link there.
    await links.delete(itemUrl(pod, first));
    await other.put(
      link(pod, extra, { remoteVersion: "v2", lastSyncedHash: "h2", podEtag: '"p2"' }),
    );
    expect(storedRecords(pod, shardSlug(shard)).get(twice)?.remoteVersion).toBe("v2");
    expect(storedRecords(pod, overflowDoc).get(twice)?.remoteVersion).toBe("v1");
    await expect(loaded(pod)).rejects.toThrow(MALFORMED);

    // Diagnosis first: the report names both copies and nothing is written.
    const before = etags(pod);
    const diagnosis = await unloaded(pod).repair({ dryRun: true });
    const expected = {
      podUrl: twice,
      rule: "cleared-baseline",
      kept: {
        document: shardSlug(shard),
        link: link(pod, extra, { remoteVersion: "v2", needsInbound: true }),
      },
      dropped: [
        {
          document: overflowDoc,
          link: link(pod, extra, { lastSyncedHash: "h1", podEtag: '"p1"' }),
        },
      ],
    };
    // Neither host's baseline survives: the kept record names the identity only.
    expect(diagnosis.repaired[0]?.kept.link.lastSyncedHash).toBeUndefined();
    expect(diagnosis.repaired[0]?.kept.link.podEtag).toBeUndefined();
    expect(diagnosis).toMatchObject({ dryRun: true, repaired: [expected], refused: [] });
    expect(etags(pod)).toEqual(before);
    await expect(loaded(pod)).rejects.toThrow(MALFORMED);

    // The repair writes the kept record's document first, then the one that loses its copy.
    const recording = watched(pod, () => undefined);
    const report = await unloaded(pod, recording.writer).repair();
    expect(report).toMatchObject({ dryRun: false, repaired: [expected], refused: [] });
    expect(recording.slugs).toEqual([shardSlug(shard), overflowDoc]);
    const repaired = await loaded(pod);
    expect(repaired.byPodUrl(twice)).toMatchObject({ remoteVersion: "v2", needsInbound: true });
    expect(repaired.byPodUrl(twice)?.lastSyncedHash).toBeUndefined();
    expect(repaired.byPodUrl(twice)?.podEtag).toBeUndefined();
    expect(repaired.byRemoteId(`remote-${extra}`)?.podUrl).toBe(twice);
    expect(repaired.documentOf(twice)).toBe(shardSlug(shard));
    // Every other link survives: 130 stored, one deleted by its host.
    expect(repaired.size).toBe(MAX_LINKS_PER_SHARD + 1);
    expect(repaired.byPodUrl(itemUrl(pod, first))).toBeUndefined();
    for (const name of names.slice(1)) expect(repaired.byPodUrl(itemUrl(pod, name))).toBeDefined();
    await repaired.put(link(pod, extra, { remoteVersion: "v3" }));

    // Idempotent: a second repair finds a consistent store, reports nothing and writes nothing.
    const settled = etags(pod);
    const again = watched(pod, () => undefined);
    expect(await unloaded(pod, again.writer).repair()).toEqual({
      dryRun: false,
      repaired: [],
      refused: [],
    });
    expect(again.slugs).toEqual([]);
    expect(etags(pod)).toEqual(settled);
  }, 30_000); // ~130 full-document writes.

  it("diagnoses through a writer that can only read", async () => {
    const f = await chain();
    await f.copies(f.copy(), f.copy({ lastSyncedHash: "h2" }));
    const refuse = () => {
      throw new Error("A dry run must not write.");
    };
    // `ensureOwnerOnly` may create an ACL resource on a real pod: a dry run never calls it.
    const readOnly: SyncPodWriter = {
      ...f.pod.writer,
      write: refuse,
      remove: refuse,
      ensureOwnerOnly: refuse,
      registerType: refuse,
    };
    const before = etags(f.pod);
    const protectedBefore = [...f.pod.protectedUrls];
    const diagnosis = await unloaded(f.pod, readOnly).repair({ dryRun: true });
    expect(diagnosis).toMatchObject({ dryRun: true, repaired: [{ rule: "cleared-baseline" }] });
    expect(etags(f.pod)).toEqual(before);
    expect([...f.pod.protectedUrls]).toEqual(protectedBefore);
    // Without a manifest it has nothing to verify placement with, and still writes nothing.
    const empty = createMemorySyncPod();
    expect(
      await unloaded(empty, { ...empty.writer, ensureOwnerOnly: refuse }).repair({ dryRun: true }),
    ).toEqual({ dryRun: true, repaired: [], refused: [] });
    // The repair itself protects every document it reads, as load() does.
    await expect(unloaded(f.pod, readOnly).repair()).rejects.toThrow("A dry run must not write.");
    expect(await unloaded(f.pod).repair()).toEqual({ ...diagnosis, dryRun: false });
  });

  it("rejects a dry-run option that is not a boolean before reading or writing anything", async () => {
    const f = await chain();
    await f.copies(f.copy(), f.copy({ lastSyncedHash: "h2" }));
    const before = etags(f.pod);
    const read = vi.fn(f.pod.writer.read);
    const writer = { ...f.pod.writer, read };
    for (const dryRun of [1, 0, "true", "false", {}, null] as unknown as boolean[])
      await expect(unloaded(f.pod, writer).repair({ dryRun })).rejects.toThrow(
        "Invalid link repair option.",
      );
    expect(read).not.toHaveBeenCalled();
    expect(etags(f.pod)).toEqual(before);
    // The option is validated first: a loaded store reports the invalid option, not that it
    // is loaded.
    const store = await loaded(createMemorySyncPod());
    await expect(store.repair({ dryRun: 1 as unknown as boolean })).rejects.toThrow(
      "Invalid link repair option.",
    );
    await expect(store.repair({ dryRun: true })).rejects.toThrow(
      "Repair sync links before loading them.",
    );
    expect(await unloaded(f.pod, writer).repair({ dryRun: undefined })).toMatchObject({
      dryRun: false,
      repaired: [{ rule: "cleared-baseline" }],
    });
  });

  it("leaves a consistent store, a missing manifest and a loaded store alone", async () => {
    const empty = createMemorySyncPod();
    expect(await unloaded(empty).repair()).toEqual({ dryRun: false, repaired: [], refused: [] });
    // No manifest is minted by a repair: load() decides what a missing one means.
    expect(empty.documents.size).toBe(0);

    const f = await chain();
    await storeDocument(f.pod, f.slugs[0], [f.copy(), link(f.pod, f.others[0] as string)], 1);
    await storeDocument(f.pod, f.slugs[1], [link(f.pod, f.others[1] as string)]);
    const before = etags(f.pod);
    expect(await unloaded(f.pod).repair()).toEqual({ dryRun: false, repaired: [], refused: [] });
    expect(etags(f.pod)).toEqual(before);
    const links = await loaded(f.pod);
    expect(links.size).toBe(3);
    await expect(links.repair()).rejects.toThrow("Repair sync links before loading them.");
    await expect(links.repair({ dryRun: true })).rejects.toThrow(
      "Repair sync links before loading them.",
    );
    // A store that repaired may then load, and loads the repaired state.
    const same = unloaded(f.pod);
    await same.repair();
    await same.load();
    expect(same.size).toBe(3);
  });

  it("keeps the earliest document's copy of identical records without changing it", async () => {
    const f = await chain();
    await f.copies(f.copy(), f.copy(), f.copy());
    const recording = watched(f.pod, () => undefined);
    const report = await unloaded(f.pod, recording.writer).repair();
    expect(report.refused).toEqual([]);
    expect(report.repaired).toEqual([
      {
        podUrl: f.twice,
        rule: "identical",
        kept: { document: f.slugs[0], link: expect.objectContaining({ remoteVersion: "v1" }) },
        dropped: [
          { document: f.slugs[1], link: expect.objectContaining({ podUrl: f.twice }) },
          { document: f.slugs[2], link: expect.objectContaining({ podUrl: f.twice }) },
        ],
      },
    ]);
    // The base document is not rewritten: only the two later documents lose their copy.
    expect(recording.slugs).toEqual([f.slugs[1], f.slugs[2]]);
    const links = await loaded(f.pod);
    expect(links.byPodUrl(f.twice)?.needsInbound).toBeUndefined();
    expect(links.documentOf(f.twice)).toBe(f.slugs[0]);
    // The unrelated record of each document, and the chain length, are preserved.
    expect(links.size).toBe(4);
    expect(links.documentOf(itemUrl(f.pod, f.others[2] as string))).toBe(f.slugs[2]);
  });

  it.each<[string, 0 | 1]>([
    ["a later", 1],
    ["the base", 0],
  ])("keeps a tombstone in %s document over a stale live copy", async (_, position) => {
    const f = await chain();
    const tombstone = f.copy({
      status: "trashed",
      pendingDelete: false,
      deletedAt: "2026-05-01T00:00:00.000Z",
      remoteVersion: "v2",
    });
    const live = f.copy({ podEtag: '"p1"', lastSyncedHash: "h1" });
    await f.copies(...(position === 1 ? [live, tombstone] : [tombstone, live]));
    const report = await unloaded(f.pod).repair();
    expect(report.repaired).toMatchObject([
      {
        podUrl: f.twice,
        rule: "tombstone",
        kept: { document: f.slugs[position], link: { status: "trashed" } },
        dropped: [{ document: f.slugs[1 - position], link: { lastSyncedHash: "h1" } }],
      },
    ]);
    // The deleted link does not come back as a live record, and is not marked for a refetch.
    const links = await loaded(f.pod);
    expect(links.byPodUrl(f.twice)).toMatchObject({ status: "trashed", remoteVersion: "v2" });
    expect(links.byPodUrl(f.twice)?.needsInbound).toBeUndefined();
    expect(links.documentOf(f.twice)).toBe(f.slugs[position]);
    expect(links.size).toBe(3);
  });

  it("keeps a record already marked for verification without rewriting its document", async () => {
    const f = await chain();
    await f.copies(f.copy({ needsInbound: true, remoteVersion: "v2" }), f.copy());
    const recording = watched(f.pod, () => undefined);
    const report = await unloaded(f.pod, recording.writer).repair();
    expect(report.repaired[0]).toMatchObject({ rule: "unverified-baseline" });
    expect(recording.slugs).toEqual([f.slugs[1]]);
    expect((await loaded(f.pod)).byPodUrl(f.twice)).toMatchObject({
      remoteVersion: "v2",
      needsInbound: true,
    });
  });

  it("keeps the one baseline every copy agrees on, marked for inbound verification", async () => {
    // The copies differ in the provider version and pod validator only. Whichever is newer,
    // the last baseline written is the one they share, so the earliest copy is kept whole.
    const f = await chain();
    await f.copies(f.copy({ podEtag: '"p1"' }), f.copy({ remoteVersion: "v2", podEtag: '"p2"' }));
    const report = await unloaded(f.pod).repair();
    expect(report.repaired).toMatchObject([{ rule: "unverified-baseline" }]);
    expect((await loaded(f.pod)).byPodUrl(f.twice)).toEqual({
      ...JSON.parse(JSON.stringify(f.copy({ podEtag: '"p1"' }))),
      needsInbound: true,
    });
  });

  it.each<[string, Partial<SyncLink>, Partial<SyncLink>]>([
    ["two baselines", { lastSyncedHash: "h1" }, { lastSyncedHash: "h2" }],
    ["a baseline in the later copy only", { lastSyncedHash: undefined }, { lastSyncedHash: "h2" }],
    [
      "a baseline in the earlier copy only",
      { lastSyncedHash: "h1" },
      { lastSyncedHash: undefined },
    ],
    ["no baseline in either copy", { lastSyncedHash: undefined }, { lastSyncedHash: undefined }],
  ])("keeps no baseline when the copies hold %s", async (_, first, second) => {
    // Records carry no order, so neither baseline can be trusted: the kept record names the
    // provider identity only, and the next run treats pod and provider as both unknown.
    const f = await chain();
    await f.copies(
      f.copy({ podEtag: '"p1"', pendingDelete: false, ...first }),
      f.copy({ podEtag: '"p2"', remoteVersion: "v2", ...second }),
    );
    const report = await unloaded(f.pod).repair();
    expect(report.refused).toEqual([]);
    expect(report.repaired).toMatchObject([
      { rule: "cleared-baseline", kept: { document: f.slugs[0] }, dropped: [{}] },
    ]);
    expect((await loaded(f.pod)).byPodUrl(f.twice)).toEqual({
      podUrl: f.twice,
      remoteId: f.copy().remoteId,
      remoteVersion: "v1",
      pendingDelete: false,
      needsInbound: true,
    });
    // A second repair after a crash between the two writes finds the cleared record and
    // the other copy: it keeps the cleared record as stored.
    await storeDocument(f.pod, f.slugs[1], [f.copy({ remoteVersion: "v2", ...second })]);
    const resumed = watched(f.pod, () => undefined);
    await unloaded(f.pod, resumed.writer).repair();
    expect(resumed.slugs).toEqual([f.slugs[1]]);
    expect((await loaded(f.pod)).byPodUrl(f.twice)?.lastSyncedHash).toBeUndefined();
  });
});

describe("copies a repair refuses to choose between", () => {
  it.each<[string, (f: Awaited<ReturnType<typeof chain>>) => SyncLink[], string]>([
    [
      "different provider identities",
      (f) => [f.copy(), f.copy({ remoteId: "remote-elsewhere" })],
      "identity",
    ],
    [
      "an identity in only one copy",
      (f) => [
        f.copy({
          remoteId: undefined,
          remoteVersion: undefined,
          pendingCreate: { key: "k", hash: "h", podEtag: '"e"', resourceUrl: snapshotUrl(f.pod) },
        }),
        f.copy(),
      ],
      "identity",
    ],
    [
      "different create intents without an identity",
      (f) =>
        ["k1", "k2"].map((key) =>
          f.copy({
            remoteId: undefined,
            remoteVersion: undefined,
            pendingCreate: { key, hash: "h", podEtag: '"e"', resourceUrl: snapshotUrl(f.pod) },
          }),
        ),
      "identity",
    ],
    [
      "a live copy holding a conflict",
      (f) => [
        f.copy(),
        f.copy({
          conflict: { snapshotUrl: snapshotUrl(f.pod), remoteVersion: "v2", resolution: "manual" },
        }),
      ],
      "state",
    ],
    [
      "a live copy holding a delete, beside a tombstone",
      (f) => [f.copy({ pendingDelete: true }), f.copy({ status: "pod-deleted" })],
      "state",
    ],
    [
      "a live copy holding a pending delete, beside a plain copy",
      (f) => [f.copy({ pendingDelete: true }), f.copy({ remoteVersion: "v2" })],
      "state",
    ],
    [
      // The runner reads any stored count, zero included, as a held delete.
      "a live copy holding a held-delete count of zero",
      (f) => [f.copy({ remoteVersion: "v2" }), f.copy({ deleteHeldRuns: 0 })],
      "state",
    ],
    [
      "a live copy holding a conflict already resolved",
      (f) => [
        f.copy(),
        f.copy({
          conflict: { snapshotUrl: snapshotUrl(f.pod), remoteVersion: "v2", resolution: "pod" },
        }),
      ],
      "state",
    ],
    [
      "a live copy holding a move marker",
      (f) => [f.copy({ movedFrom: itemUrl(f.pod, "old") }), f.copy({ remoteVersion: "v2" })],
      "state",
    ],
    [
      "two tombstones that differ",
      (f) => [
        f.copy({ status: "trashed", deletedAt: "2026-05-01T00:00:00.000Z" }),
        f.copy({ status: "pod-deleted", deletedAt: "2026-05-02T00:00:00.000Z" }),
        f.copy(),
      ],
      "tombstones",
    ],
  ])("refuses %s and changes nothing", async (_, build, reason) => {
    const f = await chain();
    const stored = build(f);
    await f.copies(...stored);
    const before = etags(f.pod);
    const recording = watched(f.pod, () => undefined);
    const report = await unloaded(f.pod, recording.writer).repair();
    expect(report.repaired).toEqual([]);
    expect(report.refused).toHaveLength(1);
    expect(report.refused[0]).toMatchObject({ podUrl: f.twice, reason });
    // Every stored copy is reported, in chain order, exactly as stored.
    expect(report.refused[0]?.copies.map((copy) => copy.document)).toEqual(
      f.slugs.slice(0, stored.length),
    );
    expect(JSON.parse(JSON.stringify(report.refused[0]?.copies.map((copy) => copy.link)))).toEqual(
      JSON.parse(JSON.stringify(stored)),
    );
    expect(recording.slugs).toEqual([]);
    expect(etags(f.pod)).toEqual(before);
    await expect(loaded(f.pod)).rejects.toThrow(MALFORMED);
  });

  it("does not read the resting delete flag of a pushed record as a pending delete", async () => {
    // After every outbound push the runner stores `pendingDelete: false`: no delete is held.
    const f = await chain();
    const pushed = f.copy({ pendingDelete: false, lastSyncedHash: "h1" });
    await f.copies(pushed, f.copy({ pendingDelete: false, remoteVersion: "v2" }), f.copy());
    const report = await unloaded(f.pod).repair();
    expect(report.refused).toEqual([]);
    expect(report.repaired).toHaveLength(1);
    expect(report.repaired[0]?.kept.link.pendingDelete).toBe(false);
    expect((await loaded(f.pod)).byPodUrl(f.twice)?.pendingDelete).toBe(false);
    // Beside a tombstone it is a plain live copy too: the tombstone is kept.
    const g = await chain();
    await g.copies(g.copy({ pendingDelete: false }), g.copy({ status: "pod-deleted" }));
    expect(await unloaded(g.pod).repair()).toMatchObject({
      repaired: [{ rule: "tombstone", kept: { document: g.slugs[1] } }],
      refused: [],
    });
  });

  it("keeps identical tombstones over a live copy, and repairs beside a refused link", async () => {
    const f = await chain(5);
    const tombstone = f.copy({ status: "trashed", deletedAt: "2026-05-01T00:00:00.000Z" });
    const [a, b, c, d] = f.others as [string, string, string, string];
    // A second link of the same chain is stored twice with two provider identities.
    const clash = [link(f.pod, d), link(f.pod, d, { remoteId: "remote-elsewhere" })] as const;
    await storeDocument(f.pod, f.slugs[0], [tombstone, clash[0], link(f.pod, a)], 2);
    await storeDocument(f.pod, f.slugs[1], [f.copy(), clash[1], link(f.pod, b)]);
    await storeDocument(f.pod, f.slugs[2], [tombstone, link(f.pod, c)]);
    const report = await unloaded(f.pod).repair();
    expect(report.repaired).toMatchObject([
      {
        podUrl: f.twice,
        rule: "tombstone",
        kept: { document: f.slugs[0] },
        dropped: [{ document: f.slugs[1] }, { document: f.slugs[2] }],
      },
    ]);
    expect(report.refused).toMatchObject([{ podUrl: itemUrl(f.pod, d), reason: "identity" }]);
    expect(storedRecords(f.pod, f.slugs[0]).get(f.twice)?.status).toBe("trashed");
    expect(storedRecords(f.pod, f.slugs[1]).has(f.twice)).toBe(false);
    expect(storedRecords(f.pod, f.slugs[2]).has(f.twice)).toBe(false);
    // The refused link keeps both copies, so the store still does not load.
    expect(storedRecords(f.pod, f.slugs[0]).get(itemUrl(f.pod, d))?.remoteId).toBe(`remote-${d}`);
    expect(storedRecords(f.pod, f.slugs[1]).get(itemUrl(f.pod, d))?.remoteId).toBe(
      "remote-elsewhere",
    );
    await expect(loaded(f.pod)).rejects.toThrow(MALFORMED);
    // Running it again repairs nothing more and refuses the same link.
    const again = await unloaded(f.pod).repair();
    expect(again.repaired).toEqual([]);
    expect(again.refused).toEqual(report.refused);
  });

  it("reports links in pod URL order whatever order the documents list them in", async () => {
    const f = await chain(5);
    const [a, b, c, d] = f.others as [string, string, string, string];
    const twiceToo = [link(f.pod, d), link(f.pod, d)] as const;
    await storeDocument(f.pod, f.slugs[0], [link(f.pod, a), twiceToo[0], f.copy()], 1);
    await storeDocument(f.pod, f.slugs[1], [f.copy(), link(f.pod, b), twiceToo[1], link(f.pod, c)]);
    const forward = (await unloaded(f.pod).repair({ dryRun: true })).repaired;
    await storeDocument(f.pod, f.slugs[0], [f.copy(), twiceToo[0], link(f.pod, a)], 1);
    await storeDocument(f.pod, f.slugs[1], [link(f.pod, c), twiceToo[1], link(f.pod, b), f.copy()]);
    const reversed = (await unloaded(f.pod).repair({ dryRun: true })).repaired;
    expect(reversed).toEqual(forward);
    expect(forward.map((entry) => entry.podUrl)).toEqual([f.twice, itemUrl(f.pod, d)].sort());
  });
});

describe("a concurrent writer during a repair", () => {
  it("fails with a lost precondition instead of overwriting the other write", async () => {
    const f = await chain();
    await f.copies(f.copy(), f.copy());
    const newcomer = link(f.pod, f.others[2] as string);
    // Another host stores a link in the overflow document after the repair read it.
    const racing = watched(f.pod, async (doc) => {
      if (doc.slug === f.slugs[1])
        await storeDocument(f.pod, f.slugs[1], [
          f.copy(),
          link(f.pod, f.others[1] as string),
          newcomer,
        ]);
      return undefined;
    });
    await expect(unloaded(f.pod, racing.writer).repair()).rejects.toMatchObject({ status: 412 });
    expect(racing.slugs).toEqual([f.slugs[1]]);
    // The other host's write stands, and the duplicate is still there to repair.
    expect(storedRecords(f.pod, f.slugs[1]).has(newcomer.podUrl)).toBe(true);
    await expect(loaded(f.pod)).rejects.toThrow(MALFORMED);
    const report = await unloaded(f.pod).repair();
    expect(report.repaired).toMatchObject([{ podUrl: f.twice, rule: "identical" }]);
    const links = await loaded(f.pod);
    expect(links.size).toBe(4);
    expect(links.byPodUrl(newcomer.podUrl)).toBeDefined();
  });

  it("converges after a crash between the kept record's write and the dropped copy's", async () => {
    const f = await chain();
    await f.copies(f.copy({ remoteVersion: "v2" }), f.copy());
    const crashing = watched(f.pod, (_, count) => (count === 2 ? 500 : undefined));
    await expect(unloaded(f.pod, crashing.writer).repair()).rejects.toMatchObject({ status: 500 });
    // The mark is stored before any copy is dropped: no state holds an unmarked survivor.
    expect(crashing.slugs).toEqual([f.slugs[0], f.slugs[1]]);
    expect(storedRecords(f.pod, f.slugs[0]).get(f.twice)?.needsInbound).toBe(true);
    expect(storedRecords(f.pod, f.slugs[1]).has(f.twice)).toBe(true);
    await expect(loaded(f.pod)).rejects.toThrow(MALFORMED);
    const resumed = watched(f.pod, () => undefined);
    const report = await unloaded(f.pod, resumed.writer).repair();
    expect(report.repaired).toMatchObject([
      { rule: "unverified-baseline", kept: { document: f.slugs[0] } },
    ]);
    expect(resumed.slugs).toEqual([f.slugs[1]]);
    expect((await loaded(f.pod)).byPodUrl(f.twice)).toMatchObject({
      remoteVersion: "v2",
      needsInbound: true,
    });
  });

  it("tells what an interrupted repair had already written", async () => {
    const f = await chain();
    await f.copies(f.copy({ remoteVersion: "v2" }), f.copy(), f.copy({ remoteVersion: "v3" }));
    const plan = await unloaded(f.pod).repair({ dryRun: true });
    const crashing = watched(f.pod, (_, count) => (count === 2 ? 500 : undefined));
    const failure = await unloaded(f.pod, crashing.writer)
      .repair()
      .catch((error: unknown) => error);
    // The failed write's own error, unchanged, with the progress kept beside it.
    expect(failure).toBeInstanceOf(ResourceWriteError);
    expect(failure).toMatchObject({ status: 500 });
    expect(interruptedLinkRepair(failure)).toEqual({
      report: { ...plan, dryRun: false },
      written: [f.slugs[0]],
      unwritten: [f.slugs[1], f.slugs[2]],
    });
    expect(storedRecords(f.pod, f.slugs[0]).get(f.twice)?.needsInbound).toBe(true);
    expect(storedRecords(f.pod, f.slugs[2]).has(f.twice)).toBe(true);
    // Owner-only link data is not a property of the error.
    expect(Object.keys(failure as object)).not.toContain("report");
    expect(inspect(failure, { depth: Infinity, showHidden: true })).not.toContain(f.twice);
    // A failure before the first write reports nothing written.
    const g = await chain();
    await g.copies(g.copy(), g.copy());
    const refusing = watched(g.pod, () => 403);
    const early = await unloaded(g.pod, refusing.writer)
      .repair()
      .catch((error: unknown) => error);
    expect(interruptedLinkRepair(early)).toMatchObject({ written: [], unwritten: [g.slugs[1]] });
    // A port that throws a primitive has nothing to keep the progress beside.
    const primitive: SyncPodWriter = {
      ...g.pod.writer,
      write: () => Promise.reject("refused"),
    };
    await expect(unloaded(g.pod, primitive).repair()).rejects.toBe("refused");
    for (const other of [undefined, null, "refused", new Error("unrelated")])
      expect(interruptedLinkRepair(other)).toBeUndefined();
    // The runner hands the progress on to the error it rethrows, when that is an object.
    const reason = new Error("stopped");
    carryLinkRepairInterruption(early, "stopped");
    carryLinkRepairInterruption(new Error("unrelated"), reason);
    expect(interruptedLinkRepair(reason)).toBeUndefined();
    carryLinkRepairInterruption(early, reason);
    expect(interruptedLinkRepair(reason)).toBe(interruptedLinkRepair(early));
  });

  it("fails when the kept record's document changed since it was read", async () => {
    const f = await chain();
    await f.copies(f.copy({ remoteVersion: "v2" }), f.copy());
    // The other host updates the base copy before the repair marks it.
    const racing = watched(f.pod, async (doc, count) => {
      if (count === 1)
        await storeDocument(
          f.pod,
          f.slugs[0],
          [f.copy({ remoteVersion: "v3" }), link(f.pod, f.others[0] as string)],
          1,
        );
      return doc.slug === f.slugs[0] ? undefined : 500;
    });
    await expect(unloaded(f.pod, racing.writer).repair()).rejects.toMatchObject({ status: 412 });
    expect(racing.slugs).toEqual([f.slugs[0]]);
    expect(storedRecords(f.pod, f.slugs[0]).get(f.twice)?.remoteVersion).toBe("v3");
    expect(storedRecords(f.pod, f.slugs[1]).has(f.twice)).toBe(true);
  });
});

describe("tampered documents and caps during a repair", () => {
  it("gives a planted copy nothing: another identity is refused, a planted baseline is not kept", async () => {
    const f = await chain();
    const genuine = f.copy({ podEtag: '"p1"', lastSyncedHash: "h1" });
    // A co-writer plants a copy pointing the pod resource at a provider item of its choosing.
    await f.copies(genuine, f.copy({ remoteId: "remote-attacker", lastSyncedHash: "h9" }));
    expect((await unloaded(f.pod).repair()).refused).toMatchObject([{ reason: "identity" }]);
    expect(storedRecords(f.pod, f.slugs[0]).get(f.twice)?.remoteId).toBe(genuine.remoteId);
    // The same identity with a baseline of its choosing: no field of the planted copy is
    // merged in, and no baseline is kept at all, so the next run compares pod and provider.
    await f.copies(genuine, f.copy({ podEtag: '"p9"', lastSyncedHash: "h9", remoteVersion: "v9" }));
    await unloaded(f.pod).repair();
    expect((await loaded(f.pod)).byPodUrl(f.twice)).toEqual({
      podUrl: f.twice,
      remoteId: genuine.remoteId,
      remoteVersion: "v1",
      needsInbound: true,
    });
  });

  it.each<[string, (f: Awaited<ReturnType<typeof chain>>) => Promise<void>, string]>([
    [
      "a copy under a subject that is not its pod URL's",
      async (f) => {
        await storeDocument(
          f.pod,
          f.slugs[1],
          [f.copy()],
          0,
          () => `${f.pod.writer.resolve(f.slugs[1])}#${hash64}`,
        );
      },
      "Invalid sync record identity.",
    ],
    [
      "a copy whose trash URL leaves the account",
      async (f) => {
        await storeDocument(f.pod, f.slugs[1], [
          f.copy({ status: "trashed", trashUrl: `https://elsewhere.test/trash/${hash64}.ttl` }),
        ]);
      },
      "Sync link URL escapes its account.",
    ],
    [
      "a copy in a document of another shard",
      async (f) => {
        const slug = shardSlug((f.shard + 1) % 64);
        await storeDocument(f.pod, slug, [f.copy()]);
      },
      "Misplaced sync record.",
    ],
    [
      "a document without a strong validator",
      async (f) => {
        const stored = f.pod.documents.get(f.pod.writer.resolve(f.slugs[1]));
        if (stored) stored.etag = 'W/"weak"';
      },
      "Sync requires a strong ETag.",
    ],
    [
      "a chain longer than the connection may hold",
      async (f) => {
        await storeDocument(f.pod, f.slugs[0], [f.copy()], MAX_LINK_DOCUMENTS - 64 + 1);
      },
      MALFORMED,
    ],
  ])("throws on %s and writes nothing", async (_, tamper, message) => {
    const f = await chain();
    await f.copies(f.copy(), f.copy());
    await tamper(f);
    const before = etags(f.pod);
    const recording = watched(f.pod, () => undefined);
    await expect(unloaded(f.pod, recording.writer).repair()).rejects.toThrow(message);
    expect(recording.slugs).toEqual([]);
    expect(etags(f.pod)).toEqual(before);
  });

  it("applies the connection's link cap to the distinct pod URLs it reads", async () => {
    const pod = createMemorySyncPod();
    const probe = await loaded(pod);
    // 50,001 pod URLs, at most seven full documents per shard.
    const perShard = 7 * MAX_LINKS_PER_SHARD;
    const shards: string[][] = Array.from({ length: 64 }, () => []);
    let total = 0;
    for (let i = 0; total <= MAX_SYNC_LINKS; i++) {
      const names = shards[await probe.shardOf(itemUrl(pod, `n${i}`))] as string[];
      if (names.length >= perShard) continue;
      names.push(`n${i}`);
      total++;
    }
    for (const [shard, names] of shards.entries()) {
      const documents = Math.ceil(names.length / MAX_LINKS_PER_SHARD);
      for (let index = 0; index < documents; index++)
        await storeDocument(
          pod,
          shardSlug(shard, index),
          names
            .slice(index * MAX_LINKS_PER_SHARD, (index + 1) * MAX_LINKS_PER_SHARD)
            .map((name) => link(pod, name)),
          index === 0 ? documents - 1 : 0,
        );
    }
    const recording = watched(pod, () => undefined);
    await expect(unloaded(pod, recording.writer).repair()).rejects.toThrow(MALFORMED);
    expect(recording.slugs).toEqual([]);
  }, 120_000);
});

describe("ports.repairLinks", () => {
  async function synced(connection: Partial<SyncConnection> = {}, content = "one") {
    const pod = createMemorySyncPod();
    const { adapter: base, platform } = createFakeTwoWayAdapter("account");
    /** How the adapter's inbound fetch of each item ends: stored, reported failed, or thrown. */
    const inbound: { fetch: "ok" | "fail" | "throw" } = { fetch: "ok" };
    const adapter: typeof base = {
      ...base,
      import: (ctx) =>
        base.import({
          ...ctx,
          sync: {
            ...ctx.sync,
            upsert: async (item) => {
              if (inbound.fetch === "fail") return ctx.sync.fail(item.remoteId);
              // An item whose mapping throws inside the runner's per-item isolation.
              if (inbound.fetch === "throw")
                return ctx.sync.upsert({ ...item, document: undefined as never });
              return ctx.sync.upsert(item);
            },
          },
        }),
    };
    const ports: SyncPorts = {
      podWriter: pod.writer,
      sourceAuth: { fetch: vi.fn() },
      scopes: ["fake:write"],
    };
    const run = (extra: Partial<SyncPorts> = {}) =>
      runTwoWaySync(
        adapter,
        { account: "account", writeBack: true, ...connection },
        { ...ports, ...extra },
      );
    platform.set(content, "remote-1");
    await run();
    const itemSlug = await syncItemSlug("account/items", "remote-1");
    const url = pod.writer.resolve(itemSlug);
    const links = await loaded(pod);
    const stored = links.byPodUrl(url) as SyncLink;
    const shard = await links.shardOf(url);
    /** Another host stores a second copy of the link in an overflow document. */
    async function storeCopy(extra: Partial<SyncLink>, first = stored) {
      await storeDocument(pod, shardSlug(shard), [first], 1);
      await storeDocument(pod, shardSlug(shard, 1), [{ ...first, ...extra }]);
    }
    return {
      pod,
      platform,
      run,
      url,
      itemSlug,
      stored,
      storeCopy,
      slug: shardSlug(shard),
      inbound,
    };
  }

  it("repairs before loading only when the run opts in, and reports what it kept", async () => {
    const f = await synced();
    const clean = await f.run({ repairLinks: true });
    expect(clean.linkRepair).toEqual({ dryRun: false, repaired: [], refused: [] });
    expect((await f.run()).linkRepair).toBeUndefined();

    await f.storeCopy({ remoteVersion: "stale", lastSyncedHash: "stale" });
    // Fail closed stays the default, run after run.
    await expect(f.run()).rejects.toThrow(MALFORMED);
    await expect(f.run({ repairLinks: false })).rejects.toThrow(MALFORMED);
    await expect(f.run({ repairLinks: "yes" as unknown as boolean })).rejects.toThrow(
      "Invalid sync opt-in.",
    );
    const report = await f.run({ repairLinks: true });
    const repair = report.linkRepair as LinkRepairReport;
    expect(repair.refused).toEqual([]);
    expect(repair.repaired).toMatchObject([
      {
        podUrl: f.url,
        rule: "cleared-baseline",
        kept: { document: f.slug, link: { remoteVersion: f.stored.remoteVersion } },
        dropped: [{ link: { remoteVersion: "stale" } }],
      },
    ]);
    // The same run fetched the item inbound, found pod and provider equal, and stored that
    // content as the baseline.
    const links = await loaded(f.pod);
    expect(links.size).toBe(1);
    expect(links.byPodUrl(f.url)).toMatchObject({
      remoteId: "remote-1",
      remoteVersion: f.stored.remoteVersion,
      lastSyncedHash: f.stored.lastSyncedHash,
    });
    expect(links.byPodUrl(f.url)?.needsInbound).toBeUndefined();
    expect(f.platform.calls.apply).toBe(0);
    expect(report.conflicts).toBe(0);
    expect((await f.run()).linkRepair).toBeUndefined();
  });

  it("repairs a link the runner has pushed outbound", async () => {
    const f = await synced();
    await f.pod.put(f.itemSlug, "two");
    await f.run(); // The pod edit is pushed outbound,
    await f.run(); // and confirmed inbound.
    const pushed = (await loaded(f.pod)).byPodUrl(f.url) as SyncLink;
    expect(pushed.pendingDelete).toBe(false);
    await f.storeCopy({ remoteVersion: "older" }, pushed);
    const report = await f.run({ repairLinks: true });
    expect(report.linkRepair?.refused).toEqual([]);
    expect(report.linkRepair?.repaired).toMatchObject([{ podUrl: f.url }]);
    expect((await loaded(f.pod)).size).toBe(1);
    expect(f.platform.items.get("remote-1")?.name).toBe("two");
    expect(f.pod.name(f.itemSlug)).toBe("two");
  });

  it("fails the run with every copy of a link it cannot reconcile", async () => {
    const f = await synced();
    await f.storeCopy({ remoteId: "remote-2" });
    const failure = await f.run({ repairLinks: true }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(LinkRepairRefusedError);
    const { report, message, name } = failure as LinkRepairRefusedError;
    expect([name, message]).toEqual(["LinkRepairRefusedError", "Sync links need a manual repair."]);
    expect(report.refused).toMatchObject([
      {
        podUrl: f.url,
        reason: "identity",
        copies: [{ link: { remoteId: "remote-1" } }, { link: { remoteId: "remote-2" } }],
      },
    ]);
    // Owner-only link data stays on the report, out of the message a host may log and out
    // of the error's enumerable properties, which serialisers and loggers walk.
    expect(message).not.toContain(f.url);
    expect(Object.keys(failure as object)).not.toContain("report");
    expect(JSON.stringify(failure)).not.toContain(f.url);
    expect(JSON.stringify(failure)).not.toContain("remote-2");
    expect(inspect(failure, { depth: Infinity })).not.toContain(f.url);
    expect(String(failure)).not.toContain(f.url);
    await expect(f.run()).rejects.toThrow(MALFORMED);
  });
  /**
   * History: pod and provider held "A" (baseline A); the pod was edited to "B" and pushed, so
   * the true baseline is B. Two hosts left one copy of each baseline. Then the owner made one
   * more edit. Whichever copy sits in the earlier document, no side may be overwritten
   * without a conflict record and a snapshot of what it held.
   */
  const policies = ["lww", "manual", "remote-wins", "pod-wins"] as const;
  type Policy = (typeof policies)[number];
  type Outcome = { pod: string; provider: string; snapshot: string; pushes: number };
  const outcomes: Record<"provider" | "pod", Record<Policy, Outcome>> = {
    // The provider went back to "A" (newest); the pod still holds "B".
    provider: {
      lww: { pod: "A", provider: "A", snapshot: "B", pushes: 0 },
      manual: { pod: "B", provider: "A", snapshot: "A", pushes: 0 },
      "remote-wins": { pod: "A", provider: "A", snapshot: "B", pushes: 0 },
      "pod-wins": { pod: "B", provider: "B", snapshot: "A", pushes: 1 },
    },
    // The pod went back to "A" (newest); the provider still holds "B".
    pod: {
      lww: { pod: "A", provider: "A", snapshot: "B", pushes: 1 },
      manual: { pod: "A", provider: "B", snapshot: "B", pushes: 0 },
      "remote-wins": { pod: "B", provider: "B", snapshot: "A", pushes: 0 },
      "pod-wins": { pod: "A", provider: "A", snapshot: "B", pushes: 1 },
    },
  };
  const cases = policies.flatMap((policy) =>
    (["provider", "pod", "equal"] as const).flatMap((newest) =>
      (["stale", "true"] as const).map((kept) => ({ policy, newest, kept })),
    ),
  );
  it.each(
    cases,
  )("never overwrites a side silently: $policy, newest edit $newest, $kept baseline first", async ({
    policy,
    newest,
    kept,
  }) => {
    const f = await synced({ conflictPolicy: policy }, "A");
    await f.pod.put(f.itemSlug, "B");
    await f.run();
    await f.run();
    const current = (await loaded(f.pod)).byPodUrl(f.url) as SyncLink;
    expect(current.lastSyncedHash).not.toBe(f.stored.lastSyncedHash);
    const later = "2099-01-01T00:00:00Z";
    if (newest === "provider") f.platform.set("A", "remote-1", later);
    else if (newest === "pod") await f.pod.put(f.itemSlug, "A", later);
    else {
      // Both sides were edited to the same new content.
      f.platform.set("C", "remote-1", later);
      await f.pod.put(f.itemSlug, "C", later);
    }
    const [first, second] = kept === "stale" ? [f.stored, current] : [current, f.stored];
    await f.storeCopy(second, first);
    const pushesBefore = f.platform.calls.apply;
    const metadata = () =>
      [...f.pod.documents.keys()].filter((url) => /\/account\/(conflicts|trash)\//.test(url));
    const metadataBefore = metadata();

    const report = await f.run({ repairLinks: true });
    expect(report.linkRepair).toMatchObject({
      refused: [],
      repaired: [{ podUrl: f.url, rule: "cleared-baseline", kept: { document: f.slug } }],
    });
    const link = (await loaded(f.pod)).byPodUrl(f.url) as SyncLink;
    const state = () => ({
      pod: f.pod.name(f.itemSlug),
      provider: f.platform.items.get("remote-1")?.name,
      pushes: f.platform.calls.apply - pushesBefore,
    });
    if (newest === "equal") {
      // Nothing to choose: the shared content becomes the baseline, nothing is written.
      expect(state()).toEqual({ pod: "C", provider: "C", pushes: 0 });
      expect(report.conflicts).toBe(0);
      expect(link.conflict).toBeUndefined();
      expect(link.needsInbound).toBeUndefined();
      expect(link.lastSyncedHash).toBeDefined();
      expect(metadata()).toEqual(metadataBefore);
      return;
    }
    const expected = outcomes[newest][policy];
    expect(state()).toEqual({
      pod: expected.pod,
      provider: expected.provider,
      pushes: expected.pushes,
    });
    // A conflict record on the link, counted by the report, naming a stored snapshot that
    // holds the content of the side that did not win (under `manual`, the provider's).
    expect(report.conflicts).toBe(1);
    // A push leaves the usual mark for its inbound echo; nothing else is left to verify.
    expect(link.needsInbound).toBe(expected.pushes ? true : undefined);
    const snapshot = f.pod.documents.get(link.conflict?.snapshotUrl as string);
    expect(snapshot).toBeDefined();
    expect(fakeSyncName({ url: f.url, dataset: snapshot?.dataset as Store })).toBe(
      expected.snapshot,
    );
    // The next run changes neither side again and keeps the conflict record.
    expect((await f.run()).conflicts).toBe(1);
    expect((await loaded(f.pod)).byPodUrl(f.url)?.needsInbound).toBeUndefined();
    expect(state()).toEqual({
      pod: expected.pod,
      provider: expected.provider,
      pushes: expected.pushes,
    });
  });
  it("deletes nothing at the provider for a cleared baseline whose pod resource is gone", async () => {
    const f = await synced({ propagateDeletes: true });
    await f.pod.writer.remove?.(f.itemSlug);
    await f.storeCopy({ remoteVersion: "other", lastSyncedHash: "other" });
    const report = await f.run({ repairLinks: true });
    expect(report.linkRepair?.repaired).toMatchObject([{ rule: "cleared-baseline" }]);
    // The inbound fetch worked, so the link was verified this run: with no baseline and no
    // pod resource the provider's item is kept as a manual conflict for the owner. (When the
    // fetch fails, the tests below: the delete pass leaves the unverified link alone.)
    expect(f.platform.calls.delete).toBe(0);
    expect(f.platform.items.get("remote-1")).toMatchObject({ name: "one" });
    expect(f.platform.items.get("remote-1")?.deleted).toBeUndefined();
    expect(report.conflicts).toBe(1);
    const link = (await loaded(f.pod)).byPodUrl(f.url) as SyncLink;
    expect(link).toMatchObject({ pendingDelete: true, conflict: { resolution: "manual" } });
    expect(f.pod.documents.has(link.conflict?.snapshotUrl as string)).toBe(true);
  });

  // A repaired link is `needsInbound` until its item is fetched. A run whose fetch of it
  // fails has verified nothing, so a missing pod resource must not reach the provider.
  const rules = {
    "cleared-baseline": { remoteVersion: "other", lastSyncedHash: "other" },
    "unverified-baseline": { remoteVersion: "other" },
  } as const;
  type Vanished = "deleted" | "deleted-stale-version" | "renamed";
  const unverified = (["cleared-baseline", "unverified-baseline"] as const).flatMap((rule) =>
    (["deleted", "deleted-stale-version", "renamed"] as const).flatMap((vanished) =>
      (["fail", "throw"] as const).map((fetch) => ({ rule, vanished, fetch })),
    ),
  );
  /** A repaired link whose pod resource was deleted or renamed before the repairing run. */
  async function vanishedRepaired(rule: keyof typeof rules, vanished: Vanished) {
    const f = await synced({ propagateDeletes: true });
    await f.pod.writer.remove?.(f.itemSlug);
    if (vanished === "renamed") await f.pod.put("account/items/renamed.ttl", "one");
    // The kept (first) copy carries the provider's current version, or the stale one.
    if (vanished === "deleted-stale-version")
      await f.storeCopy(
        { ...rules[rule], remoteVersion: f.stored.remoteVersion },
        { ...f.stored, remoteVersion: "stale" },
      );
    else await f.storeCopy(rules[rule]);
    const item = () => f.platform.items.get("remote-1");
    const stored = async () => (await loaded(f.pod)).byPodUrl(f.url) as SyncLink;
    return { ...f, item, stored };
  }
  it.each(
    unverified,
  )("writes nothing to the provider for a $rule link whose pod resource was $vanished while its fetch fails ($fetch)", async ({
    rule,
    vanished,
    fetch,
  }) => {
    const f = await vanishedRepaired(rule, vanished);
    f.inbound.fetch = fetch;
    const calls = { ...f.platform.calls };
    // A renamed resource is held only for a link that keeps a baseline to pair it by. A
    // cleared baseline can never be paired, so its renamed resource is created at once (as
    // it would be on the run whose fetch works): one new item, nothing sent for the link.
    const renamed = vanished === "renamed";
    const duplicate = renamed && rule === "cleared-baseline";
    for (let runs = 0; runs < 3; runs++) {
      const report = await f.run({ repairLinks: true });
      if (runs === 0) expect(report.linkRepair?.repaired).toMatchObject([{ rule }]);
      expect(report.outbound).toEqual({
        created: duplicate && runs === 0 ? 1 : 0,
        updated: 0,
        deleted: 0,
      });
      expect(report).toMatchObject({ conflicts: 0, pendingDeletes: 0, moved: 0 });
      // The link's fetch fails on every run; so does the new item's echo once it exists.
      expect(report.failed).toBe(duplicate && runs > 0 ? 2 : 1);
      expect(report.skippedItems).toContainEqual({
        direction: "inbound",
        remoteId: "remote-1",
        reason: "mapping-failed",
      });
      // With a baseline the renamed resource is neither moved nor created while the link is
      // unverified.
      expect(report.deferred).toBe(renamed && !duplicate ? 1 : 0);
      expect(f.platform.calls.delete).toBe(calls.delete);
      expect(f.platform.calls.apply).toBe(calls.apply + (duplicate ? 1 : 0));
      expect(f.platform.items.size).toBe(duplicate ? 2 : 1);
      expect(f.item()).toMatchObject({ name: "one" });
      expect(f.item()?.deleted).toBeUndefined();
      // No delete-hold bookkeeping either: the link still awaits its inbound verification.
      const link = await f.stored();
      expect(link).toMatchObject({ remoteId: "remote-1", needsInbound: true });
      expect(link.pendingDelete).toBe(f.stored.pendingDelete);
      expect(link.deleteHeldRuns).toBeUndefined();
      expect(link.status).toBeUndefined();
      expect(link.conflict).toBeUndefined();
    }
    // A later run whose fetch works resolves the link as any verified link.
    f.inbound.fetch = "ok";
    const report = await f.run();
    const renamedUrl = f.pod.writer.resolve("account/items/renamed.ttl");
    const links = await loaded(f.pod);
    if (rule === "unverified-baseline") {
      expect(report.conflicts).toBe(0);
      if (vanished === "renamed") {
        // Baseline verified, so the rename is paired as a move: no provider call at all.
        expect(report).toMatchObject({ moved: 1, deferred: 0 });
        expect(report.outbound).toEqual({ created: 0, updated: 0, deleted: 0 });
        expect(links.byPodUrl(f.url)).toBeUndefined();
        expect(links.byPodUrl(renamedUrl)).toMatchObject({ remoteId: "remote-1" });
        expect(links.byPodUrl(renamedUrl)?.needsInbound).toBeUndefined();
        expect(f.platform.calls).toEqual(calls);
        expect([...f.platform.items.keys()]).toEqual(["remote-1"]);
        return;
      }
      // Baseline and version verified, the pod resource deleted: an ordinary pod delete.
      expect(report.outbound).toEqual({ created: 0, updated: 0, deleted: 1 });
      expect(links.byPodUrl(f.url)).toMatchObject({ status: "pod-deleted" });
      expect(f.item()?.deleted).toBe(true);
      return;
    }
    // No baseline to verify against: a manual conflict with a snapshot, nothing deleted.
    const link = links.byPodUrl(f.url) as SyncLink;
    expect(link.needsInbound).toBeUndefined();
    expect(report.conflicts).toBe(1);
    expect(f.platform.calls.delete).toBe(calls.delete);
    expect(link).toMatchObject({ pendingDelete: true, conflict: { resolution: "manual" } });
    expect(f.pod.documents.has(link.conflict?.snapshotUrl as string)).toBe(true);
    expect(f.item()).toMatchObject({ name: "one" });
    expect(f.item()?.deleted).toBeUndefined();
    // A rename cannot be recognised without a baseline: the renamed resource was created as
    // a second provider item on the first run, as in a run whose fetch worked from the start.
    expect(report.outbound).toEqual({ created: 0, updated: 0, deleted: 0 });
    expect(f.platform.items.size).toBe(renamed ? 2 : 1);
    expect(f.platform.calls.apply).toBe(calls.apply + (renamed ? 1 : 0));
  });

  it("creates a new pod resource while an unverified link's own resource is present", async () => {
    const f = await synced({ propagateDeletes: true });
    await f.storeCopy(rules["cleared-baseline"]);
    await f.pod.put("account/items/new.ttl", "two");
    f.inbound.fetch = "fail";
    const report = await f.run({ repairLinks: true });
    expect(report.outbound).toEqual({ created: 1, updated: 0, deleted: 0 });
    expect(report).toMatchObject({ deferred: 0, failed: 1 });
    expect((await loaded(f.pod)).byPodUrl(f.url)?.needsInbound).toBe(true);
  });

  it("defers a resource carrying the baseline content while an unverified link's resource cannot be read", async () => {
    const f = await synced({ propagateDeletes: true });
    await f.storeCopy(rules["unverified-baseline"]);
    // Same mapped content as the link's baseline, and an unrelated resource beside it.
    await f.pod.put("account/items/same.ttl", "one");
    await f.pod.put("account/items/new.ttl", "two");
    f.inbound.fetch = "fail";
    const read = f.pod.writer.read;
    f.pod.writer.read = async (slug) => {
      if (slug === f.itemSlug) throw new Error("Unreadable.");
      return read(slug);
    };
    const report = await f.run({ repairLinks: true });
    f.pod.writer.read = read;
    // Unreadable counts as gone: the possible rename is not created, and nothing is deleted.
    // The unrelated resource could never be paired with the link, so it is created.
    expect(report.outbound).toEqual({ created: 1, updated: 0, deleted: 0 });
    expect(report.deferred).toBe(1);
    expect(report.skippedItems).toContainEqual({
      direction: "outbound",
      podUrl: f.pod.writer.resolve("account/items/same.ttl"),
      reason: "deferred",
    });
    expect([...f.platform.items.values()].map((item) => item.name).sort()).toEqual(["one", "two"]);
    // The link's resource is readable again and was never gone: the other one is a new item.
    f.inbound.fetch = "ok";
    expect((await f.run()).outbound).toEqual({ created: 1, updated: 0, deleted: 0 });
    expect(f.platform.items.size).toBe(3);
  });

  /** An ordinary link awaiting the echo of a pushed edit, its pod resource then deleted. */
  async function awaitingEcho() {
    const f = await synced({ propagateDeletes: true });
    await f.pod.put(f.itemSlug, "edited");
    expect((await f.run()).outbound).toEqual({ created: 0, updated: 1, deleted: 0 });
    const stored = async () => (await loaded(f.pod)).byPodUrl(f.url) as SyncLink;
    expect(await stored()).toMatchObject({ remoteId: "remote-1", needsInbound: true });
    await f.pod.writer.remove?.(f.itemSlug);
    f.inbound.fetch = "fail";
    const names = () => [...f.platform.items.values()].map((item) => item.name).sort();
    return { ...f, stored, names, calls: { ...f.platform.calls } };
  }
  /** Store `name` at `slug` in a document that names `source` through PROV. */
  async function putDerived(f: { pod: Pod }, slug: string, name: string, source: string) {
    const url = f.pod.writer.resolve(slug);
    const doc = fakeSyncDocument(url, name);
    const dataset = new Store([...doc.dataset]);
    dataset.addQuad(
      DataFactory.namedNode(`${url}#item`),
      DataFactory.namedNode("http://www.w3.org/ns/prov#wasDerivedFrom"),
      DataFactory.namedNode(source),
    );
    await f.pod.writer.write({ ...doc, dataset });
    return url;
  }

  it("creates unrelated new resources on every run while a link stays unverified and its resource is gone", async () => {
    const f = await awaitingEcho();
    await f.pod.put("account/items/a.ttl", "alpha");
    await f.pod.put("account/items/b.ttl", "beta");
    for (let runs = 0; runs < 4; runs++) {
      // A resource added during the hold is created on the next run as well.
      if (runs === 2) await f.pod.put("account/items/c.ttl", "gamma");
      const report = await f.run();
      expect(report.outbound).toEqual({
        created: runs === 0 ? 2 : runs === 2 ? 1 : 0,
        updated: 0,
        deleted: 0,
      });
      expect(report).toMatchObject({ deferred: 0, moved: 0, conflicts: 0, pendingDeletes: 0 });
      expect(report.skippedItems).toContainEqual({
        direction: "inbound",
        remoteId: "remote-1",
        reason: "mapping-failed",
      });
      // Nothing is sent for the unverified link itself.
      expect(f.platform.calls.delete).toBe(f.calls.delete);
      expect(f.platform.items.get("remote-1")).toMatchObject({ name: "edited" });
      expect(f.platform.items.get("remote-1")?.deleted).toBeUndefined();
      const link = await f.stored();
      expect(link).toMatchObject({ remoteId: "remote-1", needsInbound: true });
      expect(link.pendingDelete).toBeFalsy();
      expect(link.deleteHeldRuns).toBeUndefined();
    }
    expect(f.names()).toEqual(["alpha", "beta", "edited", "gamma"]);
  });

  it("defers only the resource carrying the unverified link's content, then pairs it as a move", async () => {
    const f = await awaitingEcho();
    await f.pod.put("account/items/renamed.ttl", "edited");
    await f.pod.put("account/items/other.ttl", "other");
    const renamed = f.pod.writer.resolve("account/items/renamed.ttl");
    for (let runs = 0; runs < 3; runs++) {
      const report = await f.run();
      expect(report.outbound).toEqual({ created: runs === 0 ? 1 : 0, updated: 0, deleted: 0 });
      expect(report).toMatchObject({ deferred: 1, moved: 0, conflicts: 0, pendingDeletes: 0 });
      expect(report.skippedItems).toContainEqual({
        direction: "outbound",
        podUrl: renamed,
        reason: "deferred",
      });
      expect(f.names()).toEqual(["edited", "other"]);
      expect((await f.stored()).needsInbound).toBe(true);
    }
    const applied = f.platform.calls.apply;
    f.inbound.fetch = "ok";
    const report = await f.run();
    // The fetch verified the link, so the rename is a move: no provider call for it.
    expect(report).toMatchObject({ moved: 1, deferred: 0, conflicts: 0 });
    expect(report.outbound).toEqual({ created: 0, updated: 0, deleted: 0 });
    expect(f.platform.calls.apply).toBe(applied);
    expect(f.platform.calls.delete).toBe(f.calls.delete);
    const links = await loaded(f.pod);
    expect(links.byPodUrl(f.url)).toBeUndefined();
    expect(links.byPodUrl(renamed)).toMatchObject({ remoteId: "remote-1" });
    expect(links.byPodUrl(renamed)?.needsInbound).toBeUndefined();
    expect(f.names()).toEqual(["edited", "other"]);
  });

  it("defers a resource that refers to the unverified link's URL, then pairs it as a move", async () => {
    const f = await awaitingEcho();
    const renamed = await putDerived(f, "account/items/renamed.ttl", "rewritten", f.url);
    // A reference to some other URL is no reason to hold.
    await putDerived(f, "account/items/other.ttl", "other", `${f.url}-elsewhere`);
    for (let runs = 0; runs < 2; runs++) {
      const report = await f.run();
      expect(report.outbound).toEqual({ created: runs === 0 ? 1 : 0, updated: 0, deleted: 0 });
      expect(report).toMatchObject({ deferred: 1, moved: 0 });
      expect(f.names()).toEqual(["edited", "other"]);
    }
    f.inbound.fetch = "ok";
    const report = await f.run();
    // A reference pair is a move that also pushes the new content as an update.
    expect(report).toMatchObject({ moved: 1, deferred: 0 });
    expect(report.outbound).toEqual({ created: 0, updated: 1, deleted: 0 });
    expect((await loaded(f.pod)).byPodUrl(renamed)).toMatchObject({ remoteId: "remote-1" });
    expect(f.names()).toEqual(["other", "rewritten"]);
  });

  it("holds nothing for an unverified link without a baseline", async () => {
    const f = await vanishedRepaired("cleared-baseline", "deleted");
    // Neither pairing of move detection applies to a link without a baseline.
    await f.pod.put("account/items/same.ttl", "one");
    await putDerived(f, "account/items/derived.ttl", "derived", f.url);
    f.inbound.fetch = "fail";
    const report = await f.run({ repairLinks: true });
    expect(report.linkRepair?.repaired).toMatchObject([{ rule: "cleared-baseline" }]);
    expect(report.outbound).toEqual({ created: 2, updated: 0, deleted: 0 });
    expect(report).toMatchObject({ deferred: 0, moved: 0, pendingDeletes: 0 });
    const link = await f.stored();
    expect(link).toMatchObject({ remoteId: "remote-1", needsInbound: true });
    expect(link.lastSyncedHash).toBeUndefined();
    expect(f.platform.items.size).toBe(3);
  });

  it("flags the missing resource of an unverified link as a pending delete when write-back is off", async () => {
    const f = await synced({ writeBack: false });
    await f.pod.writer.remove?.(f.itemSlug);
    await f.storeCopy(rules["unverified-baseline"]);
    f.inbound.fetch = "fail";
    const calls = { ...f.platform.calls };
    for (let runs = 0; runs < 3; runs++) {
      const report = await f.run({ repairLinks: true });
      // Nothing can reach the provider without write-back, so the owner is told as usual.
      expect(report).toMatchObject({ pendingDeletes: 1, conflicts: 0, failed: 1 });
      expect(report.outbound).toEqual({ created: 0, updated: 0, deleted: 0 });
      const link = (await loaded(f.pod)).byPodUrl(f.url) as SyncLink;
      expect(link).toMatchObject({ remoteId: "remote-1", needsInbound: true, pendingDelete: true });
      expect(link.deleteHeldRuns).toBeUndefined();
      expect(link.conflict).toBeUndefined();
      expect(f.platform.calls).toEqual(calls);
    }
    expect(f.platform.items.get("remote-1")?.deleted).toBeUndefined();
  });

  it.each([
    "a tombstone",
    "a conflict-only record without a provider identity",
  ] as const)("does not hold creates for %s that carries the verification mark", async (kind) => {
    // Neither is ever fetched by identity, so neither may hold creates run after run.
    const f = await synced({ propagateDeletes: true });
    await f.pod.writer.remove?.(f.itemSlug);
    const record: SyncLink =
      kind === "a tombstone"
        ? { ...f.stored, status: "trashed", deletedAt: new Date().toISOString() }
        : {
            podUrl: f.url,
            conflict: { snapshotUrl: snapshotUrl(f.pod), remoteVersion: "v", resolution: "manual" },
          };
    await storeDocument(f.pod, f.slug, [{ ...record, needsInbound: true }]);
    await f.pod.put("account/items/new.ttl", "two");
    f.inbound.fetch = "fail";
    const report = await f.run();
    expect(report.outbound).toEqual({ created: 1, updated: 0, deleted: 0 });
    expect(report.deferred).toBe(0);
  });

  it.each([
    "deleted",
    "deleted-stale-version",
    "renamed",
  ] as const)("still hands a cleared-baseline link whose pod resource was %s to the owner when its fetch works", async (vanished) => {
    const f = await vanishedRepaired("cleared-baseline", vanished);
    const calls = { ...f.platform.calls };
    for (let runs = 0; runs < 4; runs++) {
      const report = await f.run(runs === 0 ? { repairLinks: true } : {});
      expect(report.conflicts).toBe(1);
      expect(report.outbound.deleted).toBe(0);
      expect(f.platform.calls.delete).toBe(calls.delete);
      const link = await f.stored();
      expect(link).toMatchObject({ pendingDelete: true, conflict: { resolution: "manual" } });
      expect(link.needsInbound).toBeUndefined();
      expect(f.pod.documents.has(link.conflict?.snapshotUrl as string)).toBe(true);
      expect(f.item()).toMatchObject({ name: "one" });
      expect(f.item()?.deleted).toBeUndefined();
    }
    // A renamed resource is not recognised without a baseline: it is created as a new item.
    expect(f.platform.items.size).toBe(vanished === "renamed" ? 2 : 1);
  });

  it("keeps a trash copy when the provider deleted the item of a cleared baseline", async () => {
    const f = await synced();
    await f.pod.put(f.itemSlug, "edited");
    f.platform.remove("remote-1");
    await f.storeCopy({ remoteVersion: "other", lastSyncedHash: "other" });
    const report = await f.run({ repairLinks: true });
    expect(report.linkRepair?.repaired).toMatchObject([{ rule: "cleared-baseline" }]);
    // As for any link: a provider deletion moves the pod resource to the owner's trash.
    const link = (await loaded(f.pod)).byPodUrl(f.url) as SyncLink;
    expect(link.status).toBe("trashed");
    const trash = f.pod.documents.get(link.trashUrl as string);
    expect(fakeSyncName({ url: f.url, dataset: trash?.dataset as Store })).toBe("edited");
    expect(f.platform.calls.apply).toBe(0);
  });
  it("keeps an interrupted repair's progress on the error the run fails with", async () => {
    for (const abort of [false, true]) {
      const f = await synced();
      await f.storeCopy({ remoteVersion: "other", lastSyncedHash: "other" });
      const controller = new AbortController();
      const reason = new Error("Stopped by the host.");
      const write = f.pod.writer.write;
      let linkWrites = 0;
      // The first link document is stored; the second write fails (or the host aborts).
      f.pod.writer.write = async (doc, conditions) => {
        if (!doc.slug.includes("/links/")) return write(doc, conditions);
        if (++linkWrites === 1) return write(doc, conditions);
        if (abort) controller.abort(reason);
        throw new ResourceWriteError(f.pod.writer.resolve(doc.slug), 503);
      };
      const failure = await f
        .run({ repairLinks: true, signal: controller.signal })
        .catch((error: unknown) => error);
      f.pod.writer.write = write;
      if (abort) expect(failure).toBe(reason);
      else expect(failure).toMatchObject({ status: 503 });
      expect(interruptedLinkRepair(failure)).toMatchObject({
        report: { repaired: [{ podUrl: f.url, rule: "cleared-baseline" }] },
        written: [f.slug],
        unwritten: [f.slug.replace(".ttl", "-1.ttl")],
      });
      // Running it again finishes the repair.
      expect((await f.run({ repairLinks: true })).linkRepair?.repaired).toHaveLength(1);
      expect((await loaded(f.pod)).size).toBe(1);
    }
  });
});
