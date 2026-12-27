// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
"use client";
import { weekDays } from "@/shell/lib/settings-preferences";
import { useOptionalPreferences } from "@/shell/settings/preferences";
import { useCalendarState } from "../state/calendar-context";
import { useDefaultView } from "../state/default-view";
import { useSecondZone } from "../state/second-zone";
import { zoneChoices, zoneLabel } from "../state/time-zone";
import { VIEWS } from "../state/view";
import { DesktopRemindersButton } from "./calendar-reminders";
import { DefaultReminderSetting } from "./default-reminder";
import { ShowTasksSetting } from "./task-chips";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** `/calendar/settings`: default view, week start, default reminder, tasks and alerts. */
export function CalendarSettings() {
  const { prefs, setPrefs, session, settingsPlace } = useCalendarState();
  const preferences = useOptionalPreferences();
  const [view, setView] = useDefaultView(session.webId);
  const [secondZone, setSecondZone] = useSecondZone(session.webId);
  return (
    <section className="cal-settings" aria-labelledby="cal-settings-title">
      <h1 id="cal-settings-title">Calendar settings</h1>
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
          onChange={(e) => {
            const weekStart = weekDays.find((day) => String(day) === e.target.value);
            if (weekStart === undefined) return;
            preferences?.update("weekStart", weekStart);
            setPrefs((current) => ({
              ...current,
              weekStart,
              weekStartChosen: true,
            }));
          }}
        >
          {DAYS.map((day, index) => (
            <option key={day} value={index}>
              {day}
            </option>
          ))}
        </select>
      </label>
      <DefaultReminderSetting />
      <label className="cal-week-preference">
        Second time zone
        <select
          aria-label="Second time zone"
          aria-describedby="cal-second-zone-hint"
          value={secondZone}
          onChange={(event) => setSecondZone(event.target.value)}
        >
          <option value="">None</option>
          {zoneChoices(secondZone || undefined).map((zone) => (
            <option key={zone} value={zone}>
              {zoneLabel(zone)}
            </option>
          ))}
        </select>
        <span id="cal-second-zone-hint" className="cal-muted">
          Shown as a second column of hours beside the week and day views.
        </span>
      </label>
      <fieldset>
        <legend>Show on the calendar</legend>
        <ShowTasksSetting />
      </fieldset>
      <fieldset>
        <legend>Reminders on this device</legend>
        <DesktopRemindersButton />
      </fieldset>
      <p className="cal-muted">
        {settingsPlace === "device"
          ? "These settings are kept on this device only: your pod couldn't confirm that nobody else would see them."
          : "These settings, and which calendars you hide, are kept in your pod and follow you to your other devices. Reminders are turned on for each device."}
      </p>
    </section>
  );
}
