// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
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
        <li key={row.key} className="tsk-stat-bar" data-none={!row.count || undefined}>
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

function Tile({ label, count, note }: { label: string; count: number; note?: string | undefined }) {
  return (
    <div className="tsk-stat-tile">
      <dt>{label}</dt>
      <dd>
        {count ? count : <span className="tsk-stat-none">None</span>}
        {note && <small>{note}</small>}
      </dd>
    </div>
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
        <p className="tsk-date-subtitle">What you have finished, and what is coming up.</p>
      </header>
      {renderAsync({
        loading: loading ? <LoadingSkeleton preset="list" count={4} /> : undefined,
        empty:
          !stats.busiest && !stats.thisWeek && !stats.dueToday && !stats.dueNext ? (
            <EmptyState
              icon={<ChartNoAxesColumn size={24} strokeWidth={1.5} aria-hidden="true" />}
              title="Nothing to count yet"
              body="Tasks you complete, and tasks with a due date, are counted here"
            />
          ) : undefined,
        children: (
          <>
            <dl className="tsk-stat-tiles">
              <Tile label="Completed today" count={stats.today} />
              <Tile
                label="Completed this week"
                count={stats.thisWeek}
                note={
                  stats.lastWeekByNow ? `${stats.lastWeekByNow} by this day last week` : undefined
                }
              />
              {/* One day is not a run, and a missing one needs no comment. */}
              {stats.streak > 1 && <Tile label="Days in a row" count={stats.streak} />}
              <Tile label="Due today" count={stats.dueToday} />
              <Tile label="Due in the next 6 days" count={stats.dueNext} />
            </dl>
            {stats.busiest > 0 && (
              <>
                <h2 className="tsk-stat-heading">Last 7 days</h2>
                <Bars
                  rows={stats.days.map((day) => ({
                    key: day.dayKey,
                    label: day.label,
                    count: day.count,
                  }))}
                  max={stats.busiest}
                />
              </>
            )}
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
