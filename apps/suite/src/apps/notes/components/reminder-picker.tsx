// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  IconButton,
  Input,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@jeswr/suite-ui";
import { Bell, BellPlus } from "lucide-react";
import { useState } from "react";
import {
  formatReminder,
  reminderChoices,
  reminderInput,
  reminderPreset,
} from "../lib/reminders/dates";

export function ReminderChip({
  value,
  now = new Date(),
}: {
  value: string | undefined;
  now?: Date;
}) {
  if (!value) return null;
  return (
    <div className="notes-labels">
      <span
        className="notes-chip notes-reminder-chip"
        data-overdue={Date.parse(value) <= now.getTime()}
      >
        <Bell size={12} aria-hidden="true" />
        <time dateTime={value}>{formatReminder(value, now)}</time>
      </span>
    </div>
  );
}

export function ReminderPicker({
  value,
  disabled = false,
  onChange,
}: {
  value: string | undefined;
  disabled?: boolean;
  onChange: (reminder: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [input, setInput] = useState("");
  const [now, setNow] = useState(() => new Date());
  const time = Date.parse(input);
  const past = Number.isFinite(time) && time <= now.getTime();
  const choose = (reminder: string | null) => {
    if (disabled) return;
    setOpen(false);
    onChange(reminder);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setPicking(false);
        const opened = new Date();
        setNow(opened);
        // A date nobody chose yet starts at a time people are up, not at an empty field.
        setInput(reminderInput(value ?? reminderPreset("tomorrow", opened).toISOString()));
      }}
    >
      <PopoverTrigger asChild>
        <IconButton label="Remind me" variant="ghost" disabled={disabled}>
          {value ? (
            <Bell size={18} aria-hidden="true" />
          ) : (
            <BellPlus size={18} aria-hidden="true" />
          )}
        </IconButton>
      </PopoverTrigger>
      <PopoverContent className="notes-popover notes-reminder-picker" aria-label="Note reminder">
        {value && <p>Set for {formatReminder(value, now)}</p>}
        {reminderChoices(now).map(({ label, time: at, at: date }) => (
          <Button
            key={label}
            variant="ghost"
            disabled={disabled}
            onClick={() => choose(date.toISOString())}
          >
            {label}
            <span className="notes-reminder-time">{at}</span>
          </Button>
        ))}
        <Button variant="ghost" disabled={disabled} onClick={() => setPicking(true)}>
          Pick date &amp; time
        </Button>
        {picking && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (Number.isFinite(time) && time > Date.now()) choose(new Date(time).toISOString());
            }}
          >
            <Input
              type="datetime-local"
              aria-label="Reminder date and time"
              value={input}
              disabled={disabled}
              onChange={(event) => setInput(event.target.value)}
              aria-invalid={past || undefined}
              required
            />
            {past && <p role="status">That time has passed. Pick a later one.</p>}
            <Button type="submit" disabled={disabled || !Number.isFinite(time) || past}>
              Save
            </Button>
          </form>
        )}
        {value && (
          <Button variant="ghost" disabled={disabled} onClick={() => choose(null)}>
            Remove reminder
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
