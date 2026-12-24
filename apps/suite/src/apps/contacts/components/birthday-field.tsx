// AUTHORED-BY Claude Opus 5.6
"use client";
import { IconButton, Input } from "@jeswr/suite-ui";
import { X } from "lucide-react";
import { useRef } from "react";
import { dateLocale } from "@/lib/dates";

type Part = "day" | "month" | "year";

/** `1990-04-21`, `--04-21` without a year, or less of it while it is being typed. */
export function birthdayParts(value: string): Record<Part, string> {
  const [, year = "", month = "", day = ""] = /^(\d*|-)-(\d{0,2})-(\d{0,2})$/.exec(value) ?? [];
  return { year: year === "-" ? "" : year, month, day: day.replace(/^0(?=\d)/, "") };
}
export function birthdayValue({ year, month, day }: Record<Part, string>): string {
  if (!year && !month && !day) return "";
  // Padding an empty day would fill it in.
  return `${year || "-"}-${month}-${day ? day.padStart(2, "0") : ""}`;
}
/** Day, month and year in the order the reader's language writes them. */
function order(locale: string | undefined): Part[] {
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year: "numeric" })
    .formatToParts(0)
    .flatMap(({ type }) => (type === "day" || type === "month" || type === "year" ? [type] : []));
}

/** A birthday in three boxes: a date picker is slow for a day decades ago, and needs a year. */
export function BirthdayField({
  value,
  error,
  onChange,
}: {
  value: string;
  error: string | undefined;
  onChange(value: string): void;
}) {
  const locale = dateLocale();
  const parts = birthdayParts(value);
  const set = (part: Part, next: string) => onChange(birthdayValue({ ...parts, [part]: next }));
  const first = useRef<HTMLFieldSetElement>(null);
  const described = error ? "con-birthday-error" : undefined;
  const digits = (text: string, most: number) => text.replace(/\D/g, "").slice(0, most);
  const months = Array.from({ length: 12 }, (_, month) =>
    new Intl.DateTimeFormat(locale, { month: "long", timeZone: "UTC" }).format(
      new Date(Date.UTC(2000, month, 1)),
    ),
  );
  const boxes: Record<Part, React.ReactNode> = {
    day: (
      <div className="con-field con-birthday-day" key="day">
        <label htmlFor="con-birthday-day">Day</label>
        <Input
          id="con-birthday-day"
          name="birthday"
          inputMode="numeric"
          autoComplete="off"
          value={parts.day}
          aria-invalid={!!error}
          aria-describedby={described}
          onChange={(event) => set("day", digits(event.target.value, 2))}
        />
      </div>
    ),
    month: (
      <div className="con-field con-birthday-month" key="month">
        <label htmlFor="con-birthday-month">Month</label>
        <select
          id="con-birthday-month"
          className="con-select"
          value={parts.month}
          aria-invalid={!!error}
          aria-describedby={described}
          onChange={(event) => set("month", event.target.value)}
        >
          <option value="">Choose</option>
          {months.map((name, index) => (
            <option key={name} value={String(index + 1).padStart(2, "0")}>
              {name}
            </option>
          ))}
        </select>
      </div>
    ),
    year: (
      <div className="con-field con-birthday-year" key="year">
        <label htmlFor="con-birthday-year">Year (optional)</label>
        <Input
          id="con-birthday-year"
          inputMode="numeric"
          autoComplete="off"
          value={parts.year}
          aria-invalid={!!error}
          aria-describedby={described}
          onChange={(event) => set("year", digits(event.target.value, 4))}
        />
      </div>
    ),
  };
  return (
    <fieldset ref={first}>
      <legend>Birthday</legend>
      <div className="con-birthday">
        {order(locale).map((part) => boxes[part])}
        {value && (
          <IconButton
            label="Clear birthday"
            type="button"
            variant="ghost"
            onClick={() => {
              onChange("");
              first.current?.querySelector<HTMLElement>("input, select")?.focus();
            }}
          >
            <X aria-hidden="true" size={16} />
          </IconButton>
        )}
      </div>
      {error && (
        <p id="con-birthday-error" role="alert" className="con-field-error">
          {error}
        </p>
      )}
    </fieldset>
  );
}
