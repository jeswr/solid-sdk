// AUTHORED-BY Claude Opus 5.6
import { bookingName, isAllDay, type Reservation, type Trip } from "@jeswr/solid-trips";
import type { CalendarEntry } from "@/apps/calendar/components/add-to-calendar";
import { readWords } from "./packing";
import { instant } from "./when";

export const placeOf = (item: Reservation) =>
  [item.location, item.address].filter(Boolean).join(", ") || undefined;
/** One booking as a calendar entry: a stay covers its days, anything else its hours. */
export function bookingEntry(item: Reservation): CalendarEntry | undefined {
  const { start, end } = item;
  if (!start) return undefined;
  const lodging = item.kind === "LodgingReservation";
  const allDay = lodging || isAllDay(start);
  const notes = [
    item.number,
    item.provider,
    item.reservationNumber && `Confirmation ${item.reservationNumber}`,
    item.notes,
  ].filter(Boolean);
  return {
    source: item.id,
    name: bookingName(item),
    start: allDay ? start.slice(0, 10) : instant(start),
    end: end && (allDay ? end.slice(0, 10) : isAllDay(end) ? undefined : instant(end)),
    location: placeOf(item) ?? item.from ?? item.fromAddress,
    description: notes.join("\n") || undefined,
  };
}
/** The trip itself across its days, then each booking that has a date. */
export function tripEntries(trip: Trip, bookings: readonly Reservation[]): CalendarEntry[] {
  return [
    {
      source: trip.id,
      name: trip.name,
      start: trip.startDate,
      end: trip.endDate,
      location: trip.destination,
      description: readWords(trip).text.trim() || undefined,
    },
    ...bookings.map(bookingEntry).filter((entry): entry is CalendarEntry => !!entry),
  ];
}
