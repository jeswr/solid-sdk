// AUTHORED-BY Claude Opus 5.5
"use client";
import { useCalendarState } from "../state/calendar-context";
import { DEFAULT_REMINDER_CHOICES, useDefaultReminder } from "../state/default-reminder";

/** Sidebar setting: the reminder every new event starts with. */
export function DefaultReminderSetting() {
  const { session } = useCalendarState();
  const [value, setValue] = useDefaultReminder(session.webId);
  return (
    <label className="cal-week-preference">
      Default reminder
      <select
        aria-label="Default reminder"
        value={value}
        onChange={(event) => setValue(event.target.value)}
      >
        {DEFAULT_REMINDER_CHOICES.map(([offset, label]) => (
          <option key={offset} value={offset}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}
