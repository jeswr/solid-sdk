// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, ErrorState, LoadingSkeleton, Toaster } from "@jeswr/suite-ui";
import { Plus } from "lucide-react";
import { useSearchParams } from "next/navigation";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { MAIL_PARAM, readMailDraft } from "@/lib/mail-draft";
import { decodeRef, encodeRef } from "@/lib/refs";
import { useRouteParams, useRoutePathname } from "@/lib/route-params";
import type { PodSession } from "@/lib/session/pod-session";
import { AppFrame } from "@/shell/app-frame";
import { AppSession } from "@/shell/app-session";
import { useCreateIntent } from "../../../shell/create-intent";
import { CREATE_PARAM } from "../../../shell/lib/registry";
import { characterShortcutsEnabled } from "../../../shell/lib/shortcut-settings";
import { parseQuickAdd } from "../lib/compose/quick-add";
import { isIssuesProject } from "../lib/issues/model";
import { IssuesTaskStore } from "../lib/issues/store";
import { classifyError } from "../lib/model/errors";
import { projectFolder } from "../lib/model/rdf";
import { documentIn } from "../lib/model/trash";
import { pushTask, replaceQuery } from "../lib/route/replace-query";
import { projectLabels } from "../lib/views/label-colours";
import { isEditing, openAddTask } from "../state/add-focus";
import { useLiveUpdates } from "../state/live-updates";
import { useTasksPreferences } from "../state/preferences";
import { useReminderScheduler } from "../state/reminders";
import { TasksProvider, useTasks } from "../state/tasks-context";
import { ViewSearchProvider } from "../state/view-search";
import { Composer, type GivenTask } from "./composer/composer";
import { TaskDetail } from "./detail/task-detail";
import { TasksDnd } from "./dnd/tasks-dnd";
import "./detail/detail.css";
import { GIVEN_PARAMS, givenTask } from "../lib/compose/given";
import { TasksShortcutHelp } from "./shortcut-help";
import { TasksSidebar } from "./sidebar";
import { ViewTools, ViewToolsContext } from "./view-tools";

const TASK_PARAMS = [...GIVEN_PARAMS, MAIL_PARAM];
function TasksChrome({ session, children }: { session: PodSession; children: ReactNode }) {
  const tasks = useTasks();
  const { dispatch } = useTasksPreferences();
  const pathname = useRoutePathname();
  const params = useSearchParams();
  const listRef = useRouteParams<{ ref: string }>("/tasks/p/[ref]")?.ref;
  const boardRef = useRouteParams<{ ref: string }>("/tasks/p/[ref]/board")?.ref;
  const ref = listRef ?? boardRef;
  const [quickAdd, setQuickAdd] = useState(false);
  /** Words another app sent for a new task, until its form closes. */
  const [given, setGiven] = useState<GivenTask>();
  const restoreFocus = useRef<HTMLElement | null>(null);
  let projectUrl: string | undefined;
  try {
    if (typeof ref === "string") projectUrl = tasks.cache.addressOf(decodeRef(ref));
  } catch {
    /* The project route renders its own not-found state. */
  }
  const activeProject = tasks.projects.find((project) => project.url === projectUrl);
  useLiveUpdates(projectUrl);
  // A new project opened before it was saved: the address follows without leaving the page.
  const firstUrl = projectUrl && tasks.cache.firstAddressOf(projectUrl);
  useEffect(() => {
    if (!projectUrl || !firstUrl || firstUrl === projectUrl) return;
    const [before, after] = [encodeRef(firstUrl), encodeRef(projectUrl)];
    if (!pathname.includes(before)) return;
    // The board it was opened on stays its layout.
    if (pathname.endsWith("/board")) dispatch({ type: "viewMode", viewId: after, value: "board" });
    replaceQuery(pathname.replace(before, after), params);
  }, [projectUrl, firstUrl, pathname, params, dispatch]);
  const projectLoad = projectUrl ? tasks.tasks[projectUrl] : undefined;
  // Navigating to a project may reopen one removed from Shared with me; a re-render on the
  // same route may not, so a project removed while it is showing stays removed.
  useEffect(() => {
    if (!projectUrl) return;
    tasks.cache.allowSharedProject(projectUrl);
    return () => tasks.cache.leaveProject(projectUrl);
  }, [projectUrl, tasks.cache]);
  useEffect(() => {
    if (
      projectUrl &&
      tasks.status === "ready" &&
      !activeProject &&
      (!projectLoad || (projectLoad.status === "error" && projectLoad.refreshing))
    )
      void tasks.cache.openProject(projectUrl);
  }, [projectUrl, activeProject, projectLoad, tasks.status, tasks.cache]);
  useEffect(() => {
    if (
      projectUrl &&
      activeProject &&
      !tasks.cache.isOwnProject(activeProject.url) &&
      tasks.cache.hasSharedProject(activeProject.url)
    )
      dispatch({
        type: "sharedProject",
        url: activeProject.url,
        title: activeProject.tracker.title ?? "Project",
      });
  }, [activeProject, projectUrl, tasks.cache, dispatch]);
  const taskRef = params.get("task");
  let taskUrl: string | undefined;
  try {
    // Links from other apps and from search name the task itself (`…#it`); the list holds documents.
    if (taskRef !== null) taskUrl = decodeRef(taskRef).split("#")[0];
  } catch {
    /* Show not found inside details. */
  }
  // The persistent route owner handles initial moves and retries using current selection.
  // A detail may unmount optimistically or be closed while the write is still in flight.
  useLayoutEffect(
    () =>
      tasks.cache.subscribeTaskMoves(({ from, to }) => {
        if (taskUrl !== from) return;
        const query = new URLSearchParams(params.toString());
        query.set("task", encodeRef(to));
        replaceQuery(pathname, query);
      }),
    [tasks.cache, taskUrl, params, pathname],
  );
  // Reminder notifications and toasts open the same `?task=` detail pane as a task row.
  useReminderScheduler(
    tasks.cache,
    (url) => {
      const query = new URLSearchParams(params.toString());
      query.set("task", encodeRef(url));
      pushTask(`${pathname}?${query}`);
    },
    undefined,
    tasks.webId,
  );
  const origin = useRef<string | undefined>(undefined);
  const returnTo = useRef<string | undefined>(undefined);
  // A narrow-viewport details Sheet restores focus itself once it unmounts; point it at the
  // originating row (06-tasks §2.8) rather than the link that opened it, which re-renders.
  const detailsReturnFocus = useMemo(
    () => ({
      get current() {
        const url = origin.current ?? returnTo.current;
        return url
          ? document.querySelector<HTMLElement>(`[data-task-url="${CSS.escape(url)}"]`)
          : null;
      },
    }),
    [],
  );
  useEffect(() => {
    // A new pane must not fall back to a row from an earlier, already closed pane.
    if (taskRef !== null) returnTo.current = undefined;
    if (taskRef !== null && origin.current === undefined) {
      const row = document.activeElement?.closest<HTMLElement>("[data-task-url]");
      origin.current = row?.dataset.taskUrl ?? taskUrl;
    }
    if (taskRef === null && origin.current) {
      const url = origin.current;
      returnTo.current = url;
      origin.current = undefined;
      requestAnimationFrame(() =>
        requestAnimationFrame(() =>
          document.querySelector<HTMLElement>(`[data-task-url="${CSS.escape(url)}"]`)?.focus(),
        ),
      );
    }
  }, [taskRef, taskUrl]);
  const closeDetails = useCallback(() => {
    // A Sheet dismisses on document capture, before a TagInput can consume Escape.
    if (document.querySelector('.tsk-detail input[role="combobox"][aria-expanded="true"]')) return;
    // The sub-task composer consumes Escape to close itself first.
    if (document.activeElement?.closest(".tsk-composer")) return;
    if (
      document.activeElement?.closest(
        ".tsk-detail [data-tsk-attachment-form], .tsk-detail [data-tsk-comment-form]",
      )
    )
      return;
    const query = new URLSearchParams(params.toString());
    query.delete("task");
    // A shared link's pane must close after a hard load too (see replaceQuery).
    replaceQuery(pathname, query);
  }, [params, pathname]);
  // Deleting the open task closes it. Until the address follows, there is nothing to report missing.
  const deleting = taskUrl !== undefined && tasks.cache.isHidden(taskUrl);
  useEffect(() => {
    if (deleting) closeDetails();
  }, [deleting, closeDetails]);
  useEffect(() => {
    if (taskRef === null) return;
    const keydown = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        document.querySelector(
          '[data-slot="popover-content"], [data-slot="dropdown-menu-content"], [data-slot="select-content"]',
        )
      )
        return;
      if (document.querySelector('.tsk-detail [role="combobox"][aria-expanded="true"]')) return;
      event.preventDefault();
      closeDetails();
    };
    addEventListener("keydown", keydown);
    return () => removeEventListener("keydown", keydown);
  }, [taskRef, closeDetails]);
  const selectedProject = tasks.projects.find((project) =>
    tasks.tasks[project.url]?.items.some((item) => item.url === taskUrl),
  );
  const selected =
    selectedProject && tasks.tasks[selectedProject.url]?.items.find((item) => item.url === taskUrl);
  // A refused list deliberately contains no tasks. Keep its access message in the
  // details too, but only for a document belonging to that project's own folder.
  const refusedProject =
    !selected && taskUrl
      ? Object.keys(tasks.tasks).find((url) => {
          const load = tasks.tasks[url];
          return (
            load?.status === "error" &&
            classifyError(load.error) === "forbidden" &&
            documentIn(taskUrl, projectFolder(url))
          );
        })
      : undefined;
  const loading =
    taskUrl &&
    (tasks.status === "loading" ||
      tasks.saving.includes(taskUrl) ||
      tasks.projects.some(
        (project) => !tasks.tasks[project.url] || tasks.tasks[project.url]?.status === "loading",
      ));
  const details =
    taskRef !== null && !deleting ? (
      selected && selectedProject ? (
        <TaskDetail
          key={selected.url}
          stored={selected}
          project={selectedProject}
          onClose={closeDetails}
        />
      ) : loading && !refusedProject ? (
        <div className="tsk-detail">
          <LoadingSkeleton preset="list" />
        </div>
      ) : (
        <section className="tsk-detail" aria-labelledby="tsk-not-found-heading">
          <h2 className="sr-only" id="tsk-not-found-heading">
            Task details
          </h2>
          <ErrorState error={refusedProject ? "forbidden" : "not-found"}>
            {refusedProject && (
              <Button onClick={() => void tasks.cache.retryProject(refusedProject)}>Retry</Button>
            )}
            <Button onClick={closeDetails}>Close</Button>
          </ErrorState>
        </section>
      )
    ) : undefined;
  useEffect(() => {
    const open = () => {
      restoreFocus.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setQuickAdd(true);
    };
    addEventListener("tasks:quick-add", open);
    return () => removeEventListener("tasks:quick-add", open);
  }, []);
  // A new project's change of address is no navigation.
  const place = projectUrl && firstUrl ? `${firstUrl} ${pathname.endsWith("/board")}` : pathname;
  // biome-ignore lint/correctness/useExhaustiveDependencies: navigation closes the overlay.
  useEffect(() => {
    setQuickAdd(false);
    setGiven(undefined);
  }, [place]);
  // The launcher's New task (`?create=task`) opens the composer once the lists are ready. Another
  // app may send a title and a description with it: they fill the form, and nothing is saved.
  const [asked, setAsked] = useState<{ given: GivenTask | undefined }>();
  useCreateIntent(
    {
      task: () => {
        if (tasks.status !== "ready") return false;
        const mail =
          pathname === "/tasks/inbox" ? readMailDraft(session, "task", params) : undefined;
        setAsked({ given: givenTask(mail?.fields ?? params) });
        mail?.clear();
        return true;
      },
    },
    TASK_PARAMS,
  );
  // Only once the request has left the address: on a phone, closing the form goes back to it.
  useEffect(() => {
    if (!asked || params.has(CREATE_PARAM)) return;
    setAsked(undefined);
    setGiven(asked.given);
    if (asked.given) setQuickAdd(true);
    else openAddTask();
  }, [asked, params]);
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        isEditing(event.target) ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        (event.key !== "q" && event.key !== "c") ||
        !characterShortcutsEnabled()
      )
        return;
      event.preventDefault();
      openAddTask();
    };
    addEventListener("keydown", keydown);
    return () => removeEventListener("keydown", keydown);
  }, []);
  const inbox = tasks.projects.find((project) => project.url === tasks.inboxUrl);
  // A task added from a label's view carries that label, or it would not appear there.
  const labelKey = useRouteParams<{ label: string }>("/tasks/l/[label]")?.label;
  const viewLabel = labelKey
    ? (projectLabels(tasks.projects).get(labelKey.toLowerCase())?.[0]?.name ?? labelKey)
    : undefined;
  return (
    <TasksDnd>
      <AppFrame
        app="tasks"
        flush
        {...(pathname === "/tasks/search" ? { searchQuery: params.get("q") ?? "" } : {})}
        sidebar={<TasksSidebar />}
        details={details}
        detailsReturnFocus={detailsReturnFocus}
        onDetailsClose={closeDetails}
      >
        {quickAdd && inbox && (
          <Composer
            modal
            key={given ? `${given.title}\n${given.description}` : "quick-add"}
            given={given}
            // On a project's page a new task belongs to that project, if it can take one; elsewhere,
            // to the Inbox.
            project={
              activeProject &&
              (tasks.cache.isOwnProject(activeProject.url) ||
                !(tasks.cache.store instanceof IssuesTaskStore) ||
                (isIssuesProject(activeProject)
                  ? tasks.cache.store.canCreate(activeProject)
                  : tasks.cache.store.canEdit(activeProject)))
                ? activeProject
                : inbox
            }
            due={
              pathname === "/tasks/today" || pathname === "/tasks/upcoming"
                ? parseQuickAdd("today", {
                    now: new Date(),
                    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
                    projects: [],
                    labels: [],
                  }).due
                : undefined
            }
            labels={viewLabel ? [viewLabel] : undefined}
            onClose={() => {
              setQuickAdd(false);
              setGiven(undefined);
              requestAnimationFrame(() => {
                // What opened it may have gone, as the phone's drawer has.
                for (const target of [
                  restoreFocus.current,
                  document.querySelector<HTMLElement>(".tsk-fab"),
                  document.getElementById("main-content"),
                ]) {
                  target?.focus();
                  if (target && document.activeElement === target) break;
                }
              });
            }}
          />
        )}
        <TasksShortcutHelp />
        {inbox && !quickAdd && tasks.status === "ready" && (
          <button
            type="button"
            className="tsk-fab"
            aria-label="New task"
            onClick={() => dispatchEvent(new Event("tasks:quick-add"))}
          >
            <Plus size={26} aria-hidden="true" />
          </button>
        )}
        <div data-tsk-task-ref={taskRef ?? undefined}>
          {tasks.status === "error" ? (
            <div className="tsk-content">
              <h1>Tasks</h1>
              <ErrorState
                error={classifyError(tasks.error)}
                actions={{ retry: tasks.retry, manageStorage: "/settings/storage" }}
              />
            </div>
          ) : (
            <ViewToolsContext value={<ViewTools project={activeProject} projectUrl={projectUrl} />}>
              {children}
            </ViewToolsContext>
          )}
        </div>
      </AppFrame>
    </TasksDnd>
  );
}
/** Messages outlive an account switch, so they are kept outside the session. */
function Messages({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <Toaster className="toaster group tsk-toaster" />
    </>
  );
}
function SignedIn({ session, children }: { session: PodSession; children: ReactNode }) {
  const pathname = useRoutePathname();
  // `/tasks` only redirects. Offline, the sidebar's failed prefetch of the target would stall it.
  // Checked once the session is open, so the server sends a page that can be cached, not a 307.
  if (pathname === "/tasks") return children;
  return (
    <TasksProvider key={session.webId} session={session}>
      <ViewSearchProvider>
        <TasksChrome session={session}>{children}</TasksChrome>
      </ViewSearchProvider>
    </TasksProvider>
  );
}
export function TasksApp({ children }: { children: ReactNode }) {
  return (
    <AppSession name="Tasks" className="tsk-boot" boundary={Messages} retry suspense>
      {(session) => <SignedIn session={session}>{children}</SignedIn>}
    </AppSession>
  );
}
