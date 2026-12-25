// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Input,
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "@jeswr/suite-ui";
import { DatePickerPopover, type DateTimeValue } from "@jeswr/suite-ui/date-time";
import { type ReactNode, useEffect, useId, useState } from "react";
import { type ComposeDue, parseQuickAdd } from "../../lib/compose/quick-add";
import { fieldLocale, inputLocale } from "../../lib/format/locale";
import type { RecurrenceRule } from "../../lib/model/recurrence";
import { localDayKey } from "../../lib/views/days";
import { useNow } from "../../state/clock";
import { DuePresets } from "../due-presets";

export interface TypedDue extends ComposeDue {
  recurrence?: RecurrenceRule | undefined;
}

/** "6pm", "18:00" or "at 6": a time that says nothing about the day. */
const TIME_ONLY =
  /^\s*(?:(?:(?:at|from)\s+)?(?:\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?m\.?)?|\d{1,2}(?:\.\d{2})?\s*[ap]\.?m\.?|\d{1,2}\s*o['’]?clock|noon|midday|midnight)|(?:at|from)\s+\d{1,2}(?:\.\d{2})?)\s*$/i;

/**
 * "next Fri 9am" or "every other Monday": the same phrases as quick add. A time alone is on `day`,
 * when the task is due, unless that has passed.
 */
export function parseTypedDue(typed: string, now: Date, day?: string): TypedDue | undefined {
  const text = day && day >= localDayKey(now) && TIME_ONLY.test(typed) ? `${day} ${typed}` : typed;
  try {
    const { due, recurrence, title } = parseQuickAdd(text, {
      now,
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      locale: inputLocale(),
      projects: [],
      labels: [],
    });
    // Words left over mean the phrase was only partly understood.
    return due && !title ? { ...due, ...(recurrence ? { recurrence } : {}) } : undefined;
  } catch {
    return undefined;
  }
}

/** A day keeps each task's time; a typed or picked time, or a repeat, replaces it. */
export function ReschedulePopover({
  open,
  onOpenChange,
  onSelect,
  onDue,
  onClear,
  children,
  trigger,
  onCloseFocus,
  align = "end",
  current,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSelect: (dayKey: string) => void;
  /** Sets the exact date, time and repeat. Without it only the day is used. */
  onDue?: ((due: TypedDue) => void) | undefined;
  onClear?: (() => void) | undefined;
  children?: ReactNode;
  trigger?: ReactNode;
  onCloseFocus?: () => void;
  align?: "start" | "end";
  /** When the one task being moved is due now: where the picker starts, and the day a time is on. */
  current?: { due?: Date | undefined; allDay?: string | undefined } | undefined;
}) {
  const now = useNow();
  const id = useId();
  const [text, setText] = useState("");
  const [unclear, setUnclear] = useState(false);
  const [picked, setPicked] = useState<DateTimeValue | null>();
  useEffect(() => {
    if (open) return;
    setText("");
    setUnclear(false);
    setPicked(undefined);
  }, [open]);
  const day = current?.allDay ?? (current?.due && localDayKey(current.due));
  /** Undefined until touched, and null once cleared. */
  const value: DateTimeValue | null =
    picked !== undefined
      ? picked
      : current?.allDay
        ? { kind: "date", date: current.allDay }
        : current?.due && onDue
          ? { kind: "dateTime", dateTime: current.due.toISOString() }
          : null;
  const finish = (action: () => void) => {
    onOpenChange(false);
    action();
  };
  const apply = (due: TypedDue) =>
    finish(() =>
      // A day on its own moves the task and keeps its time of day, as the presets do.
      onDue && (!due.allDay || due.recurrence)
        ? onDue(due)
        : onSelect(due.allDay ?? localDayKey(due.date)),
    );
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      {trigger ? (
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      ) : (
        <PopoverAnchor asChild>{children}</PopoverAnchor>
      )}
      <PopoverContent
        aria-label={current && !day ? "Set a date" : "Reschedule"}
        align={align}
        className="tsk-reschedule-popover"
        onOpenAutoFocus={(event) => {
          // A phone's keyboard would cover the presets.
          if (!matchMedia("(pointer: coarse)").matches) return;
          event.preventDefault();
          (event.currentTarget as HTMLElement)
            .querySelector<HTMLElement>(".tsk-date-presets button")
            ?.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (onCloseFocus) {
            event.preventDefault();
            onCloseFocus();
          }
        }}
      >
        <form
          className="tsk-typed-date"
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!text.trim()) return;
            const due = parseTypedDue(text, new Date(), day);
            if (due) apply(due);
            else setUnclear(true);
          }}
        >
          <Input
            aria-label="Type a date"
            aria-invalid={unclear || undefined}
            aria-describedby={unclear ? `${id}-unclear` : undefined}
            placeholder="Type a date, e.g. next Fri 9am"
            autoComplete="off"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setUnclear(false);
            }}
          />
          {unclear && (
            <p id={`${id}-unclear`} role="alert" className="tsk-composer-note">
              Not a date Tasks can read. Try "tomorrow 5pm" or "30 Jan".
            </p>
          )}
        </form>
        <DuePresets
          now={now}
          onSelect={(dayKey) => finish(() => onSelect(dayKey))}
          onClear={onClear && (() => finish(onClear))}
        />
        <DatePickerPopover
          label="Pick date"
          locale={fieldLocale()}
          today={now}
          value={value}
          onChange={setPicked}
        />
        {picked && (
          <Button
            type="button"
            onClick={() => {
              const due =
                picked.kind === "date"
                  ? { date: new Date(`${picked.date}T00:00:00`), allDay: picked.date }
                  : { date: new Date(picked.dateTime) };
              // The picker showed this task's own time, so a day without one means all day.
              if (onDue && current) finish(() => onDue(due));
              else apply(due);
            }}
          >
            {current && !day ? "Set date" : "Reschedule"}
          </Button>
        )}
        {picked === null && onClear && (
          <Button type="button" onClick={() => finish(onClear)}>
            Remove date
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
