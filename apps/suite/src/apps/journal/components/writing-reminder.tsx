// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  toast,
} from "@jeswr/suite-ui";
import { useState } from "react";
import { browserWeekStart } from "@/apps/calendar/state/view";
import { dateLocale } from "@/lib/dates";
import { saveBlob } from "@/lib/native/save-file";
import { PUBLIC_SUITE_URL } from "@/lib/urls";
import { WEEKDAYS, type Weekday, writingReminderFile } from "../lib/writing-reminder";

/** The days of a week, from the one it starts on here, with their short and full names. */
function weekDays() {
  const first = browserWeekStart(navigator.languages);
  return WEEKDAYS.map((_, index) => {
    // 7 January 2024 was a Sunday.
    const date = new Date(2024, 0, 7 + first + index);
    const name = (weekday: "short" | "long") => date.toLocaleDateString(dateLocale(), { weekday });
    return { day: WEEKDAYS[date.getDay()] as Weekday, short: name("short"), long: name("long") };
  });
}

/** The apps for phones run at an address of their own, which a calendar can't open. */
const journalAddress = () =>
  new URL(
    "/journal",
    process.env.NEXT_PUBLIC_SUITE_TARGET === "native" ? PUBLIC_SUITE_URL : window.location.origin,
  ).href;

export function WritingReminder({ onClose }: { onClose: () => void }) {
  const [week] = useState(weekDays);
  const [time, setTime] = useState("20:00");
  const [days, setDays] = useState<ReadonlySet<Weekday>>(() => new Set(WEEKDAYS));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const toggle = (day: Weekday) => {
    const next = new Set(days);
    if (!next.delete(day)) next.add(day);
    setDays(next);
    setError("");
  };
  const save = async () => {
    if (!time) return setError("Choose a time first.");
    if (!days.size) return setError("Choose at least one day first.");
    setError("");
    setSaving(true);
    try {
      const file = writingReminderFile({
        time,
        days,
        now: new Date(),
        timeZone: new Intl.DateTimeFormat().resolvedOptions().timeZone,
        address: journalAddress(),
      });
      const blob = new Blob([file], { type: "text/calendar" });
      // False when the phone's share sheet was dismissed: nothing was saved, so stay here.
      if (await saveBlob(blob, "writing-reminder.ics", "text/calendar")) {
        toast.success("Reminder file saved. Open it to add it to your calendar.");
        onClose();
      }
    } catch {
      setError("The reminder couldn't be saved. Try again.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Remind me to write</DialogTitle>
          <DialogDescription>
            This saves a file for your own calendar. Open the file to add the reminder. Your
            calendar then reminds you, even when Journal is closed. To change or stop it, use your
            calendar.
          </DialogDescription>
        </DialogHeader>
        <Label htmlFor="jn-reminder-time">Time</Label>
        <Input
          id="jn-reminder-time"
          type="time"
          value={time}
          disabled={saving}
          onChange={(event) => {
            setTime(event.target.value);
            setError("");
          }}
        />
        <fieldset className="jn-chips" aria-label="Days">
          {week.map(({ day, short, long }) => (
            <Button
              key={day}
              type="button"
              size="sm"
              variant={days.has(day) ? "secondary" : "outline"}
              aria-label={long}
              aria-pressed={days.has(day)}
              disabled={saving}
              onClick={() => toggle(day)}
            >
              {short}
            </Button>
          ))}
        </fieldset>
        {error && (
          <p role="alert" className="jn-error">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={saving} onClick={() => void save()}>
            Save for my calendar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
