// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, IconButton, Input } from "@jeswr/suite-ui";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import type { Reminder } from "../lib/model";
import { reminderSummary } from "../state/view";
import { REMINDER_UNITS, type ReminderUnit, reminderOffset, reminderParts } from "../state/when";

const CHOICES = ["PT0M", "-PT5M", "-PT10M", "-PT15M", "-PT30M", "-PT1H", "-PT2H", "-P1D", "-P7D"];

function ReminderRow({
  reminder,
  number,
  onChange,
  onRemove,
}: {
  reminder: Reminder;
  number: number;
  onChange: (reminder: Reminder) => void;
  onRemove: () => void;
}) {
  const { triggerOffset: offset, triggerTime } = reminder;
  // Kept here while it is typed: 60 minutes must not turn into 1 hour, nor 10 into the preset.
  const [parts, setParts] = useState(() =>
    offset === undefined || CHOICES.includes(offset) ? undefined : reminderParts(offset),
  );
  const custom = Boolean(parts) || (offset !== undefined && !CHOICES.includes(offset));
  const write = (amount: number, unit: ReminderUnit) => {
    setParts({ amount, unit });
    onChange({ triggerOffset: reminderOffset(amount, unit) });
  };
  return (
    <div className="cal-reminder">
      <select
        aria-label={`Reminder ${number}`}
        value={offset === undefined ? "at" : custom ? "custom" : offset}
        onChange={({ target: { value } }) => {
          if (value === "custom") write(45, "minutes");
          else {
            setParts(undefined);
            onChange({ triggerOffset: value });
          }
        }}
      >
        {CHOICES.map((choice) => (
          <option key={choice} value={choice}>
            {reminderSummary({ triggerOffset: choice })}
          </option>
        ))}
        {/* Shown, not offered: a fixed moment can only come from another app or a file. */}
        {triggerTime && <option value="at">{reminderSummary(reminder)}</option>}
        <option value="custom">
          {custom && !parts ? reminderSummary(reminder) : "Another time before…"}
        </option>
      </select>
      {parts && (
        <span className="cal-reminder-custom">
          <Input
            type="number"
            min={0}
            step={1}
            aria-label={`Reminder ${number}: how many`}
            value={String(parts.amount)}
            onChange={(event) => write(Number(event.target.value), parts.unit)}
          />
          <select
            aria-label={`Reminder ${number}: unit`}
            value={parts.unit}
            onChange={(event) => write(parts.amount, event.target.value as ReminderUnit)}
          >
            {REMINDER_UNITS.map((unit) => (
              <option key={unit}>{unit}</option>
            ))}
          </select>
          before
        </span>
      )}
      <IconButton
        variant="ghost"
        type="button"
        label={`Remove reminder ${number}`}
        onClick={onRemove}
      >
        <X size={16} aria-hidden="true" />
      </IconButton>
    </div>
  );
}
export function ReminderFields({
  reminders,
  onChange,
}: {
  reminders: Reminder[];
  onChange: (reminders: Reminder[]) => void;
}) {
  return (
    <fieldset>
      <legend>Reminders</legend>
      {reminders.map((reminder, index) => (
        <ReminderRow
          key={String(index)}
          number={index + 1}
          reminder={reminder}
          onChange={(next) => onChange(reminders.map((r, i) => (i === index ? next : r)))}
          onRemove={() => onChange(reminders.filter((_, i) => i !== index))}
        />
      ))}
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => onChange([...reminders, { triggerOffset: "-PT10M" }])}
      >
        <Plus size={16} aria-hidden="true" />
        Add reminder
      </Button>
    </fieldset>
  );
}
