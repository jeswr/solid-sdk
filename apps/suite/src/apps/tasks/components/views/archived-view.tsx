// AUTHORED-BY Claude Opus 5.5
"use client";
import { Button, EmptyState, LoadingSkeleton, renderAsync, toast } from "@jeswr/suite-ui";
import { Archive } from "lucide-react";
import { useEffect, useState } from "react";
import { archivedProjects } from "../../lib/views/archived";
import { shortDayLabel } from "../../lib/views/days";
import { useTasks } from "../../state/tasks-context";
import { ProjectDot } from "../project-dot";
import "./productivity.css";

/**
 * Archived projects with Restore (06-tasks §5.2). Restore removes `prov:invalidatedAtTime`,
 * so the project returns to the sidebar in its old place; its tasks were never touched.
 */
export function ArchivedView() {
  const tasks = useTasks();
  const [restoring, setRestoring] = useState<readonly string[]>([]);
  useEffect(() => {
    document.title = "Archived projects · Tasks · Solid Suite";
  }, []);
  const archived = archivedProjects(tasks.archived ?? []);
  const restore = async (url: string) => {
    const project = archived.find((item) => item.url === url);
    if (!project) return;
    const title = project.tracker.title || "Project";
    setRestoring((current) => [...current, url]);
    const result = await tasks.updateProject(project, (tracker) => {
      tracker.archivedAt = undefined;
    });
    setRestoring((current) => current.filter((item) => item !== url));
    if (result) toast.success(`Restored ${title}`);
  };
  return (
    <div className="tsk-content">
      <header className="tsk-view-header">
        <h1>Archived projects</h1>
        <p className="tsk-date-subtitle">
          Archived projects are hidden from the sidebar. Restore one to use it again.
        </p>
      </header>
      {renderAsync({
        loading:
          tasks.status === "loading" ? <LoadingSkeleton preset="list" count={4} /> : undefined,
        empty: !archived.length ? (
          <EmptyState
            icon={<Archive size={24} strokeWidth={1.5} aria-hidden="true" />}
            title="No archived projects"
            body="Projects you archive will show up here"
          />
        ) : undefined,
        children: (
          <ul className="tsk-archived-list">
            {archived.map((project) => {
              const title = project.tracker.title || "Project";
              return (
                <li key={project.url} className="tsk-archived-row">
                  <ProjectDot colour={project.tracker.color} />
                  <span className="tsk-archived-title">{title}</span>
                  <span className="tsk-archived-date">
                    Archived {shortDayLabel(project.tracker.archivedAt as Date, true)}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`Restore ${title}`}
                    disabled={restoring.includes(project.url)}
                    onClick={() => {
                      void restore(project.url);
                    }}
                  >
                    Restore
                  </Button>
                </li>
              );
            })}
          </ul>
        ),
      })}
    </div>
  );
}
