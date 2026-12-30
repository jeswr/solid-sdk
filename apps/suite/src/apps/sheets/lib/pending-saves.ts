// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import type { Unsaved } from "@/shell/lib/unsaved";
import { createAutosave } from "./autosave";
import { keepVersion, type PrivateVersion } from "./collaboration/device-copies";
import type { MergedSnapshot } from "./collaboration/merge";
import {
  type OpenedWorkbook,
  permanentWriteRefusal,
  type Snapshot,
  type SnapshotSaved,
  WorkbookConflictError,
  WorkbookNotFoundError,
  WorkbookPartialSaveError,
  type WorkbookService,
  type WorkbookVersion,
} from "./contract";

/** How many other people's saves one save merges before it asks the person. */
const MAX_REBASES = 5;

/** Application-lifetime writers. Browser events and I/O enter through injected seams. */
export function createPendingSaves() {
  // By account and workbook: two accounts may share a pod, and neither sees or sends the
  // other's unsaved edits.
  const entries = new Map<string, ReturnType<typeof createEntry>>();
  const keyOf = (container: string, webId: string | undefined) => `${webId ?? ""} ${container}`;
  let disconnect: (() => void) | undefined;
  let online = true;

  function prune() {
    if (entries.size === 0) {
      disconnect?.();
      disconnect = undefined;
    }
  }

  function createEntry(initialService: WorkbookService, initial: OpenedWorkbook) {
    let service = initialService;
    let opened = initial;
    let title = initial.metadata.title;
    let storedTitle = title;
    let dropped = false;
    let edit = Symbol();
    let snapshotCurrent = false;
    let restoring = false;
    let restorePublished = false;
    // `opened.snapshot` is what the pod holds. `seen` is what this screen showed when the two
    // last agreed: they differ once a save has merged somebody else's changes.
    let seen = initial.snapshot;
    let behind = false;
    let outdated = false;
    // A refused save keeps its original file, validator and edit together. A later
    // read must never advance that validator or replace the value waiting for retry.
    let viewing: OpenedWorkbook | undefined;
    // Background reads deliberately request a view-only file. Only a new
    // open checks for Write, including once more after the copy is saved.
    let canEditAfterCopy = false;
    let keptVersion: PrivateVersion | undefined;
    let refreshing: { revision: string | undefined } | undefined;
    let local = initial.snapshot;
    let read = () => local;
    let beforeLock: (() => void) | undefined;
    const capture = () => {
      try {
        local = read();
      } catch {
        // The grid closed meanwhile: the last snapshot it gave stands.
      }
      return local;
    };
    // A second edit may have been made while its predecessor was in flight.
    // Freeze both the value and the getter before this grid starts following the pod.
    const lock = () => {
      if (opened.readOnly) return;
      // The cell editor can hold words the workbook has never seen. Closing
      // it may be the first change, even during an otherwise clean refresh.
      beforeLock?.();
      if (queue.dirty) {
        capture();
        read = () => local;
        if (opened.account && service.webId)
          keptVersion = keepVersion(service.webId, initial.container, title, local);
      }
      opened = { ...opened, readOnly: true };
    };
    const savedListeners = new Set<SnapshotSaved>();
    const acknowledge = (snapshot: Snapshot, revision: string) => {
      for (const listener of savedListeners) listener(snapshot, revision);
    };
    /** Take what the pod holds now, without touching unsaved edits or a rename made here. */
    const adopt = (next: OpenedWorkbook) => {
      const renamed = title !== storedTitle;
      opened = { ...next, ...(opened.account ? { account: true } : {}) };
      storedTitle = next.metadata.title;
      if (!renamed) title = storedTitle;
    };
    const listeners = new Set<() => void>();
    const publish = () => {
      for (const listener of listeners) listener();
      tell();
    };
    /** What to say of edits that no screen shows, with the way to try again. */
    const lost = (): Unsaved | undefined => {
      if (!queue.dirty) return undefined;
      const unsaved = { app: "Sheets", what: `spreadsheet ${title}` };
      if (queue.status === "conflict")
        return {
          ...unsaved,
          changed: true,
          detail: "Open it in Sheets to choose which version to keep.",
        };
      if (opened.readOnly)
        return {
          ...unsaved,
          detail: "You can only view it now. Open it in Sheets to copy your changes.",
        };
      return {
        ...unsaved,
        async retry() {
          await queue.retry().then(releaseIdle);
          return lost();
        },
      };
    };
    let told = false;
    let withdraw: (() => void) | undefined;
    /** Nothing is waiting any more: saved after a reconnection, on a new visit, or thrown away. */
    function settle() {
      // The queue reports "saving" just before, and "saved" just after, its save counts as running.
      if (queue.status === "saving" || (queue.status !== "saved" && queue.dirty)) return;
      withdraw?.();
      withdraw = undefined;
    }
    function tell() {
      settle();
      if (told || dropped || listeners.size) return;
      if (queue.status !== "error" && queue.status !== "conflict") return;
      told = true;
      // What couldn't be saved stays queued, so there is something to tell.
      const old = withdraw;
      withdraw = service.onUnsaved?.(lost() as Unsaved);
      // After the new one, so that a message they share stays.
      old?.();
    }
    const releaseIdle = () => {
      settle();
      if (!dropped && listeners.size === 0 && !queue.dirty) {
        entries.delete(keyOf(initial.container, initialService.webId));
        prune();
      }
    };
    /**
     * Someone else saved meanwhile. Merge their save with this screen and try again; undefined
     * leaves the choice to the person (a restored workbook, or cells written without the log).
     */
    const rebase = async (): Promise<
      { snapshot: Snapshot; merged: MergedSnapshot } | undefined
    > => {
      if (!service.latest || !service.merge) return undefined;
      const theirs = await service.latest(initial.container);
      if (dropped) return undefined;
      // A conflict can be the first time we learn that Write is gone. The
      // reader can take their whole file even when a merge is impossible.
      if (opened.readOnly) throw new Error("This spreadsheet is now view only");
      if (theirs.readOnly) {
        lock();
        viewing = theirs;
        behind = true;
        throw new Error("This spreadsheet is now view only");
      }
      // Their cells reached this screen with the log, so read it again before merging.
      const snapshot = capture();
      const merged = service.merge(initial.container, seen, snapshot, theirs.snapshot);
      if (!merged) return undefined;
      adopt(theirs);
      return { snapshot, merged };
    };
    async function saveMerged(first: Snapshot, force: boolean) {
      let snapshot = first;
      let merged: MergedSnapshot | undefined;
      if (!force && !restoring && seen !== opened.snapshot)
        merged = service.merge?.(initial.container, seen, snapshot, opened.snapshot);
      for (let attempt = 0; ; attempt++) {
        try {
          await publishOnce(snapshot, merged, force);
          return;
        } catch (error) {
          if (!(error instanceof WorkbookConflictError) || force || restoring || dropped)
            throw error;
          const next = attempt < MAX_REBASES ? await rebase() : undefined;
          if (!next) throw error;
          ({ snapshot, merged } = next);
        }
      }
    }
    /** What this screen showed, with as much of the log behind it as the file now says. */
    const counted = (shown: Snapshot, { logged }: WorkbookVersion): Snapshot =>
      logged && shown.collaboration
        ? { ...shown, collaboration: { ...(shown.collaboration as object), stateVector: logged } }
        : shown;
    async function publishOnce(
      shown: Snapshot,
      merged: MergedSnapshot | undefined,
      force: boolean,
    ) {
      // Access can change after scheduling or while awaiting a rebase.
      if (opened.readOnly) throw new Error("This spreadsheet is now view only");
      const snapshot = merged?.snapshot ?? shown;
      const savingTitle = title;
      const verifying = opened.version.pendingVerification;
      try {
        const result = await service.save(initial.container, snapshot, opened.version, {
          force,
          ...(snapshotCurrent ? { snapshotCurrent: true } : {}),
          ...(savingTitle === storedTitle ? {} : { title: savingTitle }),
        });
        // The pod now holds the restored workbook, whatever the queue reports next
        // (going offline, a lost response): the caller must remount onto it.
        if (restoring) restorePublished = true;
        if (dropped) return;
        snapshotCurrent = false;
        opened = { ...opened, ...result, snapshot };
        seen = counted(shown, result.version);
        behind = merged?.adopted === true;
        acknowledge(shown, result.version.snapshotEtag);
        storedTitle = result.metadata.title;
        if (title === savingTitle) title = storedTitle;
      } catch (error) {
        if (dropped) return;
        for (let cause = error; cause instanceof Error; cause = cause.cause) {
          if ("status" in cause && permanentWriteRefusal(cause.status)) lock();
        }
        if (error instanceof WorkbookPartialSaveError) {
          if (restoring) restorePublished = true;
          opened = { ...opened, version: error.version };
          // Verification failures can carry a previous write's ETag. Only a
          // confirmed snapshot write in this attempt acknowledges this value.
          if (!verifying && !error.version.pendingVerification?.snapshot) {
            opened = { ...opened, snapshot };
            seen = counted(shown, error.version);
            behind = merged?.adopted === true;
            acknowledge(shown, error.version.snapshotEtag);
          }
        }
        throw error;
      }
    }
    const queue = createAutosave<Snapshot>({
      online,
      onStatus: publish,
      isConflict: (error) => error instanceof WorkbookConflictError,
      async save(snapshot, force) {
        if (dropped) return;
        await saveMerged(snapshot, force);
      },
    });
    const flush = () => (opened.readOnly ? Promise.resolve() : queue.flush()).then(releaseIdle);
    const schedule = (next: () => Snapshot) => {
      if (opened.readOnly) return;
      edit = Symbol();
      read = next;
      queue.schedule(() => {
        local = read();
        return local;
      });
    };
    return {
      /** Reopened through a new session: the old one ends with the page that owned it. */
      bind(next: WorkbookService) {
        if (next === service) return;
        service = next;
        if (queue.status === "error" && !opened.readOnly) void queue.retry().then(releaseIdle);
      },
      get workbook(): OpenedWorkbook {
        return { ...opened, snapshot: local, metadata: { ...opened.metadata, title } };
      },
      /** The shared grid can advance while the original edit stays in the queue. */
      get sharedView() {
        return opened.readOnly && queue.dirty ? (viewing ?? opened) : undefined;
      },
      get canEditAfterCopy() {
        return canEditAfterCopy;
      },
      get keptVersion() {
        return keptVersion;
      },
      get status() {
        return queue.status;
      },
      /** The pod holds changes from someone else that this screen does not show yet. */
      get behind() {
        return behind;
      },
      /** A reader could not load or display a revision the watcher found. */
      get outdated() {
        return outdated;
      },
      /** Show them: `show` puts the merged workbook on screen and returns what it then reads. */
      catchUp(show: (snapshot: Snapshot, revision: string) => Snapshot) {
        if (!behind) return;
        if (viewing) {
          try {
            const shown = show(viewing.snapshot, viewing.version.snapshotEtag);
            if (!queue.dirty) {
              local = shown;
              seen = local;
            }
          } catch {
            // The reader can reopen the shared file without touching their edit.
            outdated = true;
          }
          behind = false;
          publish();
          return;
        }
        if (queue.dirty) return;
        behind = false;
        const merged = service.merge?.(initial.container, seen, capture(), opened.snapshot);
        if (merged?.adopted) {
          local = show(merged.snapshot, opened.version.snapshotEtag);
          seen = local;
        }
        publish();
      },
      /**
       * Someone else saved the workbook, or its sharing changed: take the new version, title and
       * access. With edits waiting here, the next save does this instead.
       */
      async refresh(revision?: string) {
        const held = opened.readOnly && queue.dirty;
        if (
          (refreshing && (refreshing.revision === undefined || revision === refreshing.revision)) ||
          revision === (viewing ?? opened).version.snapshotEtag ||
          (queue.dirty && !held) ||
          !service.latest
        )
          return;
        // The currency check inside latest can announce this revision again.
        // A different revision overtakes the read, even if its reply arrives first.
        const request = { revision };
        refreshing = request;
        const before = opened;
        let theirs: OpenedWorkbook;
        try {
          theirs = await service.latest(initial.container, held);
          if (refreshing !== request) return;
        } catch (error) {
          if (refreshing === request && opened === before && !dropped) {
            if (error instanceof WorkbookNotFoundError) lock();
            if (opened.readOnly) {
              outdated = true;
              publish();
            }
          }
          return;
        } finally {
          if (refreshing === request) refreshing = undefined;
        }
        if (dropped || opened !== before) return;
        if (theirs.snapshot.id !== (viewing ?? opened).snapshot.id) {
          if (opened.readOnly) {
            outdated = true;
            publish();
          }
          return;
        }
        outdated = false;
        if (held && queue.dirty) {
          viewing = theirs;
          behind = true;
          publish();
          return;
        }
        if (theirs.readOnly) {
          lock();
          if (!queue.dirty) adopt(theirs);
          viewing = theirs;
          behind = true;
          queue.setOnline(false);
          publish();
          return;
        }
        if (queue.dirty) return;
        viewing = undefined;
        const merged = service.merge?.(initial.container, seen, capture(), theirs.snapshot);
        // Restored elsewhere, or not mergeable: the log's own notice or the next save decides.
        if (!merged) return;
        const wasReadOnly = opened.readOnly === true;
        adopt(theirs);
        behind = merged.adopted;
        if (wasReadOnly) queue.setOnline(online);
        publish();
      },
      get edit() {
        return edit;
      },
      get dirty() {
        return queue.dirty;
      },
      onSaved(listener: SnapshotSaved) {
        savedListeners.add(listener);
        return () => savedListeners.delete(listener);
      },
      subscribe(listener: () => void) {
        listeners.add(listener);
        told = false;
        return () => {
          // Capture now, while the engine still exists. The writer outlives its subscriber.
          listeners.delete(listener);
          if (!opened.readOnly || !queue.dirty) capture();
          void flush().then(tell);
          read = () => local;
          beforeLock = undefined;
        };
      },
      schedule,
      /** What the screen shows can change without an edit here: read it from now on. */
      follow(next: () => Snapshot, closing?: () => void) {
        beforeLock = closing;
        if (!queue.dirty) read = next;
      },
      async restore(snapshot: Snapshot) {
        await flush();
        if (opened.readOnly || queue.status !== "saved")
          throw new Error("Save your changes online before restoring a version");
        const previousLocal = local;
        const previousRead = read;
        restoring = true;
        restorePublished = false;
        snapshotCurrent = true;
        try {
          schedule(() => snapshot);
          await flush();
          if (queue.status === "saved") return;
          // A partial save already published the restored workbook.json; the caller's
          // reload shows what is on the pod. Any other failure must not stay queued, or
          // autosave would overwrite the workbook with this version later, unannounced.
          if (!restorePublished) {
            local = previousLocal;
            read = previousRead;
            throw new Error("Could not restore this version");
          }
        } finally {
          restoring = false;
          if (queue.status !== "saved") queue.reset();
          snapshotCurrent = false;
        }
      },
      setReadOnly(readOnly = true, shared?: OpenedWorkbook) {
        if (!readOnly && !opened.readOnly) return;
        canEditAfterCopy = !!shared && !shared.readOnly;
        if (readOnly) lock();
        if (shared) {
          viewing = shared;
          outdated = false;
          behind = false;
        }
        opened = { ...opened, readOnly };
        if (!readOnly) {
          edit = Symbol();
          viewing = undefined;
          service.resumeWriting?.(initial.container);
        }
        // Stop timers and capture the engine getter without discarding its pending edit.
        // Restored Write resumes with the registry's current connectivity.
        queue.setOnline(readOnly ? false : online);
        if (readOnly) void queue.flush();
        publish();
      },
      rename(next: string) {
        if (opened.readOnly) return;
        title = next.trim();
        // flush() captures any pending engine getter before writing the rename.
        schedule(read);
        publish();
        void flush();
      },
      reset(next: OpenedWorkbook) {
        edit = Symbol();
        canEditAfterCopy = false;
        snapshotCurrent = false;
        viewing = undefined;
        keptVersion = undefined;
        opened = next;
        outdated = false;
        seen = next.snapshot;
        behind = false;
        title = next.metadata.title;
        storedTitle = title;
        local = next.snapshot;
        read = () => local;
        queue.reset();
        releaseIdle();
      },
      discard() {
        snapshotCurrent = false;
        canEditAfterCopy = false;
        keptVersion = undefined;
        if (opened.readOnly && opened.account) {
          // Once the copy is safe the grid still belongs to a reader. Even
          // a remount before the next access check must open the shared file.
          opened = { ...(viewing ?? opened), readOnly: true, account: true };
          viewing = undefined;
          local = opened.snapshot;
          read = () => local;
          title = storedTitle = opened.metadata.title;
        }
        queue.reset();
        releaseIdle();
      },
      drop() {
        edit = Symbol();
        dropped = true;
        queue.reset();
        settle();
        listeners.clear();
        savedListeners.clear();
      },
      flush,
      retry: (force = false) =>
        (opened.readOnly ? Promise.resolve() : queue.retry(force)).then(releaseIdle),
      setOnline(value: boolean) {
        if (opened.readOnly) return;
        queue.setOnline(value);
        void flush();
      },
    };
  }

  return {
    get: (container: string, webId: string | undefined) => entries.get(keyOf(container, webId)),
    drop(container: string, webId: string | undefined) {
      const key = keyOf(container, webId);
      entries.get(key)?.drop();
      entries.delete(key);
      prune();
    },
    acquire(service: WorkbookService, opened: OpenedWorkbook) {
      const key = keyOf(opened.container, service.webId);
      let entry = entries.get(key);
      if (!entry) {
        entry = createEntry(service, opened);
        entries.set(key, entry);
      } else entry.bind(service);
      return entry;
    },
    /** Listeners remain installed while any detached edit needs saving. */
    connect(
      target: Pick<Window, "addEventListener" | "removeEventListener">,
      isOnline: () => boolean,
    ) {
      if (disconnect) return;
      online = isOnline();
      const connectivity = () => {
        online = isOnline();
        for (const entry of entries.values()) entry.setOnline(online);
      };
      const beforeUnload = (event: BeforeUnloadEvent) => {
        if (![...entries.values()].some((entry) => entry.dirty)) return;
        event.preventDefault();
        event.returnValue = "";
      };
      target.addEventListener("online", connectivity);
      target.addEventListener("offline", connectivity);
      target.addEventListener("beforeunload", beforeUnload);
      disconnect = () => {
        target.removeEventListener("online", connectivity);
        target.removeEventListener("offline", connectivity);
        target.removeEventListener("beforeunload", beforeUnload);
      };
    },
    prune,
  };
}

export const pendingSaves = createPendingSaves();
