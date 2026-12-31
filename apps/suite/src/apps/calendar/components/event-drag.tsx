// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { toast } from "@jeswr/suite-ui";
import {
  type ButtonHTMLAttributes,
  createContext,
  type ReactNode,
  type RefCallback,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { type CalendarEvent, CalendarHttpError, calendarIO, type StoredItem } from "../lib/model";
import { useCalendarState, useEventMutations } from "../state/calendar-context";
import {
  type DragGesture,
  type DragKind,
  dayPinned,
  draggedEvent,
  dropAnnouncement,
  passedThreshold,
  sameTiming,
} from "../state/drag";
import {
  accountHolding,
  applySeriesPlan,
  editorRecurrence,
  occurrenceSource,
  planSeriesEdit,
  removeReplacement,
  type SeriesMode,
  type SeriesReplacement,
} from "../state/editing";
import { SharedSaveError } from "../state/shared";
import { undoChange } from "../state/undo-change";
import { isReadOnly, type Occurrence } from "../state/view";
import { SeriesScopeDialog } from "./series-scope-dialog";

/** Where a chip is dragged: the timed grid, the week/day all-day row, or the month grid. */
export type DragSurface = "time" | "all-day" | "month";
/**
 * Called at pointer-down with the origin. Returns a locator from a later pointer position to a
 * gesture, or undefined while the pointer is over no target (the preview then stays put).
 */
export type DragOrigin = (
  x: number,
  y: number,
) => (x: number, y: number) => Omit<DragGesture, "kind"> | undefined;
export interface ActiveDrag {
  occurrence: Occurrence;
  surface: DragSurface;
  kind: DragKind;
  /** The occurrence's timing at the drop target (its own timing when nothing changes). */
  preview: CalendarEvent;
  /** Dropped: waiting for the scope choice, or for the optimistic write to appear. */
  settling?: "scope" | "saving";
}
export type DragSourceProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  ref: RefCallback<HTMLButtonElement>;
  "data-draggable": "";
  "data-dragging"?: DragKind | undefined;
};
interface Gesture {
  pointerId: number;
  pointerType: string;
  x: number;
  y: number;
  element: HTMLElement;
  locate: ReturnType<DragOrigin>;
  occurrence: Occurrence;
  surface: DragSurface;
  kind: DragKind;
  started: boolean;
}
/** A finger held this long on an event picks it up; one that moves sooner scrolls. */
const HOLD = 450;
interface Pending {
  occurrence: Occurrence;
  next: CalendarEvent;
  kind: DragKind;
  source: Promise<StoredItem<CalendarEvent>>;
}
const Context = createContext<
  | {
      active: ActiveDrag | undefined;
      source: (
        occurrence: Occurrence,
        surface: DragSurface,
        origin: DragOrigin,
      ) => DragSourceProps | undefined;
    }
  | undefined
>(undefined);
export function useEventDrag() {
  return useContext(Context);
}

/**
 * Drag-and-drop for event chips, with a finger once it has rested on one. The keyboard alternative is
 * the Edit dialog (WCAG 2.5.7). Saves go through the editor's series planning and mutations.
 */
export function CalendarDragProvider({ children }: { children: ReactNode }) {
  const { known, session, writes, reload } = useCalendarState();
  const mutations = useEventMutations();
  const [active, setActiveState] = useState<ActiveDrag>();
  const [pending, setPending] = useState<Pending>();
  // A replacement whose cleanup failed; the next drop removes it before writing anything else.
  const leftover = useRef<SeriesReplacement>({ current: undefined });
  const [announcement, setAnnouncement] = useState("");
  const activeRef = useRef<ActiveDrag | undefined>(undefined);
  const gesture = useRef<Gesture | undefined>(undefined);
  const suppressClick = useRef(false);
  const hold = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(hold.current), []);
  // While a finger carries an event the page stays still; any other touch scrolls as usual.
  const [still] = useState(() => (element: HTMLButtonElement | null) => {
    const block = (event: TouchEvent) => {
      if (gesture.current?.started && event.cancelable) event.preventDefault();
    };
    element?.addEventListener("touchmove", block, { passive: false });
    return () => element?.removeEventListener("touchmove", block);
  });
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const setActive = useCallback(
    (update: (current: ActiveDrag | undefined) => ActiveDrag | undefined) => {
      activeRef.current = update(activeRef.current);
      setActiveState(activeRef.current);
    },
    [],
  );
  // The optimistic write has replaced the original chip: retire the ghost.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change in writes is the signal
  useEffect(() => {
    if (activeRef.current?.settling === "saving") setActive(() => undefined);
  }, [writes, setActive]);
  // A drag's trailing click must not open details; keyboard clicks are never swallowed.
  useEffect(() => {
    const reset = () => {
      setTimeout(() => {
        suppressClick.current = false;
      }, 0);
    };
    addEventListener("pointerup", reset, true);
    addEventListener("pointercancel", reset, true);
    return () => {
      removeEventListener("pointerup", reset, true);
      removeEventListener("pointercancel", reset, true);
    };
  }, []);
  const dragging = Boolean(active && !active.settling);
  useEffect(() => {
    if (!dragging) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const current = gesture.current;
      gesture.current = undefined;
      if (current?.element.hasPointerCapture(current.pointerId))
        current.element.releasePointerCapture(current.pointerId);
      setActive(() => undefined);
      setAnnouncement("Move cancelled");
    };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, [dragging, setActive]);

  function sourceFor(occurrence: Occurrence): Promise<StoredItem<CalendarEvent>> {
    const source = occurrenceSource(session, known, writes, occurrence);
    // Awaited only once a scope is chosen; until then a failure is not an unhandled one.
    source.catch(() => undefined);
    return source;
  }
  async function commit(
    { occurrence, next, kind, source: sourcePromise }: Pending,
    mode: SeriesMode,
  ) {
    const replacement: SeriesReplacement = { current: undefined };
    setActive((current) => current && { ...current, settling: "saving" });
    try {
      await removeReplacement(mutations, leftover.current);
      const source = await sourcePromise;
      // Start from the freshly loaded source, not the cached occurrence, so the write (sent with
      // the source's etag) cannot overwrite fields another device changed since the range loaded.
      const edited: CalendarEvent = {
        ...source.data,
        start: next.start,
        end: next.end,
        recurrence: editorRecurrence(source.data.recurrence, next.start, zone),
      };
      const plan = planSeriesEdit(source.data, occurrence.data.start, edited, mode, zone);
      let createdUrl: string | undefined;
      const { compound } = mutations;
      await applySeriesPlan({
        plan,
        source,
        mode,
        target: occurrence.calendar,
        mutations: {
          ...mutations,
          create: (url, ...rest) => {
            createdUrl = url;
            return mutations.create(url, ...rest);
          },
          ...(compound && {
            compound: (create, ...rest) => {
              createdUrl = create.url;
              return compound(create, ...rest);
            },
          }),
        },
        replacement,
      });
      const { fetch, storageUrl } = accountHolding(session, known, source.url);
      const undo = undoChange({
        mutations,
        load: (url) => calendarIO(fetch, storageUrl).loadEvent(url),
        source,
        plan,
        createdUrl,
      });
      const said = dropAnnouncement(occurrence.data.name, next, kind, zone);
      // Said once: a screen reader hears the message with Undo too.
      setAnnouncement(undo ? "" : said);
      if (undo)
        toast(said, {
          // One at a time: Undo is for the last change.
          id: "calendar-moved",
          duration: 10_000,
          action: {
            label: "Undo",
            onClick: () =>
              void undo().then(reload, () =>
                toast.error("Couldn't undo this. The event may have changed since."),
              ),
          },
        });
    } catch (failure) {
      let message: string | undefined;
      if (replacement.current) {
        // applySeriesPlan couldn't remove the replacement; the next drop retries it.
        leftover.current.current = replacement.current;
        message =
          "Couldn't finish moving the event, so a copy of it may remain. Your next move removes it, or delete it yourself.";
      } else if (Object(failure).status === 403)
        message = "You don't have access to change this event.";
      else if (failure instanceof SharedSaveError) message = failure.message;
      else if (!(failure instanceof CalendarHttpError))
        // The save path already reported (and reverted) a failed pod write.
        message =
          failure instanceof Error && failure.message.startsWith("Reconnect")
            ? "Reconnect before moving a recurring event."
            : "Couldn't move the event. Your change was reverted.";
      if (message) toast.error(message);
      setAnnouncement(`Couldn't move ${occurrence.data.name}.`);
    } finally {
      setActive((current) =>
        current?.occurrence.id === occurrence.id && current.settling === "saving"
          ? undefined
          : current,
      );
    }
  }
  function drop(dropped: Gesture) {
    const current = activeRef.current;
    const next = current?.preview;
    if (!current || !next || sameTiming(next, dropped.occurrence.data)) {
      setActive(() => undefined);
      return;
    }
    const intent: Pending = {
      occurrence: dropped.occurrence,
      next,
      kind: dropped.kind,
      source: sourceFor(dropped.occurrence),
    };
    if (dropped.occurrence.data.recurrence) {
      setActive((value) => value && { ...value, settling: "scope" });
      setPending(intent);
    } else void commit(intent, "all");
  }
  function cancel(pointerId: number) {
    if (gesture.current?.pointerId !== pointerId) return;
    clearTimeout(hold.current);
    gesture.current = undefined;
    setActive(() => undefined);
  }
  function source(
    occurrence: Occurrence,
    surface: DragSurface,
    origin: DragOrigin,
  ): DragSourceProps | undefined {
    // An import replaces its events when it next runs, and someone else's calendar may only be
    // for looking at: moving one would not last.
    if (isReadOnly(occurrence.calendar)) return undefined;
    return {
      ref: still,
      "data-draggable": "",
      "data-dragging":
        active && !active.settling && active.occurrence.id === occurrence.id
          ? active.kind
          : undefined,
      onPointerDown: (event) => {
        if (event.button !== 0 || !event.isPrimary || gesture.current || pending) return;
        const kind: DragKind =
          surface === "time" && (event.target as Element).closest(".cal-resize-handle")
            ? "resize-end"
            : "move";
        gesture.current = {
          pointerId: event.pointerId,
          pointerType: event.pointerType,
          x: event.clientX,
          y: event.clientY,
          element: event.currentTarget,
          locate: origin(event.clientX, event.clientY),
          occurrence,
          surface,
          kind,
          started: false,
        };
        suppressClick.current = false;
        // A swipe across an event scrolls and a tap opens it: a finger has to rest on it first.
        if (event.pointerType === "touch") {
          const { currentTarget, pointerId } = event;
          clearTimeout(hold.current);
          hold.current = setTimeout(() => {
            const current = gesture.current;
            if (current?.pointerId !== pointerId) return;
            current.started = true;
            suppressClick.current = true;
            currentTarget.setPointerCapture(pointerId);
            navigator.vibrate?.(10);
            setActive(() => ({ occurrence, surface, kind, preview: occurrence.data }));
          }, HOLD);
          return;
        }
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerMove: (event) => {
        const current = gesture.current;
        if (current?.pointerId !== event.pointerId) return;
        if (!current.started) {
          if (
            !passedThreshold(
              event.clientX - current.x,
              event.clientY - current.y,
              current.pointerType,
            )
          )
            return;
          if (current.pointerType === "touch") {
            // Moved before it was picked up: this is a swipe.
            cancel(event.pointerId);
            return;
          }
          current.started = true;
          suppressClick.current = true;
        }
        event.preventDefault();
        const delta = current.locate(event.clientX, event.clientY);
        const shown = activeRef.current;
        if (!delta && shown) return;
        const preview =
          (delta &&
            draggedEvent(current.occurrence.data, { kind: current.kind, ...delta }, zone)) ??
          current.occurrence.data;
        if (shown && sameTiming(shown.preview, preview)) return;
        setActive(() => ({
          occurrence: current.occurrence,
          surface: current.surface,
          kind: current.kind,
          preview,
        }));
      },
      onPointerUp: (event) => {
        const current = gesture.current;
        if (current?.pointerId !== event.pointerId) return;
        clearTimeout(hold.current);
        gesture.current = undefined;
        if (current.started) drop(current);
      },
      // Holding a finger down asks some browsers for a menu.
      onContextMenu: (event) => {
        if (gesture.current?.pointerType === "touch") event.preventDefault();
      },
      onPointerCancel: (event) => cancel(event.pointerId),
      onLostPointerCapture: (event) => cancel(event.pointerId),
      onClickCapture: (event) => {
        if (!suppressClick.current) return;
        suppressClick.current = false;
        event.preventDefault();
        event.stopPropagation();
      },
    };
  }
  return (
    <Context value={{ active, source }}>
      {children}
      <div className="sr-only" role="status" aria-live="polite">
        {announcement}
      </div>
      <SeriesScopeDialog
        action={pending ? "save" : undefined}
        {...(pending && dayPinned(pending.occurrence.data, pending.next, zone)
          ? {
              modes: ["this"] as const,
              note: "This series repeats on set days, so only this event can move to another day.",
            }
          : {})}
        onChoose={(mode) => {
          if (!pending) return;
          setPending(undefined);
          void commit(pending, mode);
        }}
        onCancel={() => {
          setPending(undefined);
          setActive(() => undefined);
          setAnnouncement("Move cancelled");
        }}
      />
    </Context>
  );
}
