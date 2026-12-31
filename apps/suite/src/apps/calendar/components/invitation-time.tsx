// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, toast } from "@jeswr/suite-ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { OpenWithAccount } from "@/components/open-with-account";
import { EntryChangedError } from "../state/add-to-calendar";
import { useCalendarState } from "../state/calendar-context";
import type { InvitationTime, TimeChange } from "../state/invitation-time";
import { savedEventOf } from "../state/return-focus";
import { statusOf } from "../state/shared";
import type { Occurrence } from "../state/view";
import { Schedule } from "./add-to-calendar";

const changed = "The invitation or your calendar changed. Check the time again.";
function message(error: unknown, writing = false) {
  const status = statusOf(error);
  if (status === 403 || status === 401) return "You don't have access.";
  if (error instanceof EntryChangedError || status === 412) return changed;
  if (writing) return "Couldn't update the time. Check the invitation and try again.";
  return "Couldn't check the invitation. Try again when you're online.";
}

/** Only opened for a verified entry in this person's calendar. The calendar grid itself
 * never looks up invitations. The host's account prompt covers this one document only. */
export function InvitationTimePanel({ item, address }: { item: Occurrence; address: string }) {
  const { session, writes, reload, setSavedEvent, closeEvent } = useCalendarState();
  const [snapshot] = useState(item);
  const [time, setTime] = useState<InvitationTime>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [asked, setAsked] = useState(false);
  const version = useRef(0);
  const waiting = writes.some((write) => write.url === item.url && !write.confirmation);
  const check = useCallback(async () => {
    const id = ++version.current;
    const current = () => id === version.current && session.active?.() !== false;
    setTime(undefined);
    setError("");
    try {
      const { checkInvitationTime } = await import("../state/invitation-time");
      if (!current()) return;
      const next = await checkInvitationTime(session, snapshot, current);
      if (current()) setTime(next);
    } catch (failure) {
      if (current()) setError(message(failure));
    }
  }, [session, snapshot]);
  useEffect(() => {
    if (!waiting) void check();
    return () => {
      ++version.current;
    };
  }, [check, waiting]);
  const save = async ({ before, after, update }: TimeChange) => {
    const id = version.current;
    setSaving(true);
    try {
      const saved = await update();
      if (session.active?.() === false) return;
      if (!saved) {
        setError(changed);
        return;
      }
      reload();
      if (version.current === id) {
        setSavedEvent(savedEventOf({ ...after, name: before.name }, item.calendar.url));
        closeEvent();
      }
      toast.success("Time updated in your calendar.");
    } catch (failure) {
      setError(message(failure, true));
    } finally {
      setSaving(false);
    }
  };
  if (waiting)
    return (
      <p className="cal-muted">The invitation time will be checked once your changes are saved.</p>
    );
  if (error)
    return (
      <div className="cal-invite">
        <p role="alert">{error}</p>
        <Button size="sm" variant="outline" onClick={check}>
          Check again
        </Button>
      </div>
    );
  if (!time) return <p role="status">Checking the invitation time…</p>;
  if (time === "same") return null;
  if (time === "cancelled")
    return (
      <p role="status">The host has cancelled this event. Your copy is still in your calendar.</p>
    );
  if (time === "unavailable")
    return <p role="status">Open the invitation in Events to check the dates.</p>;
  if (time === "private") {
    const grant = session.mode === "solid" && session.grantResource;
    return (
      <section className="cal-invite" aria-label="Invitation time">
        <p>
          You don't have access. This is the time saved in your calendar. Open the invitation to
          check for changes.
        </p>
        {grant && !asked && (
          <OpenWithAccount
            url={address}
            kind="invitation"
            open={async () => {
              const id = version.current;
              await grant(address, { exact: true });
              if (id !== version.current || session.active?.() === false) return;
              setAsked(true);
              await check();
            }}
          />
        )}
      </section>
    );
  }
  const series = time.before.recurrence || time.after.recurrence;
  return (
    <section className="cal-invite" aria-label="Invitation time">
      <strong role="status">
        {series ? "The invitation has different dates." : "The invitation has a different time."}
      </strong>
      <p>
        In your calendar · <Schedule event={time.before} />
      </p>
      <p>
        On the invitation · <Schedule event={time.after} />
      </p>
      <p>
        {series && "Updating replaces the dates and exceptions for the whole series. "}Your notes
        and reminders will stay.
      </p>
      <div>
        <Button size="sm" disabled={saving} onClick={() => void save(time)}>
          {saving ? "Updating…" : series ? "Update all dates" : "Update time"}
        </Button>
        <Button size="sm" variant="ghost" disabled={saving} onClick={() => setTime("same")}>
          {series ? "Keep my dates" : "Keep my time"}
        </Button>
      </div>
    </section>
  );
}
