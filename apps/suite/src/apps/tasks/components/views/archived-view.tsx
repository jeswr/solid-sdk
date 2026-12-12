// AUTHORED-BY Claude Opus 5.5
"use client";
import { Button, EmptyState, LoadingSkeleton, renderAsync, toast } from "@jeswr/suite-ui";
import { Archive } from "lucide-react";
import { useEffect, useState } from "react";
import { archivedFamily, archivedParent, archivedProjects } from "../../lib/views/archived";
import { shortDayLabel } from "../../lib/views/days";
import { useTasks } from "../../state/tasks-context";
import { ProjectDot } from "../project-dot";
import "./productivity.css";
import { setDocumentTitle } from "../../../../shell/lib/document-title";

/**
 * Archived projects with Restore (06-tasks §5.2). Restore removes `prov:invalidatedAtTime`
 * from the project and its archived sub-projects, so they return to the sidebar in their old
 * places; their tasks were never touched. Only the owner's own projects can be restored.
 */
export function ArchivedView() {
  const tasks = useTasks();
  const [restoring, setRestoring] = useState<readonly string[]>([]);
  useEffect(() => {
    setDocumentTitle("Archived projects · Tasks · Solid Suite");
  }, []);
  const archived = archivedProjects(tasks.archived ?? []);
  const restore = async (url: string) => {
    const project = archived.find((item) => item.url === url);
    if (!project) return;
    const title = project.tracker.title || "Project";
    const family = archivedFamily(archived, project);
    setRestoring((current) => [...current, url]);
    let restored = 0;
    // Parents first, so a sub-project never reappears without its parent.
    for (const item of family) {
      const result = await tasks.updateProject(item, (tracker) => {
        tracker.archivedAt = undefined;
      });
      if (!result) break;
      restored += 1;
    }
    setRestoring((current) => current.filter((item) => item !== url));
    if (restored === family.length)
      toast.success(
        family.length > 1
          ? `Restored ${title} and ${family.length - 1} sub-project${family.length > 2 ? "s" : ""}`
          : `Restored ${title}`,
      );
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
              const parent = archivedParent(archived, project);
              const children = archivedFamily(archived, project).length - 1;
              return (
                <li key={project.url} className="tsk-archived-row">
                  <ProjectDot colour={project.tracker.color} />
                  <span className="tsk-archived-title">
                    {title}
                    {parent && (
                      <span className="tsk-archived-date">
                        {" "}
                        in {parent.tracker.title || "Project"}
                      </span>
                    )}
                  </span>
                  <span className="tsk-archived-date">
                    Archived {shortDayLabel(project.tracker.archivedAt as Date, true)}
                  </span>
                  {tasks.cache.isOwnProject(project.url) ? (
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={
                        children
                          ? `Restore ${title} and ${children} sub-project${children > 1 ? "s" : ""}`
                          : `Restore ${title}`
                      }
                      disabled={restoring.includes(project.url)}
                      onClick={() => {
                        void restore(project.url);
                      }}
                    >
                      {children ? "Restore with sub-projects" : "Restore"}
                    </Button>
                  ) : (
                    <span className="tsk-archived-date">Only the owner can restore it</span>
                  )}
                </li>
              );
            })}
          </ul>
        ),
      })}
    </div>
  );
}
