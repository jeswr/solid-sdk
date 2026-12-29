// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
"use client";
import {
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@jeswr/suite-ui";
import { encodeRef } from "@/lib/refs";
import { useRoutePathname } from "@/lib/route-params";
import { boardLanes, inLane, LABEL_LANE_MESSAGE, laneFor } from "../lib/board/swimlanes";
import { dropMessage, failedMessage, moveToast, projectNames } from "../lib/dnd/announce";
import {
  effectiveParent,
  moveTarget,
  nestCandidates,
  planDrop,
  planMove,
  planNest,
  planPromote,
  planToSection,
  visibleTasks,
} from "../lib/dnd/plan";
import type { DropPlan, PlanOptions } from "../lib/dnd/types";
import { isIssuesProject } from "../lib/issues/model";
import { projectViews } from "../lib/views/lookup";
import type { TaskView } from "../lib/views/types";
import { announceRetries, applyDropPlan, replanner } from "../state/drop-actions";
import { useListFocusNow, useTaskListFocus } from "../state/list-focus";
import { useTasksPreferences } from "../state/preferences";
import { useTasks, useTasksNow } from "../state/tasks-context";
import { undoDrop } from "../state/undo-move";
import { undoToast } from "../state/view-actions";
import { useLaneNames } from "./board/use-lane-names";

const NO_SECTION = "__none";

type Plan = (task: TaskView, views: readonly TaskView[], options: PlanOptions) => DropPlan;
/** Plans one move from a task, its listing's visible rows and the project context. */
export interface Planner extends Plan {
  /**
   * Fixes a relative move to an absolute target when first planned, so a
   * Retry that finds the task already moved plans nothing instead of moving it again.
   */
  anchor?: (task: TaskView, views: readonly TaskView[], options: PlanOptions) => Plan;
}
const relative = (direction: -1 | 1): Planner =>
  Object.assign(
    (task: TaskView, views: readonly TaskView[], options: PlanOptions) =>
      planMove(task, direction, views, options),
    {
      anchor: (task: TaskView, views: readonly TaskView[], options: PlanOptions): Plan => {
        const target = moveTarget(task, direction, views, options);
        return (fresh, rows, current) =>
          target ? planDrop(fresh, target, rows, current) : { kind: "none" };
      },
    },
  );
export const moveUp = relative(-1);
export const moveDown = relative(1);

/** The keyboard equivalents of every drag (06-tasks §4.4), for row and card ⋯ menus. */
export function useTaskMoves(task: TaskView, flat = false) {
  const now = useTasksNow();
  const listFocus = useListFocusNow();
  const pathname = useRoutePathname();
  const { preferences } = useTasksPreferences();
  // Sorted or grouped lists offer no manual reordering; boards keep their flat order.
  const grouped = (preferences.groupBy[pathname] ?? "none") !== "none";
  const manual = flat || ((preferences.sort[pathname] ?? "manual") === "manual" && !grouped);
  const groupRowsBy = flat ? preferences.boardGrouping[encodeRef(task.projectUrl)] : undefined;
  // Only a menu, a shortcut or a drop needs these, so a long list does not work them out per row.
  const all = () => projectViews(now().views, task.projectUrl);
  const options = (): PlanOptions => ({
    all: all(),
    manual,
    flat,
    groupRowsBy,
  });
  const visible = () => visibleTasks(all(), preferences.showCompletedInProject);
  const issue = () =>
    now().projects.some((project) => project.url === task.projectUrl && isIssuesProject(project));
  const plan = (make: Planner): DropPlan =>
    issue() ? { kind: "none" } : make(task, visible(), options());
  /** Announces the outcome once the write settles; Retry plans again from fresh state. */
  const run = (relativeMake: Planner) => {
    if (issue()) return Promise.resolve(false);
    const tasks = now();
    const focus = listFocus();
    const views = visible();
    const make = relativeMake.anchor?.(task, views, options()) ?? relativeMake;
    const first = make(task, views, options());
    if (first.kind === "none") return Promise.resolve(false);
    const names = projectNames(tasks.projects);
    const message = dropMessage(task, first, views, names, manual, flat);
    const showCompleted = preferences.showCompletedInProject;
    const replan = replanner(tasks.cache, task.url, (fresh, project) =>
      make(fresh, visibleTasks(project, showCompleted), {
        all: project,
        manual,
        flat,
        groupRowsBy,
      }),
    );
    const retried = announceRetries(tasks.cache, {
      task,
      plan: first,
      message,
      showCompleted,
      flat,
      describe: (plan) =>
        dropMessage(task, plan, tasks.cache.getSnapshot().views, names, manual, flat),
      announce: (text) => focus?.announce(text),
    });
    const undo = undoDrop(first, tasks);
    return applyDropPlan(first, tasks, replan, retried).then((written) => {
      focus?.announce(written ? message : failedMessage(task));
      const moved = written && moveToast(first, names);
      if (moved && undo) undoToast(moved, [undo]);
      return written;
    });
  };
  return { visible, all, manual, grouped, groupRowsBy, plan, run };
}

export function MoveMenuItems({
  task,
  disabled,
  reorder = true,
  nesting = reorder,
  flat = false,
}: {
  task: TaskView;
  disabled: boolean;
  /** Smart views order by date: they offer only the project/section moves. */
  reorder?: boolean;
  /** Rows offer Make sub-task of…/Promote to task; board cards do not. */
  nesting?: boolean;
  /** Board ordering is flat even when a card has an RDF parent. */
  flat?: boolean;
}) {
  const tasks = useTasks();
  const moves = useTaskMoves(task, flat);
  const focus = useTaskListFocus();
  const project = tasks.projects.find((item) => item.url === task.projectUrl);
  const visible = moves.visible();
  const rows = useLaneNames(project);
  const up = moves.plan(moveUp);
  const down = moves.plan(moveDown);
  const parents = nesting ? nestCandidates(task, visible, moves.all()) : [];
  const parent = nesting ? effectiveParent(task, visible) : undefined;
  const section = (parent ?? task).sectionId;
  if (project && isIssuesProject(project)) return null;
  const grouping = moves.groupRowsBy ?? "none";
  const lanes =
    grouping === "none"
      ? []
      : rows(boardLanes(visible, grouping, project?.tracker.labels, project?.tracker.groupMembers));
  return (
    <>
      <DropdownMenuSeparator />
      {grouping !== "none" && (
        <DropdownMenuSub
          onOpenChange={(open) => {
            if (open && grouping === "label") focus?.announce(LABEL_LANE_MESSAGE);
          }}
        >
          <DropdownMenuSubTrigger disabled={disabled}>Move to row…</DropdownMenuSubTrigger>
          <DropdownMenuSubContent aria-label="Move to row">
            <DropdownMenuRadioGroup
              value={laneFor(task, grouping).value}
              onValueChange={(value) => {
                const lane = { group: grouping, value };
                if (grouping === "label" && !inLane(task, lane)) {
                  focus?.announce(LABEL_LANE_MESSAGE);
                  return;
                }
                void moves.run((fresh, views, options) =>
                  planDrop(
                    fresh,
                    {
                      kind: "section",
                      projectUrl: fresh.projectUrl,
                      sectionId: fresh.sectionId,
                      at: "end",
                      lane,
                    },
                    views,
                    options,
                  ),
                );
              }}
            >
              {lanes.map((row) => (
                <DropdownMenuRadioItem
                  key={row.lane?.value}
                  value={row.lane?.value ?? ""}
                  disabled={
                    grouping === "label" && row.lane !== undefined && !inLane(task, row.lane)
                  }
                >
                  {row.name}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      )}
      {reorder && moves.manual && (
        <>
          <DropdownMenuItem
            disabled={disabled || up.kind === "none"}
            onSelect={() => {
              void moves.run(moveUp);
            }}
          >
            Move up
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={disabled || down.kind === "none"}
            onSelect={() => {
              void moves.run(moveDown);
            }}
          >
            Move down
          </DropdownMenuItem>
        </>
      )}
      {project && (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={disabled}>Move to section…</DropdownMenuSubTrigger>
          <DropdownMenuSubContent aria-label="Move to section">
            <DropdownMenuRadioGroup
              value={section ?? NO_SECTION}
              onValueChange={(value) => {
                const sectionId = value === NO_SECTION ? undefined : value;
                void moves.run((fresh, views, options) =>
                  planToSection(fresh, sectionId, views, options),
                );
              }}
            >
              {[{ id: NO_SECTION, name: "No section" }, ...project.tracker.sections].map(
                (option) => (
                  <DropdownMenuRadioItem key={option.id} value={option.id}>
                    {option.name}
                  </DropdownMenuRadioItem>
                ),
              )}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      )}
      <DropdownMenuSub>
        <DropdownMenuSubTrigger disabled={disabled}>Move to project…</DropdownMenuSubTrigger>
        <DropdownMenuSubContent aria-label="Move to project">
          <DropdownMenuRadioGroup
            value={task.projectUrl}
            onValueChange={(url) => {
              if (url !== task.projectUrl)
                void moves.run((fresh) => ({ kind: "project", url: fresh.url, projectUrl: url }));
            }}
          >
            {tasks.projects.map((item) => (
              <DropdownMenuRadioItem key={item.url} value={item.url}>
                {item.tracker.title || "Project"}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuSubContent>
      </DropdownMenuSub>
      {parents.length > 0 && (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={disabled}>Make sub-task of…</DropdownMenuSubTrigger>
          <DropdownMenuSubContent aria-label="Make sub-task of">
            {parents.map((candidate) => (
              <DropdownMenuItem
                key={candidate.url}
                onSelect={() => {
                  void moves.run((fresh, views, options) =>
                    planNest(fresh, candidate, views, options),
                  );
                }}
              >
                {candidate.title}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      )}
      {parent && (
        <DropdownMenuItem
          disabled={disabled}
          onSelect={() => {
            void moves.run((fresh, views) => planPromote(fresh, views));
          }}
        >
          Promote to task
        </DropdownMenuItem>
      )}
    </>
  );
}
