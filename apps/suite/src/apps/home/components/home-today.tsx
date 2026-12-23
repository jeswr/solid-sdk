// AUTHORED-BY Claude Opus 5.6
"use client";
import { AppIcon, Button, LoadingSkeleton } from "@jeswr/suite-ui";
import { CalendarDays, CheckSquare } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import { localZone } from "@/apps/calendar/state/time-zone";
import { dateFromDayKey, localDayKey } from "@/apps/tasks/lib/views/days";
import type { DomainItem } from "../lib/model/discovery";
import { itemTitle, relativeTime } from "../state/presentation";
import { dueTasks, openIn, recentWork, type TodayEvent, upcomingEvents } from "../state/today";
import { useHomeSession } from "./home-app";
import { useHomeLabels } from "./use-home-labels";

const MAX_EVENTS = 5;
const MAX_TASKS = 6;

const clock = (date: Date) =>
  date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

function dayName(day: string, now: Date): string {
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (day === localDayKey(now)) return "Today";
  if (day === localDayKey(tomorrow)) return "Tomorrow";
  return dateFromDayKey(day).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

function Events({ events, now }: { events: readonly TodayEvent[]; now: Date }) {
  const { storageUrl } = useHomeSession();
  const today = localDayKey(now);
  const shown = events.slice(0, MAX_EVENTS);
  const days = [...new Set(shown.map((event) => event.day))];
  return (
    <section className="hm-today-card" aria-labelledby="hm-today-events">
      <div className="hm-section-heading">
        <h3 id="hm-today-events">
          <CalendarDays aria-hidden="true" size={18} /> Events
        </h3>
        <Link href="/calendar">Open Calendar</Link>
      </div>
      {events[0]?.day === today ? null : (
        <p className="hm-muted">
          {events.length ? "Nothing more today." : "Nothing on in the next week."}
        </p>
      )}
      {days.map((day) => (
        <div key={day} className="hm-today-day">
          <h4>{dayName(day, now)}</h4>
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
    </section>
  );
}

function Tasks({ items, now }: { items: readonly DomainItem[]; now: Date }) {
  const { storageUrl } = useHomeSession();
  const tasks = useMemo(() => dueTasks(items, now), [items, now]);
  const more = tasks.length - MAX_TASKS;
  return (
    <section className="hm-today-card" aria-labelledby="hm-today-tasks">
      <div className="hm-section-heading">
        <h3 id="hm-today-tasks">
          <CheckSquare aria-hidden="true" size={18} /> Tasks
        </h3>
        <Link href="/tasks/today">Open Tasks</Link>
      </div>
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
      ) : (
        <p className="hm-muted">Nothing due today.</p>
      )}
      {more > 0 ? <Link href="/tasks/today">{more} more due</Link> : null}
    </section>
  );
}

/** Home's first screen: what is on, what is due, and what changed last. */
export function HomeToday({
  items,
  status,
  now: time,
  onRetry,
}: {
  items: readonly DomainItem[];
  status: "loading" | "ready" | "error" | "offline";
  now: number;
  onRetry: () => void;
}) {
  const labels = useHomeLabels();
  const { storageUrl } = useHomeSession();
  const now = useMemo(() => new Date(time), [time]);
  const events = useMemo(() => upcomingEvents(items, now, localZone()), [items, now]);
  const recent = useMemo(() => recentWork(items, storageUrl), [items, storageUrl]);
  if (status === "loading" && !items.length)
    return <LoadingSkeleton preset="detail" count={4} label="Loading your day" />;
  // The domain below explains an unreachable pod; only a day read in full is called empty.
  if (status !== "ready" && !items.length)
    return (
      <section className="hm-today" aria-label="Today">
        <p className="hm-notice" role="status">
          Couldn't load your day.{" "}
          <Button variant="outline" onClick={onRetry}>
            Retry
          </Button>
        </p>
      </section>
    );
  return (
    <>
      <section className="hm-today" aria-label="Today">
        <Events events={events} now={now} />
        <Tasks items={items} now={now} />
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
