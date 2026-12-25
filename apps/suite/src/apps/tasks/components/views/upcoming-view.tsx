// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, IconButton } from "@jeswr/suite-ui";
import { CalendarRange, ChevronLeft, ChevronRight } from "lucide-react";
import { type ComponentProps, useEffect, useRef, useState } from "react";
import { useRoutePathname } from "@/lib/route-params";
import { readerLocale } from "../../lib/format/locale";
import { filterDateRange, presetRange, rangeDays } from "../../lib/views/date-ranges";
import { addDays, dateFromDayKey, localDayKey, shortDayLabel } from "../../lib/views/days";
import { compareDue, taskDayKey, todayGroups } from "../../lib/views/today";
import { shiftWeek, weekStrip } from "../../lib/views/upcoming";
import { useNow } from "../../state/clock";
import { useTasksPreferences } from "../../state/preferences";
import { useTasks } from "../../state/tasks-context";
import { useSearchedViews } from "../../state/view-search";
import { AddTaskRow } from "../add-task-row";
import { useDropTarget } from "../dnd/use-task-drag";
import { CrossProjectView } from "./cross-project-view";
import { DateRangeControl, useTaskDateRange } from "./date-range-control";
import { GroupedTasks } from "./grouped-tasks";
import { OverdueGroup } from "./overdue-group";
import { ViewGroup } from "./view-group";

/**
 * A week-strip cell's accessible name. The visible weekday and date start it, so speech input
 * matches what is shown; the count follows, as it does on screen, and the month comes last:
 * every word shown is in the name, in the order shown (WCAG 2.5.3, axe
 * label-content-name-mismatch).
 */
function dayCellName(date: Date, dayOfMonth: number, count: number): string {
  const weekday = date.toLocaleDateString(readerLocale(), { weekday: "short" });
  const month = date.toLocaleDateString(readerLocale(), { month: "long" });
  return `${weekday} ${dayOfMonth}, ${count} ${count === 1 ? "task" : "tasks"}, ${month}`;
}
/** A week-strip cell is also a drop target: dropping a row reschedules it to that day. */
function DayCell({
  dayKey,
  weekday,
  count,
  today,
  children,
  ...props
}: ComponentProps<"button"> & { dayKey: string; weekday: string; count: number; today: boolean }) {
  const drop = useDropTarget(`strip:${dayKey}`, { kind: "day", dayKey });
  return (
    <div className="tsk-day" data-today={today || undefined}>
      <button
        ref={drop.ref}
        data-drop-over={drop.over || undefined}
        data-today={today || undefined}
        {...props}
        type="button"
      >
        <span className="tsk-day-label">
          {weekday} {children}
        </span>{" "}
        {/* The space keeps the date and count separate words in the cell's text (not laid out). */}
        <span className="tsk-day-count" aria-hidden="true">
          <span className="tsk-day-dot" data-empty={!count || undefined} />
          {count > 0 && count}
        </span>
      </button>
    </div>
  );
}

export function UpcomingView() {
  const tasks = useTasks();
  const now = useNow();
  const viewId = useRoutePathname();
  const { preferences } = useTasksPreferences();
  const grouped = (preferences.groupBy[viewId] ?? "none") !== "none";
  const { range, change, weekStart } = useTaskDateRange("upcoming", now);
  const start = dateFromDayKey(range.from);
  const views = useSearchedViews();
  const rows = filterDateRange(views, range, "upcoming").sort(compareDue);
  const todayKey = localDayKey(now);
  const tomorrowKey = localDayKey(addDays(now, 1));
  // Late tasks still need doing, so a plan that includes today starts with them.
  const overdue =
    range.from <= todayKey && range.to >= todayKey ? todayGroups(views, now).overdue : [];
  // Each late task is listed once: in that group, not again under a day already past.
  const listed = overdue.length
    ? rows.filter((task) => (taskDayKey(task) as string) >= todayKey)
    : rows;
  const strip = weekStrip(start, listed, now).filter((day) => day.dayKey <= range.to);
  const days = rangeDays(range).map((dayKey) => ({
    dayKey,
    label: [
      dayKey === todayKey ? "Today" : dayKey === tomorrowKey ? "Tomorrow" : undefined,
      shortDayLabel(dateFromDayKey(dayKey)),
    ]
      .filter(Boolean)
      .join(" · "),
    tasks: listed.filter((task) => taskDayKey(task) === dayKey),
  }));
  const shift = (direction: -1 | 1) =>
    change({
      from: localDayKey(shiftWeek(start, direction)),
      to: localDayKey(shiftWeek(dateFromDayKey(range.to), direction)),
    });
  const heading = useRef<HTMLHeadingElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const stripRoot = useRef<HTMLDivElement>(null);
  const project =
    tasks.projects.find((project) => project.url === tasks.inboxUrl) ?? tasks.projects[0];
  const [selected, setSelected] = useState<string>();
  const visibleDayKey = (
    strip.find((day) => day.dayKey === selected) ??
    strip.find((day) => day.isToday) ??
    strip[0]
  )?.dayKey;
  // Narrower viewports can still scroll: reveal the selection, Today, or the week's first day.
  useEffect(() => {
    const active = stripRoot.current?.querySelector<HTMLElement>(
      `[data-day-key="${visibleDayKey}"]`,
    );
    active?.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: "instant" });
  }, [visibleDayKey]);
  return (
    <CrossProjectView
      title="Upcoming"
      headingRef={heading}
      rows={[...overdue, ...listed]}
      emptyTitle=""
      emptyIcon={<CalendarRange aria-hidden="true" />}
      toolbar={
        <nav className="tsk-week" aria-label="Upcoming week">
          <div className="tsk-week-controls">
            <IconButton label="Previous week" variant="ghost" onClick={() => shift(-1)}>
              <ChevronLeft className="suite-rtl-mirror" size={18} aria-hidden="true" />
            </IconButton>
            <IconButton label="Next week" variant="ghost" onClick={() => shift(1)}>
              <ChevronRight className="suite-rtl-mirror" size={18} aria-hidden="true" />
            </IconButton>
            <span>
              {shortDayLabel(start)} – {shortDayLabel(dateFromDayKey(range.to))}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                change(presetRange("next7", now, weekStart));
                setSelected(undefined);
              }}
            >
              Today
            </Button>
            <DateRangeControl kind="upcoming" now={now} range={range} onChange={change} />
          </div>
          {!grouped && (
            <div className="tsk-week-strip" ref={stripRoot}>
              {strip.map((day) => (
                <DayCell
                  key={day.dayKey}
                  dayKey={day.dayKey}
                  className="tsk-day-cell"
                  data-day-key={day.dayKey}
                  today={day.isToday}
                  weekday={day.date.toLocaleDateString(readerLocale(), { weekday: "short" })}
                  count={day.count}
                  aria-current={day.isToday ? "date" : undefined}
                  aria-pressed={selected === day.dayKey}
                  aria-label={dayCellName(day.date, day.dayOfMonth, day.count)}
                  onClick={() => {
                    setSelected(day.dayKey);
                    const heading = root.current?.querySelector<HTMLElement>(
                      `h2[data-day-key="${day.dayKey}"]`,
                    );
                    heading?.scrollIntoView?.({ block: "start", behavior: "instant" });
                    heading?.focus({ preventScroll: true });
                  }}
                >
                  <strong>{day.dayOfMonth}</strong>
                </DayCell>
              ))}
            </div>
          )}
        </nav>
      }
    >
      <GroupedTasks rows={[...overdue, ...listed]}>
        <OverdueGroup rows={overdue} heading={heading} />
        <div ref={root}>
          {days.map((day) => (
            <ViewGroup
              key={day.dayKey}
              title={day.label}
              dayKey={day.dayKey}
              rows={day.tasks}
              container={{ kind: "day", dayKey: day.dayKey }}
            >
              {project && (
                <AddTaskRow
                  project={project}
                  due={{ date: dateFromDayKey(day.dayKey), allDay: day.dayKey }}
                />
              )}
            </ViewGroup>
          ))}
        </div>
      </GroupedTasks>
    </CrossProjectView>
  );
}
