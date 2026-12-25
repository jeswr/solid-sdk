// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  EmptyState,
  LoadingSkeleton,
  renderAsync,
  toast,
} from "@jeswr/suite-ui";
import { RotateCcw, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatDay } from "@/lib/dates";
import { useCalendarState } from "../state/calendar-context";
import { isGone } from "../state/first-calendar";
import { TRASH_DAYS } from "../state/trash";
import { type DeletedEvent, deleteForever, loadTrash, restoreEvent } from "../state/trash-store";
import {
  type CalendarInfo,
  calendarHref,
  dateKey,
  eventDateRange,
  recurrenceSummary,
} from "../state/view";
import { CalendarLoadError } from "./calendar-states";

type State =
  | { status: "loading" }
  | { status: "error"; error: unknown }
  | ({ status: "ready" } & Awaited<ReturnType<typeof loadTrash>>);
const NONE: DeletedEvent[] = [];
const events = (count: number) => (count === 1 ? "1 event" : `${count} events`);

/** Asks where an event goes when the calendar it was in is no longer there. */
function ChooseCalendar({
  event,
  calendars,
  onChoose,
  onCancel,
}: {
  event: DeletedEvent;
  calendars: readonly CalendarInfo[];
  onChoose: (calendar: CalendarInfo) => void;
  onCancel: () => void;
}) {
  const [chosen, setChosen] = useState(calendars[0]?.url);
  const calendar = calendars.find(({ url }) => url === chosen);
  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="cal-create">
        <DialogTitle>Restore '{event.event.name}'</DialogTitle>
        <DialogDescription>
          {calendars.length
            ? "The calendar it was in is no longer there. Everyone who can see the calendar you choose will see it."
            : "The calendar it was in is no longer there. Create a calendar first, then restore it."}
        </DialogDescription>
        {calendars.length > 0 && (
          <label className="cal-field">
            Calendar
            <select value={chosen} onChange={(change) => setChosen(change.target.value)}>
              {calendars.map(({ url, title }) => (
                <option key={url} value={url}>
                  {title}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="cal-actions">
          {calendar && <Button onClick={() => onChoose(calendar)}>Restore</Button>}
          <Button variant="outline" onClick={onCancel}>
            Cancel
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** `/calendar/trash`: the events deleted from the person's own calendars. */
export function CalendarTrash() {
  const { session, calendars, revision, reload } = useCalendarState();
  const router = useRouter();
  const [state, setState] = useState<State>({ status: "loading" });
  const [asking, setAsking] = useState<{ all: boolean; items: DeletedEvent[] }>();
  const [homeless, setHomeless] = useState<DeletedEvent>();
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLUListElement>(null);
  /** The row whose event is on its way out: the keyboard goes on from there. */
  const left = useRef<number | undefined>(undefined);
  const latest = useRef(0);
  const load = useCallback(async () => {
    latest.current += 1;
    const turn = latest.current;
    let next: State;
    try {
      next = { status: "ready", ...(await loadTrash(session)) };
    } catch (error) {
      next = { status: "error", error };
    }
    if (turn === latest.current) setState(next);
  }, [session]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a revision asks for another reading
  useEffect(() => {
    void load();
    return () => {
      latest.current += 1;
    };
  }, [load, revision]);
  const land = useCallback(() => {
    if (left.current === undefined) return;
    const rows = list.current?.children ?? [];
    const row = rows[Math.min(left.current, rows.length - 1)];
    left.current = undefined;
    (row?.querySelector<HTMLElement>("button") ?? heading.current)?.focus();
  }, []);
  const items = state.status === "ready" ? state.items : NONE;
  const own = calendars.status === "ready" ? calendars.calendars : [];

  /** Runs one change with everything else held back, then shows what is left. */
  async function change(index: number, run: () => Promise<void>) {
    setBusy(true);
    try {
      await run();
      left.current = index;
    } finally {
      await load();
      setBusy(false);
    }
    requestAnimationFrame(land);
  }
  const putBack = (item: DeletedEvent, calendar: CalendarInfo) => {
    const { name, start } = item.event;
    setHomeless(undefined);
    void change(items.indexOf(item), async () => {
      await restoreEvent(session, item, calendar);
      reload();
      toast(`Restored '${name}' to ${calendar.title}`, {
        action: {
          label: "View",
          onClick: () => router.push(calendarHref("day", dateKey(start))),
        },
      });
    }).catch((error) => {
      toast.error(
        isGone(error)
          ? `'${name}' is no longer in Trash.`
          : `Couldn't restore '${name}'. It is still in Trash.`,
      );
    });
  };
  const restore = (item: DeletedEvent) => {
    if (calendars.status !== "ready") {
      toast.error("Your calendars couldn't be loaded. Please try again.");
      return;
    }
    const calendar = own.find(({ url }) => url === item.calendar);
    if (calendar) putBack(item, calendar);
    else if (
      calendars.warnings.some(
        ({ calendarUrl, error }) => calendarUrl === item.calendar && !isGone(error),
      )
    )
      toast.error("The calendar it was in couldn't be read. Please try again.");
    else setHomeless(item);
  };
  const remove = (chosen: DeletedEvent[]) => {
    const index = items.indexOf(chosen[0] as DeletedEvent);
    void change(index, async () => {
      const remaining = await deleteForever(session, chosen);
      if (remaining)
        toast.error(
          `${events(remaining)} couldn't be deleted. Check your connection and try again.`,
        );
    });
  };
  return (
    <section className="cal-trash" aria-labelledby="cal-trash-title">
      <header>
        <h1 id="cal-trash-title" ref={heading} tabIndex={-1}>
          Trash
        </h1>
        {items.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            className="cal-tall"
            disabled={busy}
            onClick={() => setAsking({ all: true, items })}
          >
            Empty trash
          </Button>
        )}
      </header>
      <p className="cal-muted">
        Events you delete from your calendars stay here for {TRASH_DAYS} days, where only you can
        see them.
      </p>
      {state.status === "ready" && state.incomplete && (
        <div className="cal-warning" role="status">
          <p>Some deleted events couldn't be read. They are still in Trash.</p>
          <Button variant="ghost" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      )}
      {renderAsync({
        // Each event says which calendar it was in, and goes back there.
        loading: (state.status === "loading" || calendars.status === "loading") && (
          <LoadingSkeleton label="Loading Trash" />
        ),
        error: state.status === "error" && (
          <CalendarLoadError error={state.error} retry={() => void load()} />
        ),
        empty: state.status === "ready" && !items.length && !state.incomplete && (
          <EmptyState
            headingLevel={2}
            title="Trash is empty"
            body="An event you delete can be restored from here."
            icon={<Trash2 size={24} aria-hidden="true" />}
          />
        ),
        children: items.length > 0 && (
          <ul ref={list} aria-labelledby="cal-trash-title">
            {items.map((item) => {
              const { event, url, deletedAt } = item;
              const calendar = own.find((known) => known.url === item.calendar);
              return (
                <li key={url}>
                  <div>
                    <h2>{event.name}</h2>
                    <p>
                      {eventDateRange(event)}
                      {event.recurrence && ` · ${recurrenceSummary(event.recurrence)}`}
                    </p>
                    <p className="cal-calendar-name">
                      {calendar && (
                        <span className="cal-swatch" style={{ backgroundColor: calendar.colour }} />
                      )}
                      {calendar?.title ??
                        (calendars.status === "ready" ? "Calendar no longer there" : "")}
                    </p>
                    <p className="cal-muted">Deleted {formatDay(deletedAt)}</p>
                  </div>
                  <div className="cal-trash-actions">
                    <Button
                      variant="outline"
                      size="sm"
                      className="cal-tall"
                      disabled={busy}
                      onClick={() => restore(item)}
                    >
                      <RotateCcw size={16} aria-hidden="true" />
                      Restore<span className="sr-only"> {event.name}</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="cal-delete cal-tall"
                      disabled={busy}
                      onClick={() => setAsking({ all: false, items: [item] })}
                    >
                      Delete forever<span className="sr-only"> {event.name}</span>
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        ),
      })}
      {homeless && (
        <ChooseCalendar
          event={homeless}
          calendars={own}
          onChoose={(calendar) => putBack(homeless, calendar)}
          onCancel={() => setHomeless(undefined)}
        />
      )}
      {asking && (
        <AlertDialog open onOpenChange={(open) => !open && setAsking(undefined)}>
          <AlertDialogContent>
            <AlertDialogTitle>
              {asking.all ? "Empty Trash?" : `Delete '${asking.items[0]?.event.name}' forever?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {asking.all
                ? `${events(asking.items.length)} will be deleted forever. This can't be undone.`
                : "This can't be undone."}
            </AlertDialogDescription>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => remove(asking.items)}>
              {asking.all ? "Empty trash" : "Delete forever"}
            </AlertDialogAction>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </section>
  );
}
