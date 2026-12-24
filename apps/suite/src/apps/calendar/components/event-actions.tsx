// AUTHORED-BY Claude Opus 5.6
"use client";
import { toast } from "@jeswr/suite-ui";
import { useRouter } from "next/navigation";
import { useCallback } from "react";
import type { CalendarDate, CalendarEvent, StoredItem } from "../lib/model";
import { CalendarHttpError } from "../lib/model";
import { useCalendarState, useEventMutations } from "../state/calendar-context";
import { deletedText, deleteEvent, noUndo } from "../state/deletion";
import { newEventHref, occurrenceSource, type SeriesMode } from "../state/editing";
import { localZone } from "../state/time-zone";
import type { Occurrence } from "../state/view";
import { useCalendarEditing } from "./event-editor";

/** Delete with Undo, shared by the event's details and its editor. */
export function useDeleteEvent() {
  const { session, reload } = useCalendarState();
  const mutations = useEventMutations();
  return useCallback(
    async (source: StoredItem<CalendarEvent>, at: CalendarDate, mode: SeriesMode) => {
      const undo = await deleteEvent(session, mutations, source, at, mode, localZone());
      if (!undo) {
        toast(deletedText(source.data, mode), { description: noUndo });
        return;
      }
      toast(deletedText(source.data, mode), {
        duration: 10_000,
        action: {
          label: "Undo",
          onClick: () =>
            void undo().then(reload, () =>
              toast.error("Couldn't bring the event back. It may have changed since."),
            ),
        },
      });
    },
    [session, mutations, reload],
  );
}

/** What the details of an open event offer besides editing. */
export function useEventActions() {
  const { session, calendars, writes } = useCalendarState();
  const editing = useCalendarEditing();
  const router = useRouter();
  const remove = useDeleteEvent();
  return {
    remove: async (occurrence: Occurrence, mode: SeriesMode) => {
      try {
        const list = calendars.status === "ready" ? calendars.calendars : [];
        const source = await occurrenceSource(session, list, writes, occurrence);
        await remove(source, occurrence.data.start, mode);
        return true;
      } catch (failure) {
        // The save path already said what went wrong with a refused write.
        if (!(failure instanceof CalendarHttpError))
          toast.error("Couldn't delete the event. Please try again.");
        return false;
      }
    },
    /** Opens the editor on a copy; nothing is saved until the person does. */
    duplicate: (occurrence: Occurrence, returnTo: string) => {
      // The copy is one event, even of a series, and has its own identity.
      const { uid: _uid, recurrence: _recurrence, ...copy } = occurrence.data;
      // Nothing can be saved in an imported calendar, so the editor picks one of the person's own.
      const data = occurrence.calendar.imported
        ? { ...copy, inCalendar: "" }
        : { ...copy, inCalendar: `${occurrence.calendar.url}#it`, retainFrom: occurrence.url };
      editing?.startDraft(data);
      router.push(newEventHref(data, returnTo));
    },
  };
}
