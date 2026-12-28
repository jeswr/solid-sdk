// AUTHORED-BY Claude Opus 5.6
"use client";
/** What the owner of a trip can do with a booking on it. */
import { bookingName, isInline, type Reservation, type Trip } from "@jeswr/solid-trips";
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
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
import { MoreHorizontal, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { AddToCalendar } from "@/apps/calendar/components/add-to-calendar";
import { bookingEntry } from "../lib/calendar-entries";
import { directionsTo, meetingPoint } from "../lib/directions";
import { useReadOnly, useTrips } from "../state/trips-context";
import { bookingInput } from "../state/trips-state";
import { offerUndo } from "./offer-undo";

/** Why a booking is marked, and the way for its owner to say it is right. */
export function Unverified({ item, trip }: { item: Reservation; trip: Trip }) {
  const { state, store } = useTrips();
  const { disabled } = useReadOnly();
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
            : isInline(trip.id, item.id)
              ? "It was added by someone who can edit this trip."
              : "Its details came from an email whose sender couldn't be confirmed, or from a folder other people can write to."}{" "}
          Compare them with your account at {item.provider ?? "the company you booked with"}.
        </p>
        {own && (
          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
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
export function BookingActions({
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
  const { disabled } = useReadOnly();
  const name = bookingName(item);
  const entry = bookingEntry(item);
  const place = meetingPoint(item);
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
            <DropdownMenuItem disabled={disabled} onSelect={() => edit(item)}>
              Edit
            </DropdownMenuItem>
          )}
          {!store.owns(item) && !item.id.startsWith("pending:") && (
            <DropdownMenuItem
              disabled={disabled}
              onSelect={() => state.copyBooking(item.id, trip.id)}
            >
              Copy into Trips
            </DropdownMenuItem>
          )}
          {entry && (
            <DropdownMenuItem onSelect={() => setCalendar(true)}>Add to calendar</DropdownMenuItem>
          )}
          {place && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>Directions</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuLabel className="tr-menu-note">
                  Opens a new tab. The site gets this address and nothing else from your trip.
                </DropdownMenuLabel>
                {directionsTo(place).map((site) => (
                  <DropdownMenuItem key={site.name} asChild>
                    <a href={site.href} target="_blank" rel="noopener noreferrer">
                      {site.name}
                    </a>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          )}
          {others.length > 0 && !isInline(trip.id, item.id) && (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger disabled={disabled}>
                Move to another trip
              </DropdownMenuSubTrigger>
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
            disabled={disabled}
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
