// AUTHORED-BY Claude Opus 5.6
/** The days of a trip in order, for its owner and for whoever it is shared with. */
import { bookingName, type Reservation, type Trip, tripDays } from "@jeswr/solid-trips";
import { IconButton } from "@jeswr/suite-ui";
import { Plus } from "lucide-react";
import type { ReactNode } from "react";
import { plainTextLinks } from "@/lib/plain-text-links";
import { clock, countdown, localDay, longDay, shortDay, upcoming } from "../lib/when";
import { BookingCard, NEXT_ID } from "./booking-card";

export function Itinerary({
  trip,
  bookings,
  now,
  reader,
  mark,
  actions,
  add,
}: {
  trip: Trip;
  bookings: readonly Reservation[];
  now: Date;
  reader?: string | undefined;
  mark?: (item: Reservation) => ReactNode;
  actions?: (item: Reservation) => ReactNode;
  /** Add a booking on a day. */
  add?: (day: string) => void;
}) {
  const today = localDay(now);
  const { days, undated } = tripDays(trip, bookings);
  const away = countdown(trip, today);
  // Before the day itself the date and the countdown say enough.
  const next = away && !away.startsWith("In ") ? upcoming(days, now) : undefined;
  const nextAt =
    next && (next.moment.phase === "end" ? next.moment.item.end : next.moment.item.start);
  const card = (moment: (typeof days)[number]["moments"][number]) => (
    <BookingCard
      key={`${moment.item.id} ${moment.phase}`}
      moment={moment}
      reader={reader}
      highlight={next?.moment === moment ? (next.now ? "Now" : "Next") : undefined}
      mark={mark?.(moment.item)}
      actions={actions?.(moment.item)}
    />
  );
  return (
    <>
      {next && nextAt && (
        <a className="tr-jump" href={`#${NEXT_ID}`}>
          <strong>{next.now ? "Now" : "Next"}</strong>
          <span>
            {next.moment.phase === "end" && "Leaving "}
            {bookingName(next.moment.item)},{" "}
            {nextAt.slice(0, 10) === today ? "today" : shortDay(nextAt)}
            {clock(nextAt) && ` at ${clock(nextAt)}`}
          </span>
        </a>
      )}
      {trip.notes && <p className="tr-notes">{plainTextLinks(trip.notes)}</p>}
      <div className="tr-days">
        {days.map((day) => (
          <section className="tr-day" key={day.date} aria-label={longDay(day.date)}>
            <div className="tr-day-head">
              <h2>{longDay(day.date)}</h2>
              {day.date === today && <span className="tr-today">Today</span>}
              {day.outside && <span className="tr-muted">Outside your trip dates</span>}
              {add && (
                <IconButton
                  variant="ghost"
                  label={`Add a booking on ${longDay(day.date)}`}
                  onClick={() => add(day.date)}
                >
                  <Plus size={18} aria-hidden="true" />
                </IconButton>
              )}
            </div>
            {day.moments.map(card)}
            {!day.moments.length && !day.staying.length && (
              <p className="tr-free">Nothing booked</p>
            )}
            {day.staying.map((item) => (
              <p className="tr-free" key={item.id}>
                Staying at {bookingName(item)}
              </p>
            ))}
          </section>
        ))}
        {undated.length > 0 && (
          <section className="tr-day" aria-label="No date yet">
            <div className="tr-day-head">
              <h2>No date yet</h2>
            </div>
            {undated.map((item) => card({ item, phase: "start" }))}
          </section>
        )}
      </div>
    </>
  );
}
