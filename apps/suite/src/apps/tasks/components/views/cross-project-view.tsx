// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import { Button, EmptyState, LoadingSkeleton, renderAsync } from "@jeswr/suite-ui";
import { type ReactNode, type Ref, useEffect } from "react";
import { setDocumentTitle } from "../../../../shell/lib/document-title";
import { flatRows } from "../../lib/views/project-groups";
import type { TaskView } from "../../lib/views/types";
import { openAddTask } from "../../state/add-focus";
import { TaskListFocus } from "../../state/list-focus";
import { useTasks } from "../../state/tasks-context";
import { useViewSearch } from "../../state/view-search";
import { BulkToolbar } from "../bulk-toolbar";
import { LabelFilterBar } from "../label-filter-bar";
import { TaskList } from "../task-list";
import { UnreadTasks, useUnreadTasks } from "../unread-tasks";
import { NoTaskMatches } from "../view-search";
import { ViewToolsSlot } from "../view-tools";
import { ProjectError } from "./project-error";
/** Shared state handling; smart-view bodies stay in their own replaceable files. */
export function CrossProjectView({
  title,
  rows,
  emptyTitle,
  emptyBody,
  emptyIcon,
  subtitle,
  actions,
  toolbar,
  children,
  emptyAction,
  headingRef,
  count = rows.length,
}: {
  title: string;
  rows: readonly TaskView[];
  emptyTitle: string;
  emptyBody?: string;
  emptyIcon: ReactNode;
  subtitle?: string;
  actions?: ReactNode;
  toolbar?: ReactNode;
  children?: ReactNode;
  emptyAction?: ReactNode;
  count?: number;
  headingRef?: Ref<HTMLHeadingElement>;
}) {
  const tasks = useTasks();
  const unread = useUnreadTasks();
  const { query } = useViewSearch();
  useEffect(() => {
    setDocumentTitle(`${title} · Tasks · Solid Suite`);
  }, [title]);
  const failures = Object.entries(tasks.tasks).filter(([, load]) => load.status === "error");
  const loading =
    tasks.status === "loading" ||
    tasks.projects.some(
      (project) => !tasks.tasks[project.url] || tasks.tasks[project.url]?.status === "loading",
    );
  return (
    <TaskListFocus className="tsk-content">
      <header className="tsk-view-header">
        <div className="tsk-heading-line">
          <h1 ref={headingRef} tabIndex={-1}>
            {title}
          </h1>
          {/* Nothing is known to be zero until every project has loaded. */}
          {(count > 0 || !loading) && (
            <span className="tsk-count">
              {count}
              <span className="tsk-sr-only"> tasks</span>
            </span>
          )}
          {actions}
          <ViewToolsSlot />
        </div>
        {subtitle && <p className="tsk-date-subtitle">{subtitle}</p>}
      </header>
      {toolbar}
      <LabelFilterBar />
      <BulkToolbar />
      {failures.map(([url, load]) => {
        const title =
          tasks.projects.find((project) => project.url === url)?.tracker.title ?? "Project";
        return (
          <section key={url} aria-label={title} className="tsk-project-error">
            <p>{title}</p>
            <ProjectError
              error={load.error}
              retry={() => {
                void tasks.cache.retryProject(url);
              }}
            />
          </section>
        );
      })}
      {renderAsync({
        loading:
          loading && rows.length === 0 ? <LoadingSkeleton preset="list" count={8} /> : undefined,
        children: (
          <>
            {unread && !(query && !rows.length) && (
              <UnreadTasks empty={!rows.length} add={() => openAddTask()} />
            )}
            {!loading && !rows.length && !failures.length && query ? (
              <NoTaskMatches />
            ) : !loading && !rows.length && !failures.length && !unread && emptyTitle ? (
              <EmptyState
                icon={emptyIcon}
                title={emptyTitle}
                body={emptyBody}
                primaryAction={
                  emptyAction ??
                  (title === "Today" ? (
                    <Button onClick={() => openAddTask()}>Add task</Button>
                  ) : undefined)
                }
              />
            ) : null}
            {children ?? <TaskList rows={flatRows(rows, tasks.views)} showProject />}
          </>
        ),
      })}
    </TaskListFocus>
  );
}
