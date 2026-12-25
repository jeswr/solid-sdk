// AUTHORED-BY Codex GPT-6
"use client";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EditableText,
  IconButton,
  Input,
} from "@jeswr/suite-ui";
import { ChevronDown, ChevronRight, Ellipsis, Plus } from "lucide-react";
import { memo, type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";
import type { Swimlane } from "../lib/board/swimlanes";
import type { DropContainer } from "../lib/dnd/types";
import type { StoredProject } from "../lib/model/store";
import type { Category } from "../lib/model/tracker";
import type { ProjectGroups, Row } from "../lib/views/project-groups";
import { expandedRows } from "../lib/views/tree";
import { focusAddTask } from "../state/add-focus";
import { deleteSection } from "../state/delete-with-undo";
import { TaskListFocus, useListFocusNow, useTaskListFocus } from "../state/list-focus";
import { useNearRows } from "../state/near-rows";
import { useTasksPreferences } from "../state/preferences";
import { sameData } from "../state/task-data";
import { useTasks } from "../state/tasks-context";
import { AddTaskRow } from "./add-task-row";
import { WipLimitDialog } from "./board/wip-limit-dialog";
import { useDropTarget } from "./dnd/use-task-drag";
import { LightRow } from "./light-row";
import { TaskRow, type TaskRowProps } from "./task-row";
import { useCollapsedTasks } from "./tree-controls";

/** A drop zone appending to a section (or No section): the add row in lists. */
export function SectionEnd({
  project,
  sectionId,
  lane,
  className,
  children,
}: {
  project: StoredProject;
  sectionId?: string | undefined;
  lane?: Swimlane | undefined;
  className?: string;
  children: ReactNode;
}) {
  const drop = useDropTarget(
    `section-end:${project.url}#${sectionId ?? ""}${lane ? `:${lane.group}:${lane.value}` : ""}`,
    {
      kind: "section-end",
      projectUrl: project.url,
      sectionId,
      lane,
    },
  );
  return (
    <div ref={drop.ref} className={className} data-drop-over={drop.over || undefined}>
      {children}
    </div>
  );
}

export function SectionHeader({
  project,
  section,
  count,
  first,
  last,
  board = false,
}: {
  project: StoredProject;
  section: Category;
  count: number;
  first: boolean;
  last: boolean;
  /** Board columns cannot collapse and move left/right. */
  board?: boolean;
}) {
  const { preferences, dispatch } = useTasksPreferences();
  const tasks = useTasks();
  const [wipOpen, setWipOpen] = useState(false);
  const warningId = useId();
  const overLimit = section.wipLimit !== undefined && count > section.wipLimit;
  const root = useRef<HTMLDivElement | null>(null);
  const collapsed = !board && preferences.collapsedSections.includes(section.id);
  const drop = useDropTarget(`section-start:${project.url}#${section.id}`, {
    kind: "section-start",
    projectUrl: project.url,
    sectionId: section.id,
  });
  const rename = () =>
    requestAnimationFrame(() =>
      root.current?.querySelector<HTMLButtonElement>(".suite-editable")?.click(),
    );
  return (
    <div
      className="tsk-section-header"
      data-drop-over={drop.over || undefined}
      data-over-wip={overLimit || undefined}
      aria-describedby={overLimit ? warningId : undefined}
      ref={(node) => {
        root.current = node;
        drop.ref(node);
      }}
    >
      {!board && (
        <IconButton
          label={`${collapsed ? "Expand" : "Collapse"} ${section.name}`}
          variant="ghost"
          aria-expanded={!collapsed}
          onClick={() => dispatch({ type: "collapse", sectionId: section.id })}
        >
          {collapsed ? (
            <ChevronRight className="suite-rtl-mirror" size={16} aria-hidden="true" />
          ) : (
            <ChevronDown size={16} aria-hidden="true" />
          )}
        </IconButton>
      )}
      <EditableText
        label="Section name"
        value={section.name}
        validate={(value) => (value.trim() ? undefined : "A name is required")}
        onCommit={(value) => {
          void tasks.renameSection(project, section.id, value);
        }}
      />
      <span className="tsk-count">
        {section.wipLimit === undefined ? count : `${count} / ${section.wipLimit}`}
      </span>
      {overLimit && (
        <span id={warningId} className="tsk-sr-only">
          Over WIP limit
        </span>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton label={`Section actions for ${section.name}`} variant="ghost">
            <Ellipsis size={18} aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={rename}>Rename</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setWipOpen(true)}>Set WIP limit…</DropdownMenuItem>
          {section.wipLimit !== undefined && (
            <DropdownMenuItem
              onSelect={() => {
                void tasks.cache.updateProject(project, (tracker) =>
                  tracker.setSectionWipLimit(section.id, undefined),
                );
              }}
            >
              Remove WIP limit
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            onSelect={() => {
              if (collapsed) dispatch({ type: "collapse", sectionId: section.id });
              requestAnimationFrame(() => focusAddTask(section.id));
            }}
          >
            Add task
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={first}
            onSelect={() => {
              void tasks.moveSection(project, section.id, "up");
            }}
          >
            {board ? "Move section left" : "Move section up"}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={last}
            onSelect={() => {
              void tasks.moveSection(project, section.id, "down");
            }}
          >
            {board ? "Move section right" : "Move section down"}
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              void deleteSection(project, section, tasks);
            }}
          >
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {wipOpen && (
        <WipLimitDialog
          project={project}
          section={section}
          close={() => setWipOpen(false)}
          restoreFocus={() =>
            root.current?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.focus()
          }
        />
      )}
    </div>
  );
}
export function TaskList(props: Parameters<typeof TaskListBody>[0]) {
  const focus = useTaskListFocus();
  return focus ? (
    <TaskListBody {...props} />
  ) : (
    <TaskListFocus>
      <TaskListBody {...props} />
    </TaskListFocus>
  );
}

type FullRowProps = Pick<
  TaskRowProps,
  "row" | "container" | "showProject" | "tabIndex" | "selected" | "selecting"
> & {
  /** Set where rows nest. */
  setExpanded: ReturnType<typeof useCollapsedTasks>["setExpanded"] | undefined;
  expanded: boolean;
  hasChildren: boolean;
};
/** Rows and where they sit are worked out again at every change, mostly to the same result. */
function sameRow(a: FullRowProps, b: FullRowProps) {
  const { row: rowA, container: containerA, ...restA } = a;
  const { row: rowB, container: containerB, ...restB } = b;
  return sameData(rowA, rowB) && sameData(containerA, containerB) && sameData(restA, restB);
}
/** A change to one task must not draw every row of the list again. */
const FullRow = memo(function FullRow({
  row,
  setExpanded,
  expanded,
  hasChildren,
  ...props
}: FullRowProps) {
  const focus = useListFocusNow();
  const { url } = row.task;
  return (
    <TaskRow
      {...props}
      row={row}
      tree={setExpanded && { expanded, hasChildren, setExpanded }}
      onFocus={() => focus()?.onFocus(url)}
      onMove={(direction) => focus()?.onMove(url, direction)}
    />
  );
}, sameRow);

/** One table of rows, with nesting where `tree` is given. */
function TaskTable({
  rows,
  label,
  container,
  tree,
  showProject,
}: {
  rows: Row[];
  label: string;
  container: DropContainer | undefined;
  tree: ReturnType<typeof useCollapsedTasks> | undefined;
  showProject: boolean;
}) {
  const focus = useTaskListFocus();
  const nearRows = useNearRows();
  const shown = tree ? expandedRows(rows, tree.collapsed) : rows;
  const complete = nearRows.complete(shown.map((row) => row.task.url));
  // Completing the focused row replaces it, so focus is handed to the one that takes its place.
  const completed = complete.size;
  // biome-ignore lint/correctness/useExhaustiveDependencies: Runs again when rows are completed.
  useLayoutEffect(() => focus?.refresh(), [completed]);
  // A row is a parent when a deeper row of this table names it.
  const depths = new Map<string, number>();
  for (const { task, depth } of tree ? rows : [])
    if (task.parentId) depths.set(task.parentId, Math.max(depth, depths.get(task.parentId) ?? 0));
  return (
    // biome-ignore lint/a11y/useAriaPropsSupportedByRole: both branches are interactive grids supporting multiple selection.
    <table
      role={tree ? "treegrid" : "grid"}
      aria-multiselectable="true"
      aria-label={label}
      className="tsk-list"
    >
      <tbody>
        {shown.map((row) => {
          const { id, url } = row.task;
          const tabIndex = url === focus?.activeUrl ? 0 : -1;
          return complete.has(url) ? (
            <FullRow
              key={url}
              row={row}
              container={container}
              showProject={showProject}
              tabIndex={tabIndex}
              selected={focus?.selection.has(url) ?? false}
              selecting={Boolean(focus?.selection.size)}
              setExpanded={tree?.setExpanded}
              expanded={tree ? !tree.collapsed.has(id) : false}
              hasChildren={(depths.get(id) ?? 0) > row.depth}
            />
          ) : (
            <LightRow
              key={url}
              task={row.task}
              depth={row.depth}
              tabIndex={tabIndex}
              selected={focus?.selection.has(url) ?? false}
              watch={nearRows.watch}
            />
          );
        })}
      </tbody>
    </table>
  );
}

/** Sections and flat views share rows and one roving focus cursor across the visible list. */
function TaskListBody({
  project,
  groups,
  rows,
  showProject = false,
  hideAddTaskTrigger = false,
  container,
}: {
  project?: StoredProject | undefined;
  groups?: ProjectGroups | undefined;
  rows?: Row[] | undefined;
  showProject?: boolean | undefined;
  hideAddTaskTrigger?: boolean;
  /** Drag-and-drop container for `rows`; project groups derive theirs per section. */
  container?: DropContainer | undefined;
}) {
  const { preferences } = useTasksPreferences();
  const { addSection } = useTasks();
  const focus = useTaskListFocus();
  const tree = useCollapsedTasks();
  const [addingSection, setAddingSection] = useState(false);
  const [name, setName] = useState("");
  const sectionInput = useRef<HTMLInputElement>(null);
  // A group can collapse without rerendering the persistent focus owner.
  useLayoutEffect(() => focus?.refresh());
  const renderRows = (rows: Row[], label: string, container: DropContainer | undefined) => (
    <TaskTable
      rows={rows}
      label={label}
      container={container}
      tree={groups ? tree : undefined}
      showProject={showProject}
    />
  );
  return (
    <div className="tsk-task-list">
      {renderRows(
        rows ?? groups?.unsectioned ?? [],
        "Tasks",
        rows || !project ? container : { kind: "section", projectUrl: project.url },
      )}
      {project && (
        <SectionEnd project={project}>
          <AddTaskRow project={project} hideTrigger={hideAddTaskTrigger} />
        </SectionEnd>
      )}
      {project &&
        groups?.sections.map(({ section, rows, openCount }, index) => (
          <section className="tsk-section" key={section.id} aria-label={section.name}>
            <SectionHeader
              project={project}
              section={section}
              count={openCount}
              first={index === 0}
              last={index === groups.sections.length - 1}
            />
            {!preferences.collapsedSections.includes(section.id) && (
              <>
                {renderRows(rows, section.name, {
                  kind: "section",
                  projectUrl: project.url,
                  sectionId: section.id,
                })}
                <SectionEnd project={project} sectionId={section.id}>
                  <AddTaskRow project={project} sectionId={section.id} />
                </SectionEnd>
              </>
            )}
          </section>
        ))}
      {project &&
        (addingSection ? (
          <form
            className="tsk-new-section"
            onSubmit={(event) => {
              event.preventDefault();
              if (name.trim()) {
                void addSection(project, name);
                setName("");
                setAddingSection(false);
              }
            }}
          >
            <Input
              dir="auto"
              ref={sectionInput}
              aria-label="Section name"
              placeholder="Section name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setAddingSection(false);
                  setName("");
                }
              }}
            />
          </form>
        ) : (
          <button
            type="button"
            className="tsk-add-section"
            onClick={() => {
              setAddingSection(true);
              requestAnimationFrame(() => sectionInput.current?.focus());
            }}
          >
            <Plus size={16} aria-hidden="true" />
            Add section
          </button>
        ))}
    </div>
  );
}
