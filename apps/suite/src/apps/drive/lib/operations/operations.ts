// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
/**
 * Drive operations over a {@link DriveClient} (04-drive §4, §5.2–5.4): uploads
 * with conflict policies, new folder, rename, move, make a copy, the
 * app-managed trash and the recent scan. Batch operations never throw mid-way;
 * they return `{ done, failed }` so the UI can report partial results.
 */

import { fetchRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { type PodDocument, parseDocument } from "@jeswr/solid-docs/document";
import { docContainerUrls, isDirectChild } from "@jeswr/solid-docs/layout";
import type { QueueingStorageClient } from "@jeswr/suite-sdk/offline";
import { Store } from "n3";
import { mapConcurrent } from "../../../../lib/parallel";
import { isStrongEtag } from "../../../../lib/strong-etag";
import { relocateDocument, writeRestoreSnapshot } from "../../../docs/editor/relocate";
import { DOCUMENT_BUDGET } from "../../../docs/lib/model/rdf-io";
import { discardVersion, ownsEmptyContainer } from "../client/cleanup";
import {
  type DeleteIntent,
  type DriveClient,
  DriveError,
  type DriveItem,
  DrivePartialFailureError,
  isBoardOriginal,
  isMissingItem,
  type MoveResult,
  nameOf,
  parentOf,
  policyArchiveOf,
  type TransferWatch,
} from "../client/client";
import {
  assertVersion,
  confirmationOptions,
  discoveryOptions,
  type ResourceAssertion,
  type ResourceIdentity,
  settleTogether,
  TransferLeaseExpired,
} from "../client/commit";
import { DriveDeletePendingError, rethrowPendingDeletion } from "../client/deletion";
import { containerData, containsGraph, relocate, sameGraph } from "../client/rdf";
import { isCheckedTag } from "../client/server-gaps";
import { DriveOperationInProgressError } from "../client/source-operations";
import { mayChange } from "../documents/rules";
import { guessContentType } from "../files";
import { isShortcut } from "../files/paths";
import { matchesWords, queryWords } from "../find/match";
import { folderGuard } from "../offline/guards";
import { isNetworkFailure } from "../offline/network";
import { keepBothName, normalizeUploadName } from "../upload";
import {
  addTrashRecord,
  emptyTrashIndex,
  removeTrashRecord,
  serializeTrashIndex,
  type TrashEntry,
  type TrashRecord,
  trashEntries,
  trashIndexFrom,
} from "./trash-index";

const LEASE_MS = 60_000;
const liveTransfers = new Set<string>();
const stoppedTransfers = new Map<string, number>();

function ownerIsLive(record: ReturnType<typeof transferRecord>): boolean {
  return (
    !!record.leaseOwner &&
    (liveTransfers.has(record.leaseOwner) ||
      (!stoppedTransfers.has(record.leaseOwner) &&
        (record.leaseUntil?.getTime() ?? 0) > Date.now()))
  );
}

function transferRecord(index: ReturnType<typeof emptyTrashIndex>, url: string) {
  return index.record(url);
}

/** Heartbeats may extend the lease and unrelated transfers can change the
 * index. Neither authorizes accepting a different intent for this slot. */
function transferIdentity(record: TrashRecord, status = record.status, lease?: Date): string {
  return JSON.stringify([
    [...record.types].sort(),
    record.originalLocation,
    record.trashedAt,
    record.trashedBy,
    record.title,
    record.format,
    record.size,
    status,
    lease,
    record.leaseOwner,
    record.pairedWith,
    record.restoredLocation,
    record.containerAcls,
    [...record.sourceVersions].sort(),
  ]);
}

// Even a renewal by the original transfer invalidates the version we are about to
// restore, purge or retire. Only a board's restore has a heartbeat of its own in this
// tab, and its renewals change nothing.
function recoveryIdentity(record: TrashRecord, status = record.status): string {
  const own = !!record.leaseOwner && liveTransfers.has(record.leaseOwner);
  return transferIdentity(record, status, own ? undefined : record.leaseUntil);
}

function requireRecoveryIdentity(record: TrashRecord, expected: string | undefined): void {
  if (recoveryIdentity(record) !== expected)
    throw new DriveError("invalid-trash-record", 409, record.value);
}

async function checkRecoveryIndex(
  client: DriveClient,
  driveRoot: string,
  url: string,
  expected: string | undefined,
) {
  const current = await client.readRdf(indexUrlOf(driveRoot));
  const index = current ? trashIndexFrom(current.dataset) : emptyTrashIndex();
  requireRecoveryIdentity(index.record(url), expected);
  if (!isStrongEtag(current?.etag))
    throw new DriveError("missing-validator", 409, indexUrlOf(driveRoot));
  return { ...current, etag: current.etag };
}

export interface BatchResult<T> {
  readonly done: T[];
  readonly failed: { url: string; error: unknown }[];
  /** Index access failed; completed side effects may need reconciliation. */
  readonly warnings?: TrashIndexWarning[];
}

export class TrashIndexWarning extends Error {
  readonly kind = "trash-index-persistence";
  constructor(
    readonly url: string,
    override readonly cause: unknown,
  ) {
    super("Drive couldn't save its list of what's in Trash. Open Trash to see what's there now.");
    this.name = "TrashIndexWarning";
  }
}

export class TrashMovingError extends Error {
  readonly kind = "trash-moving";
  constructor() {
    super(
      "This item is still moving to Trash. Wait until the move completes before restoring or deleting it.",
    );
    this.name = "TrashMovingError";
  }
}

export class TrashTraversalChangedError extends Error {
  constructor(cause: unknown) {
    super("The folder changed during deletion. Refresh Trash and confirm deletion again.", {
      cause,
    });
    this.name = "TrashTraversalChangedError";
  }
}

export class BoardFilesKeptError extends DriveError {
  constructor(url: string, undatedBoard?: string) {
    super("conflict", 412, url);
    this.message = undatedBoard
      ? `Couldn't confirm when “${undatedBoard}” went to Trash. The board stays in Trash.`
      : `Couldn't confirm “${nameOf(url)}”. The board stays in Trash.`;
  }
}

export class TrashRestorePartialError extends Error {
  readonly kind = "trash-restore-partial";
  constructor(readonly remaining: readonly { url: string; error: unknown }[]) {
    const occupied = remaining.filter(
      ({ error }) => error instanceof DriveError && error.kind === "conflict",
    ).length;
    super(
      occupied === remaining.length
        ? `${occupied} items could not be restored because their location is in use`
        : `${remaining.length} items could not be restored. Their recovery copies remain in Trash.`,
    );
    this.name = "TrashRestorePartialError";
  }
}

export type ConflictChoice = "keep-both" | "replace" | "skip";

/** The URL of a child called `name` in `folderUrl`. */
export function childUrl(folderUrl: string, name: string, folder = false): string {
  return `${folderUrl}${encodeURIComponent(name)}${folder ? "/" : ""}`;
}

/** Names that Drive never lists (`.trash/`, `.acl`, `.meta`, …). */
export function isHidden(item: Pick<DriveItem, "name">): boolean {
  return item.name.startsWith(".") || /\.(acl|acr)$/i.test(item.name);
}

export function contentTypeFor(name: string, declared?: string): string {
  if (declared && declared !== "application/octet-stream") return declared;
  return guessContentType(name) ?? "application/octet-stream";
}

/**
 * Upload one file. `"fail"` reports a conflict as {@link DriveError} `conflict`
 * so the UI can ask; `"replace"` requires the target observed before that decision
 * for this attempt. Callers must obtain a new decision before retrying a replacement;
 * `"keep-both"` saves as `name (n).ext` with the first free n.
 */
export async function uploadFile(
  client: DriveClient,
  folderUrl: string,
  file: Blob,
  rawName: string,
  policy: "fail" | ConflictChoice = "fail",
  approvedTarget?: Pick<DriveItem, "url" | "etag" | "verifyHeaders">,
  /** A caller-validated type (including neutralised application/octet-stream). */
  contentTypeOverride?: string,
): Promise<DriveItem | undefined> {
  const name = normalizeUploadName(rawName);
  const contentType = contentTypeOverride ?? contentTypeFor(name, file.type);
  const done = (url: string): DriveItem => ({
    url,
    name: nameOf(url),
    kind: "file",
    contentType,
    size: file.size,
    modified: new Date(),
  });
  if (policy === "skip") return undefined;
  const url = childUrl(folderUrl, name);
  if (policy === "replace") {
    // Bind this attempt to the confirmed body validator. ETags do not identify
    // resources or their access; the queue must renew the decision on Retry.
    if (
      approvedTarget?.url !== url ||
      !approvedTarget.etag ||
      !/^"[\x21\x23-\x7e\x80-\xff]*"$/.test(approvedTarget.etag)
    )
      throw new DriveError("conflict", 412, url);
    await client.write(
      url,
      file,
      { contentType, ...confirmationOptions(approvedTarget) },
      { kind: "protect-ancestors" },
    );
    return done(url);
  }
  if (policy === "fail") {
    await client.write(url, file, { contentType, ifNoneMatch: "*" }, { kind: "protect-ancestors" });
    return done(url);
  }
  const taken = (await client.list(folderUrl)).map((item) => item.name);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = childUrl(folderUrl, keepBothName(name, taken));
    try {
      await client.write(
        candidate,
        file,
        { contentType, ifNoneMatch: "*" },
        { kind: "protect-ancestors" },
      );
      return done(candidate);
    } catch (error) {
      if (!(error instanceof DriveError && error.kind === "conflict")) throw error;
      taken.push(nameOf(candidate));
    }
  }
  throw new DriveError("conflict", 412, url);
}

export async function createFolder(
  client: DriveClient,
  parentUrl: string,
  rawName: string,
  /** Offline, queue the create; replay runs this same inherit-verified create (sst-8xm.74.1). */
  outbox?: { storage: QueueingStorageClient; onQueued: () => void },
): Promise<string> {
  const name = normalizeUploadName(rawName, "folder");
  const url = childUrl(parentUrl, name, true);
  if (!outbox || navigator.onLine !== false) {
    try {
      await client.createFolder(url, { kind: "inherit-verified" });
      return url;
    } catch (error) {
      // Only a request that never got an HTTP answer may be queued.
      if (!outbox || !isNetworkFailure(error)) throw error;
    }
  }
  // A named container create is create-only (If-None-Match: * on Solid).
  const result = await outbox.storage.create(parentUrl, null, {
    name,
    kind: "container",
    offline: "queue",
    guard: folderGuard,
  });
  if (result.queued) outbox.onQueued();
  return result.url;
}

/** Whether a rename changes the extension chain (04-drive §2.9 prompt). */
export function extensionChange(
  oldName: string,
  newName: string,
): { from: string; to: string } | undefined {
  const ext = (name: string) => {
    const dot = name.lastIndexOf(".");
    return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  };
  const from = ext(oldName);
  const to = ext(newName);
  return from !== to ? { from, to } : undefined;
}

export function validateName(name: string): string | undefined {
  const trimmed = name.trim();
  if (!trimmed) return "Enter a name";
  if (trimmed.includes("/")) return "Names can't contain /";
  if ([...trimmed].length > 180) return "Use 180 characters or fewer";
  if (trimmed === "." || trimmed === "..") return "Choose another name";
  return undefined;
}

export async function renameItem(
  client: DriveClient,
  item: Pick<DriveItem, "url" | "kind" | "name" | "etag" | "verifyHeaders">,
  newName: string,
  /** Told what the rename left behind, so that it can be undone. */
  onMoved?: (identity: MoveResult) => void,
): Promise<string> {
  const parent = parentOf(item.url);
  if (!parent || newName.trim() === item.name) return item.url;
  const name = normalizeUploadName(newName, item.kind === "folder" ? "folder" : "file");
  const identity = await client.move(
    item.url,
    childUrl(parent, name, item.kind === "folder"),
    {
      kind: "confirm-move",
    },
    confirmationOptions(item),
  );
  onMoved?.(identity);
  return identity.url;
}

/**
 * Whether moving `url` to `destination` failed only because something already has that name.
 * Servers answer 409 or 412; what tells it from a changed source is the address it is about.
 */
export function isNameTaken(error: unknown, destination: string): boolean {
  return error instanceof DriveError && error.kind === "conflict" && error.url === destination;
}

export async function moveItems(
  client: DriveClient,
  urls: readonly (string | Pick<DriveItem, "url" | "etag" | "verifyHeaders">)[],
  targetFolder: string,
  /** Give an item whose name is taken there a free one, such as `notes (1).txt`. */
  { keepBoth = false, signal }: { keepBoth?: boolean; signal?: AbortSignal | undefined } = {},
): Promise<BatchResult<{ from: string; to: string; identity: MoveResult }>> {
  const result: BatchResult<{ from: string; to: string; identity: MoveResult }> = {
    done: [],
    failed: [],
  };
  for (const selected of urls) {
    const url = typeof selected === "string" ? selected : selected.url;
    try {
      signal?.throwIfAborted();
      if (parentOf(url) === targetFolder) continue;
      if (url.endsWith("/") && targetFolder.startsWith(url)) {
        throw new DriveError("conflict", 409, targetFolder);
      }
      const name = keepBoth
        ? keepBothName(
            nameOf(url),
            (await client.list(targetFolder)).map((item) => item.name),
          )
        : nameOf(url);
      const to = childUrl(targetFolder, name, url.endsWith("/"));
      const confirmed = typeof selected === "string" ? undefined : confirmationOptions(selected);
      const identity = await client.move(
        url,
        to,
        { kind: "confirm-move" },
        signal && url.endsWith("/") ? { ...confirmed, watch: { signal } } : confirmed,
      );
      result.done.push({ from: url, to: identity.url, identity });
    } catch (error) {
      result.failed.push({ url, error });
    }
  }
  return result;
}

/**
 * Copy a file or folder. Beside its source it is `Copy of {name}`; in another folder it keeps
 * its name. Either gains `(n)` when the name is taken. The copy keeps its source's access.
 */
export async function copyItem(
  client: DriveClient,
  selected: string | Pick<DriveItem, "url" | "etag" | "verifyHeaders">,
  targetFolder?: string,
): Promise<string> {
  const url = typeof selected === "string" ? selected : selected.url;
  const parent = parentOf(url) as string;
  const folder = targetFolder ?? parent;
  if (url.endsWith("/") && folder.startsWith(url)) throw new DriveError("conflict", 409, folder);
  const taken = (await client.list(folder)).map((item) => item.name);
  const name = keepBothName(folder === parent ? `Copy of ${nameOf(url)}` : nameOf(url), taken);
  const to = childUrl(folder, name, url.endsWith("/"));
  await client.copy(
    url,
    to,
    { kind: "preserve-source" },
    typeof selected === "string" || selected.etag === undefined
      ? undefined
      : confirmationOptions(selected),
  );
  return to;
}

// ---------------------------------------------------------------- trash

export function trashFolderOf(driveRoot: string): string {
  return `${driveRoot}.trash/`;
}

function indexUrlOf(driveRoot: string): string {
  return `${trashFolderOf(driveRoot)}index.ttl`;
}

const indexUpdates = new Map<string, Promise<void>>();

/** A renewal can skip the write, or provide a final expiry check at the index PUT. */
type IndexChange = (index: ReturnType<typeof emptyTrashIndex>) => undefined | false;

/** Serialize this tab's bookkeeping across operations and live reconciliation.
 * Source reservations deliberately refuse duplicate user operations; independent
 * items sharing an index must wait for its read/modify/write instead. Conditional
 * writes still detect changes from other tabs and uncoordinated clients.
 */
async function updateIndex(
  client: DriveClient,
  driveRoot: string,
  change: IndexChange,
): Promise<void> {
  const url = indexUrlOf(driveRoot);
  const pending = (indexUpdates.get(url) ?? Promise.resolve()).then(() =>
    updateIndexUnlocked(client, url, change),
  );
  // A refused update must not poison later bookkeeping for this Drive.
  const settled = pending.catch(() => undefined);
  indexUpdates.set(url, settled);
  try {
    await pending;
  } finally {
    if (indexUpdates.get(url) === settled) indexUpdates.delete(url);
  }
}

/** Bind this bookkeeping mutation to one snapshot, including through refusal.
 * A conflict needs a fresh operation; retrying here would adopt another writer's
 * index identity even though the user's resource decision has already finished.
 */
async function updateIndexUnlocked(
  client: DriveClient,
  url: string,
  change: IndexChange,
): Promise<void> {
  const current = await client.readRdf(url);
  // The typed wrapper edits its dataset in place. Retain the actual version
  // read, since the same weak tag may also describe another tab's new record.
  const previous =
    current && isCheckedTag(current.etag) ? new Store([...current.dataset]) : undefined;
  const index = current ? trashIndexFrom(current.dataset) : emptyTrashIndex();
  if (change(index) === false) return;
  // An existing index without a validator cannot be replaced or treated as
  // an absent one. A concurrent removal must not resurrect all its records.
  if (current && !isStrongEtag(current.etag ?? null))
    throw new DriveError("missing-validator", 409, url);
  await client.write(
    url,
    await serializeTrashIndex(index),
    current?.etag
      ? {
          contentType: "text/turtle",
          ...confirmationOptions(current),
          ...(previous && { previousIndex: previous }),
        }
      : { contentType: "text/turtle", ifNoneMatch: "*" },
    { kind: "owner-only" },
  );
}

async function exists(client: DriveClient, url: string): Promise<boolean> {
  return client.stat(url).then(
    () => true,
    (error: unknown) => {
      if (error instanceof DriveError && error.kind === "not-found") return false;
      throw error;
    },
  );
}

/** Docs may reconcile a lost acknowledgement only after Drive's durable guard settles. */
async function recheckDeletionFailure(client: DriveClient, error: unknown): Promise<void> {
  const cause = error instanceof DrivePartialFailureError ? error.cause : error;
  if (cause instanceof DriveDeletePendingError) {
    const pending = await client.recheckDeletions?.();
    if (pending === undefined || pending.includes(cause.url)) throw error;
  } else rethrowPendingDeletion(cause);
}

/** One read budget across all selected folders, including their descendants.
 * A refused batch finishes before a caller starts recovery or releases its locks. */
async function collectFiles(
  client: DriveClient,
  roots: { url: string; files: string[] }[],
  mode: "versions" | "paths",
  signal?: AbortSignal,
  watch?: TransferWatch,
) {
  let level = roots;
  let done = 0;
  while (level.length) {
    const next = await mapConcurrent(level, async ({ url, files }) => {
      signal?.throwIfAborted();
      try {
        if (url.endsWith("/")) {
          const children = await client.list(url, signal ? { signal } : undefined);
          return children.map((child) => ({ url: child.url, files }));
        }
        if (mode === "paths") files.push(url);
        else {
          const { etag } = await client.stat(url);
          if (etag) files.push(JSON.stringify([url, etag]));
        }
      } catch (error) {
        // Moving a missing source reports its own per-item failure. A missing
        // Trash root, however, must not appear as an empty recovery folder.
        if (!isMissingItem(error) || (mode === "paths" && level === roots)) throw error;
      }
      watch?.onStage?.({ stage: "listing", done: ++done });
      return [];
    });
    level = next.flat();
  }
  signal?.throwIfAborted();
}

/** Presence alone cannot identify a survivor: its URL may have been reused. */
interface RecoveryComparison {
  readonly same: boolean;
  readonly comparedBody?: Blob;
  readonly etag: string | undefined;
  readonly survivorEtag: string | undefined;
  readonly verifyHeaders?: ResourceIdentity["verifyHeaders"];
  readonly survivorVerifyHeaders: ResourceIdentity["verifyHeaders"];
}
function sameRecoveryFile(
  client: DriveClient,
  from: string,
  to: string,
  options: { readonly requireIdentity: true },
): Promise<RecoveryComparison & { readonly survivorEtag: string }>;
function sameRecoveryFile(
  client: DriveClient,
  from: string,
  to: string,
  options: { readonly versions: ReadonlySet<string> },
): Promise<RecoveryComparison>;
async function sameRecoveryFile(
  client: DriveClient,
  from: string,
  to: string,
  options: { readonly versions?: ReadonlySet<string>; readonly requireIdentity?: true },
): Promise<RecoveryComparison> {
  const target = await client.stat(to);
  if (options.requireIdentity && (!target.etag || target.etag.startsWith("W/")))
    throw new DriveError("missing-validator", 409, to);
  // Validators only identify versions at the URL that issued them.
  if (
    target.etag &&
    !target.etag.startsWith("W/") &&
    !isCheckedTag(target.etag) &&
    options.versions?.has(JSON.stringify([to, target.etag]))
  )
    return {
      same: true,
      etag: undefined,
      survivorEtag: target.etag,
      survivorVerifyHeaders: target.verifyHeaders,
    };
  const [recovery, survivor] = await Promise.all([
    client.readVersion(from),
    client.readVersion(to),
  ]);
  const etag = recovery.etag;
  const survivorEtag = survivor.etag;
  // Read-only pending-transfer reconciliation can compare bytes without an
  // identity. Discarding recovery must retain the survivor's initial HEAD.
  if (options.requireIdentity)
    assertVersion(
      { url: to, etag: target.etag as string },
      survivorEtag,
      (status, url) => new DriveError("conflict", status, url),
    );
  const discovery = {
    verifyHeaders: recovery.verifyHeaders,
    survivorVerifyHeaders: target.verifyHeaders,
  };
  if (recovery.body.size !== survivor.body.size)
    return { same: false, etag, survivorEtag, ...discovery };
  const [a, b] = await Promise.all([recovery.body.arrayBuffer(), survivor.body.arrayBuffer()]);
  const bytes = new Uint8Array(b);
  return {
    same: new Uint8Array(a).every((value, index) => value === bytes[index]),
    comparedBody: recovery.body,
    etag,
    survivorEtag,
    ...discovery,
  };
}

/** Every recovery child must still have the same original, including nested files. */
async function holdsRecovery(
  client: DriveClient,
  from: string,
  original: string,
  versions: ReadonlySet<string>,
): Promise<boolean> {
  if (!(await exists(client, original))) return false;
  if (!from.endsWith("/"))
    return (await sameRecoveryFile(client, from, original, { versions })).same;
  const source = new Set((await client.list(original)).map(({ url }) => url));
  for (const child of await client.list(from)) {
    const target = `${original}${child.url.slice(from.length)}`;
    if (!source.has(target) || !(await holdsRecovery(client, child.url, target, versions)))
      return false;
  }
  return true;
}

/** Keep the slot-local receipt distinct from the recorded resource itself. */
function recoveryMarker(driveRoot: string, entry: TrashEntry): string {
  return `${slotOf(driveRoot, entry)}${nameOf(entry.url) === "partial.ttl" ? ".partial.ttl" : "partial.ttl"}`;
}

async function recoveryRecord(
  client: DriveClient,
  driveRoot: string,
  entry: TrashEntry,
): Promise<
  { record: TrashRecord; status: "partial" | "complete"; etag: string | undefined } | undefined
> {
  const current = await client.readRdf(recoveryMarker(driveRoot, entry));
  if (!current) return undefined;
  const record = trashIndexFrom(current.dataset).record(entry.url);
  const status = record.status;
  return (status === "partial" || status === "complete") &&
    record.originalLocation === entry.original &&
    record.trashedAt?.getTime() === entry.trashedAt.getTime()
    ? { record, status, etag: current.etag }
    : undefined;
}

async function checkedRecoveryRecord(
  client: DriveClient,
  driveRoot: string,
  entry: TrashEntry,
  owner: string | undefined,
) {
  const current = await recoveryRecord(client, driveRoot, entry);
  if (current?.record.leaseOwner && current.record.leaseOwner !== owner)
    throw new DriveError("conflict", 409, recoveryMarker(driveRoot, entry));
  return current;
}

/** A fallback can be the only durable record of where a restore is going.
 * Keep its identity (including absence) as well as the shared index's. */
async function checkRecoveryReceipt(
  client: DriveClient,
  driveRoot: string,
  entry: TrashEntry,
  receipt: string | undefined,
) {
  const current = await recoveryRecord(client, driveRoot, entry);
  if ((current && recoveryIdentity(current.record)) !== receipt)
    throw new DriveError("conflict", 409, recoveryMarker(driveRoot, entry));
}

async function recheckRecovery(
  client: DriveClient,
  driveRoot: string,
  entry: TrashEntry,
  expected: string | undefined,
  receipt: string | undefined,
) {
  const [index, marker] = await Promise.allSettled([
    checkRecoveryIndex(client, driveRoot, entry.url, expected),
    checkRecoveryReceipt(client, driveRoot, entry, receipt),
  ]);
  if (index.status === "rejected") throw index.reason;
  if (marker.status === "rejected") throw marker.reason;
  return index.value;
}

/** A slot-local receipt keeps recovery discoverable if the shared index is unavailable. */
async function markRecovery(
  client: DriveClient,
  driveRoot: string,
  entry: TrashEntry,
  status: "partial" | "complete",
  restoredLocation?: string,
  owner?: string,
  previous?: string,
): Promise<string> {
  const current = await checkedRecoveryRecord(client, driveRoot, entry, owner);
  if (restoredLocation && (current && recoveryIdentity(current.record)) !== previous)
    throw new DriveError("conflict", 409, recoveryMarker(driveRoot, entry));
  if (
    current &&
    (restoredLocation === undefined || current.record.restoredLocation === restoredLocation)
  )
    return recoveryIdentity(current.record);
  if (current?.record.restoredLocation) throw new DriveError("conflict", 412, entry.url);
  if (current && !isStrongEtag(current.etag ?? null))
    throw new DriveError("missing-validator", 409, recoveryMarker(driveRoot, entry));
  const previousIndex =
    current && isCheckedTag(current.etag) ? new Store([...current.record.dataset]) : undefined;
  const receipt = current ? trashIndexFrom(current.record.dataset) : emptyTrashIndex();
  if (!current) addTrashRecord(receipt, entry);
  const record = receipt.record(entry.url);
  record.status = current?.status ?? status;
  record.restoredLocation = restoredLocation;
  if (owner) record.leaseOwner = owner;
  await client.write(
    recoveryMarker(driveRoot, entry),
    await serializeTrashIndex(receipt),
    {
      contentType: "text/turtle",
      ...(current ? { ifMatch: current.etag as string } : { ifNoneMatch: "*" as const }),
      ...(previousIndex && { previousIndex }),
    },
    { kind: "owner-only" },
  );
  return recoveryIdentity(record);
}

/** Whether the index can be read, and no longer holds the record as it was captured. */
async function takenOver(client: DriveClient, driveRoot: string, record: TrashRecord) {
  const current = await client.readRdf(indexUrlOf(driveRoot)).catch(() => undefined);
  return (
    !!current &&
    recoveryIdentity(trashIndexFrom(current.dataset).record(record.value)) !==
      recoveryIdentity(record)
  );
}

async function reconcilePending(
  client: DriveClient,
  driveRoot: string,
  entry: TrashEntry,
  record: ReturnType<typeof transferRecord>,
  durable = false,
): Promise<"partial" | "complete" | undefined> {
  if (record.leaseOwner && liveTransfers.has(record.leaseOwner)) return undefined;
  if (!(await exists(client, entry.url))) return undefined;
  const receipt = await recoveryRecord(client, driveRoot, entry);
  // A recovery receipt for an earlier transfer cannot settle a new owner's lease.
  const marked = receipt?.record.leaseOwner === record.leaseOwner ? receipt?.status : undefined;
  if (!marked && ownerIsLive(record)) return undefined;
  if (!marked && (await holdsRecovery(client, entry.url, entry.original, record.sourceVersions)))
    return undefined;
  const status = marked ?? "partial";
  try {
    await updateIndex(client, driveRoot, (index) => {
      const current = transferRecord(index, entry.url);
      // Another tab may already have made precisely this promotion.
      requireRecoveryIdentity(
        current,
        recoveryIdentity(record, current.status === status ? status : record.status),
      );
      current.status = status;
    });
    // Keep the caller's capture in sync only after a confirmed promotion.
    record.status = status;
  } catch (error) {
    if (error instanceof DriveError && error.kind === "invalid-trash-record") return undefined;
    console.warn(new TrashIndexWarning(indexUrlOf(driveRoot), error));
    // Another tab may have taken the record over meanwhile. A receipt written now would name its
    // earlier owner, and stop that tab's work from ever being finished.
    if (await takenOver(client, driveRoot, record)) return undefined;
    try {
      await markRecovery(client, driveRoot, entry, status, undefined, record.leaseOwner);
    } catch (error) {
      if (durable) throw error;
      console.warn(new TrashIndexWarning(recoveryMarker(driveRoot, entry), error));
    }
  }
  return status;
}

async function recoveryItems(client: DriveClient, url: string): Promise<string[]> {
  const files: string[] = [];
  await collectFiles(client, [{ url, files }], "paths");
  return files;
}

/** Never trust a stale caller's copy of the index's transfer state. */
async function requireTrashEntry(
  client: DriveClient,
  driveRoot: string,
  entry: TrashEntry,
  pending = false,
  owner?: string,
  inspect?: (record: TrashRecord, index: Awaited<ReturnType<DriveClient["readRdf"]>>) => void,
): Promise<string | undefined> {
  const current = await client.readRdf(indexUrlOf(driveRoot));
  const index = current ? trashIndexFrom(current.dataset) : emptyTrashIndex();
  const record = transferRecord(index, entry.url);
  if (
    record.originalLocation !== entry.original ||
    record.trashedAt?.getTime() !== entry.trashedAt.getTime() ||
    (pending && (record.status !== "pending" || record.leaseOwner !== owner || !record.leaseUntil))
  )
    throw new DriveError("invalid-trash-record", 409, entry.url);
  if (!pending && record.status !== "pending" && ownerIsLive(record)) throw new TrashMovingError();
  if (!pending && record.status === "pending") {
    const reconciled = await reconcilePending(client, driveRoot, entry, record, true);
    if (!reconciled) throw new TrashMovingError();
    inspect?.(record, current);
    return reconciled;
  }
  inspect?.(record, current);
  // The device may have slept during this GET. Only our own intact
  // record can be renewed. Missing or shortened leases fail above.
  if (pending && (record.leaseUntil as Date).getTime() <= Date.now())
    throw new TransferLeaseExpired();
  return record.status;
}

/** Preserve batch outcomes even when the bookkeeping write fails afterwards. */
async function removeCompletedRecords<T>(
  client: DriveClient,
  driveRoot: string,
  result: BatchResult<T>,
  urls: readonly string[],
  versions: ReadonlyMap<string, string>,
): Promise<BatchResult<T>> {
  if (urls.length === 0) return result;
  try {
    await updateIndex(client, driveRoot, (index) => {
      // An automatic Trash refresh can have reconciled the same completed
      // DELETE already. Leave an absent record alone, and never recreate it.
      const current = new Map(index.records.map((record) => [record.value, record]));
      let changed = false;
      for (const url of urls) {
        const record = current.get(url);
        if (!record) continue;
        requireRecoveryIdentity(record, versions.get(url));
        removeTrashRecord(index, url);
        changed = true;
      }
      if (!changed) return false;
    });
    return result;
  } catch (error) {
    return { ...result, warnings: [new TrashIndexWarning(indexUrlOf(driveRoot), error)] };
  }
}

export async function listTrash(
  client: DriveClient,
  driveRoot: string,
  options: { onInvalid?: (error: DriveError) => void; forPurge?: boolean } = {},
): Promise<TrashEntry[]> {
  const current = await client.readRdf(indexUrlOf(driveRoot));
  if (!current) return [];
  const index = trashIndexFrom(current.dataset);
  const entries: TrashEntry[] = [];
  const missing = new Map<string, string>();
  for (const entry of trashEntries(index)) {
    try {
      slotOf(driveRoot, entry);
      validateOriginal(client, driveRoot, entry);
    } catch (error) {
      if (options.onInvalid) options.onInvalid(error as DriveError);
      else console.warn(error);
      continue;
    }
    const record = transferRecord(index, entry.url);
    let status = record.status;
    if (status === "pending") {
      status = await reconcilePending(client, driveRoot, entry, record);
      if (!status) continue;
    } else if (!(await exists(client, entry.url))) {
      // Restore/delete may have succeeded while their final index PUT failed.
      missing.set(entry.url, recoveryIdentity(index.record(entry.url)));
      continue;
    }
    try {
      const identity = await client.stat(entry.url);
      const board = !options.forPurge && isBoardOriginal(client, entry.original);
      const displayed = {
        ...entry,
        ...(identity.etag ? { etag: identity.etag } : {}),
        ...(board && record.restoredLocation === entry.original && !ownerIsLive(record)
          ? { boardRestore: record.leaseOwner ?? entry.original }
          : {}),
        ...discoveryOptions(identity),
      };
      // Only a person viewing Trash can choose to remove the entry alone.
      // Automatic cleanup checks drawings at deletion, after the age check.
      const boardIssue = board
        ? await boardDrawing(client, displayed, record).then(
            ({ issue }) => issue,
            () => "unchecked" as const,
          )
        : undefined;
      entries.push(
        boardIssue
          ? { ...displayed, boardIssue }
          : status === "partial"
            ? { ...displayed, status, remaining: await recoveryItems(client, entry.url) }
            : displayed,
      );
    } catch (error) {
      if (!isMissingItem(error)) throw error;
      missing.set(entry.url, recoveryIdentity(index.record(entry.url)));
    }
  }
  const reconciled = await removeCompletedRecords(
    client,
    driveRoot,
    { done: [], failed: [] },
    [...missing.keys()],
    missing,
  );
  for (const warning of reconciled.warnings ?? []) console.warn(warning);
  return entries;
}

interface TrashSource extends DriveItem {
  /** A board's drawing stays in place. Remember exactly which file went with the board. */
  readonly drawing?: { url: string; etag: string | null; parts: readonly string[] };
  /** A board can receive new folder versions from its own access changes. */
  readonly beforeDelete?: () => Promise<void> | Promise<undefined | ReadonlyMap<string, string>>;
}

interface TrashOptions {
  webId?: string;
  now?: Date;
  signal?: AbortSignal | undefined;
  watch?: TransferWatch;
}
export async function trashItems(
  client: DriveClient,
  driveRoot: string,
  items: readonly TrashSource[],
  options: TrashOptions = {},
): Promise<BatchResult<TrashEntry>> {
  return exclusiveBatch(
    client,
    items.map(({ url }) => url),
    (scoped) =>
      withTransferLease(scoped, driveRoot, (lease) =>
        runTrash(scoped, driveRoot, items, options, lease),
      ),
    undefined,
    options.watch,
  );
}

/** Hold reservations through index settlement; nested client calls reuse this explicit scope. */
export async function exclusiveBatch<T>(
  client: DriveClient,
  urls: readonly string[],
  work: (scoped: DriveClient) => Promise<BatchResult<T>>,
  failureUrls: readonly string[] = urls,
  watch?: TransferWatch,
): Promise<BatchResult<T>> {
  try {
    return await (client.exclusive ? client.exclusive(urls, work, watch) : work(client));
  } catch (error) {
    if (!(error instanceof DriveOperationInProgressError)) throw error;
    return { done: [], failed: failureUrls.map((url) => ({ url, error })) };
  }
}

type PendingTransfers = Map<string, { identity: string; until: number }>;

function requirePending(pending: PendingTransfers, record: TrashRecord) {
  const expected = pending.get(record.value);
  const until = record.leaseUntil?.getTime() ?? 0;
  // Heartbeats can extend this transfer's lease, never shorten or remove it.
  if (transferIdentity(record) !== expected?.identity || !(until >= expected.until))
    throw new DriveError("invalid-trash-record", 409, record.value);
  expected.until = until;
  return expected;
}

/**
 * A phone that slept, or a tab that was frozen, comes back to a lease that ran out. The transfer
 * goes on if nobody took it over meanwhile. Taking over changes the record in the index or, where
 * that couldn't be written, leaves a receipt beside the copy.
 */
async function requireNoReceipt(
  client: DriveClient,
  driveRoot: string,
  { owner, pending }: Pick<TransferLease, "owner" | "pending">,
) {
  if (![...pending.values()].some(({ until }) => until <= Date.now())) return;
  const current = await client.readRdf(indexUrlOf(driveRoot));
  if (!current) return;
  const lapsed = trashEntries(trashIndexFrom(current.dataset)).filter(
    ({ url }) => (pending.get(url)?.until ?? Number.POSITIVE_INFINITY) <= Date.now(),
  );
  await mapConcurrent(lapsed, async (entry) => {
    const receipt = await recoveryRecord(client, driveRoot, entry);
    if (receipt?.record.leaseOwner === owner)
      throw new DriveError("invalid-trash-record", 409, entry.url);
  });
}

async function renewPending(
  client: DriveClient,
  driveRoot: string,
  { owner, pending }: Pick<TransferLease, "owner" | "pending">,
) {
  await requireNoReceipt(client, driveRoot, { owner, pending });
  let next = 0;
  const updated: { until: number }[] = [];
  await updateIndex(client, driveRoot, (index) => {
    next = Date.now() + LEASE_MS;
    for (const record of index.records) {
      if (!pending.has(record.value)) continue;
      const expected = requirePending(pending, record);
      if (expected.until >= next) continue;
      updated.push(expected);
      record.leaseUntil = new Date(next);
    }
    // If-Match keeps this from replacing another tab's record. The DELETE itself still needs a
    // lease that has not run out (`verifyLease`).
    if (!updated.length) return false;
  });
  // A lost renewal must not invalidate the previous, still-live lease.
  for (const record of updated) record.until = Math.max(record.until, next);
}

/** Keeps renewals of the lease from writing the index while a DELETE still has to check it. */
interface IntentReads {
  read<T>(read: () => Promise<T>): Promise<T>;
  readonly renewing: boolean;
  /** Nothing checks the last intent any more. */
  used(): void;
}

interface TransferLease {
  owner: string;
  /** What the heartbeat keeps alive, and the only record it may find there. */
  pending: PendingTransfers;
  intents: IntentReads;
}

async function withTransferLease<T>(
  client: DriveClient,
  driveRoot: string,
  work: (lease: TransferLease) => Promise<T>,
): Promise<T> {
  const owner = `urn:uuid:${crypto.randomUUID()}`;
  liveTransfers.add(owner);
  const pending: PendingTransfers = new Map();
  let renewing: Promise<void> | undefined;
  const renew = () => {
    renewing ??= renewPending(client, driveRoot, { owner, pending })
      .catch((error: unknown) => {
        console.warn(new TrashIndexWarning(indexUrlOf(driveRoot), error));
      })
      .finally(() => {
        renewing = undefined;
      });
    return renewing;
  };
  // Each DELETE checks that the index is still the version its intent was read from. A renewal
  // writes the index, so one that comes due in between waits until the DELETE is on its way. It
  // waits no longer than one beat: a check that slow must not cost the lease.
  let intentAt = Number.NEGATIVE_INFINITY;
  let due = false;
  const heartbeat = setInterval(() => {
    if (!pending.size) return;
    due = Date.now() - intentAt <= LEASE_MS / 4;
    if (!due) void renew();
  }, LEASE_MS / 4);
  const intents: IntentReads = {
    get renewing() {
      return renewing !== undefined;
    },
    read: async (read) => {
      if (due) intents.used();
      // The device may just have woken, before the next beat.
      else if ([...pending.values()].some(({ until }) => until <= Date.now())) void renew();
      await renewing;
      intentAt = Date.now();
      try {
        return await read();
      } catch (error) {
        if (!(error instanceof TransferLeaseExpired)) throw error;
        await renew();
        intentAt = Date.now();
        return read();
      }
    },
    used: () => {
      intentAt = Number.NEGATIVE_INFINITY;
      if (!due) return;
      due = false;
      void renew();
    },
  };
  try {
    return await work({ owner, pending, intents });
  } finally {
    clearInterval(heartbeat);
    await renewing;
    liveTransfers.delete(owner);
    stoppedTransfers.set(owner, Date.now() + LEASE_MS);
    for (const [stopped, until] of stoppedTransfers) {
      if (until < Date.now()) stoppedTransfers.delete(stopped);
    }
  }
}

async function runTrash(
  client: DriveClient,
  driveRoot: string,
  items: readonly TrashSource[],
  options: TrashOptions,
  { owner, pending, intents }: TransferLease,
): Promise<BatchResult<TrashEntry>> {
  const result: BatchResult<TrashEntry> = { done: [], failed: [] };
  const signal = options.watch?.signal ?? options.signal;
  const trash = trashFolderOf(driveRoot);
  const entries = items.map((item) => {
    const slot = `${trash}${crypto.randomUUID()}/`;
    // What another app made is listed by its title, but keeps its own file name in the slot.
    const file =
      item.workbook || item.app || isBoardOriginal(client, item.url) ? nameOf(item.url) : item.name;
    const to = childUrl(slot, file, item.kind === "folder");
    return {
      url: to,
      original: item.url,
      trashedAt: options.now ?? new Date(),
      name: item.name,
      ...(options.webId ? { trashedBy: options.webId } : {}),
      ...(item.contentType ? { contentType: item.contentType } : {}),
      ...(item.size !== undefined ? { size: item.size } : {}),
    };
  });
  if (!entries.length) return result;
  for (const entry of entries) {
    slotOf(driveRoot, entry);
    validateOriginal(client, driveRoot, entry);
  }
  // No source may be removed until every intent is durably discoverable.
  try {
    await client.prepareTrash(trash, { kind: "owner-only", webId: options.webId });
    const intents = entries.map((entry) => [entry, [] as string[]] as const);
    await collectFiles(
      client,
      intents.map(([entry, files]) => ({ url: entry.original, files })),
      "versions",
      signal,
      options.watch,
    );
    for (const [index, [, versions]] of intents.entries()) {
      const drawing = items[index]?.drawing;
      if (drawing) versions.push(JSON.stringify([drawing.url, drawing.etag]), ...drawing.parts);
    }
    await updateIndex(client, driveRoot, (index) => {
      for (const [entry, versions] of intents) {
        addTrashRecord(index, entry);
        const record = transferRecord(index, entry.url);
        const docs = new URL("docs/", client.storageUrl).href;
        if (entry.original.startsWith(docs)) {
          const partner = entries.find(
            (other) =>
              other.original ===
              (entry.original.endsWith("/")
                ? `${entry.original.slice(0, -1)}.ttl`
                : docContainerUrls(entry.original).container),
          );
          record.pairedWith = partner?.url;
        }
        record.status = "pending";
        record.leaseOwner = owner;
        const until = Date.now() + LEASE_MS;
        record.leaseUntil = new Date(until);
        for (const version of versions) record.sourceVersions.add(version);
        pending.set(entry.url, { identity: transferIdentity(record), until });
      }
    });
  } catch (error) {
    return {
      done: [],
      failed: items.map(({ url }) => ({ url, error })),
      ...(signal?.aborted && error === signal.reason
        ? {}
        : { warnings: [new TrashIndexWarning(indexUrlOf(driveRoot), error)] }),
    };
  }
  const partial: TrashEntry[] = [];
  // Preserve Drive's transfer order: shared access bindings must never observe
  // another entry between its placeholder creation and ACL installation.
  for (const [index, entry] of entries.entries()) {
    // The same index can contain a version for every file in this folder.
    // Keep its parsed intent only while the exact strong version is checked
    // by the client's final conditional HEAD at *each* source deletion.
    let captured: { intent: DeleteIntent; until: number } | undefined;
    const complete = (identity: Pick<DriveItem, "etag" | "verifyHeaders">) =>
      result.done.push({
        ...entry,
        ...(identity.etag ? { etag: identity.etag } : {}),
        ...discoveryOptions(identity),
      });
    try {
      signal?.throwIfAborted();
      const identity = await client.move(
        entry.original,
        entry.url,
        { kind: "preserve-source" },
        {
          // Entries and confirmations are captured together before this loop.
          ...confirmationOptions(items[index] as DriveItem),
          ...(entry.original.endsWith("/") && (options.watch || signal)
            ? { watch: options.watch ?? { signal: signal as AbortSignal } }
            : {}),
          ...(options.webId ? { privateOwner: options.webId } : {}),
          archiveContainers: (archive) =>
            updateIndex(client, driveRoot, (index) => {
              const record = index.record(entry.url);
              const expected = requirePending(pending, record);
              record.containerAcls = archive;
              expected.identity = transferIdentity(record);
            }),
          beforeDelete: async () => {
            const prepare = items[index]?.beforeDelete;
            if (prepare) {
              // Nothing beside the source may change before this copy is known to be ours.
              await intents.read(() =>
                requireTrashEntry(client, driveRoot, entry, true, owner, (record) => {
                  requirePending(pending, record);
                }),
              );
              await client.stat(entry.url);
              const receipts = await prepare();
              if (receipts?.size)
                await updateIndex(client, driveRoot, (index) => {
                  const record = transferRecord(index, entry.url);
                  const expected = requirePending(pending, record);
                  for (const [previous, next] of receipts)
                    if (record.sourceVersions.delete(previous)) record.sourceVersions.add(next);
                  expected.identity = transferIdentity(record);
                });
            }
            return intents.read(async () => {
              if (captured && pending.get(entry.url)?.until === captured.until)
                return captured.intent;
              let intent!: DeleteIntent;
              let expires!: number;
              await settleTogether(
                [
                  () =>
                    requireTrashEntry(client, driveRoot, entry, true, owner, (record, index) => {
                      const expected = requirePending(pending, record);
                      const url = indexUrlOf(driveRoot);
                      const verify = index?.verifyHeaders;
                      const etag = index?.etag ?? null;
                      if (!index || !isStrongEtag(etag) || !verify)
                        throw new DriveError("missing-validator", 409, url);
                      const until = (record.leaseUntil as Date).getTime();
                      intent = {
                        url,
                        etag,
                        dataset: index.dataset,
                        verifyHeaders: verify,
                        renewed: (cause) =>
                          cause instanceof DriveError &&
                          cause.status === 412 &&
                          (intents.renewing || expected.until > until),
                        verifyLease: () => {
                          if (until <= Date.now()) throw new TransferLeaseExpired();
                          // The last check before the DELETE: a renewal can't spoil it now.
                          intents.used();
                        },
                      };
                      expires = until;
                    }),
                  () => client.stat(entry.url),
                ],
                (check): Promise<unknown> => check(),
              );
              if (entry.original.endsWith("/") && !prepare && !isCheckedTag(intent.etag))
                captured = { intent, until: expires };
              return intent;
            });
          },
        },
      );
      complete(identity);
    } catch (error) {
      // A board has one source file. Settle a lost DELETE response only when
      // Drive's guard, the missing original and this exact recovery slot agree.
      if (
        items[index]?.drawing &&
        error instanceof DrivePartialFailureError &&
        error.cause instanceof DriveDeletePendingError &&
        error.cause.url === entry.original &&
        error.retainedDestinations.includes(entry.url)
      )
        try {
          await recheckDeletionFailure(client, error);
          if (!(await exists(client, entry.original))) {
            complete(await client.stat(entry.url));
            continue;
          }
        } catch {
          // Retain the partial transfer until its state can be established.
        }
      result.failed.push({ url: entry.original, error });
      if (error instanceof DrivePartialFailureError && error.retainedDestinations.length > 0)
        partial.push(entry);
    }
  }
  if (result.done.length > 0 || partial.length > 0) {
    try {
      await updateIndex(client, driveRoot, (index) => {
        for (const entry of [...result.done, ...partial]) {
          const record = transferRecord(index, entry.url);
          requirePending(pending, record);
          record.status = partial.includes(entry) ? "partial" : "complete";
          // Discovery by the other half must retain the versions returned by
          // the move, even when the selected rows came from a later listing.
          if ((record.pairedWith || isBoardOriginal(client, entry.original)) && entry.etag)
            record.sourceVersions.add(JSON.stringify([entry.url, entry.etag]));
          record.leaseOwner = undefined;
          record.leaseUntil = undefined;
        }
      });
    } catch (error) {
      // Preserve the completed side effects, but callers must withhold Undo
      // until the index has durably recorded completion.
      for (const entry of [...result.done, ...partial]) {
        if (
          error instanceof DriveError &&
          error.kind === "invalid-trash-record" &&
          error.url === entry.url
        )
          continue;
        try {
          await markRecovery(
            client,
            driveRoot,
            entry,
            partial.includes(entry) ? "partial" : "complete",
            undefined,
            owner,
          );
        } catch (markerError) {
          console.warn(new TrashIndexWarning(recoveryMarker(driveRoot, entry), markerError));
        }
      }
      return { ...result, warnings: [new TrashIndexWarning(indexUrlOf(driveRoot), error)] };
    }
  }
  return result;
}

/** The uuid slot folder that holds a trashed item. */
export function slotOf(driveRoot: string, entry: Pick<TrashEntry, "url">): string {
  const trash = trashFolderOf(driveRoot);
  try {
    const url = new URL(entry.url);
    const suffix = entry.url.slice(trash.length);
    if (
      url.href !== entry.url ||
      url.search ||
      url.hash ||
      !entry.url.startsWith(trash) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[^/]+\/?$/i.test(suffix)
    )
      throw new Error("invalid slot");
    const name = decodeURIComponent(suffix.slice(suffix.indexOf("/") + 1).replace(/\/$/, ""));
    if (name === "." || name === ".." || /[/\\]/.test(name)) throw new Error("invalid name");
    return parentOf(entry.url) as string;
  } catch {
    throw new DriveError("invalid-trash-record", 409, entry.url);
  }
}

function validateOriginal(client: DriveClient, driveRoot: string, entry: TrashEntry): void {
  try {
    const original = new URL(entry.original);
    // Docs, Sheets, Slides and Whiteboard keep their resources beside Drive, in the same pod.
    const docs = new URL("docs/", client.storageUrl).href;
    const documentPath = entry.original.slice(docs.length);
    const docsItem = entry.original.startsWith(docs) && /^[^/]+(?:\.ttl|\/)$/.test(documentPath);
    const sheets = new URL("sheets/", client.storageUrl).href;
    const sheetsItem =
      entry.original.startsWith(sheets) && /^[^/]+\/$/.test(entry.original.slice(sheets.length));
    const slides = new URL("slides/", client.storageUrl).href;
    const slidesItem =
      entry.original.startsWith(slides) && /^[^/]+\.ttl$/.test(entry.original.slice(slides.length));
    if (
      original.href !== entry.original ||
      original.search ||
      original.hash ||
      (!entry.original.startsWith(driveRoot) &&
        !mayChange(entry.original, { storageUrl: client.storageUrl, driveRoot }) &&
        !docsItem &&
        !sheetsItem &&
        !slidesItem &&
        !isBoardOriginal(client, entry.original)) ||
      entry.original === driveRoot ||
      entry.original.startsWith(trashFolderOf(driveRoot)) ||
      /%2f|%5c/i.test(original.pathname) ||
      entry.original.endsWith("/") !== entry.url.endsWith("/")
    )
      throw new Error("invalid original location");
  } catch {
    throw new DriveError("invalid-trash-record", 409, entry.url);
  }
}

async function capturePolicyArchive(client: DriveClient, url: string) {
  const archive = policyArchiveOf(url) as string;
  if (!(await exists(client, archive))) return undefined;
  const current = await client.readVersion(archive);
  return {
    content: await current.body.text(),
    etag: current.etag,
    ...discoveryOptions(current),
  };
}

async function removePolicyArchive(
  client: DriveClient,
  url: string,
  captured: Awaited<ReturnType<typeof capturePolicyArchive>>,
): Promise<void> {
  if (!captured) return;
  const archive = policyArchiveOf(url) as string;
  await discardVersion({
    url: archive,
    captured,
    read: async () => {
      const fresh = await client.readVersion(archive);
      return { content: await fresh.body.text(), etag: fresh.etag };
    },
    owns: (current) => current === captured.content,
    remove: (etag) =>
      client.remove(archive, {
        ifMatch: etag,
        ...discoveryOptions(captured),
      }),
  });
}

/** A weak validator can survive edits to an otherwise disposable receipt
 * or folder. The final check, also on retry, must still prove ownership. */
async function discardRecoveryRdf(
  client: DriveClient,
  url: string,
  current: NonNullable<Awaited<ReturnType<DriveClient["readRdf"]>>>,
  owns: (data: Store) => boolean,
) {
  const read = async () => {
    const fresh = await client.readRdf(url);
    return fresh && { content: fresh.dataset, etag: fresh.etag };
  };
  const verify = async () => {
    const fresh = await read();
    if (!fresh || fresh.etag !== current.etag || !owns(fresh.content))
      throw new DriveError("conflict", 412, url);
  };
  await discardVersion({
    url,
    captured: { content: current.dataset, etag: current.etag },
    read,
    owns,
    remove: (etag) =>
      client.remove(url, {
        ifMatch: etag,
        ...discoveryOptions(current),
        ...(isCheckedTag(etag) && { commit: { identityChecks: [verify] } }),
      }),
  });
}

async function removeRecoveryMarker(
  client: DriveClient,
  driveRoot: string,
  entry: TrashEntry,
  owner: string | undefined,
  receipt: string | undefined,
): Promise<void> {
  const url = recoveryMarker(driveRoot, entry);
  const current = await client.readRdf(url);
  if (!current) return;
  const record = trashIndexFrom(current.dataset).record(entry.url);
  const status = record.status;
  if (
    (status !== "partial" && status !== "complete") ||
    record.originalLocation !== entry.original ||
    record.trashedAt?.getTime() !== entry.trashedAt.getTime()
  )
    return;
  const expected = emptyTrashIndex();
  if (recoveryIdentity(record) !== receipt) throw new DriveError("conflict", 409, url);
  addTrashRecord(expected, entry);
  expected.record(entry.url).status = status;
  expected.record(entry.url).restoredLocation = record.restoredLocation;
  if (record.leaseOwner) expected.record(entry.url).leaseOwner = owner;
  await discardRecoveryRdf(client, url, current, (data) => sameGraph(expected, data));
}

/** Restore and Delete forever give a board's record a new owner, or none. A receipt left by the
 * move that put it here still names the earlier one, and would refuse every later attempt. Record
 * what it says in the index, then remove it, while it can still be told that both belong together. */
async function settleBoardMarker(
  client: DriveClient,
  driveRoot: string,
  entry: TrashEntry,
  owner: string | undefined,
  marker: NonNullable<Awaited<ReturnType<typeof recoveryRecord>>>,
  versions: Map<string, string>,
): Promise<void> {
  await updateIndex(client, driveRoot, (index) => {
    const record = transferRecord(index, entry.url);
    requireRecoveryIdentity(record, versions.get(entry.url));
    if (record.status !== "pending") return false;
    record.status = marker.status;
    versions.set(entry.url, recoveryIdentity(record));
  });
  await removeRecoveryMarker(client, driveRoot, entry, owner, recoveryIdentity(marker.record));
}

/** Foreign slot members belong to another writer; leave their container intact. */
async function removeEmptySlot(client: DriveClient, slot: string): Promise<void> {
  try {
    const current = await client.readRdf(slot);
    if (!current) return;
    await discardRecoveryRdf(client, slot, current, (data) =>
      ownsEmptyContainer(slot, new Store(), data),
    );
  } catch (error) {
    rethrowPendingDeletion(error);
  }
}

function restoredName(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)} (restored)${name.slice(dot)}` : `${name} (restored)`;
}

/** Only Docs' immutable update logs can safely share a recreated companion tree. */
async function isDocsUpdateTree(
  client: DriveClient,
  original: string,
  document: PodDocument | undefined,
): Promise<boolean> {
  const docs = new URL("docs/", client.storageUrl).href;
  if (!original.startsWith(docs) || !original.endsWith("/")) return false;
  if (
    !document?.updateLog?.startsWith(original) ||
    !/^updates(?:-\d+)?\/$/.test(document.updateLog.slice(original.length))
  )
    return false;
  for (const child of await client.list(original)) {
    if (child.kind !== "folder" || !/^updates(?:-\d+)?$/.test(child.name)) return false;
    for (const update of await client.list(child.url)) {
      if (
        update.kind !== "file" ||
        update.contentType !== "application/octet-stream" ||
        !/^\d{15}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(update.name)
      )
        return false;
    }
  }
  return true;
}

/** Merge recovery copies into their original tree, never replacing survivors. */
async function restoreMissing(
  client: DriveClient,
  from: string,
  to: string,
  settled: boolean,
  recovery: { recheck: () => Promise<void>; index: DeleteIntent | undefined },
  approvedEtag?: string,
  ancestors: readonly ResourceIdentity[] = [],
  approvedDiscovery?: ResourceAssertion["verifyHeaders"],
  watch?: TransferWatch,
): Promise<{ url: string; error: unknown }[]> {
  try {
    watch?.signal?.throwIfAborted();
    if (from.endsWith("/")) {
      const original = await client.readRdf(from);
      if (!original) throw new DriveError("not-found", 404, from);
      if (approvedEtag !== undefined && original.etag !== approvedEtag)
        throw new DriveError("conflict", 412, from);
      if (!original.etag || original.etag.startsWith("W/"))
        throw new DriveError("missing-validator", 409, from);
      const merged = await client.mergeContainer(
        from,
        to,
        { kind: "preserve-source" },
        {
          ...confirmationOptions(original),
          ...discoveryOptions({ verifyHeaders: approvedDiscovery }),
          sourceGuards: ancestors,
        },
      );
      const remaining: { url: string; error: unknown }[] = [];
      const children = await client.list(from);
      const parents = [
        ...ancestors,
        merged.source ?? {
          url: from,
          etag: original.etag,
          ...discoveryOptions(original),
        },
      ];
      let done = 0;
      watch?.onStage?.({ stage: "recovering", done, total: children.length });
      for (const child of children) {
        watch?.signal?.throwIfAborted();
        const recover = (branch: DriveClient) =>
          restoreMissing(
            branch,
            child.url,
            `${to}${child.url.slice(from.length)}`,
            settled,
            recovery,
            child.etag,
            parents,
            undefined,
            watch,
          );
        remaining.push(...(await (merged.child ? merged.child(recover) : recover(client))));
        watch?.onStage?.({ stage: "recovering", done: ++done, total: children.length });
      }
      watch?.signal?.throwIfAborted();
      // Non-recursive removal succeeds only for an empty recovery container.
      if (remaining.length === 0) {
        if (!settled) throw new TrashMovingError();
        const data = containerData(original.dataset, from);
        // Removing our restored children changed membership; hydrate its final
        // empty representation before committing, never after a refused DELETE.
        const current = await client.readRdf(from);
        if (!current) throw new DriveError("not-found", 404, from);
        if (current.etag !== (merged.source?.etag ?? original.etag))
          throw new DriveError("conflict", 412, from);
        await discardVersion({
          url: from,
          captured: { content: current.dataset, etag: current.etag },
          read: async () => {
            const fresh = await client.readRdf(from);
            return fresh && { content: fresh.dataset, etag: fresh.etag };
          },
          owns: (current) => ownsEmptyContainer(from, data, current),
          remove: async (etag) => {
            const survivor = await client.readRdf(to);
            if (
              !survivor ||
              !containsGraph(relocate(data, [[from, to]]), containerData(survivor.dataset, to))
            )
              throw new DriveError("conflict", 412, to);
            if (!survivor.etag || survivor.etag.startsWith("W/"))
              throw new DriveError("missing-validator", 409, to);
            assertVersion(
              merged.destination,
              survivor.etag,
              (status, url) => new DriveError("conflict", status, url),
            );
            await client.remove(from, {
              ifMatch: etag,
              ...discoveryOptions({ verifyHeaders: approvedDiscovery ?? original.verifyHeaders }),
              commit: {
                disarm: merged.disarm,
                rechecks: [recovery.recheck, () => merged.recheck()],
                recoveryIndex: recovery.index,
                survivors: [merged.destination, ...ancestors],
              },
            });
          },
        });
      }
      return remaining;
    }
    if (await exists(client, to)) {
      if (!settled) throw new TrashMovingError();
      const access = await client.bindAccess?.(from, to);
      const compared = await sameRecoveryFile(client, from, to, { requireIdentity: true });
      if (approvedEtag !== undefined && compared.etag !== approvedEtag)
        throw new DriveError("conflict", 412, from);
      if (!compared.same) throw new DriveError("conflict", 412, to);
      if (!compared.etag || compared.etag.startsWith("W/"))
        throw new DriveError("missing-validator", 409, from);
      const survivorEtag = compared.survivorEtag;
      await client.remove(from, {
        ifMatch: compared.etag,
        ...discoveryOptions({ verifyHeaders: approvedDiscovery ?? compared.verifyHeaders }),
        commit: {
          comparedBody: compared.comparedBody,
          recoveryIndex: recovery.index,
          rechecks: [
            recovery.recheck,
            async () => {
              await access?.recheck();
            },
          ],
          survivors: [
            {
              url: to,
              etag: survivorEtag,
              ...discoveryOptions({ verifyHeaders: compared.survivorVerifyHeaders }),
            },
            ...ancestors,
          ],
        },
      });
      return [];
    }
    if (!settled) {
      // An expired owner may still have an HTTP DELETE in flight. Even an absent
      // original can be recreated with the same content-derived ETag. Copy it
      // back, but retain recovery until a terminal receipt confirms quiescence.
      await client.copy(
        from,
        to,
        { kind: "preserve-source" },
        {
          ...(approvedEtag === undefined ? {} : { ifMatch: approvedEtag }),
          ...discoveryOptions({ verifyHeaders: approvedDiscovery }),
          sourceGuards: ancestors,
        },
      );
      throw new TrashMovingError();
    }
    await client.move(
      from,
      to,
      { kind: "preserve-source" },
      {
        beforeDelete: recovery.index
          ? async () => {
              await recovery.recheck();
              return recovery.index as DeleteIntent;
            }
          : recovery.recheck,
        ...(approvedEtag === undefined ? {} : { ifMatch: approvedEtag }),
        ...discoveryOptions({ verifyHeaders: approvedDiscovery }),
        sourceGuards: ancestors,
      },
    );
    return [];
  } catch (error) {
    if (watch?.signal?.aborted && error === watch.signal.reason) throw error;
    return [{ url: from, error }];
  }
}

/** Earlier records identify only the source. Compare a copy only with a version recorded for its slot. */
function checkRecoveryVersion(record: TrashRecord, etag: string) {
  const prefix = `[${JSON.stringify(record.value)},`;
  for (const version of record.sourceVersions)
    if (version.startsWith(prefix) && version !== JSON.stringify([record.value, etag]))
      throw new DriveError("conflict", 412, record.value);
}

export async function restoreItems(
  client: DriveClient,
  driveRoot: string,
  entries: readonly TrashEntry[],
  watch?: TransferWatch,
): Promise<BatchResult<{ entry: TrashEntry; url: string; renamed: boolean }>> {
  return exclusiveBatch(
    client,
    entries.flatMap((entry) => [entry.url, entry.original]),
    (scoped) => restoreItemsUnlocked(scoped, driveRoot, entries, watch),
    entries.map((entry) => entry.url),
    watch,
  );
}

async function restoreItemsUnlocked(
  client: DriveClient,
  driveRoot: string,
  entries: readonly TrashEntry[],
  watch?: TransferWatch,
): Promise<BatchResult<{ entry: TrashEntry; url: string; renamed: boolean }>> {
  // Selecting either half restores the pair. The trash index, rather than the
  // selected batch, owns the relationship and its persisted destinations.
  const selected = new Map(entries.map((entry) => [entry.url, entry]));
  const docs = new URL("docs/", client.storageUrl).href;
  const partnerOriginal = (entry: TrashEntry) =>
    entry.original.endsWith("/")
      ? `${entry.original.slice(0, -1)}.ttl`
      : docContainerUrls(entry.original).container;
  const docsEntries = entries.filter((entry) => {
    try {
      slotOf(driveRoot, entry);
      validateOriginal(client, driveRoot, entry);
    } catch {
      return false; // Normal per-item validation below reports the error without I/O.
    }
    return entry.original.startsWith(docs);
  });
  const pairings = new Map<string, string>();
  if (docsEntries.length)
    try {
      const current = await client.readRdf(indexUrlOf(driveRoot));
      const index = current ? trashIndexFrom(current.dataset) : emptyTrashIndex();
      const available = trashEntries(index);
      for (const entry of docsEntries) {
        const paired = index.record(entry.url).pairedWith;
        const original = partnerOriginal(entry);
        // Paths locate possible conflicts, never establish a relationship.
        // Refuse mixed generations before moving either half, even when the
        // caller selected both and their original paths happen to match.
        if (entries.some((other) => other.original === original && other.url !== paired))
          throw new DriveError("invalid-trash-record", 409, entry.url);
        const partner = available.find((other) => other.url === paired);
        if (!paired && available.some((other) => other.original === original))
          throw new DriveError("invalid-trash-record", 409, entry.url);
        if (partner) {
          if (partner.original !== original || index.record(partner.url).pairedWith !== entry.url)
            throw new DriveError("invalid-trash-record", 409, entry.url);
          pairings.set(entry.url, partner.url);
          pairings.set(partner.url, entry.url);
          if (!selected.has(partner.url)) selected.set(partner.url, partner);
        }
      }
      entries = [...selected.values()];
    } catch (error) {
      return { done: [], failed: entries.map((entry) => ({ url: entry.url, error })) };
    }
  // Pair discovery can add an unselected companion. Extend the explicit scope
  // through index settlement, reusing reservations already held by our caller.
  return exclusiveBatch(
    client,
    entries.flatMap((entry) => [entry.url, entry.original]),
    (scoped) => {
      const restore = (lease?: TransferLease) =>
        restoreEntriesUnlocked(scoped, driveRoot, entries, pairings, lease, watch);
      return entries.some(({ original }) => isBoardOriginal(scoped, original))
        ? withTransferLease(scoped, driveRoot, restore)
        : restore();
    },
    entries.map((entry) => entry.url),
  );
}

async function restoreEntriesUnlocked(
  client: DriveClient,
  driveRoot: string,
  entries: readonly TrashEntry[],
  pairings: ReadonlyMap<string, string>,
  /** Held while a board is restored: its drawing stays in place, for others to delete. */
  lease?: TransferLease,
  watch?: TransferWatch,
): Promise<BatchResult<{ entry: TrashEntry; url: string; renamed: boolean }>> {
  const result: BatchResult<{ entry: TrashEntry; url: string; renamed: boolean }> = {
    done: [],
    failed: [],
  };
  // Classify the complete batch while all trash resources are still present.
  // Cache the snapshot bytes and validator once, including for renamed pairs.
  const snapshots = new Map<
    string,
    Promise<
      | {
          data: PodDocument;
          etag: string | undefined;
          verifyHeaders?: ResourceAssertion["verifyHeaders"];
        }
      | undefined
    >
  >();
  const snapshotFor = (documentUrl: string) => {
    let pending = snapshots.get(documentUrl);
    if (!pending) {
      pending = (async () => {
        const docs = new URL("docs/", client.storageUrl).href;
        if (!documentUrl.startsWith(docs)) return undefined;
        const source = entries.find((entry) => entry.original === documentUrl)?.url ?? documentUrl;
        if (!(await exists(client, source))) return undefined;
        // A failed read is an error, never evidence that this isn't a companion.
        const { body, etag, verifyHeaders } = await client.readVersion(source);
        try {
          const { dataset } = await fetchRdf(documentUrl, {
            // A long document must be recognised too: restored as it is under another name, its
            // text would still belong to the old address and it could never open again.
            ...DOCUMENT_BUDGET,
            fetch: async () => new Response(body, { headers: { "content-type": "text/turtle" } }),
          });
          const data = parseDocument(documentUrl, dataset);
          return data ? { data, etag, ...discoveryOptions({ verifyHeaders }) } : undefined;
        } catch (error) {
          // Too long to read says nothing about what it is; anything else isn't a document.
          if (error instanceof RdfFetchError && error.code === "PARSE_LIMIT") throw error;
          return undefined;
        }
      })();
      snapshots.set(documentUrl, pending);
    }
    return pending;
  };
  let versions = new Map<string, string>();
  const plans = await mapConcurrent(entries, async (entry) => {
    try {
      watch?.signal?.throwIfAborted();
      const slot = slotOf(driveRoot, entry);
      validateOriginal(client, driveRoot, entry);
      let record!: TrashRecord;
      const status = await requireTrashEntry(
        client,
        driveRoot,
        entry,
        false,
        undefined,
        (found) => {
          record = found;
          versions.set(entry.url, recoveryIdentity(found));
        },
      );
      const { leaseOwner } = record;
      let restoredLocation = record.restoredLocation;
      // Check both halves before writing either destination. A discovery read
      // can supply a missing partner, never replace the selection's validator.
      let source = entry;
      if (record.pairedWith) {
        const current = await client.stat(entry.url, confirmationOptions(entry));
        if (!current.etag || current.etag.startsWith("W/"))
          throw new DriveError("missing-validator", 409, entry.url);
        if (entry.etag !== undefined && entry.etag !== current.etag)
          throw new DriveError("conflict", 412, entry.url);
        // A resumed folder merge can already have moved some children.
        if (!restoredLocation || !entry.original.endsWith("/"))
          checkRecoveryVersion(record, current.etag);
        if (entry.etag === undefined || !entry.verifyHeaders)
          source = { ...discoveryOptions(current), ...entry, etag: current.etag };
      }
      let receipt = await checkedRecoveryRecord(client, driveRoot, entry, leaseOwner);
      const fallback = receipt?.record.restoredLocation;
      if (restoredLocation && fallback && restoredLocation !== fallback)
        throw new DriveError("conflict", 409, recoveryMarker(driveRoot, entry));
      restoredLocation ??= fallback;
      if (restoredLocation)
        validateOriginal(client, driveRoot, { ...entry, original: restoredLocation });
      const occupied = status !== "partial" && (await exists(client, entry.original));
      // A board's drawing, versions and comments belong to this exact name.
      const guards: ResourceIdentity[] = [];
      if (isBoardOriginal(client, entry.original)) {
        if (
          status === "deleting" ||
          (restoredLocation ? restoredLocation !== entry.original : occupied)
        )
          throw new DriveError("conflict", 409, entry.original);
        const { drawing, canvas } = await boardDrawing(client, entry, record);
        if (!canvas) throw new BoardFilesKeptError(drawing);
        guards.push(canvas);
        if (receipt) {
          await settleBoardMarker(client, driveRoot, entry, leaseOwner, receipt, versions);
          receipt = undefined;
        }
      }
      // Workbook and presentation RDF contains absolute internal links. Restoring to a different slug
      // would leave them pointing at the file now there, so retain the trash copy.
      // Recorded restores instead resume through the identity/content checks below.
      if (
        restoredLocation === undefined &&
        occupied &&
        ["sheets/", "slides/"].some((own) =>
          entry.original.startsWith(new URL(own, client.storageUrl).href),
        )
      )
        throw new DriveError("conflict", 409, entry.original);
      const folder = entry.original.endsWith("/");
      const merge =
        status === "partial" ||
        (occupied &&
          folder &&
          (await isDocsUpdateTree(
            client,
            entry.original,
            (
              await snapshotFor(`${entry.original.slice(0, -1)}.ttl`)
            )?.data,
          )));
      const target =
        restoredLocation ??
        (occupied && !merge
          ? childUrl(
              parentOf(entry.original) as string,
              restoredName(nameOf(entry.original)),
              folder,
            )
          : entry.original);
      return {
        entry,
        source,
        guards,
        slot,
        status,
        leaseOwner,
        receipt: receipt && recoveryIdentity(receipt.record),
        merge,
        resume: restoredLocation !== undefined,
        target,
        snapshot: undefined as Awaited<ReturnType<typeof snapshotFor>>,
      };
    } catch (error) {
      return { entry, error };
    }
  });
  // A paired snapshot and companion are one restore. A live lease (or any
  // validation failure) on either half must stop both before destination writes.
  for (const plan of plans) {
    if (!("error" in plan)) continue;
    const partner = plans.find((other) => other.entry.url === pairings.get(plan.entry.url));
    if (partner) Object.assign(partner, { error: plan.error });
  }
  for (const plan of plans) {
    if ("error" in plan || plan.entry.original.endsWith("/")) continue;
    const tree = `${plan.entry.original.slice(0, -4)}/`;
    const companion = plans.find(
      (other) => !("error" in other) && other.entry.url === pairings.get(plan.entry.url),
    );
    // The snapshot must still be the same one while its assets are moving,
    // through the last conditional removal in the companion tree.
    if (companion && !("error" in companion))
      companion.guards.push({
        url: plan.source.url,
        etag: plan.source.etag as string,
        ...discoveryOptions(plan.source),
      });
    if (
      plan.target === plan.entry.original &&
      (!companion || "error" in companion || companion.target === tree)
    )
      continue;
    try {
      plan.snapshot = await snapshotFor(plan.entry.original);
      if (!plan.snapshot) continue;
      if (plan.target === plan.entry.original && companion && !("error" in companion))
        plan.target = `${companion.target.slice(0, -1)}.ttl`;
      if (companion && !("error" in companion)) {
        companion.target = docContainerUrls(plan.target).container;
        companion.merge = false;
      }
    } catch (error) {
      Object.assign(plan, { error });
      if (companion) Object.assign(companion, { error });
    }
  }
  const ready = plans.filter((plan) => !("error" in plan));
  if (ready.length)
    try {
      // Every restore owns its destination before the first write, including
      // unrenamed snapshots, companions and ordinary files/folders. A retry
      // must reconcile a completed copy there rather than rename it as a collision.
      const planned = new Map<string, string>();
      await updateIndex(client, driveRoot, (index) => {
        for (const { entry, target } of ready) {
          const record = transferRecord(index, entry.url);
          requireRecoveryIdentity(record, versions.get(entry.url));
          record.restoredLocation = target;
          // A concurrent Delete forever must win or lose before either touches the drawing.
          if (lease && isBoardOriginal(client, entry.original)) {
            if (
              record.status === "deleting" ||
              record.originalLocation !== entry.original ||
              ownerIsLive(record)
            )
              throw new DriveError("conflict", 409, entry.url);
            const until = Date.now() + LEASE_MS;
            record.leaseOwner = lease.owner;
            record.leaseUntil = new Date(until);
            lease.pending.set(entry.url, { identity: transferIdentity(record), until });
          }
          planned.set(entry.url, recoveryIdentity(record));
        }
      });
      versions = planned;
    } catch (error) {
      for (const plan of ready)
        try {
          // A paired/rewritten document needs the atomic index plan. Ordinary
          // restores can use the existing slot receipt when index writes fail.
          if (
            pairings.has(plan.entry.url) ||
            plan.snapshot ||
            isBoardOriginal(client, plan.entry.original) ||
            (error instanceof DriveError && error.kind === "invalid-trash-record")
          )
            throw error;
          await checkRecoveryIndex(client, driveRoot, plan.entry.url, versions.get(plan.entry.url));
          plan.receipt = await markRecovery(
            client,
            driveRoot,
            plan.entry,
            plan.status === "partial" ? "partial" : "complete",
            plan.target,
            plan.leaseOwner,
            plan.receipt,
          );
        } catch (error) {
          Object.assign(plan, { error });
        }
    }
  const outcomes = new Map<TrashEntry, typeof result>();
  const restore = async (plan: (typeof plans)[number]) => {
    const { entry } = plan;
    const outcome: typeof result = { done: [], failed: [] };
    try {
      if ("error" in plan) throw plan.error;
      watch?.signal?.throwIfAborted();
      const { slot, status, target, source } = plan;
      const renamed = target !== entry.original;
      if (source.etag !== undefined) {
        const current = await client.stat(
          entry.url,
          confirmationOptions(source) as { ifMatch: string },
        );
        if (current.etag !== source.etag) throw new DriveError("conflict", 412, entry.url);
      }
      const archive = await capturePolicyArchive(client, entry.url);
      client.bindRecoveryPolicy?.(entry.url, archive);
      const check = () =>
        recheckRecovery(client, driveRoot, entry, versions.get(entry.url), plan.receipt);
      const recheck = async () => {
        await check();
      };
      // Keep the checked record through both forms of folder Restore. A
      // takeover during the last copy check must stop a duplicate's DELETE
      // just as it would stop the removal of a newly restored file.
      const folderIntent = (index: Awaited<ReturnType<typeof check>>): DeleteIntent => {
        const url = indexUrlOf(driveRoot);
        if (!index.verifyHeaders) throw new DriveError("missing-validator", 409, url);
        return {
          url,
          dataset: index.dataset,
          etag: index.etag,
          verifyHeaders: index.verifyHeaders,
          // Only board files have an expiring Restore lease.
          verifyLease: () => {},
        };
      };
      if (plan.merge || (plan.resume && !(renamed && plan.snapshot))) {
        // A failed merge must retry in place even after assets have been restored.
        if (status !== "partial" && !plan.resume)
          await updateIndex(client, driveRoot, (index) => {
            const record = transferRecord(index, entry.url);
            requireRecoveryIdentity(record, versions.get(entry.url));
            record.status = "partial";
            versions.set(entry.url, recoveryIdentity(record));
            const held = lease?.pending.get(entry.url);
            if (held) held.identity = transferIdentity(record);
          });
        const current = await check();
        const index = entry.url.endsWith("/") ? folderIntent(current) : undefined;
        const verifyRecovery = async () => {
          if (!index || isCheckedTag(index.etag)) return recheck();
          await settleTogether(
            [
              () =>
                client.stat(index.url, { ifMatch: index.etag, verifyHeaders: index.verifyHeaders }),
              () => checkRecoveryReceipt(client, driveRoot, entry, plan.receipt),
            ],
            (read): Promise<unknown> => read(),
          );
        };
        const owner = plan.leaseOwner;
        const settled =
          !owner ||
          (lease && isBoardOriginal(client, entry.original)) ||
          stoppedTransfers.has(owner) ||
          !!(await checkedRecoveryRecord(client, driveRoot, entry, owner));
        const remaining = await restoreMissing(
          client,
          entry.url,
          target,
          settled,
          { recheck: verifyRecovery, index },
          source.etag,
          plan.guards,
          source.verifyHeaders,
          watch,
        );
        if (remaining.length) throw new TrashRestorePartialError(remaining);
        await removeRecoveryMarker(client, driveRoot, entry, plan.leaseOwner, plan.receipt);
        await removePolicyArchive(client, entry.url, archive);
        await removeEmptySlot(client, slot);
        outcome.done.push({ entry, url: target, renamed });
        outcomes.set(entry, outcome);
        return outcome;
      }
      const index = await check();
      if (renamed && plan.snapshot) {
        const companion = plans.find((other) => other.entry.url === pairings.get(entry.url));
        const failedCompanion = companion && outcomes.get(companion.entry);
        if (failedCompanion?.failed.length)
          throw new TrashRestorePartialError(failedCompanion.failed);
        const { data, etag, verifyHeaders } = plan.snapshot;
        if (!etag || etag.startsWith("W/"))
          throw new DriveError("missing-validator", 409, entry.url);
        const body = await relocateDocument(client, entry.original, target, data, entry.trashedAt);
        const written = await writeRestoreSnapshot(client, target, body, {
          ifNoneMatch: "*",
          restoreFrom: { url: entry.url, etag, ...discoveryOptions({ verifyHeaders }) },
        });
        if (!written.etag || written.etag.startsWith("W/"))
          throw new DriveError("missing-validator", 409, target);
        const current = await client.stat(target, { ifMatch: written.etag });
        if (current.etag !== written.etag) throw new DriveError("conflict", 412, target);
        try {
          await client.remove(entry.url, {
            ifMatch: etag,
            ...discoveryOptions({ verifyHeaders: source.verifyHeaders ?? verifyHeaders }),
            commit: {
              survivors: [{ url: target, etag: written.etag, ...discoveryOptions(current) }],
              identityChecks: [
                recheck,
                async () => {
                  const final = await client.stat(target, {
                    ifMatch: written.etag as string,
                    ...discoveryOptions(current),
                  });
                  if (final.etag !== written.etag) throw new DriveError("conflict", 412, target);
                },
              ],
            },
          });
        } catch (error) {
          await recheckDeletionFailure(client, error);
          if (await exists(client, entry.url)) throw error;
        }
      } else {
        // The shared index may contain a version for every child. Read it
        // once and pin that exact record through each source deletion.
        // On a weak server the client compares the graph too. The slot
        // marker has a separate lifetime and must still be checked.
        const intent = async () => {
          await checkRecoveryReceipt(client, driveRoot, entry, plan.receipt);
          return folderIntent(index);
        };
        await client.move(
          entry.url,
          target,
          { kind: "preserve-source" },
          {
            ...confirmationOptions(source),
            ...(plan.guards.length ? { sourceGuards: plan.guards } : {}),
            ...(watch && entry.original.endsWith("/") ? { watch } : {}),
            beforeDelete: entry.url.endsWith("/") ? intent : recheck,
          },
        );
      }
      // The client verifies original or owner-only ACLs on missing ancestors first.
      await removeRecoveryMarker(client, driveRoot, entry, plan.leaseOwner, plan.receipt);
      // The slot may contain another writer's resources; only remove it empty.
      await removePolicyArchive(client, entry.url, archive);
      await removeEmptySlot(client, slot);
      outcome.done.push({ entry, url: target, renamed });
    } catch (error) {
      outcome.failed.push({ url: entry.url, error });
    }
    outcomes.set(entry, outcome);
    return outcome;
  };
  // A renamed snapshot is advertised only after its companion has been restored.
  for (const plan of plans.filter(({ entry }) => entry.original.endsWith("/"))) await restore(plan);
  for (const plan of plans.filter(({ entry }) => !entry.original.endsWith("/")))
    await restore(plan);
  for (const entry of entries) {
    const outcome = outcomes.get(entry) as typeof result;
    result.done.push(...outcome.done);
    result.failed.push(...outcome.failed);
  }
  return removeCompletedRecords(
    client,
    driveRoot,
    result,
    result.done.map(({ entry }) => entry.url),
    versions,
  );
}

export async function deleteForever(
  client: DriveClient,
  driveRoot: string,
  entries: readonly TrashEntry[],
): Promise<BatchResult<TrashEntry>> {
  const result = await exclusiveBatch(
    client,
    entries.flatMap(({ url, original }) =>
      isBoardOriginal(client, original) ? [url, original] : [url],
    ),
    (scoped) => deleteForeverUnlocked(scoped, driveRoot, entries),
    entries.map((entry) => entry.url),
  );
  result.failed.push(
    ...(await removePresentationParts(
      client,
      driveRoot,
      result.done.map(({ original }) => original),
    )),
  );
  return result;
}

/**
 * The pictures uploaded to a presentation, its comments and its earlier versions lie beside it, and
 * are of no use once it is gone, unless another presentation shows the pictures too.
 */
async function removePresentationParts(
  client: DriveClient,
  driveRoot: string,
  originals: readonly string[],
): Promise<{ url: string; error: unknown }[]> {
  const folder = new URL("slides/", client.storageUrl).href;
  const deleted = originals.filter((original) => original.startsWith(folder));
  if (!deleted.length) return [];
  try {
    const { isUploadedTo } = await import("@jeswr/solid-slides");
    const files = await client.list(folder);
    const gone = deleted.filter((original) => !files.some(({ url }) => url === original));
    const pictures = files.filter(({ url }) => gone.some((deck) => isUploadedTo(deck, url)));
    const shown = pictures.length ? await shownPictures(client, driveRoot, files) : undefined;
    const failed: { url: string; error: unknown }[] = [];
    if (shown)
      for (const { url } of pictures)
        if (!shown.has(url))
          await removeTrashItem(client, url).catch((error: unknown) => failed.push({ url, error }));
    // What people said about it and its earlier versions go with it.
    const { commentsFolder } = await import("../../../slides/lib/data/comment-access");
    const { purgeHistory } = await import("../versions/lifecycle");
    for (const deck of gone) {
      const comments = commentsFolder(deck);
      await removeTrashItem(client, comments).catch((error: unknown) =>
        failed.push({ url: comments, error }),
      );
      await purgeHistory(client, folder, deck).catch((error: unknown) =>
        failed.push({ url: deck, error }),
      );
    }
    return failed;
  } catch (error) {
    return deleted.map((url) => ({ url, error }));
  }
}

/**
 * Every picture that a presentation among `files` or in Trash shows, or undefined when one of them
 * can't be read: then nothing is known to be unused.
 */
async function shownPictures(
  client: DriveClient,
  driveRoot: string,
  files: readonly DriveItem[],
): Promise<ReadonlySet<string> | undefined> {
  const { parseDeck, slidePictures } = await import("@jeswr/solid-slides");
  try {
    const index = await client.readRdf(indexUrlOf(driveRoot));
    const decks: { url: string; original?: string }[] = [
      ...files.filter(
        ({ url, contentType }) =>
          url.endsWith(".ttl") || /^(text\/turtle|application\/ld\+json)\b/.test(contentType ?? ""),
      ),
      ...(index ? trashEntries(trashIndexFrom(index.dataset)) : []).filter(({ original }) =>
        original.startsWith(new URL("slides/", client.storageUrl).href),
      ),
    ];
    const shown = await mapConcurrent(decks, async ({ url, original }) => {
      // One restored since the index was read is back at its own address.
      const file = (await client.readRdf(url)) ?? (original && (await client.readRdf(original)));
      if (!file && original) return [];
      const deck = file && parseDeck(url, file.dataset);
      if (!deck) throw new TypeError("Not a presentation");
      return deck.slides.flatMap(slidePictures);
    });
    return new Set(shown.flat());
  } catch {
    return undefined;
  }
}

/** Both Restore and Delete for ever refer to the same captured pair. A name
 * alone is never enough to adopt a different drawing at its old address. */
async function boardDrawing(client: DriveClient, entry: TrashEntry, record: TrashRecord) {
  const { url, original } = entry;
  const { parseScene } = await import("@jeswr/solid-drawing");
  const file = await client.readRdf(url);
  if (!file?.etag || file.etag !== entry.etag || file.etag.startsWith("W/"))
    throw new DriveError("conflict", 412, url);
  const stem = original.slice(0, -".ttl".length);
  const drawing = parseScene(original, file.dataset)?.sceneDocument;
  if (
    nameOf(url) !== nameOf(original) ||
    (drawing !== `${stem}.excalidraw` && drawing !== `${stem}.excalidraw.json`)
  )
    throw new DriveError("invalid-trash-record", 409, url);
  checkRecoveryVersion(record, file.etag);
  const versions = record.sourceVersions;
  const prefix = `[${JSON.stringify(drawing)},`;
  if (![...versions].some((version) => version.startsWith(prefix)))
    throw new BoardFilesKeptError(drawing);
  const current = await client.stat(drawing).catch((error: unknown) => {
    if (!isMissingItem(error)) throw error;
    return undefined;
  });
  // An interrupted permanent deletion can already have removed the drawing.
  if (!current)
    return { drawing, issue: record.status === "deleting" ? undefined : ("missing" as const) };
  const { etag } = current;
  if (!etag || !/^"[^"]*"$/.test(etag)) throw new BoardFilesKeptError(drawing);
  if (!versions.has(JSON.stringify([drawing, etag]))) return { drawing, issue: "changed" as const };
  return { drawing, canvas: { url: drawing, etag, ...discoveryOptions(current) } };
}

/** Check every part before retiring Restore, then check the exact tree Drive
 * will delete. Only derive addresses from the board and direct listings, never
 * from a saved record. A folder ETag need not reflect edits to its children. */
export async function prepareBoardFolders(
  client: DriveClient,
  descriptor: string,
  captured: ReadonlySet<string>,
  advance?: (previous: string, next: string) => Promise<void>,
) {
  const check = (url: string, etag: string | undefined) => {
    if (!etag || !/^"[^"]*"$/.test(etag) || !captured.has(JSON.stringify([url, etag])))
      throw new BoardFilesKeptError(url);
  };
  const folders: DriveItem[] = [];
  for (const ending of [".versions/", ".comments/"]) {
    const url = descriptor.slice(0, -".ttl".length) + ending;
    const folder = await client.stat(url).catch((error: unknown) => {
      if (!isMissingItem(error)) throw new BoardFilesKeptError(url);
    });
    if (!folder) continue;
    const children = await client.list(url).catch(() => {
      throw new BoardFilesKeptError(url);
    });
    await mapConcurrent(children, async (item) => {
      if (!isDirectChild(item.url, url)) throw new BoardFilesKeptError(item.url);
      const child = await client.stat(item.url).catch(() => {
        throw new BoardFilesKeptError(item.url);
      });
      check(item.url, child.etag);
      // Earlier records included every JSON file in this folder, even private notes.
      if (ending === ".comments/") {
        const { MAX_REMARK_BYTES, readRemark } = await import("../../../whiteboard/lib/comments");
        const file = await client.readLimited(item.url, MAX_REMARK_BYTES).catch(() => undefined);
        if (!file || !readRemark(item.url.slice(url.length), await file.text()))
          throw new BoardFilesKeptError(item.url);
      }
    });
    check(url, folder.etag);
    folders.push(folder);
  }
  return async () => {
    for (const { url, etag, verifyHeaders } of folders)
      await removeTrashItem(client, url, etag, verifyHeaders, {
        tree: {
          check,
          interrupted: async (next) => {
            await advance?.(JSON.stringify([url, etag]), JSON.stringify([url, next]));
          },
        },
      });
  };
}

/** Remove the remaining parts before the board so an interruption keeps a row to retry. */
async function removeBoardParts(
  client: DriveClient,
  driveRoot: string,
  entry: TrashEntry,
  captured: TrashRecord,
  /** The record as this deletion last wrote it. */
  changed: (record: TrashRecord) => void,
): Promise<void> {
  const { url, original } = entry;
  if (!isBoardOriginal(client, original)) return;
  validateOriginal(client, driveRoot, entry);
  if (!entry.etag) throw new BoardFilesKeptError(url);
  if (await exists(client, original)) {
    checkRecoveryVersion(captured, entry.etag);
    return;
  }
  const { drawing, canvas, issue } = await boardDrawing(client, entry, captured);
  // Only a fresh choice from the labelled row can discard the recovery
  // copy alone. Never extend that confirmation to any files beside the board.
  if (issue !== entry.boardIssue) throw new BoardFilesKeptError(drawing);
  if (issue) return;
  const approved = new Set(captured.sourceVersions);
  const clear = await prepareBoardFolders(client, original, approved, async (previous, next) => {
    await updateIndex(client, driveRoot, (index) => {
      const record = index.record(url);
      if (record.status !== "deleting" || !record.sourceVersions.delete(previous))
        throw new BoardFilesKeptError(url);
      record.sourceVersions.add(next);
      changed(record);
    });
  });
  const others: TrashEntry[] = [];
  // Persist the choice before removing any part. A retry can finish it, and Restore
  // can never bring back a descriptor that has already lost one of its parts.
  await updateIndex(client, driveRoot, (index) => {
    const record = index.record(url);
    // Only the selection made after this particular restore stopped can
    // supersede it. A purge never has that confirmation.
    if (
      record.restoredLocation &&
      (record.restoredLocation !== original ||
        (record.leaseOwner ?? original) !== entry.boardRestore ||
        ownerIsLive(record))
    )
      throw new BoardFilesKeptError(url);
    if (
      record.originalLocation !== original ||
      record.trashedAt?.getTime() !== entry.trashedAt.getTime() ||
      [...approved].some((version) => !record.sourceVersions.has(version))
    )
      throw new DriveError("conflict", 409, url);
    record.restoredLocation = undefined;
    record.leaseOwner = undefined;
    record.leaseUntil = undefined;
    record.status = "deleting";
    changed(record);
    for (const other of trashEntries(index))
      if (other.original === original && index.record(other.url).status !== "deleting")
        others.push(other);
  });
  // An earlier interrupted move may have left a separate recovery copy.
  for (const other of others) {
    slotOf(driveRoot, other);
    if (await exists(client, other.url)) return;
  }
  if (await exists(client, original)) return;
  if (canvas) await removeTrashItem(client, drawing, canvas.etag, canvas.verifyHeaders);
  await clear();
}

async function deleteForeverUnlocked(
  client: DriveClient,
  driveRoot: string,
  entries: readonly TrashEntry[],
): Promise<BatchResult<TrashEntry>> {
  const result: BatchResult<TrashEntry> = { done: [], failed: [] };
  const versions = new Map<string, string>();
  for (const entry of entries) {
    try {
      slotOf(driveRoot, entry);
      let captured!: TrashRecord;
      await requireTrashEntry(client, driveRoot, entry, false, undefined, (record) => {
        captured = record;
        versions.set(entry.url, recoveryIdentity(record));
      });
      const owner = captured.leaseOwner;
      let marker = await checkedRecoveryRecord(client, driveRoot, entry, owner);
      const archive = await capturePolicyArchive(client, entry.url);
      client.bindRecoveryPolicy?.(entry.url, archive);
      if (marker && isBoardOriginal(client, entry.original)) {
        await settleBoardMarker(client, driveRoot, entry, owner, marker, versions);
        marker = undefined;
      }
      const receipt = marker && recoveryIdentity(marker.record);
      await removeBoardParts(client, driveRoot, entry, captured, (record) =>
        versions.set(entry.url, recoveryIdentity(record)),
      );
      await removeTrashItem(client, entry.url, entry.etag, entry.verifyHeaders, {
        recheck: async () => {
          await recheckRecovery(client, driveRoot, entry, versions.get(entry.url), receipt);
        },
      });
      await removeRecoveryMarker(client, driveRoot, entry, owner, receipt);
      await removePolicyArchive(client, entry.url, archive);
      await removeEmptySlot(client, slotOf(driveRoot, entry));
      result.done.push(entry);
    } catch (error) {
      result.failed.push({ url: entry.url, error });
    }
  }
  return removeCompletedRecords(
    client,
    driveRoot,
    result,
    result.done.map((entry) => entry.url),
    versions,
  );
}

/** A missing descendant is a stale traversal, not proof the entry itself is gone. */
async function removeTrashItem(
  client: DriveClient,
  url: string,
  etag?: string,
  verifyHeaders?: ResourceAssertion["verifyHeaders"],
  options: {
    tree?: NonNullable<Parameters<DriveClient["remove"]>[1]>["tree"];
    recheck?: () => Promise<void>;
  } = {},
): Promise<void> {
  try {
    const current = await client.stat(url);
    etag ??= current.etag;
    verifyHeaders ??= current.verifyHeaders;
  } catch (error) {
    if (isMissingItem(error)) {
      await client.recheckDeletions?.();
      return;
    }
    throw error;
  }
  try {
    await client.remove(url, {
      recursive: true,
      ...(options.tree ? { tree: options.tree } : {}),
      ...(options.recheck && { commit: { rechecks: [options.recheck] } }),
      ...(etag !== undefined ? { ifMatch: etag } : {}),
      ...discoveryOptions({ verifyHeaders }),
    });
  } catch (error) {
    const cause = error instanceof DrivePartialFailureError ? error.cause : error;
    await recheckDeletionFailure(client, error);
    if (!isMissingItem(cause)) {
      if (!(await exists(client, url))) return;
      throw error;
    }
    if (!(await exists(client, url))) return;
    // Starting another traversal would replace every descendant's captured
    // validator, even when the approved top-level container is unchanged.
    throw new TrashTraversalChangedError(error);
  }
  if (await exists(client, url)) throw new DriveError("conflict", 409, url);
}

const DAY = 86_400_000;

/** Only an unambiguous HTTP date can establish a retention interval. */
export function podTime(headers: Headers, field: "date" | "last-modified" = "date"): number {
  const value = headers.get(field);
  const time = Date.parse(value ?? "");
  return new Date(time).toUTCString() === value ? time : Number.NaN;
}

/** The device can prompt a check. The pod must independently confirm both
 * ends of the interval on the very recovery file selected for deletion. */
async function boardExpired(
  client: DriveClient,
  entry: TrashEntry,
  days: number,
): Promise<boolean> {
  let age = Number.NaN;
  if (entry.etag)
    await client.stat(entry.url, {
      ifMatch: entry.etag,
      verifyHeaders: (headers) => {
        entry.verifyHeaders?.(headers);
        const start = Math.max(entry.trashedAt.getTime(), podTime(headers, "last-modified"));
        age = podTime(headers) - start;
      },
    });
  if (!Number.isFinite(age)) throw new BoardFilesKeptError(entry.url, entry.name);
  return age > Math.max(30, days) * DAY;
}

/** Missing members are stale traversal entries; other read failures remain retryable. */
async function aggregateListing(
  client: DriveClient,
  url: string,
  missing: Set<string>,
  onUnread?: (url: string, error: unknown) => void,
): Promise<DriveItem[]> {
  try {
    return await client.list(url);
  } catch (error) {
    if (isMissingItem(error)) missing.add(url);
    else if (onUnread) onUnread(url, error);
    else throw error;
    return [];
  }
}

/** Told of a folder a scan left out because it couldn't be read. Without it, the scan fails. */
interface ScanOptions {
  readonly onUnread?: (url: string, error: unknown) => void;
}

/** Delete items trashed more than `days` ago (max `limit` per run). Online only. */
export async function purgeExpired(
  client: DriveClient,
  driveRoot: string,
  options: { now?: Date; days?: number; limit?: number } = {},
): Promise<BatchResult<TrashEntry>> {
  const now = (options.now ?? new Date()).getTime();
  const days = options.days ?? 30;
  const cutoff = now - days * DAY;
  const done: TrashEntry[] = [];
  const failed: BatchResult<TrashEntry>["failed"] = [];
  const warnings: TrashIndexWarning[] = [];
  const entries = await listTrash(client, driveRoot, {
    forPurge: true,
    onInvalid: (error) => failed.push({ url: error.url, error }),
  });
  let remaining = options.limit ?? 50;
  const expired: TrashEntry[] = [];
  const flush = async () => {
    const batch = await deleteForever(client, driveRoot, expired);
    done.push(...batch.done);
    failed.push(...batch.failed);
    if (batch.warnings) warnings.push(...batch.warnings);
    // A board can lack recorded versions indefinitely. Leave it in Trash
    // without using a place needed for another eligible item.
    remaining -=
      expired.length -
      batch.failed.filter(({ error }) => error instanceof BoardFilesKeptError).length;
    expired.length = 0;
  };
  for (const entry of entries.filter(
    (entry) => entry.status !== "partial" && entry.trashedAt.getTime() < cutoff,
  )) {
    if (remaining <= 0) break;
    try {
      if (!isBoardOriginal(client, entry.original) || (await boardExpired(client, entry, days)))
        expired.push(entry);
    } catch (error) {
      failed.push({ url: entry.url, error });
    }
    if (expired.length >= remaining) await flush();
  }
  if (expired.length) await flush();
  return { done, failed, ...(warnings.length ? { warnings } : {}) };
}

// ---------------------------------------------------------------- recent

/**
 * Breadth-first scan for recently modified files (04-drive §5.4, the
 * `!caps.serverSearch` path): max depth 4, max 400 containers, 8 concurrent.
 */
export async function recentFiles(
  client: DriveClient,
  roots: readonly string[],
  options: ScanOptions & {
    maxDepth?: number;
    maxContainers?: number;
    concurrency?: number;
    limit?: number;
  } = {},
): Promise<(DriveItem & { folder: string })[]> {
  const maxDepth = options.maxDepth ?? 4;
  const maxContainers = options.maxContainers ?? 400;
  const concurrency = options.concurrency ?? 8;
  const files: (DriveItem & { folder: string; modified: Date })[] = [];
  const seen = new Set<string>();
  const missing = new Set<string>();
  let frontier = roots.map((url) => ({ url, depth: 0 }));
  let visited = 0;
  while (frontier.length > 0 && visited < maxContainers) {
    const batch = frontier.splice(0, Math.min(concurrency, maxContainers - visited));
    visited += batch.length;
    const listings = await Promise.all(
      batch.map(({ url, depth }) =>
        // The places asked for must be readable; a folder inside them may be left out.
        aggregateListing(client, url, missing, depth > 0 ? options.onUnread : undefined).then(
          (items) => ({ url, depth, items }),
        ),
      ),
    );
    const next: { url: string; depth: number }[] = [];
    for (const { url, depth, items } of listings) {
      for (const item of items) {
        // The document that a shortcut stands for is found where its app keeps it.
        if (isHidden(item) || isShortcut(item.url) || seen.has(item.url)) continue;
        seen.add(item.url);
        if (item.kind === "folder" && !item.workbook) {
          if (depth + 1 <= maxDepth) next.push({ url: item.url, depth: depth + 1 });
        } else if (item.modified) {
          files.push({ ...item, folder: url, modified: item.modified });
        }
      }
    }
    frontier = [...frontier, ...next];
  }
  return files
    .sort((a, b) => b.modified.getTime() - a.modified.getTime())
    .slice(0, options.limit ?? 50);
}

interface NameSearchOptions extends ScanOptions {
  readonly limit?: number;
  /** Hears of every file and folder the scan meets, whatever its name. */
  readonly onItem?: (item: DriveItem & { folder: string }) => void;
  /** Told when there are more folders, or more matches, than one search takes. */
  readonly onPartial?: () => void;
}

/** Name search within the Drive tree (local scan; 04-drive §4.10). */
export async function searchByName(
  client: DriveClient,
  root: string,
  query: string,
  options: NameSearchOptions = {},
): Promise<(DriveItem & { folder: string })[]> {
  const words = queryWords(query);
  if (words.length === 0) return [];
  const out: (DriveItem & { folder: string })[] = [];
  const missing = new Set<string>();
  const frontier = [root];
  let visited = 0;
  while (frontier.length > 0 && visited < 400) {
    const batch = frontier.splice(0, 8);
    visited += batch.length;
    const listings = await Promise.all(
      batch.map((url) =>
        aggregateListing(client, url, missing, url === root ? undefined : options.onUnread).then(
          (items) => ({ url, items }),
        ),
      ),
    );
    for (const { url, items } of listings) {
      for (const item of items) {
        if (isHidden(item) || isShortcut(item.url)) continue;
        if (item.kind === "folder" && !item.workbook) frontier.push(item.url);
        options.onItem?.({ ...item, folder: url });
        if (matchesWords(item.name, words)) out.push({ ...item, folder: url });
      }
    }
  }
  const limit = options.limit ?? 100;
  const found = out.filter((item) => !missing.has(item.url));
  if (frontier.length > 0 || found.length > limit) options.onPartial?.();
  return found.slice(0, limit);
}

export interface TreeSurvey {
  /** Bytes used by files, hidden names included: trash counts. */
  readonly bytes: number;
  /** Files and folders met, hidden names left out. */
  readonly files: number;
  readonly folders: number;
  /** Some folders were not read, so the counts and size are the least there is. */
  readonly partial: boolean;
  /** The files changed last, newest first. */
  readonly recent: readonly (DriveItem & { folder: string })[];
}

/**
 * One walk of a tree for everything its front page shows: space used and the latest files. A
 * folder inside it that may not be read is left out; the tree's own top must be readable.
 */
export async function surveyTree(
  client: DriveClient,
  root: string,
  options: { maxContainers?: number; recent?: number; samples?: ReadonlySet<string> } = {},
): Promise<TreeSurvey> {
  const maxContainers = options.maxContainers ?? 400;
  let bytes = 0;
  let files = 0;
  let folders = 0;
  let recent: (DriveItem & { folder: string; modified: Date })[] = [];
  const frontier = [{ url: root, hidden: false }];
  let visited = 0;
  const missing = new Set<string>();
  let refused = false;
  while (frontier.length > 0 && visited < maxContainers) {
    const batch = frontier.splice(0, Math.min(8, maxContainers - visited));
    visited += batch.length;
    const listings = await Promise.all(
      batch.map(({ url, hidden }) =>
        aggregateListing(client, url, missing)
          .catch((error: unknown) => {
            if (url === root || !(error instanceof DriveError && error.kind === "forbidden"))
              throw error;
            refused = true;
            return [];
          })
          .then((items) => ({ url, hidden, items })),
      ),
    );
    for (const { url, hidden: inHidden, items } of listings) {
      for (const item of items) {
        const hidden = inHidden || isHidden(item);
        if (!hidden) item.kind === "folder" ? folders++ : files++;
        if (item.kind === "folder") frontier.push({ url: item.url, hidden });
        else {
          // Samples can be opened and downloaded at their full size but take no storage.
          if (!options.samples?.has(item.url)) bytes += item.size ?? 0;
          if (!hidden && item.modified && !isShortcut(item.url))
            recent.push({ ...item, folder: url, modified: item.modified });
        }
      }
    }
    recent = recent
      .sort((a, b) => b.modified.getTime() - a.modified.getTime())
      .slice(0, options.recent ?? 8);
  }
  return { bytes, files, folders, partial: refused || frontier.length > 0, recent };
}

/** Bytes used by files under `root` (hidden names included: trash counts). */
export async function measureUsage(
  client: DriveClient,
  root: string,
  options: { maxContainers?: number } = {},
): Promise<number> {
  return (await surveyTree(client, root, options)).bytes;
}
