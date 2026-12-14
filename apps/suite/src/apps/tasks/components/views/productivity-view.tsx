// AUTHORED-BY Claude Opus 5.5
"use client";
import { EmptyState, LoadingSkeleton, renderAsync } from "@jeswr/suite-ui";
import { ChartNoAxesColumn } from "lucide-react";
import { useEffect } from "react";
import { productivityStats } from "../../lib/views/productivity";
import { useNow } from "../../state/clock";
import { useTasksPreferences } from "../../state/preferences";
import { useTasks } from "../../state/tasks-context";
import "./productivity.css";
import { setDocumentTitle } from "../../../../shell/lib/document-title";

function Bars({
  rows,
  max,
}: {
  rows: readonly { key: string; label: string; count: number }[];
  max: number;
}) {
  return (
    <ul className="tsk-stat-bars">
      {rows.map((row) => (
        <li key={row.key} className="tsk-stat-bar">
          <span>{row.label}</span>
          <span className="tsk-stat-track" aria-hidden="true">
            <span
              className="tsk-stat-fill"
              style={{ width: `${max ? (row.count / max) * 100 : 0}%` }}
            />
          </span>
          <span>
            {row.count}
            <span className="tsk-sr-only"> completed</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Productivity stats (06-tasks §1 parity), computed from completed tasks already loaded. */
export function ProductivityView() {
  const tasks = useTasks();
  const now = useNow();
  const { preferences } = useTasksPreferences();
  useEffect(() => {
    setDocumentTitle("Productivity · Tasks · Solid Suite");
  }, []);
  const stats = productivityStats(tasks.views, now, preferences.weekStart);
  const loading =
    tasks.status === "loading" ||
    tasks.projects.some(
      (project) => !tasks.tasks[project.url] || tasks.tasks[project.url]?.status === "loading",
    );
  const projectMax = Math.max(0, ...stats.projects.map((project) => project.count));
  return (
    <div className="tsk-content">
      <header className="tsk-view-header">
        <h1>Productivity</h1>
        <p className="tsk-date-subtitle">Counted from the tasks you have completed.</p>
      </header>
      {renderAsync({
        loading: loading ? <LoadingSkeleton preset="list" count={4} /> : undefined,
        empty:
          !stats.busiest && !stats.thisWeek && !stats.streak ? (
            <EmptyState
              icon={<ChartNoAxesColumn size={24} strokeWidth={1.5} aria-hidden="true" />}
              title="Nothing completed this week"
              body="Complete a task and your progress will show up here"
            />
          ) : undefined,
        children: (
          <>
            <dl className="tsk-stat-tiles">
              <div className="tsk-stat-tile">
                <dt>Completed today</dt>
                <dd>{stats.today}</dd>
              </div>
              <div className="tsk-stat-tile">
                <dt>This week</dt>
                <dd>{stats.thisWeek}</dd>
              </div>
              <div className="tsk-stat-tile">
                <dt>Day streak</dt>
                <dd>{stats.streak}</dd>
              </div>
            </dl>
            <h2 className="tsk-stat-heading">Last 7 days</h2>
            <Bars
              rows={stats.days.map((day) => ({
                key: day.dayKey,
                label: day.label,
                count: day.count,
              }))}
              max={stats.busiest}
            />
            {stats.projects.length > 0 && (
              <>
                <h2 className="tsk-stat-heading">This week by project</h2>
                <Bars
                  rows={stats.projects.map((project) => ({
                    key: project.projectUrl,
                    label: project.title,
                    count: project.count,
                  }))}
                  max={projectMax}
                />
              </>
            )}
          </>
        ),
      })}
    </div>
  );
}
