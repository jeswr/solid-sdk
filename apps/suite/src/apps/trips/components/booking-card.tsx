// AUTHORED-BY Claude Opus 5.6
"use client";
import { bookingName, type Reservation, type TripMoment } from "@jeswr/solid-trips";
import { toast } from "@jeswr/suite-ui";
import { Bus, Car, Copy, Hotel, MapPin, Plane, Ticket, TrainFront, Utensils } from "lucide-react";
import type { ReactNode } from "react";
import { plainTextLinks } from "@/lib/plain-text-links";
import { endpoint, kindLabels } from "../lib/booking-form";
import { placeOf } from "../lib/calendar-entries";
import { money } from "../lib/cost";
import { changesClocks, clock, daysLater, duration, nights, shortDay } from "../lib/when";

export const kindIcons = {
  FlightReservation: Plane,
  TrainReservation: TrainFront,
  BusReservation: Bus,
  LodgingReservation: Hotel,
  RentalCarReservation: Car,
  FoodEstablishmentReservation: Utensils,
  EventReservation: Ticket,
};
/** A map search on OpenStreetMap: a plain link, so nothing is asked of it until it is opened. */
export function MapLink({ place, label }: { place: string; label?: string | undefined }) {
  return (
    <a
      className="tr-place"
      href={`https://www.openstreetmap.org/search?${new URLSearchParams({ query: place })}`}
      target="_blank"
      rel="noopener noreferrer"
    >
      <MapPin size={15} aria-hidden="true" />
      <span>
        {label ?? place}
        <span className="sr-only"> (opens a map in a new tab)</span>
      </span>
    </a>
  );
}
export function Confirmation({ value }: { value: string }) {
  return (
    <p className="tr-confirmation">
      <span>Confirmation</span>
      <button
        type="button"
        aria-label={`Copy confirmation ${value}`}
        onClick={() =>
          void navigator.clipboard.writeText(value).then(
            () => toast.success(`Copied ${value}`),
            () => toast.error("Couldn't copy. Select the confirmation number instead."),
          )
        }
      >
        <strong>{value}</strong>
        <Copy size={15} aria-hidden="true" />
      </button>
    </p>
  );
}
const JOURNEYS = new Set(["FlightReservation", "TrainReservation", "BusReservation"]);
/** What the first line under a booking's name says: a journey's ends, or when it ends. */
function Facts({ item }: { item: Reservation }) {
  const start = clock(item.start);
  const end = clock(item.end);
  const lasts = duration(item);
  if (JOURNEYS.has(item.kind)) {
    const from = endpoint(item.from, item.fromCode);
    const to = endpoint(item.to, item.toCode);
    const later = daysLater(item);
    return (
      <>
        {(from || to) && (
          <p className="tr-route">
            {from || "Departure"}{" "}
            <span className="suite-rtl-mirror" aria-hidden="true">
              →
            </span>
            <span className="sr-only"> to </span> {to || "Arrival"}
          </p>
        )}
        {end && (
          <p>
            Arrives <strong>{end}</strong>
            {later === 1 ? " the next day" : later > 1 ? ` on ${shortDay(item.end as string)}` : ""}
            {lasts && ` · ${lasts}`}
            {changesClocks(item) && " · local times"}
          </p>
        )}
      </>
    );
  }
  if (item.kind === "LodgingReservation")
    return item.end ? (
      <p>
        {[nights(item), `check out ${shortDay(item.end)}${end ? ` by ${end}` : ""}`]
          .filter(Boolean)
          .join(" · ")}
      </p>
    ) : null;
  if (item.kind === "RentalCarReservation")
    return item.end ? (
      <p>
        Return {shortDay(item.end)}
        {end ? ` by ${end}` : ""}
      </p>
    ) : null;
  return end && start ? (
    <p>
      Until <strong>{end}</strong>
      {lasts && ` · ${lasts}`}
    </p>
  ) : null;
}
/** Where the link at the top of a trip under way goes. */
export const NEXT_ID = "tr-next";
const lead = ({ item, phase }: TripMoment) =>
  item.kind === "LodgingReservation"
    ? phase === "start"
      ? "Check in"
      : "Check out"
    : item.kind === "RentalCarReservation"
      ? phase === "start"
        ? "Pick up"
        : "Return"
      : kindLabels[item.kind];

export function BookingCard({
  moment,
  reader,
  highlight,
  mark,
  tickets,
  actions,
}: {
  moment: TripMoment;
  /** The name of whoever is looking, which a booking in it doesn't need to repeat. */
  reader?: string | undefined;
  highlight?: string | undefined;
  /** A warning about the booking, beside its type. */
  mark?: ReactNode;
  /** Opens its tickets, for their owner. */
  tickets?: ReactNode;
  actions?: ReactNode;
}) {
  const { item, phase } = moment;
  const Icon = kindIcons[item.kind];
  const name = bookingName(item);
  const time = clock(phase === "start" ? item.start : item.end);
  const place = placeOf(item);
  // Leaving is a reminder: the details were on the day it began.
  const brief = phase === "end";
  const company = [item.provider !== name && item.provider, item.number].filter(Boolean).join(" ");
  const pickUp =
    item.kind === "RentalCarReservation" ? (brief ? (item.to ?? item.from) : item.from) : undefined;
  return (
    <article
      className="tr-booking"
      aria-label={brief ? `${lead(moment)}: ${name}` : name}
      id={highlight && NEXT_ID}
      data-next={highlight ? "" : undefined}
      data-brief={brief || undefined}
    >
      <div className="tr-when">
        {time ? <time dateTime={phase === "start" ? item.start : item.end}>{time}</time> : null}
        <Icon size={18} aria-hidden="true" />
      </div>
      <div className="tr-booking-main">
        <p className="tr-lead">
          {highlight && <span className="tr-next">{highlight}</span>}
          <span>{lead(moment)}</span>
          {!brief && mark}
        </p>
        <h3 dir="auto">{name}</h3>
        {!brief && (
          <>
            {company && <p>{company}</p>}
            <Facts item={item} />
          </>
        )}
        {pickUp && <MapLink place={pickUp} />}
        {place && !brief && <MapLink place={place} />}
        {!brief && item.underName && item.underName !== reader && (
          <p>Booked under {item.underName}</p>
        )}
        {!brief && item.reservationNumber && <Confirmation value={item.reservationNumber} />}
        {!brief && tickets}
        {!brief && item.price !== undefined && item.currency && (
          <p>
            <span className="sr-only">Costs </span>
            {money(item.price, item.currency)}
          </p>
        )}
        {!brief && item.notes && (
          <p dir="auto" className="tr-booking-notes">
            {plainTextLinks(item.notes)}
          </p>
        )}
      </div>
      {!brief && actions}
    </article>
  );
}
