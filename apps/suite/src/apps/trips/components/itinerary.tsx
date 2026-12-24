// AUTHORED-BY Claude Opus 5.6
/** The days of a trip in order, for its owner and for whoever it is shared with. */
import {
  bookingName,
  type Reservation,
  type Trip,
  tripBookings,
  tripDays,
} from "@jeswr/solid-trips";
import { Button, IconButton } from "@jeswr/suite-ui";
import { ChevronDown, Plus } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { plainTextLinks } from "@/lib/plain-text-links";
import { placeOf } from "../lib/calendar-entries";
import { money, tripCost } from "../lib/cost";
import { readWords, writeWords } from "../lib/packing";
import { clock, countdown, localDay, longDay, shortDay, upcoming } from "../lib/when";
import { BookingCard, Confirmation, MapLink, NEXT_ID } from "./booking-card";
import { PackingList } from "./packing-list";

export function Itinerary({
  trip,
  bookings,
  now,
  reader,
  mark,
  actions,
  add,
  write,
  addIdea,
  disabled = false,
}: {
  trip: Trip;
  bookings: readonly Reservation[];
  now: Date;
  reader?: string | undefined;
  mark?: (item: Reservation) => ReactNode;
  actions?: (item: Reservation) => ReactNode;
  /** Add a booking on a day. */
  add?: (day: string) => void;
  /** Change what is written on the trip. Hands over what makes the change to the latest of it. */
  write?: (change: (trip: Trip) => Pick<Trip, "notes" | "checklist">) => void;
  /** Add something that has no date yet. */
  addIdea?: () => void;
  /** Nothing can be changed just now. */
  disabled?: boolean;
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
  const { text, packing } = readWords(trip);
  const all = tripBookings(trip, bookings);
  const { totals, priced, counted } = tripCost(all);
  const extras = (
    <>
      {text && <p className="tr-notes">{plainTextLinks(text)}</p>}
      {priced > 0 && (
        <p className="tr-cost">
          <span>Cost so far</span>{" "}
          <strong>{totals.map(({ price, currency }) => money(price, currency)).join(" + ")}</strong>{" "}
          {priced < counted && (
            <span className="tr-muted">
              for {priced} of {counted} bookings
            </span>
          )}
        </p>
      )}
      <PackingList
        items={packing}
        disabled={disabled}
        change={
          write &&
          ((edit) =>
            write((latest) => {
              const now = readWords(latest);
              return writeWords({ ...now, packing: edit(now.packing) });
            }))
        }
      />
    </>
  );
  // Someone on their way looks for today. A journey that began yesterday is still under way.
  const from = next && next.moment.phase === "start" ? nextAt?.slice(0, 10) : undefined;
  const onward = from && from < today ? from : today;
  const underWay = trip.startDate <= today && today <= trip.endDate;
  const earlier = underWay ? days.filter(({ date }) => date < onward) : [];
  const [unfolded, setUnfolded] = useState(false);
  const folded = earlier.reduce((sum, day) => sum + day.moments.length, 0);
  const before = useRef(folded);
  useEffect(() => {
    // One that was just added there must be seen to have arrived.
    if (folded > before.current && add) setUnfolded(true);
    before.current = folded;
  }, [folded, add]);
  const dayOf = (day: (typeof days)[number]) => (
    <section className="tr-day" key={day.date} aria-label={longDay(day.date)}>
      <div className="tr-day-head">
        <h2>{longDay(day.date)}</h2>
        {day.date === today && <span className="tr-today">Today</span>}
        {day.outside && <span className="tr-muted">Outside your trip dates</span>}
        {add && (
          <IconButton
            variant="ghost"
            label={`Add a booking on ${longDay(day.date)}`}
            disabled={disabled}
            onClick={() => add(day.date)}
          >
            <Plus size={18} aria-hidden="true" />
          </IconButton>
        )}
      </div>
      {day.moments.map(card)}
      {!day.moments.length && !day.staying.length && <p className="tr-free">Nothing booked</p>}
      {day.staying.map((item) => {
        const place = placeOf(item);
        return (
          <div className="tr-free" key={item.id}>
            <p>Staying at {bookingName(item)}</p>
            {/* The way back to it, on a day whose own bookings don't say. */}
            {day.date === today && place && <MapLink place={place} />}
            {day.date === today && item.reservationNumber && (
              <Confirmation value={item.reservationNumber} />
            )}
          </div>
        );
      })}
    </section>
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
      {!underWay && extras}
      <div className="tr-days">
        {earlier.length > 0 && (
          <>
            <Button
              variant="ghost"
              className="tr-earlier"
              aria-expanded={unfolded}
              onClick={() => setUnfolded(!unfolded)}
            >
              <ChevronDown size={16} aria-hidden="true" />
              {earlier.length === 1 ? "1 earlier day" : `${earlier.length} earlier days`}
            </Button>
            {/* On paper the whole trip is wanted. */}
            <div className="tr-earlier-days" data-folded={!unfolded || undefined}>
              {earlier.map(dayOf)}
            </div>
          </>
        )}
        {days.slice(earlier.length).map(dayOf)}
        {undated.length > 0 && (
          <section className="tr-day" aria-label="No date yet">
            <div className="tr-day-head">
              <h2>No date yet</h2>
              {addIdea && (
                <IconButton
                  variant="ghost"
                  label="Add something without a date"
                  disabled={disabled}
                  onClick={addIdea}
                >
                  <Plus size={18} aria-hidden="true" />
                </IconButton>
              )}
            </div>
            {undated.map((item) => card({ item, phase: "start" }))}
          </section>
        )}
      </div>
      {underWay && extras}
    </>
  );
}
