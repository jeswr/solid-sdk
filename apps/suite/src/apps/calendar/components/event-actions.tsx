// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { toast } from "@jeswr/suite-ui";
import { useRouter } from "next/navigation";
import { useCallback } from "react";
import type { CalendarDate, CalendarEvent, StoredItem } from "../lib/model";
import { CalendarHttpError } from "../lib/model";
import { useCalendarState, useEventMutations } from "../state/calendar-context";
import { deletedText, deleteEvent, deletionNote } from "../state/deletion";
import {
  accountHolding,
  calendarHolding,
  newEventHref,
  occurrenceSource,
  type SeriesMode,
} from "../state/editing";
import { SharedSaveError } from "../state/shared";
import { localZone } from "../state/time-zone";
import type { Occurrence } from "../state/view";
import { useCalendarEditing } from "./event-editor";

/** Delete with Undo, shared by the event's details and its editor. */
export function useDeleteEvent() {
  const { session, known, trash, reload } = useCalendarState();
  const mutations = useEventMutations();
  return useCallback(
    async (source: StoredItem<CalendarEvent>, at: CalendarDate, mode: SeriesMode) => {
      const shared = Boolean(calendarHolding(known, source.url)?.shared);
      const remove = (keep?: string) =>
        deleteEvent(
          accountHolding(session, known, source.url),
          mutations,
          source,
          at,
          mode,
          localZone(),
          { shared, ...(keep ? { keep } : {}) },
        );
      if (shared) {
        await remove();
        // The person was told before they agreed to it that this can't be undone.
        toast(deletedText(source.data, mode));
        return;
      }
      const deletion = await trash.deleting(remove);
      const { undo } = deletion;
      toast(deletedText(source.data, mode), {
        description: deletionNote(deletion),
        ...(undo && {
          duration: 10_000,
          action: {
            label: "Undo",
            onClick: () =>
              void undo().then(reload, () =>
                toast.error("Couldn't bring the event back. It may have changed since."),
              ),
          },
        }),
      });
    },
    [session, known, mutations, trash, reload],
  );
}

/** What the details of an open event offer besides editing. */
export function useEventActions() {
  const { session, known, writes } = useCalendarState();
  const editing = useCalendarEditing();
  const router = useRouter();
  const remove = useDeleteEvent();
  return {
    remove: async (occurrence: Occurrence, mode: SeriesMode) => {
      try {
        const source = await occurrenceSource(session, known, writes, occurrence);
        await remove(source, occurrence.data.start, mode);
        return true;
      } catch (failure) {
        // The save path already said what went wrong with a refused write.
        if (Object(failure).status === 403)
          toast.error("You don't have access to delete this event.");
        else if (failure instanceof SharedSaveError) toast.error(failure.message);
        else if (!(failure instanceof CalendarHttpError))
          toast.error("Couldn't delete the event. Please try again.");
        return false;
      }
    },
    /** Opens the editor on a copy; nothing is saved until the person does. */
    duplicate: (occurrence: Occurrence, returnTo: string) => {
      // The copy is one event, even of a series, and has its own identity.
      const { uid: _uid, recurrence: _recurrence, ...copy } = occurrence.data;
      // The copy goes to one of the person's own calendars, which the editor picks, when the event
      // is in one that others keep: what someone else shared isn't copied back to them unasked.
      const { imported, hosted, shared } = occurrence.calendar;
      const data =
        imported || hosted || shared
          ? { ...copy, inCalendar: "" }
          : { ...copy, inCalendar: `${occurrence.calendar.url}#it`, retainFrom: occurrence.url };
      editing?.startDraft(data);
      router.push(newEventHref(data, returnTo));
    },
  };
}
