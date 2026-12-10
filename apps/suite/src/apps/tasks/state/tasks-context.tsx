// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import { notifySavedText } from "@jeswr/suite-sdk/chips";
import { toast } from "@jeswr/suite-ui";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { onBeforeSwitch } from "../../../shell/session/accounts-provider";
import { classifyError } from "../lib/model/errors";
import type { StoredProject } from "../lib/model/store";
import { TasksSharingAdapter } from "../lib/share/adapter";
import { ensurePrivateIndexAccess, ensurePrivateTasksAccess, supportsTasksSharing } from "./access";
import { pendingDeletes } from "./actions";
import { archiveJournal, archiveJournalKey, localStorageOrUndefined } from "./archive-journal";
import { completionVisuals } from "./completion-visuals";
import { failureMessage, OfflineTaskStore } from "./offline";
import { TasksConflicts, useTasksOffline } from "./offline-session";
import {
  setPreferencesIdentity,
  subscribeSharedProjectRemoval,
  useTasksPreferences,
} from "./preferences";
import { TasksCache } from "./tasks-cache";

export type { NewTask, TaskLoad, TasksSnapshot } from "./tasks-cache";
export type TasksContextValue = Omit<ReturnType<typeof useTasksValue>["value"], "groupSession"> & {
  groupSession?: PodSession;
};
/** Shown under the next account when a delete could not be confirmed before the switch. */
export const UNFINISHED_DELETE_NOTICE =
  "A task you deleted before switching accounts may not have been deleted. Switch back to check it.";
const TasksContext = createContext<TasksContextValue | null>(null);
function useTasksValue(session: PodSession) {
  const offline = useTasksOffline(session);
  const [cache] = useState(() => {
    const store = new OfflineTaskStore(
      {
        storage: session.storageUrl,
        webId: session.webId,
        fetch: offline.fetch,
        ensurePrivateTasksAccess: (url, owner) => ensurePrivateTasksAccess(session, url, owner),
        ensurePrivateIndexAccess: (url, owner) => ensurePrivateIndexAccess(session, url, owner),
      },
      offline.online,
      offline.together,
    );
    return new TasksCache(
      store,
      (error, retry) => {
        toast.error(
          classifyError(error) === "conflict"
            ? "Changed elsewhere — refreshed"
            : failureMessage(error),
          { action: { label: "Retry", onClick: retry } },
        );
      },
      session.webId,
      (message) => toast.info(message),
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
  useEffect(() => {
    const flush = () => {
      completionVisuals(cache).flush();
      pendingDeletes(cache).flush();
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [cache]);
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
    let timer: ReturnType<typeof setTimeout>;
    const unsubscribe = session.subscribe((url) => {
      urls.add(url);
      clearTimeout(timer);
      timer = setTimeout(() => {
        const changed = [...urls];
        urls.clear();
        for (const target of changed) void cache.invalidate(target);
      }, 150);
    });
    return () => {
      unsubscribe();
      clearTimeout(timer);
    };
  }, [cache, session]);
  // Defer sidebar counts until after the frame has painted. A failed project stays isolated.
  useEffect(() => {
    const timer = setTimeout(() => {
      for (const project of snapshot.projects) void cache.loadTasks(project);
    }, 0);
    return () => clearTimeout(timer);
  }, [cache, snapshot.projects]);
  const value = useMemo(
    () => ({
      ...snapshot,
      cache,
      groupSession: session,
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
            folderUrl: project.url.replace(/\.ttl$/, "/"),
            projectsContainer: cache.isOwnProject(project.url) ? cache.store.projects : undefined,
            ensurePrivate: (url, owner) => ensurePrivateTasksAccess(session, url, owner),
            syncMembers: async (webId, granted) => {
              if (!(await cache.syncProjectMember(project, webId, granted, { silent: true })))
                throw new Error("Couldn't update project members");
            },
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
    [snapshot, cache, session, sharing],
  );
  return { value, offline };
}
/** Small session-scoped API: projects, URL-keyed loads, TaskView projections and conditional mutations.
 * Mutations resolve undefined after rollback + a retry toast. Consumers retain StoredTask validators. */
export function TasksProvider({ session, children }: { session: PodSession; children: ReactNode }) {
  const { value, offline } = useTasksValue(session);
  return (
    <TasksContext value={value}>
      {children}
      <TasksConflicts cache={value.cache} offline={offline} webId={session.webId} />
    </TasksContext>
  );
}
export function useTasks(): TasksContextValue {
  const context = useContext(TasksContext);
  if (!context) throw new Error("useTasks must be used within TasksProvider");
  return context;
}
