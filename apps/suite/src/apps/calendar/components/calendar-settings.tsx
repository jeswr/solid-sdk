// AUTHORED-BY Claude Opus 5.5
"use client";
import { useCalendarState } from "../state/calendar-context";
import { useDefaultView } from "../state/default-view";
import { VIEWS } from "../state/view";
import { DesktopRemindersButton } from "./calendar-reminders";
import { DefaultReminderSetting } from "./default-reminder";
import { ShowTasksSetting } from "./task-due-lane";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** `/calendar/settings`: default view, week start, default reminder, tasks and alerts. */
export function CalendarSettings() {
  const { prefs, setPrefs } = useCalendarState();
  const [view, setView] = useDefaultView();
  return (
    <section className="cal-settings" aria-labelledby="cal-settings-title">
      <h2 id="cal-settings-title">Calendar settings</h2>
      <label className="cal-week-preference">
        Open Calendar in
        <select
          aria-label="Default view"
          value={view}
          onChange={(event) => setView(event.target.value)}
        >
          {VIEWS.map((v) => (
            <option key={v} value={v}>
              {v.charAt(0).toUpperCase() + v.slice(1)} view
            </option>
          ))}
        </select>
      </label>
      <label className="cal-week-preference">
        Week starts on
        <select
          aria-label="Week starts on"
          value={prefs.weekStart}
          onChange={(e) =>
            setPrefs((current) => ({ ...current, weekStart: Number(e.target.value) }))
          }
        >
          {DAYS.map((day, index) => (
            <option key={day} value={index}>
              {day}
            </option>
          ))}
        </select>
      </label>
      <DefaultReminderSetting />
      <fieldset>
        <legend>Show on the calendar</legend>
        <ShowTasksSetting />
      </fieldset>
      <fieldset>
        <legend>Reminders on this device</legend>
        <DesktopRemindersButton />
      </fieldset>
      <p className="cal-muted">
        These settings are kept on this device. The default view applies to everyone who uses
        Calendar here.
      </p>
    </section>
  );
}
