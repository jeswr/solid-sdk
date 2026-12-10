// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
import type { DatasetCore } from "@rdfjs/types";
import { DataFactory, Store } from "n3";
import { ResourceWriteError } from "../../pod/resource.js";
import { IntegrationSyncError } from "../errors.js";
import { datasetBytes, sha256 } from "./hash.js";
import type { SyncLink, SyncPodWriter, SyncSkip, SyncSkipReason } from "./types.js";
import {
  LINK_MANIFEST_PREDICATES,
  LINK_RECORD_PREDICATES,
  LINK_SHARD_PREDICATES,
  LinkManifest,
  LinkRecord,
  LinkShardHeader,
  PendingItemRecord,
  SYNC,
} from "./vocab.js";

/** Base shards per connection; records are placed by HMAC-SHA-256(salt, podUrl). */
export const LINK_SHARDS = 64;
/** Records per link document; a full base shard spills into overflow documents. */
export const MAX_LINKS_PER_SHARD = 128;
/** Hard per-connection link cap. Beyond it items are skipped and reported, never thrown. */
export const MAX_SYNC_LINKS = 50_000;
/** Base plus overflow documents a connection may hold. */
export const MAX_LINK_DOCUMENTS = LINK_SHARDS + Math.ceil(MAX_SYNC_LINKS / MAX_LINKS_PER_SHARD);
/** Pending (failed, deferred, unlinked) items the manifest retains. */
export const MAX_PENDING_ITEMS = 2_048;
/** Trashed / pod-deleted tombstones are garbage-collected this long after deletion. */
export const TOMBSTONE_RETENTION_MS = 30 * 86_400_000;

const SKIP_REASONS: ReadonlySet<SyncSkipReason> = new Set<SyncSkipReason>([
  "mapping-failed",
  "hash-failed",
  "read-failed",
  "write-failed",
  "remote-failed",
  "weak-etag",
  "unsupported-resource",
  "unlinked-import",
  "duplicate-identity",
  "link-cap",
  "deferred",
]);

/** A resource without a strong validator; fails only the item that carries it. */
export class WeakEtagError extends Error {
  constructor() {
    super("Sync requires a strong ETag.");
    this.name = "WeakEtagError";
  }
}
/**
 * The manifest (and with it the shard salt) is missing while link documents exist. A fresh salt
 * would place every existing record in the wrong shard, so the run stops instead. Recovery:
 * restore `<account>/links/manifest.ttl` from a backup, or delete the whole `<account>/links/`
 * container so the next run re-adopts items from a full inbound pass.
 */
export class LinkManifestLostError extends Error {
  constructor() {
    super("Sync link manifest is missing while link documents exist.");
    this.name = "LinkManifestLostError";
  }
}
/** The provider identity is already linked to another pod resource. */
export class DuplicateSyncIdentityError extends Error {
  constructor() {
    super("Duplicate remote sync identity.");
    this.name = "DuplicateSyncIdentityError";
  }
}
/** The connection's hard link cap is reached. */
export class LinkCapError extends Error {
  constructor() {
    super("Sync link cap reached.");
    this.name = "LinkCapError";
  }
}

/** Why `repair()` could choose the surviving copy of a pod URL stored in two documents. */
export type LinkRepairRule =
  /** Every copy is the same record: the earliest document of the chain keeps it. */
  | "identical"
  /** One copy is a deletion tombstone and the others are plain live records: it is kept. */
  | "tombstone"
  /**
   * Plain live records of one provider identity that all carry the same `lastSyncedHash` and
   * differ only in other fields (provider version, pod validator). Whichever copy is newer,
   * the baseline they share is the last one written, so the earliest document's copy is
   * kept whole and marked `needsInbound`: the next run fetches the item before it sends
   * anything outbound for it.
   */
  | "unverified-baseline"
  /**
   * Plain live records of one provider identity whose `lastSyncedHash` differ (or are
   * absent). Records carry no order, so no copy's baseline can be trusted: comparing the
   * provider against a stale one would let the next run overwrite the newer side without a
   * conflict. The earliest document's copy is kept WITHOUT `lastSyncedHash` and `podEtag`,
   * marked `needsInbound`. With no baseline the runner treats both sides as unknown: equal
   * content becomes the baseline, and anything else is a conflict under the connection's
   * policy, with a snapshot, before either side is written. Until a run has fetched the
   * item, the runner sends nothing to the provider for the link (no update, move or delete).
   */
  | "cleared-baseline";
/** Why `repair()` left a pod URL stored in two documents. */
export type LinkRepairRefusal =
  /** The copies name different provider identities, or differ without naming one. */
  | "identity"
  /** A live copy carries a create intent, conflict, move marker, or pending or held delete. */
  | "state"
  /** Two deletion tombstones differ. */
  | "tombstones";
/** One stored copy of a link: the link document's slug and the record as stored there. */
export interface LinkRepairCopy {
  readonly document: string;
  readonly link: SyncLink;
}
export interface LinkRepairEntry {
  readonly podUrl: string;
  readonly rule: LinkRepairRule;
  /** The surviving record as stored after the repair, and the document that holds it. */
  readonly kept: LinkRepairCopy;
  readonly dropped: readonly LinkRepairCopy[];
}
export interface LinkRepairRefused {
  readonly podUrl: string;
  readonly reason: LinkRepairRefusal;
  /** Every stored copy, in chain order. Nothing was changed for this URL. */
  readonly copies: readonly LinkRepairCopy[];
}
/** Owner-only link data: show it to the owner, never log it or send it to a provider. */
export interface LinkRepairReport {
  /** true when nothing was written and `repaired` lists what a repair would do. */
  readonly dryRun: boolean;
  readonly repaired: readonly LinkRepairEntry[];
  readonly refused: readonly LinkRepairRefused[];
}
export interface LinkRepairOptions {
  /**
   * Diagnose only: read the manifest and every link document and report. Nothing is written
   * and `ensureOwnerOnly` is not called, so no ACL resource is created either.
   */
  readonly dryRun?: boolean;
}
/**
 * `ports.repairLinks` left pod URLs stored twice; `report.refused` lists every copy. The
 * report is owner-only link data, so the property is not enumerable: `JSON.stringify(error)`
 * and a logger that walks an error's own properties do not see its pod URLs and remote ids.
 */
export class LinkRepairRefusedError extends Error {
  declare readonly report: LinkRepairReport;
  constructor(report: LinkRepairReport) {
    super("Sync links need a manual repair.");
    this.name = "LinkRepairRefusedError";
    Object.defineProperty(this, "report", { value: report });
  }
}
/** How far a repair got before one of its writes failed. Owner-only link data, like the report. */
export interface LinkRepairInterruption {
  /** What the repair set out to do, as a dry run reports it (`dryRun` is false). */
  readonly report: LinkRepairReport;
  /** Link documents (slugs) rewritten before the failure, in write order. */
  readonly written: readonly string[];
  /**
   * Link documents not rewritten, in write order. The first is the one whose write failed:
   * a failure after the request left may still have stored it. Running the repair again,
   * or a dry run, shows what is left.
   */
  readonly unwritten: readonly string[];
}
const interruptions = new WeakMap<object, LinkRepairInterruption>();
/**
 * What a repair had already written when `error` stopped it, or undefined for any other
 * error. `repair()` rethrows the failed write's own error unchanged (a host still sees a
 * `ResourceWriteError` and its status) and keeps the progress beside it, not on it.
 */
export function interruptedLinkRepair(error: unknown): LinkRepairInterruption | undefined {
  return typeof error === "object" && error !== null ? interruptions.get(error) : undefined;
}
/** @internal Keep a repair's progress retrievable from the error a caller rethrows in place of `from`. */
export function carryLinkRepairInterruption(from: unknown, to: unknown): void {
  const interruption = interruptedLinkRepair(from);
  if (interruption && typeof to === "object" && to !== null) interruptions.set(to, interruption);
}
/**
 * State a live record carries beyond its baseline; dropping it would lose a decision. Each
 * field is read as the runner writes it: `pendingDelete` rests at `false` after every outbound
 * push and only `true` holds a delete, while the runner reads any stored `deleteHeldRuns`,
 * zero included, as a held delete. A conflict counts whatever its resolution: the record
 * names its snapshot and the connection's health reports it.
 */
function carriesState(link: SyncLink): boolean {
  return (
    link.pendingDelete === true ||
    [
      link.pendingCreate,
      link.conflict,
      link.movedFrom,
      link.deleteHeldRuns,
      link.trashUrl,
      link.deletedAt,
    ].some((value) => value !== undefined)
  );
}
/**
 * Choose the surviving copy of one pod URL, or refuse. A pure function of the stored copies
 * in chain order: it never combines fields of two copies (it may clear the kept copy's
 * baseline fields) and never moves a record to another document, so a document can only ever
 * contribute a record it already stores for this URL.
 */
function reconcile(
  copies: readonly LinkRepairCopy[],
): { rule: LinkRepairRule; kept: LinkRepairCopy } | { reason: LinkRepairRefusal } {
  // Callers pass two or more copies.
  const first = copies[0] as LinkRepairCopy;
  if (copies.every((copy) => fingerprint(copy.link) === fingerprint(first.link)))
    return { rule: "identical", kept: first };
  // Choosing between provider identities would re-point the pod resource: never automatic.
  if (!first.link.remoteId || copies.some((copy) => copy.link.remoteId !== first.link.remoteId))
    return { reason: "identity" };
  if (copies.some((copy) => !copy.link.status && carriesState(copy.link)))
    return { reason: "state" };
  const tombstones = copies.filter((copy) => copy.link.status);
  const tombstone = tombstones[0];
  if (tombstone) {
    // Tombstones are durable (the runner never revives one), so a live copy is the stale one
    // and keeping the tombstone never resurrects a deleted item. It is not free of effect: a
    // kept `remote-deleted` tombstone makes the next run finish that deletion (the pod
    // resource moves to the trash), exactly as the same record stored once would.
    if (tombstones.some((copy) => fingerprint(copy.link) !== fingerprint(tombstone.link)))
      return { reason: "tombstones" };
    return { rule: "tombstone", kept: tombstone };
  }
  const baseline = first.link.lastSyncedHash;
  if (baseline !== undefined && copies.every((copy) => copy.link.lastSyncedHash === baseline))
    return {
      rule: "unverified-baseline",
      kept: { document: first.document, link: { ...first.link, needsInbound: true } },
    };
  // `needsInbound` alone would not protect a stale baseline: the inbound pass clears the mark
  // when the provider's content hashes to the kept baseline, without reading the pod. So no
  // baseline is kept. `podEtag` goes with it, so the outbound pass cannot skip the resource
  // as unchanged after a conflict the pod side won.
  return {
    rule: "cleared-baseline",
    kept: {
      document: first.document,
      link: { ...first.link, lastSyncedHash: undefined, podEtag: undefined, needsInbound: true },
    },
  };
}

function fingerprint(link: SyncLink | undefined): string | undefined {
  if (!link) return undefined;
  const sort = (value: unknown): unknown =>
    value && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([, v]) => v !== undefined)
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([k, v]) => [k, sort(v)]),
        )
      : value;
  return JSON.stringify(sort(link));
}

export function strongEtag(value: string | null | undefined): string {
  if (!value || !/^"[^"\r\n]+"$/.test(value) || value.length > 1024) throw new WeakEtagError();
  return value;
}
export function accountKey(value: string): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value))
    throw new Error("Invalid sync account key.");
  return value;
}
export function checkedText(value: unknown): string {
  if (
    typeof value !== "string" ||
    !value ||
    value.length > 2048 ||
    [...value].some((c) => c.charCodeAt(0) < 32)
  )
    throw new Error("Invalid sync record text.");
  return value;
}
function checkCount(value: number | undefined): void {
  if (value !== undefined && (!Number.isSafeInteger(value) || value < 0 || value > 1_000))
    throw new Error("Invalid sync counter.");
}
/** Reject malformed records rather than turning them into apparently new items. */
function validate(link: SyncLink): void {
  checkedText(link.podUrl);
  for (const value of [link.remoteId, link.remoteVersion, link.lastSyncedHash, link.trashUrl])
    if (value !== undefined) checkedText(value);
  if (link.movedFrom !== undefined) checkedText(link.movedFrom);
  if ((link.remoteId === undefined) !== (link.remoteVersion === undefined))
    throw new Error("Incomplete remote sync identity.");
  if (link.podEtag !== undefined) strongEtag(link.podEtag);
  if (link.pendingCreate) {
    checkedText(link.pendingCreate.key);
    checkedText(link.pendingCreate.hash);
    strongEtag(link.pendingCreate.podEtag);
    checkedText(link.pendingCreate.resourceUrl);
    checkCount(link.pendingCreate.attempts);
  }
  checkCount(link.deleteHeldRuns);
  if (link.conflict) {
    checkedText(link.conflict.snapshotUrl);
    checkedText(link.conflict.remoteVersion);
    if (link.conflict.remoteId !== undefined) checkedText(link.conflict.remoteId);
    if (!["manual", "pod", "remote"].includes(link.conflict.resolution))
      throw new Error("Invalid conflict resolution.");
  }
  // A duplicate identity is kept as a conflict-only record (item resolved by the owner).
  if (!link.remoteId && !link.pendingCreate && link.conflict?.resolution !== "manual")
    throw new Error("Link has no remote identity or intent.");
  if (
    link.status !== undefined &&
    !["remote-deleted", "trashed", "pod-deleted"].includes(link.status)
  )
    throw new Error("Invalid sync link status.");
  if (link.deletedAt !== undefined && !Number.isFinite(Date.parse(link.deletedAt)))
    throw new Error("Invalid sync deletion time.");
  if (link.pendingDelete !== undefined && typeof link.pendingDelete !== "boolean")
    throw new Error("Invalid delete intent.");
  if (link.needsInbound !== undefined && typeof link.needsInbound !== "boolean")
    throw new Error("Invalid inbound verification flag.");
  if (JSON.stringify(link).length > 16_384) throw new Error("Sync link byte cap exceeded.");
}
/** @internal Memoise in a cache that is emptied, not grown, once it holds more than `max` entries. */
export function rememberBounded<V>(
  cache: Map<string, V>,
  key: string,
  value: V,
  max = 4 * MAX_SYNC_LINKS,
): void {
  if (cache.size > max) cache.clear();
  cache.set(key, value);
}
function hexBytes(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++)
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

export interface LinkStoreOptions {
  /** Lower the hard per-connection link cap (tests, constrained hosts). */
  readonly maxLinks?: number;
}
interface StoredDoc {
  readonly etag?: string;
  readonly records: Map<string, SyncLink>;
  readonly overflowCount: number;
}

/**
 * Sharded owner-only link store. A random per-connection salt in the owner-only manifest keys
 * HMAC-SHA-256 placement, so a remote party cannot grind ids into one shard; a full shard
 * spills into overflow documents up to the hard link cap. A 412 re-reads the document and
 * reapplies only this record; a concurrent change of this same record fails closed. Hosts
 * still serialize runs across processes, as for imports.
 *
 * Every shard, manifest and ACL mutation goes through `writer`. `runTwoWaySync` passes its
 * session-guarded port, so a private connector's link writes are destination-verified,
 * confirmed and stop after a refusal like any other import write. A raw host writer is only
 * appropriate for read-only inspection (tests, health tooling).
 */
export function createLinkStore(
  writer: SyncPodWriter,
  account: string,
  adapterId = "sync",
  options: LinkStoreOptions = {},
) {
  const maxLinks = options.maxLinks ?? MAX_SYNC_LINKS;
  if (!Number.isSafeInteger(maxLinks) || maxLinks < 1 || maxLinks > MAX_SYNC_LINKS)
    throw new RangeError("Invalid sync link cap.");
  const base = `${accountKey(account)}/links/`;
  const manifestSlug = `${base}manifest.ttl`;
  const manifestUrl = writer.resolve(manifestSlug);
  const manifestSubject = `${manifestUrl}#manifest`;
  const byPod = new Map<string, SyncLink>();
  const byRemote = new Map<string, SyncLink>();
  const byKey = new Map<string, SyncLink>();
  const docOf = new Map<string, string>();
  const docMembers = new Map<string, Set<string>>();
  const overflow: number[] = Array.from({ length: LINK_SHARDS }, () => 0);
  const shardCache = new Map<string, number>();
  const subjectCache = new Map<string, string>();
  let key: CryptoKey | undefined;
  let salt = "";
  let adoptedAt: Date | undefined;
  let pending: SyncSkip[] = [];
  let duplicates: SyncLink[] = [];
  let staleMoves: SyncLink[] = [];
  /** Known duplicate/stale records: indexed by pod URL only, never by remote identity. */
  const noIdentity = new Set<string>();
  let loaded = false;
  const docSlug = (shard: number, index: number) =>
    `${base}${shard.toString(16).padStart(2, "0")}${index ? `-${index}` : ""}.ttl`;
  const accountRoot = writer.resolve(`${account}/`);
  function ensureLoaded(): void {
    if (!loaded) throw new Error("Load sync links first.");
  }
  function localUrl(url: string): void {
    const parsed = new URL(checkedText(url));
    if (
      parsed.href !== url ||
      !url.startsWith(accountRoot) ||
      parsed.search ||
      parsed.hash ||
      url.endsWith("/")
    )
      throw new Error("Sync link URL escapes its account.");
  }
  function metadataUrl(url: string, tree: "trash" | "conflicts"): void {
    localUrl(url);
    if (
      !url.startsWith(`${accountRoot}${tree}/`) ||
      !/^[a-f0-9]{64}\.ttl$/.test(url.slice(`${accountRoot}${tree}/`.length))
    )
      throw new Error("Invalid sync metadata URL.");
  }
  function checkUrls(link: SyncLink): void {
    localUrl(link.podUrl);
    if (link.movedFrom) localUrl(link.movedFrom);
    if (link.trashUrl) metadataUrl(link.trashUrl, "trash");
    if (link.pendingCreate) metadataUrl(link.pendingCreate.resourceUrl, "conflicts");
    if (link.conflict) metadataUrl(link.conflict.snapshotUrl, "conflicts");
  }
  async function shardFor(url: string): Promise<number> {
    const cached = shardCache.get(url);
    if (cached !== undefined) return cached;
    // Only reached after load() imported the key (callers check ensureLoaded, or are load).
    const digest = await crypto.subtle.sign(
      "HMAC",
      key as CryptoKey,
      new TextEncoder().encode(url),
    );
    // The first four bytes of the 32-byte MAC, big-endian.
    const value = new DataView(digest).getUint32(0);
    rememberBounded(shardCache, url, value % LINK_SHARDS);
    return value % LINK_SHARDS;
  }
  async function subjectFor(slug: string, podUrl: string): Promise<string> {
    let digest = subjectCache.get(podUrl);
    if (!digest) {
      digest = await sha256(podUrl);
      rememberBounded(subjectCache, podUrl, digest);
    }
    return `${writer.resolve(slug)}#${digest}`;
  }
  function strictRdf(dataset: DatasetCore, allowed: (subject: string) => ReadonlySet<string>) {
    const seen = new Set<string>();
    const subjects = new Set<string>();
    for (const q of dataset) {
      const pair = JSON.stringify([q.subject.value, q.predicate.value]);
      if (
        q.subject.termType !== "NamedNode" ||
        q.graph.termType !== "DefaultGraph" ||
        !allowed(q.subject.value).has(q.predicate.value) ||
        seen.has(pair)
      )
        throw new Error("Unexpected sync link RDF.");
      seen.add(pair);
      subjects.add(q.subject.value);
    }
    return subjects;
  }
  /** `protect` false (a dry-run repair) reads without `ensureOwnerOnly`, which may write an ACL. */
  async function readDoc(shard: number, index: number, protect = true): Promise<StoredDoc> {
    const slug = docSlug(shard, index);
    if (protect) await writer.ensureOwnerOnly(slug);
    const stored = await writer.read(slug);
    const records = new Map<string, SyncLink>();
    if (!stored) return { records, overflowCount: 0 };
    const etag = strongEtag(stored.etag);
    datasetBytes(stored.dataset);
    if (
      stored.dataset.size >
      MAX_LINKS_PER_SHARD * LINK_RECORD_PREDICATES.size + LINK_SHARD_PREDICATES.size
    )
      throw new Error("Malformed or oversized sync shard.");
    const docUrl = writer.resolve(slug);
    const header = `${docUrl}#shard`;
    const subjects = strictRdf(stored.dataset, (subject) =>
      subject === header ? LINK_SHARD_PREDICATES : LINK_RECORD_PREDICATES,
    );
    let overflowCount = 0;
    if (subjects.has(header)) {
      const shardHeader = new LinkShardHeader(header, stored.dataset, DataFactory);
      const count = shardHeader.overflowCount;
      if (
        index !== 0 ||
        !shardHeader.types.has(SYNC.LinkShard) ||
        count === undefined ||
        !Number.isSafeInteger(count) ||
        count < 0 ||
        count > MAX_LINK_DOCUMENTS
      )
        throw new Error("Invalid sync shard header.");
      overflowCount = count;
    }
    for (const q of stored.dataset.match(null, DataFactory.namedNode(SYNC.podUrl), null)) {
      const record = new LinkRecord(q.subject.value, stored.dataset, DataFactory);
      // A host port's dataset may answer the two lookups inconsistently.
      const link = record.record;
      if (!link) throw new Error("Invalid sync record.");
      validate(link);
      checkUrls(link);
      if (!record.types.has(SYNC.Link)) throw new Error("Invalid sync record class.");
      if ((await shardFor(link.podUrl)) !== shard || records.has(link.podUrl))
        throw new Error("Misplaced sync record.");
      if (q.subject.value !== (await subjectFor(slug, link.podUrl)))
        throw new Error("Invalid sync record identity.");
      records.set(link.podUrl, link);
    }
    if (
      records.size + (subjects.has(header) ? 1 : 0) !== subjects.size ||
      records.size > MAX_LINKS_PER_SHARD
    )
      throw new Error("Unexpected sync link RDF.");
    return { etag, records, overflowCount };
  }
  async function writeDoc(
    shard: number,
    index: number,
    doc: StoredDoc,
    overflowCount: number,
  ): Promise<void> {
    const slug = docSlug(shard, index);
    const dataset = new Store();
    if (index === 0 && overflowCount > 0) {
      const header = new LinkShardHeader(`${writer.resolve(slug)}#shard`, dataset, DataFactory);
      header.types.add(SYNC.LinkShard);
      header.overflowCount = overflowCount;
    }
    for (const item of doc.records.values()) {
      const record = new LinkRecord(await subjectFor(slug, item.podUrl), dataset, DataFactory);
      record.types.add(SYNC.Link);
      record.record = item;
    }
    datasetBytes(dataset);
    await writer.write(
      { slug, dataset, category: "sync-links", forClass: SYNC.Link, skipRegistration: true },
      doc.etag ? { ifMatch: strongEtag(doc.etag) } : { ifNoneMatch: "*" },
    );
  }
  const retryable = (error: unknown) =>
    (error instanceof ResourceWriteError || error instanceof IntegrationSyncError) &&
    error.status === 412;
  function unindex(url: string): void {
    // index() calls this for every URL it takes, indexed before or not.
    const previous = byPod.get(url);
    if (!previous) return;
    if (previous.remoteId && byRemote.get(previous.remoteId)?.podUrl === url)
      byRemote.delete(previous.remoteId);
    if (previous.pendingCreate && byKey.get(previous.pendingCreate.key)?.podUrl === url)
      byKey.delete(previous.pendingCreate.key);
    byPod.delete(url);
    // byPod and docOf are set and cleared together; a missing entry is still a no-op here
    // (the lookup of an absent document yields no member set).
    docMembers.get(docOf.get(url) as string)?.delete(url);
    docOf.delete(url);
  }
  function index(link: SyncLink, slug: string, identity = true): void {
    // A URL sits in one member set. commit() has already checked that a record indexed
    // under another document is no longer stored there, so the record follows it here.
    unindex(link.podUrl);
    byPod.set(link.podUrl, link);
    docOf.set(link.podUrl, slug);
    let members = docMembers.get(slug);
    if (!members) {
      members = new Set();
      docMembers.set(slug, members);
    }
    members.add(link.podUrl);
    if (identity && link.remoteId) byRemote.set(link.remoteId, link);
    if (link.pendingCreate) byKey.set(link.pendingCreate.key, link);
  }
  function reindex(slug: string, records: ReadonlyMap<string, SyncLink>): void {
    for (const url of [...(docMembers.get(slug) ?? [])]) unindex(url);
    // A mover and the record it replaces may share one document: the mover owns the identity.
    const replaced = new Set<string>();
    for (const link of records.values()) if (link.movedFrom) replaced.add(link.movedFrom);
    for (const link of records.values())
      index(link, slug, !noIdentity.has(link.podUrl) && !replaced.has(link.podUrl));
  }
  /** Merged documents may carry concurrent records; reject identity clashes before writing. */
  function checkIdentities(
    slug: string,
    records: ReadonlyMap<string, SyncLink>,
    replacing?: string,
  ): void {
    const remoteIds = new Set<string>();
    for (const link of records.values()) {
      // The record a move replaces may sit in the same document as its mover.
      if (!link.remoteId || noIdentity.has(link.podUrl) || link.podUrl === replacing) continue;
      const existing = byRemote.get(link.remoteId);
      if (
        remoteIds.has(link.remoteId) ||
        (existing &&
          existing.podUrl !== link.podUrl &&
          existing.podUrl !== replacing &&
          docOf.get(existing.podUrl) !== slug)
      )
        throw new DuplicateSyncIdentityError();
      remoteIds.add(link.remoteId);
    }
  }
  /**
   * A pod URL belongs to one document of its chain: `load()` refuses a URL stored in two, and
   * so does a write that re-reads a document. A record this store indexes under another
   * document is followed here only when that document no longer stores it (another host
   * moved it); while both documents store it nothing is written.
   */
  async function checkOneDocument(
    slug: string,
    shard: number,
    records: ReadonlyMap<string, SyncLink>,
  ): Promise<void> {
    const owners = new Map<string, StoredDoc>();
    for (const url of records.keys()) {
      const owner = docOf.get(url);
      if (owner === undefined || owner === slug) continue;
      let stored = owners.get(owner);
      if (!stored) {
        stored = await readDoc(shard, docIndex(owner));
        owners.set(owner, stored);
      }
      if (stored.records.has(url)) throw new Error("Malformed or oversized sync links.");
    }
  }
  function docIndex(slug: string): number {
    const match = /(?:-(\d+))?\.ttl$/.exec(slug);
    return match?.[1] ? Number(match[1]) : 0;
  }
  /** First document in the shard's chain with room, growing the chain when all are full. */
  async function placeNew(shard: number): Promise<string> {
    // `overflow` has one entry per base shard and `shard` is always below LINK_SHARDS.
    const chain = overflow[shard] as number;
    for (let i = 0; i <= chain; i++) {
      const slug = docSlug(shard, i);
      if ((docMembers.get(slug)?.size ?? 0) < MAX_LINKS_PER_SHARD) return slug;
    }
    const documents = overflow.reduce((total, count) => total + count + 1, 0);
    if (documents >= MAX_LINK_DOCUMENTS) throw new LinkCapError();
    const next = chain + 1;
    // Record the longer chain in the base header FIRST: a crash then leaves an empty
    // (missing) overflow document, never an overflow record the loader cannot see.
    for (let attempt = 0; attempt < 4; attempt++) {
      const doc = await readDoc(shard, 0);
      if (doc.overflowCount >= next) break;
      try {
        await writeDoc(shard, 0, doc, next);
        break;
      } catch (error) {
        if (!retryable(error) || attempt === 3) throw error;
      }
    }
    overflow[shard] = next;
    return docSlug(shard, next);
  }
  async function readManifest(protect = true) {
    if (protect) await writer.ensureOwnerOnly(manifestSlug);
    const stored = await writer.read(manifestSlug);
    if (!stored) return undefined;
    const etag = strongEtag(stored.etag);
    datasetBytes(stored.dataset);
    const pendingPrefix = `${manifestUrl}#pending-`;
    const subjects = strictRdf(stored.dataset, () => LINK_MANIFEST_PREDICATES);
    const manifest = new LinkManifest(manifestSubject, stored.dataset, DataFactory);
    const storedSalt = manifest.salt;
    if (
      !manifest.types.has(SYNC.LinkManifest) ||
      !storedSalt ||
      !/^[a-f0-9]{64}$/.test(storedSalt) ||
      (manifest.adoptedAt && !Number.isFinite(manifest.adoptedAt.getTime()))
    )
      throw new Error("Invalid sync link manifest.");
    const items: SyncSkip[] = [];
    for (const subject of subjects) {
      if (subject === manifestSubject) continue;
      if (!subject.startsWith(pendingPrefix) || items.length >= MAX_PENDING_ITEMS)
        throw new Error("Invalid sync link manifest.");
      const record = new PendingItemRecord(subject, stored.dataset, DataFactory);
      const item = record.item;
      if (!item || !record.types.has(SYNC.PendingItem)) throw new Error("Invalid pending item.");
      checkPending(item);
      if (subject !== (await pendingSubject(item))) throw new Error("Invalid pending item.");
      items.push(item);
    }
    return { etag, salt: storedSalt, adoptedAt: manifest.adoptedAt, pending: items };
  }
  function checkPending(item: SyncSkip): void {
    if (!["inbound", "outbound"].includes(item.direction) || !SKIP_REASONS.has(item.reason))
      throw new Error("Invalid pending item.");
    if (item.remoteId !== undefined) checkedText(item.remoteId);
    if (item.podUrl !== undefined) localUrl(item.podUrl);
    if (item.direction === "inbound" ? !item.remoteId : !item.podUrl)
      throw new Error("Invalid pending item.");
  }
  const pendingSubject = async (item: SyncSkip) =>
    `${manifestUrl}#pending-${await sha256(
      JSON.stringify([item.direction, item.direction === "inbound" ? item.remoteId : item.podUrl]),
    )}`;
  async function writeManifest(
    etag: string | undefined,
    value: { salt: string; adoptedAt?: Date; pending: readonly SyncSkip[] },
  ): Promise<void> {
    const dataset = new Store();
    const manifest = new LinkManifest(manifestSubject, dataset, DataFactory);
    manifest.types.add(SYNC.LinkManifest);
    manifest.salt = value.salt;
    manifest.adoptedAt = value.adoptedAt;
    const seen = new Set<string>();
    for (const item of value.pending) {
      // Only retainable items persist (a sub-container URL is reported, not retained).
      try {
        checkPending(item);
      } catch {
        continue;
      }
      const subject = await pendingSubject(item);
      if (seen.has(subject)) continue;
      if (seen.size >= MAX_PENDING_ITEMS) break;
      seen.add(subject);
      const record = new PendingItemRecord(subject, dataset, DataFactory);
      record.types.add(SYNC.PendingItem);
      record.item = item;
    }
    datasetBytes(dataset);
    await writer.write(
      {
        slug: manifestSlug,
        dataset,
        category: "sync-links",
        forClass: SYNC.LinkManifest,
        skipRegistration: true,
      },
      etag ? { ifMatch: etag } : { ifNoneMatch: "*" },
    );
  }
  async function commit(
    url: string,
    slug: string,
    shard: number,
    expected: SyncLink | undefined,
    mutate: (records: Map<string, SyncLink>) => void,
    replacing?: string,
  ): Promise<void> {
    const indexInChain = docIndex(slug);
    for (let attempt = 0; attempt < 4; attempt++) {
      const doc = await readDoc(shard, indexInChain);
      if (fingerprint(doc.records.get(url)) !== fingerprint(expected))
        throw new IntegrationSyncError(adapterId, "The sync link changed concurrently.", {
          status: 412,
        });
      await checkOneDocument(slug, shard, doc.records);
      mutate(doc.records);
      if (doc.records.size > MAX_LINKS_PER_SHARD) throw new Error("Sync link shard is full.");
      // Validate the merged document BEFORE committing: a 412 may introduce a record
      // using the same remote identity as our previously uncommitted create.
      checkIdentities(slug, doc.records, replacing);
      try {
        await writeDoc(
          shard,
          indexInChain,
          doc,
          indexInChain === 0 ? Math.max(doc.overflowCount, overflow[shard] as number) : 0,
        );
        reindex(slug, doc.records);
        return;
      } catch (error) {
        if (!retryable(error) || attempt === 3) throw error;
      }
    }
  }
  /** Placement is keyed by the manifest's salt; a memoised shard belongs to one salt. */
  async function useSalt(value: string): Promise<void> {
    shardCache.clear();
    key = await crypto.subtle.importKey(
      "raw",
      hexBytes(value),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
  }
  /**
   * Explicit repair of a pod URL stored in two documents of one shard chain (two hosts whose
   * runs overlapped can store that with an ordinary delete and put). `load()` and every write
   * keep refusing that state; only this call resolves it, and only on a store that has not
   * loaded. It first reads the whole store exactly as `load()` does, with the same validation
   * and caps, so any other malformation still throws, before anything is written.
   *
   * Per URL, `reconcile` keeps one stored copy or refuses; a refused URL is left untouched
   * and reported with every copy. Each changed document is rewritten once, through the same
   * typed serialisation as any link write, conditional on the strong validator it was read
   * with: a concurrent writer fails the repair with a 412 instead of being overwritten, and
   * running it again converges. Documents are written in chain order, so the kept record
   * (marked `needsInbound`, its baseline cleared where the copies disagreed) is stored before
   * its other copies are dropped. A consistent store is
   * read and left alone. No document is created and no record changes document. A dry run
   * only reads: it writes no document and does not call `ensureOwnerOnly`. When a write
   * fails, its error is rethrown and `interruptedLinkRepair(error)` tells what was written.
   */
  async function repair(options: LinkRepairOptions = {}): Promise<LinkRepairReport> {
    // As `ports.repairLinks`: a truthy non-boolean must not be read as "not a dry run".
    if (options.dryRun !== undefined && typeof options.dryRun !== "boolean")
      throw new Error("Invalid link repair option.");
    if (loaded) throw new Error("Repair sync links before loading them.");
    const dryRun = options.dryRun === true;
    const repaired: LinkRepairEntry[] = [];
    const refused: LinkRepairRefused[] = [];
    // Without a manifest there is no salt to verify placement with: load() decides that case.
    const manifest = await readManifest(!dryRun);
    if (!manifest) return { dryRun, repaired, refused };
    await useSalt(manifest.salt);
    const writes: { shard: number; index: number; doc: StoredDoc; overflowCount: number }[] = [];
    let documents = 0;
    let total = 0;
    for (let shard = 0; shard < LINK_SHARDS; shard++) {
      const first = await readDoc(shard, 0, !dryRun);
      documents += first.overflowCount + 1;
      if (documents > MAX_LINK_DOCUMENTS) throw new Error("Malformed or oversized sync links.");
      const chain = [first];
      for (let i = 1; i <= first.overflowCount; i++) chain.push(await readDoc(shard, i, !dryRun));
      const stored = new Map<string, LinkRepairCopy[]>();
      const twice = new Set<string>();
      for (const [i, doc] of chain.entries())
        for (const link of doc.records.values()) {
          const copies = stored.get(link.podUrl);
          if (copies) {
            copies.push({ document: docSlug(shard, i), link });
            twice.add(link.podUrl);
            continue;
          }
          if (++total > MAX_SYNC_LINKS) throw new Error("Malformed or oversized sync links.");
          stored.set(link.podUrl, [{ document: docSlug(shard, i), link }]);
        }
      const changed = new Set<number>();
      // Sorted, so the report and the writes do not depend on a document's quad order.
      for (const podUrl of [...twice].sort()) {
        const copies = stored.get(podUrl) as LinkRepairCopy[];
        const decision = reconcile(copies);
        if ("reason" in decision) {
          refused.push({ podUrl, reason: decision.reason, copies });
          continue;
        }
        const { kept, rule } = decision;
        validate(kept.link);
        const dropped = copies.filter((copy) => copy.document !== kept.document);
        for (const copy of dropped) {
          (chain[docIndex(copy.document)] as StoredDoc).records.delete(podUrl);
          changed.add(docIndex(copy.document));
        }
        const holder = chain[docIndex(kept.document)] as StoredDoc;
        if (fingerprint(holder.records.get(podUrl)) !== fingerprint(kept.link)) {
          holder.records.set(podUrl, kept.link);
          changed.add(docIndex(kept.document));
        }
        repaired.push({ podUrl, rule, kept, dropped });
      }
      for (const index of [...changed].sort((a, b) => a - b))
        writes.push({
          shard,
          index,
          doc: chain[index] as StoredDoc,
          overflowCount: index === 0 ? first.overflowCount : 0,
        });
    }
    // Every chain has been read and validated: a malformed store threw before any write.
    const report = { dryRun, repaired, refused };
    if (dryRun) return report;
    for (const [done, write] of writes.entries())
      try {
        await writeDoc(write.shard, write.index, write.doc, write.overflowCount);
      } catch (error) {
        // The write's own error is rethrown; how far the repair got is kept beside it.
        const slugs = writes.map((item) => docSlug(item.shard, item.index));
        if (typeof error === "object" && error !== null)
          interruptions.set(error, {
            report,
            written: slugs.slice(0, done),
            unwritten: slugs.slice(done),
          });
        throw error;
      }
    return report;
  }
  async function put(link: SyncLink, opts: { replacing?: string } = {}): Promise<void> {
    ensureLoaded();
    validate(link);
    checkUrls(link);
    const expected = byPod.get(link.podUrl);
    const other = link.remoteId ? byRemote.get(link.remoteId) : undefined;
    if (other && other.podUrl !== link.podUrl && other.podUrl !== opts.replacing)
      throw new DuplicateSyncIdentityError();
    if (!expected && byPod.size >= maxLinks) throw new LinkCapError();
    const shard = await shardFor(link.podUrl);
    const slug = docOf.get(link.podUrl) ?? (await placeNew(shard));
    await commit(
      link.podUrl,
      slug,
      shard,
      expected,
      (records) => records.set(link.podUrl, link),
      opts.replacing,
    );
  }
  async function remove(url: string): Promise<void> {
    ensureLoaded();
    const expected = byPod.get(url);
    const slug = docOf.get(url);
    if (!expected || !slug) return;
    await commit(url, slug, await shardFor(url), expected, (records) => records.delete(url));
  }
  return {
    async load(): Promise<void> {
      if (loaded) return;
      let manifest = await readManifest();
      if (!manifest) {
        // Never re-salt existing shards: their records would silently land in wrong shards.
        const baseUrl = writer.resolve(base);
        for await (const entry of writer.list(base))
          if (
            entry.url.startsWith(baseUrl) &&
            /^[0-9a-f]{2}(?:-\d+)?\.ttl$/.test(entry.url.slice(baseUrl.length))
          )
            throw new LinkManifestLostError();
        const fresh = [...crypto.getRandomValues(new Uint8Array(32))]
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
        try {
          await writeManifest(undefined, { salt: fresh, pending: [] });
        } catch (error) {
          if (!retryable(error)) throw error;
        }
        manifest = await readManifest();
        if (!manifest) throw new Error("Invalid sync link manifest.");
      }
      salt = manifest.salt;
      adoptedAt = manifest.adoptedAt;
      pending = [...manifest.pending];
      await useSalt(salt);
      const all: { link: SyncLink; slug: string }[] = [];
      let documents = 0;
      for (let shard = 0; shard < LINK_SHARDS; shard++) {
        const first = await readDoc(shard, 0);
        overflow[shard] = first.overflowCount;
        documents += first.overflowCount + 1;
        if (documents > MAX_LINK_DOCUMENTS) throw new Error("Malformed or oversized sync links.");
        for (let i = 0; i <= first.overflowCount; i++) {
          const doc = i === 0 ? first : await readDoc(shard, i);
          for (const link of doc.records.values()) {
            if (all.length >= MAX_SYNC_LINKS || byPod.has(link.podUrl))
              throw new Error("Malformed or oversized sync links.");
            all.push({ link, slug: docSlug(shard, i) });
            byPod.set(link.podUrl, link);
          }
        }
      }
      byPod.clear();
      // Duplicate identities never wedge: an interrupted move keeps its mover, and any
      // other duplicate is handed to the runner to record as a manual conflict.
      const groups = new Map<string, { link: SyncLink; slug: string }[]>();
      for (const entry of all) {
        if (!entry.link.remoteId) continue;
        const group = groups.get(entry.link.remoteId) ?? [];
        group.push(entry);
        groups.set(entry.link.remoteId, group);
      }
      const losers = new Set<string>();
      for (const group of groups.values()) {
        if (group.length < 2) continue;
        group.sort((a, b) => (a.link.podUrl < b.link.podUrl ? -1 : 1));
        const mover = group.find(
          (entry) =>
            entry.link.movedFrom &&
            group.some((other) => other.link.podUrl === entry.link.movedFrom),
        );
        const winner = mover ?? group[0];
        for (const entry of group) {
          if (entry === winner) continue;
          losers.add(entry.link.podUrl);
          if (mover && entry.link.podUrl === mover.link.movedFrom) staleMoves.push(entry.link);
          else duplicates.push(entry.link);
        }
      }
      for (const url of losers) noIdentity.add(url);
      for (const entry of all) index(entry.link, entry.slug, !losers.has(entry.link.podUrl));
      loaded = true;
    },
    byPodUrl(url: string): SyncLink | undefined {
      ensureLoaded();
      return byPod.get(url);
    },
    byRemoteId(id: string): SyncLink | undefined {
      ensureLoaded();
      return byRemote.get(id);
    },
    /** The link holding a pending create with this idempotency key. */
    byCreateKey(value: string): SyncLink | undefined {
      ensureLoaded();
      return byKey.get(value);
    },
    all(): readonly SyncLink[] {
      ensureLoaded();
      return [...byPod.values()];
    },
    get size(): number {
      ensureLoaded();
      return byPod.size;
    },
    /** Base shard of a pod URL under this connection's salt (diagnostics and tests). */
    async shardOf(url: string): Promise<number> {
      ensureLoaded();
      return shardFor(url);
    },
    /** Document slug currently holding the record (diagnostics and tests). */
    documentOf(url: string): string | undefined {
      ensureLoaded();
      return docOf.get(url);
    },
    /** Records left by an interrupted move; the runner drops them. */
    staleMoves(): readonly SyncLink[] {
      ensureLoaded();
      return staleMoves;
    },
    /** Records duplicating another record's identity; the runner records manual conflicts. */
    duplicates(): readonly SyncLink[] {
      ensureLoaded();
      return duplicates;
    },
    /** Clear a recovery list once handled. */
    resolved(url: string): void {
      noIdentity.delete(url);
      staleMoves = staleMoves.filter((link) => link.podUrl !== url);
      duplicates = duplicates.filter((link) => link.podUrl !== url);
    },
    put,
    delete: remove,
    repair,
    /**
     * Re-point a link to a moved pod resource: write the mover first (an interrupted move is
     * recovered on load), then drop the old record, then clear the move marker.
     */
    async move(oldUrl: string, link: SyncLink): Promise<void> {
      ensureLoaded();
      const old = byPod.get(oldUrl);
      if (!old?.remoteId || old.remoteId !== link.remoteId || oldUrl === link.podUrl)
        throw new Error("Invalid sync link move.");
      await put({ ...link, movedFrom: oldUrl }, { replacing: oldUrl });
      await remove(oldUrl);
      await put({ ...link, movedFrom: undefined });
    },
    /** The first two-way run sets this after a full inbound pass (adoption migration). */
    get adoptedAt(): Date | undefined {
      ensureLoaded();
      return adoptedAt;
    },
    /** Items retained by the manifest from previous runs. */
    pending(): readonly SyncSkip[] {
      ensureLoaded();
      return pending;
    },
    async saveManifest(update: { adoptedAt?: Date; pending: readonly SyncSkip[] }): Promise<void> {
      ensureLoaded();
      for (let attempt = 0; attempt < 4; attempt++) {
        const current = await readManifest();
        if (!current || current.salt !== salt)
          throw new IntegrationSyncError(adapterId, "The sync link manifest changed.", {
            status: 412,
          });
        const next = {
          salt,
          adoptedAt: update.adoptedAt ?? current.adoptedAt,
          pending: update.pending,
        };
        try {
          await writeManifest(current.etag, next);
          adoptedAt = next.adoptedAt;
          pending = [...update.pending].slice(0, MAX_PENDING_ITEMS);
          return;
        } catch (error) {
          if (!retryable(error) || attempt === 3) throw error;
        }
      }
    },
  };
}
export type LinkStore = ReturnType<typeof createLinkStore>;
