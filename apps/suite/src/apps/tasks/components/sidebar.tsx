// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { visibleSharedItems } from "@jeswr/suite-sdk/shared";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EditableText,
  IconButton,
  Input,
  toast,
} from "@jeswr/suite-ui";
import {
  Archive,
  CalendarDays,
  CalendarRange,
  ChartNoAxesColumn,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Ellipsis,
  Inbox,
  Plus,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, type ReactNode, useId, useRef, useState } from "react";
import { encodeRef } from "@/lib/refs";
import { normalizePathname, useRoutePathname } from "@/lib/route-params";
import { useHiddenSharedItems } from "@/lib/shared/hidden";
import { useNeedsConnection } from "../../../shell/sync/requires-online";
import { dueDate, isOverdue, localDay } from "../lib/format/due";
import { isIssuesProject } from "../lib/issues/model";
import { ModelError } from "../lib/model/errors";
import type { StoredProject } from "../lib/model/store";
import { type ProjectNode, storedProjectDescendants } from "../lib/projects/tree";
import { archivedProjects } from "../lib/views/archived";
import { projectCounts } from "../lib/views/counts";
import { labelColour, projectLabels } from "../lib/views/label-colours";
import { openAddTask } from "../state/add-focus";
import { useNow } from "../state/clock";
import { useTasksPreferences } from "../state/preferences";
import { useTaskData } from "../state/task-data";
import { useTasks, useTasksNow } from "../state/tasks-context";
import { useCalendarExchange } from "./calendar-exchange/calendar-exchange";
import { DeleteCompletedDialog, DeleteCompletedMenuItem } from "./delete-completed";
import "./calendar-exchange/calendar-exchange.css";
import { useDropTarget } from "./dnd/use-task-drag";
import { FiltersSection, NewFilterButton } from "./filters";
import { TasksImportDialog } from "./import/import-dialog";
import { LabelDot } from "./label-chip";
import { LabelColourPicker } from "./label-colour-picker";
import { ProjectColourPicker } from "./project-colour-picker";
import { ProjectDot } from "./project-dot";
import {
  ProjectChildrenChoice,
  ProjectFamilyConfirmationDialog,
  ProjectMoveDialog,
} from "./project-nesting";
import { ShareProject } from "./share-project";

/** A sidebar entry that accepts dropped rows: the task moves to that project (06-tasks §4.4). */
function ProjectDropItem({
  projectUrl,
  className,
  children,
  depth = 1,
  subprojects,
}: {
  projectUrl: string;
  className?: string;
  children: ReactNode;
  depth?: number;
  subprojects?: ReactNode;
}) {
  const id = useId();
  const drop = useDropTarget(`project:${projectUrl}:${id}`, { kind: "project", projectUrl });
  return (
    <li
      ref={subprojects === undefined ? drop.ref : undefined}
      className={subprojects === undefined ? className : "tsk-project-node"}
      data-drop-over={subprojects === undefined ? drop.over || undefined : undefined}
      data-project-depth={depth}
    >
      {subprojects === undefined ? (
        children
      ) : (
        <div ref={drop.ref} className={className} data-drop-over={drop.over || undefined}>
          {children}
        </div>
      )}
      {subprojects}
    </li>
  );
}

/** A change to a task must not draw every project again: there can be dozens, each with menus. */
const ProjectRow = memo(function ProjectRow({
  project,
  shared = false,
  depth = 1,
  childListId,
  collapsed = false,
  children,
}: {
  shared?: boolean;
  project: StoredProject;
  depth?: number;
  /** The list of its sub-projects, where they are shown under it. */
  childListId?: string | undefined;
  collapsed?: boolean;
  children?: ReactNode;
}) {
  const now = useTasksNow();
  const { count, tree } = useTaskData(({ views }) => ({
    count: projectCounts(views, project.url).open,
    tree: now().cache.projectTree,
  }));
  const tasks = now();
  const connection = useNeedsConnection();
  const calendar = useCalendarExchange(project);
  const { preferences, dispatch } = useTasksPreferences();
  const favourite = preferences.favourites.includes(project.url);
  const [colourOpen, setColourOpen] = useState(false);
  const path = useRoutePathname();
  const router = useRouter();
  const [sharing, setSharing] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [moving, setMoving] = useState(false);
  const [childChoice, setChildChoice] = useState<"cascade" | "promote">("promote");
  const [clearCompleted, setClearCompleted] = useState(false);
  const actionsButton = useRef<HTMLButtonElement>(null);
  const renameRoot = useRef<HTMLDivElement>(null);
  const name = project.tracker.title ?? "Untitled";
  const href = `/tasks/p/${encodeRef(project.url)}`;
  const parent = tree.find((node) => node.project.url === project.url)?.parentUrl;
  const siblings = tree.filter((node) => node.parentUrl === parent);
  const first = siblings[0]?.project.url === project.url;
  const last = siblings.at(-1)?.project.url === project.url;
  const descendants = storedProjectDescendants(tree, project.url);
  const hasChildren = descendants.length > 0;
  const canNest = project.etag && tree.find((node) => node.project.url === project.url)?.readable;
  const afterRemoval = (result: boolean | undefined) => {
    if (tasks.groupSession?.active?.() === false) return;
    const removed = [
      project,
      ...(childChoice === "cascade" ? descendants.map((node) => node.project) : []),
    ];
    if (
      result &&
      removed.some((item) => {
        const href = `/tasks/p/${encodeRef(item.url)}`;
        return path === href || path === `${href}/board`;
      })
    )
      router.push("/tasks/inbox");
  };
  return (
    <ProjectDropItem
      projectUrl={project.url}
      className="tsk-project-row"
      depth={depth}
      subprojects={children}
    >
      {childListId && (
        <span className="tsk-project-disclosure">
          <IconButton
            variant="ghost"
            label={`Sub-projects of ${name}`}
            aria-expanded={!collapsed}
            aria-controls={childListId}
            onClick={() => dispatch({ type: "collapseProject", url: project.url })}
          >
            {collapsed ? (
              <ChevronRight className="suite-rtl-mirror" size={14} aria-hidden="true" />
            ) : (
              <ChevronDown size={14} aria-hidden="true" />
            )}
          </IconButton>
        </span>
      )}
      <ProjectDot colour={project.tracker.color} />
      {renaming ? (
        <div className="tsk-inline-edit" ref={renameRoot}>
          <EditableText
            label="Project name"
            value={name}
            validate={(value) => (value.trim() ? undefined : "A name is required")}
            onCommit={(value) => {
              void tasks.renameProject(project, value);
              setRenaming(false);
            }}
          />
          <button type="button" className="tsk-ghost" onClick={() => setRenaming(false)}>
            Done
          </button>
        </div>
      ) : (
        <Link href={href} aria-current={path === href ? "page" : undefined}>
          <span dir="auto">{name}</span>
          {count > 0 && (
            <span
              role="img"
              className="tsk-count"
              aria-label={`${count} open ${count === 1 ? "task" : "tasks"}`}
            >
              {count}
            </span>
          )}
        </Link>
      )}
      <ProjectColourPicker
        colour={project.tracker.color}
        open={colourOpen}
        onOpenChange={setColourOpen}
        onSelect={(colour) => {
          void tasks.cache.setProjectColor(project, colour);
        }}
      >
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              ref={actionsButton}
              className="tsk-project-actions"
              label={`Project actions for ${name}`}
              variant="ghost"
            >
              <Ellipsis size={16} aria-hidden="true" />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {calendar.items}
            <DropdownMenuItem
              disabled={!project.etag}
              onSelect={() => {
                requestAnimationFrame(() => setColourOpen(true));
              }}
            >
              Colour
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!preferences.sharedOwner}
              onSelect={() =>
                dispatch({ type: "favouriteProject", url: project.url, value: !favourite })
              }
            >
              {favourite ? "Remove from favourites" : "Add to favourites"}
            </DropdownMenuItem>
            {shared ? (
              <DropdownMenuItem
                onSelect={() => {
                  tasks.cache.forgetSharedProject(project.url);
                  dispatch({ type: "removeSharedProject", url: project.url });
                  dispatch({ type: "favouriteProject", url: project.url, value: false });
                  if (path === href || path === `${href}/board`) router.push("/tasks/inbox");
                }}
              >
                Remove from Shared with me
              </DropdownMenuItem>
            ) : (
              <>
                <DropdownMenuItem
                  disabled={!project.etag}
                  onSelect={() => {
                    setRenaming(true);
                    requestAnimationFrame(() =>
                      renameRoot.current
                        ?.querySelector<HTMLButtonElement>(".suite-editable")
                        ?.click(),
                    );
                  }}
                >
                  Rename
                </DropdownMenuItem>
                {tasks.sharingAvailable && (
                  <DropdownMenuItem
                    disabled={!project.etag || connection.disabled}
                    title={connection.disabled ? "Sharing needs a connection" : undefined}
                    onSelect={() => setSharing(true)}
                  >
                    Share
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  disabled={first || !project.etag}
                  onSelect={() => {
                    void tasks.moveProject(project, "up");
                  }}
                >
                  Move up
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={last || !project.etag}
                  onSelect={() => {
                    void tasks.moveProject(project, "down");
                  }}
                >
                  Move down
                </DropdownMenuItem>
                <DropdownMenuItem disabled={!canNest} onSelect={() => setMoving(true)}>
                  Move under…
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!canNest || !project.tracker.parent}
                  onSelect={() => {
                    void tasks.cache.setProjectParent(project, undefined);
                  }}
                >
                  Move to top level
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!project.etag}
                  onSelect={() => {
                    if (hasChildren) {
                      setChildChoice("promote");
                      setArchiving(true);
                    } else void tasks.archiveProject(project).then(afterRemoval);
                  }}
                >
                  Archive
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={!project.etag || connection.disabled}
                  title={connection.disabled ? "Deleting a project needs a connection" : undefined}
                  onSelect={() => {
                    setChildChoice("promote");
                    setConfirm(true);
                  }}
                >
                  Delete
                </DropdownMenuItem>
                <DeleteCompletedMenuItem
                  project={project}
                  onSelect={() => setClearCompleted(true)}
                />
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </ProjectColourPicker>
      {sharing && <ShareProject project={project} onClose={() => setSharing(false)} />}
      <DeleteCompletedDialog
        project={project}
        open={clearCompleted}
        onOpenChange={setClearCompleted}
        returnFocus={() => actionsButton.current?.focus()}
      />
      {calendar.dialog}
      {moving && (
        <ProjectMoveDialog
          project={project}
          onClose={() => setMoving(false)}
          returnFocus={() => actionsButton.current?.focus()}
        />
      )}
      <AlertDialog open={archiving} onOpenChange={setArchiving}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            actionsButton.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Archive {name}?</AlertDialogTitle>
            <AlertDialogDescription>
              Choose what to do with its sub-projects.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <p>
            {descendants.length} sub-projects:{" "}
            {descendants.map((node) => node.project.tracker.title ?? "Untitled").join(", ")}
          </p>
          <ProjectChildrenChoice kind="archive" value={childChoice} onChange={setChildChoice} />
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                void tasks.archiveProject(project, childChoice).then(afterRemoval);
              }}
            >
              Archive
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={confirm} onOpenChange={setConfirm}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            actionsButton.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {name}?</AlertDialogTitle>
            <AlertDialogDescription>
              {tasks.cache.isOwnProject(project.url)
                ? "The project and its tasks go to Trash, where you can restore them for 30 days. If a private copy can't be kept, this can't be undone."
                : "This deletes the project and its tasks. This can't be undone."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {hasChildren && (
            <>
              <p>
                {descendants.length} sub-projects:{" "}
                {descendants.map((node) => node.project.tracker.title ?? "Untitled").join(", ")}
              </p>
              <ProjectChildrenChoice kind="delete" value={childChoice} onChange={setChildChoice} />
            </>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={connection.disabled}
              onClick={() => {
                void tasks.deleteProject(project, childChoice).then(afterRemoval);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ProjectDropItem>
  );
});
export function TasksSidebar() {
  const router = useRouter();
  const tasks = useTasks();
  const { preferences, dispatch } = useTasksPreferences();
  const path = useRoutePathname();
  const [creating, setCreating] = useState(false);
  /** The page of the last project made here. */
  const madeHere = useRef<string | undefined>(undefined);
  const [clearShared, setClearShared] = useState<StoredProject>();
  const sharedActionButtons = useRef(new Map<string, HTMLButtonElement>());
  const [name, setName] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const childListPrefix = useId();
  const open = tasks.views.filter((task) => task.state === "open");
  const now = useNow();
  const dueToday = open.filter((task) => {
    const due = dueDate(task);
    return due && localDay(due) <= localDay(now);
  });
  const overdue = dueToday.some((task) => isOverdue(task, now));
  const inboxCount = open.filter((task) => task.projectUrl === tasks.inboxUrl).length;
  const labels = projectLabels(tasks.projects);
  const { hidden } = useHiddenSharedItems(preferences.sharedOwner ?? "");
  const shared = visibleSharedItems(preferences.sharedProjects, hidden).filter(
    (project) =>
      !tasks.cache.isOwnProject(project.url) &&
      !tasks.projects.some((loaded) => loaded.url === project.url && isIssuesProject(loaded)),
  );
  const sharedUrls = new Set(preferences.sharedProjects.map((project) => project.url));
  const isShared = (url: string) => sharedUrls.has(url) || !tasks.cache.isOwnProject(url);
  const projects = tasks.projects.filter(
    (project) =>
      project.url !== tasks.inboxUrl && !isShared(project.url) && !isIssuesProject(project),
  );
  const tree = tasks.cache.projectTree;
  const projectRows = (nodes: ProjectNode[], parentUrl?: string): ReactNode =>
    nodes
      .filter((node) =>
        parentUrl === undefined
          ? !nodes.some((parent) => parent.project.url === node.parentUrl)
          : node.parentUrl === parentUrl,
      )
      .map(({ project, depth }) => {
        const hasChildren = nodes.some((node) => node.parentUrl === project.url);
        const childListId = `${childListPrefix}-${encodeRef(project.url)}`;
        return (
          <ProjectRow
            key={project.url}
            project={project}
            shared={sharedUrls.has(project.url)}
            depth={depth}
            childListId={hasChildren ? childListId : undefined}
            collapsed={preferences.collapsedProjects.includes(project.url)}
          >
            {hasChildren && (
              <ul
                id={childListId}
                className="tsk-nav-list tsk-project-children"
                hidden={preferences.collapsedProjects.includes(project.url)}
              >
                {!preferences.collapsedProjects.includes(project.url) &&
                  projectRows(nodes, project.url)}
              </ul>
            )}
          </ProjectRow>
        );
      });
  // Refresh retains cached shared trackers on errors; confirmed deletions aren't favourites.
  // A Shared hide applies to shared projects only, never to the user's own projects.
  const favourites = visibleSharedItems(
    tasks.projects,
    hidden.filter((item) => !tasks.cache.isOwnProject(item.url)),
  ).filter((project) => {
    const error = tasks.tasks[project.url]?.error;
    return (
      preferences.favourites.includes(project.url) &&
      !isIssuesProject(project) &&
      !project.tracker.archivedAt &&
      !(error instanceof ModelError && error.url === project.url && error.category === "not-found")
    );
  });
  const link = (
    href: string,
    title: string,
    icon: ReactNode,
    count?: number,
    destructive = false,
    projectUrl?: string,
  ) => {
    const content = (
      <Link href={href} aria-current={path === href ? "page" : undefined}>
        {icon}
        <span>{title}</span>
        {Boolean(count) && (
          <span
            role="img"
            className="tsk-count"
            data-destructive={destructive || undefined}
            aria-label={`${count} open ${count === 1 ? "task" : "tasks"}`}
          >
            {count}
          </span>
        )}
      </Link>
    );
    return projectUrl ? (
      <ProjectDropItem key={href} projectUrl={projectUrl}>
        {content}
      </ProjectDropItem>
    ) : (
      <li key={href}>{content}</li>
    );
  };
  return (
    <nav className="tsk-sidebar" aria-label="Tasks">
      {/* On phones the shell closes its drawer when a form in it is submitted. */}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          requestAnimationFrame(() => {
            openAddTask();
          });
        }}
      >
        <Button type="submit" className="tsk-primary-add">
          <Plus size={18} aria-hidden="true" />
          New task
        </Button>
      </form>
      <h2 className="tsk-nav-heading">Views</h2>
      <ul className="tsk-nav-list">
        {link(
          "/tasks/inbox",
          "Inbox",
          <Inbox size={18} aria-hidden="true" />,
          inboxCount,
          false,
          tasks.inboxUrl,
        )}
        {link(
          "/tasks/today",
          "Today",
          <CalendarDays size={18} aria-hidden="true" />,
          dueToday.length,
          overdue,
        )}
        {link("/tasks/upcoming", "Upcoming", <CalendarRange size={18} aria-hidden="true" />)}
        {link("/tasks/completed", "Completed", <Check size={18} aria-hidden="true" />)}
        {link(
          "/tasks/productivity",
          "Productivity",
          <ChartNoAxesColumn size={18} aria-hidden="true" />,
        )}
      </ul>
      {tasks.projects.some(isIssuesProject) && (
        <section aria-label="Team">
          <h2 className="tsk-nav-heading">
            <Link href="/tasks/issues">Team</Link>
          </h2>
          <ul className="tsk-nav-list">
            {tasks.projects.filter(isIssuesProject).map((project) => {
              const href = `/tasks/issues/${encodeRef(project.url)}`;
              return (
                <li key={project.url}>
                  <Link href={href} aria-current={path === href ? "page" : undefined}>
                    <CircleDot size={18} aria-hidden="true" />
                    <span>{project.tracker.title ?? "Issues"}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {labels.size > 0 && (
        <>
          <button
            type="button"
            className="tsk-nav-heading tsk-disclosure"
            aria-expanded={preferences.sidebar.labelsOpen}
            onClick={() => dispatch({ type: "sidebar", group: "labelsOpen" })}
          >
            {preferences.sidebar.labelsOpen ? (
              <ChevronDown size={14} aria-hidden="true" />
            ) : (
              <ChevronRight className="suite-rtl-mirror" size={14} aria-hidden="true" />
            )}
            Labels
          </button>
          {preferences.sidebar.labelsOpen && (
            <ul className="tsk-nav-list">
              {[...labels]
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([name, categories]) => {
                  const href = `/tasks/l/${encodeURIComponent(name)}`;
                  const count = open.filter((task) =>
                    task.labelIds.some((id) => categories.some((category) => category.id === id)),
                  ).length;
                  return (
                    <li key={name} className="tsk-project-row">
                      <Link href={href} aria-current={path === href ? "page" : undefined}>
                        <LabelDot colour={labelColour(name, tasks.projects)} />
                        <span dir="auto">@{categories[0]?.name}</span>
                        {count > 0 && (
                          <span
                            role="img"
                            className="tsk-count"
                            aria-label={`${count} open ${count === 1 ? "task" : "tasks"}`}
                          >
                            {count}
                          </span>
                        )}
                      </Link>
                      <LabelColourPicker name={categories[0]?.name ?? name} menu />
                    </li>
                  );
                })}
            </ul>
          )}
        </>
      )}
      <FiltersSection />
      {favourites.length > 0 && (
        <section aria-label="Favourites">
          <h2 className="tsk-nav-heading">Favourites</h2>
          <ul className="tsk-nav-list tsk-projects">
            {favourites.map((project) => (
              <ProjectRow key={project.url} project={project} shared={isShared(project.url)} />
            ))}
          </ul>
        </section>
      )}
      <button
        type="button"
        className="tsk-nav-heading tsk-disclosure"
        aria-expanded={preferences.sidebar.projectsOpen}
        onClick={() => dispatch({ type: "sidebar", group: "projectsOpen" })}
      >
        {preferences.sidebar.projectsOpen ? (
          <ChevronDown size={14} aria-hidden="true" />
        ) : (
          <ChevronRight className="suite-rtl-mirror" size={14} aria-hidden="true" />
        )}
        Projects
      </button>
      {preferences.sidebar.projectsOpen && (
        <ul className="tsk-nav-list tsk-projects">
          {projectRows(
            tree.filter((node) => projects.some((project) => project.url === node.project.url)),
          )}
        </ul>
      )}
      {shared.length > 0 && (
        <>
          <h2 className="tsk-nav-heading">Shared with me</h2>
          <ul className="tsk-nav-list">
            {projectRows(tree.filter((node) => sharedUrls.has(node.project.url)))}
            {shared
              .filter((project) => !tasks.projects.some((loaded) => loaded.url === project.url))
              .map((project) => {
                const href = `/tasks/p/${encodeRef(project.url)}`;
                const loaded = tasks.projects.find((loaded) => loaded.url === project.url);
                const title = project.title;
                return (
                  <li key={project.url} className="tsk-project-row">
                    <ProjectDot colour={undefined} />
                    <Link href={href} aria-current={path === href ? "page" : undefined}>
                      {title}
                    </Link>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <IconButton
                          ref={(button) => {
                            if (button) sharedActionButtons.current.set(project.url, button);
                            else sharedActionButtons.current.delete(project.url);
                          }}
                          className="tsk-project-actions"
                          label={`Project actions for ${title}`}
                          variant="ghost"
                        >
                          <Ellipsis size={16} aria-hidden="true" />
                        </IconButton>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent>
                        {loaded && (
                          <DeleteCompletedMenuItem
                            project={loaded}
                            onSelect={() => setClearShared(loaded)}
                          />
                        )}
                        <DropdownMenuItem
                          onSelect={() => {
                            tasks.cache.forgetSharedProject(project.url);
                            dispatch({ type: "removeSharedProject", url: project.url });
                            if (path === href || path === `${href}/board`)
                              router.push("/tasks/inbox");
                          }}
                        >
                          Remove from Shared with me
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </li>
                );
              })}
          </ul>
        </>
      )}
      {clearShared && (
        <DeleteCompletedDialog
          project={clearShared}
          open
          onOpenChange={(open) => !open && setClearShared(undefined)}
          returnFocus={() => sharedActionButtons.current.get(clearShared.url)?.focus()}
        />
      )}
      <ProjectFamilyConfirmationDialog />
      <div className="tsk-sidebar-footer">
        <NewFilterButton />
        <TasksImportDialog />
        {archivedProjects(tasks.archived ?? []).length > 0 && (
          <Link
            className="tsk-ghost"
            href="/tasks/archived"
            aria-current={path === "/tasks/archived" ? "page" : undefined}
          >
            <Archive size={16} aria-hidden="true" />
            Archived projects
          </Link>
        )}
        <Link
          className="tsk-ghost"
          href="/tasks/trash"
          aria-current={path === "/tasks/trash" ? "page" : undefined}
        >
          <Trash2 size={16} aria-hidden="true" />
          Trash
        </Link>
        {creating ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!name.trim()) return;
              const title = name.trim();
              setCreating(false);
              setName("");
              const from = normalizePathname(location.pathname);
              void tasks.createProject(title).then((project) => {
                if (!project) return;
                const href = `/tasks/p/${encodeRef(project.url)}`;
                const here = normalizePathname(location.pathname);
                // Saving took a moment. Whoever has gone elsewhere or is typing a task stays there.
                // Of several made in a row, the last one is shown.
                if (
                  [from, madeHere.current].includes(here) &&
                  !document.activeElement?.closest(".tsk-composer")
                ) {
                  madeHere.current = href;
                  router.push(href);
                } else if (!here.includes(encodeRef(project.url)))
                  toast.success(`Created '${title}'`, {
                    action: { label: "Open", onClick: () => router.push(href) },
                  });
              });
            }}
          >
            <Input
              dir="auto"
              ref={field}
              aria-label="New project name"
              placeholder="Project name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setCreating(false);
                  setName("");
                }
              }}
            />
          </form>
        ) : (
          <button
            type="button"
            className="tsk-ghost"
            onClick={() => {
              setCreating(true);
              requestAnimationFrame(() => field.current?.focus());
            }}
          >
            <Plus size={16} aria-hidden="true" />
            New project
          </button>
        )}
      </div>
    </nav>
  );
}
