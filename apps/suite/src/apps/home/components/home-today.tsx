// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { AppIcon, Button, LoadingSkeleton } from "@jeswr/suite-ui";
import { CalendarDays, CheckSquare, Circle, CircleCheck } from "lucide-react";
import Link from "next/link";
import { lazy, Suspense, useEffect, useMemo } from "react";
import { localZone } from "@/apps/calendar/state/time-zone";
import { dateFromDayKey, localDayKey } from "@/apps/tasks/lib/views/days";
import { usePhone } from "@/apps/tasks/state/use-phone";
import { dateLocale } from "@/lib/dates";
import type { DomainItem } from "../lib/model/discovery";
import { itemTitle, relativeTime } from "../state/presentation";
import { headline, listsOn, recentWork, type TodayLists, todayLists } from "../state/today";
import { copyMisses } from "../state/today-copy";
import { useTickedTasks } from "../state/use-ticked-tasks";
import { useHomeSession } from "./home-app";
import { useHomeLabels } from "./use-home-labels";

const MAX_EVENTS = 5;
/** On a phone the cards are one under the other: today's tasks must be in sight as well. */
const MAX_EVENTS_PHONE = 3;
const MAX_EVENTS_ABOVE_TASKS = 2;
const MAX_TASKS = 6;
const NO_TASKS: TodayLists["tasks"] = [];
/** Tasks' own code, loaded with the first tick. */
const TaskTicker = lazy(() => import("./task-ticker"));

const clock = (date: Date) =>
  date.toLocaleTimeString(dateLocale(), { hour: "numeric", minute: "2-digit" });

function dayName(day: string, now: Date): string {
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (day === localDayKey(now)) return "Today";
  if (day === localDayKey(tomorrow)) return "Tomorrow";
  return dateFromDayKey(day).toLocaleDateString(dateLocale(), {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

/** Says nothing is on only when everything was read. */
const NOT_ALL_READ = "Some of your data couldn't be loaded, so this may be incomplete.";

/** The note that something may be missing, with a way to read it again. */
function NotAllRead({ onRetry }: { onRetry: (() => void) | undefined }) {
  return (
    <div className="hm-today-partial">
      <p className="hm-muted">{NOT_ALL_READ}</p>
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </div>
  );
}

function Events({
  events,
  aboveTasks,
  now,
  partial,
  onRetry,
}: {
  events: TodayLists["events"];
  /** Tasks that are due today follow. */
  aboveTasks: boolean;
  now: Date;
  partial: boolean;
  onRetry: (() => void) | undefined;
}) {
  const today = localDayKey(now);
  const phone = usePhone();
  const shown = headline(
    events,
    !phone ? MAX_EVENTS : aboveTasks ? MAX_EVENTS_ABOVE_TASKS : MAX_EVENTS_PHONE,
  );
  const days = [...new Set(shown.map((event) => event.day))];
  const hidden = events.filter((event) => !shown.includes(event));
  const moreToday = hidden.filter((event) => event.day === today).length;
  return (
    <section className="hm-today-card" aria-labelledby="hm-today-events">
      <div className="hm-section-heading">
        <h2 id="hm-today-events">
          <CalendarDays aria-hidden="true" size={18} /> Events
        </h2>
        <Link href="/calendar">Open Calendar</Link>
      </div>
      {partial ? (
        <NotAllRead onRetry={onRetry} />
      ) : events[0]?.day === today ? null : (
        <p className="hm-muted">
          {events.length ? "Nothing more today." : "Nothing on in the next week."}
        </p>
      )}
      {days.map((day) => (
        <div key={day} className="hm-today-day">
          <h3>{dayName(day, now)}</h3>
          <ul>
            {shown
              .filter((event) => event.day === day)
              .map((event) => (
                <li key={event.key}>
                  <span className="hm-today-when">
                    {event.start ? (event.start < now ? "Now" : clock(event.start)) : "All day"}
                  </span>
                  <span className="hm-today-what">
                    <Link href={event.href}>{event.title}</Link>
                    {event.location ? <span className="hm-muted">{event.location}</span> : null}
                  </span>
                </li>
              ))}
          </ul>
        </div>
      ))}
      {moreToday ? (
        <Link href="/calendar/day">{moreToday} more today</Link>
      ) : hidden.length ? (
        <Link href="/calendar/agenda">{hidden.length} more in the next week</Link>
      ) : null}
    </section>
  );
}

function Tasks({
  tasks,
  ticked,
  onTick,
  now,
  partial,
  onRetry,
}: {
  tasks: TodayLists["tasks"];
  /** The tasks that were ticked here, with the day each was due. */
  ticked: ReadonlyMap<string, string>;
  /** Left out for a saved copy, which can't be changed. */
  onTick: ((task: TodayLists["tasks"][number]) => void) | undefined;
  now: Date;
  partial: boolean;
  onRetry: (() => void) | undefined;
}) {
  const more = tasks.length - MAX_TASKS;
  return (
    <section className="hm-today-card" aria-labelledby="hm-today-tasks">
      <div className="hm-section-heading">
        <h2 id="hm-today-tasks">
          <CheckSquare aria-hidden="true" size={18} /> Tasks
        </h2>
        <Link href="/tasks/today">Open Tasks</Link>
      </div>
      {partial ? (
        <NotAllRead onRetry={onRetry} />
      ) : tasks.length ? null : (
        <p className="hm-muted">Nothing due today.</p>
      )}
      {tasks.length ? (
        <ul>
          {tasks.slice(0, MAX_TASKS).map((task) => (
            <li key={task.url} data-done={ticked.get(task.url) === task.day || undefined}>
              {onTick ? (
                <TaskTick
                  title={task.title}
                  done={ticked.get(task.url) === task.day}
                  onTick={() => onTick(task)}
                />
              ) : null}
              <span className={task.overdue ? "hm-today-when hm-warning" : "hm-today-when"}>
                {task.due && task.day === localDayKey(now)
                  ? clock(task.due)
                  : dayName(task.day, now)}
              </span>
              <span className="hm-today-what">
                <Link href={task.href}>{task.title}</Link>
                {task.overdue ? <span className="hm-warning">Overdue</span> : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {more > 0 ? <Link href="/tasks/today">{more} more due</Link> : null}
    </section>
  );
}

/** The circle that completes a task. Undo is in the message that follows. */
function TaskTick({ title, done, onTick }: { title: string; done: boolean; onTick: () => void }) {
  const Icon = done ? CircleCheck : Circle;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a tick that cannot be taken back here; Undo does that
    <button
      type="button"
      role="checkbox"
      className="hm-today-tick"
      aria-checked={done}
      aria-disabled={done}
      aria-label={`Complete '${title}'`}
      onClick={done ? undefined : onTick}
    >
      <Icon aria-hidden="true" size={22} strokeWidth={1.75} />
    </button>
  );
}

/** Home's first screen: what is on, what is due, and what changed last. */
export function HomeToday({
  items,
  status,
  partial,
  now: time,
  copy,
  save,
  onRetry,
}: {
  items: readonly DomainItem[];
  status: "loading" | "ready" | "error" | "offline";
  /** Something failed to load or was left out, so an empty list proves nothing. */
  partial: boolean;
  now: number;
  /** The lists saved on this device, shown while the pod can't be read at all. */
  copy?: (TodayLists & { savedAt?: number }) | undefined;
  /** Called with the lists each time the pod was read. */
  save?: ((lists: TodayLists) => void) | undefined;
  /** Read everything again; left out while there is no connection. */
  onRetry?: (() => void) | undefined;
}) {
  const labels = useHomeLabels();
  const session = useHomeSession();
  const { storageUrl } = session;
  const now = useMemo(() => new Date(time), [time]);
  const recent = useMemo(() => recentWork(items, storageUrl), [items, storageUrl]);
  const today = localDayKey(now);
  // biome-ignore lint/correctness/useExhaustiveDependencies: expanding series is slow, and what is on this week changes with the day only
  const read = useMemo(
    () => todayLists(items, now, localZone(), storageUrl),
    [items, today, storageUrl],
  );
  const lists = status === "ready" || items.length ? read : copy;
  const shown = useMemo(() => lists && listsOn(lists, now), [lists, now]);
  useEffect(() => {
    if (status === "ready") save?.({ ...read, partial: partial || read.partial });
  }, [status, read, partial, save]);
  const { ticked, tick, settled, reopened } = useTickedTasks(shown?.tasks ?? NO_TASKS);
  if (status === "loading" && !items.length)
    return <LoadingSkeleton preset="detail" count={4} label="Loading your day" />;
  // Nothing was read at all: the domain below says why and offers the retry.
  if (!shown) return null;
  const missing =
    lists === read || !copy
      ? { events: partial || read.partial, tasks: partial }
      : copyMisses(copy, now);
  // What is due today comes before what is on another day.
  const tasksFirst = shown.tasks.length > 0 && shown.events[0]?.day !== today;
  const events = (
    <Events
      key="events"
      events={shown.events}
      aboveTasks={shown.tasks.length > 0 && !tasksFirst}
      now={now}
      partial={missing.events}
      onRetry={missing.tasks ? onRetry : undefined}
    />
  );
  const tasks = (
    <Tasks
      key="tasks"
      tasks={shown.tasks}
      ticked={ticked}
      onTick={lists === read ? tick : undefined}
      now={now}
      partial={missing.tasks}
      onRetry={onRetry}
    />
  );
  return (
    <>
      <section className="hm-today" aria-label="Today">
        {tasksFirst ? [tasks, events] : [events, tasks]}
      </section>
      {ticked.size ? (
        <Suspense>
          <TaskTicker
            session={session}
            asked={ticked}
            onSettled={settled}
            onReopened={reopened}
            onOutdated={() => onRetry?.()}
          />
        </Suspense>
      ) : null}
      {recent.length ? (
        <section className="hm-section" aria-labelledby="hm-recent">
          <h2 id="hm-recent">Pick up where you left off</h2>
          <ul className="hm-recent">
            {recent.map(({ item, app, href }) => (
              <li key={`${item.url} ${item.subject.value}`}>
                <AppIcon app={app} size={32} decorative />
                <span className="hm-today-what">
                  <Link href={href}>{itemTitle(item)}</Link>
                  <span className="hm-muted">
                    {item.dataType ? labels.type(item.dataType) : labels.domain(item.domain)} ·{" "}
                    {relativeTime(item.modified as string, time)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}
