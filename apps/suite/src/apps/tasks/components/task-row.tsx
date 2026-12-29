// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  EditableText,
  IconButton,
} from "@jeswr/suite-ui";
import {
  Bell,
  CalendarDays,
  Check,
  Ellipsis,
  GripVertical,
  Paperclip,
  Pencil,
  Repeat2,
} from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { encodeRef } from "@/lib/refs";
import type { DropContainer } from "../lib/dnd/types";
import { formatDue, isOverdue } from "../lib/format/due";
import { formatTime } from "../lib/format/locale";
import { rowName } from "../lib/format/row-name";
import { attachmentCount } from "../lib/views/attachments";
import { addDays, localDayKey } from "../lib/views/days";
import { firstLine } from "../lib/views/first-line";
import { labelColour } from "../lib/views/label-colours";
import { storedTask } from "../lib/views/lookup";
import type { Row } from "../lib/views/project-groups";
import { planTreeMove, taskLevel, taskProgress } from "../lib/views/tree";
import type { TaskView } from "../lib/views/types";
import { priorityValue } from "../lib/views/types";
import { completeTask, deleteTask, skipTask } from "../state/actions";
import { openAddTask } from "../state/add-focus";
import {
  completeTasks,
  deleteTasks,
  editableViews,
  prioritizeTasks,
  rescheduleMany,
} from "../state/bulk-actions";
import { useNow } from "../state/clock";
import { useListFocusNow } from "../state/list-focus";
import { type MoveSubmenu, openMoveSubmenu } from "../state/menu-shortcut";
import { useTaskSync } from "../state/offline-session";
import { useTasksShortcuts } from "../state/shortcuts";
import { useTaskData } from "../state/task-data";
import { useTasksNow } from "../state/tasks-context";
import { changeTaskDepth } from "../state/tree-actions";
import { clearTaskDue, reopenTask, rescheduleTasks, setTaskDue } from "../state/view-actions";
import { AssigneeAvatar } from "./assignee-avatar";
import { useTaskDrag } from "./dnd/use-task-drag";
import { useIssueAccess } from "./issues/use-issue-access";
import { LabelChip } from "./label-chip";
import { MoveMenuItems, moveDown, moveUp, useTaskMoves } from "./move-menu";
import { ProjectDot } from "./project-dot";
import { RowMenuItems } from "./row-menu-items";
import { RowProperties } from "./row-properties";
import { TaskCheck, useCompleting } from "./task-check";
import { DueText, PriorityTag } from "./task-signs";
import { TaskProgress, TreeToggle } from "./tree-controls";
import { useRowSwipe } from "./use-row-swipe";
import { ReschedulePopover } from "./views/reschedule-popover";
import "./views/views.css";
import "./selection.css";
import { pushTask } from "../lib/route/replace-query";
import { TaskLink } from "./task-link";
export interface TaskRowProps {
  row: Row;
  tree?:
    | {
        expanded: boolean;
        hasChildren: boolean;
        setExpanded: (id: string, expanded: boolean) => void;
      }
    | undefined;
  showProject?: boolean | undefined;
  tabIndex: number;
  selected?: boolean | undefined;
  /** Whether any task of the list is selected. */
  selecting?: boolean | undefined;
  onFocus: () => void;
  onMove: (direction: -1 | 1) => void;
  /** Where the row renders, for drag and drop; omitted rows cannot be dragged. */
  container?: DropContainer | undefined;
}
export function TaskRow({
  row: { task, depth, orphanParentTitle },
  showProject,
  tabIndex,
  onFocus,
  onMove,
  container,
  tree,
  selected = false,
  selecting = false,
}: TaskRowProps) {
  const now = useTasksNow();
  const completing = useCompleting(task);
  const pathname = usePathname();
  const params = useSearchParams();
  const [menuOpen, setMenuOpen] = useState(false);
  const editFromMenu = useRef(false);
  const submenu = useRef<MoveSubmenu | undefined>(undefined);
  useEffect(() => {
    const which = submenu.current;
    submenu.current = undefined;
    if (!menuOpen || !which) return;
    // The menu focuses its first item once mounted; open the submenu after that.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => openMoveSubmenu(which));
    });
    return () => cancelAnimationFrame(frame);
  }, [menuOpen]);
  const [confirmForever, setConfirmForever] = useState(false);
  const [editing, setEditing] = useState(false);
  const [panel, setPanel] = useState<"labels" | "repeat">();
  const rowElement = useRef<HTMLTableRowElement>(null);
  const titleWasFocused = useRef(false);
  const listFocus = useListFocusNow();
  const focusRow = () => requestAnimationFrame(() => rowElement.current?.focus());
  useLayoutEffect(() => {
    if (editing) rowElement.current?.querySelector<HTMLButtonElement>(".suite-editable")?.click();
  }, [editing]);
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  /** The selected tasks, while their date is being chosen from this row. */
  const [scheduling, setScheduling] = useState<readonly TaskView[]>();
  const [slow, setSlow] = useState(false);
  const { saving, project, stored, completed, total, level } = useTaskData((tasks) => {
    const { completed, total } = taskProgress(tasks.views, task.id);
    return {
      saving: tasks.saving.includes(task.url),
      project: tasks.projects.find((project) => project.url === task.projectUrl),
      stored: storedTask(tasks.tasks[task.projectUrl]?.items, task.url),
      completed,
      total,
      level: tree ? taskLevel(task, tasks.views) : undefined,
    };
  });
  useEffect(() => {
    setSlow(false);
    if (!saving) return;
    const timer = setTimeout(() => setSlow(true), 600);
    return () => clearTimeout(timer);
  }, [saving]);
  const query = new URLSearchParams(params.toString());
  query.set("task", encodeRef(task.url));
  const href = `${pathname}?${query}`;
  const labels = task.labelIds.length
    ? (project?.tracker.labels.filter((label) => task.labelIds.includes(label.id)) ?? [])
    : [];
  const labelColours = useTaskData(({ projects }) =>
    labels.map((label) => labelColour(label.name, projects)),
  );
  const { issue, readOnly } = useIssueAccess(task);
  const sync = useTaskSync(task.url);
  const pending = readOnly || !stored?.etag;
  const clock = useNow();
  const overdue = isOverdue(task, clock) && task.state === "open";
  const moves = useTaskMoves(task);
  const toggleSelected = () => {
    const focus = listFocus();
    if (!focus) return;
    focus.toggleSelection(task.url);
    focus.announce(
      focus.selection.has(task.url) ? `Deselected '${task.title}'` : `Selected '${task.title}'`,
    );
  };
  /** A long-press selects; the click its release may fire must not open the task. */
  const longPressed = useRef(0);
  const drag = useTaskDrag(task, container, {
    disabled: pending || completing || editing || moves.grouped,
    // A sorted list has no manual order: its rows accept only section moves, never nesting.
    allowChild: container?.kind === "section" && moves.manual,
    onLongPress: () => {
      if (!listFocus()) return;
      longPressed.current = Date.now();
      toggleSelected();
    },
  });
  const { ref: dragRef } = drag;
  const rowRef = useCallback(
    (node: HTMLTableRowElement | null) => {
      rowElement.current = node;
      dragRef(node);
    },
    [dragRef],
  );
  const swipe = useRowSwipe(
    rowElement,
    pending || completing || editing || selecting || task.state === "closed"
      ? undefined
      : (action) => {
          if (action === "complete") void completeTask(task, now(), { animate: true });
          else setRescheduleOpen(true);
        },
  );
  const attachments = attachmentCount(stored);
  const note = firstLine(task.description);
  const hasMeta = Boolean(
    sync ||
      task.due ||
      task.allDay ||
      task.recurring ||
      task.hasReminders ||
      attachments ||
      total ||
      orphanParentTitle ||
      labels.length ||
      (showProject && task.projectTitle) ||
      task.completedAt ||
      task.derivedFrom ||
      task.assignee ||
      task.priority < 4,
  );
  const selectedTasks = () => {
    const focus = listFocus();
    const tasks = now();
    if (!focus?.selection.size) return [];
    const selected = focus?.selectedUrls();
    return tasks.views.filter(
      (view) =>
        selected?.has(view.url) &&
        view.state === "open" &&
        tasks.tasks[view.projectUrl]?.items.some((item) => item.url === view.url && item.etag),
    );
  };
  const onKeyDown = useTasksShortcuts((command) => {
    const focus = listFocus();
    const tasks = now();
    if (command.type === "focus") return onMove(command.direction);
    if (command.type === "open") return pushTask(href);
    if (command.type === "clear") return focus?.clearSelection();
    if (command.type === "selectAll") return focus?.selectAll();
    if (command.type === "extend") return focus?.extendSelection(task.url, command.direction);
    if (command.type === "select") return toggleSelected();
    if (command.type === "menu") return setMenuOpen(true);
    // `a` adds to the focused row's section; views without ghost rows open quick add.
    if (command.type === "add") return openAddTask(task.sectionId ?? "");
    if (command.type === "section" || command.type === "project") {
      submenu.current = command.type;
      return setMenuOpen(true);
    }
    if (command.type === "nest") {
      if (depthPlan(command.outdent)) return changeDepth(command.outdent);
      return focus?.announce(
        command.outdent
          ? `'${task.title}' is not a sub-task that can move out`
          : `'${task.title}' has no task above it to go under`,
      );
    }
    if (pending) return;
    if (command.type === "complete") {
      const selected = editableViews(selectedTasks(), tasks);
      focus?.clearSelection();
      if (selected.length) void completeTasks(selected, tasks);
      else if (!editableViews([task], tasks).length) return;
      else if (task.state === "closed") void reopenTask(task, tasks);
      else void completeTask(task, tasks, { animate: true });
    }
    if (command.type === "edit") return setEditing(true);
    // With tasks selected, a key changes all of them, as the toolbar above the list does.
    const chosen = editableViews(selectedTasks(), tasks);
    if (chosen.length) {
      if (command.type === "due") {
        setScheduling(chosen);
        return setRescheduleOpen(true);
      }
      const change =
        command.type === "delete"
          ? () => deleteTasks(chosen, tasks)
          : command.type === "reschedule"
            ? () => void rescheduleMany(chosen, localDayKey(addDays(clock, command.days)), tasks)
            : command.type === "priority"
              ? () => void prioritizeTasks(chosen, command.level, tasks)
              : undefined;
      if (change) {
        focus?.clearSelection();
        return change();
      }
    }
    if (command.type === "delete") void deleteTask(task, tasks);
    if (command.type === "due") setRescheduleOpen(true);
    if (command.type === "labels") setPanel("labels");
    if (command.type === "repeat") setPanel("repeat");
    if (command.type === "reschedule")
      void rescheduleTasks([task], localDayKey(addDays(clock, command.days)), tasks);
    if (command.type === "priority") {
      const stored = storedTask(tasks.tasks[task.projectUrl]?.items, task.url);
      if (stored)
        void tasks.updateTask(stored, (task) => {
          task.priority = priorityValue(command.level);
        });
      focus?.announce(`Priority P${command.level}`);
    }
    if (command.type === "reorder") void moves.run(command.direction === -1 ? moveUp : moveDown);
  });
  const depthPlan = (outdent: boolean) =>
    tree && !issue && moves.manual && !pending && !completing
      ? planTreeMove(now().views, task, outdent)
      : undefined;
  const changeDepth = (outdent: boolean) => {
    const plan = depthPlan(outdent);
    if (plan?.parentId) tree?.setExpanded(plan.parentId, true);
    void changeTaskDepth(now().cache, task, outdent, (message) => listFocus()?.announce(message));
  };
  return (
    <tr
      className="tsk-row"
      data-tsk-row={task.url}
      data-task-url={task.url}
      data-depth={depth}
      style={{ "--tsk-depth": depth } as CSSProperties}
      aria-label={rowName(task, clock)}
      aria-level={level}
      aria-expanded={tree?.hasChildren ? tree.expanded : undefined}
      data-selecting={selecting || undefined}
      data-dragging={drag.dragging || undefined}
      data-drop={drag.hint}
      data-closed={task.state === "closed" || completing || undefined}
      data-completing={completing || undefined}
      tabIndex={tabIndex}
      onFocus={(event) => {
        if ((event.target as HTMLElement).tagName === "TD") event.currentTarget.focus();
        onFocus();
      }}
      aria-selected={selected}
      ref={rowRef}
      onKeyDown={(event) => {
        // Tab only ever moves on: it used to nest the task, for anyone passing through the list.
        if (
          tree &&
          event.target === event.currentTarget &&
          !event.nativeEvent.isComposing &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey
        ) {
          if (event.key === "ArrowRight" && tree.hasChildren) {
            event.preventDefault();
            if (tree.expanded) onMove(1);
            else tree.setExpanded(task.id, true);
            return;
          }
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            if (tree.hasChildren && tree.expanded) tree.setExpanded(task.id, false);
            else if (task.parentId)
              document
                .querySelector<HTMLElement>(
                  `[data-tsk-row="${CSS.escape(now().views.find((parent) => parent.id === task.parentId)?.url ?? "")}"]`,
                )
                ?.focus();
            return;
          }
        }
        onKeyDown(event);
      }}
      onClickCapture={(event) => {
        if (Date.now() - longPressed.current > 700) return;
        longPressed.current = 0;
        event.preventDefault();
        event.stopPropagation();
      }}
      {...drag.touch}
      onTouchStart={(event) => {
        drag.touch?.onTouchStart?.(event);
        swipe.start(event);
      }}
      onTouchMove={(event) => {
        if (drag.touch && "onTouchMove" in drag.touch) drag.touch.onTouchMove(event);
        swipe.move(event);
      }}
      onTouchEnd={(event) => {
        if (drag.touch && "onTouchEnd" in drag.touch) drag.touch.onTouchEnd();
        swipe.end(event);
      }}
      onTouchCancel={() => {
        if (drag.touch && "onTouchCancel" in drag.touch) drag.touch.onTouchCancel();
        swipe.cancel();
      }}
    >
      <td className="tsk-drag-cell">
        {drag.handle && (
          <button
            type="button"
            className="tsk-drag-handle"
            {...drag.handle}
            tabIndex={tabIndex}
            aria-label={`Move '${task.title}'`}
          >
            <GripVertical size={16} aria-hidden="true" />
          </button>
        )}
      </td>
      <td className="tsk-select-cell">
        <button
          type="button"
          className="tsk-select"
          tabIndex={-1}
          aria-pressed={selected}
          aria-label={`Select '${task.title}'`}
          onClick={(event) => {
            const focus = listFocus();
            if (event.shiftKey) focus?.selectRange(task.url, task.url);
            else focus?.toggleSelection(task.url);
          }}
        />
      </td>
      <td className="tsk-completion-cell">
        {tree?.hasChildren && (
          <TreeToggle
            title={task.title}
            expanded={tree.expanded}
            tabIndex={tabIndex}
            onToggle={() => tree.setExpanded(task.id, !tree.expanded)}
          />
        )}
        <TaskCheck task={task} pending={pending} completing={completing} />
      </td>
      <td className="tsk-row-body">
        <span className="tsk-swipe-hint" aria-hidden="true">
          <Check size={20} />
          <CalendarDays size={20} />
        </span>
        {editing ? (
          <div
            className="tsk-inline-title"
            onKeyDownCapture={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setEditing(false);
                focusRow();
              }
            }}
          >
            <EditableText
              label="Task title"
              value={task.title}
              validate={(value) => (value.trim() ? undefined : "A title is required")}
              onCommit={(value) => {
                const tasks = now();
                const stored = storedTask(tasks.tasks[task.projectUrl]?.items, task.url);
                if (stored)
                  void tasks.updateTask(stored, (task) => {
                    task.title = value.trim();
                  });
                setEditing(false);
                focusRow();
              }}
            />
          </div>
        ) : (
          <TaskLink
            dir="auto"
            className="tsk-task-title"
            tabIndex={-1}
            href={href}
            onPointerDown={(event) => {
              // A tap always opens: closing the details leaves the row focused, which a phone
              // does not show, so renaming on the next tap would come as a surprise.
              titleWasFocused.current =
                event.pointerType !== "touch" && document.activeElement === rowElement.current;
            }}
            onClick={(event) => {
              if (
                !pending &&
                !event.metaKey &&
                !event.ctrlKey &&
                !event.shiftKey &&
                !event.altKey &&
                titleWasFocused.current
              ) {
                event.preventDefault();
                setEditing(true);
              }
              titleWasFocused.current = false;
            }}
          >
            {task.title}
          </TaskLink>
        )}
        {note && <p className="tsk-row-note">{note}</p>}
        {hasMeta && (
          <div className="tsk-meta">
            {sync && <span role="status">{sync}</span>}
            {(task.due || task.allDay) && (
              <button
                type="button"
                className="tsk-due"
                tabIndex={tabIndex}
                disabled={pending || completing}
                // The accessible name must contain the visible due text (WCAG 2.5.3).
                aria-label={`${overdue ? "Overdue, " : ""}${formatDue(task, clock)}, reschedule '${task.title}'`}
                onClick={() => setRescheduleOpen(true)}
                data-overdue={overdue || undefined}
              >
                <DueText task={task} now={clock} />
              </button>
            )}
            <PriorityTag priority={task.priority} />
            {task.recurring && (
              <span title="Recurring task">
                <Repeat2 size={14} aria-label="Recurring task" />
              </span>
            )}
            {task.derivedFrom && (
              <span title="Occurrence of a recurring task">
                <Repeat2 size={14} aria-label="Occurrence of a recurring task" />
              </span>
            )}
            {task.state === "closed" && task.completedAt && (
              <time dateTime={task.completedAt.toISOString()} title="Completed at">
                {formatTime(task.completedAt)}
              </time>
            )}
            {task.hasReminders && (
              <span title="Reminder set">
                <Bell size={14} aria-label="Reminder set" />
              </span>
            )}
            <TaskProgress completed={completed} total={total} />
            {attachments > 0 && (
              <span
                className="tsk-attachment-count"
                role="img"
                aria-label={`${attachments} attachments`}
              >
                <Paperclip size={14} aria-hidden="true" />
                <span aria-hidden="true">{attachments}</span>
              </span>
            )}
            {orphanParentTitle && <span>↳ {orphanParentTitle}</span>}
            {labels.slice(0, 3).map((label, index) => (
              <LabelChip key={label.id} name={label.name} colour={labelColours[index]} />
            ))}
            {labels.length > 3 && (
              <span
                title={labels
                  .slice(3)
                  .map((label) => label.name)
                  .join(", ")}
              >
                +{labels.length - 3}
              </span>
            )}
            {showProject && task.projectTitle && (
              <span className="tsk-project-chip">
                <ProjectDot colour={project?.tracker.color} />
                {task.projectTitle}
              </span>
            )}
            <AssigneeAvatar task={task} />
          </div>
        )}
      </td>
      <td className="tsk-actions-cell">
        <ReschedulePopover
          open={rescheduleOpen}
          current={scheduling ? undefined : task}
          onOpenChange={(open) => {
            setRescheduleOpen(open);
            if (!open) setScheduling(undefined);
          }}
          onSelect={(dayKey) => {
            if (scheduling) {
              listFocus()?.clearSelection();
              void rescheduleMany(scheduling, dayKey, now());
            } else void rescheduleTasks([task], dayKey, now());
          }}
          onDue={
            scheduling
              ? undefined
              : (due) => {
                  void setTaskDue(task, due, now());
                }
          }
          onClear={
            !scheduling && (task.due || task.allDay)
              ? () => {
                  void clearTaskDue(task, now());
                }
              : undefined
          }
          onCloseFocus={() => {
            document
              .querySelector<HTMLElement>(`[data-tsk-row="${CSS.escape(task.url)}"]`)
              ?.focus();
          }}
        >
          <div className="tsk-row-actions">
            <IconButton
              className="tsk-wide-action"
              label="Reschedule"
              variant="ghost"
              tabIndex={-1}
              disabled={pending || completing}
              onClick={() => setRescheduleOpen(true)}
            >
              <CalendarDays size={16} aria-hidden="true" />
            </IconButton>
            <TaskLink
              className="tsk-wide-action tsk-icon-link"
              href={href}
              tabIndex={-1}
              aria-label={`Edit '${task.title}'`}
            >
              <Pencil size={16} aria-hidden="true" />
            </TaskLink>
            <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
              <DropdownMenuTrigger asChild>
                <IconButton label={`Actions for '${task.title}'`} variant="ghost" tabIndex={-1}>
                  <Ellipsis size={18} aria-hidden="true" />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                onCloseAutoFocus={(event) => {
                  event.preventDefault();
                  // The details take the focus, so they open once the closed menu has given it up.
                  if (editFromMenu.current) {
                    editFromMenu.current = false;
                    pushTask(href);
                    return;
                  }
                  if (confirmForever || rescheduleOpen || panel) return;
                  document
                    .querySelector<HTMLElement>(`[data-tsk-row="${CSS.escape(task.url)}"]`)
                    ?.focus();
                }}
              >
                <DropdownMenuItem
                  onSelect={() => {
                    editFromMenu.current = true;
                  }}
                >
                  Edit
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={pending || completing}
                  onSelect={() => {
                    setRescheduleOpen(true);
                  }}
                >
                  Reschedule…
                </DropdownMenuItem>
                {task.state === "closed" && (
                  <DropdownMenuItem
                    disabled={pending || completing}
                    onSelect={() => {
                      void reopenTask(task, now());
                    }}
                  >
                    Reopen
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  disabled={pending || completing}
                  onSelect={() => setEditing(true)}
                >
                  Edit title
                </DropdownMenuItem>
                {listFocus() && (
                  <DropdownMenuItem onSelect={toggleSelected}>
                    {selected ? "Deselect" : "Select"}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  disabled={pending || completing}
                  onSelect={() => setPanel("labels")}
                >
                  Labels…
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={pending || completing}
                  onSelect={() => setPanel("repeat")}
                >
                  Repeat…
                </DropdownMenuItem>
                <RowMenuItems
                  task={task}
                  href={href}
                  disabled={pending || completing}
                  issue={issue}
                />
                {task.recurring && task.state === "open" && (
                  <DropdownMenuItem
                    disabled={pending || completing || saving}
                    onSelect={() => {
                      void skipTask(task, now());
                    }}
                  >
                    Skip this occurrence
                  </DropdownMenuItem>
                )}
                {task.recurring && task.state === "open" && (
                  <DropdownMenuItem
                    disabled={pending || completing}
                    onSelect={() => setConfirmForever(true)}
                  >
                    Complete forever
                  </DropdownMenuItem>
                )}
                <MoveMenuItems
                  task={task}
                  disabled={pending || completing}
                  reorder={container?.kind === "section"}
                />
                {tree && menuOpen && (
                  <>
                    <DropdownMenuItem
                      disabled={!depthPlan(false)}
                      onSelect={() => changeDepth(false)}
                    >
                      Indent
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      disabled={!depthPlan(true)}
                      onSelect={() => changeDepth(true)}
                    >
                      Outdent
                    </DropdownMenuItem>
                  </>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  disabled={pending || completing}
                  onSelect={() => {
                    void deleteTask(task, now());
                  }}
                >
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <AlertDialog open={confirmForever} onOpenChange={setConfirmForever}>
              <AlertDialogContent
                onCloseAutoFocus={(event) => {
                  event.preventDefault();
                  document
                    .querySelector<HTMLElement>(`[data-tsk-row="${CSS.escape(task.url)}"]`)
                    ?.focus();
                }}
              >
                <AlertDialogHeader>
                  <AlertDialogTitle>Stop repeating and complete?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Complete '{task.title}' without creating another occurrence.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={() => {
                      void completeTask(task, now(), { forever: true, animate: true });
                    }}
                  >
                    Complete forever
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </ReschedulePopover>
        <RowProperties task={task} panel={panel} onClose={() => setPanel(undefined)} />
        {saving && slow && <span className="tsk-saving" role="status" aria-label="Saving task" />}
      </td>
    </tr>
  );
}
