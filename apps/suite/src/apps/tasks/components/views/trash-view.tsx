// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  LoadingSkeleton,
  renderAsync,
  toast,
} from "@jeswr/suite-ui";
import { RotateCcw, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatDay } from "@/lib/dates";
import { encodeRef } from "@/lib/refs";
import { setDocumentTitle } from "../../../../shell/lib/document-title";
import { useNeedsConnection } from "../../../../shell/sync/requires-online";
import { isIssuesProject } from "../../lib/issues/model";
import type { StoredProject } from "../../lib/model/store";
import { type DeletedItem, TRASH_DAYS } from "../../lib/model/trash";
import type { TasksCache } from "../../state/tasks-cache";
import { useTasks } from "../../state/tasks-context";
import { ProjectError } from "./project-error";
import "./trash.css";

type State =
  | { status: "loading" }
  | { status: "error"; error: unknown }
  | ({ status: "ready" } & Awaited<ReturnType<TasksCache["loadTrash"]>>);
const NONE: DeletedItem[] = [];
const count = (number: number, word: string) => `${number} ${word}${number === 1 ? "" : "s"}`;
const statusOf = (error: unknown) => (error as { status?: number } | undefined)?.status;
const isGone = (error: unknown) => [404, 410].includes(statusOf(error) ?? 0);
const titleOf = (project: StoredProject) => project.tracker.title || "Project";
function copyGone(item: DeletedItem, error: unknown) {
  const failed = (error as { url?: string } | undefined)?.url;
  return isGone(error) && (!failed || failed === item.url);
}
function restoreFailure(item: DeletedItem, error: unknown) {
  const failed = (error as { url?: string } | undefined)?.url;
  if (copyGone(item, error)) return `'${item.title}' is no longer in Trash.`;
  if (statusOf(error) === 403) return `You don't have access. '${item.title}' is still in Trash.`;
  if (statusOf(error) === 507) return `Your storage is full. '${item.title}' is still in Trash.`;
  if (statusOf(error) === 409 && (!failed || failed === item.original))
    return `Couldn't restore '${item.title}', because another ${item.kind} now has its address. It is still in Trash.`;
  return `Couldn't restore '${item.title}'. It is still in Trash.`;
}

/** "2 tasks and 1 project" */
function contents(items: readonly DeletedItem[]) {
  const projects = items.filter(({ kind }) => kind === "project").length;
  const tasks = items.length - projects;
  return [tasks && count(tasks, "task"), projects && count(projects, "project")]
    .filter(Boolean)
    .join(" and ");
}

/** Asks where a task goes when the project it was in is archived or no longer there. */
function ChooseProject({
  item,
  archived,
  projects,
  initial,
  busy,
  error,
  onChoose,
  onCancel,
}: {
  item: DeletedItem;
  archived: boolean;
  projects: readonly StoredProject[];
  initial: string;
  busy: boolean;
  error: string | undefined;
  onChoose: (project: StoredProject) => void;
  onCancel: () => void;
}) {
  const [chosen, setChosen] = useState(initial);
  const alert = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);
  const connection = useNeedsConnection();
  // If the chosen project disappears, never silently switch to a different audience.
  const project = projects.find(({ url }) => url === chosen);
  const available = projects.length > 0;
  const reason = `The project it was in is ${archived ? "archived" : "no longer there"}.`;
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onCancel()}>
      <DialogContent className="tsk-trash-dialog">
        <DialogHeader>
          <DialogTitle>Restore '{item.title}'</DialogTitle>
          <DialogDescription>
            {reason}{" "}
            {available
              ? "Everyone who can see the project you choose will see the task."
              : "Create a project first, then restore it."}
          </DialogDescription>
        </DialogHeader>
        {available && (
          <label className="tsk-project-parent">
            Project
            <select
              disabled={busy}
              value={project?.url ?? ""}
              onChange={(event) => setChosen(event.target.value)}
            >
              {!project && (
                <option value="" disabled>
                  Choose a project
                </option>
              )}
              {projects.map((option) => (
                <option key={option.url} value={option.url}>
                  {titleOf(option)}
                </option>
              ))}
            </select>
          </label>
        )}
        {error && (
          <p ref={alert} role="alert" tabIndex={-1}>
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
          {available && (
            <Button
              disabled={!project || busy || connection.disabled}
              onClick={() => project && onChoose(project)}
            >
              {busy ? "Restoring…" : "Restore"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** `/tasks/trash`: the tasks and projects the person has deleted. */
export function TrashView() {
  const tasks = useTasks();
  const { cache } = tasks;
  const { disabled: offline } = useNeedsConnection();
  const router = useRouter();
  const [state, setState] = useState<State>({ status: "loading" });
  const [asking, setAsking] = useState<{ all: boolean; items: DeletedItem[] }>();
  const [homeless, setHomeless] = useState<DeletedItem>();
  const [chooseError, setChooseError] = useState<string>();
  const [busy, setBusy] = useState(false);
  /** Undefined until the pod has said who can see Trash. */
  const [seenBy, setSeenBy] = useState<Awaited<ReturnType<TasksCache["trashAudience"]>>>();
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLUListElement>(null);
  /** Where the keyboard goes on: the button that asked, or the row an item has just left. */
  const next = useRef<HTMLElement | number | undefined>(undefined);
  const latest = useRef(0);
  const reading = useRef<Promise<void>>(undefined);
  useEffect(() => {
    setDocumentTitle("Trash · Tasks · Solid Suite");
  }, []);
  const load = useCallback(() => {
    latest.current += 1;
    const turn = latest.current;
    const read = async () => {
      let found: State;
      try {
        found = { status: "ready", ...(await cache.loadTrash()) };
      } catch (error) {
        found = { status: "error", error };
      }
      if (turn === latest.current) setState(found);
    };
    reading.current = read();
    return reading.current;
  }, [cache]);
  useEffect(
    () => () => {
      latest.current += 1;
      reading.current = undefined;
    },
    [],
  );
  // A deletion made elsewhere in Tasks reaches Trash once it is saved.
  const settled = tasks.saving.length === 0;
  useEffect(() => {
    if (offline) return;
    if (settled || !reading.current) void load();
    return cache.subscribeTrash(load);
  }, [cache, load, offline, settled]);
  const items = state.status === "ready" ? state.items : NONE;
  const some = items.length > 0;
  const incomplete = state.status === "ready" && state.incomplete;
  useEffect(() => {
    // An empty Trash may have no folder yet, and there is nothing in it to see.
    setSeenBy(undefined);
    if (!items.length || offline) return;
    let current = true;
    void cache.trashAudience().then(
      (found) => current && setSeenBy(found),
      () => current && setSeenBy("unknown"),
    );
    return () => {
      current = false;
    };
  }, [items, cache, offline]);
  const usable = tasks.projects.filter(({ tracker }) => !tracker.archivedAt);
  const own = usable.filter(
    (project) => cache.isOwnProject(project.url) && !isIssuesProject(project),
  );
  const home = (item: DeletedItem) => usable.find(({ url }) => url === item.projectUrl);
  const isArchived = (item: DeletedItem) =>
    (tasks.archived ?? []).some(({ url }) => url === item.projectUrl);
  // A failed read of the tracker or its listing is not evidence that the project is gone.
  const unreadProject = (item: DeletedItem) =>
    Object.entries(tasks.tasks).find(
      ([url, { status, error }]) =>
        status === "error" && item.projectUrl.startsWith(url) && !isGone(error),
    )?.[1];

  // Once nothing is under way or in front: a button that is held back takes no focus.
  useEffect(() => {
    if (busy || asking || homeless || next.current === undefined) return;
    const to = next.current;
    next.current = undefined;
    if (typeof to !== "number") {
      to.focus();
      return;
    }
    const rows = list.current?.children ?? [];
    const row = rows[Math.min(to, rows.length - 1)];
    (row?.querySelector<HTMLElement>("button") ?? heading.current)?.focus();
  }, [busy, asking, homeless]);

  /** Runs one change with everything else held back, then shows what is left. */
  async function change(index: number, run: () => Promise<void>) {
    setBusy(true);
    try {
      await run();
    } finally {
      // Another reading may have started since, and only the last one is shown.
      let last = load();
      await last;
      while (reading.current && reading.current !== last) {
        last = reading.current;
        await last;
      }
      next.current = index;
      setBusy(false);
    }
  }
  const putBack = (item: DeletedItem, target?: StoredProject) => {
    setChooseError(undefined);
    void change(items.indexOf(item), async () => {
      const project = await cache.restoreFromTrash(item, target);
      setHomeless(undefined);
      const view = {
        action: {
          label: "View",
          onClick: () =>
            router.push(
              project.url === cache.inboxUrl
                ? "/tasks/inbox"
                : `/tasks/p/${encodeRef(project.url)}`,
            ),
        },
      };
      if (item.kind === "task")
        toast.success(`Restored '${item.title}' to ${titleOf(project)}`, view);
      else
        toast.success(`Restored '${item.title}'`, {
          ...view,
          description: "Only you can see it now. Share it again if others should.",
        });
    }).catch((error: unknown) => {
      // A reply can be lost after the task was created. Keep the chosen project so that
      // pressing Restore again retries those same task and comment addresses.
      if (target && !copyGone(item, error)) {
        setChooseError(restoreFailure(item, error));
        return;
      }
      setHomeless(undefined);
      toast.error(restoreFailure(item, error));
    });
  };
  const restore = (item: DeletedItem, button: HTMLElement) => {
    if (item.kind === "project") {
      putBack(item);
      return;
    }
    if (tasks.status !== "ready") {
      toast.error(
        statusOf(tasks.error) === 403
          ? "You don't have access"
          : "Your projects couldn't be loaded. Please try again.",
      );
      return;
    }
    const unread = unreadProject(item);
    if (home(item)) putBack(item);
    else if (unread && !isArchived(item))
      toast.error(
        statusOf(unread.error) === 403
          ? "You don't have access"
          : "The project it was in couldn't be read. Please try again.",
      );
    else {
      next.current = button;
      setChooseError(undefined);
      setHomeless(item);
    }
  };
  const ask = (all: boolean, chosen: DeletedItem[], button: HTMLElement) => {
    next.current = button;
    setAsking({ all, items: chosen });
  };
  const remove = (chosen: DeletedItem[]) => {
    void change(items.indexOf(chosen[0] as DeletedItem), async () => {
      const remaining = await cache.deleteForever(chosen);
      if (remaining)
        toast.error(
          `${count(remaining, "item")} couldn't be deleted. Check your connection and try again.`,
        );
    }).catch((error: unknown) => {
      toast.error(
        statusOf(error) === 403
          ? "You don't have access"
          : "Couldn't delete from Trash. Check your connection and try again.",
      );
    });
  };
  /** Where a task was, or what a project holds. */
  const about = (item: DeletedItem) => {
    if (item.kind === "project")
      return item.tasks ? `Project with ${count(item.tasks, "task")}` : "Project with no tasks";
    const project = home(item);
    if (project) return `Task in ${titleOf(project)}`;
    const name = item.projectTitle ?? "a project";
    if (isArchived(item)) return `Task in ${name}, which is archived`;
    const unread = unreadProject(item);
    if (unread)
      return statusOf(unread.error) === 403
        ? `Task in ${name}. You don't have access.`
        : `Task in ${name}. This project couldn't be read.`;
    return tasks.status === "ready"
      ? `Task in ${name}, which is no longer there`
      : `Task in ${name}`;
  };
  const asked = asking?.items[0];
  return (
    <section className="tsk-content tsk-trash" aria-labelledby="tsk-trash-title">
      <header className="tsk-view-header">
        <div className="tsk-trash-heading">
          <h1 id="tsk-trash-title" ref={heading} tabIndex={-1}>
            Trash
          </h1>
          {some && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy || offline}
              onClick={({ currentTarget }) => ask(true, items, currentTarget)}
            >
              {incomplete ? "Delete listed items" : "Empty trash"}
            </Button>
          )}
        </div>
        <p className="tsk-date-subtitle">
          Tasks and projects you delete stay here for {TRASH_DAYS} days
          {seenBy === "owner" && ", where only you can see them"}.
          {seenBy === "others" &&
            " Other people can see them too, because the folder they are in is shared."}
          {seenBy === "unknown" && " Your pod couldn't confirm that only you can see them."}
        </p>
      </header>
      {offline && (
        <p className="tsk-trash-warning" role="status">
          Reconnect to use Trash.
        </p>
      )}
      {incomplete && (
        <div className="tsk-trash-warning" role="status">
          <p>
            {state.forbidden
              ? "You don't have access to some deleted items."
              : "Some deleted items couldn't be read."}{" "}
            They are still in Trash.
          </p>
          <Button variant="ghost" disabled={busy || offline} onClick={() => void load()}>
            Retry
          </Button>
        </div>
      )}
      {renderAsync({
        // Each task says which project it was in, and goes back there.
        loading: !offline && (state.status === "loading" || tasks.status === "loading") && (
          <LoadingSkeleton preset="list" count={4} label="Loading Trash" />
        ),
        error: !offline && state.status === "error" && (
          <ProjectError error={state.error} retry={() => void load()} />
        ),
        empty: !offline && state.status === "ready" && !some && !state.incomplete && (
          <EmptyState
            headingLevel={2}
            icon={<Trash2 size={24} strokeWidth={1.5} aria-hidden="true" />}
            title="Trash is empty"
            body="A task or project you delete can be restored from here."
          />
        ),
        children: some && (
          <ul ref={list} className="tsk-trash-list" aria-labelledby="tsk-trash-title">
            {items.map((item) => (
              <li key={item.url}>
                <div className="tsk-trash-item">
                  <h2>{item.title}</h2>
                  <p>
                    {about(item)}
                    {item.comments > 0 && ` · ${count(item.comments, "comment")}`}
                  </p>
                  <p className="tsk-trash-deleted">Deleted {formatDay(item.deletedAt)}</p>
                </div>
                <div className="tsk-trash-actions">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy || offline}
                    onClick={({ currentTarget }) => restore(item, currentTarget)}
                  >
                    <RotateCcw size={16} aria-hidden="true" />
                    Restore<span className="sr-only"> {item.title}</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy || offline}
                    onClick={({ currentTarget }) => ask(false, [item], currentTarget)}
                  >
                    Delete forever<span className="sr-only"> {item.title}</span>
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ),
      })}
      {homeless && (
        <ChooseProject
          item={homeless}
          archived={isArchived(homeless)}
          projects={own}
          initial={cache.inboxUrl}
          busy={busy}
          error={chooseError}
          onChoose={(project) => putBack(homeless, project)}
          onCancel={() => setHomeless(undefined)}
        />
      )}
      {asking && asked && (
        <AlertDialog open onOpenChange={(open) => !open && setAsking(undefined)}>
          <AlertDialogContent className="tsk-trash-dialog">
            <AlertDialogHeader>
              <AlertDialogTitle>
                {asking.all
                  ? incomplete
                    ? "Delete listed items?"
                    : "Empty Trash?"
                  : `Delete '${asked.title}' forever?`}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {asking.all
                  ? `${contents(asking.items)} will be deleted forever. `
                  : asked.tasks > 0 && `Its ${count(asked.tasks, "task")} will be deleted too. `}
                This can't be undone.
                {asking.all && incomplete && " Items that couldn't be read will stay in Trash."}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                disabled={offline}
                variant="destructive"
                onClick={() => remove(asking.items)}
              >
                {asking.all
                  ? incomplete
                    ? "Delete listed items"
                    : "Empty trash"
                  : "Delete forever"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </section>
  );
}
