// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  toast,
} from "@jeswr/suite-ui";
import { useEffect, useId, useState } from "react";
import { useAudience, useCalendarState } from "../state/calendar-context";
import { calendarEvents } from "../state/manage";
import { audienceText } from "../state/sharing";
import { type CalendarInfo, PALETTE } from "../state/view";
import { ColourField } from "./colour-field";

/** A calendar's name and colour, for a new one or one that is there. */
export function CalendarDialog({
  calendar,
  save,
  onClose,
}: {
  /** The calendar being changed; none for a new one. */
  calendar?: Pick<CalendarInfo, "title" | "colour">;
  /** Rejects with a message to show when the calendar could not be saved. */
  save: (title: string, colour: string) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(calendar?.title ?? "");
  const [colour, setColour] = useState(calendar?.colour ?? (PALETTE[0] as string));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const id = useId();
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="cal-create">
        <DialogTitle>{calendar ? "Edit calendar" : "Create calendar"}</DialogTitle>
        <DialogDescription>Choose a name and colour for your calendar.</DialogDescription>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (saving) return;
            setSaving(true);
            setError("");
            save(name, colour).then(onClose, (failure: Error) => {
              setSaving(false);
              setError(failure.message);
            });
          }}
        >
          <label htmlFor={id}>Name</label>
          <Input
            dir="auto"
            id={id}
            required
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <ColourField value={colour} onChange={setColour} />
          {error && <p role="alert">{error}</p>}
          <Button type="submit" disabled={saving || !name.trim()}>
            {calendar ? (saving ? "Saving…" : "Save") : saving ? "Creating…" : "Create"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Asks before a calendar goes with everything in it, and says how much that is. */
export function DeleteCalendar({
  calendar,
  onClose,
}: {
  calendar: CalendarInfo;
  onClose: () => void;
}) {
  const { session, deleteCalendar } = useCalendarState();
  const audience = useAudience(calendar);
  const [count, setCount] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { title } = calendar;
  useEffect(() => {
    let live = true;
    calendarEvents(session, calendar).then(
      (events) => live && setCount(events.length),
      () =>
        live && setError("Couldn't look at this calendar. Check your connection and try again."),
    );
    return () => {
      live = false;
    };
  }, [session, calendar]);
  const others = audience && audienceText(audience);
  return (
    <AlertDialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <AlertDialogContent>
        <AlertDialogTitle>Delete '{title}'?</AlertDialogTitle>
        <AlertDialogDescription>
          {count === undefined
            ? "Counting its events…"
            : count === 0
              ? "It has no events."
              : `${count === 1 ? "The event" : `All ${count} events`} in it will be deleted too.`}{" "}
          {others && "The people you share it with lose it as well. "}
          This can't be undone. To keep a copy, cancel and export the calendar first.
        </AlertDialogDescription>
        {error && <p role="alert">{error}</p>}
        <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
        <Button
          variant="destructive"
          disabled={busy || count === undefined}
          onClick={() => {
            setBusy(true);
            setError("");
            deleteCalendar(calendar).then(
              () => {
                toast(`Deleted '${title}'`);
                onClose();
              },
              (failure: Error) => {
                setBusy(false);
                setError(failure.message);
              },
            );
          }}
        >
          {busy ? "Deleting…" : "Delete calendar"}
        </Button>
      </AlertDialogContent>
    </AlertDialog>
  );
}
