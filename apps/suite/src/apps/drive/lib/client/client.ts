// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
/**
 * The Drive screens' storage seam. Screens and operations only see
 * {@link DriveClient}; this module implements it over Solid LDP with an
 * injected (authenticated) `fetch`. It is the interim adapter until the SDK
 * `StorageClient` (ADR-003) and the DRV-00 model land, at which point the
 * implementation swaps and the interface stays.
 */

import { fetchRdf, parseRdf, RdfFetchError } from "@jeswr/fetch-rdf";
import { serialize } from "@jeswr/rdf-serialize";
import { parseWacAllow } from "@jeswr/storage-capabilities";
import { Container, Resource } from "@solid/object";
import { DataFactory, Store } from "n3";
import { mapConcurrent } from "../../../../lib/parallel";
import { isStrongEtag } from "../../../../lib/strong-etag";
import { wacView } from "../../../../lib/wac-view";
import { nameOf, parentOf } from "../files/paths";
import { resolveContentType } from "../files/resolve-content-type";
import { DriveResource } from "../model/model";
import { canWriteFromWacAllow } from "../open-with/docs";
import {
  type AccessBinding,
  type AccessLook,
  type AccessState,
  accessControl,
  accessGains,
  bindAccess,
  type ConfirmAccess,
  DriveAccessChangedError,
  DriveAccessError,
  type EndpointCapture,
  type OwnAccess,
  ownAccessGuards,
  policyOwner,
  privateAcl,
  readingAhead,
  requireAccess,
  resourceDiscoveryOptions,
  samePolicy,
  type VerifyAccess,
} from "./access";
import {
  type ArchivedAcl,
  ancestorGuard,
  type ContainerPolicy,
  type FolderHistory,
  policyArchiveOf,
  requirePolicy,
} from "./ancestors";
import { discardVersion, ownsEmptyContainer } from "./cleanup";
import {
  askVersion,
  assertVersion,
  type CommitChecks,
  type CommitEffects,
  Compensation,
  checkIdentity,
  commitHttp,
  commitIrreversible,
  finalPolicyChecks,
  type PolicyIdentity,
  type ResourceAssertion,
  type ResourceIdentity,
  requireResourceAssertion,
  settleTogether,
} from "./commit";
import { containerVersions } from "./container-versions";
import {
  DriveDeletePendingError,
  deletionControl,
  isDeletionFailure,
  rethrowPendingDeletion,
} from "./deletion";
import {
  type DescriptionPatch,
  DriveDescriptionError,
  type FileDescription,
  fileDescriptions,
  verifyDescriptionLink,
} from "./file-description";
import { protectionLedger } from "./protection-ledger";
import { containerData, containsGraph, isomorphicGraph, relocate, sameGraph } from "./rdf";
import {
  BYTE_READ_BACK_LIMIT,
  holdsBytes,
  isRdf,
  RDF_READ_BACK_LIMIT,
  readBackTooLarge,
  storedValidator,
} from "./read-back";
import { alreadyBridged, bridgeServerGaps, isCheckedTag } from "./server-gaps";
import { sourceOperation } from "./source-operations";
import { withWorkbook } from "./workbook";

export type { ContainerPolicy } from "./ancestors";
export { policyArchiveOf } from "./ancestors";
export { DriveDeletePendingError } from "./deletion";
export { BYTE_READ_BACK_LIMIT, RDF_READ_BACK_LIMIT } from "./read-back";

/** Resolve historical ancestor requirements, falling back to verified owner-only access. */
export interface AncestorPolicy {
  readonly kind: "protect-ancestors";
}
export type WritePolicy = AncestorPolicy | Extract<ContainerPolicy, { kind: "owner-only" }>;
export interface PreservePolicy {
  readonly kind: "preserve-source";
}
export type MovePolicy = PreservePolicy | { readonly kind: "confirm-move" };
export interface DeleteIntent extends ResourceAssertion {
  /** A weak validator alone cannot show that this record is still in the index. */
  readonly dataset: Store;
  /** A slow final check must not outlive the lease that authorized it. */
  readonly verifyLease: () => void;
  /** Only the transfer's own heartbeat can justify rechecking a failed index condition. */
  readonly renewed?: (cause: unknown) => boolean;
}
type BeforeDelete = () => Promise<void> | Promise<DeleteIntent>;

/** The suite apps whose documents Drive lists by title. */
export type DocumentApp = "docs" | "notes" | "sheets" | "slides";

/** One row in a Drive listing. */
export interface DriveItem {
  readonly url: string;
  readonly name: string;
  readonly kind: "folder" | "file";
  /** A validated Sheets workbook; still a folder for whole-container operations. */
  readonly workbook?: true;
  /**
   * A direct child of Sheets whose workbook metadata couldn't be read. It stays a browsable
   * folder, but rename and move stay off, as for a workbook, until a later read settles it.
   */
  readonly workbookUnknown?: true;
  /** A document another suite app made: it opens there, and `name` is its title. */
  readonly app?: DocumentApp;
  /**
   * This file only stands for a document, which is at this address: `app`, `name` and `modified`
   * are the document's, `url` is the file that puts it in this folder.
   */
  readonly target?: string;
  /** That document's first words, when reading its title gave them. */
  readonly excerpt?: string;
  readonly contentType?: string;
  readonly size?: number;
  readonly modified?: Date;
  readonly etag?: string;
  readonly verifyHeaders?: ResourceAssertion["verifyHeaders"];
  /** A durable own-ACL requirement is still awaiting verification. */
  readonly protectionRequired?: true;
}

export interface WriteOptions {
  readonly contentType: string;
  /** Rewritten restore: install the archived source ACL before any payload. */
  readonly restoreFrom?: ResourceIdentity & {
    /** Keep-both already has the bytes to recover. Only read the source identity and ACL. */
    readonly recoveryBody?: Blob;
  };
  /** `"*"`: fail with {@link DriveConflictError} when the target exists. */
  readonly ifNoneMatch?: "*";
  /** Overwrite only this version. */
  readonly ifMatch?: string;
  /** The graph on which a weakly versioned index replacement was based. */
  readonly previousIndex?: Store;
  readonly verifyHeaders?: ResourceAssertion["verifyHeaders"];
}

export interface MoveResult {
  readonly url: string;
  /** Identity of the copied version, captured inside the move. */
  readonly etag?: string;
  readonly verifyHeaders?: ResourceAssertion["verifyHeaders"];
  readonly children?: readonly string[];
  /** Every copied identity and the final container memberships verified by the move. */
  readonly tree?: readonly MoveResource[];
}

export interface MoveResource {
  readonly url: string;
  readonly etag: string;
  readonly verifyHeaders?: ResourceAssertion["verifyHeaders"];
  readonly children?: readonly string[];
}

export interface DriveClient {
  readonly storageUrl: string;
  /** Run one logical operation with a scoped client that already owns these URLs. */
  exclusive?<T>(
    urls: readonly string[],
    work: (client: DriveClient) => Promise<T>,
    watch?: TransferWatch,
  ): Promise<T>;
  readonly confirmAccess?: ConfirmAccess;
  /** Bind recovery and survivor access across a multi-step restore. */
  bindAccess?(from: string, to: string): Promise<Pick<AccessBinding, "recheck">>;
  /** Pin the policy archive captured at Restore preflight, including its absence. */
  bindRecoveryPolicy?(
    url: string,
    captured:
      | {
          readonly content: string;
          readonly etag: string | undefined;
          readonly verifyHeaders?: ResourceAssertion["verifyHeaders"];
        }
      | undefined,
  ): void;
  /** Children of a folder (hidden dot-names included; the UI filters them). */
  list(folderUrl: string, options?: { signal?: AbortSignal }): Promise<DriveItem[]>;
  /** Metadata for one item (HEAD), optionally conditional on the expected version. */
  stat(
    url: string,
    options?: { ifMatch: string; readonly verifyHeaders?: ResourceAssertion["verifyHeaders"] },
  ): Promise<DriveItem>;
  read(url: string, options?: ReadOptions): Promise<Blob>;
  /**
   * The body when it is at most `limit` bytes, else `undefined`. Checks Content-Length first and
   * stops reading at the cap, so an oversized or lying response never fills memory.
   */
  readLimited(
    url: string,
    limit: number,
    options?: { readonly signal?: AbortSignal },
  ): Promise<Blob | undefined>;
  /** Bytes and validator from the same GET, for subsequent conditional deletion. */
  readVersion(
    url: string,
    options?: { readonly signal?: AbortSignal },
  ): Promise<{
    body: Blob;
    etag?: string;
    /** The GET's Content-Type, including its declared charset. */
    contentType?: string;
    /** The GET's effective user write permission, when advertised. */
    writable?: boolean;
    readonly verifyHeaders?: ResourceAssertion["verifyHeaders"];
    /** The same discovery as JSON, for a save queued offline (sst-8xm.74.1). */
    readonly discovery?: EndpointCapture;
  }>;
  /** Rebuild the check for a discovery captured by readVersion, when a queued save replays. */
  discoveryVerifier(url: string, capture: EndpointCapture): ResourceAssertion["verifyHeaders"];
  /** Parsed RDF and its validator; `undefined` when the resource does not exist. */
  readRdf(
    url: string,
  ): Promise<
    | { dataset: Store; etag?: string; readonly verifyHeaders?: ResourceAssertion["verifyHeaders"] }
    | undefined
  >;
  write(
    url: string,
    body: Blob | string,
    options: WriteOptions,
    policy: WritePolicy,
  ): Promise<{ etag?: string }>;
  createFolder(url: string, policy: ContainerPolicy): Promise<void>;
  /** Establish owner-only default access before writing the Trash index or bytes. */
  prepareTrash(
    url: string,
    policy: Extract<ContainerPolicy, { kind: "owner-only" }>,
  ): Promise<void>;
  /** Merge surviving container data and restore the policy for a recreated container. */
  mergeContainer(
    from: string,
    to: string,
    policy: PreservePolicy,
    options?: {
      readonly ifMatch?: string;
      readonly verifyHeaders?: ResourceAssertion["verifyHeaders"];
      readonly sourceGuards?: readonly ResourceIdentity[];
    },
  ): Promise<
    Pick<AccessBinding, "recheck"> & {
      readonly disarm: readonly Compensation[];
      readonly source?: ResourceIdentity;
      readonly destination: ResourceIdentity;
      /** Verify just this branch while restoring a child, then include it
       * again when verifying the complete folder. */
      readonly child?: <T>(work: (client: DriveClient) => Promise<T>) => Promise<T>;
    }
  >;
  /** Copy a file (folders: recursive). Fails with a conflict when `to` exists. */
  copy(
    from: string,
    to: string,
    policy: PreservePolicy,
    options?: {
      readonly ifMatch?: string;
      readonly verifyHeaders?: ResourceAssertion["verifyHeaders"];
      readonly sourceGuards?: readonly ResourceIdentity[];
      readonly watch?: TransferWatch;
    },
  ): Promise<void>;
  /** Move = copy + verified, conditional delete; returns the copied identity. */
  move(
    from: string,
    to: string,
    policy: MovePolicy,
    options?: {
      /** Source version approved by the caller; never refreshed during retries. */
      ifMatch?: string;
      readonly verifyHeaders?: ResourceAssertion["verifyHeaders"];
      /** A Trash intent supplies the index receipt to verify at each DELETE. */
      beforeDelete?: BeforeDelete;
      privateOwner?: string;
      archiveContainers?: (archive: string) => Promise<void>;
      /** Approved ancestor versions, retained through partial-tree recovery. */
      readonly sourceGuards?: readonly ResourceIdentity[];
      readonly watch?: TransferWatch;
    },
  ): Promise<MoveResult>;
  /** `ifMatch` binds files and recursive roots to the approved version. */
  remove(
    url: string,
    options?: {
      recursive?: boolean;
      ifMatch?: string;
      readonly verifyHeaders?: ResourceAssertion["verifyHeaders"];
      /** A caller with an earlier inventory can restrict this exact traversal.
       * Only receipts for our own child removals may advance the parent. */
      readonly tree?: {
        check(url: string, etag: string | undefined): void;
        interrupted(etag: string): Promise<void>;
      };
      commit?: CommitChecks &
        Pick<CommitEffects, "disarm"> & {
          /** Pre-hydrated survivor identities checked immediately before DELETE. */
          readonly survivors?: readonly ResourceIdentity[];
          /** Partial Restore compared these bytes at both the target and the first survivor. */
          readonly comparedBody?: Blob | undefined;
          /** The same Restore record protects missing files and duplicates. */
          readonly recoveryIndex?: DeleteIntent | undefined;
        };
    },
  ): Promise<void>;
  /**
   * Re-read durable deletion guards on load or Retry without sending DELETE. `onRecheck` hears
   * each item that was waiting, whether or not its deletion has finished.
   */
  recheckDeletions?(onRecheck?: (url: string) => void): Promise<readonly string[]>;
}

/** Follow a transfer. Stop between items without interrupting a conditional write. */
export interface TransferWatch {
  /** Before removal, undo the copy. Once a source is gone, preserve recovery instead. */
  readonly signal?: AbortSignal;
  readonly onStage?: (progress: {
    readonly stage:
      | "storage"
      | "listing"
      | "reading"
      | "preparing"
      | "checking"
      | "sharing"
      | "confirming"
      | "confirming-sharing"
      | "recovering"
      | "undoing"
      | "securing";
    readonly done: number;
    readonly total?: number;
  }) => void;
  readonly onProgress?: (progress: {
    readonly done: number;
    readonly total: number;
    /** The item being copied, while the copy is in progress. */
    readonly item?: string;
    /** All copies are present. A stop now keeps the ones already moved. */
    readonly removing: boolean;
    readonly removed?: number;
  }) => void;
}

function cleanupProgress(
  watch: TransferWatch | undefined,
  stage: "undoing" | "securing",
  total: number,
) {
  let done = 0;
  return () => {
    try {
      watch?.onStage?.({ stage, done: ++done, total });
    } catch {
      // A failing progress display must never interrupt recovery.
    }
  };
}

export type DriveErrorKind =
  | "conflict"
  | "not-found"
  | "forbidden"
  | "unauthenticated"
  | "failed"
  | "invalid-listing"
  | "missing-validator"
  | "upload-not-certified"
  | "partial-failure"
  | "invalid-trash-record";

export interface ReadOptions {
  /** Cancels the request and the body read. */
  readonly signal?: AbortSignal;
  /**
   * Most bytes to read: a larger Content-Length is refused before the body is read, and the
   * body read stops at the cap. Either way the read rejects with {@link ReadLimitError}.
   */
  readonly limit?: number;
  /**
   * Read as `readLimited` does: the URL and the final response must be in the signed-in
   * storage and redirects are refused. For bytes handed to the OS (native saves).
   */
  readonly ownStorage?: boolean;
}

/** A bounded read found a body over its `limit`. */
export class ReadLimitError extends Error {
  constructor(readonly url: string) {
    super(`Larger than the read limit at ${url}`);
    this.name = "ReadLimitError";
  }
}

export class DriveError extends Error {
  constructor(
    readonly kind: DriveErrorKind,
    readonly status: number,
    readonly url: string,
  ) {
    super(`${kind} (${status}) at ${url}`);
    this.name = "DriveError";
  }
}

/** The PUT succeeded without a receipt and its stored content could not be verified. */
export class DriveUploadError extends DriveError {
  constructor(
    url: string,
    readonly tooLarge: boolean,
  ) {
    super("upload-not-certified", 409, url);
    this.name = "DriveUploadError";
    this.message = tooLarge
      ? "Your storage didn't confirm this upload, and the file is too large to check. Try a smaller file or a different storage."
      : "Your storage didn't confirm this upload, and the stored file couldn't be verified. Check your storage before retrying.";
  }
}

export function isMissingItem(error: unknown): boolean {
  return error instanceof DriveError && (error.status === 404 || error.status === 410);
}

/** Copies retained for recovery; a rejected DELETE may have reached the server. */
export class DrivePartialFailureError extends DriveError {
  constructor(
    url: string,
    readonly deletedSources: readonly string[],
    /** Not confirmed deleted; verify these URLs before recovery. */
    readonly unverifiedSources: readonly string[],
    readonly retainedDestinations: readonly string[],
    override readonly cause: unknown,
    /** Preserve the upload's verification failure if retaining recovery copies also fails. */
    readonly uploadFailure?: DriveUploadError,
  ) {
    super("partial-failure", 409, url);
    this.name = "DrivePartialFailureError";
  }
}

/** An LDP member must name exactly one direct child, without URL aliases. */
function validateMember(container: string, member: string): void {
  try {
    const parent = new URL(container);
    const child = new URL(member);
    const suffix = child.pathname.slice(parent.pathname.length).replace(/\/$/, "");
    if (
      child.origin !== parent.origin ||
      child.username ||
      child.password ||
      !container.endsWith("/") ||
      !child.pathname.startsWith(parent.pathname) ||
      !suffix ||
      suffix.includes("/") ||
      /%2f|%5c/i.test(suffix) ||
      child.search ||
      child.hash ||
      child.href !== member
    )
      throw new Error("invalid container member");
  } catch {
    throw new DriveError("invalid-listing", 409, member);
  }
}

interface SourceSnapshot {
  readonly url: string;
  readonly etag: string | undefined;
  readonly children: readonly SourceSnapshot[] | undefined;
  readonly body?: Blob;
  readonly description?: FileDescription;
  readonly contentType?: string;
  readonly data?: Store;
  readonly access: AccessState;
  readonly verifyHeaders: NonNullable<CommitChecks["verifyHeaders"]>;
  readonly demo?: boolean;
  readonly binding?: AccessBinding;
  inheritedAccess?: OwnAccess;
  targetAccess?: OwnAccess;
}

interface CreatedResource {
  readonly url: string;
  readonly source: SourceSnapshot;
  etag: string | undefined;
  /** Until the payload PUT succeeds our only receipt is for an empty file. */
  payload?: Blob | string;
  /** Certifies this copy and permits making it private, never deleting or clearing it. */
  described?: { etag: string; description: FileDescription };
  data?: Store;
  protection?: OwnAccess;
  ownAcl?: AccessState["own"];
}

/** Payload and MIME data are hydrated before the final HTTP commit boundary. */
interface PayloadWrite extends RequestInit {
  readonly method: "PUT";
  readonly body: Blob | string;
  readonly headers: Record<string, string> & { "content-type": string };
}

interface RemovalIdentity extends ResourceAssertion {
  readonly contentChecks: readonly (() => Promise<void>)[];
}

interface AccessCheck {
  binding: Pick<AccessBinding, "recheck" | "retire" | "identities"> &
    Partial<Pick<AccessBinding, "verifyEndpoint">>;
  compensation?: Compensation;
  until?: string;
  /** The final conditional HTTP read alone checks the whole receipt. */
  readonly receiptOnly?: boolean;
}
type PolicyArchiveSnapshot = {
  readonly content: string;
  readonly etag: string | undefined;
  readonly verifyHeaders?: ResourceAssertion["verifyHeaders"];
};
type AccessScope = Set<AccessCheck> & {
  /** Creation receipts for folders above this file, advanced only by our writes. */
  parents?: readonly ResourceAssertion[];
  history?: FolderHistory;
  archives?: Map<string, PolicyArchiveSnapshot | null>;
  /** Renewals and partial-failure bookkeeping must never adopt a changed index ACL. */
  indexes?: Map<string, OwnAccess>;
  /** While transferring a child, the final HTTP checks can verify its
   * captured access path directly, without a second discovery walk. */
  branch?: {
    endpoints: readonly string[];
    verify: (look: AccessLook) => Promise<void>;
    bound: (binding: AccessBinding) => void;
    policies: () => readonly OwnAccess[];
  };
};
function branchLinks(scope: AccessScope, target: string, copy?: string) {
  return (scope.branch?.endpoints ?? [])
    .filter((url) => url !== target && url !== copy)
    .map((url) => ({
      url,
      verifyHeaders: (headers: Headers) => verifyScopeHeaders(scope, url, headers),
    }));
}
function scopePolicyGuards(scope: AccessScope): readonly PolicyIdentity[] {
  return [...scope].flatMap((check) => check.binding.identities);
}

function compensationsFor(scope: AccessScope, url: string): Compensation[] {
  return [...scope].flatMap((check) =>
    check.until === url && check.compensation ? [check.compensation] : [],
  );
}

function retireScope(scope: AccessScope, url: string): void {
  for (const check of scope) check.binding.retire(url);
}

function verifyScopeHeaders(scope: AccessScope, url: string, headers: Headers): undefined {
  scope.indexes?.get(url)?.verifyResourceHeaders?.(headers);
  for (const check of scope) check.binding.verifyEndpoint?.(url, headers);
}

const DISCOVERY_MS = 60_000;
const RECHECKED_AT_ONCE = 8;
async function recheckScope(
  scope: AccessScope,
  look: AccessLook = new Map(),
  progress?: (done: number, total: number) => void,
): Promise<void> {
  const checks = [...scope];
  // A folder has a check for each item in it. Several are read at once, and all of those have
  // ended before the first that failed is rolled back.
  for (let at = 0; at < checks.length; at += RECHECKED_AT_ONCE) {
    const some = checks.slice(at, at + RECHECKED_AT_ONCE);
    const results = await Promise.allSettled(some.map(({ binding }) => binding.recheck(look)));
    const failed = results.findIndex(({ status }) => status === "rejected");
    if (failed < 0) {
      progress?.(at + some.length, checks.length);
      continue;
    }
    await some[failed]?.compensation?.rollback();
    throw (results[failed] as PromiseRejectedResult).reason;
  }
}

function snapshots(source: SourceSnapshot): SourceSnapshot[] {
  return [source, ...(source.children ?? []).flatMap(snapshots)];
}
function sourceUrls(source: SourceSnapshot): string[] {
  return snapshots(source).map((node) => node.url);
}

/** If a transfer needs private recovery, retain the description even when
 * its original endpoint is gone or can no longer be trusted. */
async function recoveryDescription(source: SourceSnapshot) {
  return source.description?.data.size
    ? [
        {
          body: await serialize([...source.description.data]),
          type: "text/turtle",
          suffix: "-description.ttl",
        },
      ]
    : [];
}

/** Preserve complete own ACLs, and take inherited grants from the same binding
 * that checks them. A fresh effective-policy read must never replace a capture.
 */
function capturedAccess(source: SourceSnapshot): AccessState {
  return source.access.status === "none" && !source.access.demo
    ? { status: "known", policy: (source.binding as AccessBinding).source }
    : source.access;
}

function errorFor(status: number, url: string): DriveError {
  const kind: DriveErrorKind =
    status === 428
      ? "missing-validator"
      : status === 409 || status === 412
        ? "conflict"
        : status === 404 || status === 410
          ? "not-found"
          : status === 403
            ? "forbidden"
            : status === 401
              ? "unauthenticated"
              : "failed";
  return new DriveError(kind, status, url);
}

export { nameOf, parentOf } from "../files/paths";

function itemFromResource(resource: Resource, knownType: string | undefined): DriveItem {
  const contentType = resource.isContainer
    ? undefined
    : resolveContentType(nameOf(resource.id), knownType, resource);
  const size = (() => {
    try {
      return resource.size;
    } catch {
      return undefined;
    }
  })();
  const modified = new DriveResource(resource.id, resource.dataset, DataFactory).modifiedAt;
  return {
    url: resource.id,
    name: nameOf(resource.id),
    kind: resource.isContainer ? "folder" : "file",
    ...(contentType ? { contentType } : {}),
    ...(size !== undefined && !resource.isContainer ? { size } : {}),
    ...(modified && Number.isFinite(modified.getTime()) ? { modified } : {}),
  };
}

/** A target's headers cannot say whether it is another resource's absent ACL.
 * Discover the storage namespace before ordinary mutations, rather than relying
 * on which access panes this client happened to open. Custom endpoints may live
 * outside their protected resource's folder. Incomplete discovery fails closed.
 * This is preflight hydration; commitHttp still owns every final identity check.
 */
export async function discoverContentTargets(
  http: typeof fetch,
  storageUrl: string,
  access: ReturnType<typeof accessControl>,
  targets: readonly string[],
  watch?: TransferWatch,
): Promise<void> {
  for (const target of targets) access.assertContentDestination(target);
  const requireDiscovery = (url: string, headers: Headers): string => {
    if (
      !access.discover(url, headers, true) &&
      headers.get("x-solid-demo-access-control") !== "none"
    )
      throw new DriveAccessError("Missing access-control discovery (expose Link through CORS)");
    return headers.get("link") ?? "";
  };
  const head = async (url: string): Promise<Headers> => {
    const response = await http(url, { method: "HEAD", cache: "no-store" });
    if (!response.ok) throw errorFor(response.status, url);
    requireDiscovery(url, response.headers);
    return response.headers;
  };
  const list = async (folder: string) => {
    const current = await fetchRdf(folder, {
      fetch: (input, init) => http(input, { ...init, cache: "no-store" }),
    });
    const { headers } = current.response;
    const links = requireDiscovery(folder, headers);
    // A partial containment page cannot prove that a candidate is ordinary
    // content. Do not silently omit resources beyond the first page.
    for (const link of links.matchAll(/<([^>]*)>\s*((?:;\s*[^,]*)*)/g)) {
      const rel = /;\s*rel\s*=\s*(?:"([^"]*)"|([^;\s]+))/i.exec(link[2] as string);
      if ((rel?.[1] ?? rel?.[2] ?? "").split(/\s+/).includes("next"))
        throw new DriveAccessError("Incomplete containment discovery");
    }
    const members = [...new Container(folder, current.dataset, DataFactory).contains];
    for (const child of members) validateMember(folder, child.id);
    return { headers, members: members.map(({ id }) => id) };
  };
  /** Discover one item, and the members of a folder whose HEAD and listing agree. */
  let visited = 0;
  const visit = async (url: string, known?: Headers): Promise<string[]> => {
    watch?.signal?.throwIfAborted();
    const [headers, listing] = await Promise.allSettled([
      known ?? head(url),
      url.endsWith("/") ? list(url) : undefined,
    ]);
    if (headers.status === "rejected") throw headers.reason;
    if (listing.status === "rejected") throw listing.reason;
    watch?.onStage?.({ stage: "storage", done: ++visited });
    if (!listing.value) return [];
    access.captureEndpoint(url, headers.value)(listing.value.headers);
    return listing.value.members;
  };
  try {
    const root = await head(storageUrl);
    // Every item is still visited, but a level at a time: one request in a row per item made
    // each write wait longer the more the pod held. Eight at once, so at most sixteen requests.
    if (root.get("x-solid-demo-access-control") !== "none")
      for (let urls = await visit(storageUrl, root); urls.length; )
        urls = (await mapConcurrent(urls, (url) => visit(url))).flat();
  } catch (cause) {
    watch?.signal?.throwIfAborted();
    throw new DriveAccessError(
      cause,
      "Drive could not discover the storage's access-control resources. Retry once its contents can be read.",
    );
  }
  for (const target of targets) access.assertContentDestination(target);
}

/** A Whiteboard description shares its name with a drawing that stays in place. */
export function isBoardOriginal(
  client: Pick<DriveClient, "storageUrl">,
  original: string,
): boolean {
  const boards = new URL("whiteboards/", client.storageUrl).href;
  return original.startsWith(boards) && /^[^/]+\.ttl$/.test(original.slice(boards.length));
}

export function createSolidDriveClient(options: {
  storageUrl: string;
  fetch: typeof globalThis.fetch;
  confirmAccess?: ConfirmAccess;
  webId?: string;
  /** Automatic listings may repair recorded protection unless provisioning is disabled. */
  provision?: boolean;
  onPrivateFolder?: (url: string) => void;
  onProtectionChange?: (url: string) => void;
}): DriveClient {
  const { storageUrl } = options;
  const bridge = bridgeServerGaps(options.fetch);
  const view = wacView(bridge, storageUrl);
  // Access read before a write of our own says nothing about access after it.
  const http = alreadyBridged(async (input, init) => {
    const reads = !(input instanceof Request) && /^(GET|HEAD)$/i.test(init?.method ?? "GET");
    // The browser may answer even a no-cache request with a stored body
    // after a weak 304. Such a body cannot prove what we are about to delete.
    if (reads) return view(input, { cache: "no-store", ...init });
    try {
      return await view(input, init);
    } finally {
      access.looks.forget();
    }
  }, bridge);
  // Some servers count access documents as part of the folder they are in, so writing one gives
  // that folder a new version, as writing a file in it does.
  const access = accessControl(http, storageUrl, {
    prepare: (url, parents) => versions.prepare(url, parents),
    committed: (parents, response) => versions.committed(parents, response),
  });
  const ledger = protectionLedger(http);
  const deletion = deletionControl(http, errorFor);
  const descriptions = fileDescriptions(storageUrl, http, access, errorFor);
  const protection = async (url: string): Promise<{ protectionRequired?: true }> =>
    (await ledger.get(url)) ? { protectionRequired: true } : {};
  /** For each operation in progress, until when the walk of the pod at its start may be used. */
  const discoveries = new WeakMap<DriveClient, { until: number; watch?: TransferWatch }>();
  let owner = options.webId;
  // Scoped to this authenticated client; listings retain their declared metadata for HEAD users.
  const resources = new Map<string, Resource>();
  const responseTypes = new Map<string, string>();
  const versions = containerVersions(http, access.captureEndpoint);
  // Supplemental identities follow the same invariant as the mutation target:
  // captured version AND synchronous endpoint assertion, with all I/O pre-hydrated.
  const finalIdentity = (
    identity: ResourceIdentity,
    verifyHeaders: NonNullable<CommitChecks["verifyHeaders"]>,
  ) => {
    const captured = requireResourceAssertion(identity, errorFor);
    return {
      ...versions.identity(captured),
      verifyHeaders: (headers: Headers): undefined => {
        captured.verifyHeaders(headers);
        verifyHeaders(headers);
      },
      http,
      error: errorFor,
    };
  };
  // Content identity includes its captured access discovery. Every resource HEAD,
  // including completion/recovery checks, must assert both from the same response.
  const checkResourceIdentity = (
    url: string,
    etag: string | null | undefined,
    verifyHeaders: NonNullable<CommitChecks["verifyHeaders"]>,
  ) => checkIdentity(http, url, validator(url, etag), errorFor, false, verifyHeaders);
  const captureResource = (
    resource: CreatedResource,
    etag: string | null | undefined,
    headers?: Headers,
  ) => {
    if (headers && !resource.source.demo && !resource.ownAcl) {
      const endpoint = access.discover(resource.url, headers);
      if (endpoint)
        resource.ownAcl = {
          url: endpoint,
          policy: null,
          verifyResourceHeaders: access.captureEndpoint(resource.url, headers),
        };
    }
    resource.etag = etag ?? undefined;
    if (resource.url.endsWith("/")) versions.track(resource.url);
  };
  const checkContainerVersion = (resource: CreatedResource, etag: string | undefined) => {
    assertVersion(
      versions.identity({ url: resource.url, etag: validator(resource.url, resource.etag) }),
      etag,
      errorFor,
    );
  };
  const requireOwnReceipt = (own: AccessState["own"], demo: boolean | undefined) => {
    // Missing discovery is unknown ownership. Neither cleanup nor protection may
    // adopt another writer's ACL just because our content PUT still matches.
    if (!own && !demo) throw new DriveAccessError("Own ACL receipt unavailable");
    return own;
  };
  const captureOwnAccess = async (url: string, headers: Headers) => {
    const state = await access.snapshot(url, headers);
    if (state.status === "unknown") throw new DriveAccessError(state.cause);
    return requireOwnReceipt(state.own, false);
  };
  const createdOwnAccess = (resource: CreatedResource) =>
    requireOwnReceipt(
      resource.protection
        ? {
            ...resource.ownAcl,
            url: resource.protection.url,
            policy: resource.protection,
            ...resourceDiscoveryOptions(resource.protection),
          }
        : resource.ownAcl,
      resource.source.demo,
    );
  const rememberType = (url: string, headers: Headers) => {
    const type = headers.get("content-type");
    if (type) responseTypes.set(url, type);
    return responseTypes.get(url);
  };

  const ensureOk = async (response: Response, url: string) => {
    if (!response.ok) throw errorFor(response.status, url);
    return response;
  };

  const listing = async (folderUrl: string, opts: { signal?: AbortSignal } = {}) => {
    try {
      const result = await fetchRdf(folderUrl, {
        fetch: (input, init) => http(input, { ...init, cache: "no-store" }),
        ...(opts.signal ? { signal: opts.signal } : {}),
      });
      const container = new Container(folderUrl, result.dataset, DataFactory);
      const members = [...container.contains];
      for (const child of members) validateMember(folderUrl, child.id);
      return {
        etag: result.etag ?? undefined,
        dataset: result.dataset,
        headers: result.response.headers,
        items: members.map((child) => {
          const resource = new Resource(child.id, result.dataset, DataFactory);
          resources.set(child.id, resource);
          return itemFromResource(resource, responseTypes.get(child.id));
        }),
      };
    } catch (error) {
      if (error instanceof RdfFetchError && error.status !== undefined)
        throw errorFor(error.status, folderUrl);
      throw error;
    }
  };

  const list: DriveClient["list"] = async (url, opts) => {
    await provision.check(url, false, options.provision !== false);
    // Each Sheets child costs two requests; a large Sheets folder mustn't start them all at once.
    return mapConcurrent((await listing(url, opts)).items, async (item) => ({
      ...(await withWorkbook(item, storageUrl, http)),
      ...(await protection(item.url)),
    }));
  };

  const prepareContentTargets = async (
    client: DriveClient,
    targets: readonly string[],
    watch?: TransferWatch,
  ): Promise<void> => {
    const operation = discoveries.get(client);
    access.looks.forget();
    for (const target of targets) access.assertContentDestination(target);
    // Pending deletion owns both endpoints. Preserve its specific retry signal.
    await deletion.guard(new Set(targets));
    // The walk reads every item in the pod. The steps of one operation share the walk made at its
    // start, for as long as a walk of a large pod may take itself. What it found stays known, so
    // each write is still checked against it, and against everything the steps themselves see.
    if (operation && Date.now() < operation.until)
      for (const target of targets) access.assertContentDestination(target);
    else {
      // Trash and Restore may start the namespace walk on a preparatory
      // write. Do not interrupt later recovery bookkeeping with a stop.
      await discoverContentTargets(
        http,
        storageUrl,
        access,
        targets,
        watch ?? (operation?.until === 0 ? operation.watch : undefined),
      );
      if (operation) operation.until = Date.now() + DISCOVERY_MS;
    }
  };

  const stat = async (
    url: string,
    opts?: { ifMatch: string; readonly verifyHeaders?: ResourceAssertion["verifyHeaders"] },
    captureHeaders?: (headers: Headers) => void,
  ): Promise<DriveItem> => {
    // Hydrate before HEAD: callers use this as their final HTTP identity check.
    const protectedState = await protection(url);
    const response = await ensureOk(
      await askVersion(
        (headers) => http(url, { method: "HEAD", headers }),
        opts ? { "if-match": opts.ifMatch } : {},
      ),
      url,
    );
    const length = response.headers.get("content-length");
    const modified = response.headers.get("last-modified");
    const knownType = rememberType(url, response.headers);
    const etag = response.headers.get("etag");
    const isFolder = url.endsWith("/");
    const contentType = isFolder
      ? undefined
      : resolveContentType(nameOf(url), knownType, resources.get(url));
    if (opts) assertVersion({ url, etag: opts.ifMatch }, etag, errorFor);
    opts?.verifyHeaders?.(response.headers);
    captureHeaders?.(response.headers);
    return {
      url,
      name: nameOf(url),
      kind: isFolder ? "folder" : "file",
      ...(contentType ? { contentType } : {}),
      ...(length !== null && !isFolder ? { size: Number(length) } : {}),
      ...(modified ? { modified: new Date(modified) } : {}),
      ...(etag ? { etag } : {}),
      ...protectedState,
      verifyHeaders: access.captureEndpoint(url, response.headers),
    };
  };

  const readVersion: DriveClient["readVersion"] = async (url, opts) => {
    await provision.check(url);
    const response = await ensureOk(
      await (opts?.signal ? http(url, { signal: opts.signal }) : http(url)),
      url,
    );
    rememberType(url, response.headers);
    const body = await response.blob();
    const etag = response.headers.get("etag");
    return {
      body,
      ...(etag ? { etag } : {}),
      ...(response.headers.has("content-type")
        ? { contentType: response.headers.get("content-type") as string }
        : {}),
      // A public file is answered without credentials, so its WAC-Allow may be the anonymous
      // view: only an identified requester's missing Write means read-only. The save still
      // goes through the server's (authenticated) access check.
      writable:
        canWriteFromWacAllow(response.headers.get("wac-allow")) ??
        parseWacAllow(response.headers.get("wac-allow") ?? "") !== undefined,
      verifyHeaders: access.captureEndpoint(url, response.headers),
      discovery: access.endpointCapture(url, response.headers),
    };
  };

  // Native preview and save reads hand bytes to the OS, so they stay inside the
  // signed-in pod: the request and the final response must both be in storage,
  // and redirects are refused rather than followed.
  const storageRoot = new URL(storageUrl);
  const storagePath = storageRoot.pathname.endsWith("/")
    ? storageRoot.pathname
    : `${storageRoot.pathname}/`;
  const inStorage = (target: string): boolean => {
    try {
      const candidate = new URL(target);
      return (
        candidate.origin === storageRoot.origin &&
        !candidate.username &&
        !candidate.password &&
        (candidate.pathname.startsWith(storagePath) || `${candidate.pathname}/` === storagePath)
      );
    } catch {
      return false;
    }
  };

  const readLimited: DriveClient["readLimited"] = async (url, limit, opts) => {
    if (!inStorage(url)) throw new DriveError("forbidden", 403, url);
    await provision.check(url);
    const response = await ensureOk(
      await http(url, { redirect: "error", ...(opts?.signal ? { signal: opts.signal } : {}) }),
      url,
    );
    if (response.redirected || (response.url !== "" && !inStorage(response.url))) {
      await response.body?.cancel().catch(() => undefined);
      throw new DriveError("forbidden", 403, url);
    }
    rememberType(url, response.headers);
    return boundedBody(response, limit);
  };

  const read: DriveClient["read"] = async (url, opts = {}) => {
    const signal = opts.signal ? { signal: opts.signal } : {};
    if (opts.ownStorage) {
      const body = await readLimited(url, opts.limit ?? Number.POSITIVE_INFINITY, signal);
      if (!body) throw new ReadLimitError(url);
      return body;
    }
    if (opts.limit === undefined) return (await readVersion(url, signal)).body;
    await provision.check(url);
    const response = await ensureOk(await http(url, signal), url);
    rememberType(url, response.headers);
    const body = await boundedBody(response, opts.limit);
    if (!body) throw new ReadLimitError(url);
    return body;
  };

  /** The body when it is at most `limit` bytes; stops reading once it is over. */
  async function boundedBody(response: Response, limit: number): Promise<Blob | undefined> {
    const type = response.headers.get("content-type") ?? "";
    const declared = response.headers.get("content-length");
    if (declared !== null && Number(declared) > limit) {
      await response.body?.cancel().catch(() => undefined);
      return undefined;
    }
    if (!response.body) {
      const blob = await response.blob();
      return blob.size > limit ? undefined : blob;
    }
    const reader = response.body.getReader();
    const parts: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel().catch(() => undefined);
        return undefined;
      }
      parts.push(value);
    }
    return new Blob(parts as BlobPart[], { type });
  }

  const readRdf: DriveClient["readRdf"] = async (url) => {
    await provision.check(url);
    try {
      const result = await fetchRdf(url, { fetch: http });
      rememberType(url, result.response.headers);
      return {
        dataset: result.dataset,
        ...(result.etag ? { etag: result.etag } : {}),
        verifyHeaders: access.captureEndpoint(url, result.response.headers),
      };
    } catch (error) {
      if (error instanceof RdfFetchError && (error.status === 404 || error.status === 410))
        return undefined;
      if (error instanceof RdfFetchError && error.status !== undefined)
        throw errorFor(error.status, url);
      throw error;
    }
  };

  const requireBytes = async (url: string, expected: Blob | string) => {
    if (!(await holdsBytes(http, url, new Blob([expected]))))
      throw new DriveError("conflict", 412, url);
  };
  const requireFolder = async (url: string, data: Store, children?: ReadonlySet<string>) => {
    const current = await listing(url);
    if (
      !sameGraph(data, containerData(current.dataset, url)) ||
      (children &&
        (current.items.length !== children.size ||
          current.items.some((item) => !children.has(item.url))))
    )
      throw new DriveError("conflict", 409, url);
    return current;
  };
  const folderChecks = (
    url: string,
    etag: string | undefined,
    data: Store,
    children?: ReadonlySet<string>,
  ) =>
    isCheckedTag(etag)
      ? [
          async () => {
            await requireFolder(url, data, children);
          },
        ]
      : [];
  function movedFolderData(source: SourceSnapshot, to: string) {
    const original = source.data as Store;
    const moved = relocate(original, [[source.url, to]]);
    // A graph may already refer to the future location. If the two names
    // collapse, moving the folder back could never restore those statements.
    if (!sameGraph(original, relocate(moved, [[to, source.url]])))
      throw new DriveError("conflict", 409, to);
    return moved;
  }
  const payloadChecks = (url: string, etag: string | undefined, body: Blob | string) =>
    isCheckedTag(etag) && !url.endsWith("/") ? [() => requireBytes(url, body)] : [];

  /** Preserve our bytes privately before clearing an exposed PUT. Never modify
   * the concurrently installed ACL, and never adopt its resource validator.
   */
  const quarantine = async (
    url: string,
    clear: RemovalIdentity | null,
    policy: OwnAccess,
    copies: readonly { body: Blob | string; type: string; suffix?: string }[],
    demo = false,
    uploadFailure?: DriveUploadError,
  ): Promise<string[]> => {
    const webId = owner ?? policyOwner(policy);
    if (!webId && !demo) throw new DriveAccessError("Recovery owner unavailable");
    const folder = `${storageUrl}.drive-recovery-${crypto.randomUUID()}/`;
    const retained: string[] = [];
    let committedBackup: string | undefined;
    try {
      await createFolder(
        folder,
        demo ? { kind: "inherit-verified" } : { kind: "owner-only", webId },
      );
      const recoveryAccess = await bindAccess(access, folder, folder);
      const survivors: ResourceAssertion[] = [];
      const backupChecks: (() => Promise<void>)[] = [];
      const backupAccess: AccessBinding[] = [];
      for (const [index, copy] of copies.entries()) {
        const target = `${folder}${index}-${encodeURIComponent(nameOf(url))}${copy.suffix ?? ""}`;
        const binding = await bindAccess(access, target, target);
        backupAccess.push(binding);
        const saved = await write(
          target,
          copy.body,
          { contentType: copy.type, ifNoneMatch: "*" },
          { kind: "protect-ancestors" },
          undefined,
          undefined,
          {
            retainOnFailure: true,
            onWritten: () => {
              committedBackup = target;
            },
          },
        );
        // A committed backup remains discoverable even if its receipt is missing.
        retained.push(target);
        committedBackup = undefined;
        backupChecks.push(...payloadChecks(target, saved.etag, copy.body));
        survivors.push({
          url: target,
          etag: validator(target, saved.etag),
          verifyHeaders: (headers) => {
            binding.verifyEndpoint(target, headers);
          },
        });
      }
      if (clear) {
        access.assertContentDestination(url);
        const required = await ledger.get(url);
        const cleared = await commitHttp({
          verifyHeaders: clear.verifyHeaders,
          rechecks: [recoveryAccess, ...backupAccess].map((binding) => () => binding.recheck()),
          identityChecks: [...backupChecks, ...clear.contentChecks],
          policyGuards: [recoveryAccess, ...backupAccess].flatMap((binding) => binding.identities),
          finalIdentities: survivors.map((identity) =>
            finalIdentity(identity, (headers) => {
              for (const binding of [recoveryAccess, ...backupAccess])
                binding.verifyEndpoint(identity.url, headers);
            }),
          ),
          http,
          url,
          error: errorFor,
          init: {
            method: "PUT",
            headers: {
              "if-match": clear.etag,
              "content-type": url.endsWith("/") ? "text/turtle" : "application/octet-stream",
            },
            body: "",
          },
          response: async (response) => {
            await ensureOk(response, url);
            return response;
          },
        });
        if (required)
          await ledger.set(url, { ...required, etag: validator(url, cleared.headers.get("etag")) });
      }
      // Retirement may touch IndexedDB even after the exposed PUT was cleared.
      // Verify the captured backup policies and identities before reporting them.
      await recoveryAccess.recheck();
      for (const binding of backupAccess) await binding.recheck();
      for (const identity of survivors)
        await checkResourceIdentity(identity.url, identity.etag, (headers) => {
          for (const binding of [recoveryAccess, ...backupAccess])
            binding.verifyEndpoint(identity.url, headers);
        });
    } catch (cause) {
      // write() may fail after its PUT commits. Nested quarantine reports the
      // useful replacement locations itself; otherwise retain this receipt too,
      // unless read-only discovery confirms that compensation removed it.
      if (
        committedBackup &&
        !(cause instanceof DrivePartialFailureError && cause.retainedDestinations.length)
      ) {
        const current = await http(committedBackup, { method: "HEAD", cache: "no-store" }).catch(
          () => undefined,
        );
        if (current?.status !== 404 && current?.status !== 410) retained.push(committedBackup);
      }
      throw new DrivePartialFailureError(
        url,
        [],
        [],
        [
          ...new Set([
            ...(isMissingItem(cause)
              ? retained.filter((target) => target !== (cause as DriveError).url)
              : retained),
            ...(cause instanceof DrivePartialFailureError ? cause.retainedDestinations : []),
          ]),
        ],
        cause,
        uploadFailure,
      );
    }
    return retained;
  };

  // Some servers (Community Solid Server 7) answer a successful PUT with 201 or
  // 205 and no ETag (sst-2vvz). A read-back validator certifies that the stored
  // representation matches what this flight sent (isomorphic RDF, or the same media
  // type and bytes for other files), but another writer could have stored identical
  // content in between. So it is NOT a PUT receipt: it may serve as If-Match for
  // the next write and as the identity
  // for a non-destructive post-write check, never for compensation, rollback,
  // cleanup or any captured resource identity. Any failure means "not certified".
  // What Drive itself just made is different: the transport (server-gaps.ts) reads that back and
  // names its version in the answer, so it does reach compensation, like a receipt.
  const readBackValidator = (url: string, sent: Blob | string, contentType: string) =>
    storedValidator(http, url, sent, contentType);

  const strongEtag = (etag: string | null) => (isStrongEtag(etag) ? etag : undefined);
  // Read-back validators of committed writes, kept off the Response (and so out of
  // onWritten captures and compensation). write() hands one to its caller only as
  // the If-Match for a later, user-initiated edit.
  const readBackValidators = new WeakMap<Response, string>();

  /**
   * A new file is made empty first. When its contents are then refused, nothing is to stay under
   * that name. After a lost answer they may have arrived, so then nothing is touched.
   */
  const discardUnfilled = async (
    url: string,
    made: Awaited<ReturnType<typeof provision.file>> | undefined,
    refusal: unknown,
  ) => {
    if (made && (refusal instanceof DriveError || refusal instanceof DriveAccessError))
      await provision.discard(url, made).catch(() => undefined);
  };

  // The payload/container PUT seam; quarantine clears a privately retained PUT
  // directly through commitHttp without editing a concurrently changed ACL.
  // A provisioner skips only its own unfinished ACL while creating an empty
  // placeholder, never its ancestors'.
  const guardedWrite = async (
    url: string,
    init: PayloadWrite | DescriptionPatch,
    creating = false,
    verifyAccess?: VerifyAccess,
    scope: AccessScope = new Set(),
    effects: Omit<CommitEffects, "onCommit"> &
      Pick<CommitChecks, "identityChecks" | "policyGuards" | "verifyHeaders"> & {
        readonly onWritten?: (response: Response) => void;
        readonly emptyFile?: boolean;
        /** Keep uncertain private backups; evacuate confirmed access changes. */
        readonly retainOnFailure?: boolean;
      } = {},
    required?: OwnAccess,
    provisioned = false,
  ): Promise<Response> => {
    access.assertContentDestination(url);
    const ancestors = new Set<string>();
    for (
      let target: string | undefined = url;
      target?.startsWith(storageUrl);
      target = parentOf(target)
    )
      ancestors.add(target);
    await deletion.guard(ancestors);
    if (!provisioned)
      await provision.guard(
        url,
        creating,
        new Headers(init.headers).get("if-none-match") === "*",
        scope.parents,
      );
    if (init.method === "PATCH") {
      // CSS authorizes the virtual description through the file. Check both
      // resources and keep the conditional N3 insert on the same commit boundary.
      const { checks, ...patch } = init;
      await deletion.guard(checks.to.url);
      await provision.check(checks.to.url, false, false);
      return commitIrreversible({
        rechecks: checks.rechecks,
        identityChecks: checks.identityChecks,
        ...finalPolicyChecks({
          http,
          error: errorFor,
          policyGuards: checks.policies,
          finalIdentities: [{ ...checks.from, http, error: errorFor }],
        }),
        // The virtual description has no validator of its own. Check the protected
        // file last, then send the insert conditioned on its generated facts.
        target: { ...checks.to, http, error: errorFor },
        step: () => http(url, patch),
      });
    }
    if (!creating && !verifyAccess && new Headers(init.headers).get("if-none-match") === "*") {
      const current = await http(url, { method: "HEAD" });
      if (current.ok) throw errorFor(412, url);
      if (current.status !== 404) throw errorFor(current.status, url);
    }
    // Transfers/provisioning hold a two-endpoint binding and capture their PUT
    // validator before the post-write check. Standalone writes use the same helper.
    const binding =
      !creating && !verifyAccess ? await bindAccess(access, url, url, true) : undefined;
    // Something private is read once more by itself, whatever the other checks have just seen.
    const verifyProtection = async () => {
      if (!required) return;
      const state = await access.effective(url);
      if (
        (required.etag &&
          (state.own?.url !== required.url || state.own.policy?.etag !== required.etag)) ||
        accessGains(required, requireAccess(state, url)).length
      )
        throw new DriveAccessError("Owner-only protection changed");
    };
    const headers = new Headers(init.headers);
    let unfilled: Awaited<ReturnType<typeof provision.file>> | undefined;
    // The payload's approved validator is immutable. Parent receipts can advance
    // ancestor guards during a tree operation, never a separate overwrite decision.
    let previous: { body: Blob; type: string } | undefined;
    if (binding && headers.get("if-none-match") !== "*") {
      const current = await http(url);
      if (current.status === 404) {
        if (!headers.has("if-match")) headers.set("if-none-match", "*");
      } else {
        await ensureOk(current, url);
        const approved = headers.get("if-match");
        if (approved) assertVersion({ url, etag: approved }, current.headers.get("etag"), errorFor);
        previous = {
          body: await current.blob(),
          type: current.headers.get("content-type") ?? "application/octet-stream",
        };
        if (!headers.has("if-match"))
          headers.set("if-match", validator(url, current.headers.get("etag") ?? undefined));
      }
    }
    // A 404 without discovery says nothing about a pre-existing own ACL. Only
    // an empty conditional creation may cross that uncertainty. The provisioner
    // verifies its actual endpoint/policy before this receipt authorizes bytes.
    // Copy/Move/Restore and owner-only writes already provision their placeholders.
    if (
      binding &&
      headers.get("if-none-match") === "*" &&
      !headers.has("if-match") &&
      binding.source.etag
    ) {
      const placeholder = await provision.file(
        url,
        undefined,
        url,
        () =>
          rawPut(url, "", { "content-type": init.headers["content-type"], "if-none-match": "*" }),
        () => {},
        (look) => recheckScope(scope, look),
      );
      unfilled = placeholder;
      headers.delete("if-none-match");
      // The empty placeholder's validator authorizes only this conditional content PUT.
      headers.set(
        "if-match",
        validator(
          url,
          strongEtag(placeholder.response.headers.get("etag")) ??
            (await readBackValidator(url, "", init.headers["content-type"])),
        ),
      );
      if (placeholder.policy) binding.installed(placeholder.policy);
    }
    let response: Response;
    let readBack: string | undefined;
    let readBackFailure: DriveUploadError | undefined;
    const compensation = new Compensation(async () => {
      const receipt = response.headers.get("etag");
      if (!isStrongEtag(receipt)) {
        // No write receipt authorizes touching the current representation.
        // Preserve both captured versions without clearing an unknown payload.
        const retained = await quarantine(
          url,
          null,
          (binding as AccessBinding).destinationPolicy,
          [
            ...(previous ? [previous] : []),
            { body: init.body, type: init.headers["content-type"] },
          ],
          !(binding as AccessBinding).source.etag,
          readBackFailure,
        );
        throw new DrivePartialFailureError(
          url,
          [],
          [],
          retained,
          readBackFailure ?? new DriveError("missing-validator", 409, url),
        );
      }
      const etag = receipt;
      const contentChecks = payloadChecks(url, etag, init.body);
      // Cleanup needs our content AND own-ACL receipts: resource DELETE also
      // removes its ACL. Replays restore only the captured audience.
      await (binding as AccessBinding).rollback(async () => {
        if (previous) {
          const policy = (binding as AccessBinding).destinationPolicy;
          await replayOrQuarantine(
            url,
            policy,
            {
              method: "PUT",
              headers: { "content-type": previous.type, "if-match": etag },
              body: previous.body,
            },
            (binding as AccessBinding).destinationOwn,
            [
              previous,
              {
                body: init.body,
                type: init.headers["content-type"],
              },
            ],
            { contentChecks },
          );
        } else {
          try {
            const own = requireOwnReceipt(
              (binding as AccessBinding).destinationOwn,
              response.headers.get("x-solid-demo-access-control") === "none",
            );
            await deleteVersion(url, etag, undefined, {
              identityChecks: contentChecks,
              policyGuards: ownAccessGuards(own),
              verifyHeaders: (headers) => access.verifyEndpoint(url, headers, own),
              rechecks: [() => access.checkOwn(own)],
            });
          } catch (cause) {
            const retained = await quarantine(
              url,
              {
                url,
                etag,
                contentChecks,
                verifyHeaders: (headers) => {
                  (binding as AccessBinding).verifyEndpoint(url, headers);
                },
              },
              (binding as AccessBinding).destinationPolicy,
              [
                {
                  body: init.body,
                  type: init.headers["content-type"],
                },
              ],
            );
            throw new DrivePartialFailureError(url, [], [], retained, cause);
          }
        }
      });
    });
    const ifMatch = headers.get("if-match");
    if (ifMatch) validator(url, ifMatch);
    // A weak tag may survive another writer filling an empty placeholder.
    // Repeat the comparison if the server refuses the conditional attempt.
    const before = unfilled || effects.emptyFile ? "" : previous?.body;
    const identityChecks = [...(effects.identityChecks ?? [])];
    if (isCheckedTag(ifMatch) && before !== undefined && !url.endsWith("/"))
      identityChecks.push(() => requireBytes(url, before));
    let parents: readonly ResourceAssertion[] = [];
    const verifyHeaders: NonNullable<CommitChecks["verifyHeaders"]> = (headers) => {
      binding?.verifyEndpoint(url, headers);
      verifyScopeHeaders(scope, url, headers);
      effects.verifyHeaders?.(headers);
    };
    // Discovery above may reveal a nonstandard ACL endpoint at this URL.
    // This synchronous invariant also guards demo/direct and replay writes.
    access.assertContentDestination(url);
    try {
      parents = await versions.prepare(url, scope.parents);
      response = await commitHttp({
        ...effects,
        verifyHeaders,
        accessLinks: branchLinks(scope, url),
        ...(scope.branch ? { policyBodies: access.policyBodies(scope.branch.policies()) } : {}),
        arm: [...(binding ? [compensation] : []), ...(effects.arm ?? [])],
        rechecks: [
          async () => {
            const look = access.looks.fresh();
            if (scope.branch) return scope.branch.verify(look);
            await readingAhead(
              [...(binding ? [binding] : []), ...[...scope].map((check) => check.binding)],
              look,
              async () => {
                await binding?.recheck(look);
                await recheckScope(scope, look);
                await verifyAccess?.(look);
              },
            );
            await verifyProtection();
          },
        ],
        identityChecks,
        policyGuards: [
          ...scopePolicyGuards(scope),
          ...(binding?.identities ?? []),
          ...(required?.etag ? [required] : []),
          ...(effects.policyGuards ?? []),
        ],
        finalIdentities: parents.map((identity) =>
          finalIdentity(identity, (headers) => {
            identity.verifyHeaders(headers);
            binding?.verifyEndpoint(identity.url, headers);
            verifyScopeHeaders(scope, identity.url, headers);
          }),
        ),
        http,
        url,
        init: { ...init, headers },
        error: (status, url) => errorFor(status === 404 || status === 410 ? 412 : status, url),
        response: async (response) => {
          await ensureOk(response, url);
          if (!creating && !strongEtag(response.headers.get("etag"))) {
            readBack = await readBackValidator(url, init.body, init.headers["content-type"]);
            // Transfers keep their receipt-only missing-validator failure semantics.
            if (!readBack && !verifyAccess)
              readBackFailure = new DriveUploadError(
                url,
                readBackTooLarge(init.body, init.headers["content-type"]),
              );
          }
          if (headers.get("if-none-match") === "*") access.recordCreation(url, response.headers);
          effects.onWritten?.(response);
          return response;
        },
      });
    } catch (error) {
      await discardUnfilled(url, unfilled, error);
      // A conditional policy read can refuse without returning the new
      // audience. Resolve that path for the consent dialog on failure
      // only. Even if it changed back, the failed write stays refused.
      if (
        scope.branch &&
        (error instanceof DriveAccessChangedError ||
          (error instanceof DriveError &&
            error.status === 412 &&
            scopePolicyGuards(scope).some((policy) => policy.url === error.url)))
      )
        await verifyAccess?.(access.looks.fresh());
      throw error;
    }
    try {
      versions.committed(parents, response);
      if (scope.branch && access.discover(url, response.headers))
        access.observe(access.looks.recent(), url, response.headers);
      await binding?.recheck(access.looks.recent());
      // A child transfer's verifier already includes this path.
      if (!scope.branch) await recheckScope(scope, access.looks.recent());
      await verifyAccess?.(access.looks.recent());
      await verifyProtection();
      // Access HEADs cannot certify the bytes we just wrote. Keep recovery
      // armed until this PUT's own receipt survives every post-write await.
      // A read-back validator may stand in for this non-destructive check only; the
      // compensation above still sees no receipt and keeps its retain-only path.
      if (readBackFailure) throw readBackFailure;
      if (!creating)
        await checkResourceIdentity(
          url,
          strongEtag(response.headers.get("etag")) ?? readBack,
          verifyHeaders,
        );
      if (readBack) readBackValidators.set(response, readBack);
      // Transfer callers must record this PUT's validator before their post-write
      // access check can fail and invoke cleanup of the new representation.
      compensation.disarm();
    } catch (error) {
      if (effects.retainOnFailure && !(error instanceof DriveAccessChangedError)) {
        compensation.disarm();
      }
      await compensation.rollback();
      throw error;
    }
    return response;
  };

  /** Replay under protection no wider than either captured or current grants. */
  const replayProtected = async (
    url: string,
    policy: OwnAccess,
    init: PayloadWrite,
    effects?: Pick<CommitChecks, "identityChecks">,
    expectedOwn?: { url: string; policy: OwnAccess | null },
  ) => {
    validator(url, new Headers(init.headers).get("if-match"));
    // Replays preserve the complete captured own policy or its absence. They
    // verify that receipt; an unexpected policy is never repaired by an ACL PUT.
    const protectedPolicy = policy;
    const verifyProtection = async () => {
      const state = await access.effective(url);
      const current = requireAccess(state, url);
      // Captured absence is part of the policy. Replaying inherited bytes
      // must not freeze today's audience into a new own ACL.
      if (
        expectedOwn &&
        (state.own?.url !== expectedOwn.url || state.own.policy?.etag !== expectedOwn.policy?.etag)
      )
        throw new DriveAccessChangedError(["The item's own ACL changed"]);
      if (
        current.url !== protectedPolicy.url ||
        current.etag !== protectedPolicy.etag ||
        accessGains(protectedPolicy, current).length
      )
        throw new DriveAccessError("Rollback protection changed");
    };
    let replayed: Response | undefined;
    try {
      return await guardedWrite(url, init, false, verifyProtection, undefined, {
        ...effects,
        verifyHeaders: (headers) => access.verifyEndpoint(url, headers, expectedOwn),
        policyGuards: [
          ...ownAccessGuards(expectedOwn),
          ...(protectedPolicy.etag ? [protectedPolicy] : []),
        ],
        onWritten: (response) => {
          replayed = response;
        },
      });
    } catch (error) {
      // A post-replay failure cannot authorize rewriting a concurrent ACL.
      if (replayed) {
        const receipt = validator(url, replayed.headers.get("etag"));
        try {
          await verifyProtection();
        } catch (cause) {
          const retained = await quarantine(
            url,
            {
              url,
              etag: receipt,
              contentChecks: payloadChecks(url, receipt, init.body),
              verifyHeaders: (headers) => access.verifyEndpoint(url, headers, expectedOwn),
            },
            protectedPolicy,
            [{ body: init.body, type: init.headers["content-type"] }],
          );
          throw new DrivePartialFailureError(url, [], [], retained, cause);
        }
      }
      throw error;
    }
  };

  /** Failed file and metadata replay share the same conditional evacuation.
   * Unexpected access never authorizes materializing or reverting its ACL.
   */
  const replayOrQuarantine = async (
    url: string,
    policy: OwnAccess,
    init: PayloadWrite,
    expectedOwn: AccessState["own"],
    copies: readonly { body: Blob | string; type: string }[],
    effects: Pick<CommitChecks, "identityChecks"> & Pick<RemovalIdentity, "contentChecks">,
  ) => {
    try {
      return await replayProtected(
        url,
        policy,
        init,
        {
          identityChecks: [...(effects.identityChecks ?? []), ...effects.contentChecks],
        },
        expectedOwn,
      );
    } catch (cause) {
      if (cause instanceof DrivePartialFailureError) throw cause;
      // Loss/replacement of the independent source is not permission to clear
      // the surviving destination. Its captured content must stay recoverable.
      for (const check of effects.identityChecks ?? []) await check();
      const retained = await quarantine(
        url,
        {
          url,
          etag: validator(url, new Headers(init.headers).get("if-match")),
          contentChecks: effects.contentChecks,
          verifyHeaders: (headers) => access.verifyEndpoint(url, headers, expectedOwn),
        },
        policy,
        copies,
      );
      throw new DrivePartialFailureError(url, [], [], retained, cause);
    }
  };

  const verifyIndex = async (
    url: string,
    dataset: Store,
    etag: string,
    verifyHeaders?: ResourceAssertion["verifyHeaders"],
    checked?: Response,
  ) => {
    const current = await fetchRdf(url, {
      fetch: async (input, init) => checked ?? http(input, { ...init, cache: "no-store" }),
    });
    verifyHeaders?.(current.response.headers);
    if (current.etag !== etag || !isomorphicGraph(dataset, current.dataset))
      throw new DriveError("conflict", 412, url);
  };

  const indexGuard = (
    scope: AccessScope,
    pending: DeleteIntent | undefined,
  ): ReturnType<NonNullable<CommitChecks["deletionIntent"]>> => {
    if (!pending) return;
    return {
      url: pending.url,
      etag: pending.etag,
      ...(pending.renewed && { renewed: pending.renewed }),
      verifyHeaders: (headers) => {
        verifyScopeHeaders(scope, pending.url, headers);
        return pending.verifyHeaders(headers);
      },
      ...(isCheckedTag(pending.etag)
        ? {
            verifyBody: (checked: Response) =>
              verifyIndex(pending.url, pending.dataset, pending.etag, undefined, checked),
          }
        : {}),
    };
  };

  const write = async (
    url: string,
    body: Blob | string,
    opts: WriteOptions,
    policy: WritePolicy,
    verifyAccess?: VerifyAccess,
    scope: AccessScope = new Set(),
    effects?: Omit<CommitEffects, "onCommit"> &
      Pick<CommitChecks, "verifyHeaders" | "identityChecks"> & {
        readonly onWritten?: (response: Response) => void;
        readonly emptyFile?: boolean;
        readonly retainOnFailure?: boolean;
        /** An independent empty file may be protected alongside a new private archive. */
        readonly stageSibling?: (() => Promise<void>) | undefined;
        readonly onProtected?: (policy: OwnAccess) => void;
      },
  ): Promise<{ etag?: string }> => {
    requirePolicy(policy, ["protect-ancestors", "owner-only"]);
    access.assertContentDestination(url);
    if (opts.restoreFrom) {
      const source = await snapshot(
        opts.restoreFrom.url,
        true,
        opts.restoreFrom.verifyHeaders,
        opts.restoreFrom.recoveryBody,
      );
      if (source.etag !== opts.restoreFrom.etag) throw new DriveError("conflict", 412, source.url);
      const recoveryOwner = recoveryOwnerFor((source.binding as AccessBinding).source, source.demo);
      await provision.guard(url, true);
      const binding = await bindAccess(access, source.url, url);
      const resource: CreatedResource = { url, source, etag: undefined };
      let cleanup: Awaited<ReturnType<typeof rollback>> | undefined;
      const compensation = new Compensation(async () => {
        cleanup = await rollback([resource], binding, recoveryOwner);
        if (cleanup.pending) throw cleanup.pending;
      });
      const check = { binding, compensation, until: source.url };
      const verifyRestore = async () => {
        await (source.binding as AccessBinding).recheck();
        await binding.recheck();
        await recheckScope(scope);
      };
      await preparePolicies(source, source.url, url, undefined, undefined, verifyRestore, scope);
      const restorePolicy = source.demo
        ? undefined
        : (source.targetAccess ??
          requireAccess(
            source.access.status === "known" ? source.access : await access.effective(source.url),
            source.url,
          ));
      await verifyRestore();
      const existing = await http(url, { method: "HEAD" });
      if (existing.ok) {
        // Docs may reconcile a retry by comparing the already-written bytes.
        // Verify the intended audience first, and retain the binding through DELETE.
        if (
          restorePolicy &&
          accessGains(access.forResource(restorePolicy, source.url), binding.destination).length
        )
          throw new DriveAccessError("Existing restored snapshot grants wider access");
        scope.add({ binding });
        throw errorFor(412, url);
      }
      if (existing.status !== 404)
        throw new DriveAccessError("Restore destination could not be checked");
      try {
        if (!source.demo) {
          // Resolve history before entering the file's provisioning flight.
          const provisioned = await provision.file(
            url,
            restorePolicy,
            source.url,
            () =>
              rawPut(url, "", {
                "content-type": opts.contentType,
                "if-none-match": "*",
              }),
            (response) => {
              captureResource(resource, response.headers.get("etag"), response.headers);
            },
            verifyRestore,
            { arm: [compensation] },
          );
          resource.protection = provisioned.policy as OwnAccess;
          binding.installed(provisioned.policy as OwnAccess);
        }
        scope.add(check);
        try {
          const stored = await write(
            url,
            body,
            {
              contentType: opts.contentType,
              ...(source.demo
                ? { ifNoneMatch: "*" as const }
                : { ifMatch: validator(url, resource.etag) }),
            },
            policy,
            verifyRestore,
            scope,
            {
              emptyFile: !source.demo,
              arm: [compensation],
              onWritten: (response) => {
                captureResource(resource, response.headers.get("etag"), response.headers);
                resource.payload = body;
              },
            },
          );
          await copyDescription(resource, body, opts.contentType, verifyRestore, scope);
          return resource.described ? { etag: resource.described.etag } : stored;
        } finally {
          // Recheck even after response loss; identical bytes cannot settle access.
          await verifyRestore();
        }
      } catch (error) {
        // A lost payload acknowledgement leaves the placeholder receipt stale.
        // Keep the private copy and its binding for Docs' byte reconciliation;
        // cleanup must never use that receipt to secure a newer representation.
        if (error instanceof TypeError) compensation.disarm();
        else await compensation.rollback();
        // A lost acknowledgement can leave a payload that Docs reconciles by
        // reading its bytes. Keep its access binding until source retirement.
        if (cleanup && !cleanup.retained.length) scope.delete(check);
        else scope.add(check);
        throw error;
      }
    }
    if (opts.ifMatch !== undefined) validator(url, opts.ifMatch);
    let required: OwnAccess | undefined;
    let protectedEtag: string | undefined;
    let unfilled: Awaited<ReturnType<typeof provision.file>> | undefined;
    const keepPrivate = url.endsWith("/.trash/index.ttl");
    if (policy.kind === "owner-only") {
      const current = await http(url, { method: "HEAD", cache: "no-store" });
      const previous = scope.indexes?.get(url);
      if (previous) {
        if (!current.ok) throw new DriveError("conflict", 412, url);
        previous.verifyResourceHeaders?.(current.headers);
      }
      opts.verifyHeaders?.(current.headers);
      if (current.headers.get("x-solid-demo-access-control") !== "none") {
        if (
          (opts.ifNoneMatch && current.ok) ||
          (opts.ifMatch && (!current.ok || current.headers.get("etag") !== opts.ifMatch))
        )
          throw new DriveError("conflict", 412, url);
        const webId = policy.webId ?? owner;
        if (!webId) throw new DriveAccessError("Owner WebID unavailable");
        required = { url: `${url}.acl`, etag: "", dataset: privateAcl(url, webId) };
        if (current.ok) {
          protectedEtag = validator(url, opts.ifMatch ?? current.headers.get("etag"));
          const own = await captureOwnAccess(url, current.headers);
          if (
            previous &&
            (previous.etag !== own?.policy?.etag ||
              !samePolicy(previous.dataset, own.policy.dataset))
          )
            throw new DriveAccessError("Trash index protection changed");
          const secured = await provision.protect(url, required, url, {
            identity: {
              url,
              etag: protectedEtag,
              verifyHeaders: opts.verifyHeaders ?? access.captureEndpoint(url, current.headers),
            },
            knownAcl: own?.url,
            expectedAcl: own?.policy ?? null,
            keepPrivate,
          });
          // Pin the exact own policy, even if a later look could inherit identical grants.
          if (keepPrivate) required = secured;
        } else {
          if (current.status !== 404) throw errorFor(current.status, url);
          // Both flights are for empty, conditionally created siblings under a secured
          // parent. Drain them before filling either one or beginning any outer rollback.
          const [made, sibling] = await Promise.allSettled([
            provision.file(
              url,
              required,
              url,
              () => rawPut(url, "", { "content-type": opts.contentType, "if-none-match": "*" }),
              () => {},
            ),
            effects?.stageSibling?.(),
          ]);
          if (made.status === "rejected") throw made.reason;
          unfilled = made.value;
          if (sibling.status === "rejected") {
            await provision.discard(url, unfilled).catch(rethrowPendingDeletion);
            throw sibling.reason;
          }
          protectedEtag = validator(url, unfilled.response.headers.get("etag"));
          if (keepPrivate) required = unfilled.policy;
        }
      }
    }
    if (effects?.onProtected) {
      // A real source can never be archived as a demo resource without an own policy.
      if (!unfilled?.policy) throw new DriveAccessError("Archive protection unavailable");
      required = unfilled.policy;
      effects.onProtected(required);
    }
    const headers: PayloadWrite["headers"] = { "content-type": opts.contentType };
    if (opts.ifNoneMatch) headers["if-none-match"] = opts.ifNoneMatch;
    if (opts.ifMatch) headers["if-match"] = opts.ifMatch;
    if (protectedEtag) {
      delete headers["if-none-match"];
      headers["if-match"] = protectedEtag;
    }
    // Metadata updates may never mint a container. Even a concurrent deletion
    // must fail its precondition instead of recreating a folder outside its flight.
    if (url.endsWith("/") && !headers["if-match"])
      headers["if-match"] = validator(url, (await stat(url)).etag);
    const previous = opts.previousIndex;
    const response = await guardedWrite(
      url,
      { method: "PUT", headers, body },
      false,
      verifyAccess,
      scope,
      {
        ...effects,
        emptyFile: !!unfilled || !!effects?.emptyFile,
        identityChecks: [
          ...(effects?.identityChecks ?? []),
          ...(previous
            ? [() => verifyIndex(url, previous, validator(url, opts.ifMatch), opts.verifyHeaders)]
            : []),
        ],
        verifyHeaders: (headers) => {
          opts.verifyHeaders?.(headers);
          effects?.verifyHeaders?.(headers);
        },
      },
      required,
    ).catch(async (error: unknown) => {
      await discardUnfilled(url, unfilled, error);
      throw error;
    });
    if (keepPrivate && required) {
      scope.indexes ??= new Map();
      scope.indexes.set(url, required);
    }
    // A replacement supersedes the previous listing's declarations before its refresh completes.
    resources.delete(url);
    responseTypes.delete(url);
    return {
      etag: validator(
        url,
        strongEtag(response.headers.get("etag")) ?? readBackValidators.get(response),
      ),
    };
  };

  const rawPut = async (
    target: string,
    body: "",
    headers: PayloadWrite["headers"],
    parents?: readonly ResourceAssertion[],
  ): Promise<Response> => {
    // The provisioner already guards ancestors before holding this flight.
    // Re-entering it would wait on its own work or reverse the lock order.
    return guardedWrite(
      target,
      {
        method: "PUT",
        body,
        headers,
      },
      true,
      undefined,
      parents && Object.assign(new Set<AccessCheck>(), { parents }),
      undefined,
      undefined,
      true,
    );
  };

  const provision = ancestorGuard({
    storageUrl,
    http,
    access,
    readRdf,
    putFolder: (url) =>
      rawPut(url, "", {
        "content-type": "text/turtle",
        "if-none-match": "*",
        link: '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
      }),
    error: errorFor,
    owner: () => owner,
    deleteVersion: (url, etag, checks) =>
      deleteVersion(url, versions.current(url, etag), undefined, checks),
    onVersion: versions.advance,
    ...(options.onPrivateFolder ? { onPrivateFolder: options.onPrivateFolder } : {}),
    ...(options.onProtectionChange ? { onProtectionChange: options.onProtectionChange } : {}),
  });
  const createFolder: DriveClient["createFolder"] = async (url, policy) => {
    const target = url.endsWith("/") ? url : `${url}/`;
    await provision.folder(target, policy);
  };

  // Read and validate the complete tree before the first destination write or DELETE.
  const snapshot = async (
    url: string,
    bodies: boolean,
    approvedDiscovery?: ResourceAssertion["verifyHeaders"],
    recoveryBody?: Blob,
    progress?: { readonly watch: TransferWatch; done: number },
  ): Promise<SourceSnapshot> => {
    progress?.watch.signal?.throwIfAborted();
    const captured = (node: SourceSnapshot) => {
      if (progress) {
        progress.watch.onStage?.({ stage: "reading", done: ++progress.done });
        progress.watch.signal?.throwIfAborted();
      }
      return node;
    };
    if (bodies) await provision.check(url);
    const policy = (headers: Headers): Promise<AccessState> =>
      bodies
        ? access.snapshot(url, headers)
        : Promise.resolve({ status: "unknown", cause: "Not read" });
    if (url.endsWith("/")) {
      const { items, etag, dataset, headers } = await listing(url);
      approvedDiscovery?.(headers);
      validator(url, etag);
      const own = await policy(headers);
      const binding = bodies ? await bindAccess(access, url, url, false, own) : undefined;
      const capturedDiscovery = access.captureEndpoint(url, headers);
      const verifyHeaders: ResourceAssertion["verifyHeaders"] = (headers) => {
        approvedDiscovery?.(headers);
        capturedDiscovery(headers);
      };
      // Bound the fan-out to a single level. Don't start another subtree
      // inside a batch of files, or deep folders would multiply the limit.
      const children: SourceSnapshot[] = [];
      for (let first = 0; first < items.length; ) {
        let end = first;
        while (bodies && end < items.length && !items[end]?.url.endsWith("/")) end++;
        const read = (child: DriveItem) =>
          snapshot(child.url, bodies, undefined, undefined, progress);
        children.push(...(await settleTogether(items.slice(first, end), read)));
        if (end < items.length) children.push(await read(items[end] as DriveItem));
        first = end + 1;
      }
      // A cached listing cannot certify children inspected after a root replacement.
      await checkResourceIdentity(url, versions.current(url, etag), verifyHeaders);
      versions.track(url);
      return captured({
        url,
        etag,
        children,
        demo: headers.get("x-solid-demo-access-control") === "none",
        // Retain application RDF as well as the pinned identity. A matching
        // empty graph alone cannot authorize deleting a later container version.
        data: containerData(dataset, url),
        access: own,
        verifyHeaders,
        ...(binding ? { binding } : {}),
      });
    }
    const response = await ensureOk(
      await http(url, bodies && !recoveryBody ? undefined : { method: "HEAD" }),
      url,
    );
    approvedDiscovery?.(response.headers);
    const etag = response.headers.get("etag") ?? undefined;
    validator(url, etag);
    const look = bodies && !approvedDiscovery ? access.looks.recent() : undefined;
    if (look) access.observe(look, url, response.headers);
    const own = look
      ? await access.snapshot(url, response.headers, look)
      : await policy(response.headers);
    const binding = bodies ? await bindAccess(access, url, url, false, own) : undefined;
    const description = bodies
      ? await descriptions.capture(url, response.headers).catch((error) => {
          void response.body?.cancel().catch(() => {});
          throw error;
        })
      : undefined;
    const contentType =
      recoveryBody?.type ?? response.headers.get("content-type") ?? "application/octet-stream";
    // A CSS description update needs a strong version and a bounded read-back.
    // Apply that same budget before buffering the original, even with no length.
    let body = recoveryBody;
    if (description?.data.size) {
      const limit = isRdf(contentType) ? RDF_READ_BACK_LIMIT : BYTE_READ_BACK_LIMIT;
      if (isCheckedTag(etag) || (body?.size ?? 0) > limit) {
        void response.body?.cancel().catch(() => {});
        throw new DriveDescriptionError();
      }
      body ??= await boundedBody(response, limit);
      if (!body) throw new DriveDescriptionError();
    } else if (bodies && !body) body = await response.blob();
    const capturedDiscovery = access.captureEndpoint(url, response.headers);
    const verifyHeaders: ResourceAssertion["verifyHeaders"] = (headers) => {
      approvedDiscovery?.(headers);
      capturedDiscovery(headers);
      if (bodies) verifyDescriptionLink(url, headers, description);
    };
    await checkResourceIdentity(url, etag, verifyHeaders);
    return captured({
      url,
      etag,
      children: undefined,
      ...(description ? { description } : {}),
      demo: response.headers.get("x-solid-demo-access-control") === "none",
      access: own,
      verifyHeaders,
      ...(binding ? { binding } : {}),
      ...(body ? { body, contentType } : {}),
    });
  };

  function validator(url: string, etag: string | null | undefined): string {
    if (!etag || !isStrongEtag(etag)) throw new DriveError("missing-validator", 409, url);
    return etag;
  }

  const deleteVersion = async (
    url: string,
    etag: string | undefined,
    recovery: string | undefined,
    commit: CommitChecks &
      CommitEffects & {
        readonly verifyHeaders: NonNullable<CommitChecks["verifyHeaders"]>;
        readonly survivors?: readonly ResourceAssertion[];
      },
    scope: AccessScope = new Set(),
  ) => {
    access.assertContentDestination(url);
    // Only a transferred file brings a complete, pinned access path to
    // the final parent checks. A plain recursive removal still needs its
    // independent parent preflight as well as the captured discovery.
    const parents = await versions.prepare(url, scope.branch ? commit.survivors : undefined);
    await deletion.remove(url, validator(url, etag), recovery, {
      ...commit,
      survivors: [...(commit.survivors ?? []), ...parents].map((identity) =>
        finalIdentity(identity, (headers) => {
          identity.verifyHeaders(headers);
          verifyScopeHeaders(scope, identity.url, headers);
        }),
      ),
      afterCommit: (response) => versions.committed(parents, response),
    });
    resources.delete(url);
    responseTypes.delete(url);
  };

  // A traversal keeps the approved receipts. A node asks for its own
  // checks again after recording the pending DELETE and on every retry.
  const deleteSnapshot = async (
    source: SourceSnapshot,
    plan: Pick<CommitChecks, "policyGuards" | "deletionIntent"> & {
      deleted: string[];
      path: (node: SourceSnapshot) => AccessScope;
      verifyAccess: (look: AccessLook, path: AccessScope) => Promise<void>;
      identityCheck: (source: SourceSnapshot) => Promise<void>;
      survivors: readonly ResourceAssertion[];
      disarm: (url: string) => readonly Compensation[];
      recovery?: (url: string) => string;
      retired?: (url: string) => void;
      verifyLease?: () => void;
      weakPolicies?: readonly OwnAccess[];
      beforeItem?: () => void;
      removed?: () => void;
    },
    ancestors: readonly ResourceAssertion[] = [],
  ) => {
    const path = plan.path(source);
    if (source.children?.length) {
      await plan.verifyAccess(access.looks.fresh(), path);
      const parents = [
        ...ancestors,
        {
          url: source.url,
          etag: validator(source.url, source.etag),
          verifyHeaders: source.verifyHeaders,
        },
      ];
      for (const child of source.children) await deleteSnapshot(child, plan, parents);
      // Only the receipts for our child DELETEs can explain a new validator.
      // A later listing cannot authorize recreation or introduce new members.
      const current = await requireFolder(source.url, source.data as Store, new Set());
      if (current.etag !== versions.current(source.url, source.etag))
        throw new DriveError("conflict", 412, source.url);
    }
    plan.beforeItem?.();
    const copy = plan.recovery?.(source.url);
    await deleteVersion(
      source.url,
      versions.current(source.url, source.etag),
      copy,
      {
        verifyHeaders: (headers) => {
          source.verifyHeaders(headers);
          verifyScopeHeaders(path, source.url, headers);
          plan.verifyLease?.();
        },
        rechecks: [() => plan.verifyAccess(access.looks.fresh(), path)],
        identityChecks: [
          async () => {
            await plan.identityCheck(source);
            if (source.children && isCheckedTag(versions.current(source.url, source.etag)))
              await requireFolder(source.url, source.data as Store, new Set());
          },
        ],
        survivors: [...plan.survivors, ...ancestors],
        ...(plan.deletionIntent ? { deletionIntent: plan.deletionIntent } : {}),
        accessLinks: branchLinks(path, source.url, copy),
        policyBodies: access.policyBodies([
          ...(path.branch?.policies() ?? []),
          ...(plan.weakPolicies ?? []),
        ]),
        policyGuards: [...scopePolicyGuards(path), ...(plan.policyGuards ?? [])],
        disarm: plan.disarm(source.url),
        onCommit: () => {
          plan.deleted.push(source.url);
          retireScope(path, source.url);
          plan.retired?.(source.url);
        },
      },
      path,
    );
    plan.removed?.();
  };

  const stageCopyFile = async (
    source: SourceSnapshot,
    to: string,
    policy: OwnAccess | undefined,
    created: CreatedResource[],
    bindAccess: (url: string, policy?: OwnAccess) => Promise<void>,
    verifyAccess: VerifyAccess,
    compensation: Compensation,
    scope?: AccessScope,
  ): Promise<CreatedResource> => {
    const branch = scope?.branch;
    if (!policy && !branch) await bindAccess(to);
    const resource: CreatedResource = {
      url: to,
      source,
      etag: undefined,
    };
    const result = await provision.file(
      to,
      policy,
      source.url,
      () =>
        rawPut(
          to,
          "",
          {
            "content-type": source.contentType as string,
            "if-none-match": "*",
          },
          scope?.parents,
        ),
      (response) => {
        captureResource(resource, response.headers.get("etag"), response.headers);
        created.push(resource);
      },
      verifyAccess,
      { arm: [compensation] },
      branch?.bound,
      scope?.parents,
      scope?.history,
    );
    if (result.policy) {
      if (branch) resource.protection = result.policy;
      else await bindAccess(to, result.policy);
    }
    return resource;
  };

  async function copyDescription(
    resource: CreatedResource,
    body: Blob | string,
    type: string,
    verify: VerifyAccess,
    scope: AccessScope,
  ) {
    const { source, url } = resource;
    if (!source.description?.data.size) return;
    const parents = await versions.prepare(url);
    const { response, ...saved } = await descriptions.copy(
      source.description,
      {
        url: source.url,
        etag: validator(source.url, source.etag),
        verifyHeaders: source.verifyHeaders,
      },
      {
        url,
        etag: validator(url, resource.etag),
        verifyHeaders: (headers) => verifyScopeHeaders(scope, url, headers),
      },
      body,
      type,
      () => verify(access.looks.fresh()),
      [
        ...scopePolicyGuards(scope),
        ...parents.map((parent) =>
          finalIdentity(parent, (headers) => verifyScopeHeaders(scope, parent.url, headers)),
        ),
      ],
      guardedWrite,
    );
    resource.described = saved;
    versions.committed(parents, response);
    await verify(access.looks.fresh());
  }

  const copySnapshot = async (
    source: SourceSnapshot,
    to: string,
    created: CreatedResource[],
    checks: (source: SourceSnapshot) => {
      bind: (url: string, policy?: OwnAccess) => Promise<void>;
      verify: VerifyAccess;
      scope: AccessScope;
    },
    compensation: Compensation,
    /** Called as each item begins and once it is complete. */
    onItem: (complete: boolean, url: string) => void,
    stagedFile?: CreatedResource,
  ) => {
    onItem(false, source.url);
    const { bind: bindAccess, verify: verifyAccess, scope } = checks(source);
    if (!scope.branch) await verifyAccess(access.looks.recent());
    const policy =
      source.targetAccess ?? (source.access.status === "known" ? source.access.policy : undefined);
    if (source.children) {
      const data = movedFolderData(source, to);
      const resource: CreatedResource = {
        url: to,
        source,
        etag: undefined,
        data: new Store(),
      };
      let decision: ContainerPolicy;
      if (policy) decision = { kind: "archived", acl: policy, from: source.url };
      else if (source.demo) decision = { kind: "inherit-verified" };
      else {
        const inherited = requireAccess(
          await access.effective(to, true, false, access.looks.recent()),
          to,
        );
        // Ordinary moves retain inheritance when it is no wider than the
        // source. Confirmed widening gets a ledger and an explicit ACL instead.
        decision =
          source.inheritedAccess && !accessGains(source.inheritedAccess, inherited).length
            ? {
                kind: "inherit-verified",
                original: {
                  ...source.inheritedAccess,
                  dataset: access.retarget(source.inheritedAccess, source.url, to).dataset,
                },
              }
            : { kind: "archived", acl: inherited, from: to };
      }
      if (!policy && !source.demo) await bindAccess(to);
      const result = await provision.folder(
        to,
        decision,
        (response) => {
          captureResource(resource, response.headers.get("etag"), response.headers);
          created.push(resource);
        },
        undefined,
        verifyAccess,
        { arm: [compensation] },
      );
      if (result.policy) await bindAccess(to, result.policy);
      await verifyAccess(access.looks.recent());
      if (data.size) {
        const etag = validator(to, versions.current(to, resource.etag));
        await write(
          to,
          await serialize([...data]),
          {
            contentType: "text/turtle",
            ifMatch: etag,
          },
          { kind: "protect-ancestors" },
          verifyAccess,
          scope,
          {
            arm: [compensation],
            identityChecks: folderChecks(to, etag, new Store(), new Set()),
            onWritten: (response) => {
              captureResource(resource, response.headers.get("etag"), response.headers);
              resource.data = data;
            },
          },
        );
        await verifyAccess(access.looks.recent());
        const current = await listing(to);
        checkContainerVersion(resource, current.etag);
        if (!sameGraph(data, containerData(current.dataset, to)))
          throw new DriveError("conflict", 409, to);
      }
      if (!source.demo && resource.etag)
        scope.parents = [
          ...(scope.parents ?? []),
          {
            url: to,
            etag: validator(to, resource.etag),
            verifyHeaders: (headers) => verifyScopeHeaders(scope, to, headers),
          },
        ];
      for (const child of source.children)
        await copySnapshot(
          child,
          `${to}${child.url.slice(source.url.length)}`,
          created,
          checks,
          compensation,
          onItem,
        );
    } else {
      // The placeholder, payload and description share one rollback receipt, including
      // when Trash has already protected the empty file alongside its access archive.
      const resource: CreatedResource =
        stagedFile ??
        (source.demo
          ? { url: to, source, etag: undefined }
          : await stageCopyFile(
              source,
              to,
              policy,
              created,
              bindAccess,
              verifyAccess,
              compensation,
              scope,
            ));
      await write(
        to,
        source.body as Blob,
        {
          contentType: source.contentType as string,
          ...(source.demo
            ? { ifNoneMatch: "*" as const }
            : { ifMatch: validator(to, resource.etag) }),
        },
        { kind: "protect-ancestors" },
        verifyAccess,
        scope,
        {
          emptyFile: !source.demo,
          arm: [compensation],
          onWritten: (response) => {
            captureResource(resource, response.headers.get("etag"), response.headers);
            resource.payload = source.body as Blob;
            if (source.demo) created.push(resource);
          },
        },
      );
      if (!scope.branch) await verifyAccess(access.looks.recent());
      await copyDescription(
        resource,
        source.body as Blob,
        source.contentType as string,
        verifyAccess,
        scope,
      );
    }
    onItem(true, source.url);
  };

  const verifySnapshotIdentity = async (source: SourceSnapshot) => {
    const etag = versions.current(source.url, source.etag);
    if (source.description) await descriptions.confirm(source.description);
    if (source.body && isCheckedTag(etag)) await requireBytes(source.url, source.body);
    if (source.children) {
      // Membership may change as children are restored. The recovered application
      // RDF must still exist before its destination can be discarded or overwritten.
      const current = await listing(source.url);
      if (!containsGraph(source.data as Store, containerData(current.dataset, source.url)))
        throw new DriveError("conflict", 412, source.url);
      if (current.etag !== etag) throw new DriveError("conflict", 412, source.url);
    }
    await checkResourceIdentity(source.url, etag, source.verifyHeaders);
  };

  const recoveryOwnerFor = (policy: OwnAccess, demo: boolean | undefined) => {
    const webId = owner ?? policyOwner(policy);
    if (!demo && !webId) throw new DriveAccessError("Recovery owner unavailable");
    return webId;
  };

  /** The last check before removing a failed copy must cover its notes too.
   * Keep the file's original PUT receipt even if the PATCH advanced the ETag. */
  function rollbackIdentity(resource: CreatedResource, etag: string): RemovalIdentity {
    const identity: ResourceAssertion = {
      url: resource.url,
      etag,
      // Private recovery can still save a backup without an ACL receipt. Require
      // that receipt at the final conditional HEAD before clearing anything.
      verifyHeaders: (headers) => {
        access.verifyEndpoint(resource.url, headers, createdOwnAccess(resource));
        // A destination can advertise a description even when the source did
        // not. No receipt covers those notes, so a rollback cannot discard them.
        if (!resource.source.children && !resource.source.description)
          verifyDescriptionLink(resource.url, headers, undefined);
      },
    };
    const contentChecks = resource.source.children
      ? folderChecks(resource.url, etag, resource.data as Store)
      : payloadChecks(resource.url, etag, resource.payload ?? "");
    if (!resource.source.description) return { ...identity, contentChecks };
    let description: FileDescription | undefined;
    return {
      ...identity,
      contentChecks: [
        ...contentChecks,
        async () => {
          description = await descriptions.verifyRollback(
            identity,
            resource.described?.description,
          );
        },
      ],
      verifyHeaders: (headers: Headers): undefined => {
        identity.verifyHeaders(headers);
        verifyDescriptionLink(identity.url, headers, description);
      },
    };
  }

  const secureRetained = async (
    resource: CreatedResource,
    webId: string | undefined,
  ): Promise<{ urls: string[]; warning?: unknown }> => {
    let policy =
      resource.protection ??
      resource.source.targetAccess ??
      resource.source.inheritedAccess ??
      resource.source.binding?.source;
    if (!policy || !resource.etag) return { urls: [resource.url] };
    // Retained transfer bytes are recovery, not a continuation of captured
    // sharing. Source access can fail before deletion or during rollback itself.
    // Both branches use this invariant, including Copy and descendant cleanup.
    if (webId) policy = { ...policy, dataset: privateAcl(resource.url, webId) };
    try {
      // A successful conditional insert on our newly created file can
      // advance its version. Only use that certified version to restrict
      // access, and only while the graph and captured ACL are still ours.
      const described = resource.described;
      if (described) await descriptions.confirm(described.description);
      const identity = {
        url: resource.url,
        etag: validator(
          resource.url,
          versions.current(resource.url, described?.etag ?? resource.etag),
        ),
      };
      if (resource.source.demo)
        await checkResourceIdentity(identity.url, identity.etag, (headers) =>
          access.verifyEndpoint(identity.url, headers, undefined),
        );
      else {
        const own = createdOwnAccess(resource);
        await provision.protect(resource.url, policy, resource.url, {
          identity: {
            ...identity,
            verifyHeaders: (headers) => {
              access.verifyEndpoint(identity.url, headers, own);
              if (described) verifyDescriptionLink(identity.url, headers, described.description);
            },
          },
          restrict: true,
          knownAcl: own?.url,
          expectedAcl: own?.policy ?? null,
        });
      }
      return { urls: [resource.url] };
    } catch (warning) {
      // Clearing the file would also erase its description. A failed access
      // or identity check gives no authority over someone else's new notes.
      const described = resource.described;
      const urls = await quarantine(
        resource.url,
        described ? null : rollbackIdentity(resource, validator(resource.url, resource.etag)),
        policy,
        [
          {
            body: resource.source.body ?? (await serialize([...(resource.data as Store)])),
            type: resource.source.contentType ?? "text/turtle",
          },
          ...(await recoveryDescription(resource.source)),
        ],
        resource.source.demo,
      );
      return { urls: described ? [resource.url, ...urls] : urls, warning };
    }
  };

  const rollback = async (
    created: CreatedResource[],
    binding: AccessBinding,
    recoveryOwner: string | undefined,
    watch?: TransferWatch,
  ) => {
    const retained: string[] = [];
    let pending: unknown;
    const checked = cleanupProgress(watch, "undoing", created.length);
    for (const resource of [...created].reverse()) {
      try {
        const own = createdOwnAccess(resource);
        if (resource.url.endsWith("/")) {
          const expected = resource.data as Store;
          validator(resource.url, resource.etag);
          // Our completed child cleanup changed membership. Capture the empty
          // representation once; a subsequent 412 must never refresh its identity.
          const current = await listing(resource.url);
          checkContainerVersion(resource, current.etag);
          await discardVersion({
            url: resource.url,
            captured: { content: current.dataset, etag: current.etag },
            read: async () => {
              const current = await listing(resource.url);
              return { content: current.dataset, etag: current.etag };
            },
            owns: (data) => ownsEmptyContainer(resource.url, expected, data),
            remove: (etag) =>
              binding.rollback(() =>
                deleteVersion(resource.url, etag, undefined, {
                  policyGuards: ownAccessGuards(own),
                  verifyHeaders: (headers) => access.verifyEndpoint(resource.url, headers, own),
                  rechecks: [() => access.checkOwn(own)],
                  identityChecks: [() => verifySnapshotIdentity(resource.source)],
                }),
              ),
          });
        } else {
          await discardVersion({
            url: resource.url,
            captured: { content: resource.etag, etag: resource.etag },
            read: async () => {
              const current = await stat(resource.url);
              return { content: current.etag, etag: current.etag };
            },
            owns: (etag) => etag === resource.etag,
            remove: (etag) => {
              const identity = rollbackIdentity(resource, etag);
              return binding.rollback(() =>
                deleteVersion(resource.url, etag, undefined, {
                  policyGuards: ownAccessGuards(own),
                  verifyHeaders: identity.verifyHeaders,
                  rechecks: [() => access.checkOwn(own)],
                  identityChecks: [
                    () => verifySnapshotIdentity(resource.source),
                    ...identity.contentChecks,
                  ],
                }),
              );
            },
          });
        }
      } catch (error) {
        if (isMissingItem(error) && (error as DriveError).url === resource.url) continue;
        if (error instanceof DriveDeletePendingError) pending = error;
        // Refused source validation must not strand the retained recovery under
        // widened access. Only its captured destination identity authorizes repair.
        try {
          const secured = await secureRetained(resource, recoveryOwner);
          retained.push(...secured.urls);
          if (!pending) pending = secured.warning;
        } catch (cause) {
          retained.push(resource.url);
          if (cause instanceof DrivePartialFailureError)
            retained.push(...cause.retainedDestinations);
          pending = cause instanceof Error ? cause : new DriveAccessError(cause);
        }
        if (isDeletionFailure(error) && !pending) pending = error;
      } finally {
        checked();
      }
    }
    return { retained, pending };
  };

  const bindRecoveryPolicy = (
    url: string,
    captured: PolicyArchiveSnapshot | undefined,
    scope: AccessScope,
  ) => {
    const archiveUrl = policyArchiveOf(url) as string;
    const identity = {
      url: archiveUrl,
      etag: captured ? validator(archiveUrl, captured.etag) : null,
      ...(captured?.verifyHeaders ? { verifyHeaders: captured.verifyHeaders } : {}),
    };
    scope.archives ??= new Map();
    scope.archives.set(archiveUrl, captured ?? null);
    let active = true;
    const reads = new WeakMap<AccessLook, Promise<void>>();
    scope.add({
      receiptOnly: !isCheckedTag(identity.etag),
      binding: {
        get identities() {
          return active ? [identity] : [];
        },
        recheck: async (look = new Map()) => {
          if (!active) return;
          const pending = reads.get(look);
          if (pending) return pending;
          const verify = async () => {
            if (
              captured &&
              isCheckedTag(identity.etag) &&
              !(await holdsBytes(http, archiveUrl, new Blob([captured.content])))
            )
              throw new DriveError("conflict", 412, archiveUrl);
            await checkIdentity(
              http,
              identity.url,
              identity.etag,
              errorFor,
              false,
              identity.verifyHeaders,
            );
          };
          const checked = verify();
          reads.set(look, checked);
          return checked;
        },
        retire: (removed) => {
          if (removed === archiveUrl) active = false;
        },
      },
    });
  };
  /** Archived grants describe the original; use the preflight bytes and validator throughout. */
  const archivePolicies = new WeakMap<PolicyArchiveSnapshot, Record<string, ArchivedAcl | null>>();
  const recoveryPolicy = async (
    url: string,
    destination: string,
    own: OwnAccess,
    scope: AccessScope,
    seen?: Set<string>,
  ): Promise<OwnAccess | undefined> => {
    const archiveUrl = policyArchiveOf(url);
    if (!archiveUrl) return undefined;
    if (!scope.archives?.has(archiveUrl)) {
      const response = await http(archiveUrl);
      if (!response.ok && response.status !== 404) throw new DriveAccessError(response.status);
      bindRecoveryPolicy(
        url,
        response.status === 404
          ? undefined
          : {
              content: await response.text(),
              etag: response.headers.get("etag") ?? undefined,
              verifyHeaders: access.captureEndpoint(archiveUrl, response.headers),
            },
        scope,
      );
    }
    const captured = (scope.archives as Map<string, PolicyArchiveSnapshot | null>).get(archiveUrl);
    if (!seen?.has(archiveUrl))
      await checkIdentity(
        http,
        archiveUrl,
        captured?.etag ?? null,
        errorFor,
        false,
        captured?.verifyHeaders,
      );
    seen?.add(archiveUrl);
    // Keep the archive pinned for cleanup, even when restoring without its old grants.
    if (isBoardOriginal(options, destination)) {
      if (!owner) throw new DriveAccessError("Owner WebID unavailable");
      return { url: own.url, etag: "", dataset: privateAcl(url, owner) };
    }
    if (!captured) return undefined;
    let policies = archivePolicies.get(captured);
    if (!policies) {
      policies = JSON.parse(captured.content) as Record<string, ArchivedAcl | null>;
      archivePolicies.set(captured, policies);
    }
    const saved = policies[url];
    if (saved === undefined) throw new DriveAccessError("Missing archived policy");
    if (saved === null) return own;
    return access.retarget(
      {
        url: saved.acl,
        etag: "",
        dataset: await parseRdf(saved.turtle, "text/turtle", { baseIRI: saved.acl }),
      },
      saved.resource,
      url,
      own.url,
    );
  };

  const preparePolicies = async (
    source: SourceSnapshot,
    from: string,
    to: string,
    privateOwner?: string,
    archiveContainers?: (archive: string) => Promise<void>,
    verifyAccess?: VerifyAccess,
    scope: AccessScope = new Set(),
    stageFile?: () => Promise<void>,
    watch?: TransferWatch,
  ) => {
    if (!source.demo) {
      const nodes = snapshots(source);
      let done = 0;
      const preparing = () => {
        watch?.onStage?.({ stage: "preparing", done: ++done, total: nodes.length });
        watch?.signal?.throwIfAborted();
      };
      if (privateOwner) {
        // WAC own grants override defaults. Archive the original policies under
        // private Trash before replacing ALL recovery grants with owner-only ones.
        const archive: Record<string, ArchivedAcl> = {};
        const containers: Record<string, ArchivedAcl> = {};
        for (const node of nodes) {
          const destination = `${to}${node.url.slice(from.length)}`;
          const original = requireAccess(capturedAccess(node), node.url);
          const restricted = privateAcl(node.url, privateOwner);
          // Older open tabs restore from the archive itself.
          const grants = isBoardOriginal(options, node.url) ? restricted : original.dataset;
          archive[destination] = {
            resource: node.url,
            acl: original.url,
            turtle: await serialize([...grants]),
          };
          if (node.children && node.access.status === "known")
            containers[node.url] = {
              resource: node.url,
              acl: node.access.policy.url,
              turtle: await serialize([...node.access.policy.dataset]),
            };
          node.targetAccess = {
            url: `${node.url}.acl`,
            etag: "",
            dataset: restricted,
          };
          preparing();
        }
        await verifyAccess?.(access.looks.recent());
        // A file on its own has no folder whose rules would have to be found again.
        if (Object.keys(containers).length > 0) {
          await archiveContainers?.(JSON.stringify(containers));
          await verifyAccess?.(access.looks.recent());
        }
        const url = policyArchiveOf(to);
        if (!url || url === to) throw new DriveError("conflict", 409, to);
        // Keep the archive's own PUT receipt and the endpoint checked with that write.
        // A later HEAD cannot adopt a different archive as the one we just made.
        let verifyArchive!: ResourceAssertion["verifyHeaders"];
        let protection!: OwnAccess;
        const content = JSON.stringify(archive);
        const saved = await write(
          url,
          content,
          {
            contentType: "application/json",
            ifNoneMatch: "*",
          },
          { kind: "owner-only", webId: privateOwner },
          undefined,
          scope,
          {
            stageSibling: stageFile,
            onProtected: (policy) => {
              protection = policy;
            },
            verifyHeaders: (headers) => {
              verifyArchive ??= access.captureEndpoint(url, headers);
              return verifyArchive(headers);
            },
          },
        );
        await verifyAccess?.(access.looks.recent());
        return {
          url,
          etag: validator(url, saved.etag),
          verifyHeaders: verifyArchive,
          protection,
          content,
        };
      } else {
        const seen = new Set<string>();
        for (const node of nodes) {
          const saved = await recoveryPolicy(
            node.url,
            `${to}${node.url.slice(from.length)}`,
            requireAccess(capturedAccess(node), node.url),
            scope,
            seen,
          );
          if (saved) node.targetAccess = saved;
          if (scope.archives) preparing();
        }
      }
    }
  };

  const mergeContainer = async (
    from: string,
    to: string,
    decision: PreservePolicy,
    scope: AccessScope,
    opts: Parameters<DriveClient["mergeContainer"]>[3],
  ) => {
    requirePolicy(decision, ["preserve-source"]);
    access.assertContentDestination(to);
    const capturedGuards = (opts?.sourceGuards ?? []).map((identity) =>
      requireResourceAssertion(identity, errorFor),
    );
    for (const identity of capturedGuards) versions.track(identity.url);
    await provision.check(from);
    const original = await listing(from);
    const originalDiscovery = access.captureEndpoint(from, original.headers);
    opts?.verifyHeaders?.(original.headers);
    versions.track(from);
    if (opts?.ifMatch !== undefined && original.etag !== opts.ifMatch)
      throw new DriveError("conflict", 412, from);
    const own = await access.snapshot(from, original.headers);
    const binding = await bindAccess(access, from, to, false, own);
    const recoveryOwner = recoveryOwnerFor(
      binding.source,
      original.headers.get("x-solid-demo-access-control") === "none",
    );
    const source: SourceSnapshot = {
      url: from,
      etag: original.etag,
      children: [],
      data: containerData(original.dataset, from),
      demo: original.headers.get("x-solid-demo-access-control") === "none",
      access: own,
      verifyHeaders: (headers) => {
        opts?.verifyHeaders?.(headers);
        originalDiscovery(headers);
      },
      binding,
    };
    const effective = capturedAccess(source);
    requireAccess(effective, from);
    if (effective.status === "known") source.inheritedAccess = effective.policy;
    const verifyMerge = async (look: AccessLook) => {
      await binding.recheck(look);
      for (const identity of [
        ...capturedGuards,
        { url: from, etag: validator(from, original.etag), verifyHeaders: source.verifyHeaders },
      ])
        await checkResourceIdentity(identity.url, versions.identity(identity).etag, (headers) => {
          identity.verifyHeaders(headers);
          binding.verifyEndpoint(identity.url, headers);
          verifyScopeHeaders(scope, identity.url, headers);
        });
    };
    await preparePolicies(source, from, to, undefined, undefined, undefined, scope);
    const policy = source.demo
      ? undefined
      : (source.targetAccess ?? requireAccess(effective, from));
    let created = false;
    const resource: CreatedResource = {
      url: to,
      source,
      etag: undefined,
      data: new Store(),
    };
    let previous: Store | undefined;
    const compensation = new Compensation(async () => {
      // An ambiguous recovery DELETE may have committed despite response loss.
      // Never remove recovered RDF unless its recovery endpoint still exists.
      await deletion.guard(from);
      const recovery = await http(from, { method: "HEAD", cache: "no-store" });
      if (recovery.status === 404 || recovery.status === 410) return;
      await ensureOk(recovery, from);
      if (created) {
        const cleanup = await rollback([resource], binding, recoveryOwner);
        if (cleanup.pending) throw cleanup.pending;
      } else if (previous && resource.etag) {
        // Our restored children changed membership. Hydrate the resulting
        // representation before committing the undo; a refusal never rebases it.
        const body = await serialize([...previous]);
        const restoredPolicy = binding.destinationPolicy;
        const expected = resource.data as Store;
        const mergedBody = await serialize([...expected]);
        validator(to, resource.etag);
        const current = await listing(to);
        checkContainerVersion(resource, current.etag);
        if (!sameGraph(expected, containerData(current.dataset, to)))
          throw new DriveError("conflict", 409, to);
        await binding.rollback(() =>
          replayOrQuarantine(
            to,
            restoredPolicy,
            {
              method: "PUT",
              headers: { "content-type": "text/turtle", "if-match": validator(to, current.etag) },
              body,
            },
            binding.destinationOwn,
            [
              { body, type: "text/turtle" },
              { body: mergedBody, type: "text/turtle" },
            ],
            {
              identityChecks: [() => verifySnapshotIdentity(source)],
              contentChecks: folderChecks(to, current.etag, expected),
            },
          ),
        );
        resource.etag = undefined;
      }
    });
    try {
      // Resolve the archive before creation, then hold one flight from the
      // durable requirement through empty PUT and ACL installation/verification.
      const result = await provision.folder(
        to,
        policy ? { kind: "archived", acl: policy, from } : { kind: "inherit-verified" },
        (response) => {
          captureResource(resource, response.headers.get("etag"), response.headers);
        },
        undefined,
        verifyMerge,
        { arm: [compensation] },
      );
      if (result.policy) {
        binding.installed(result.policy);
        resource.protection = result.policy;
      }
      created = true;
      await binding.recheck(access.looks.recent());
    } catch (error) {
      if (!(error instanceof DriveError && error.kind === "conflict")) {
        await compensation.rollback();
        throw error;
      }
    }
    if (
      !created &&
      policy &&
      accessGains(access.forResource(policy, from), requireAccess(await access.effective(to), to))
        .length
    )
      throw new DriveAccessError("Existing destination grants wider access");
    const check = { binding, compensation, until: from };
    const recheck = () => recheckScope(new Set([check]));
    try {
      await binding.recheck(access.looks.recent());
      const current = await listing(to);
      versions.track(to);
      if (created) checkContainerVersion(resource, current.etag);
      else resource.etag = current.etag;
      previous = containerData(current.dataset, to);
      if (created && !ownsEmptyContainer(to, new Store(), current.dataset))
        throw new DriveError("conflict", 409, to);
      const data = new Store([
        ...containerData(current.dataset, to),
        ...movedFolderData(source, to),
      ]);
      if (sameGraph(containerData(current.dataset, to), data)) {
        scope.add(check);
        await recheck();
        return {
          recheck,
          disarm: [compensation],
          source: versions.identity({
            url: from,
            etag: validator(from, original.etag),
            verifyHeaders: source.verifyHeaders,
          }),
          destination: versions.identity({
            url: to,
            etag: validator(to, resource.etag),
            verifyHeaders: (headers: Headers): undefined => {
              binding.verifyEndpoint(to, headers);
            },
          }),
        };
      }
      await write(
        to,
        await serialize([...data]),
        {
          contentType: "text/turtle",
          ifMatch: validator(to, current.etag),
        },
        { kind: "protect-ancestors" },
        verifyMerge,
        undefined,
        {
          arm: [compensation],
          identityChecks: folderChecks(to, current.etag, previous),
          verifyHeaders: (headers) => {
            binding.verifyEndpoint(to, headers);
          },
          onWritten: (response) => {
            captureResource(resource, response.headers.get("etag"), response.headers);
            resource.data = data;
          },
        },
      );
      await binding.recheck(access.looks.recent());
      const verified = await listing(to);
      checkContainerVersion(resource, verified.etag);
      if (!sameGraph(data, containerData(verified.dataset, to)))
        throw new DriveError("conflict", 409, to);
      await binding.recheck(access.looks.recent());
      scope.add(check);
      return {
        recheck,
        disarm: [compensation],
        source: versions.identity({
          url: from,
          etag: validator(from, original.etag),
          verifyHeaders: source.verifyHeaders,
        }),
        destination: versions.identity({
          url: to,
          etag: validator(to, resource.etag),
          verifyHeaders: (headers: Headers): undefined => {
            binding.verifyEndpoint(to, headers);
          },
        }),
      };
    } catch (error) {
      await compensation.rollback();
      throw error;
    }
  };

  const transfer = async (
    from: string,
    to: string,
    moving: boolean,
    decision: MovePolicy,
    beforeDelete: BeforeDelete | undefined,
    privateOwner: string | undefined,
    archiveContainers: ((archive: string) => Promise<void>) | undefined,
    held: ReadonlySet<string>,
    scope: AccessScope,
    acceptedAccess?: OwnAccess,
    approvedEtag?: string,
    sourceGuards: readonly ResourceIdentity[] = [],
    approvedDiscovery?: ResourceAssertion["verifyHeaders"],
    approvedSource?: SourceSnapshot,
    watch?: TransferWatch,
  ): Promise<MoveResult> => {
    access.assertContentDestination(to);
    if (moving) access.assertContentDestination(from);
    if (from.endsWith("/") !== to.endsWith("/") || (from.endsWith("/") && to.startsWith(from))) {
      throw new DriveError("conflict", 409, to);
    }
    const ordinaryMove =
      moving && decision.kind === "confirm-move" && !privateOwner && !policyArchiveOf(from);
    const capturedGuards = sourceGuards.map((identity) =>
      requireResourceAssertion(identity, errorFor),
    );
    for (const identity of capturedGuards) versions.track(identity.url);
    await deletion.guard(from);
    // Renewed destination consent never renews the source content or policies.
    // Reuse the entire original capture, including descendants and bindings.
    const progress = watch && from.endsWith("/") ? { watch, done: 0 } : undefined;
    const source =
      approvedSource ?? (await snapshot(from, true, approvedDiscovery, undefined, progress));
    if (approvedSource) {
      const look = access.looks.fresh();
      await settleTogether(snapshots(source), async (node) => {
        watch?.signal?.throwIfAborted();
        await (node.binding as AccessBinding).recheck(look);
        await verifySnapshotIdentity(node);
      });
    }
    if (approvedEtag !== undefined && source.etag !== validator(from, approvedEtag))
      throw new DriveError("conflict", 412, from);
    // A late revocation must leave a private recovery copy. Establish its owner
    // before copying bytes or retiring any node, including children without Control.
    const recoveryOwner = recoveryOwnerFor((source.binding as AccessBinding).source, source.demo);
    // Reserve the captured tree before copying or removing any node. Child
    // cleanup shares the flight, including rollback after a failed copy.
    return sourceOperation(
      sourceUrls(source).flatMap((url) => [url, `${to}${url.slice(from.length)}`]),
      async (transferHeld) => {
        const nodes = snapshots(source);
        // Validate the whole tree before creating any destination or archive.
        for (const node of nodes) {
          access.assertContentDestination(`${to}${node.url.slice(from.length)}`);
          if (moving) access.assertContentDestination(node.url);
        }
        // Resolve every node, even for same-folder renames and descendants with own ACLs.
        // A missing Link or unreadable ancestor can never stand in for known absence.
        const effective = new Map<SourceSnapshot, AccessState>();
        for (const node of nodes) {
          const state = capturedAccess(node);
          effective.set(node, state);
          if (state.status === "known") node.inheritedAccess = state.policy;
        }
        for (const node of nodes) requireAccess(effective.get(node) as AccessState, node.url);
        await provision.guard(to, true);
        const destinationBinding = await bindAccess(access, from, to);
        let keepAccess = !ordinaryMove;
        if (ordinaryMove && !source.demo) {
          const inherited: SourceSnapshot[] = [];
          const affected = (node: SourceSnapshot, protectedDefaults: boolean) => {
            if (node.access.status === "none" && !protectedDefaults) inherited.push(node);
            // Any own ACL ends inheritance, including a deny-all default projection.
            const protectedChildren = protectedDefaults || node.access.status === "known";
            for (const child of node.children ?? []) affected(child, protectedChildren);
          };
          affected(source, false);
          if (inherited.length > 0) {
            const current = requireAccess(effective.get(source) as AccessState, from);
            const destination = requireAccess(
              await access.effective(to, true, false, access.looks.recent()),
              to,
            );
            let approvedDestination = acceptedAccess ?? destination;
            const widened = new Set<string>();
            for (const node of inherited)
              for (const agent of accessGains(
                requireAccess(effective.get(node) as AccessState, node.url),
                destination,
              ))
                widened.add(agent);
            const gains = [...widened];
            if (
              gains.length &&
              !(
                acceptedAccess &&
                acceptedAccess.url === destination.url &&
                !accessGains(acceptedAccess, destination).length
              )
            ) {
              if (!options.confirmAccess)
                throw new DriveAccessError("Access change requires confirmation");
              approvedDestination = destination;
              const choice = await options.confirmAccess({ from, to, gains, canKeep: true });
              if (choice === "cancel") throw new Error("Move cancelled");
              if (choice === "keep") {
                source.targetAccess = current;
                keepAccess = true;
              }
            }
            // Retry verifies the last consent's capture rather than adopting
            // the policy read after that consent, even with identical grants.
            destinationBinding.installed(approvedDestination, true);
          }
        }
        const created: CreatedResource[] = [];
        let cleanup: Awaited<ReturnType<typeof rollback>> | undefined;
        const compensation = new Compensation(async () => {
          cleanup = await rollback(created, destinationBinding, recoveryOwner, progress?.watch);
        });
        const bindings = new Map<string, AccessBinding>();
        for (const node of nodes) bindings.set(`source:${node.url}`, node.binding as AccessBinding);
        bindings.set(to, destinationBinding);
        const group = new Set<AccessCheck>();
        const register = (binding: AccessBinding, path?: AccessScope) => {
          const check = { binding };
          group.add(check);
          // A folder's children belong to this transfer. Index/lease writes
          // made by its caller protect their own records, not every child.
          if (!source.children || binding === destinationBinding) scope.add(check);
          path?.add(check);
        };
        for (const binding of bindings.values()) register(binding);
        let accessFailure = false;
        let deleting = false;
        let widenedAccess: readonly string[] | undefined;
        const checkedRules = (done: number, total: number) => {
          progress?.watch.onStage?.({
            stage: deleting ? "confirming-sharing" : "sharing",
            done,
            total,
          });
          if (!deleting) watch?.signal?.throwIfAborted();
        };
        const verifyAccess = async (look: AccessLook, path?: AccessScope) => {
          accessFailure = true;
          await recheckScope(
            path ?? new Set([...scope, ...group]),
            look,
            path ? undefined : checkedRules,
          );
          accessFailure = false;
          await settleTogether(capturedGuards, (identity) =>
            checkResourceIdentity(identity.url, versions.identity(identity).etag, (headers) => {
              identity.verifyHeaders(headers);
              verifyScopeHeaders(scope, identity.url, headers);
            }),
          );
        };
        const bindDestination = async (
          url: string,
          policy?: OwnAccess,
          path: AccessScope = scope,
        ) => {
          let binding = bindings.get(url);
          if (!binding) {
            await verifyAccess(access.looks.recent(), path);
            binding = await bindAccess(access, `${from}${url.slice(to.length)}`, url);
            bindings.set(url, binding);
            register(binding, path);
          }
          if (policy) {
            binding.installed(policy);
            // Policies are registered only after onCreated captures the placeholder.
            const resource = created.find((resource) => resource.url === url) as CreatedResource;
            resource.protection = policy;
          }
          await verifyAccess(access.looks.recent(), path);
        };
        const deleted: string[] = [];
        const gone = new Set<string>();
        let copied = 0;
        let verifyingCopy = false;
        const destinations = new Map<string, MoveResource & ResourceAssertion>();
        const copiedDescriptions = new Map<string, FileDescription>();
        const verifyDestination = async (original: SourceSnapshot, look?: AccessLook) => {
          const destination = destinations.get(original.url) as MoveResource & ResourceAssertion;
          const etag = validator(destination.url, destination.etag);
          const description = copiedDescriptions.get(original.url);
          await settleTogether(
            [
              ...(original.description && !gone.has(original.url) ? [original.description] : []),
              ...(description ? [description] : []),
            ],
            (item) => descriptions.confirm(item),
          );
          await checkResourceIdentity(destination.url, etag, (headers) => {
            destination.verifyHeaders(headers);
            if (look) access.observe(look, destination.url, headers);
          });
          if (destination.children && isCheckedTag(etag))
            await requireFolder(
              destination.url,
              movedFolderData(original, destination.url),
              new Set(destination.children),
            );
          if (isCheckedTag(etag) || isCheckedTag(original.etag))
            await verifyBytes(original, destination.url);
        };
        /**
         * A weak ETag may stay the same while bytes change, and the server will not hold the
         * original still. So the copy, and the original for as long as it exists, are read again
         * and compared with what was copied: an original goes only when all three are the same.
         */
        const verifyBytes = async ({ url: original, body }: SourceSnapshot, copy: string) => {
          if (!body) return;
          await settleTogether(gone.has(original) ? [copy] : [copy, original], async (url) => {
            if (!(await holdsBytes(http, url, body))) throw new DriveError("conflict", 412, url);
          });
        };
        try {
          let stagedFile: CreatedResource | undefined;
          const archive = await preparePolicies(
            source,
            from,
            to,
            privateOwner,
            archiveContainers,
            verifyAccess,
            scope,
            source.children
              ? undefined
              : async () => {
                  watch?.signal?.throwIfAborted();
                  stagedFile = await stageCopyFile(
                    source,
                    to,
                    source.targetAccess,
                    created,
                    bindDestination,
                    verifyAccess,
                    compensation,
                  );
                },
            progress?.watch,
          );
          if (keepAccess) {
            for (const node of nodes)
              if (!node.demo && node.access.status === "none" && node.targetAccess === undefined)
                node.targetAccess = requireAccess(effective.get(node) as AccessState, node.url);
          }
          // Keep the whole-tree checks at the transfer boundaries. A write inside
          // the tree depends on its own two endpoints and their parents, never on
          // every sibling. Include the caller's guards (e.g. a Restore archive)
          // in every path. Each binding still walks its full inheritance chain.
          const paths = new Map<string, AccessScope>();
          const pathOf = (node: SourceSnapshot) => paths.get(node.url) as AccessScope;
          const outside = new Set([...scope].filter((check) => !group.has(check)));
          // The archive's strong receipt (or its absence) is already
          // checked by the final HTTP group, after all other work. A
          // weak version still needs the actual archived content too.
          const hydrate = new Set([...outside].filter((check) => !check.receiptOnly));
          await copySnapshot(
            source,
            to,
            created,
            (node) => {
              const parent: AccessScope =
                node === source
                  ? outside
                  : (paths.get(parentOf(node.url) as string) as AccessScope);
              const path: AccessScope = new Set(parent);
              if (parent.parents && !node.demo) path.parents = parent.parents;
              if (scope.indexes) path.indexes = scope.indexes;
              path.add({ binding: node.binding as AccessBinding });
              if (node === source) path.add({ binding: destinationBinding });
              if (node !== source && !node.demo && !node.children) {
                path.history = parent.history ??= new Map();
                const endpoints: string[] = [];
                for (let url = node.url; ; url = parentOf(url) as string) {
                  endpoints.push(url, `${to}${url.slice(from.length)}`);
                  if (url === from) break;
                }
                path.branch = {
                  endpoints,
                  bound: (binding) => register(binding, path),
                  verify: (look) => verifyAccess(look, hydrate),
                  policies: () =>
                    [...path].flatMap((check) =>
                      outside.has(check) ? [] : (check.binding as AccessBinding).documents,
                    ),
                };
              }
              paths.set(node.url, path);
              return {
                scope: path,
                verify: (look) => verifyAccess(look, path),
                bind: (url, policy) => bindDestination(url, policy, path),
              };
            },
            compensation,
            (complete, url) => {
              if (complete) copied += 1;
              else watch?.signal?.throwIfAborted();
              watch?.onProgress?.({
                done: copied,
                total: nodes.length,
                removing: false,
                ...(!complete && progress ? { item: nameOf(url) } : {}),
              });
              watch?.signal?.throwIfAborted();
            },
            stagedFile,
          );
          watch?.signal?.throwIfAborted();
          if (moving) {
            // A failed Trash index check must leave the private recovery copy in place.
            // An ordinary move can still be cancelled here. Its rollback checks both
            // files and their descriptions before discarding the copy.
            verifyingCopy = policyArchiveOf(to) !== undefined;
            await beforeDelete?.();
            verifyingCopy = true;
            // Read again: a change found before any deletion can still be put to the person.
            access.looks.forget();
            const copies = new Map(created.map((item) => [item.url, item]));
            const capture = async (node: SourceSnapshot) => {
              const url = `${to}${node.url.slice(from.length)}`;
              const copied = copies.get(url) as CreatedResource;
              // A later HEAD must never invent an identity missing from the PUT.
              const copiedEtag = validator(url, copied.described?.etag ?? copied.etag);
              if (node.children) {
                // Populating a container changes its creation validator. Bind its
                // final listing to the expected children, whose PUT identities are
                // independently checked before any source deletion.
                const expected = new Set(
                  node.children.map((child) => `${url}${child.url.slice(node.url.length)}`),
                );
                const current = await requireFolder(url, movedFolderData(node, url), expected);
                if (current.etag !== versions.current(url, copiedEtag))
                  throw new DriveError("conflict", 412, url);
                destinations.set(node.url, {
                  url,
                  verifyHeaders: (headers) => {
                    verifyScopeHeaders(pathOf(node), url, headers);
                  },
                  // The finished destination supplies the later Undo receipt: its children, and on
                  // some servers its access document, have changed the version it was made with.
                  // Cleanup uses only transitions from our committed mutations.
                  etag: validator(url, current.etag),
                  children: [...expected],
                });
              } else {
                const description = copied.described?.description;
                if (description) copiedDescriptions.set(node.url, description);
                destinations.set(node.url, {
                  url,
                  etag: copiedEtag,
                  verifyHeaders: (headers) => {
                    verifyScopeHeaders(pathOf(node), url, headers);
                    if (description) verifyDescriptionLink(url, headers, description);
                  },
                });
              }
              for (const child of node.children ?? []) await capture(child);
            };
            await capture(source);
            const verifyTree = async () => {
              const look = access.looks.fresh();
              if (source.children) {
                let done = 0;
                await settleTogether(nodes, async (node) => {
                  if (!deleting) watch?.signal?.throwIfAborted();
                  // The access walk needs a HEAD at each end anyway. Use
                  // the same responses to catch a late edit anywhere in
                  // the tree while every original can still be kept.
                  const reads = [() => verifyDestination(node, look)];
                  if (!deleting)
                    reads.push(() =>
                      checkResourceIdentity(
                        node.url,
                        versions.current(node.url, node.etag),
                        (headers) => {
                          node.verifyHeaders(headers);
                          access.observe(look, node.url, headers);
                        },
                      ),
                    );
                  await settleTogether(reads, (read) => read());
                  watch?.onStage?.({
                    stage: deleting ? "confirming" : "checking",
                    done: ++done,
                    total: nodes.length,
                  });
                });
                await verifyAccess(look);
              } else {
                await verifyAccess(look);
                await verifyDestination(source);
              }
            };
            await verifyTree();
            watch?.signal?.throwIfAborted();
            deleting = true;
            const removed = () =>
              watch?.onProgress?.({
                done: copied,
                total: nodes.length,
                removing: true,
                removed: deleted.length,
              });
            removed();
            // Legacy observers synchronously abort on the old "removing"
            // notification, which was irrevocable. Stage-aware observers
            // can stop here too, before any originals have gone.
            const stop = !watch?.onStage && watch?.signal?.aborted ? undefined : watch?.signal;
            // The lease can be renewed between children. Each deletion must still have
            // the intent we just validated, even if a slow copy check outlives it.
            let intent: DeleteIntent | undefined;
            const protection = [
              ...(archive ? [archive.protection] : []),
              ...(scope.indexes?.values() ?? []),
            ];
            await deleteSnapshot(source, {
              deleted,
              path: pathOf,
              verifyAccess: async (look, path) => {
                intent = (await beforeDelete?.()) || undefined;
                if (path.branch) await path.branch.verify(look);
                else await verifyAccess(look, path);
              },
              recovery: (url) => `${to}${url.slice(from.length)}`,
              retired: (url) => gone.add(url),
              identityCheck: async (node) => {
                // The copy and the archive are independent. A weak tag on
                // either needs proof of what is actually there.
                const reads = [() => verifyDestination(node)];
                if (archive && isCheckedTag(archive.etag))
                  reads.push(async () => {
                    if (!(await holdsBytes(http, archive.url, new Blob([archive.content]))))
                      throw new DriveError("conflict", 412, archive.url);
                  });
                await settleTogether(reads, (read) => read());
              },
              disarm: (url) => [compensation, ...compensationsFor(scope, url)],
              // Check the saved permissions along with the other survivors.
              survivors: [...capturedGuards, ...(archive ? [archive] : [])].map((identity) =>
                finalIdentity(identity, (headers) =>
                  verifyScopeHeaders(scope, identity.url, headers),
                ),
              ),
              beforeItem: () => stop?.throwIfAborted(),
              removed,
              policyGuards: protection,
              weakPolicies: protection.filter((policy) => isCheckedTag(policy.etag)),
              deletionIntent: () => indexGuard(scope, intent),
              verifyLease: () => {
                stop?.throwIfAborted();
                intent?.verifyLease();
              },
            });
            // Source retirement includes durable local work. Check surviving
            // access while partial-transfer recovery is still available.
            await verifyTree();
          } else {
            // Copy also reports success only for the versions our PUTs created.
            verifyingCopy = true;
            await settleTogether(created, async (resource) => {
              watch?.signal?.throwIfAborted();
              const description = resource.described?.description;
              if (description) await descriptions.confirm(description);
              await checkResourceIdentity(
                resource.url,
                versions.current(resource.url, resource.described?.etag ?? resource.etag),
                (headers) => {
                  verifyScopeHeaders(pathOf(resource.source), resource.url, headers);
                  if (description) verifyDescriptionLink(resource.url, headers, description);
                },
              );
            });
            verifyingCopy = false;
          }
        } catch (error) {
          for (const check of group) scope.delete(check);
          if (error instanceof DriveAccessError) accessFailure = true;
          if (error instanceof DriveAccessChangedError && error.gains.length)
            widenedAccess = error.gains;
          // Keep completed recovery once deletion starts. A late source policy
          // disagreement needs private copies, even before the first DELETE.
          const changedBeforeDelete = deleting && error instanceof DriveAccessChangedError;
          const cancelled = watch?.signal?.aborted && error === watch.signal.reason;
          const keep =
            deleted.length ||
            changedBeforeDelete ||
            (!cancelled && !accessFailure && (verifyingCopy || deleting));
          if (!keep) await compensation.rollback();
          const retained = cleanup ? cleanup.retained : created.map(({ url }) => url);
          let protectionFailure: unknown;
          if (keep) {
            retained.length = 0;
            const checked = cleanupProgress(watch, "securing", created.length);
            for (const resource of created) {
              try {
                const secured = await secureRetained(resource, recoveryOwner);
                retained.push(...secured.urls);
                if (secured.warning) protectionFailure = secured.warning;
              } catch (cause) {
                retained.push(resource.url);
                if (cause instanceof DrivePartialFailureError)
                  retained.push(...cause.retainedDestinations);
                protectionFailure = cause;
              }
              checked();
            }
          }
          if (!deleted.length && !retained.length) {
            if (ordinaryMove && widenedAccess && options.confirmAccess) {
              // Roll back before asking: Cancel must leave no public recovery copy.
              const destination = requireAccess(await access.effective(to, true), to);
              const choice = await options.confirmAccess({
                from,
                to,
                gains: widenedAccess,
                canKeep: true,
              });
              if (choice === "cancel") throw new Error("Move cancelled");
              return transfer(
                from,
                to,
                moving,
                choice === "keep" ? { kind: "preserve-source" } : decision,
                beforeDelete,
                privateOwner,
                archiveContainers,
                transferHeld,
                scope,
                destination,
                approvedEtag ?? source.etag,
                capturedGuards,
                approvedDiscovery,
                source,
                watch,
              );
            }
            throw error;
          }
          const unverified = sourceUrls(source).filter((url) => !gone.has(url));
          throw new DrivePartialFailureError(
            from,
            deleted,
            unverified,
            retained,
            error instanceof DriveDeletePendingError
              ? error
              : (protectionFailure ?? cleanup?.pending ?? error),
          );
        }
        compensation.disarm();
        const etag = destinations.get(from)?.etag;
        return {
          url: to,
          ...(etag ? { etag } : {}),
          ...(destinations.get(from)?.verifyHeaders
            ? {
                verifyHeaders: destinations.get(from)
                  ?.verifyHeaders as ResourceAssertion["verifyHeaders"],
              }
            : {}),
          ...(source.children
            ? {
                children: source.children.map((child) => `${to}${child.url.slice(from.length)}`),
                tree: [...destinations.values()],
              }
            : {}),
        };
      },
      held,
    );
  };

  const copy = async (
    from: string,
    to: string,
    policy: PreservePolicy,
    held: ReadonlySet<string>,
    scope: AccessScope,
    opts: Parameters<DriveClient["copy"]>[3],
  ) => {
    requirePolicy(policy, ["preserve-source"]);
    await transfer(
      from,
      to,
      false,
      policy,
      undefined,
      undefined,
      undefined,
      held,
      scope,
      undefined,
      opts?.ifMatch,
      opts?.sourceGuards,
      opts?.verifyHeaders,
      undefined,
      opts?.watch,
    );
  };

  const move = async (
    from: string,
    to: string,
    policy: MovePolicy,
    opts: Parameters<DriveClient["move"]>[3],
    held: ReadonlySet<string>,
    scope: AccessScope,
  ) => {
    requirePolicy(policy, ["preserve-source", "confirm-move"]);
    return transfer(
      from,
      to,
      true,
      policy,
      opts?.beforeDelete,
      opts?.privateOwner,
      opts?.archiveContainers,
      held,
      scope,
      undefined,
      opts?.ifMatch,
      opts?.sourceGuards,
      opts?.verifyHeaders,
      undefined,
      opts?.watch,
    );
  };

  const remove = async (
    url: string,
    opts: Parameters<DriveClient["remove"]>[1] = {},
    held: ReadonlySet<string> = new Set(),
    scope: AccessScope = new Set(),
  ) => {
    access.assertContentDestination(url);
    await deletion.guard(url);
    const deleted: string[] = [];
    let recovery: SourceSnapshot | undefined;
    let survivingDescription: FileDescription | undefined;
    const survivors = (opts.commit?.survivors ?? []).map((identity) =>
      finalIdentity(identity, (headers) => {
        verifyScopeHeaders(scope, identity.url, headers);
        if (identity.url === survivingDescription?.file)
          verifyDescriptionLink(identity.url, headers, survivingDescription);
      }),
    );
    try {
      let capturedHeaders!: Headers;
      const observed = await stat(
        url,
        opts.ifMatch
          ? {
              ifMatch: opts.ifMatch,
              ...(opts.verifyHeaders ? { verifyHeaders: opts.verifyHeaders } : {}),
            }
          : undefined,
        (headers) => {
          capturedHeaders = headers;
        },
      );
      const capturedEtag = validator(url, opts.ifMatch ?? observed.etag);
      assertVersion({ url, etag: capturedEtag }, observed.etag, errorFor);
      const verifyHeaders = access.captureEndpoint(url, capturedHeaders);
      const verify = async (look: AccessLook = access.looks.fresh()) => {
        await recheckScope(scope, look);
        for (const recheck of opts.commit?.rechecks ?? []) await recheck();
      };
      const verifyCompared = async () => {
        const body = opts.commit?.comparedBody;
        const survivor = survivors[0];
        if (body && survivor && (isCheckedTag(capturedEtag) || isCheckedTag(survivor.etag))) {
          // A weak tag cannot prove that either file still holds the compared bytes.
          await settleTogether(
            deleted.length ? [survivor.url] : [survivor.url, url],
            async (file) => {
              if (!(await holdsBytes(http, file, body)))
                throw new DriveError("conflict", 412, file);
            },
          );
        }
      };
      const identityCheck = async () => {
        for (const check of opts.commit?.identityChecks ?? []) await check();
        await verifyCompared();
        if (recovery?.description) {
          await descriptions.confirm(recovery.description);
          // A partial Restore may have found identical file bytes. They are
          // only a duplicate if the surviving file has its description too.
          if (recovery.description.data.size)
            survivingDescription = await descriptions.compare(
              recovery.description,
              survivors[0] as ResourceAssertion,
            );
        }
      };
      // Partial Restore discards a duplicate only while its compared survivor
      // remains intact. Hydrate recoverable bytes before any final DELETE check.
      if (survivors.length) {
        recovery = await snapshot(url, true);
        // Quarantine the actual comparison if a survivor changes during DELETE.
        if (opts.commit?.comparedBody) recovery = { ...recovery, body: opts.commit.comparedBody };
        if (!owner && !recovery.demo && !policyOwner((recovery.binding as AccessBinding).source))
          throw new DriveAccessError("Recovery owner unavailable");
      }
      if (url.endsWith("/") && opts.recursive) {
        const capturedSource = recovery ?? (await snapshot(url, false));
        const source: SourceSnapshot = {
          ...capturedSource,
          verifyHeaders: (headers) => {
            capturedSource.verifyHeaders(headers);
            verifyHeaders(headers);
            opts.verifyHeaders?.(headers);
            opts.commit?.verifyHeaders?.(headers);
          },
        };
        if (source.etag !== capturedEtag) throw new DriveError("conflict", 412, url);
        if (opts.tree) for (const node of snapshots(source)) opts.tree.check(node.url, node.etag);
        try {
          await sourceOperation(
            sourceUrls(source),
            () =>
              deleteSnapshot(source, {
                ...opts.commit,
                deleted,
                path: () => scope,
                verifyAccess: verify,
                identityCheck,
                disarm: (nodeUrl) => [
                  ...compensationsFor(scope, nodeUrl),
                  ...(nodeUrl === url ? (opts.commit?.disarm ?? []) : []),
                ],
                survivors,
              }),
            held,
          );
        } catch (error) {
          if (deleted.length) {
            const remaining = versions.current(url, source.etag);
            if (opts.tree && remaining && remaining !== source.etag)
              await opts.tree.interrupted(remaining);
            throw new DrivePartialFailureError(
              url,
              deleted,
              sourceUrls(source).filter((url) => !deleted.includes(url)),
              [],
              error,
            );
          }
          throw error;
        }
      } else {
        await deleteVersion(
          url,
          capturedEtag,
          undefined,
          {
            verifyHeaders: (headers) => {
              verifyHeaders(headers);
              recovery?.verifyHeaders(headers);
              verifyScopeHeaders(scope, url, headers);
              opts.verifyHeaders?.(headers);
              opts.commit?.verifyHeaders?.(headers);
              opts.commit?.recoveryIndex?.verifyLease();
            },
            deletionIntent: () => indexGuard(scope, opts.commit?.recoveryIndex),
            policyGuards: [...scopePolicyGuards(scope), ...(opts.commit?.policyGuards ?? [])],
            rechecks: [verify],
            identityChecks: [
              identityCheck,
              // Validate a compared recovery representation before its surviving
              // endpoints. The helper still repeats the target HEAD last.
              ...(opts.commit?.survivors?.length
                ? [() => checkResourceIdentity(url, capturedEtag, verifyHeaders)]
                : []),
            ],
            survivors,
            disarm: [...compensationsFor(scope, url), ...(opts.commit?.disarm ?? [])],
            onCommit: () => {
              deleted.push(url);
              retireScope(scope, url);
            },
          },
          scope,
        );
      }
      if (recovery) {
        await verify(access.looks.recent());
        await verifyCompared();
        if (survivingDescription) await descriptions.confirm(survivingDescription);
        await settleTogether(survivors, (identity) =>
          checkResourceIdentity(
            identity.url,
            versions.identity(identity).etag,
            identity.verifyHeaders,
          ),
        );
      }
    } catch (error) {
      if (deleted.length && recovery) {
        let retained: string[] = [];
        let recoveryFailure: unknown;
        try {
          const copies = (
            await Promise.all(
              snapshots(recovery).map(async (node) => [
                {
                  body: node.body ?? (await serialize([...(node.data as Store)])),
                  type: node.contentType ?? "text/turtle",
                },
                ...(await recoveryDescription(node)),
              ]),
            )
          ).flat();
          retained = await quarantine(
            url,
            null,
            (recovery.binding as AccessBinding).source,
            copies,
            recovery.demo,
          );
        } catch (cause) {
          if (cause instanceof DrivePartialFailureError) retained = [...cause.retainedDestinations];
          recoveryFailure = cause;
        }
        throw new DrivePartialFailureError(
          url,
          deleted,
          sourceUrls(recovery).filter((source) => !deleted.includes(source)),
          retained,
          recoveryFailure ?? error,
        );
      }
      const cause = error instanceof DrivePartialFailureError ? error.cause : error;
      if (!isMissingItem(cause) || (cause as DriveError).url !== url || survivors.length)
        throw error;
      for (const check of scope) check.binding.retire(url);
      await deletion.forget(url);
    }
  };

  const scopes = new WeakMap<DriveClient, ReadonlySet<string>>();
  const accessScopes = new WeakMap<DriveClient, AccessScope>();
  const scopeFor = (client: DriveClient): AccessScope => accessScopes.get(client) ?? new Set();
  const under = (client: DriveClient, held: ReadonlySet<string>, scope: AccessScope) => {
    const scoped = { ...client };
    scopes.set(scoped, held);
    discoveries.set(scoped, discoveries.get(client) ?? { until: 0 });
    accessScopes.set(scoped, scope);
    return scoped;
  };
  const client: DriveClient = {
    storageUrl,
    ...(options.confirmAccess ? { confirmAccess: options.confirmAccess } : {}),
    async bindAccess(from, to) {
      const binding = await bindAccess(access, from, to);
      const archived = await recoveryPolicy(from, to, binding.source, scopeFor(this));
      if (
        accessGains(
          archived ? access.forResource(archived, from) : binding.source,
          binding.destination,
        ).length
      )
        throw new DriveAccessError("Recovery destination grants wider access");
      scopeFor(this).add({ binding });
      return binding;
    },
    bindRecoveryPolicy(url, captured) {
      bindRecoveryPolicy(url, captured, scopeFor(this));
    },
    list,
    async stat(url, opts) {
      const item = await stat(url, opts);
      // Conditional operation checks retain the raw HEAD boundary.
      return opts ? item : withWorkbook(item, storageUrl, http);
    },
    read,
    readLimited,
    readVersion,
    discoveryVerifier: (url, capture) => access.verifyCapture(url, capture),
    readRdf,
    exclusive(urls, work, watch) {
      return sourceOperation(
        urls,
        (held) => {
          const scoped = under(this, held, scopeFor(this));
          if (watch) discoveries.set(scoped, { until: 0, watch });
          return work(scoped);
        },
        scopes.get(this),
        { waits: true },
      );
    },
    write(url, ...args) {
      return sourceOperation(
        [url],
        async () => {
          requirePolicy(args[2], ["protect-ancestors", "owner-only"]);
          await prepareContentTargets(this, [url]);
          await recheckScope(scopeFor(this), access.looks.recent());
          const saved = await write(url, ...args, undefined, scopeFor(this));
          await recheckScope(scopeFor(this), access.looks.recent());
          return saved;
        },
        scopes.get(this),
      );
    },
    async createFolder(url, policy) {
      requirePolicy(policy, ["inherit-verified", "archived", "owner-only"]);
      await prepareContentTargets(this, [url]);
      await createFolder(url, policy);
    },
    mergeContainer(from, to, policy, opts) {
      return sourceOperation(
        [from, to],
        async () => {
          requirePolicy(policy, ["preserve-source"]);
          await prepareContentTargets(this, [to]);
          const scope = scopeFor(this);
          const merged = await mergeContainer(from, to, policy, scope, opts);
          const parents = [...scope];
          const child = async <T>(work: (client: DriveClient) => Promise<T>) => {
            // Preserve the operation's reservation, the archive and every
            // folder above this child. A completed sibling is a survivor of
            // the folder, not a guard for the next child's individual DELETE.
            const path: AccessScope = new Set(parents);
            if (scope.archives) path.archives = scope.archives;
            if (scope.indexes) path.indexes = scope.indexes;
            try {
              return await work(under(this, scopes.get(this) ?? new Set(), path));
            } finally {
              for (const check of path) scope.add(check);
            }
          };
          return { ...merged, child };
        },
        scopes.get(this),
      );
    },
    async prepareTrash(url, decision) {
      requirePolicy(decision, ["owner-only"]);
      await prepareContentTargets(this, [url]);
      const webId = decision.webId;
      if (webId) owner = webId;
      const response = await http(url, { method: "HEAD", cache: "no-store" });
      if (response.headers.get("x-solid-demo-access-control") === "none") return;
      if (!webId) throw new DriveAccessError("Owner WebID unavailable");
      try {
        if (response.status === 404) {
          await provision.folder(url, decision);
          return;
        }
        if (!response.ok) throw errorFor(response.status, url);
        // A known folder does not need a failed creation attempt. Resolve any earlier
        // protection flight, then confirm both captured identities under the same lock.
        await provision.check(url);
        const own = await captureOwnAccess(url, response.headers);
        const policy: OwnAccess = { url: `${url}.acl`, etag: "", dataset: privateAcl(url, webId) };
        await provision.protect(url, policy, url, {
          identity: {
            url,
            etag: validator(url, response.headers.get("etag")),
            verifyHeaders: access.captureEndpoint(url, response.headers),
          },
          knownAcl: own?.url,
          expectedAcl: own?.policy ?? null,
          keepPrivate: url.endsWith("/.trash/"),
        });
      } catch (cause) {
        throw new DriveAccessError(cause);
      }
    },
    copy(from, to, policy, opts) {
      return sourceOperation(
        [from, to],
        async (held) => {
          requirePolicy(policy, ["preserve-source"]);
          await prepareContentTargets(this, [to], from.endsWith("/") ? opts?.watch : undefined);
          return copy(from, to, policy, held, scopeFor(this), opts);
        },
        scopes.get(this),
        { made: [to], waits: true, signal: opts?.watch?.signal },
      );
    },
    move(from, to, ...args) {
      return sourceOperation(
        [from, to],
        async (held) => {
          requirePolicy(args[0], ["preserve-source", "confirm-move"]);
          await prepareContentTargets(
            this,
            [from, to],
            from.endsWith("/") ? args[1]?.watch : undefined,
          );
          return move(from, to, args[0], args[1], held, scopeFor(this));
        },
        scopes.get(this),
        { made: [to], waits: true, signal: args[1]?.watch?.signal },
      );
    },
    remove(url, opts) {
      return sourceOperation(
        [url],
        async (held) => {
          await prepareContentTargets(this, [url]);
          const scope = scopeFor(this);
          await recheckScope(scope, access.looks.recent());
          await remove(url, opts, held, scope);
          for (const check of scope) check.binding.retire(url);
        },
        scopes.get(this),
        { waits: true },
      );
    },
    recheckDeletions: (onRecheck) => deletion.recheck(storageUrl, onRecheck),
  };
  return client;
}
