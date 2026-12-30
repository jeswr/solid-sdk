// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { type PrivateVersion, privateVersions } from "../lib/collaboration/device-copies";
import { loadOfflineCopy, saveOfflineCopy } from "../lib/collaboration/offline-copy";
import type { OpenedWorkbook, Snapshot, SnapshotSaved } from "../lib/contract";
import { PrivateWorkbookError, WorkbookLinkError, WorkbookNotFoundError } from "../lib/contract";
import { createPendingSaves, pendingSaves } from "../lib/pending-saves";
import { directChild } from "../lib/workbook/layout";
import { useWorkbookService } from "../state/service";

export function useWorkbook(container: string) {
  const service = useWorkbookService();
  const [workbook, setWorkbook] = useState<OpenedWorkbook | null>(null);
  const [error, setError] = useState<unknown>();
  const [status, setStatus] = useState<ReturnType<typeof pendingSaves.acquire>["status"]>("saved");
  const [attempt, setAttempt] = useState(0);
  const [accessRevision, setAccessRevision] = useState(0);
  const [needsAccount, setNeedsAccount] = useState(false);
  // Set while the workbook shown is this device's last stored copy, not the pod's.
  const [offlineCopy, setOfflineCopy] = useState<Date>();
  const [versions, setVersions] = useState<PrivateVersion[]>([]);
  const writer = useRef<ReturnType<typeof pendingSaves.acquire> | undefined>(undefined);
  const [behind, setBehind] = useState(false);
  // Edits from an earlier visit that can no longer be saved: only this screen has them.
  const [stranded, setStranded] = useState(false);
  const editable = useRef(false);
  const own = container.startsWith(service.root) && directChild(service.root, container);
  const open = useCallback(
    () => (own ? service.open(container) : service.openShared(container)),
    [container, service, own],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly retries opening the workbook
  useEffect(() => {
    let live = true;
    let detach: (() => void) | undefined;
    let detachSaved: (() => void) | undefined;
    let reconnect: (() => void) | undefined;
    const { webId } = service;
    writer.current = undefined;
    setWorkbook(null);
    setError(undefined);
    setOfflineCopy(undefined);
    setVersions([]);
    setNeedsAccount(false);
    pendingSaves.connect(window, () => navigator.onLine);
    setBehind(false);
    setStranded(false);
    editable.current = false;
    const attach = (entry: ReturnType<typeof pendingSaves.acquire>) => {
      writer.current = entry;
      const update = () => {
        if (!entry.workbook.readOnly) editable.current = true;
        setWorkbook(entry.workbook);
        setStatus(entry.status);
        setBehind(entry.behind);
      };
      detach = entry.subscribe(update);
      update();
    };
    void open().then(
      async (opened) => {
        if (!live) return;
        // Follow public revisions in isolation, without touching any account's
        // writer or the edits it holds for the same workbook.
        if (!own && !opened.account) {
          attach(createPendingSaves().acquire(service, opened));
          return;
        }
        const pending = pendingSaves.get(container, webId);
        // Pause before rebinding a writer. Resume only through the session which
        // actually obtained the new Write grant, never through an earlier sign-in.
        // A new grant covers new edits. Opening the shared file must not
        // resubmit an earlier refused save, even from the very same account.
        const keep = !own && pending?.dirty && (pending.workbook.readOnly || opened.readOnly);
        if (keep) pending.setReadOnly(true, opened);
        else if (opened.readOnly) pending?.setReadOnly(true);
        const entry = pendingSaves.acquire(service, pending?.workbook ?? opened);
        if (!keep && !opened.readOnly) pending?.setReadOnly(false);
        if (own && webId) {
          // Keep what the pod holds, then each acknowledged save, for opening offline.
          void saveOfflineCopy(webId, opened);
          detachSaved = entry.onSaved(
            (snapshot) => void saveOfflineCopy(webId, { ...entry.workbook, snapshot }),
          );
        }
        // Edits held from an earlier visit had write access, whatever the workbook says now.
        if (pending) editable.current = true;
        setStranded(own && pending?.dirty === true && opened.readOnly === true);
        attach(entry);
        // Device storage may be slow or unavailable. Neither pausing a writer
        // nor following the shared file can wait for it.
        if (!own && webId) {
          const kept = await privateVersions(webId, container);
          if (!live) return;
          setVersions(kept);
        }
      },
      async (failure: unknown) => {
        if (!live) return;
        const kept = own ? undefined : pendingSaves.get(container, webId);
        if (
          kept?.dirty &&
          (failure instanceof WorkbookNotFoundError || failure instanceof PrivateWorkbookError)
        ) {
          // The owner deleted it or stopped sharing it before these edits were saved: show them,
          // so they can still be copied.
          kept.setReadOnly(true);
          editable.current = true;
          setStranded(true);
          setNeedsAccount(!!service.grantShared);
          attach(kept);
          return;
        }
        if (failure instanceof WorkbookNotFoundError && failure.reason === "missing" && own)
          pendingSaves.drop(container, webId);
        const unreachable =
          !(failure instanceof WorkbookNotFoundError) && !(failure instanceof WorkbookLinkError);
        const copy =
          own && webId && unreachable && !navigator.onLine
            ? await loadOfflineCopy(webId, container)
            : undefined;
        if (!live) return;
        if (!copy) {
          setError(failure);
          return;
        }
        // Edits held from an earlier visit stay queued; show them rather than older cells.
        const held = pendingSaves.get(container, service.webId)?.workbook.snapshot;
        setWorkbook(held ? { ...copy.workbook, snapshot: held } : copy.workbook);
        setStatus("saved");
        setOfflineCopy(copy.saved);
        // The copy is view only: load the pod's workbook as soon as the connection returns.
        const retry = () => setAttempt((value) => value + 1);
        window.addEventListener("online", retry);
        reconnect = () => window.removeEventListener("online", retry);
        // The connection may have returned while the copy was being read, before this
        // listener existed: then its `online` event has already fired.
        if (navigator.onLine) retry();
      },
    );
    const flush = () => {
      void writer.current?.flush();
    };
    const visibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", flush);
    return () => {
      live = false;
      detach?.();
      detachSaved?.();
      reconnect?.();
      writer.current = undefined;
      pendingSaves.prune();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", flush);
    };
  }, [container, service, open, own, attempt]);

  const scheduleSave = useCallback((read: () => Snapshot) => writer.current?.schedule(read), []);
  const follow = useCallback(
    (read: () => Snapshot, beforeLock?: () => void) => writer.current?.follow(read, beforeLock),
    [],
  );
  const onSaved = useCallback((listener: SnapshotSaved) => writer.current?.onSaved(listener), []);
  const refresh = useCallback(
    (revision: string) => void writer.current?.refresh(revision).catch(() => undefined),
    [],
  );
  const reload = async (loaded?: SnapshotSaved) => {
    try {
      const opened = await open();
      loaded?.(opened.snapshot, opened.version.snapshotEtag);
      if (writer.current) writer.current.reset(opened);
      else setWorkbook(opened);
      return opened.snapshot;
    } catch (failure) {
      if (failure instanceof WorkbookNotFoundError) {
        if (failure.reason === "missing" && own) pendingSaves.drop(container, service.webId);
        setError(failure);
      }
      throw failure;
    }
  };
  const { grantShared } = service;
  // Keep panels and private changes mounted while a reader checks for Write.
  // A failed account read revokes its grant. Only a fresh consent click can
  // reopen it, even if a later anonymous request could read the file.
  const checkAccess = async () => {
    const entry = writer.current;
    if (!entry?.workbook.readOnly) return false;
    let latest: OpenedWorkbook;
    try {
      latest = await open();
    } catch (failure) {
      if (!entry.workbook.account || !grantShared) throw failure;
      if (entry === writer.current) setNeedsAccount(true);
      return false;
    }
    if (entry !== writer.current || !entry.workbook.readOnly) return false;
    if (entry.workbook.account && !latest.account) {
      setNeedsAccount(true);
      return false;
    }
    if (entry.dirty) entry.setReadOnly(true, latest);
    else {
      entry.reset(latest);
      entry.setOnline(navigator.onLine);
    }
    setStranded(false);
    setNeedsAccount(false);
    setAccessRevision((value) => value + 1);
    return true;
  };
  const version = writer.current?.keptVersion;
  const sharedView = !own && !stranded ? writer.current?.sharedView : undefined;
  return {
    workbook,
    readOnly: workbook?.readOnly === true,
    /** When the copy on screen was stored, while the pod's workbook can't be reached. */
    offlineCopy,
    metadata: (sharedView ?? workbook)?.metadata,
    version: workbook?.version,
    error,
    status,
    scheduleSave,
    follow,
    onSaved,
    rename: (title: string) => writer.current?.rename(title),
    reload,
    restore: async (snapshot: Snapshot, loaded?: SnapshotSaved) => {
      if (!writer.current || writer.current.workbook.readOnly)
        throw new Error("Write access required");
      const previous = writer.current.workbook.snapshot.id;
      await writer.current.restore(snapshot);
      // The restore is published. A failed reload must not report it as failed: the
      // caller remounts onto the writer's snapshot, which is the restored workbook.
      await reload(loaded).catch(() => undefined);
      // The superseded co-editing log is never read again: delete it, best effort, so its
      // earlier cell values stop being readable by the sharing audience (sst-kk7a). Other
      // open clients check currency before touching their log, so they retire, not fail.
      if (typeof previous === "string" && previous !== snapshot.id)
        void service.discardLog?.(container, previous).catch(() => undefined);
    },
    retry: (force = false) => writer.current?.retry(force),
    flush: () => writer.current?.flush(),
    discard: () => writer.current?.discard(),
    /** Capture before uploading. The writer may be replaced or receive edits meanwhile. */
    discardAfterCopy(copiedKey?: string) {
      const edit = writer.current?.edit;
      return () => {
        if (writer.current?.edit !== edit) return false;
        const kept = writer.current?.keptVersion;
        // Copying an earlier layout has no bearing on the active writer.
        if (copiedKey && copiedKey !== kept?.key) return true;
        // A copy of just the words leaves the original file on this device.
        // It may have been stored since this screen listed the earlier files.
        if (kept && !copiedKey)
          setVersions((items) => [kept, ...items.filter((item) => item.key !== kept.key)]);
        writer.current?.discard();
        return true;
      };
    },
    retryOpen: () => setAttempt((value) => value + 1),
    checkAccess,
    accessRevision,
    needsAccount,
    /** Whether the workbook belongs to someone else. */
    shared: !own,
    /** Editing was possible on this visit and no longer is; unsaved edits are kept on screen. */
    lostEditing: workbook?.readOnly === true && editable.current,
    /** Whether an edit made here is still waiting to be saved, asked at the moment of the call. */
    isUnsaved: () => writer.current?.dirty === true,
    /** The edits on screen can't be saved here any more, and the edit log would undo them. */
    stranded,
    sharedView,
    canEditAfterCopy: !!sharedView && writer.current?.canEditAfterCopy,
    copiedVersion: (key: string) =>
      setVersions((items) => items.filter((version) => version.key !== key)),
    privateVersions: version
      ? [version, ...versions.filter((saved) => saved.key !== version.key)]
      : versions,
    /** The owner's pod refused this account's first write: the workbook is view only. */
    refuse: () => writer.current?.setReadOnly(true),
    /** Someone else's save is on the pod but not on screen: call `catchUp` when it suits. */
    behind,
    outdated: writer.current?.outdated,
    catchUp: (show: (snapshot: Snapshot, revision: string) => Snapshot) =>
      writer.current?.catchUp(show),
    /** Someone else may have saved the workbook. */
    refresh,
    /** Present until a shared workbook is opened with the account; call from the consent click. */
    openWithAccount:
      !own && (!workbook?.account || needsAccount) && grantShared
        ? async () => {
            await grantShared(container);
            if (needsAccount) {
              if (!(await checkAccess())) throw new Error("Couldn't reopen the spreadsheet");
            } else setAttempt((value) => value + 1);
          }
        : undefined,
  };
}
