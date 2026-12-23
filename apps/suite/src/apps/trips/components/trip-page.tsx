// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  bookingName,
  type Reservation,
  type Trip,
  tripBookings,
  tripDays,
} from "@jeswr/solid-trips";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import { ArrowLeft, MoreHorizontal, Plus } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { AddToCalendar } from "@/apps/calendar/components/add-to-calendar";
import { formatDays } from "@/lib/dates";
import { plainTextLinks } from "@/lib/plain-text-links";
import { AppHeading } from "@/shell/app-frame";
import { tripEntries } from "../lib/calendar-entries";
import { readView, viewHref, viewLabels } from "../lib/route";
import { clock, countdown, localDay, longDay, shortDay, upcoming } from "../lib/when";
import { useTrips } from "../state/trips-context";
import { BookingCard, NEXT_ID } from "./booking-card";
import { BookingEditor } from "./editors";

export function TripPage({
  trip,
  now,
  add,
  edit,
  leave,
}: {
  trip: Trip;
  now: Date;
  /** The "Add bookings" menu; its choices are the same on every page. */
  add: ReactNode;
  edit: () => void;
  /** Go back to the list the trip was on, after deleting. */
  leave: (list: string) => void;
}) {
  const { reservations, state, session } = useTrips();
  const [booking, setBooking] = useState<{ item?: Reservation; day?: string }>();
  const today = localDay(now);
  const { days, undated } = tripDays(trip, reservations);
  const bookings = tripBookings(trip, reservations);
  const away = countdown(trip, today);
  // Before the day itself the date and the countdown say enough.
  const next = away && !away.startsWith("In ") ? upcoming(days, now) : undefined;
  const nextAt =
    next && (next.moment.phase === "end" ? next.moment.item.end : next.moment.item.start);
  const back = readView(trip.archived ? "archive" : trip.endDate < today ? "past" : null);
  const card = (moment: (typeof days)[number]["moments"][number]) => (
    <BookingCard
      key={`${moment.item.id} ${moment.phase}`}
      moment={moment}
      trip={trip}
      highlight={next?.moment === moment ? (next.now ? "Now" : "Next") : undefined}
      edit={(item) => setBooking({ item })}
    />
  );
  return (
    <div className="tr-trip-page">
      <Link className="tr-back" href={viewHref(back)}>
        <ArrowLeft size={16} aria-hidden="true" />
        {viewLabels[back]}
      </Link>
      <header className="tr-head">
        <div>
          <AppHeading>{trip.name}</AppHeading>
          <p className="tr-muted">
            {[formatDays(trip.startDate, trip.endDate), trip.destination]
              .filter(Boolean)
              .join(" · ")}
            {away && <span className="tr-away">{away}</span>}
          </p>
        </div>
        <div className="tr-actions tr-trip-actions">
          {add}
          <AddToCalendar session={session} entries={tripEntries(trip, bookings)} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton variant="outline" label="More actions for this trip">
                <MoreHorizontal size={18} aria-hidden="true" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={edit}>Edit trip</DropdownMenuItem>
              {/* Once the menu has gone, so that it is not on the paper. */}
              <DropdownMenuItem onSelect={() => setTimeout(() => window.print(), 100)}>
                Print or save as PDF
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  const archived = !trip.archived;
                  state.edit(trip.id, { archived });
                  toast.success(archived ? "Trip archived" : "Trip restored", {
                    action: {
                      label: "Undo",
                      onClick: () => state.edit(trip.id, { archived: !archived }),
                    },
                  });
                }}
              >
                {trip.archived ? "Restore from archive" : "Archive"}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => {
                  const undo = state.removeTrip(trip.id);
                  leave(viewHref(back));
                  toast.success(`Deleted '${trip.name}'`, {
                    action: { label: "Undo", onClick: undo },
                  });
                }}
              >
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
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
              <IconButton
                variant="ghost"
                label={`Add a booking on ${longDay(day.date)}`}
                onClick={() => setBooking({ day: day.date })}
              >
                <Plus size={18} aria-hidden="true" />
              </IconButton>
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
      {booking && (
        <BookingEditor
          trip={trip}
          booking={booking.item}
          day={booking.day}
          close={() => setBooking(undefined)}
        />
      )}
    </div>
  );
}
