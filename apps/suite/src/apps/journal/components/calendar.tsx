// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { dayKey, type JournalEntry, MOODS } from "@jeswr/solid-journal";
import { Button, IconButton } from "@jeswr/suite-ui";
import { BookOpen, ChevronLeft, ChevronRight } from "lucide-react";
import { memo, useMemo, useState } from "react";
import { dateLocale } from "@/lib/dates";
import { useWeekStart } from "@/shell/settings/preferences";
import { entryHeading, periodName, yearOf } from "../lib/entries";
import { moodName } from "./mood";

const monthKey = (year: number, month: number) => `${year}-${String(month + 1).padStart(2, "0")}`;
const daysIn = (year: number, month: number) => new Date(year, month + 1, 0).getDate();
const offsetOf = (year: number, month: number, first: number) =>
  (new Date(year, month, 1).getDay() + 7 - first) % 7;
const counted = (count: number) => `${count} ${count === 1 ? "entry" : "entries"}`;

interface CalendarProps {
  entries: readonly JournalEntry[];
  timeZone: string;
  /** The reader's calendar day now, `yyyy-mm-dd`. */
  today: string;
  /** Shows what was written on a day, or in a month such as "2024-03". */
  select: (period: string) => void;
}

/** A month of writing. `mini` fits the sidebar; the full size names each day's entry. */
function MonthGrid({
  entries,
  timeZone,
  today,
  select,
  selected,
  month,
  step,
  mini = false,
}: CalendarProps & {
  selected?: string | undefined;
  mini?: boolean;
  /** The first day of the month shown. */
  month: Date;
  step: (by: number) => void;
}) {
  const written = useMemo(
    () => Map.groupBy(entries, (entry) => dayKey(entry.created, timeZone)),
    [entries, timeZone],
  );
  const [year, index] = [month.getFullYear(), month.getMonth()];
  const first = useWeekStart() ?? 1;
  // 7 January 2024 was a Sunday.
  const weekdays = Array.from({ length: 7 }, (_, day) =>
    new Date(2024, 0, 7 + first + day).toLocaleDateString(dateLocale(), { weekday: "short" }),
  );
  const prefix = monthKey(year, index);
  const total = mini
    ? 0
    : entries.filter((entry) => dayKey(entry.created, timeZone).startsWith(prefix)).length;
  return (
    <>
      <div className="jn-row">
        <h2>{periodName(prefix, today)}</h2>
        <div className="jn-step">
          {total > 0 && (
            <Button variant="ghost" size="sm" onClick={() => select(prefix)}>
              <BookOpen size={16} aria-hidden="true" />
              Read {counted(total)}
            </Button>
          )}
          <IconButton label="Previous month" variant="ghost" onClick={() => step(-1)}>
            <ChevronLeft className="suite-rtl-mirror" aria-hidden="true" size={18} />
          </IconButton>
          <IconButton
            label="Next month"
            variant="ghost"
            disabled={prefix >= today.slice(0, 7)}
            onClick={() => step(1)}
          >
            <ChevronRight className="suite-rtl-mirror" aria-hidden="true" size={18} />
          </IconButton>
        </div>
      </div>
      <div className="jn-calendar">
        {weekdays.map((day) => (
          <span className="jn-weekday" key={day}>
            {mini ? day.charAt(0) : day}
          </span>
        ))}
        {weekdays.slice(0, offsetOf(year, index, first)).map((name) => (
          <span key={name} />
        ))}
        {Array.from({ length: daysIn(year, index) }, (_, day) => {
          const key = `${prefix}-${String(day + 1).padStart(2, "0")}`;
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
              aria-label={`${new Date(year, index, day + 1).toLocaleDateString(dateLocale(), { day: "numeric", month: "long", year: "numeric" })}: ${counted(count)}`}
              onClick={() => select(key)}
            >
              <span>{day + 1}</span>
              {!mini && own[0] && (
                <small>{count > 1 ? counted(count) : entryHeading(own[0])}</small>
              )}
            </Button>
          );
        })}
      </div>
    </>
  );
}
const firstOf = (day: string) => new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, 1);
const moved = (month: Date, by: number) => new Date(month.getFullYear(), month.getMonth() + by, 1);

/** The sidebar's month. */
export const MiniCalendar = memo(function MiniCalendar(
  props: CalendarProps & {
    selected: string;
    /** Only so that a change of language draws it again. */
    locale: string | undefined;
  },
) {
  const [month, setMonth] = useState(() => firstOf(props.today));
  return (
    <section className="jn-mini" aria-label="Month">
      <MonthGrid {...props} mini month={month} step={(by) => setMonth(moved(month, by))} />
    </section>
  );
});

/** Every day of a year, coloured by mood. Its months open. */
function YearGrid({
  entries,
  timeZone,
  today,
  year,
  setYear,
  openMonth,
}: Omit<CalendarProps, "select"> & {
  year: number;
  setYear: (year: number) => void;
  openMonth: (month: number) => void;
}) {
  const first = useWeekStart() ?? 1;
  const { count, months, days } = useMemo(
    () => yearOf(entries, year, timeZone),
    [entries, year, timeZone],
  );
  return (
    <>
      <div className="jn-row">
        <div>
          <h2>{year}</h2>
          <p className="jn-muted">
            {count
              ? `${counted(count)} on ${days.size} ${days.size === 1 ? "day" : "days"}`
              : "Nothing written this year"}
          </p>
        </div>
        <div className="jn-step">
          <IconButton label="Previous year" variant="ghost" onClick={() => setYear(year - 1)}>
            <ChevronLeft className="suite-rtl-mirror" aria-hidden="true" size={18} />
          </IconButton>
          <IconButton
            label="Next year"
            variant="ghost"
            disabled={year >= Number(today.slice(0, 4))}
            onClick={() => setYear(year + 1)}
          >
            <ChevronRight className="suite-rtl-mirror" aria-hidden="true" size={18} />
          </IconButton>
        </div>
      </div>
      <div className="jn-year">
        {months.map((written, month) => {
          const prefix = monthKey(year, month);
          return (
            <button
              key={prefix}
              type="button"
              aria-label={`${periodName(prefix, today)}: ${counted(written)}`}
              onClick={() => openMonth(month)}
            >
              <span>
                {new Date(year, month, 1).toLocaleDateString(dateLocale(), { month: "short" })}
              </span>
              <span className="jn-year-days" aria-hidden="true">
                {Array.from({ length: offsetOf(year, month, first) }, (_, blank) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: empty cells never move
                  <i key={`blank-${blank}`} data-blank="" />
                ))}
                {Array.from({ length: daysIn(year, month) }, (_, day) => {
                  const key = `${prefix}-${String(day + 1).padStart(2, "0")}`;
                  return <i key={key} data-level={days.get(key)} />;
                })}
              </span>
            </button>
          );
        })}
      </div>
      <p className="jn-year-key jn-muted">
        {MOODS.map((mood, index) => (
          <span key={mood}>
            <i data-level={index + 1} aria-hidden="true" />
            {moodName(mood)}
          </span>
        ))}
        <span>
          <i data-level={0} aria-hidden="true" />
          No mood
        </span>
      </p>
    </>
  );
}

/** The Calendar view: a month, or a whole year to find one in. */
export function JournalCalendar(props: CalendarProps) {
  const [month, setMonth] = useState(() => firstOf(props.today));
  const [whole, setWhole] = useState(false);
  const year = month.getFullYear();
  return (
    <section className="jn-card" aria-label="Writing calendar">
      <fieldset className="jn-tabs" aria-label="Show a">
        {[false, true].map((value) => (
          <Button
            key={String(value)}
            size="sm"
            variant={whole === value ? "secondary" : "ghost"}
            aria-pressed={whole === value}
            onClick={() => setWhole(value)}
          >
            {value ? "Year" : "Month"}
          </Button>
        ))}
      </fieldset>
      {whole ? (
        <YearGrid
          {...props}
          year={year}
          setYear={(next) => setMonth(new Date(next, month.getMonth(), 1))}
          openMonth={(index) => {
            setMonth(new Date(year, index, 1));
            setWhole(false);
          }}
        />
      ) : (
        <MonthGrid {...props} month={month} step={(by) => setMonth(moved(month, by))} />
      )}
    </section>
  );
}
