// AUTHORED-BY GPT-6.3 Astra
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
import { useLayoutEffect, useRef, useState } from "react";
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

export type Reminder = { time: string; days: ReadonlySet<Weekday> };

export function WritingReminder({
  active = () => true,
  onClose,
  last,
  onSaved,
}: {
  active?: () => boolean;
  onClose: () => void;
  last?: Reminder | undefined;
  onSaved?: (reminder: Reminder) => void;
}) {
  const [week] = useState(weekDays);
  const [time, setTime] = useState(last?.time ?? "20:00");
  const [days, setDays] = useState<ReadonlySet<Weekday>>(() => last?.days ?? new Set(WEEKDAYS));
  const previous =
    last?.time === time && WEEKDAYS.every((day) => last.days.has(day) === days.has(day));
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  useLayoutEffect(
    () => () => {
      pending.current = false;
    },
    [],
  );
  const [error, setError] = useState("");
  const toggle = (day: Weekday) => {
    const next = new Set(days);
    if (!next.delete(day)) next.add(day);
    setDays(next);
    setError("");
  };
  const save = async () => {
    if (pending.current || !active()) return;
    if (!time) return setError("Choose a time first.");
    if (!days.size) return setError("Choose at least one day first.");
    setError("");
    pending.current = true;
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
      const saved = await saveBlob(blob, "writing-reminder.ics", "text/calendar");
      if (saved && pending.current && active()) {
        onSaved?.({ time, days });
        toast.success("Reminder file saved. Open it to add it to your calendar.");
        onClose();
      }
    } catch {
      if (pending.current && active()) setError("The reminder couldn't be saved. Try again.");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="jn-reminder">
        <DialogHeader>
          <DialogTitle>Remind me to write</DialogTitle>
          <DialogDescription>
            {previous ? (
              "You’ve already saved this reminder. Adding it to your calendar twice can give you two reminders."
            ) : (
              <>
                This saves a file for your own calendar. Open the file to add the reminder. Your
                calendar then reminds you, even when Journal is closed. To change or stop it, use
                your calendar.
              </>
            )}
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
        <DialogFooter data-form-actions="">
          <Button variant={previous ? "default" : "outline"} onClick={onClose}>
            {previous ? "Done" : "Cancel"}
          </Button>
          <Button
            variant={previous ? "outline" : "default"}
            disabled={saving}
            onClick={() => void save()}
          >
            {previous ? "Save another copy" : "Save for my calendar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
