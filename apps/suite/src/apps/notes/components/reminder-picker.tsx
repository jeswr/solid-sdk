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
import { Bell, BellPlus, Repeat } from "lucide-react";
import { useState } from "react";
import { reminderCalendarFile } from "../lib/reminders/calendar-file";
import {
  formatReminder,
  reminderChoices,
  reminderInput,
  reminderPreset,
} from "../lib/reminders/dates";
import { type NoteRepeat, noteRepeats, reminderShown, repeatLabels } from "../lib/reminders/repeat";
import { downloadFile, useSavingAccount } from "../lib/ui/download";

export function ReminderChip({
  value,
  repeat,
  now = new Date(),
}: {
  value: string | undefined;
  repeat?: NoteRepeat | undefined;
  now?: Date;
}) {
  const shown = reminderShown({ reminder: value, repeat }, now.getTime());
  if (!shown) return null;
  return (
    <div className="notes-labels">
      <span
        className="notes-chip notes-reminder-chip"
        data-overdue={Date.parse(shown) <= now.getTime()}
      >
        <Bell size={12} aria-hidden="true" />
        <time dateTime={shown}>{formatReminder(shown, now)}</time>
        {repeat && (
          <>
            <Repeat size={12} aria-hidden="true" />
            <span className="sr-only">{repeatLabels[repeat]}</span>
          </>
        )}
      </span>
    </div>
  );
}

export function ReminderPicker({
  value,
  repeat,
  note,
  disabled = false,
  onChange,
}: {
  value: string | undefined;
  repeat?: NoteRepeat | undefined;
  /** What a calendar file made from the reminder is called. */
  note?: { url: string; title: string; reminderId?: string | undefined };
  disabled?: boolean;
  onChange: (reminder: string | null, repeat?: NoteRepeat) => void;
}) {
  const account = useSavingAccount();
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [input, setInput] = useState("");
  const [often, setOften] = useState<NoteRepeat | "">("");
  const shown = reminderShown({ reminder: value, repeat }, Date.now());
  const [now, setNow] = useState(() => new Date());
  const upcoming = !!note && !!shown && Date.parse(shown) > now.getTime();
  const time = Date.parse(input);
  const past = Number.isFinite(time) && time <= now.getTime();
  const choose = (reminder: string | null) => {
    if (disabled) return;
    setOpen(false);
    onChange(reminder, (reminder !== null && often) || undefined);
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
        setOften(repeat ?? "");
        setInput(reminderInput(shown ?? reminderPreset("tomorrow", opened).toISOString()));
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
        {shown && (
          <p>
            Set for {formatReminder(shown, now)}
            {repeat && `, ${repeatLabels[repeat].toLowerCase()}`}
          </p>
        )}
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
            <label className="notes-reminder-repeat">
              Repeat
              <select
                value={often}
                disabled={disabled}
                onChange={(event) => setOften(event.target.value as NoteRepeat | "")}
              >
                <option value="">Doesn't repeat</option>
                {noteRepeats.map((name) => (
                  <option key={name} value={name}>
                    {repeatLabels[name]}
                  </option>
                ))}
              </select>
            </label>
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
        <p className="notes-reminder-hint">
          Reminders show while Notes is open in this browser.
          {upcoming && " Your calendar can remind you when it is closed."}
        </p>
        {upcoming && note && (
          <Button
            variant="ghost"
            onClick={() => {
              downloadFile(
                "reminder.ics",
                "text/calendar",
                reminderCalendarFile(note, { reminder: shown as string, repeat }),
                account,
              );
              setOpen(false);
            }}
          >
            Save for my calendar
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
