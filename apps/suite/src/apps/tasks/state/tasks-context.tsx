// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { notifySavedText } from "@jeswr/suite-sdk/chips";
import { toast } from "@jeswr/suite-ui";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { askWhileSaving } from "@/lib/ask-while-saving";
import { readAudience } from "@/lib/folder-access";
import type { PodSession } from "@/lib/session/pod-session";
import { useDateRefresh } from "@/lib/use-date-format";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { onBeforeSwitch } from "../../../shell/session/accounts-provider";
import { useConnectionState } from "../../../shell/sync/connection-state";
import { classifyError, ModelError } from "../lib/model/errors";
import { projectFolder } from "../lib/model/rdf";
import type { StoredProject } from "../lib/model/store";
import { TasksSharingAdapter } from "../lib/share/adapter";
import {
  ensurePrivateIndexAccess,
  ensurePrivateTasksAccess,
  prepareAccess,
  supportsTasksSharing,
} from "./access";
import { pendingDeletes } from "./actions";
import { archiveJournal, archiveJournalKey, localStorageOrUndefined } from "./archive-journal";
import { completionVisuals } from "./completion-visuals";
import { UNDO_WINDOW } from "./delayed-delete";
import { failureMessage, OfflineTaskStore } from "./offline";
import { closingDeleteKey } from "./offline-cache-key";
import { TasksConflicts, useTasksOffline } from "./offline-session";
import {
  setPreferencesIdentity,
  subscribeSharedProjectRemoval,
  useTasksPreferences,
} from "./preferences";
import { TasksCache } from "./tasks-cache";
import { trashAttempts } from "./trash";

export type { NewTask, TaskLoad, TasksSnapshot } from "./tasks-cache";
export type TasksContextValue = Omit<ReturnType<typeof useTasksValue>["value"], "groupSession"> & {
  groupSession?: PodSession;
};
/** Shown under the next account when a delete could not be confirmed before the switch. */
export const UNFINISHED_DELETE_NOTICE =
  "A task you deleted before switching accounts may not have been deleted. Switch back to check it.";
const SHARED_POLL_MS = 30_000;
const SHARED_POLL_MAX_MS = 5 * 60_000;
const TasksContext = createContext<TasksContextValue | null>(null);
const TasksNowContext = createContext<(() => TasksContextValue) | null>(null);
function useTasksValue(session: PodSession) {
  const offline = useTasksOffline(session);
  const [cache] = useState(() => {
    const active = () => session.active?.() !== false;
    prepareAccess(session);
    const store = new OfflineTaskStore(
      {
        storage: session.storageUrl,
        webId: session.webId,
        fetch: offline.fetch,
        trashAttempts: trashAttempts(session.webId, session.active, session.storageUrl),
        ensurePrivateTasksAccess: (...target) => ensurePrivateTasksAccess(session, ...target),
        readTrashAudience: async (folder) => {
          if (session.mode === "demo")
            return (await ensurePrivateTasksAccess(session, folder, session.webId))
              ? "owner"
              : "unknown";
          const { state } = await readAudience(session, folder);
          return state === "private" ? "owner" : state === "wider" ? "others" : "unknown";
        },
        ensurePrivateIndexAccess: (...target) => ensurePrivateIndexAccess(session, ...target),
      },
      offline.online,
      offline.ordered,
      offline,
    );
    return new TasksCache(
      store,
      (error, retry) => {
        if (!active()) return;
        toast.error(
          error instanceof ModelError && error.status === 403
            ? "You don't have access"
            : classifyError(error) === "conflict"
              ? "Changed elsewhere — refreshed"
              : failureMessage(error),
          {
            action: {
              label: "Retry",
              onClick: () => {
                if (active()) retry();
              },
            },
          },
        );
      },
      session.webId,
      (message, undo) => {
        if (!active()) return;
        if (undo)
          toast.success(message, {
            duration: UNDO_WINDOW,
            action: {
              label: "Undo",
              onClick: () => {
                if (active()) void undo();
              },
            },
          });
        else toast.info(message);
      },
      archiveJournal(
        archiveJournalKey(session.webId, session.storageUrl),
        localStorageOrUndefined(),
      ),
    );
  });
  // Issues writes go straight to the pod: the Tasks replay cannot merge an Issues document.
  // Bound to the kept cache's store (StrictMode discards one initialiser result).
  useEffect(() => {
    const store = cache.store as OfflineTaskStore;
    offline.direct = (url) => store.isIssueResource(url);
    return () => {
      offline.direct = () => false;
    };
  }, [cache, offline]);
  useEffect(() => offline.subscribeReceipts(cache.confirmOfflineWrite), [cache, offline]);
  const { preferences } = useTasksPreferences();
  useLayoutEffect(() => {
    setPreferencesIdentity(session.webId);
    return () => setPreferencesIdentity(undefined);
  }, [session.webId]);
  useEffect(() => {
    // Only this account's list: never another WebID's, even for the render that switches.
    if (preferences.sharedOwner !== session.webId) return;
    void cache.setSharedProjects(preferences.sharedProjects);
  }, [cache, preferences.sharedProjects, preferences.sharedOwner, session.webId]);
  useEffect(
    () =>
      subscribeSharedProjectRemoval((owner, url) => {
        if (owner === session.webId && !cache.isOwnProject(url)) cache.forgetSharedProject(url);
      }),
    [cache, session.webId],
  );
  const sharing = useMemo(() => new Map<string, TasksSharingAdapter>(), []);
  const snapshot = useSyncExternalStore(cache.subscribe, cache.getSnapshot, cache.getSnapshot);
  const online = useConnectionState() === "online";
  // The demo goes offline with the browser too. Opening its edit queue
  // can fail either at construction or later when IndexedDB answers.
  const queue = offline.queueReady;
  const [blocked, setBlocked] = useState<Promise<void>>();
  useEffect(() => {
    if (!queue) return;
    let live = true;
    void queue.catch(() => {
      if (live) setBlocked(queue);
    });
    return () => {
      live = false;
    };
  }, [queue]);
  const needsConnection = !online && (!queue || queue === blocked);
  useEffect(() => {
    if (online) cache.readFailedAgain();
  }, [cache, online]);
  // A reload in the moment before the pod answers would lose the change.
  const [ask] = useState(askWhileSaving);
  const busy = snapshot.saving.length > 0;
  useEffect(() => {
    ask(busy);
    return () => ask(false);
  }, [ask, busy]);
  useEffect(() => {
    const deletes = pendingDeletes(cache);
    const storage = localStorageOrUndefined();
    const key = closingDeleteKey(session.webId, session.storageUrl);
    try {
      if (session.active?.() !== false && storage?.getItem(key)) {
        storage.removeItem(key);
        toast.warning("A tab closed during a deletion. Check your tasks and Trash.", {
          duration: Number.POSITIVE_INFINITY,
          closeButton: true,
        });
      }
    } catch {
      // Storage is optional. The leave warning and copy checks still apply.
    }
    // Keepalive covers only a single request. Wait in Tasks for the private copy,
    // the conditional DELETE and its confirmation before opening another app.
    const settle = () => {
      completionVisuals(cache).flush();
      return deletes.settle();
    };
    const release = warnBeforeLeaving(deletes.hasWork, { within: "/tasks", save: settle });
    const closing = () => {
      if (!deletes.hasWork()) {
        completionVisuals(cache).flush();
        return;
      }
      // A forced close cannot wait. Remember only that work was outstanding,
      // never its contents or instructions to delete something on a later visit.
      const id = crypto.randomUUID();
      try {
        if (session.active?.() !== false) storage?.setItem(key, id);
      } catch {
        // Still try the move if the browser cannot keep a reminder.
      }
      void settle().then((done) => {
        try {
          if (done && session.active?.() !== false && storage?.getItem(key) === id)
            storage.removeItem(key);
        } catch {
          // Leave the reminder in place if it cannot be cleared.
        }
      });
    };
    window.addEventListener("pagehide", closing);
    return () => {
      window.removeEventListener("pagehide", closing);
      release();
      completionVisuals(cache).flush();
      deletes.flush();
    };
  }, [cache, session]);
  // A delete confirmed inside its Undo window commits under this account before a switch:
  // afterwards this account's session rejects the write. One that cannot be confirmed in time
  // is reported under the next account rather than lost silently.
  useEffect(
    () =>
      onBeforeSwitch(
        (from) => {
          if (from.webId !== session.webId || from.storageUrl !== session.storageUrl) return;
          completionVisuals(cache).flush();
          return pendingDeletes(cache).settle();
        },
        // An instruction is never timed out (WCAG 2.2.1): it stays until the person closes it.
        () =>
          toast.warning(UNFINISHED_DELETE_NOTICE, {
            duration: Number.POSITIVE_INFINITY,
            closeButton: true,
          }),
      ),
    [cache, session.webId, session.storageUrl],
  );
  useEffect(() => {
    void cache.start();
  }, [cache]);
  useEffect(() => {
    const urls = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = session.subscribe((url) => {
      urls.add(url);
      // Focus-only sessions report the user's storage root. Shared trackers can live elsewhere.
      if (url === session.storageUrl && offline.online())
        for (const shared of cache.sharedProjectUrls()) urls.add(shared);
      if (timer !== undefined) return;
      timer = setTimeout(() => {
        timer = undefined;
        const changed = [...urls];
        urls.clear();
        if (session.active?.() !== false) void cache.invalidate(changed);
      }, 150);
    });
    // Sessions with no remote change feed still see collaborators' edits while the page is open.
    // A failed poll doubles the wait (up to 5 minutes); a successful one restores 30 seconds.
    let delay = SHARED_POLL_MS;
    let stopped = false;
    let next: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (!document.hidden && offline.online() && session.active?.() !== false) {
        const ok = await cache.pollShared().catch(() => false);
        delay = ok ? SHARED_POLL_MS : Math.min(delay * 2, SHARED_POLL_MAX_MS);
      }
      if (!stopped) next = setTimeout(poll, delay);
    };
    next = setTimeout(poll, delay);
    return () => {
      stopped = true;
      clearTimeout(next);
      unsubscribe();
      clearTimeout(timer);
    };
  }, [cache, session, offline]);
  // Defer sidebar counts until after the frame has painted. A failed project stays isolated.
  useEffect(() => {
    if (!snapshot.projects.length) return;
    const timer = setTimeout(() => void cache.loadEveryProject(), 0);
    return () => clearTimeout(timer);
  }, [cache, snapshot.projects]);
  const actions = useMemo(
    () => ({
      cache,
      groupSession: session,
      ...(needsConnection && {
        offlineAddNotice: "This device can’t save tasks offline. Reconnect to add a task.",
      }),
      webId: session.webId,
      storageUrl: session.storageUrl,
      sharingAvailable: supportsTasksSharing(session),
      shareAdapter: (project: StoredProject) => {
        const key = `${project.url} ${project.tracker.stateStore}`;
        let adapter = sharing.get(key);
        if (!adapter) {
          adapter = new TasksSharingAdapter({
            fetch: session.fetch,
            webId: session.webId,
            trackerUrl: project.url,
            folderUrl: projectFolder(project.url),
            storageUrl: session.storageUrl,
            projectsContainer: cache.isOwnProject(project.url) ? cache.store.projects : undefined,
            ensurePrivate: (url, owner) => ensurePrivateTasksAccess(session, url, owner),
            syncMembers: async (webId, granted) => {
              if (!(await cache.syncProjectMember(project, webId, granted, { silent: true })))
                throw new Error("Couldn't update project members");
            },
            // "Notify people" reaches other sites' inboxes without session credentials.
            ...(session.mode !== "demo"
              ? { announce: { publicFetch: session.publicFetch, senderName: session.displayName } }
              : {}),
          });
          sharing.set(key, adapter);
        }
        return adapter;
      },
      inboxUrl: cache.inboxUrl,
      loadTasks: cache.loadTasks.bind(cache),
      retry: cache.retry,
      createTask: cache.createTask.bind(cache),
      updateTask: async (...args: Parameters<typeof cache.updateTask>) => {
        // Diff against the cached revision the change applied to, not the UI's captured item.
        const revision = await cache.updateTaskRevision(...args);
        if (revision)
          void notifySavedText(
            session,
            revision.after.url,
            revision.before.task.description ?? "",
            revision.after.task.description ?? "",
            revision.after.task.title ?? "Task",
          ).catch(() => {});
        return revision?.after;
      },
      updateProject: cache.updateProject.bind(cache),
      moveTaskToProject: cache.moveTaskToProject.bind(cache),
      deleteTask: cache.deleteTask.bind(cache),
      createProject: cache.createProject.bind(cache),
      ensureLabels: cache.ensureLabels.bind(cache),
      renameProject: cache.renameProject,
      archiveProject: cache.archiveProject,
      deleteProject: cache.deleteProject.bind(cache),
      moveProject: cache.moveProject.bind(cache),
      addSection: cache.addSection,
      renameSection: cache.renameSection,
      moveSection: cache.moveSection.bind(cache),
      deleteSection: cache.deleteSection.bind(cache),
    }),
    [cache, session, sharing, needsConnection],
  );
  const value = useMemo(() => ({ ...snapshot, ...actions }), [snapshot, actions]);
  const now = useCallback(() => ({ ...cache.getSnapshot(), ...actions }), [cache, actions]);
  return { value, now, offline };
}
/** Small session-scoped API: projects, URL-keyed loads, TaskView projections and conditional mutations.
 * Mutations resolve undefined after rollback + a retry toast. Consumers retain StoredTask validators. */
export function TasksProvider({ session, children }: { session: PodSession; children: ReactNode }) {
  const { value, now, offline } = useTasksValue(session);
  return (
    <TasksNowContext value={now}>
      <TasksContext value={value}>
        <TasksConflicts cache={value.cache} offline={offline} webId={session.webId}>
          {children}
        </TasksConflicts>
      </TasksContext>
    </TasksNowContext>
  );
}
export function useTasks(): TasksContextValue {
  useDateRefresh();
  const context = useContext(TasksContext);
  if (!context) throw new Error("useTasks must be used within TasksProvider");
  return context;
}
/**
 * Reads the tasks as they are when something happens, for components that act on them without
 * drawing them: calling this never draws the component again. See `useTaskData` for drawing.
 */
export function useTasksNow(): () => TasksContextValue {
  const now = useContext(TasksNowContext);
  if (!now) throw new Error("useTasksNow must be used within TasksProvider");
  return now;
}
