// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
} from "@jeswr/suite-ui";
import { DateTimeField, type DateTimeValue } from "@jeswr/suite-ui/date-time";
import { Clock } from "lucide-react";
import { useState } from "react";
import { formatDateTime } from "@/lib/dates";
import { snoozed } from "../lib/model/snooze";

/** Choose the calendar day before setting local time. A weekend can include a clock change. */
export function presets(now: Date) {
  const morning = (days: number) =>
    new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 9);
  const later = new Date(now.getTime() + 3 * 3600000);
  const saturday = morning(6 - now.getDay());
  const sunday = morning(now.getDay() ? 7 - now.getDay() : 0);
  const weekend = now.getDay() === 0 && now < sunday ? sunday : now < saturday ? saturday : sunday;
  return [
    ...(later.toDateString() === now.toDateString() ? [{ name: "Later today", date: later }] : []),
    { name: "Tomorrow", date: morning(1) },
    { name: "This weekend", date: weekend },
    { name: "Next week", date: morning((8 - now.getDay()) % 7 || 7) },
  ];
}
/** Keep the chosen wall time intact until conversion. A local Date rolls a skipped
 * hour forward on its own. Ask the person to choose again instead. */
function wallTime(date: Date): DateTimeValue {
  return {
    kind: "dateTime",
    dateTime: new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString(),
  };
}
export function localTime(wall: string) {
  const time = new Date(wall);
  if (!Number.isFinite(time.getTime())) return null;
  const local = new Date(
    time.getUTCFullYear(),
    time.getUTCMonth(),
    time.getUTCDate(),
    time.getUTCHours(),
    time.getUTCMinutes(),
    time.getUTCSeconds(),
    time.getUTCMilliseconds(),
  );
  const check = wallTime(local);
  return check.kind === "dateTime" && check.dateTime === wall ? local : null;
}

export function SnoozeButton({
  onClick,
  subject,
  tabIndex,
  until,
}: {
  onClick: () => void;
  subject?: string;
  tabIndex?: number;
  until?: Date | undefined;
}) {
  const action = snoozed(until) ? "Change snooze time" : "Snooze";
  return (
    <IconButton
      variant="ghost"
      label={subject ? `${action}: ${subject}` : action}
      onClick={onClick}
      tabIndex={tabIndex}
    >
      <Clock size={18} aria-hidden="true" />
    </IconButton>
  );
}
export function SnoozeDialog({
  until,
  count = 1,
  close,
  onClosed,
  choose,
}: {
  until: Date | undefined;
  count?: number;
  close: () => void;
  onClosed?: () => void;
  choose: (date: Date | null) => void;
}) {
  const [date, setDate] = useState<DateTimeValue | null>(() =>
    count === 1 && snoozed(until) ? wallTime(until) : null,
  );
  const [error, setError] = useState("");
  const [choices] = useState(() => presets(new Date()));
  const submit = (value: Date) => {
    if (!snoozed(value)) {
      setError("Choose a time in the future.");
      return;
    }
    choose(value);
  };
  return (
    <Dialog open onOpenChange={close}>
      <DialogContent
        className="mail-snooze"
        onCloseAutoFocus={(event) => {
          if (!onClosed) return;
          event.preventDefault();
          onClosed();
        }}
      >
        <DialogTitle>{snoozed(until) ? "Change snooze time" : "Snooze"}</DialogTitle>
        <DialogDescription>
          {count > 1
            ? `Choose when to bring these ${count} conversations back to the Inbox.`
            : snoozed(until)
              ? `Back in the Inbox on ${formatDateTime(until)}`
              : "Choose when to bring this mail back to the Inbox."}
        </DialogDescription>
        {snoozed(until) && (
          <Button variant="outline" onClick={() => choose(null)}>
            Unsnooze
          </Button>
        )}
        {choices.map(({ name, date }) => (
          <Button key={name} variant="ghost" className="mail-preset" onClick={() => submit(date)}>
            {name}
            <span className="mail-muted">{formatDateTime(date)}</span>
          </Button>
        ))}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (date?.kind !== "dateTime") {
              setError("Include a date and time.");
              return;
            }
            const local = localTime(date.dateTime);
            if (!local) {
              setError("The clocks change then. Choose another time.");
              return;
            }
            submit(local);
          }}
        >
          <DateTimeField
            label="Date and time"
            wallClock
            value={date}
            onChange={(next) => {
              setError("");
              setDate(next);
            }}
          />
          {error && (
            <p className="mail-error" role="alert">
              {error}
            </p>
          )}
          <div className="mail-snooze-actions" data-form-actions>
            <Button variant="ghost" type="button" onClick={close}>
              Cancel
            </Button>
            <Button type="submit">Save</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
