// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
import { createAutosave } from "./autosave";
import {
  type OpenedWorkbook,
  type Snapshot,
  type SnapshotSaved,
  WorkbookConflictError,
  WorkbookPartialSaveError,
  type WorkbookService,
} from "./contract";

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
    let snapshotCurrent = false;
    let restoring = false;
    let restorePublished = false;
    let local = initial.snapshot;
    let read = () => local;
    const savedListeners = new Set<SnapshotSaved>();
    const acknowledge = (snapshot: Snapshot, revision: string) => {
      for (const listener of savedListeners) listener(snapshot, revision);
    };
    const listeners = new Set<() => void>();
    const publish = () => {
      for (const listener of listeners) listener();
    };
    const releaseIdle = () => {
      if (!dropped && listeners.size === 0 && !queue.dirty) {
        entries.delete(keyOf(initial.container, initialService.webId));
        prune();
      }
    };
    const queue = createAutosave<Snapshot>({
      online,
      onStatus: publish,
      isConflict: (error) => error instanceof WorkbookConflictError,
      async save(snapshot, force) {
        if (dropped) return;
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
          acknowledge(snapshot, result.version.snapshotEtag);
          storedTitle = result.metadata.title;
          if (title === savingTitle) title = storedTitle;
        } catch (error) {
          if (dropped) return;
          for (let cause = error; cause instanceof Error; cause = cause.cause) {
            if ("status" in cause && cause.status === 403) opened = { ...opened, readOnly: true };
          }
          if (error instanceof WorkbookPartialSaveError) {
            if (restoring) restorePublished = true;
            opened = { ...opened, version: error.version };
            // Verification failures can carry a previous write's ETag. Only a
            // confirmed snapshot write in this attempt acknowledges this value.
            if (!verifying && !error.version.pendingVerification?.snapshot)
              acknowledge(snapshot, error.version.snapshotEtag);
          }
          throw error;
        }
      },
    });
    const flush = () => (opened.readOnly ? Promise.resolve() : queue.flush()).then(releaseIdle);
    const schedule = (next: () => Snapshot) => {
      if (opened.readOnly) return;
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
      get status() {
        return queue.status;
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
        return () => {
          // Capture now, while the engine still exists. The writer outlives its subscriber.
          listeners.delete(listener);
          void flush();
          read = () => local;
        };
      },
      schedule,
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
      setReadOnly(readOnly = true) {
        if (!readOnly && !opened.readOnly) return;
        opened = { ...opened, readOnly };
        // Stop timers and capture the engine getter without discarding its pending edit.
        // Restored Write resumes with the registry's current connectivity.
        queue.setOnline(readOnly ? false : online);
        if (readOnly) void queue.flush();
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
        snapshotCurrent = false;
        opened = next;
        title = next.metadata.title;
        storedTitle = title;
        local = next.snapshot;
        read = () => local;
        queue.reset();
        releaseIdle();
      },
      discard() {
        snapshotCurrent = false;
        queue.reset();
        releaseIdle();
      },
      drop() {
        dropped = true;
        queue.reset();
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
