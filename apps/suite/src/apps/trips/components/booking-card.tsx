// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  bookingName,
  isTrusted,
  type Reservation,
  type Trip,
  type TripMoment,
} from "@jeswr/solid-trips";
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  IconButton,
  Popover,
  PopoverContent,
  PopoverTrigger,
  toast,
} from "@jeswr/suite-ui";
import {
  Bus,
  Car,
  Copy,
  Hotel,
  MapPin,
  MoreHorizontal,
  Plane,
  Ticket,
  TrainFront,
  TriangleAlert,
  Utensils,
} from "lucide-react";
import { useState } from "react";
import { AddToCalendar } from "@/apps/calendar/components/add-to-calendar";
import { endpoint, kindLabels } from "../lib/booking-form";
import { bookingEntry, placeOf } from "../lib/calendar-entries";
import { changesClocks, clock, daysLater, duration, nights, shortDay } from "../lib/when";
import { useTrips } from "../state/trips-context";
import { bookingInput } from "../state/trips-state";
import { offerUndo } from "./offer-undo";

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
function MapLink({ place, label }: { place: string; label?: string | undefined }) {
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
function Confirmation({ value }: { value: string }) {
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
/** Why a booking is marked, and the way for its owner to say it is right. */
function Unverified({ item }: { item: Reservation }) {
  const { state, store } = useTrips();
  const [open, setOpen] = useState(false);
  const own = store.owns(item);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" className="tr-unverified">
          <TriangleAlert size={14} aria-hidden="true" />
          Not verified
        </button>
      </PopoverTrigger>
      <PopoverContent className="tr-explain" align="start" aria-label="Why this isn't verified">
        <p>
          <strong>Check this booking before you rely on it.</strong>
        </p>
        <p>
          {own
            ? "Its details came from an email or file, and Trips can't tell who wrote that."
            : "Its details came from an email whose sender couldn't be confirmed, or from a folder other people can write to."}{" "}
          Compare them with your account at {item.provider ?? "the company you booked with"}.
        </p>
        {own && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setOpen(false);
              state.editBooking(
                item.id,
                { ...bookingInput(item), trust: undefined },
                state.version(item.id),
              );
            }}
          >
            I've checked it
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
function Actions({
  item,
  trip,
  edit,
}: {
  item: Reservation;
  trip: Trip;
  edit: (item: Reservation) => void;
}) {
  const { trips, state, store, session } = useTrips();
  const [calendar, setCalendar] = useState(false);
  const name = bookingName(item);
  const entry = bookingEntry(item);
  // Its own document goes with it, unless another trip or Mail still needs that.
  const deletes =
    store.owns(item) &&
    !trips.some((other) => other.id !== trip.id && other.reservations.includes(item.id));
  const others = trips.filter((entry) => entry.id !== trip.id && !entry.archived);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton variant="ghost" label={`Actions for ${name}`} className="tr-booking-menu">
            <MoreHorizontal size={18} aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {store.owns(item) && (
            <DropdownMenuItem onSelect={() => edit(item)}>Edit</DropdownMenuItem>
          )}
          {entry && (
            <DropdownMenuItem onSelect={() => setCalendar(true)}>Add to calendar</DropdownMenuItem>
          )}
          {others.length > 0 && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>Move to another trip</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {others.map((other) => (
                  <DropdownMenuItem
                    key={other.id}
                    onSelect={() => {
                      state.move(item.id, trip.id, other.id);
                      toast.success(`Moved to ${other.name}`, {
                        action: {
                          label: "Undo",
                          onClick: () => state.move(item.id, other.id, trip.id),
                        },
                      });
                    }}
                  >
                    {other.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              const undo = state.removeBooking(item.id, trip.id);
              offerUndo(
                deletes ? `Deleted '${name}'` : `Removed '${name}' from this trip`,
                name,
                undo,
              );
            }}
          >
            {deletes ? "Delete" : "Remove from trip"}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {entry && calendar && (
        <Dialog open onOpenChange={setCalendar}>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>{name}</DialogTitle>
            <AddToCalendar session={session} entries={[entry]} />
          </DialogContent>
        </Dialog>
      )}
    </>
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
            {from || "Departure"} <span aria-hidden="true">→</span>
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
  trip,
  highlight,
  edit,
}: {
  moment: TripMoment;
  trip: Trip;
  highlight?: string | undefined;
  edit: (item: Reservation) => void;
}) {
  const { session } = useTrips();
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
          {!brief && !isTrusted(item) && <Unverified item={item} />}
        </p>
        <h3>{name}</h3>
        {!brief && (
          <>
            {company && <p>{company}</p>}
            <Facts item={item} />
          </>
        )}
        {pickUp && <MapLink place={pickUp} />}
        {place && !brief && <MapLink place={place} />}
        {!brief && item.underName && item.underName !== session.displayName && (
          <p>Booked under {item.underName}</p>
        )}
        {!brief && item.reservationNumber && <Confirmation value={item.reservationNumber} />}
      </div>
      {!brief && <Actions item={item} trip={trip} edit={edit} />}
    </article>
  );
}
