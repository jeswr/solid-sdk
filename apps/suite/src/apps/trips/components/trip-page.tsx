// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  includes,
  isTrusted,
  NOBODY,
  type Reservation,
  type Trip,
  tripBookings,
} from "@jeswr/solid-trips";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  toast,
} from "@jeswr/suite-ui";
import { ArrowLeft, MoreHorizontal, Users } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { type ReactNode, useState } from "react";
import { AddToCalendar } from "@/apps/calendar/components/add-to-calendar";
import { formatDays } from "@/lib/dates";
import { AppHeading } from "@/shell/app-frame";
import { useNeedsConnection } from "@/shell/sync/requires-online";
import { readView, viewHref, viewLabels } from "../lib/address";
import { tripEntries } from "../lib/calendar-entries";
import { countdown, localDay } from "../lib/when";
import { usePodAway, useReadOnly, useTrips } from "../state/trips-context";
import { BookingActions, Unverified } from "./booking-actions";
import { Itinerary } from "./itinerary";
import { offerUndo } from "./offer-undo";
import { usePackingDraft } from "./packing-list";
import { ShareTrip, SharingNotice } from "./share-trip";
import { TicketButton } from "./tickets";

const TripMap = dynamic(() => import("./trip-map"), { ssr: false });

export function TripPage({
  trip,
  now,
  add,
  edit,
  copy,
  book,
  leave,
}: {
  trip: Trip;
  now: Date;
  /** The "Add bookings" menu; its choices are the same on every page. */
  add: ReactNode;
  edit: () => void;
  /** Start another trip from this one. */
  copy: () => void;
  /** Edit a booking, or add one on a day. */
  book: (booking: { booking?: Reservation; day?: string; idea?: boolean }) => void;
  /** Go back to the list the trip was on, after deleting. */
  leave: (list: string) => void;
}) {
  const { reservations, saving, state, session, store } = useTrips();
  const today = localDay(now);
  const bookings = tripBookings(trip, reservations);
  const away = countdown(trip, today);
  const readers = trip.id.startsWith("pending:") ? undefined : store.readers(trip.id);
  const [sharing, setSharing] = useState(false);
  const [mapping, setMapping] = useState(false);
  const online = !useNeedsConnection().disabled;
  // Access is changed on what the pod holds, so a change on its way there goes first.
  const busy = saving > 0 || trip.id.startsWith("pending:");
  const connection = useReadOnly();
  const packing = usePackingDraft(!connection.disabled);
  const pod = usePodAway();
  const share = {
    disabled: busy || pod.disabled,
    title: pod.disabled ? pod.reason : undefined,
  };
  const back = readView(trip.archived ? "archive" : trip.endDate < today ? "past" : null);
  return (
    <div className="tr-trip-page">
      <Link className="tr-back" href={viewHref(back)}>
        <ArrowLeft className="suite-rtl-mirror" size={16} aria-hidden="true" />
        {viewLabels[back]}
      </Link>
      <header className="tr-head">
        <div>
          <AppHeading>
            <span dir="auto">{trip.name}</span>
          </AppHeading>
          <p className="tr-muted">
            {[formatDays(trip.startDate, trip.endDate), trip.destination]
              .filter(Boolean)
              .join(" · ")}
            {away && <span className="tr-away">{away}</span>}
            {readers && !includes(NOBODY, readers) && (
              <span className="tr-shared">
                <Users size={15} aria-hidden="true" />
                {readers.link
                  ? "Anyone with the link can view it"
                  : `Shared with ${readers.people.length === 1 ? "1 person" : `${readers.people.length} people`}`}
              </span>
            )}
          </p>
        </div>
        <div className="tr-actions tr-trip-actions">
          {add}
          <AddToCalendar session={session} entries={tripEntries(trip, bookings)} />
          {/* On a phone it is in the menu, which keeps the actions on one line. */}
          <Button
            variant="outline"
            className="tr-share"
            onClick={() => setSharing(true)}
            {...share}
          >
            <Users size={16} aria-hidden="true" />
            Share
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton variant="outline" label="More actions for this trip">
                <MoreHorizontal size={18} aria-hidden="true" />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                className="tr-share-item"
                disabled={share.disabled}
                onSelect={() => setSharing(true)}
              >
                Share
              </DropdownMenuItem>
              <DropdownMenuItem disabled={connection.disabled} onSelect={edit}>
                Edit trip
              </DropdownMenuItem>
              <DropdownMenuItem disabled={connection.disabled} onSelect={copy}>
                Copy to a new trip
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!online} onSelect={() => setMapping(true)}>
                Show on a map
              </DropdownMenuItem>
              {/* Once the menu has gone, so that it is not on the paper. */}
              <DropdownMenuItem onSelect={() => setTimeout(() => window.print(), 100)}>
                Print or save as PDF
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={connection.disabled}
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
                disabled={connection.disabled}
                onSelect={() => {
                  leave(viewHref(back));
                  const undo = state.removeTrip(trip.id);
                  offerUndo(`Deleted '${trip.name}'`, trip.name, undo);
                }}
              >
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      <SharingNotice trip={trip} busy={busy} openShare={() => setSharing(true)} />
      {packing.notice}
      <Itinerary
        trip={trip}
        packingDraft={packing.draft}
        bookings={reservations}
        now={now}
        reader={session.displayName}
        mark={(item) => !isTrusted(item) && <Unverified item={item} trip={trip} />}
        tickets={(item) => <TicketButton item={item} />}
        actions={(item) => (
          <BookingActions item={item} trip={trip} edit={(booking) => book({ booking })} />
        )}
        add={(day) => book({ day })}
        addIdea={() => book({ idea: true })}
        disabled={connection.disabled}
        write={(change, refused) => state.editWords(trip.id, change, refused)}
      />
      {mapping && (
        <TripMap
          trip={trip}
          bookings={bookings}
          webId={session.webId}
          close={() => setMapping(false)}
        />
      )}
      {sharing && <ShareTrip trip={trip} close={() => setSharing(false)} />}
    </div>
  );
}
