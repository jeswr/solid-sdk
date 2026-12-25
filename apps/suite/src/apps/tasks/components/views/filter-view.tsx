// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
"use client";
import { ErrorState, LoadingSkeleton } from "@jeswr/suite-ui";
import { Filter } from "lucide-react";
import { filterTasks, savedFilters } from "../../lib/views/filter-query";
import { queryProjects } from "../../lib/views/query-projects";
import { useMemberNames } from "../../lib/views/use-member-names";
import { useNow } from "../../state/clock";
import { useTasks } from "../../state/tasks-context";
import { useSearchedViews } from "../../state/view-search";
import { CrossProjectView } from "./cross-project-view";
import { ProjectError } from "./project-error";

export function FilterView({ slug }: { slug: string }) {
  const tasks = useTasks();
  const now = useNow();
  const searched = useSearchedViews();
  const nameOf = useMemberNames([...new Set(searched.map((task) => task.assignee))]);
  const inbox = tasks.projects.find((project) => project.url === tasks.inboxUrl);
  const filter = savedFilters(inbox?.tracker.savedViews ?? []).find(
    (filter) => filter.iri === `${tasks.inboxUrl}#view-${slug}`,
  );
  if (!filter)
    return (
      <div className="tsk-content">
        <h1>Filters</h1>
        {tasks.status === "loading" ? (
          <LoadingSkeleton preset="list" />
        ) : tasks.tasks[tasks.inboxUrl]?.error ? (
          <ProjectError
            error={tasks.tasks[tasks.inboxUrl]?.error}
            retry={() => {
              void tasks.cache.retryProject(tasks.inboxUrl);
            }}
          />
        ) : (
          <ErrorState error="not-found" />
        )}
      </div>
    );
  const projects = queryProjects(tasks.projects);
  const rows = filterTasks(searched, filter.query, projects, now, tasks.webId, nameOf);
  return (
    <CrossProjectView
      title={filter.name}
      rows={rows}
      {...(filter.query.v === 2 ? { subtitle: filter.query.text } : {})}
      emptyTitle="No tasks match this filter"
      emptyIcon={<Filter size={24} aria-hidden="true" />}
    />
  );
}
