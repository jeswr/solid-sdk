// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6

import { createPodScopedFetch, RedirectRefusedError, refuseRedirects } from "@jeswr/guarded-fetch";
import { withWriteAccess } from "@jeswr/storage-client";
import type { SessionResourceGrant } from "@/shell/session/types";
import type { WorkbookCollaboration } from "../collaboration/persistence";
import { validateCommentSnapshot } from "../comments/anchors";
import type {
  CreateWorkbookInput,
  OpenedWorkbook,
  SaveResult,
  WorkbookService,
  WorkbookServiceOptions,
  WorkbookSummary,
  WorkbookVersion,
} from "../contract";
import {
  PrivateWorkbookError,
  permanentWriteRefusal,
  WorkbookConflictError,
  WorkbookLinkError,
  WorkbookNotFoundError,
  WorkbookPartialSaveError,
} from "../contract";
import { createSheetStorage, type Snapshot, type WorkbookMetadata, workbookLayout } from "../model";
import { createVersionHistory } from "../versions";
import { BodyTooLargeError } from "../versions/capped";
import {
  assertSharedWorkbook,
  assertWorkbook,
  directChild,
  ownerStorageVerdict,
  sharedWorkbookParts,
  slug,
} from "./layout";
import type { ProjectedSheet } from "./projection";
import { registration } from "./registration";
import { hasStatus, resources, strongEtag } from "./resources";

function isInstanceId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value !== "." && value !== "..";
}

/** The largest file read from someone else's workbook. */
const MAX_SHARED_BYTES = 64 * 1024 * 1024;

export function createWorkbookService(options: WorkbookServiceOptions): WorkbookService {
  const root = new URL("sheets/", options.podRoot).href;
  const storage = createSheetStorage(options.fetch, options.podRoot);
  const { grantResource } = options;
  const publicFetch = options.publicFetch ?? globalThis.fetch;
  const io = resources(storage);
  const now = options.now ?? (() => new Date());
  const register = registration(options, root);
  const checked = (container: string) => assertWorkbook(root, container);
  const collaborations = new Map<string, WorkbookCollaboration>();
  // The last collaboration opened for a workbook. A closed one can still merge a final save.
  const merging = new Map<string, WorkbookCollaboration>();
  // Every collaboration this service opened, by its log container, until it is destroyed:
  // discardLog closes this browser's writers on a superseded log before deleting it.
  const writers = new Map<string, Set<WorkbookCollaboration>>();
  // What each owner pod said about being a storage root (sst-57a3), or undefined for no
  // typed answer. Asked once, when a shared workbook is first opened; later checks for that
  // pod (log, history, grants, reopening) reuse the answer.
  const storageRoots = new Map<string, boolean | undefined>();
  const sharedLink = (container: string) =>
    assertSharedWorkbook(
      root,
      container,
      storageRoots.get(sharedWorkbookParts(root, container).owner),
    );

  // How each of other people's workbooks was last opened here. Absent: without the account.
  const accountAccess = new Map<string, "read" | "write">();
  // Other people's workbooks whose file has no instance id, with the one its first save here
  // gives it. Opening a workbook never changes it.
  const unnamed = new Map<string, string>();
  // Folders on other pods the person agreed to use this account with, until sign-out.
  const grants = new Map<string, SessionResourceGrant>();
  /** Ends one permission. A newer one, given while an older read was still out, stays. */
  function endGrant(container: string, grant = grants.get(container)) {
    grant?.revoke();
    if (grants.get(container) !== grant) return;
    grants.delete(container);
    accountAccess.delete(container);
  }
  const isOwn = (container: string) => container.startsWith(root) && directChild(root, container);
  const anonymously: typeof fetch = (input, init) =>
    publicFetch(input, { ...init, credentials: "omit" });
  /**
   * Someone else's workbook: every request stays inside its folder, follows no redirect and
   * reads at most MAX_SHARED_BYTES, whether or not it carries the account.
   */
  function shared(container: string, probe = true) {
    const url = sharedLink(container);
    const access = accountAccess.get(url);
    const transport = createPodScopedFetch(url, {
      // With the account, a server that doesn't say so is asked whether it may edit.
      fetch:
        access && probe
          ? withWriteAccess(refuseRedirects(options.fetch))
          : refuseRedirects(access ? options.fetch : anonymously),
    });
    return {
      url,
      access,
      transport,
      storage: createSheetStorage(transport, url, MAX_SHARED_BYTES),
    };
  }
  /** Where an edit goes: the person's own workbook, or one its owner lets this account edit. */
  function writable(container: string) {
    if (!isOwn(container) && accountAccess.get(container) === "write") {
      const { url, storage: theirs } = shared(container);
      return { url, storage: theirs, io: resources(theirs), own: false };
    }
    return { url: checked(container), storage, io, own: true };
  }

  const histories = new Map<string, ReturnType<typeof createVersionHistory>>();
  function versions(container: string) {
    const own = isOwn(container);
    container = own ? checked(container) : sharedLink(container);
    let history = histories.get(container);
    if (!history) {
      // Only the owner's browser writes versions: proving a copy reaches nobody new takes the
      // workbook's access rules, which someone it is shared with can't read.
      history = createVersionHistory({
        container,
        fetch: own ? options.fetch : shared(container).transport,
        author: options.webId,
        now,
        readOnly: !own,
        verifyAccess: own,
      });
      histories.set(container, history);
    }
    return history;
  }

  async function writeSheets(
    container: string,
    sheets: ProjectedSheet[],
    derived: Record<string, string>,
    written?: Map<string, string | undefined>,
    target = { storage, io },
  ): Promise<Record<string, string>> {
    for (const sheet of sheets) {
      const urls = workbookLayout(container).sheet(sheet.number);
      const writes: [string, () => Promise<string | null>][] = [
        [urls.csv, () => target.storage.saveCsv(container, sheet.number, sheet.csv)],
        [
          urls.descriptor,
          () => target.storage.saveDescriptor(container, sheet.number, sheet.descriptor),
        ],
      ];
      for (const [url, write] of writes) {
        const etag = await target.io.derived(url, async () => {
          const result = await write();
          written?.set(url, undefined);
          return result;
        });
        if (etag !== undefined) derived[url] = etag;
        written?.set(url, etag);
      }
    }
    return derived;
  }

  async function create(input: CreateWorkbookInput): Promise<OpenedWorkbook> {
    const { freshSnapshot, project } = await import("./projection");
    let snapshot = validateCommentSnapshot(freshSnapshot(input.title, input.snapshot));
    if (snapshot.charts !== undefined)
      snapshot = (await import("../charts/spec")).validateChartSnapshot(snapshot);
    const sheets = await project(snapshot);
    const date = now();
    const initial: WorkbookMetadata = {
      title: input.title,
      created: date,
      modified: date,
      creator: options.webId,
      sheets: [],
    };
    if (input.copy) await options.checkCopy?.();
    const stem = input.copy ? crypto.randomUUID() : slug(input.title);
    for (let attempt = 1; attempt <= 50; attempt++) {
      const container = new URL(`${stem}${attempt === 1 ? "" : `-${attempt}`}/`, root).href;
      const layout = workbookLayout(container);
      const written = new Map<string, string | undefined>();
      let indexPublished = false;
      let reservation: string;
      try {
        const etag = await storage.saveIndex(container, initial, { ifNoneMatch: "*" });
        written.set(layout.index, undefined);
        reservation = await io.indexEtag(container, initial, etag);
        written.set(layout.index, reservation);
      } catch (error) {
        if (hasStatus(error, 412)) continue;
        await rollback();
        throw error;
      }
      try {
        const etag = await storage.saveSnapshot(container, snapshot, { ifNoneMatch: "*" });
        written.set(layout.snapshot, undefined);
        const snapshotEtag = await io.snapshotEtag(container, snapshot, etag);
        written.set(layout.snapshot, snapshotEtag);
        const derived = await writeSheets(container, sheets, {}, written);
        const metadata = {
          ...initial,
          sheets: sheets.map(({ number, name }) => ({ number, name })),
        };
        const published = await io.authoritative(container, () =>
          storage.saveIndex(container, metadata, { ifMatch: reservation }),
        );
        // Once published, failed validator discovery must preserve the complete workbook.
        indexPublished = true;
        const indexEtag = await io.indexEtag(container, metadata, published);
        written.set(layout.index, indexEtag);
        await register();
        return { container, metadata, snapshot, version: { snapshotEtag, indexEtag, derived } };
      } catch (error) {
        if (!written.has(layout.snapshot) && hasStatus(error, 412)) {
          await storage.deleteResource(layout.index, { ifMatch: reservation }).catch(() => {});
          continue;
        }
        await rollback();
        throw error;
      }

      async function rollback() {
        if (indexPublished) return;
        // Reserving an index does not establish ownership of its container.
        // Check snapshot ownership before removing projections or the reservation.
        const derived = [...written.keys()].filter(
          (url) => url !== layout.snapshot && url !== layout.index,
        );
        for (const url of [layout.snapshot, ...derived, layout.index]) {
          const etag = written.get(url);
          if (etag === undefined) {
            // Written but its validator is unknown: ownership of the authoritative
            // snapshot or index cannot be established, so leave everything.
            if (written.has(url) && (url === layout.snapshot || url === layout.index)) return;
            continue;
          }
          try {
            await storage.deleteResource(url, { ifMatch: etag });
          } catch (error) {
            if (hasStatus(error, 412)) return;
          }
        }
        await io.remove(container).catch(() => {});
      }
    }
    throw new Error("Could not allocate a spreadsheet slug after 50 attempts");
  }

  async function read(
    container: string,
    source = storage,
    readOnly = false,
    attempt = 0,
  ): Promise<OpenedWorkbook> {
    const layout = workbookLayout(container);
    try {
      const [index, snapshot] = await Promise.all([
        source.loadIndex(container),
        source.loadSnapshot(container),
      ]);
      const viewOnly = readOnly || index.readOnly === true || snapshot.readOnly === true;
      // Creation already assigns a UUID. Give snapshots without an ID one before the first
      // collaborative mount, with the exact snapshot validator we just read.
      let snapshotEtag = strongEtag(snapshot.etag, layout.snapshot);
      if (isInstanceId(snapshot.value.id)) unnamed.delete(container);
      else if (!viewOnly && source !== storage) {
        const id = unnamed.get(container) ?? crypto.randomUUID();
        unnamed.set(container, id);
        snapshot.value = { ...snapshot.value, id };
      } else if (!viewOnly) {
        const value = { ...snapshot.value, id: crypto.randomUUID() };
        try {
          const published = await source.saveSnapshot(container, value, { ifMatch: snapshotEtag });
          snapshotEtag = await resources(source).snapshotEtag(container, value, published);
          snapshot.value = value;
        } catch (error) {
          if (hasStatus(error, 412) && attempt < 3)
            return read(container, source, readOnly, attempt + 1);
          throw error;
        }
      }
      return {
        container,
        metadata: index.value,
        snapshot: snapshot.value,
        ...(viewOnly ? { readOnly: true } : {}),
        version: {
          snapshotEtag,
          indexEtag: strongEtag(index.etag, layout.index),
          derived: {},
        },
      };
    } catch (error) {
      if (hasStatus(error, 404) || hasStatus(error, 410))
        throw new WorkbookNotFoundError(container, "missing");
      if (hasStatus(error, 401) || hasStatus(error, 403))
        throw new WorkbookNotFoundError(container, "forbidden");
      throw error;
    }
  }

  async function open(container: string): Promise<OpenedWorkbook> {
    container = checked(container);
    histories.delete(container);
    return read(container);
  }

  async function openShared(
    container: string,
    request: { account?: boolean } = {},
  ): Promise<OpenedWorkbook> {
    const { owner } = sharedWorkbookParts(root, container);
    if (!storageRoots.has(owner))
      storageRoots.set(owner, await ownerStorageVerdict(owner, anonymously));
    container = sharedLink(container);
    // The account goes to someone else's pod only when asked, which needs the session's grant
    // for this folder; every other read is anonymous and view-only.
    const grant = grants.get(container);
    const account = request.account ?? grant !== undefined;
    if (!account) accountAccess.delete(container);
    // Reopened while an earlier edit is still being sent: that edit keeps its way in.
    else if (!accountAccess.has(container)) accountAccess.set(container, "read");
    histories.delete(container);
    try {
      return await readShared(container);
    } catch (error) {
      // A failed read ends the permission rather than leaving it live for a later one; the
      // reader can agree again from the prompt.
      endGrant(container, grant);
      if (error instanceof WorkbookNotFoundError && error.reason === "forbidden")
        throw new PrivateWorkbookError(account ? "denied" : "private");
      if (error instanceof RedirectRefusedError)
        throw new WorkbookLinkError(
          "This shared spreadsheet redirects to another address. Ask its owner for a direct link.",
        );
      if (error instanceof BodyTooLargeError)
        throw new WorkbookLinkError("This shared spreadsheet is too large to open.");
      throw error;
    }
  }

  async function readShared(container: string): Promise<OpenedWorkbook> {
    const { url, access, storage: theirs } = shared(container);
    if (!access) return read(url, theirs, true);
    const opened = await read(url, theirs);
    accountAccess.set(url, opened.readOnly ? "read" : "write");
    return { ...opened, account: true };
  }

  async function latest(container: string, viewing = false): Promise<OpenedWorkbook> {
    const log = collaborations.get(container);
    if (viewing || log?.unsent) {
      // A poll may read a newer file. Only a fresh open can authorise sending held edits.
      const source = isOwn(container) ? storage : shared(container, false).storage;
      const opened = await read(container, source, true);
      await log?.sync(true);
      return opened;
    }
    const opened = await (isOwn(container) ? read(checked(container)) : readShared(container));
    // The file first, then the log: every cell the file counts is then in the log read here.
    const active = collaborations.get(opened.container);
    if (opened.readOnly) await active?.followReadOnly();
    else await active?.sync();
    return opened;
  }

  async function save(
    container: string,
    snapshot: Snapshot,
    base: WorkbookVersion,
    saveOptions: { force?: boolean; title?: string; snapshotCurrent?: boolean } = {},
  ): Promise<SaveResult> {
    const { url, storage, io, own } = writable(container);
    container = url;
    const collaboration = collaborations.get(container);
    try {
      await collaboration?.flush();
    } catch (error) {
      // A log retired by a restore elsewhere is a conflict the user resolves, not a retryable failure.
      if (collaboration?.isRetired) throw new WorkbookConflictError(container);
      throw error;
    }
    // Every cell it shows is in the log by now: a closed editor sent its last ones as it went.
    // Saying less would make them look written without it.
    const log = collaboration ?? merging.get(container);
    if (log && !collaboration) await log.destroy().catch(() => {});
    if (log) snapshot = log.stamp(snapshot);
    const logged =
      log && (snapshot.collaboration as { stateVector?: string } | undefined)?.stateVector;
    snapshot = validateCommentSnapshot(snapshot);
    if (snapshot.charts !== undefined)
      snapshot = (await import("../charts/spec")).validateChartSnapshot(snapshot);
    const layout = workbookLayout(container);
    if (!saveOptions.force) base = await io.verify(container, base);
    const previous = await storage.loadIndex(container);
    const previousIndexEtag = strongEtag(previous.etag, layout.index);
    if (!saveOptions.force && previousIndexEtag !== base.indexEtag)
      throw new WorkbookConflictError(container);
    const { project } = await import("./projection");
    const sheets = await project(snapshot);
    const snapshotMatch = saveOptions.force
      ? await io.etag(layout.snapshot, null)
      : base.snapshotEtag;
    const history = own ? versions(container) : undefined;
    const acknowledgeVersion = await history?.beforeSave(
      snapshotMatch,
      saveOptions.snapshotCurrent,
    );
    const publishedSnapshot = await io.authoritative(container, () =>
      storage.saveSnapshot(container, snapshot, { ifMatch: snapshotMatch }),
    );
    unnamed.delete(container);
    // Pruning lists and reads every sidecar: run it after the save, never inside it, so a
    // closed tab cannot leave the projections and index behind the new snapshot.
    const captured = acknowledgeVersion?.();
    let snapshotEtag = base.snapshotEtag;
    let pendingVerification: WorkbookVersion["pendingVerification"] = { snapshot };
    const derived: Record<string, string> = {};
    let metadata: WorkbookMetadata = {
      ...previous.value,
      // index.ttl owns the title once created (rename writes it there); the engine
      // snapshot's own name is not kept in sync, so it never overrides a rename.
      title: saveOptions.title ?? previous.value.title,
      modified: now(),
      sheets: sheets.map(({ number, name }) => ({ number, name })),
    };
    let indexEtag = previousIndexEtag;
    try {
      snapshotEtag = await io.snapshotEtag(container, snapshot, publishedSnapshot);
      collaboration?.savedLayout(snapshot);
      pendingVerification = undefined;
      await writeSheets(container, sheets, derived, undefined, { storage, io });
      for (let attempt = 0; ; attempt++) {
        let published: string | null;
        try {
          published = await storage.saveIndex(container, metadata, { ifMatch: indexEtag });
        } catch (error) {
          if (!hasStatus(error, 412)) throw error;
          const fresh = await storage.loadIndex(container);
          indexEtag = strongEtag(fresh.etag, layout.index);
          // Read the index BEFORE checking snapshot ownership. A newer save that
          // publishes its index before our PUT makes our If-Match fail. If it
          // publishes afterward, its If-Match fails and it reconciles its newer list.
          if ((await io.etag(layout.snapshot, null)) !== snapshotEtag)
            throw new WorkbookConflictError(container);
          if (attempt === 3) throw error;
          metadata = {
            ...fresh.value,
            title: saveOptions.title ?? fresh.value.title,
            sheets: metadata.sheets,
            modified: now(),
          };
          continue;
        }
        pendingVerification = { index: metadata };
        indexEtag = await io.indexEtag(container, metadata, published);
        pendingVerification = undefined;
        break;
      }
    } catch (error) {
      if (error instanceof WorkbookConflictError) throw error;
      throw new WorkbookPartialSaveError(
        {
          snapshotEtag,
          indexEtag,
          derived,
          ...(pendingVerification ? { pendingVerification } : {}),
          ...(logged ? { logged } : {}),
        },
        error,
      );
    }
    // Listing also finds leftovers from a previous save whose cleanup failed.
    // Cleanup is best effort and must never turn a published save into a failure.
    const sheetRoot = new URL("sheets/", container).href;
    await storage.listContainer(sheetRoot).then(
      async (children) => {
        for (const child of children) {
          if (child.isContainer || !directChild(sheetRoot, child.id)) continue;
          const match = /^(\d+)\.(csv|jsonld)$/.exec(child.id.slice(sheetRoot.length));
          if (!match || Number(match[1]) <= sheets.length) continue;
          try {
            const etag = strongEtag(await storage.headEtag(child.id), child.id);
            const current = await storage.loadIndex(container);
            if (current.etag !== indexEtag) return;
            // A newer save can write a projection before HEAD and publish after
            // this index read. That projection may be briefly missing; the next
            // save restores it. If-Match protects writes made after HEAD.
            await io.remove(child.id, { ifMatch: etag });
          } catch {
            // Includes vanished resources and 412s from a newer projection.
          }
        }
      },
      () => {},
    );
    if (captured) void history?.prune(captured).catch(() => {});
    return {
      metadata,
      version: { snapshotEtag, indexEtag, derived, ...(logged ? { logged } : {}) },
    };
  }

  async function rename(
    container: string,
    title: string,
    base: WorkbookVersion,
  ): Promise<SaveResult> {
    const { url, storage, io } = writable(container);
    container = url;
    base = await io.verify(container, base);
    const index = await storage.loadIndex(container);
    const metadata = { ...index.value, title, modified: now() };
    const published = await io.authoritative(container, () =>
      storage.saveIndex(container, metadata, { ifMatch: base.indexEtag }),
    );
    try {
      const indexEtag = await io.indexEtag(container, metadata, published);
      return { metadata, version: { ...base, indexEtag } };
    } catch (error) {
      if (error instanceof WorkbookConflictError) throw error;
      throw new WorkbookPartialSaveError(
        { ...base, pendingVerification: { index: metadata } },
        error,
      );
    }
  }

  /** Deletes a container and everything in it, depth first; a missing container is done. */
  async function descend(url: string): Promise<void> {
    let children: Awaited<ReturnType<typeof storage.listContainer>>;
    try {
      children = await storage.listContainer(url);
    } catch (error) {
      if (hasStatus(error, 404)) return;
      throw error;
    }
    for (const child of children) {
      if (!directChild(url, child.id)) continue;
      if (child.isContainer) await descend(child.id);
      else await io.remove(child.id);
    }
    await io.remove(url);
  }

  async function discardLog(container: string, instanceId: string): Promise<void> {
    container = checked(container);
    if (!isInstanceId(instanceId)) return;
    // Only a superseded log: workbook.json must name another instance. A log that is still
    // current, or a workbook that cannot be read, keeps its log.
    const current = await storage.loadSnapshot(container);
    if (current.value.id === instanceId) return;
    const log = new URL(`collab/${encodeURIComponent(instanceId)}/`, container).href;
    // Close this browser's writers on the old log first, as remove() does: their teardown
    // flushes, then finds the log replaced and deletes its own unverified appends, so no
    // append lands after (or inside) the deletion below (sst-kk7a, review M5).
    await Promise.allSettled([...(writers.get(log) ?? [])].map((writer) => writer.destroy()));
    await descend(log);
  }

  async function remove(container: string): Promise<void> {
    container = checked(container);
    // Close this browser's publisher before deleting its log or durable mirror.
    await collaborations
      .get(container)
      ?.destroy()
      .catch(() => {});
    // workbook.json goes first: other tabs' currency checks then retire their logs (and
    // stop appending into collab/) from the first request of the deletion (sst-47g8).
    await io.remove(workbookLayout(container).snapshot);
    await descend(container);
    await forgetCopies(container);
  }

  /** What this device keeps of a workbook that has gone. */
  async function forgetCopies(container: string) {
    const { clearWorkbookMirrors } = await import("../collaboration/persistence");
    await clearWorkbookMirrors(options.webId, container);
    const { clearOfflineCopy } = await import("../collaboration/offline-copy");
    await clearOfflineCopy(options.webId, container);
  }

  async function list(): Promise<WorkbookSummary[]> {
    let children: Awaited<ReturnType<typeof storage.listContainer>>;
    try {
      children = await storage.listContainer(root);
    } catch (error) {
      if (hasStatus(error, 404)) return [];
      throw error;
    }
    const containers = children.filter((child) => child.isContainer && directChild(root, child.id));
    const result: WorkbookSummary[] = [];
    let cursor = 0;
    await Promise.all(
      Array.from({ length: Math.min(4, containers.length) }, async () => {
        while (cursor < containers.length) {
          const child = containers[cursor++] as (typeof containers)[number];
          try {
            const { value } = await storage.loadIndex(checked(child.id));
            if (value.sheets.length === 0) continue;
            result.push({
              container: child.id,
              title: value.title,
              created: value.created,
              modified: value.modified,
              creator: value.creator,
              sheetCount: value.sheets.length,
            });
          } catch {
            // A vanished, forbidden, or malformed child cannot hide readable workbooks.
          }
        }
      }),
    );
    return result.sort((a, b) => b.modified.getTime() - a.modified.getTime());
  }

  const service: WorkbookService = {
    root,
    webId: options.webId,
    versions,
    async collaborate(container, snapshot, readOnly, separate = false) {
      const own = isOwn(container);
      container = own ? checked(container) : sharedLink(container);
      const theirs = own ? undefined : shared(container);
      const viewer = readOnly || (theirs !== undefined && theirs.access !== "write");
      if (own && !readOnly && !isInstanceId(snapshot.id)) {
        const opened = await open(container);
        snapshot = { ...snapshot, id: opened.snapshot.id as string };
      }
      // A log is kept under the id in the workbook's file, and this one has none until it is saved.
      if (!viewer && unnamed.get(container) === snapshot.id) return undefined;
      const { WorkbookCollaboration } = await import("../collaboration/persistence");
      const transport = theirs?.transport ?? options.fetch;
      const instanceId = isInstanceId(snapshot.id) ? snapshot.id : undefined;
      // A shared workbook lives in another pod: read its snapshot over the same transport
      // as the log, or the pod-scoped storage refuses it and a restore is never noticed
      // (sst-yb8x D4).
      const currencyStorage = theirs?.storage ?? storage;
      const snapshotUrl = workbookLayout(container).snapshot;
      // The ETag of the last snapshot that named this instance: a HEAD that still answers
      // it skips the full GET, parse and validation (sst-yb8x D3).
      let currentEtag: string | null = null;
      const log = new URL(
        instanceId ? `collab/${encodeURIComponent(instanceId)}/` : "collab/",
        container,
      ).href;
      const collaboration: WorkbookCollaboration = new WorkbookCollaboration(
        log,
        transport,
        viewer,
        undefined,
        own || theirs?.access ? options.webId : undefined,
        {
          workbook: container,
          foreign: !own,
          separate,
          async currency() {
            try {
              if (currentEtag !== null) {
                const etag = await currencyStorage.headEtag(snapshotUrl);
                if (etag === currentEtag) {
                  // The first notice can race a failed save or an interrupted read.
                  // The viewer ignores revisions it already applied.
                  if (collaboration.readOnly) collaboration.stored(currentEtag);
                  return "current";
                }
              }
              const loaded = await currencyStorage.loadSnapshot(container);
              const current = loaded.value.id === instanceId;
              // Only a strong ETag identifies the bytes; a weak one is never trusted here.
              currentEtag =
                current && /^"[^"\r\n]*"$/.test(String(loaded.etag)) ? loaded.etag : null;
              if (currentEtag !== null) collaboration.stored(currentEtag);
              return current ? "current" : "replaced";
            } catch (error) {
              if (hasStatus(error, 404) || hasStatus(error, 410)) return "missing";
              throw error;
            }
          },
        },
      );
      try {
        await collaboration.open(snapshot);
      } catch (error) {
        // The edit log has its own error type, with the same field.
        const { status } = Object(error) as { status?: unknown };
        if (!theirs || viewer || (status !== 401 && !permanentWriteRefusal(status))) throw error;
        // Its server never said this account may only read, and then refused the first write.
        accountAccess.set(container, "read");
        return service.collaborate?.(container, snapshot, true, separate);
      }
      collaborations.set(container, collaboration);
      merging.set(container, collaboration);
      const onLog = writers.get(log) ?? new Set();
      writers.set(log, onLog.add(collaboration));
      const destroy = collaboration.destroy.bind(collaboration);
      // One teardown, however many callers: a remount and discardLog both await it.
      let closed: Promise<void> | undefined;
      collaboration.destroy = () => {
        if (collaborations.get(container) === collaboration) collaborations.delete(container);
        closed ??= destroy().finally(() => {
          onLog.delete(collaboration);
          if (!onLog.size && writers.get(log) === onLog) writers.delete(log);
        });
        return closed;
      };
      if (typeof window !== "undefined")
        collaboration.watch((listener) => options.subscribe?.(listener, log) ?? (() => {}));
      return collaboration;
    },
    list,
    create,
    async createFromCsv({ title, csv, sheetName = "Sheet1", delimiter }) {
      const { csvToWorkbook } = await import("../univer-spike");
      const { readDelimited, tableCells } = await import("../csv/import");
      const table = readDelimited(csv, { delimiter });
      const workbook = csvToWorkbook("new", title, [{ id: "sheet1", name: sheetName, csv: "" }]);
      Object.assign(workbook.sheets.sheet1 as object, {
        rowCount: Math.max(1, table.rows.length),
        columnCount: Math.max(1, table.rows[0]?.length ?? 0),
        cellData: tableCells(table),
      });
      return create({ title, snapshot: workbook as unknown as Snapshot });
    },
    async createFromXlsx({ title, data, leftOut = [] }) {
      const { readXlsx } = await import("../xlsx");
      return create({ title, snapshot: readXlsx(data, { title, leftOut }) });
    },
    open,
    openShared,
    resumeWriting(container) {
      collaborations.get(container)?.resumeWriting();
    },
    ...(grantResource && {
      grantShared: async (container: string) => {
        // Sharing covers the whole folder: the workbook, its edit log and its comments.
        const url = sharedLink(container);
        const grant = await grantResource(url);
        grants.set(url, grant);
        return { revoke: () => endGrant(url, grant) };
      },
    }),
    latest,
    merge: (container, base, mine, theirs) => merging.get(container)?.merge(base, mine, theirs),
    save,
    discardLog,
    rename,
    async copy(container, title) {
      const { snapshot } = await open(container);
      return create({ title, snapshot: { ...snapshot, name: title }, copy: true });
    },
    remove,
    async trash(container, title) {
      container = checked(container);
      // Close this browser's publisher first. Anything it could not send stays in its mirror.
      const sent = await collaborations
        .get(container)
        ?.destroy()
        .then(
          () => true,
          () => false,
        );
      const { trashWorkbook } = await import("./trash");
      const trashed = await trashWorkbook(options, container, title);
      if (trashed.whole && sent !== false) {
        // It may hold edits made here earlier that were never sent, whether or not it was open.
        const { clearSentCopy } = await import("../collaboration/device-copies");
        if (await clearSentCopy(options.webId, container).catch(() => false)) {
          const { clearOfflineCopy } = await import("../collaboration/offline-copy");
          await clearOfflineCopy(options.webId, container);
        }
      }
      return trashed;
    },
    async dropUnsent(container, copied) {
      container = isOwn(container) ? checked(container) : sharedLink(container);
      const active = collaborations.get(container);
      if (!active?.readOnly) return;
      const { id, state, included, holdsMirror, records } = active.copiedEdits();
      const copy = await copied;
      if (
        !id ||
        active !== collaborations.get(container) ||
        !active.readOnly ||
        !included(copy?.container === container ? undefined : copy?.snapshot)
      )
        return false;
      // A reader has no write lock to release. Keep following the shared
      // workbook if a newer edit or a second tab prevents cleanup.
      if (holdsMirror) await active.destroy();
      const { clearCopiedEdits } = await import("../collaboration/device-copies");
      const cleared = await clearCopiedEdits(options.webId, container, id, state, records);
      if (cleared && !holdsMirror) await active.destroy();
      return cleared;
    },
  };
  return service;
}
