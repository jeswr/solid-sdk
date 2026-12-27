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
import { useCallback, useEffect, useId, useRef, useState } from "react";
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
function canPurge(item: DeletedItem) {
  return (
    item.phase !== "deleting" &&
    item.phase !== "restoring" &&
    !(item.phase === "interrupted" && item.kind === "project")
  );
}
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
  const project = projects.find(({ url }) => url === (item.destination ?? chosen));
  const available = item.destination ? !!project : projects.length > 0;
  const reason = `The project it was in is ${archived ? "archived" : "no longer there"}.`;
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onCancel()}>
      <DialogContent className="tsk-trash-dialog">
        <DialogHeader>
          <DialogTitle>Restore '{item.title}'</DialogTitle>
          <DialogDescription>
            {item.destination
              ? project
                ? `Finish restoring this task in ${titleOf(project)}. Everyone who can see this project will see the task.`
                : "The project you chose is unavailable. Check your projects before trying again."
              : `${reason} ${
                  available
                    ? "Everyone who can see the project you choose will see the task."
                    : "Create a project first, then restore it."
                }`}
          </DialogDescription>
        </DialogHeader>
        {available && (
          <label className="tsk-project-parent">
            Project
            <select
              disabled={busy || !!item.destination}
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
  const { cache, groupSession } = tasks;
  const active = useCallback(() => groupSession?.active?.() !== false, [groupSession]);
  const { disabled: offline } = useNeedsConnection();
  const router = useRouter();
  const [state, setState] = useState<State>({ status: "loading" });
  const lastRead = useRef<State>(state);
  const changing = useRef(false);
  const id = useId();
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
      if (turn === latest.current && active()) {
        lastRead.current = found;
        setState(found);
      }
    };
    reading.current = read();
    return reading.current;
  }, [cache, active]);
  useEffect(
    () => () => {
      latest.current += 1;
      reading.current = undefined;
    },
    [],
  );
  // Ordinary edits do not change Trash. Deletions and outbox deliveries
  // explicitly notify the open view when its contents can have changed.
  useEffect(() => {
    if (offline || !active()) return;
    void load();
    return cache.subscribeTrash(() => {
      // A change started here already refreshes the list once it settles.
      if (!changing.current && active()) void load();
    });
  }, [cache, load, offline, active]);
  const items = state.status === "ready" ? state.items : NONE;
  const some = items.length > 0;
  const removable = items.filter(canPurge);
  const someHeld = removable.length !== items.length;
  const incomplete = state.status === "ready" && state.incomplete;
  useEffect(() => {
    // An empty Trash may have no folder yet, and there is nothing in it to see.
    setSeenBy(undefined);
    if (!items.length || offline) return;
    let current = true;
    void cache.trashAudience().then(
      (found) => current && active() && setSeenBy(found),
      () => current && active() && setSeenBy("unknown"),
    );
    return () => {
      current = false;
    };
  }, [items, cache, offline, active]);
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
    const rows = Array.from(list.current?.children ?? []);
    const start = Math.max(0, to);
    for (const row of [...rows.slice(start), ...rows.slice(0, start).reverse()]) {
      const button = row.querySelector<HTMLButtonElement>("button:enabled");
      if (button) return button.focus();
    }
    heading.current?.focus();
  }, [busy, asking, homeless]);

  /** Runs one change with everything else held back, then shows what is left. */
  async function change(index: number, run: () => Promise<void>) {
    if (!active()) return;
    changing.current = true;
    setBusy(true);
    try {
      await run();
    } finally {
      changing.current = false;
      // Another reading may have started since, and only the last one is shown.
      if (active()) {
        let last = load();
        await last;
        while (reading.current && reading.current !== last) {
          last = reading.current;
          await last;
        }
        if (active()) {
          next.current = index;
          setBusy(false);
        }
      }
    }
  }
  const putBack = (item: DeletedItem, target?: StoredProject) => {
    setChooseError(undefined);
    void change(
      items.findIndex((row) => row.url === item.url),
      async () => {
        const project = await cache.restoreFromTrash(item, target);
        if (!active()) return;
        setHomeless(undefined);
        const view = {
          action: {
            label: "View",
            onClick: () => {
              if (!active()) return;
              router.push(
                project.url === cache.inboxUrl
                  ? "/tasks/inbox"
                  : `/tasks/p/${encodeRef(project.url)}`,
              );
            },
          },
        };
        if (item.kind === "task")
          toast.success(`Restored '${item.title}' to ${titleOf(project)}`, view);
        else
          toast.success(`Restored '${item.title}'`, {
            ...view,
            description:
              (project.keptNewerComments ? "We kept the newer comments. " : "") +
              "Only you can see it now. Share it again if others should.",
          });
      },
    ).catch((error: unknown) => {
      if (!active()) return;
      // A reply can be lost after the task was created. Keep the chosen project so that
      // pressing Restore again retries those same task and comment addresses.
      const fresh = lastRead.current;
      const left = fresh.status === "ready" && fresh.items.find((row) => row.url === item.url);
      // The final DELETE and the check that follows it can both lose their replies.
      // Only promise another attempt when this copy is still listed.
      const message =
        left || copyGone(item, error)
          ? restoreFailure(item, error)
          : statusOf(error) === 403
            ? "You don't have access"
            : `Couldn't confirm the restore. Check the project for '${item.title}' before trying again.`;
      if (target && left && !copyGone(item, error)) {
        setHomeless(left);
        setChooseError(message);
        return;
      }
      setHomeless(undefined);
      toast.error(message);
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
    if (item.destination && item.destination !== item.projectUrl) {
      next.current = button;
      setChooseError(undefined);
      setHomeless(item);
    } else if (home(item)) putBack(item);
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
    void change(
      items.findIndex((row) => row.url === chosen[0]?.url),
      async () => {
        const remaining = await cache.deleteForever(chosen);
        if (remaining && active())
          toast.error(
            `${count(remaining, "item")} couldn't be deleted. Check your connection and try again.`,
          );
      },
    ).catch((error: unknown) => {
      if (!active()) return;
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
          {removable.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              disabled={busy || offline}
              onClick={({ currentTarget }) => ask(true, removable, currentTarget)}
            >
              {someHeld
                ? "Delete available items"
                : incomplete
                  ? "Delete listed items"
                  : "Empty trash"}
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
            {items.map((item, index) => (
              <li key={item.url}>
                <div className="tsk-trash-item">
                  <h2 dir="auto">{item.title}</h2>
                  <p id={`${id}-about-${index}`}>
                    {about(item)}
                    {item.comments > 0 && ` · ${count(item.comments, "comment")}`}
                  </p>
                  <p id={`${id}-date-${index}`} className="tsk-trash-deleted">
                    {item.phase === "deleting"
                      ? "Moving to Trash…"
                      : item.phase === "interrupted"
                        ? "Deletion stopped"
                        : `Deleted ${formatDay(item.deletedAt)}`}
                  </p>
                  {item.phase === "restoring" && <p>Choose Restore to finish.</p>}
                  {item.phase === "interrupted" && item.kind === "project" && (
                    <p>Restore to bring back the missing tasks.</p>
                  )}
                </div>
                <div className="tsk-trash-actions">
                  <Button
                    variant="outline"
                    size="sm"
                    aria-describedby={`${id}-about-${index} ${id}-date-${index}`}
                    disabled={
                      busy || offline || item.phase === "deleting" || item.phase === "purging"
                    }
                    onClick={({ currentTarget }) => restore(item, currentTarget)}
                  >
                    <RotateCcw size={16} aria-hidden="true" />
                    Restore<span className="sr-only"> {item.title}</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-describedby={`${id}-about-${index} ${id}-date-${index}`}
                    disabled={busy || offline || !canPurge(item)}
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
          initial={homeless.destination ?? cache.inboxUrl}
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
                  ? someHeld
                    ? "Delete available items?"
                    : incomplete
                      ? "Delete listed items?"
                      : "Empty Trash?"
                  : `Delete '${asked.title}' forever?`}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {!asking.all && `${about(asked)}. Deleted ${formatDay(asked.deletedAt)}. `}
                {asking.all
                  ? `${contents(asking.items)} will be deleted forever. `
                  : asked.tasks > 0 && `Its ${count(asked.tasks, "task")} will be deleted too. `}
                This can't be undone.
                {asking.all && someHeld && " Unfinished items will stay in Trash."}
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
                  ? someHeld
                    ? "Delete available items"
                    : incomplete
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
