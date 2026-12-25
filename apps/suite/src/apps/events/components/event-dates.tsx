// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  type EventDate,
  eventDates,
  type Invitation,
  nextDate,
  repeatOf,
} from "@jeswr/solid-events";
import { Button } from "@jeswr/suite-ui";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { moment } from "../lib/format";

/** How many more dates each press of "More dates" shows. */
const PAGE = 8;

/** Which date of an event that repeats to show first: the one that is on or comes next, or the
 * last when all are over. Undefined for an event that doesn't repeat. */
export function firstDate(event: Invitation, now = new Date()): EventDate | undefined {
  if (!repeatOf(event)) return undefined;
  const all = { most: Number.POSITIVE_INFINITY };
  return (
    nextDate(event, now) ??
    eventDates(event, all).at(-1) ??
    eventDates(event, { ...all, skipped: true }).at(-1)
  );
}

/**
 * The coming dates of an event that repeats, one of which is picked. Those called off are among
 * them, so that people see that they aren't on. Shows nothing for an event that doesn't repeat.
 */
export function EventDates({
  event,
  day,
  onPick,
  counts,
  now,
  label = "Dates",
  children,
}: {
  /** The whole event, not one of its dates. */
  event: Invitation;
  /** The day picked, as `EventDate.day` has it. */
  day: string | undefined;
  onPick(day: string): void;
  /** What to say under a date, by its day: "5 going". */
  counts?: ReadonlyMap<string, string> | undefined;
  now?: Date | undefined;
  label?: string;
  /** What can be done with the picked date. */
  children?: ReactNode;
}) {
  const id = useId();
  const [shown, setShown] = useState(PAGE);
  // The time it was opened: a date doesn't go while it is being looked at.
  const [opened] = useState(() => now ?? new Date());
  const from = now ?? opened;
  const { dates, more } = useMemo((): { dates: EventDate[]; more?: string | undefined } => {
    if (!repeatOf(event)) return { dates: [] };
    const coming = eventDates(event, { from, most: shown + 1, skipped: true });
    const dates = coming.slice(0, shown);
    // One that is over, or further on than those shown, can still be the one picked.
    if (day && !dates.some((date) => date.day === day)) {
      const picked = eventDates(event, { most: Number.POSITIVE_INFINITY, skipped: true }).find(
        (date) => date.day === day,
      );
      if (picked) dates.push(picked);
      dates.sort((a, b) => +a.start - +b.start);
    }
    return { dates, more: coming[shown]?.day };
  }, [event, from, shown, day]);
  const list = useRef<HTMLDivElement>(null);
  // The button can go once every date is shown, so the first new one takes the keyboard.
  const next = useRef<string>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each press of the button
  useEffect(() => {
    if (!next.current) return;
    list.current?.querySelector<HTMLElement>(`input[value="${next.current}"]`)?.focus();
    next.current = undefined;
  }, [shown]);
  if (!dates.length) return null;
  return (
    <section className="ev-panel ev-dates" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>{label}</h2>
      <div ref={list} className="ev-dates-list" role="radiogroup" aria-labelledby={`${id}-title`}>
        {dates.map((date) => {
          const when = moment(date.start, from, false);
          const about = date.skipped ? "Called off" : counts?.get(date.day);
          return (
            <label key={date.day} className="ev-dates-one" data-off={date.skipped || undefined}>
              <input
                type="radio"
                className="sr-only"
                name={`${id}-date`}
                value={date.day}
                checked={date.day === day}
                onChange={() => onPick(date.day)}
              />
              {date.skipped ? <s>{when}</s> : <span>{when}</span>}
              {about && <small> {about}</small>}
            </label>
          );
        })}
        {more && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              next.current = more;
              setShown(shown + PAGE);
            }}
          >
            More dates
          </Button>
        )}
      </div>
      {children}
    </section>
  );
}
