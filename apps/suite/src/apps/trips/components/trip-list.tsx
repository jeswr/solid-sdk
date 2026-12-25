// AUTHORED-BY Claude Opus 5.6
"use client";
import { bookingName, type Trip, tripBookings, tripDays } from "@jeswr/solid-trips";
import { MapPin } from "lucide-react";
import Link from "next/link";
import { formatDays } from "@/lib/dates";
import { tripHref } from "../lib/address";
import { clock, countdown, localDay, shortDay, upcoming } from "../lib/when";
import { useTrips } from "../state/trips-context";
import { TripCover } from "./trip-cover";

function TripCard({ trip, now }: { trip: Trip; now: Date }) {
  const { reservations } = useTrips();
  const bookings = tripBookings(trip, reservations);
  const away = trip.archived ? undefined : countdown(trip, localDay(now));
  const next = away ? upcoming(tripDays(trip, reservations).days, now) : undefined;
  const first = next?.moment.phase === "end" ? next.moment.item.end : next?.moment.item.start;
  const time = clock(first);
  const travellers = [...new Set(bookings.map((item) => item.underName).filter(Boolean))];
  const count = bookings.length;
  return (
    <article className="tr-trip">
      <div className="tr-trip-art">
        {trip.cover && /^https?:\/\//.test(trip.cover) && <TripCover url={trip.cover} />}
        <MapPin className="tr-pin" size={20} aria-hidden="true" />
        <span dir="auto">{trip.destination || trip.name}</span>
        {away && <strong className="tr-away">{away}</strong>}
      </div>
      <div className="tr-trip-body">
        <h2>
          <Link dir="auto" href={tripHref(trip.id)}>
            {trip.name}
          </Link>
        </h2>
        <p>{formatDays(trip.startDate, trip.endDate)}</p>
        <p>
          {count === 0 ? "No bookings yet" : count === 1 ? "1 booking" : `${count} bookings`}
          {travellers.length > 1 && ` for ${travellers.join(", ")}`}
        </p>
        {next && first && (
          <p className="tr-trip-next">
            <span>{next.now ? "Now" : "Next"}</span>
            {next.moment.phase === "end" ? "Leaving " : ""}
            {bookingName(next.moment.item)}, {shortDay(first)}
            {time ? ` at ${time}` : ""}
          </p>
        )}
      </div>
    </article>
  );
}
export function TripList({ trips, now }: { trips: readonly Trip[]; now: Date }) {
  return (
    <div className="tr-grid">
      {trips.map((trip) => (
        <TripCard key={trip.id} trip={trip} now={now} />
      ))}
    </div>
  );
}
