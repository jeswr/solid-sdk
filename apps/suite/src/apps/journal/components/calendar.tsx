// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { dayKey, type EntryData } from "@jeswr/solid-journal";
import { Button, IconButton } from "@jeswr/suite-ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { dateLocale } from "@/lib/dates";
import { entryHeading } from "../lib/entries";

/** A month of writing. `mini` fits the sidebar; the full size names each day's entry. */
export function JournalCalendar({
  entries,
  timeZone,
  select,
  selected,
  mini = false,
}: {
  entries: readonly EntryData[];
  timeZone: string;
  select: (day: string) => void;
  selected?: string | undefined;
  mini?: boolean;
}) {
  const today = dayKey(new Date(), timeZone);
  const [month, setMonth] = useState(
    () => new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  );
  const written = Map.groupBy(entries, (entry) => dayKey(entry.created, timeZone));
  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const offset = (month.getDay() + 6) % 7;
  const step = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));
  // 1 January 2024 was a Monday.
  const weekdays = Array.from({ length: 7 }, (_, index) =>
    new Date(2024, 0, index + 1).toLocaleDateString(dateLocale(), { weekday: "short" }),
  );
  const prefix = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`;
  return (
    <section
      className={mini ? "jn-mini" : "jn-card"}
      aria-label={mini ? "Month" : "Writing calendar"}
    >
      <div className="jn-row">
        <h2>{month.toLocaleDateString(dateLocale(), { month: "long", year: "numeric" })}</h2>
        <div className="jn-step">
          <IconButton label="Previous month" variant="ghost" onClick={() => step(-1)}>
            <ChevronLeft aria-hidden="true" size={18} />
          </IconButton>
          <IconButton
            label="Next month"
            variant="ghost"
            disabled={prefix >= today.slice(0, 7)}
            onClick={() => step(1)}
          >
            <ChevronRight aria-hidden="true" size={18} />
          </IconButton>
        </div>
      </div>
      <div className="jn-calendar">
        {weekdays.map((day) => (
          <span className="jn-weekday" key={day}>
            {mini ? day.charAt(0) : day}
          </span>
        ))}
        {weekdays.slice(0, offset).map((name) => (
          <span key={name} />
        ))}
        {Array.from({ length: days }, (_, index) => {
          const key = `${prefix}-${String(index + 1).padStart(2, "0")}`;
          const own = written.get(key) ?? [];
          const count = own.length;
          return (
            <Button
              key={key}
              variant="ghost"
              className="jn-calendar-day"
              data-written={count > 0 || undefined}
              disabled={key > today && !count}
              aria-current={key === today ? "date" : undefined}
              aria-pressed={selected === undefined ? undefined : selected === key}
              aria-label={`${new Date(month.getFullYear(), month.getMonth(), index + 1).toLocaleDateString(dateLocale(), { day: "numeric", month: "long", year: "numeric" })}: ${count} ${count === 1 ? "entry" : "entries"}`}
              onClick={() => select(key)}
            >
              <span>{index + 1}</span>
              {!mini && own[0] && (
                <small>{count > 1 ? `${count} entries` : entryHeading(own[0])}</small>
              )}
            </Button>
          );
        })}
      </div>
    </section>
  );
}
