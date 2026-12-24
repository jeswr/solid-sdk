// AUTHORED-BY Claude Opus 5.6
"use client";
import { AppIcon, LoadingSkeleton } from "@jeswr/suite-ui";
import { CalendarDays, CheckSquare } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import { localZone } from "@/apps/calendar/state/time-zone";
import { dateFromDayKey, localDayKey } from "@/apps/tasks/lib/views/days";
import { dateLocale } from "@/lib/dates";
import type { DomainItem } from "../lib/model/discovery";
import { itemTitle, relativeTime } from "../state/presentation";
import { dueTasks, headline, openIn, recentWork, stillOn, weekEvents } from "../state/today";
import { useHomeSession } from "./home-app";
import { useHomeLabels } from "./use-home-labels";

const MAX_EVENTS = 5;
const MAX_TASKS = 6;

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

function Events({
  items,
  now,
  partial,
}: {
  items: readonly DomainItem[];
  now: Date;
  partial: boolean;
}) {
  const { storageUrl } = useHomeSession();
  const today = localDayKey(now);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the week changes with the day only
  const week = useMemo(() => weekEvents(items, now, localZone()), [items, today]);
  const events = week.events.filter((event) => stillOn(event, now));
  const shown = headline(events, MAX_EVENTS);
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
      {partial || week.unread ? (
        <p className="hm-muted">{NOT_ALL_READ}</p>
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
                    <Link href={openIn(event.item, storageUrl).href}>{event.title}</Link>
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
  items,
  now,
  partial,
}: {
  items: readonly DomainItem[];
  now: Date;
  partial: boolean;
}) {
  const { storageUrl } = useHomeSession();
  const today = localDayKey(now);
  // biome-ignore lint/correctness/useExhaustiveDependencies: due and overdue change with the day only
  const tasks = useMemo(() => dueTasks(items, now), [items, today]);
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
        <p className="hm-muted">{NOT_ALL_READ}</p>
      ) : tasks.length ? null : (
        <p className="hm-muted">Nothing due today.</p>
      )}
      {tasks.length ? (
        <ul>
          {tasks.slice(0, MAX_TASKS).map((task) => (
            <li key={task.item.url}>
              <span className={task.overdue ? "hm-today-when hm-warning" : "hm-today-when"}>
                {task.overdue ? dayName(task.day, now) : task.due ? clock(task.due) : "Today"}
              </span>
              <span className="hm-today-what">
                <Link href={openIn(task.item, storageUrl).href}>{task.title}</Link>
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

/** Home's first screen: what is on, what is due, and what changed last. */
export function HomeToday({
  items,
  status,
  partial,
  now: time,
}: {
  items: readonly DomainItem[];
  status: "loading" | "ready" | "error" | "offline";
  /** Something failed to load or was left out, so an empty list proves nothing. */
  partial: boolean;
  now: number;
}) {
  const labels = useHomeLabels();
  const { storageUrl } = useHomeSession();
  const now = useMemo(() => new Date(time), [time]);
  const recent = useMemo(() => recentWork(items, storageUrl), [items, storageUrl]);
  if (status === "loading" && !items.length)
    return <LoadingSkeleton preset="detail" count={4} label="Loading your day" />;
  // Nothing was read at all: the domain below says why and offers the retry.
  if (status !== "ready" && !items.length) return null;
  return (
    <>
      <section className="hm-today" aria-label="Today">
        <Events items={items} now={now} partial={partial} />
        <Tasks items={items} now={now} partial={partial} />
      </section>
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
