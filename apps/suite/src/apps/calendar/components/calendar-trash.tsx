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
import { calendarAudience } from "../state/sharing";
import { TRASH_DAYS } from "../state/trash";
import {
  type DeletedEvent,
  deleteForever,
  loadTrash,
  restoreEvent,
  trashAudience,
} from "../state/trash-store";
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
const holding = (calendars: readonly CalendarInfo[], item: DeletedEvent) =>
  calendars.find(({ container }) => container === item.container);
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
  const { session, calendars, revision, reload, withdrawal } = useCalendarState();
  const router = useRouter();
  const [state, setState] = useState<State>({ status: "loading" });
  const [asking, setAsking] = useState<{ all: boolean; items: DeletedEvent[] }>();
  const [homeless, setHomeless] = useState<DeletedEvent>();
  const [busy, setBusy] = useState(false);
  /** Undefined until the pod has said who can see Trash. */
  const [seenBy, setSeenBy] = useState<Awaited<ReturnType<typeof trashAudience>>>();
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLUListElement>(null);
  /** Where the keyboard goes on: the button that asked, or the row an event has just left. */
  const next = useRef<HTMLElement | number | undefined>(undefined);
  const latest = useRef(0);
  const reading = useRef<Promise<void>>(undefined);
  const read = useCallback(async () => {
    latest.current += 1;
    const turn = latest.current;
    let found: State;
    try {
      found = { status: "ready", ...(await loadTrash(session)) };
    } catch (error) {
      found = { status: "error", error };
    }
    if (turn === latest.current) setState(found);
  }, [session]);
  const load = useCallback(() => {
    reading.current = read();
    return reading.current;
  }, [read]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a revision asks for another reading
  useEffect(() => {
    void load();
    return () => {
      latest.current += 1;
    };
  }, [load, revision]);
  const items = state.status === "ready" ? state.items : NONE;
  const some = items.length > 0;
  useEffect(() => {
    // An empty Trash may have no folder yet, and there is nothing in it to see.
    if (!some) return;
    let current = true;
    void trashAudience(session).then(
      (found) => current && setSeenBy(found),
      () => current && setSeenBy("failed"),
    );
    return () => {
      current = false;
    };
  }, [some, session]);
  const own = calendars.status === "ready" ? calendars.calendars : [];

  // Once nothing is under way or in front: a button that is held back takes no focus.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the rows are read from the page as it now is
  useEffect(() => {
    if (busy || asking || homeless || next.current === undefined) return;
    const to = next.current;
    next.current = undefined;
    if (typeof to !== "number") {
      to.focus();
      return;
    }
    const rows = list.current?.children ?? [];
    const row = rows[Math.min(to, rows.length - 1)];
    (row?.querySelector<HTMLElement>("button") ?? heading.current)?.focus();
  }, [busy, asking, homeless, items]);

  /** Runs one change with everything else held back, then shows what is left. */
  async function change(index: number, run: () => Promise<void>) {
    setBusy(true);
    try {
      await run();
    } finally {
      // Another reading may have started since, and only the last one is shown.
      let last = load();
      await last;
      while (reading.current && reading.current !== last) {
        last = reading.current;
        await last;
      }
      next.current = index;
      setBusy(false);
    }
  }
  const putBack = (item: DeletedEvent, calendar: CalendarInfo) => {
    const { name, start } = item.event;
    setHomeless(undefined);
    void change(items.indexOf(item), async () => {
      // Its deletion may be waiting for a connection, and would take it away again. One that is
      // on its way must end first: until then the copy may be all there is.
      if (withdrawal(item.original)?.() === false) throw new Error("Still being deleted");
      await restoreEvent(session, item, calendar);
      reload();
      const audience = await calendarAudience(session, calendar);
      toast(`Restored '${name}' to ${calendar.title}`, {
        ...((!audience || audience.people > 0 || audience.link) && {
          description: "Everyone who can see that calendar can see it.",
        }),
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
  const restore = (item: DeletedEvent, button: HTMLElement) => {
    if (calendars.status !== "ready") {
      toast.error("Your calendars couldn't be loaded. Please try again.");
      return;
    }
    const calendar = holding(own, item);
    if (calendar) putBack(item, calendar);
    else if (
      calendars.warnings.some(
        ({ calendarUrl, error }) => item.calendars.includes(calendarUrl) && !isGone(error),
      )
    )
      toast.error("The calendar it was in couldn't be read. Please try again.");
    else {
      next.current = button;
      setHomeless(item);
    }
  };
  const ask = (all: boolean, items: DeletedEvent[], button: HTMLElement) => {
    next.current = button;
    setAsking({ all, items });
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
            onClick={({ currentTarget }) => ask(true, items, currentTarget)}
          >
            Empty trash
          </Button>
        )}
      </header>
      <p className="cal-muted">
        Events you delete from your calendars stay here for {TRASH_DAYS} days
        {seenBy === "owner" && ", where only you can see them"}.
        {seenBy === "others" &&
          " Other people can see them too, because the folder they are in is shared."}
        {(seenBy === "unknown" || seenBy === "failed") &&
          " Your pod couldn't confirm that only you can see them."}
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
              const calendar = holding(own, item);
              return (
                <li key={url}>
                  <div>
                    <h2 dir="auto">{event.name}</h2>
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
                      onClick={({ currentTarget }) => restore(item, currentTarget)}
                    >
                      <RotateCcw size={16} aria-hidden="true" />
                      Restore<span className="sr-only"> {event.name}</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="cal-delete cal-tall"
                      disabled={busy}
                      onClick={({ currentTarget }) => ask(false, [item], currentTarget)}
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
            <AlertDialogAction variant="destructive" onClick={() => remove(asking.items)}>
              {asking.all ? "Empty trash" : "Delete forever"}
            </AlertDialogAction>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </section>
  );
}
