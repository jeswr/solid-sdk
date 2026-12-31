// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { Button, Popover, PopoverContent, PopoverTrigger, toast } from "@jeswr/suite-ui";
import { CalendarPlus, Check, Download } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useId, useRef, useState } from "react";
import { dateLocale } from "@/lib/dates";
import { saveBlob } from "@/lib/native/save-file";
import type { PodSession } from "@/lib/session/pod-session";
import type { CalendarEvent } from "../lib/model";
import {
  type AddedEntry,
  type AddResult,
  addEntries,
  addedHref,
  type CalendarEntry,
  EntryChangedError,
  entriesICal,
  lastCalendarKey,
  removeAdded,
  resultMessage,
  updateSchedule,
  usualCalendar,
} from "../state/add-to-calendar";
import { isGone } from "../state/first-calendar";
import { CalendarPrivacyError, createCalendar, discoverCalendars } from "../state/repository";
import {
  type CalendarInfo,
  eventDateRange,
  localDate,
  PALETTE,
  recurrenceSummary,
} from "../state/view";
import "./add-to-calendar.css";

export type { CalendarEntry } from "../state/add-to-calendar";

type State =
  | { step: "working"; label: string }
  | { step: "choose"; calendars: CalendarInfo[]; chosen: string }
  | { step: "none" }
  | { step: "done"; calendars: CalendarInfo[]; target: CalendarInfo; result: AddResult }
  | { step: "removed" }
  | { step: "kept"; message: string }
  | { step: "failed"; message: string; retry: () => void };

const plural = (count: number) => (count === 1 ? "event" : `${count} events`);

/** A repeating event keeps the clock of its own zone, so its times and days are told in it. */
export function Schedule({ event }: { event: CalendarEvent }) {
  const rule = event.recurrence;
  const timeZone = rule && event.timeZone;
  const day = new Intl.DateTimeFormat(dateLocale(), {
    day: "numeric",
    month: "short",
    ...(timeZone && { timeZone }),
  });
  const skipped = rule?.exceptDate?.map((date) =>
    day.format(typeof date === "string" ? localDate(date) : date),
  );
  return (
    <>
      {eventDateRange(event, timeZone)}
      {rule && <> · {recurrenceSummary(rule)}</>}
      {timeZone && <> · {timeZone}</>}
      {skipped?.length ? <> · not on {skipped.join(", ")}</> : null}
    </>
  );
}

/** The second occurrence of a local time when clocks go back can't be written as a
 * recurring local start. Keep the event visible and never give someone the wrong time. */
export async function downloadCalendar(entries: readonly CalendarEntry[], name: string) {
  let file: string;
  try {
    file = entriesICal(entries);
  } catch {
    toast.error("A calendar file can't represent these dates. Add them to your calendar by hand.");
    return;
  }
  try {
    await saveBlob(
      new Blob([file], { type: "text/calendar;charset=utf-8" }),
      name,
      "text/calendar",
    );
  } catch {
    toast.error("Couldn't save the calendar file. Try again.");
  }
}

/**
 * Adds dated things from another app to the person's calendar. With one calendar the click adds
 * at once; with several it asks which. Adding the same source again updates the earlier event.
 */
export function AddToCalendar({
  session,
  entries,
  openAt,
  label = "Add to calendar",
  disabled = false,
}: {
  session: PodSession;
  entries: CalendarEntry[];
  /** The occurrence being viewed. The saved entry still starts on the series' first day. */
  openAt?: Date | undefined;
  label?: string;
  disabled?: boolean;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<State>({ step: "working", label: "Finding your calendars…" });
  const heading = useId();
  const group = useId();
  // Only the latest click may report: closing and reopening starts again.
  const run = useRef(0);
  async function attempt(work: (show: (state: State) => void) => Promise<void>) {
    if (session.active?.() === false) return;
    const mine = ++run.current;
    const show = (next: State) => {
      if (run.current === mine && session.active?.() !== false) setState(next);
    };
    try {
      await work(show);
    } catch (error) {
      if (error instanceof EntryChangedError) return show({ step: "kept", message: error.message });
      show({
        step: "failed",
        message:
          (error as { status?: number }).status === 403
            ? "You don't have access to this calendar."
            : error instanceof CalendarPrivacyError
              ? error.message
              : "Couldn't reach your calendar. Check your connection and try again.",
        retry: () => void attempt(work),
      });
    }
  }
  const add = (calendars: CalendarInfo[], target: CalendarInfo) =>
    attempt(async (show) => {
      show({ step: "working", label: `Adding to ${target.title}…` });
      const result = await addEntries(session, calendars, target, entries);
      if (session.active?.() === false) return;
      try {
        localStorage.setItem(lastCalendarKey(session.webId), target.url);
      } catch {
        /* Private browsing: the choice is not kept. */
      }
      show({ step: "done", calendars, target, result });
    });
  const start = () =>
    attempt(async (show) => {
      show({ step: "working", label: "Finding your calendars…" });
      const { calendars, warnings } = await discoverCalendars(session);
      if (session.active?.() === false) return;
      const [only] = calendars;
      const unread = warnings.find(({ error }) => !isGone(error));
      if (unread) throw unread.error;
      if (!only) show({ step: "none" });
      else if (calendars.length === 1) void add(calendars, only);
      else {
        const chosen = usualCalendar(session.webId, calendars) ?? only;
        show({ step: "choose", calendars, chosen: chosen.url });
      }
    });
  const createAndAdd = () =>
    attempt(async (show) => {
      show({ step: "working", label: "Creating your calendar…" });
      const url = await createCalendar(session, "Personal", PALETTE[0] as string);
      if (session.active?.() === false) return;
      const { calendars } = await discoverCalendars(session);
      const made = calendars.find((calendar) => calendar.url === url);
      if (!made) throw new Error("The new calendar could not be read");
      void add(calendars, made);
    });
  const undo = (result: AddResult) =>
    attempt(async (show) => {
      show({ step: "working", label: "Removing…" });
      await removeAdded(session, result.entries);
      show({ step: "removed" });
    });
  const update = (done: Extract<State, { step: "done" }>, entry: AddedEntry) =>
    attempt(async (show) => {
      show({ step: "working", label: "Updating schedule…" });
      const updated = await updateSchedule(session, entry);
      show({
        ...done,
        result: {
          ...done.result,
          entries: done.result.entries.map((one) => (one === entry ? updated : one)),
        },
      });
    });
  const download = () =>
    void downloadCalendar(
      entries,
      `${(entries.length === 1 ? entries[0]?.name.replace(/[\\/:*?"<>|]/g, "-") : "") || "events"}.ics`,
    );
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) void start();
      }}
    >
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" disabled={disabled || !entries.length}>
          <CalendarPlus size={16} aria-hidden="true" />
          {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="cal-add" align="start" aria-labelledby={heading}>
        <h2 id={heading}>Add to calendar</h2>
        {state.step === "working" && <p role="status">{state.label}</p>}
        {state.step === "choose" && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              // A form around the button in the host app must not be sent too.
              event.stopPropagation();
              const target = state.calendars.find((calendar) => calendar.url === state.chosen);
              if (target) void add(state.calendars, target);
            }}
          >
            <fieldset>
              <legend>Which calendar?</legend>
              {state.calendars.map((calendar) => (
                <label key={calendar.url}>
                  <input
                    type="radio"
                    name={group}
                    checked={calendar.url === state.chosen}
                    onChange={() => setState({ ...state, chosen: calendar.url })}
                  />
                  <span className="cal-add-swatch" style={{ backgroundColor: calendar.colour }} />
                  {calendar.title}
                </label>
              ))}
            </fieldset>
            <Button type="submit">Add {plural(entries.length)}</Button>
          </form>
        )}
        {state.step === "none" && (
          <>
            <p>You don't have a calendar yet.</p>
            <Button type="button" onClick={() => void createAndAdd()}>
              Create one and add {plural(entries.length)}
            </Button>
          </>
        )}
        {state.step === "done" && (
          <>
            {state.result.entries.length > 0 && (
              <p role="status" className="cal-add-done">
                {!state.result.entries.some((item) => item.different?.review) && (
                  <Check size={16} aria-hidden="true" />
                )}
                {resultMessage(state.result)}
              </p>
            )}
            {state.result.entries.map(
              (entry) =>
                entry.different?.review && (
                  <div key={entry.url} className="cal-add-review">
                    <p>
                      <strong>Saved in {entry.calendar.title}</strong>
                      <br />
                      <Schedule event={entry.different.saved} />
                    </p>
                    <p>
                      <strong>New dates for {entry.different.review.offered.name}</strong>
                      <br />
                      <Schedule event={entry.different.review.offered} />
                    </p>
                    <Button type="button" onClick={() => void update(state, entry)}>
                      Update schedule
                    </Button>
                  </div>
                ),
            )}
            {state.result.failed.length > 0 && (
              <div role="alert">
                <p>
                  {state.result.denied
                    ? "You don't have access to this calendar."
                    : `Couldn't add ${state.result.failed.join(", ")}.`}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void add(state.calendars, state.target)}
                >
                  Try again
                </Button>
              </div>
            )}
            {state.result.entries.length > 0 && (
              <div className="cal-add-actions">
                <Button asChild>
                  <Link href={addedHref(state.result.entries, openAt)}>Open in Calendar</Link>
                </Button>
                {state.result.entries.some((entry) => entry.outcome === "added") && (
                  <Button type="button" variant="ghost" onClick={() => void undo(state.result)}>
                    Undo
                  </Button>
                )}
              </div>
            )}
          </>
        )}
        {state.step === "kept" && <p role="status">{state.message}</p>}
        {state.step === "removed" && <p role="status">Removed from your calendar.</p>}
        {state.step === "failed" && (
          <div role="alert">
            <p>{state.message}</p>
            <Button type="button" variant="outline" onClick={state.retry}>
              Try again
            </Button>
          </div>
        )}
        <Button type="button" variant="ghost" className="cal-add-file" onClick={download}>
          <Download size={16} aria-hidden="true" />
          Download .ics file
        </Button>
      </PopoverContent>
    </Popover>
  );
}
