// AUTHORED-BY Codex GPT-6.1-Sol
"use client";
import { Popover, PopoverContent, PopoverTrigger } from "@jeswr/suite-ui";
import { DatePickerPopover, type DateTimeValue } from "@jeswr/suite-ui/date-time";
import { CalendarDays } from "lucide-react";
import { useState } from "react";
import type { ComposeContext, ComposeDue } from "../../lib/compose/quick-add";
import { fieldLocale } from "../../lib/format/locale";
import { dateFromDayKey } from "../../lib/views/days";
import { DuePresets } from "../due-presets";

export function DueControl({
  label,
  value,
  context,
  onChange,
}: {
  label: string;
  value: ComposeDue | undefined;
  context: ComposeContext;
  onChange: (due: ComposeDue | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(context.now);
  const dateValue: DateTimeValue | null = !value
    ? null
    : value.allDay
      ? { kind: "date", date: value.allDay }
      : { kind: "dateTime", dateTime: value.date.toISOString() };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setNow(new Date());
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <button type="button" className="tsk-chip-button">
          <CalendarDays size={16} aria-hidden="true" />
          {label}
        </button>
      </PopoverTrigger>
      <PopoverContent className="tsk-composer-popover" aria-label="Due date" align="start">
        <DuePresets
          now={now}
          onSelect={(dayKey) => {
            onChange({ date: dateFromDayKey(dayKey), allDay: dayKey });
            setOpen(false);
          }}
          onClear={
            value &&
            (() => {
              onChange(null);
              setOpen(false);
            })
          }
        />
        <DatePickerPopover
          label="Pick date"
          locale={fieldLocale(context.locale ?? "en-GB")}
          today={now}
          value={dateValue}
          onChange={(next) => {
            onChange(
              next?.kind === "date"
                ? { date: new Date(`${next.date}T00:00:00`), allDay: next.date }
                : next
                  ? { date: new Date(next.dateTime) }
                  : null,
            );
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
