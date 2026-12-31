// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  Button,
  EmptyState,
  Input,
  LoadingSkeleton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  renderAsync,
  toast,
} from "@jeswr/suite-ui";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { dateLocale } from "@/lib/dates";
import { useHorizontalStep } from "@/lib/horizontal-step";
import { movedOn } from "@/shell/focus-keeper";
import { layoutAllDayEvents, layoutTimeGrid } from "../lib/layout";
import { useCalendarState, useCalendars, useEventsInRange } from "../state/calendar-context";
import { columnAt, dayDistance, PX_PER_MINUTE, pointerMinutes } from "../state/drag";
import {
  layoutMonth,
  monthBarLabel,
  monthEventRange,
  monthRangeLabel,
} from "../state/month-layout";
import { findEvent, findReturnPlace, savedPlace } from "../state/return-focus";
import {
  FIRST_SEARCH_DAY,
  LAST_SEARCH_DAY,
  type SearchDay,
  searchEvents,
  searchRange,
} from "../state/search";
import { secondZoneColumn, useSecondZone } from "../state/second-zone";
import { type DueTask, useDueTasks } from "../state/task-due";
import { clockLabel, localZone } from "../state/time-zone";
import {
  addDays,
  addMonths,
  agendaGroups,
  type CalendarView,
  calendarHref,
  dateKey,
  eventTime,
  isReadOnly,
  localDate,
  type Occurrence,
  occursOn,
  openingMinute,
  projectTimed,
  recurrenceSummary,
  spansDays,
  stepDate,
  visibleRange,
} from "../state/view";
import { useCalendarNavigation } from "./calendar-app";
import { CalendarEmptyRange, CalendarFirstRun, CalendarLoadError } from "./calendar-states";
import {
  type ActiveDrag,
  CalendarDragProvider,
  type DragOrigin,
  type DragSourceProps,
  useEventDrag,
} from "./event-drag";
import { useCalendarEditing } from "./event-editor";
import { HostedNotice } from "./hosted-events";
import { DayTasks, TaskChip, TasksNotice } from "./task-chips";

/** Scrolls to an event only when some of it is out of sight, past the hours and the days. */
function bringIntoSight(target: HTMLElement) {
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const behavior = still ? "auto" : "smooth";
  const at = target.getBoundingClientRect();
  const edges = (selector: string) =>
    document.querySelector<HTMLElement>(selector)?.getBoundingClientRect();
  const page = edges("#main-content");
  const bottom = Math.min(page?.bottom ?? window.innerHeight, window.innerHeight);
  const grid = target.closest<HTMLElement>(".cal-time-scroll");
  if (!grid) {
    if (at.top < (page?.top ?? 0) || at.bottom > bottom)
      target.scrollIntoView({ block: "center", inline: "nearest", behavior });
    return;
  }
  // The grid alone moves, so that a phone's dates and views stay where they are.
  const area = grid.getBoundingClientRect();
  const left = edges(".cal-time-scroll .cal-hour-gutter")?.right ?? area.left;
  const top = edges(".cal-time-scroll .cal-all-day")?.bottom ?? area.top;
  const low = Math.min(area.bottom, bottom);
  // The all-day row is always in sight.
  const hidden = !target.closest(".cal-all-day") && (at.top < top || at.bottom > low);
  const down = hidden ? Math.min(at.top - top, (at.top + at.bottom - top - low) / 2) : 0;
  const across = at.left < left ? at.left - left : Math.max(0, at.right - area.right);
  if (down || across) grid.scrollBy({ top: down, left: across, behavior });
}
export function EventButton({
  event,
  style,
  className = "",
  tabIndex,
  compact = false,
  accessibleName,
  day,
  drag,
  resizable = false,
  note,
  chip = false,
}: {
  event: Occurrence;
  style?: CSSProperties;
  className?: string;
  tabIndex?: number;
  compact?: boolean;
  accessibleName?: string;
  day?: () => HTMLElement | undefined;
  /** Pointer drag handlers; the keyboard alternative is the Edit dialog. */
  drag?: DragSourceProps | undefined;
  /** Show the bottom-edge resize grip (the final segment of a timed event). */
  resizable?: boolean;
  /** Said after the time, such as how a series in search results repeats. */
  note?: string | undefined;
  /** One line in the month: when it starts, then what it is. */
  chip?: boolean;
}) {
  const { openEvent } = useCalendarState();
  return (
    <button
      {...drag}
      type="button"
      className={`cal-event ${className}`}
      data-occurrence={event.id}
      style={{ ...style, "--cal-colour": event.calendar.colour } as CSSProperties}
      tabIndex={tabIndex}
      title={`${event.data.name} · ${eventTime(event.data)} · ${event.calendar.title}`}
      aria-label={
        accessibleName ??
        `${event.data.name}, ${eventTime(event.data)}, ${event.calendar.title}${note ? `, ${note}` : ""}`
      }
      onClick={(e) => openEvent(event, e.currentTarget, day?.())}
    >
      <span className="cal-event-title">
        {chip && <span className="cal-chip-time">{eventTime(event.data).split("–")[0]} </span>}
        <bdi>{event.data.name}</bdi>
        {compact && `, ${eventTime(event.data).split("–")[0]}`}
      </span>
      {/* Separates the title from the time in the button's text, as its aria-label does. */}
      {!compact && " "}
      {!compact && (
        <span className="cal-event-time">
          {eventTime(event.data)} · {event.calendar.title}
          {note && ` · ${note}`}
        </span>
      )}
      {resizable && !isReadOnly(event.calendar) && (
        <span className="cal-resize-handle" aria-hidden="true" />
      )}
    </button>
  );
}
/** The live preview of a drag's target; hidden from assistive technology (announced on drop). */
function DragGhost({
  drag,
  style,
  compact = false,
}: {
  drag: ActiveDrag;
  style?: CSSProperties;
  compact?: boolean;
}) {
  const time = eventTime(drag.preview);
  return (
    <div
      className={`cal-drag-ghost${compact ? " cal-compact-event" : ""}`}
      aria-hidden="true"
      style={{ ...style, "--cal-ghost": drag.occurrence.calendar.colour } as CSSProperties}
    >
      <span className="cal-event-title">
        <bdi>{drag.occurrence.data.name}</bdi>
        {compact && `, ${time.split("–")[0]}`}
      </span>
      {!compact && <span className="cal-event-time">{time}</span>}
    </div>
  );
}
/** ", 2 events, 1 task" after a day's name; nothing for an empty day. */
function countLabel(events: number, tasks: number): string {
  const count = (n: number, thing: string) => (n ? `, ${n} ${thing}${n === 1 ? "" : "s"}` : "");
  return count(events, "event") + count(tasks, "task");
}
function MonthView({ events, tasks }: { events: Occurrence[]; tasks: DueTask[] }) {
  const horizontal = useHorizontalStep();
  const { date, navigate, weekStart } = useCalendarNavigation();
  const editing = useCalendarEditing();
  const value = localDate(date);
  const [focused, setFocused] = useState(date);
  const [agendaDay, setAgendaDay] = useState(date);
  const [phone, setPhone] = useState(false);
  const root = useRef<HTMLTableElement>(null);
  const [limit, setLimit] = useState(2);
  const year = value.getFullYear();
  const month = value.getMonth() + 1;
  // Not on every render: focus moves and each pointer move of a drag re-render this view.
  const weeks = useMemo(
    () => layoutMonth(events, year, month, weekStart, limit, tasks),
    [events, year, month, weekStart, limit, tasks],
  );
  const { focusRequest, selected, closeEvent, savedEvent } = useCalendarState();
  const drag = useEventDrag();
  const ghost = drag?.active?.surface === "month" ? drag.active : undefined;
  // The month cell under the pointer; dragging keeps the time of day and the event's span.
  const dayAt = (x: number, y: number) =>
    [...(root.current?.querySelectorAll<HTMLElement>("[data-day]") ?? [])].find((cell) => {
      const rect = cell.getBoundingClientRect();
      return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom;
    })?.dataset.day;
  const monthOrigin =
    (fallback: string): DragOrigin =>
    (x0, y0) => {
      const from = dayAt(x0, y0) ?? fallback;
      return (x, y) => {
        const day = dayAt(x, y);
        return day ? { days: dayDistance(from, day), minutes: 0 } : undefined;
      };
    };
  // Before the first paint: a phone must never show (or expose to assistive technology) the
  // desktop grid's bars and chips, even for one frame (PR 616 review F10).
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const resize = () => {
      const compact = window.innerWidth < 640;
      const height = element.querySelector(".cal-month-day")?.getBoundingClientRect().height ?? 100;
      setPhone(compact);
      setLimit(compact ? 2 : Math.max(2, Math.floor((height - 62) / 26)));
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    window.addEventListener("resize", resize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, []);
  useEffect(() => {
    const request = focusRequest.current;
    if (request?.view === "month") {
      const target = root.current?.querySelector<HTMLElement>(`[data-day="${request.date}"]`);
      if (target) {
        target.focus();
        setFocused(request.date);
        focusRequest.current = undefined;
      }
    } else setFocused(date);
    setAgendaDay(date);
  }, [date, focusRequest]);
  // A phone lists one day under the month: the day of an event just saved is the one to list.
  useEffect(() => {
    if (savedEvent) setAgendaDay(dateKey(savedEvent.start));
  }, [savedEvent]);
  /** Backward traversal leaves the grid: a continued bar earlier in the DOM must not trap it. */
  function leaveGridBackwards(cell: HTMLElement) {
    const table = root.current;
    if (!table) return false;
    const earlierBar = [
      ...(cell.closest("tr")?.querySelectorAll<HTMLElement>("button.cal-month-bar") ?? []),
    ].some((bar) => bar.tabIndex === 0 && !cell.contains(bar));
    if (!earlierBar) return false;
    const before = [
      ...document.querySelectorAll<HTMLElement>(
        "a[href], button, input, select, textarea, summary, [tabindex]",
      ),
    ].filter(
      (element) =>
        element.tabIndex >= 0 &&
        !(element as HTMLButtonElement).disabled &&
        !table.contains(element) &&
        !element.contains(table) &&
        table.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_PRECEDING,
    );
    // Walk back to the nearest element that really takes focus (hidden, inert and collapsed
    // ones silently ignore focus()); only claim the key when focus moved.
    for (let index = before.length - 1; index >= 0; index--) {
      const candidate = before[index] as HTMLElement;
      candidate.focus();
      if (document.activeElement === candidate) return true;
    }
    if (before.length) return false;
    (document.activeElement as HTMLElement | null)?.blur();
    return true;
  }
  function onKey(event: KeyboardEvent, key: string) {
    if (
      event.key === "Tab" &&
      event.shiftKey &&
      !phone &&
      event.target === event.currentTarget &&
      leaveGridBackwards(event.currentTarget as HTMLElement)
    ) {
      event.preventDefault();
      return;
    }
    if (
      event.key === "Tab" &&
      !phone &&
      (event.target instanceof HTMLButtonElement ||
        (event.target as HTMLElement).classList.contains("cal-task"))
    ) {
      const cell = root.current?.querySelector<HTMLElement>(`[data-day="${focused}"]`);
      const bars = [
        ...(cell?.closest("tr")?.querySelectorAll<HTMLButtonElement>("button.cal-month-bar") ?? []),
      ].filter((button) => button.tabIndex === 0);
      const buttons: HTMLElement[] = [
        ...bars,
        ...(cell?.querySelectorAll<HTMLElement>(".cal-month-chip, .cal-task, .cal-more") ?? []),
      ];
      const index = buttons.indexOf(event.target as HTMLElement);
      // Portal content keeps its own focus scope.
      if (index < 0) return;
      const next = buttons[index + (event.shiftKey ? -1 : 1)];
      if (next) {
        event.preventDefault();
        next.focus();
      } else if (event.shiftKey) {
        event.preventDefault();
        cell?.focus();
      } else if (key !== focused) {
        // Start native forward traversal after the focused day, skipping its earlier bar.
        cell?.focus();
      }
      return;
    }
    if (event.target instanceof HTMLButtonElement || event.target instanceof HTMLAnchorElement)
      return;
    let next: string;
    const step = horizontal(event.key);
    if (step) next = addDays(key, step);
    else if (event.key === "ArrowDown") next = addDays(key, 7);
    else if (event.key === "ArrowUp") next = addDays(key, -7);
    else if (event.key === "Home")
      next = addDays(key, -((localDate(key).getDay() - weekStart + 7) % 7));
    else if (event.key === "End")
      next = addDays(key, 6 - ((localDate(key).getDay() - weekStart + 7) % 7));
    else if (event.key === "PageUp" || event.key === "PageDown")
      next = stepDate("month", key, event.key === "PageUp" ? -1 : 1);
    else if (event.key === "Tab" && !event.shiftKey && !phone) {
      // A continued bar lives in its first cell; Tab must also reach it from later days.
      const week = weeks.find((week) => key >= week.startDate && key < addDays(week.startDate, 7));
      const bar = week?.bars.find((bar) => occursOn(bar.event.data, key));
      const first =
        bar &&
        root.current
          ?.querySelector(`[data-day="${key}"]`)
          ?.closest("tr")
          ?.querySelector<HTMLButtonElement>(`button[data-occurrence="${CSS.escape(bar.id)}"]`);
      if (first) {
        event.preventDefault();
        first.focus();
      }
      return;
    } else if (event.key === "Enter") {
      event.preventDefault();
      editing?.openQuick(key, addDays(key, 1), event.currentTarget as HTMLElement);
      return;
    } else return;
    event.preventDefault();
    setFocused(next);
    const target = root.current?.querySelector<HTMLElement>(`[data-day="${next}"]`);
    if (
      target &&
      !["PageUp", "PageDown"].includes(event.key) &&
      next.slice(0, 7) === date.slice(0, 7)
    )
      target.focus();
    else {
      focusRequest.current = { view: "month", date: next, slot: 0 };
      navigate(next, "month");
    }
  }
  const agendaLabel = new Intl.DateTimeFormat(dateLocale(), { dateStyle: "full" }).format(
    localDate(agendaDay),
  );
  const dayTasks = tasks.filter((task) => dateKey(task.due) === agendaDay);
  return (
    <>
      <table
        ref={root}
        // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: this table implements the ARIA grid keyboard pattern
        role="grid"
        className="cal-month"
        aria-label="Month calendar"
        style={{ "--cal-weeks": weeks.length } as CSSProperties}
      >
        <tbody>
          <tr className="cal-weekdays">
            {(weeks[0]?.days ?? []).map((cell) => (
              <th scope="col" key={cell.date}>
                {new Intl.DateTimeFormat(dateLocale(), { weekday: "short" }).format(
                  localDate(cell.date),
                )}
              </th>
            ))}
          </tr>
          {weeks.map((week) => (
            <tr className="cal-month-week" key={week.startDate}>
              {week.days.map((cell) => {
                const dayEvents = cell.events;
                const target = ghost && occursOn(ghost.preview, cell.date);
                const label = new Intl.DateTimeFormat(dateLocale(), { dateStyle: "full" }).format(
                  localDate(cell.date),
                );
                return (
                  <td
                    // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: focusable cell in an interactive ARIA grid
                    role="gridcell"
                    key={cell.date}
                    className="cal-month-day"
                    style={{ "--cal-bar-lanes": cell.barLanes } as CSSProperties}
                    data-outside={!cell.inMonth || undefined}
                    data-today={cell.date === dateKey(new Date()) || undefined}
                    data-day={cell.date}
                    aria-selected={phone ? cell.date === agendaDay : undefined}
                    // On desktop the cell is named by its date and how much is on it, not by every
                    // bar and chip. The phone layout keeps the content name of "Show events".
                    aria-label={
                      phone ? undefined : label + countLabel(dayEvents.length, cell.due.length)
                    }
                    data-drop-target={target || undefined}
                    tabIndex={cell.date === focused ? 0 : -1}
                    onFocus={(event) => {
                      const bar = week.bars.find(
                        (bar) => bar.id === (event.target as HTMLElement).dataset.occurrence,
                      );
                      if (
                        !bar ||
                        !occursOn(bar.event.data, focused) ||
                        focused < week.startDate ||
                        focused >= addDays(week.startDate, 7)
                      ) {
                        setFocused(cell.date);
                        if (phone && event.target === event.currentTarget) setAgendaDay(cell.date);
                      }
                    }}
                    onKeyDown={(event) => onKey(event, cell.date)}
                    onClick={(event) => {
                      if (event.target === event.currentTarget) {
                        if (phone) setAgendaDay(cell.date);
                        else
                          editing?.openQuick(cell.date, addDays(cell.date, 1), event.currentTarget);
                      }
                    }}
                  >
                    <span className="sr-only">{label}</span>
                    {phone ? (
                      <button
                        type="button"
                        className="cal-month-open"
                        tabIndex={-1}
                        aria-controls="cal-month-agenda"
                        onClick={(event) => {
                          setAgendaDay(cell.date);
                          setFocused(cell.date);
                          // The address follows, so New event, Back and a reload use this day.
                          if (cell.inMonth && cell.date !== date) navigate(cell.date);
                          // Keep focus on the grid cell, where the arrow keys work; this
                          // button is not a keyboard stop and ignores them.
                          event.currentTarget.closest<HTMLElement>("td")?.focus();
                        }}
                      >
                        {/* Named by its content so the visible day number stays part of the accessible name. */}
                        <span className="sr-only">Show events on {label}</span>
                        <span className="cal-day-number" aria-hidden="true">
                          {cell.dayOfMonth}
                        </span>
                        <span className="cal-month-dots" aria-hidden="true">
                          {dayEvents.slice(0, 3).map((event) => (
                            <span
                              key={event.id}
                              className="cal-month-dot"
                              style={{ backgroundColor: event.calendar.colour }}
                            />
                          ))}
                          {cell.due.length > 0 && <span className="cal-month-dot cal-task-dot" />}
                        </span>
                        <span className="sr-only">
                          {countLabel(dayEvents.length, cell.due.length)}
                        </span>
                      </button>
                    ) : (
                      <Link
                        tabIndex={-1}
                        href={calendarHref("day", cell.date)}
                        className="cal-day-number"
                        aria-label={`Open ${label}`}
                      >
                        {cell.dayOfMonth}
                      </Link>
                    )}
                    {!phone &&
                      week.bars
                        .filter((bar) => bar.column === cell.column)
                        .map((bar) => (
                          <EventButton
                            key={bar.id}
                            event={bar.event}
                            accessibleName={`${monthBarLabel(bar.event.data)}, ${bar.event.calendar.title}`}
                            className={`cal-month-bar${bar.continuesBefore ? " cal-continues-before" : ""}${bar.continuesAfter ? " cal-continues-after" : ""}`}
                            style={
                              {
                                "--cal-bar-span": bar.span,
                                "--cal-event-lane": bar.lane,
                              } as CSSProperties
                            }
                            tabIndex={
                              occursOn(bar.event.data, focused) &&
                              focused >= week.startDate &&
                              focused < addDays(week.startDate, 7)
                                ? 0
                                : -1
                            }
                            day={() =>
                              root.current?.querySelector<HTMLElement>(`[data-day="${focused}"]`) ??
                              undefined
                            }
                            drag={drag?.source(bar.event, "month", monthOrigin(cell.date))}
                          />
                        ))}
                    {!phone && (
                      <div className="cal-month-timed">
                        {cell.timed.map((event) => (
                          <EventButton
                            key={event.id}
                            event={event}
                            className="cal-month-chip"
                            chip
                            tabIndex={focused === cell.date ? 0 : -1}
                            drag={drag?.source(event, "month", monthOrigin(cell.date))}
                          />
                        ))}
                        {cell.tasks.map((task) => (
                          <TaskChip
                            key={task.url}
                            task={task}
                            tabIndex={focused === cell.date ? 0 : -1}
                          />
                        ))}
                      </div>
                    )}
                    {target && <DragGhost drag={ghost} />}
                    {cell.hidden > 0 && !phone && (
                      <Popover>
                        <PopoverTrigger asChild>
                          <button
                            type="button"
                            className="cal-more"
                            tabIndex={focused === cell.date ? 0 : -1}
                            aria-label={`${cell.hidden} more ${cell.due.length > cell.tasks.length ? "events and tasks" : "events"} on ${label}`}
                          >{`+${cell.hidden} more`}</button>
                        </PopoverTrigger>
                        <PopoverContent
                          className="cal-overflow"
                          aria-label={`Events on ${label}`}
                          onInteractOutside={(event) => {
                            if (selected) event.preventDefault();
                          }}
                          onEscapeKeyDown={(event) => {
                            if (selected) {
                              event.preventDefault();
                              closeEvent();
                            }
                          }}
                        >
                          <h2>{label}</h2>
                          <Link href={calendarHref("day", cell.date)}>Open day</Link>
                          {dayEvents.map((event) => (
                            <EventButton
                              key={event.id}
                              event={event}
                              day={() =>
                                root.current?.querySelector<HTMLElement>(
                                  `[data-day="${cell.date}"]`,
                                ) ?? undefined
                              }
                            />
                          ))}
                          {cell.due.map((task) => (
                            <TaskChip key={task.url} task={task} />
                          ))}
                        </PopoverContent>
                      </Popover>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {phone && (
        <section
          id="cal-month-agenda"
          className="cal-month-agenda"
          aria-label={`Events on ${agendaLabel}`}
        >
          <h2 aria-live="polite">{agendaLabel}</h2>
          {events
            .filter((event) => occursOn(event.data, agendaDay))
            .map((event) => (
              <EventButton
                key={event.id}
                event={event}
                // Mirrors the visible "time · calendar" text so the name contains it; the range follows.
                accessibleName={`${event.data.name}, ${eventTime(event.data)} · ${event.calendar.title}, ${monthRangeLabel(event.data)}`}
                day={() =>
                  root.current?.querySelector<HTMLElement>(`[data-day="${agendaDay}"]`) ?? undefined
                }
              />
            ))}
          {dayTasks.map((task) => (
            <TaskChip key={task.url} task={task} />
          ))}
          {!dayTasks.length && !events.some((event) => occursOn(event.data, agendaDay)) && (
            <p className="cal-muted">Nothing planned</p>
          )}
          <Link href={calendarHref("day", agendaDay)}>Open day</Link>
        </section>
      )}
    </>
  );
}
const longDay = (day: string) =>
  new Intl.DateTimeFormat(dateLocale(), { weekday: "long", day: "numeric", month: "long" }).format(
    localDate(day),
  );
const slotTime = (slot: number) =>
  `${String(Math.floor(slot / 2)).padStart(2, "0")}:${slot % 2 ? "30" : "00"}`;
/**
 * Drag over empty half-hours to choose a new event's length. Mouse and pen only: on touch the
 * same movement scrolls. A press without a drag stays a click, which opens an hour.
 */
function useSlotDrag(finish: (day: string, from: number, to: number, anchor: HTMLElement) => void) {
  const [range, setRange] = useState<{ day: string; from: number; to: number }>();
  const stop = useRef<() => void>(undefined);
  useEffect(() => () => stop.current?.(), []);
  return {
    range,
    begin: (event: ReactPointerEvent<HTMLElement>, day: string, slot: number) => {
      if (event.button !== 0 || event.pointerType === "touch" || !event.isPrimary) return;
      const anchor = event.currentTarget;
      const y0 = event.clientY;
      let current: { day: string; from: number; to: number } | undefined;
      const move = (next: PointerEvent) => {
        if (!current && Math.abs(next.clientY - y0) < 8) return;
        // Measured from the pressed cell, which moves with the grid when it scrolls.
        const offset = next.clientY - anchor.getBoundingClientRect().top;
        const other = Math.max(0, Math.min(47, slot + Math.floor(offset / 24)));
        current = { day, from: Math.min(slot, other), to: Math.max(slot, other) };
        setRange(current);
      };
      const end = (chosen: boolean) => {
        stop.current?.();
        setRange(undefined);
        if (chosen && current && current.to > current.from)
          finish(current.day, current.from, current.to, anchor);
      };
      const up = () => end(true);
      const cancel = () => end(false);
      const key = (pressed: globalThis.KeyboardEvent) => {
        if (pressed.key === "Escape") cancel();
      };
      stop.current = () => {
        removeEventListener("pointermove", move);
        removeEventListener("pointerup", up);
        removeEventListener("pointercancel", cancel);
        removeEventListener("keydown", key);
      };
      addEventListener("pointermove", move);
      addEventListener("pointerup", up);
      addEventListener("pointercancel", cancel);
      addEventListener("keydown", key);
    },
  };
}
/** Rows of the all-day band, and how many tasks a day shows in it. */
const BAND_ROW = 26;
const DAY_TASKS = 3;
function TimeView({
  events,
  tasks,
  view,
}: {
  events: Occurrence[];
  tasks: DueTask[];
  view: "week" | "day";
}) {
  const { date, navigate, weekStart } = useCalendarNavigation();
  const editing = useCalendarEditing();
  const openSlot = (day: string, slot: number, anchor: HTMLElement) => {
    const start = localDate(day);
    start.setMinutes(slot * 30);
    editing?.openQuick(start, new Date(+start + 3600000), anchor);
  };
  const slotDrag = useSlotDrag((day, from, to, anchor) => {
    const start = localDate(day);
    start.setMinutes(from * 30);
    const end = localDate(day);
    end.setMinutes((to + 1) * 30);
    editing?.openQuick(start, end, anchor);
  });
  const range = visibleRange(view, date, weekStart);
  const count = view === "week" ? 7 : 1;
  const days = Array.from({ length: count }, (_, i) => addDays(range.from, i));
  const projected = projectTimed(events, range.from, count);
  // Collision intervals include the 24px target at 0.8px per minute.
  const placements = layoutTimeGrid(
    projected.map((event) => ({
      ...event,
      endMinute: Math.min(1440, Math.max(event.endMinute, event.startMinute + 30)),
    })),
    count,
  );
  /** What a half-hour of the grid is taken by. */
  const eventsAt = (day: number, slot: number) =>
    projected
      .filter((e) => e.day === day && e.startMinute < (slot + 1) * 30 && e.endMinute > slot * 30)
      .map((e) => e.event.data.name);
  const allDay = events.filter((e) => spansDays(e.data));
  const bars = layoutAllDayEvents(
    allDay.map((event) => ({ id: event.id, ...monthEventRange(event.data) })),
    range.from,
    count,
  );
  // A day's tasks go under its own events, so a long event elsewhere does not push them down.
  const bands = days.map((day, index) => ({
    day,
    lanes: bars.bars.reduce(
      (lanes, bar) =>
        bar.column <= index && index < bar.column + bar.span
          ? Math.max(lanes, bar.lane + 1)
          : lanes,
      0,
    ),
    tasks: tasks.filter((task) => dateKey(task.due) === day),
  }));
  const bandRows = Math.max(
    1,
    ...bands.map(({ lanes, tasks: due }) => lanes + Math.min(due.length, DAY_TASKS)),
  );
  const [focus, setFocus] = useState({ day: date, slot: 14 });
  const [eventMode, setEventMode] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const { focusRequest, session } = useCalendarState();
  const [secondZone] = useSecondZone(session.webId);
  // The column follows the selected day; a clock change elsewhere in the week is noted.
  const second = secondZoneColumn(days, date, secondZone);
  const secondHours = second?.hours;
  const gutter = secondHours ? 96 : 48;
  const drag = useEventDrag();
  const ghost = drag?.active && drag.active.surface !== "month" ? drag.active : undefined;
  const ghostSegments =
    ghost?.surface === "time"
      ? projectTimed([{ ...ghost.occurrence, data: ghost.preview }], range.from, count)
      : [];
  const ghostBar =
    ghost?.surface === "all-day"
      ? layoutAllDayEvents(
          [{ id: ghost.occurrence.id, ...monthEventRange(ghost.preview) }],
          range.from,
          count,
        ).bars[0]
      : undefined;
  const columns = () =>
    Array.from(grid.current?.querySelectorAll<HTMLElement>("[data-event-day]") ?? [], (column) =>
      column.getBoundingClientRect(),
    );
  // Columns follow the pointer (scrolling included); minutes follow its vertical travel.
  const timeOrigin: DragOrigin = (x0, y0) => {
    const from = columnAt(x0, columns());
    const top = scroll.current?.scrollTop ?? 0;
    return (x, y) => ({
      days: columnAt(x, columns()) - from,
      minutes: pointerMinutes(y - y0 + (scroll.current?.scrollTop ?? 0) - top),
    });
  };
  const allDayOrigin: DragOrigin = (x0) => {
    const from = columnAt(x0, columns());
    return (x) => ({ days: columnAt(x, columns()) - from, minutes: 0 });
  };
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);
  // Open near now, or near the first event, with the chosen day in sight on a narrow screen.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the first layout is scrolled; later changes keep the person's place
  useLayoutEffect(() => {
    const element = scroll.current;
    if (!element) return;
    element.scrollTop = openingMinute(events, days, new Date()) * PX_PER_MINUTE;
    const column = columns()[days.indexOf(date)];
    if (column && element.scrollWidth > element.clientWidth)
      element.scrollLeft = days.indexOf(date) * column.width;
  }, []);
  useEffect(() => {
    const request = focusRequest.current;
    if (request?.view === view) {
      const target = grid.current?.querySelector<HTMLElement>(
        `[data-slot="${request.date}:${request.slot}"]`,
      );
      if (target) {
        target.focus();
        setFocus({ day: request.date, slot: request.slot });
        focusRequest.current = undefined;
      }
    }
  }, [focusRequest, view]);
  function move(event: KeyboardEvent, day: string, slot: number) {
    let nextDay = day;
    let nextSlot = slot;
    if (event.key === "ArrowDown") nextSlot = Math.min(47, slot + 1);
    else if (event.key === "ArrowUp") nextSlot = Math.max(0, slot - 1);
    else if (event.key === "ArrowLeft") nextDay = addDays(day, -1);
    else if (event.key === "ArrowRight") nextDay = addDays(day, 1);
    else if (event.key === "Enter") {
      event.preventDefault();
      openSlot(day, slot, event.currentTarget as HTMLElement);
      return;
    } else if (event.key === "Tab" && !event.shiftKey) {
      const allDayEvent = bars.bars
        .map((bar) => allDay.find((event) => event.id === bar.id) as Occurrence)
        .find((event) => occursOn(event.data, day));
      const first = allDayEvent
        ? scroll.current?.querySelector<HTMLButtonElement>(
            `[data-occurrence="${CSS.escape(allDayEvent.id)}"]`,
          )
        : grid.current?.querySelector<HTMLButtonElement>(`[data-event-day="${day}"] button`);
      if (first) {
        event.preventDefault();
        first.focus();
      }
      return;
    } else return;
    event.preventDefault();
    setFocus({ day: nextDay, slot: nextSlot });
    const target = grid.current?.querySelector<HTMLElement>(`[data-slot="${nextDay}:${nextSlot}"]`);
    if (target) target.focus();
    else {
      focusRequest.current = { view, date: nextDay, slot: nextSlot };
      navigate(nextDay);
    }
  }
  return (
    <div
      ref={scroll}
      className={`cal-time-scroll cal-time-${view}`}
      style={{ "--cal-gutter": `${gutter}px` } as CSSProperties}
      onFocusCapture={(event) => {
        const target = event.target as HTMLElement;
        if (!target.closest("button.cal-event")) return;
        setEventMode(true);
        // Tab goes on through this event's own day, however the event came to have focus.
        const day = target.closest<HTMLElement>("[data-event-day]")?.dataset.eventDay;
        if (day) setFocus((current) => (current.day === day ? current : { ...current, day }));
      }}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setEventMode(false);
      }}
    >
      <div className="cal-time-content" style={{ minWidth: count * 88 + gutter }}>
        <div
          className="cal-time-header"
          style={{ gridTemplateColumns: `${gutter}px repeat(${count}, minmax(88px, 1fr))` }}
        >
          {second ? (
            <span
              className="cal-zone cal-two-zones"
              {...(second.note ? { title: second.note } : {})}
            >
              <span className="sr-only">{second.label}</span>
              <span className="cal-second-name" title={secondZone} aria-hidden="true">
                {second.names[0]}
              </span>
              <span title={localZone()} aria-hidden="true">
                {second.names[1]}
              </span>
              {second.short && (
                <span className="cal-zone-note" aria-hidden="true">
                  {second.short}
                </span>
              )}
            </span>
          ) : (
            <span className="cal-zone" title={localZone()}>
              Time
            </span>
          )}
          {days.map((day) => (
            <Link
              key={day}
              href={calendarHref("day", day)}
              aria-current={day === dateKey(now) ? "date" : undefined}
            >
              {/* The space keeps the link's name in words: "Wed 23". */}
              <span className="cal-weekday">
                {new Intl.DateTimeFormat(dateLocale(), { weekday: "short" }).format(
                  localDate(day),
                )}{" "}
              </span>
              <span className="cal-header-number">{localDate(day).getDate()}</span>
            </Link>
          ))}
        </div>
        <div className="cal-all-day">
          <span className="cal-gutter-label">All day</span>
          <div className="cal-all-day-events" style={{ height: bandRows * BAND_ROW + 4 }}>
            <div
              className="cal-all-day-slots"
              style={{ gridTemplateColumns: `repeat(${count}, 1fr)` }}
            >
              {days.map((day) => (
                <button
                  type="button"
                  key={day}
                  data-all-day={day}
                  data-today={day === dateKey(now) || undefined}
                  aria-label={`New all-day event on ${longDay(day)}`}
                  onClick={(event) => editing?.openQuick(day, addDays(day, 1), event.currentTarget)}
                />
              ))}
            </div>
            {bars.bars.map((bar) => {
              const event = allDay.find((e) => e.id === bar.id) as Occurrence;
              return (
                <EventButton
                  key={bar.id}
                  event={event}
                  className="cal-all-day-bar"
                  tabIndex={eventMode && occursOn(event.data, focus.day) ? 0 : -1}
                  style={{
                    left: `${bar.left * 100}%`,
                    width: `${bar.width * 100}%`,
                    top: bar.lane * BAND_ROW + 2,
                  }}
                  drag={drag?.source(event, "all-day", allDayOrigin)}
                />
              );
            })}
            {bands.map(
              (band, index) =>
                band.tasks.length > 0 && (
                  <div
                    key={band.day}
                    className="cal-day-tasks"
                    style={{
                      left: `${(index / count) * 100}%`,
                      width: `${100 / count}%`,
                      top: band.lanes * BAND_ROW + 2,
                    }}
                  >
                    <DayTasks tasks={band.tasks} day={longDay(band.day)} limit={DAY_TASKS} />
                  </div>
                ),
            )}
            {ghost && ghostBar && (
              <DragGhost
                drag={ghost}
                style={{
                  left: `${ghostBar.left * 100}%`,
                  width: `${ghostBar.width * 100}%`,
                  top: 2,
                  height: BAND_ROW - 2,
                }}
              />
            )}
          </div>
        </div>
        <div className="cal-time-body" ref={grid}>
          <div className="cal-hour-gutter" aria-hidden="true">
            {Array.from({ length: 24 }, (_, hour) => (
              <span key={String(hour)} style={{ top: hour * 48 }}>
                {secondHours && (
                  <span className="cal-second-hour">
                    {clockLabel(secondHours[hour]?.time ?? "")}
                    {secondHours[hour]?.dayOffset ? (
                      <sup>{secondHours[hour].dayOffset > 0 ? "+1" : "−1"}</sup>
                    ) : null}
                  </span>
                )}
                <span>{clockLabel(slotTime(hour * 2))}</span>
              </span>
            ))}
          </div>
          <table
            // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: this table implements the ARIA grid keyboard pattern
            role="grid"
            className="cal-slots"
            aria-label={`${view === "week" ? "Week" : "Day"} time grid`}
            style={{ gridTemplateColumns: `repeat(${count}, minmax(88px, 1fr))` }}
          >
            <tbody>
              {Array.from({ length: 48 }, (_, slot) => (
                <tr className="cal-slot-row" key={String(slot)}>
                  {days.map((day, index) => (
                    <td
                      // biome-ignore lint/a11y/noNoninteractiveElementToInteractiveRole: focusable cell in an interactive ARIA grid
                      role="gridcell"
                      key={day}
                      className="cal-slot"
                      data-slot={`${day}:${slot}`}
                      tabIndex={!eventMode && focus.day === day && focus.slot === slot ? 0 : -1}
                      aria-label={[
                        longDay(day),
                        clockLabel(slotTime(slot)),
                        ...eventsAt(index, slot),
                      ].join(", ")}
                      onFocus={() => {
                        setFocus({ day, slot });
                        setEventMode(false);
                      }}
                      onKeyDown={(event) => move(event, day, slot)}
                      onClick={(event) => openSlot(day, slot, event.currentTarget)}
                      onPointerDown={(event) => slotDrag.begin(event, day, slot)}
                    />
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <div
            className="cal-event-layer"
            style={{ gridTemplateColumns: `repeat(${count}, minmax(88px, 1fr))` }}
          >
            {days.map((day, index) => (
              <div
                className="cal-event-day"
                data-event-day={day}
                data-today={day === dateKey(now) || undefined}
                key={day}
              >
                {placements
                  .filter((p) => p.day === index)
                  .map((placement) => {
                    const event = projected.find((p) => p.id === placement.id)?.event as Occurrence;
                    const start = event.data.start as Date;
                    const end = event.data.end instanceof Date ? event.data.end : start;
                    return (
                      <EventButton
                        key={placement.id}
                        event={event}
                        className={`cal-timed-event${placement.height * 1152 < 40 ? " cal-compact-event" : ""}`}
                        compact={placement.height * 1152 < 40}
                        tabIndex={eventMode && focus.day === day ? 0 : -1}
                        style={{
                          left: `${placement.left * 100}%`,
                          width: `calc(${placement.width * 100}% - 3px)`,
                          top: placement.top * 1152,
                          height: Math.max(24, placement.height * 1152),
                        }}
                        drag={drag?.source(event, "time", timeOrigin)}
                        resizable={dateKey(new Date(Math.max(+start, +end - 1))) === day}
                      />
                    );
                  })}
                {slotDrag.range?.day === day && (
                  <div
                    className="cal-drag-ghost"
                    aria-hidden="true"
                    style={{
                      top: slotDrag.range.from * 24,
                      height: (slotDrag.range.to - slotDrag.range.from + 1) * 24,
                    }}
                  >
                    New event
                  </div>
                )}
                {ghost &&
                  ghostSegments
                    .filter((segment) => segment.day === index)
                    .map((segment) => (
                      <DragGhost
                        key={segment.id}
                        drag={ghost}
                        compact={(segment.endMinute - segment.startMinute) * PX_PER_MINUTE < 40}
                        style={{
                          top: segment.startMinute * PX_PER_MINUTE,
                          height: Math.max(
                            24,
                            (segment.endMinute - segment.startMinute) * PX_PER_MINUTE,
                          ),
                        }}
                      />
                    ))}
                {day === dateKey(now) && (
                  <div
                    className="cal-now"
                    aria-hidden="true"
                    style={{ top: (now.getHours() * 60 + now.getMinutes()) * 0.8 }}
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
export function Agenda({
  events,
  tasks,
  from,
  to,
  incomplete,
}: {
  events: Occurrence[];
  tasks: DueTask[];
  from: string;
  to: string;
  incomplete: boolean;
}) {
  const groups = agendaGroups(events, from, to, tasks);
  return (
    <div className="cal-agenda">
      {groups.length === 0 && !incomplete && <CalendarEmptyRange from={from} to={to} />}
      {groups.map(({ day, events: dayEvents, tasks: dayTasks }) => (
        <section key={day} data-today={day === dateKey(new Date()) || undefined}>
          <h2>
            {new Intl.DateTimeFormat(dateLocale(), {
              weekday: "long",
              day: "numeric",
              month: "long",
            }).format(localDate(day))}
          </h2>
          {dayEvents.map((event) => (
            <EventButton key={event.id} event={event} />
          ))}
          {dayTasks.map((task) => (
            <TaskChip key={task.url} task={task} />
          ))}
        </section>
      ))}
    </div>
  );
}
const NO_TASKS: DueTask[] = [];
const NO_EVENTS: Occurrence[] = [];
export function CalendarScreen({
  view,
  background = false,
}: {
  view: CalendarView;
  /** Behind the editor, where it never takes focus. */
  background?: boolean;
}) {
  const { date, weekStart } = useCalendarNavigation();
  const [agendaDays, setAgendaDays] = useState(30);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new anchor resets pagination
  useEffect(() => setAgendaDays(30), [date]);
  const range = visibleRange(view, date, weekStart, agendaDays);
  const calendars = useCalendars();
  const { shared, hosted, returnPlace, savedEvent, setSavedEvent, prefs, setPrefs } =
    useCalendarState();
  const state = useEventsInRange(range.from, range.to);
  const root = useRef<HTMLDivElement>(null);
  // Back from the editor: on to the event, or to its day and time, unless the person has moved on.
  // A frame later, because the month first measures itself and then may show less.
  useEffect(() => {
    if (background || !returnPlace.current || state.status !== "ready") return;
    const frame = requestAnimationFrame(() => {
      const place = returnPlace.current;
      returnPlace.current = undefined;
      if (movedOn() && document.activeElement?.id !== "main-content") return;
      const target = place && root.current && findReturnPlace(root.current, place);
      // An event just saved is brought into sight below, all of it.
      if (target) target.focus({ preventScroll: Boolean(savedEvent && target.dataset.occurrence) });
    });
    return () => cancelAnimationFrame(frame);
  }, [background, returnPlace, savedEvent, state.status]);
  // An event just saved is shown where it is, or the message about it says how to get there.
  const router = useRouter();
  useEffect(() => {
    if (background || !savedEvent || state.status !== "ready") return;
    const frame = requestAnimationFrame(() => {
      if (!root.current) return;
      const place = savedPlace(savedEvent, range, prefs.hidden);
      if (place === "gone") {
        setSavedEvent(undefined);
        return;
      }
      const event = findEvent(root.current, savedEvent);
      if (event || place === "here") {
        const { name, start } = savedEvent;
        const loaded = state.events.some(
          ({ data }) => data.name === name && +new Date(data.start) === +new Date(start),
        );
        // Still on its way into the view.
        if (!event && !loaded) return;
        // A full day of the month has it behind "+2 more".
        const target = event ?? findReturnPlace(root.current, savedEvent);
        if (target) {
          bringIntoSight(target);
          if (savedEvent.asked) {
            target.focus({ preventScroll: true });
            // The message it was asked from hands focus back to where it was as it loses it.
            if (document.activeElement !== target) target.focus({ preventScroll: true });
          }
        }
        setSavedEvent(undefined);
        return;
      }
      // Asked for from the message: the view is on its way there.
      if (savedEvent.asked) return;
      const show = () => setSavedEvent({ ...savedEvent, at: Date.now(), asked: true });
      const hidden = place === "hidden";
      const { invite, inviteNote } = savedEvent;
      setSavedEvent(undefined);
      toast(hidden ? "Event saved in a hidden calendar" : "Event saved", {
        description: savedEvent.when,
        duration: 10_000,
        // An event in sight has the same offer in its details.
        ...(invite && {
          cancel: {
            label: "Invite",
            onClick: () => {
              router.push(invite);
              if (inviteNote) toast(inviteNote, { duration: 10_000 });
            },
          },
        }),
        action: {
          label: hidden ? "Show calendar" : "View",
          onClick: () => {
            if (hidden)
              setPrefs((current) => ({
                ...current,
                hidden: current.hidden.filter((url) => url !== savedEvent.calendar),
              }));
            router.push(calendarHref(view, dateKey(savedEvent.start)));
            show();
          },
        },
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [background, savedEvent, setSavedEvent, state, range, prefs.hidden, setPrefs, router, view]);
  const due = useDueTasks(range.from, range.to);
  const tasks = due.status === "ready" ? due.tasks : NO_TASKS;
  return (
    <CalendarDragProvider>
      <div className="cal-screen" ref={root}>
        <CalendarWarnings state={state} />
        <TasksNotice state={due} retry={due.retry} />
        <HostedNotice />
        {renderAsync({
          loading: (calendars.status === "loading" ||
            (calendars.status === "ready" && state.status === "loading")) && (
            <LoadingSkeleton preset="grid" label="Loading events" />
          ),
          error:
            calendars.status === "error" ? (
              <CalendarLoadError error={calendars.error} retry={state.reload} />
            ) : state.status === "error" ? (
              <CalendarLoadError error={state.error} retry={state.reload} />
            ) : undefined,
          empty:
            calendars.status === "ready" &&
            calendars.calendars.length === 0 &&
            calendars.imported.length === 0 &&
            shared.rows.length === 0 &&
            !hosted.calendar &&
            !calendars.warnings.length ? (
              <CalendarFirstRun date={date} view={view} />
            ) : undefined,
          children: () =>
            state.status === "ready" && (
              <>
                <div aria-live="polite" className="sr-only">
                  {state.events.length} events loaded
                </div>
                {view === "month" ? (
                  <MonthView events={state.events} tasks={tasks} />
                ) : view === "agenda" ? (
                  <>
                    <Agenda
                      events={state.events}
                      tasks={tasks}
                      from={range.from}
                      to={range.to}
                      incomplete={Boolean(state.warnings.length)}
                    />
                    <Button
                      className="cal-load-more"
                      variant="outline"
                      onClick={() => setAgendaDays((n) => n + 30)}
                    >
                      Load more
                    </Button>
                  </>
                ) : (
                  <TimeView
                    key={`${view}:${range.from}`}
                    events={state.events}
                    tasks={tasks}
                    view={view}
                  />
                )}
              </>
            ),
        })}
      </div>
    </CalendarDragProvider>
  );
}
/** One status region for every calendar that failed, with one Retry (PR 616 review F8). */
function CalendarWarnings({ state }: { state: ReturnType<typeof useEventsInRange> }) {
  if (state.status !== "ready" || !state.warnings.length) return null;
  return (
    <div className="cal-warning" role="status">
      {[...new Set(state.warnings.map((warning) => warning.title))].map((title) => (
        <p key={title}>{title}.</p>
      ))}
      <p>Some events may be missing. Check your connection and try again.</p>
      <Button variant="ghost" onClick={state.reload}>
        Retry
      </Button>
    </div>
  );
}
function SearchDates({
  query,
  date,
  range,
}: {
  query: string;
  date: string;
  range: ReturnType<typeof searchRange>;
}) {
  const router = useRouter();
  const { from, to } = range;
  const last = addDays(to, -1);
  const [error, setError] = useState("");
  const [firstDay, setFirst] = useState(from);
  const [lastDay, setLast] = useState(last);
  const format = new Intl.DateTimeFormat(dateLocale(), { dateStyle: "medium" });
  const search = (start: string, end: string) => {
    const next = searchRange(date, start, end);
    if (next.error) {
      setError(next.error);
      return;
    }
    router.push(`/calendar/search?${new URLSearchParams({ q: query, from: start, to: end })}`);
  };
  return (
    <div className="cal-search-dates">
      <p className="cal-muted" aria-live="polite">
        Searching events from {format.format(localDate(from))} to {format.format(localDate(last))}
      </p>
      {range.error && <p role="alert">{range.error} Showing the usual dates.</p>}
      <div className="cal-actions">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={from <= FIRST_SEARCH_DAY}
          onClick={() =>
            search(
              addMonths(from, -12) < FIRST_SEARCH_DAY ? FIRST_SEARCH_DAY : addMonths(from, -12),
              addDays(from, -1),
            )
          }
        >
          Earlier year
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={last >= LAST_SEARCH_DAY}
          onClick={() =>
            search(to, to >= "9998-01-01" ? LAST_SEARCH_DAY : addDays(addMonths(to, 12), -1))
          }
        >
          Later year
        </Button>
      </div>
      <details>
        <summary>Choose dates</summary>
        <form
          aria-label="Search dates"
          onSubmit={(event) => {
            event.preventDefault();
            search(firstDay, lastDay);
          }}
        >
          <label className="cal-field" htmlFor="cal-search-from">
            From
            <Input
              id="cal-search-from"
              type="date"
              required
              min={FIRST_SEARCH_DAY}
              max={LAST_SEARCH_DAY}
              value={firstDay}
              onChange={(event) => {
                setFirst(event.target.value);
                setError("");
              }}
            />
          </label>
          <label className="cal-field" htmlFor="cal-search-to">
            To
            <Input
              id="cal-search-to"
              type="date"
              required
              min={FIRST_SEARCH_DAY}
              max={LAST_SEARCH_DAY}
              value={lastDay}
              onChange={(event) => {
                setLast(event.target.value);
                setError("");
              }}
            />
          </label>
          <Button type="submit" size="sm">
            Search dates
          </Button>
        </form>
        {error && <p role="alert">{error}</p>}
      </details>
    </div>
  );
}
export function CalendarSearch() {
  const params = useSearchParams();
  const { date } = useCalendarNavigation();
  const q = params.get("q")?.trim() ?? "";
  const range = searchRange(date, params.get("from"), params.get("to"));
  const { from, to } = range;
  const state = useEventsInRange(from, to);
  const dayFormat = new Intl.DateTimeFormat(dateLocale(), {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const events = state.status === "ready" ? state.events : NO_EVENTS;
  const found = useMemo(() => searchEvents(events, q, new Date()), [events, q]);
  const days = (heading: string, groups: SearchDay[]) =>
    groups.length > 0 && (
      <section>
        <h2>{heading}</h2>
        {groups.map(({ day, events }) => (
          <div className="cal-search-day" key={day}>
            <h3>{dayFormat.format(localDate(day)).replace(",", "")}</h3>
            <div>
              {events.map((event) => (
                <EventButton
                  key={event.id}
                  event={event}
                  note={
                    event.data.recurrence
                      ? recurrenceSummary(event.data.recurrence)
                      : monthRangeLabel(event.data).includes("–")
                        ? monthRangeLabel(event.data)
                        : undefined
                  }
                />
              ))}
            </div>
          </div>
        ))}
      </section>
    );
  if (!q)
    return (
      <p className="cal-search-results">
        Search for an event by its name, its place or what its description says.
      </p>
    );
  return (
    <div className="cal-search-results">
      <SearchDates key={`${from}|${to}`} query={q} date={date} range={range} />
      <CalendarWarnings state={state} />
      <HostedNotice />
      {renderAsync({
        loading: state.status === "loading" && <LoadingSkeleton />,
        error: state.status === "error" && (
          <CalendarLoadError error={state.error} retry={state.reload} />
        ),
        empty: state.status === "ready" && !state.warnings.length && !found.count && (
          <EmptyState variant="no-results" query={q} headingLevel={2} />
        ),
        children: (
          <>
            <p role="status">
              {found.count} {found.count === 1 ? "event" : "events"} found
            </p>
            {state.status === "ready" && Boolean(state.warnings.length) && (
              <p>Search results may be incomplete.</p>
            )}
            {days("Coming up", found.upcoming)}
            {days("Earlier", found.earlier)}
          </>
        ),
      })}
    </div>
  );
}
