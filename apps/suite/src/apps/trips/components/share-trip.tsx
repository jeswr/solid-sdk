// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
/** Sharing a trip: the dialog, and what the trip's page says about who can open what is on it. */
import { bookingName, includes, NOBODY, type Reservation, type Trip } from "@jeswr/solid-trips";
import { Button } from "@jeswr/suite-ui";
import { useState } from "react";
import { ShareDialog, wacShareCapabilities } from "@/shell/share";
import { useNeedsConnection } from "@/shell/sync/requires-online";
import { sharedTripHref } from "../lib/address";
import { money } from "../lib/cost";
import { readWords } from "../lib/packing";
import { sharedWithTrip, sharingOf, TripSharingAdapter } from "../lib/sharing";
import { useTrips } from "../state/trips-context";

const documentOf = (id: string) => id.split("#")[0] as string;
const count = (items: readonly unknown[]) =>
  items.length === 1 ? "1 booking" : `${items.length} bookings`;
const named = (items: readonly Reservation[]) => items.map(bookingName).join(", ");
/** What someone learns from a booking besides where to be and when. */
const reference = (item: Reservation) =>
  [
    item.reservationNumber && `confirmation ${item.reservationNumber}`,
    item.underName && `booked under ${item.underName}`,
  ]
    .filter(Boolean)
    .join(", ");
/** What someone wrote about it for themselves. */
const personal = (item: Reservation) =>
  [
    item.price !== undefined && item.currency && `costs ${money(item.price, item.currency)}`,
    item.notes && "with your notes on it",
  ]
    .filter(Boolean)
    .join(", ");

export function ShareTrip({ trip, close }: { trip: Trip; close: () => void }) {
  const { trips, reservations, store, state, session } = useTrips();
  // The dialog shares what it listed when it opened. Anything added since needs it opened again.
  const [{ own, apart, elsewhere, adapter }] = useState(() => {
    const found = sharingOf(trip, trips, reservations, store);
    const own = sharedWithTrip(found, store, (id) => state.added(id, trip.id));
    return {
      own,
      // Taking someone's access away covers these too.
      apart: found.own.filter((item) => !own.includes(item)),
      elsewhere: found.elsewhere,
      adapter: new TripSharingAdapter(session, trip, found.own, store, undefined, state.added, own),
    };
  });
  const url = documentOf(trip.id);
  const href = sharedTripHref(
    url,
    own.map(({ id }) => id),
  );
  const { text, packing } = readWords(trip);
  const written = [text && "notes", packing.length > 0 && "packing list"].filter(Boolean);
  return (
    <ShareDialog
      open
      onOpenChange={(open) => {
        if (open) return;
        void state.lookAgain(trip.id);
        close();
      }}
      url={url}
      name={trip.name}
      kind="document"
      adapter={adapter}
      caps={wacShareCapabilities}
      roles={["viewer", "editor"]}
      groupSession={session}
      groupsRemoveOnly
      suiteHref={new URL(href, window.location.href).href}
      onSaved={() => void state.lookAgain(trip.id)}
      notice={
        <div className="tr-share-notice">
          <p>
            Viewers can't change this trip. Editors can change its name, dates, notes and packing
            list, and add bookings. They can't change the bookings you keep in Trips.
            {written.length > 0 && ` They see its ${written.join(" and ")} too.`}
          </p>
          {own.length > 0 && (
            <>
              <p>These bookings are shared with it, as they are written here:</p>
              <ul aria-label="Bookings that are shared">
                {own.map((item) => (
                  <li key={item.id}>
                    {bookingName(item)}
                    {(reference(item) || personal(item)) && (
                      <small>{[reference(item), personal(item)].filter(Boolean).join(", ")}</small>
                    )}
                  </li>
                ))}
              </ul>
              {own.some(reference) && (
                <p>
                  With a confirmation number and a name, someone can often change or cancel a
                  booking. Share them only with people you trust with that.
                </p>
              )}
            </>
          )}
          {apart.length > 0 && (
            <>
              <p>
                Someone else can edit this trip, so these aren't shared until you choose to share
                each one on the trip's page:
              </p>
              <ul aria-label="Bookings you haven't shared">
                {apart.map((item) => (
                  <li key={item.id}>{bookingName(item)}</li>
                ))}
              </ul>
            </>
          )}
          {elsewhere.length > 0 && (
            <>
              <p>These are kept with your mail, so they aren't shared:</p>
              <ul aria-label="Bookings that aren't shared">
                {elsewhere.map((item) => (
                  <li key={item.id}>{bookingName(item)}</li>
                ))}
              </ul>
              <p>To share one, close this and choose Copy into Trips in its menu.</p>
            </>
          )}
          <p>
            When you let someone edit, any booking that nobody here can open yet waits for you to
            share it on the trip's page.
          </p>
          <p>Bookings you add later aren't shared until you choose to.</p>
        </div>
      }
      {...(own.length && {
        additionalAction: {
          label: "Share these bookings",
          run: (signal?: AbortSignal) =>
            adapter.shareDependents(signal ?? new AbortController().signal),
        },
      })}
    />
  );
}

/** What the owner should know about who can open the trip, with one press to put each right. */
export function SharingNotice({
  trip,
  busy,
  openShare,
}: {
  trip: Trip;
  busy: boolean;
  openShare: () => void;
}) {
  const { trips, reservations, store, state } = useTrips();
  const { disabled: offline } = useNeedsConnection();
  const [checking, setChecking] = useState(false);
  if (trip.id.startsWith("pending:")) return null;
  const { readers, missing, astray, unknown, elsewhere } = sharingOf(
    trip,
    trips,
    reservations,
    store,
  );
  const ids = (items: readonly Reservation[]) => items.map(({ id }) => id);
  /** Where others can change what the trip names, each booking is the owner's own choice. */
  const oneByOne = !!readers?.editors.length;
  const shared = readers && !includes(NOBODY, readers);
  // Without a connection nothing could be checked, which the page says already.
  const unchecked = !offline && (!readers || unknown.length > 0);
  const apart = shared ? elsewhere : [];
  if (!missing.length && !astray.length && !apart.length && !unchecked) return null;
  const disabled = busy || offline;
  return (
    <section className="tr-notice tr-sharing" aria-label="Sharing">
      {unchecked && (
        <div>
          <p>
            {readers
              ? `Trips couldn't check who can open ${named(unknown)}, or someone else can change it.`
              : "Trips couldn't check who can open this trip, or who can change it."}{" "}
            Trips won't save changes to it until that's settled.
          </p>
          <Button
            size="sm"
            variant="outline"
            disabled={checking}
            onClick={() => {
              setChecking(true);
              void state.lookAgain(trip.id).finally(() => setChecking(false));
            }}
          >
            {checking ? "Checking…" : "Check again"}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={openShare}>
            See who has access
          </Button>
        </div>
      )}
      {missing.length > 0 && (
        <div>
          <p>
            <strong>
              {count(missing)} {missing.length === 1 ? "isn't" : "aren't"} shared yet:
            </strong>{" "}
            {named(missing)}. Sharing {missing.length === 1 ? "it" : "them"} includes any
            confirmation number, name, cost and notes.
          </p>
          {oneByOne ? (
            <ul>
              {missing.map((item) => (
                <li key={item.id}>
                  <span>{bookingName(item)}</span>
                  <Button
                    size="sm"
                    disabled={disabled}
                    aria-label={`Share ${bookingName(item)}`}
                    onClick={() => state.shareBookings(trip.id, [item.id])}
                  >
                    Share
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <Button
              size="sm"
              disabled={disabled}
              onClick={() => state.shareBookings(trip.id, ids(missing))}
            >
              Share {count(missing)}
            </Button>
          )}
        </div>
      )}
      {astray.length > 0 && (
        <div>
          <p>
            <strong>{count(astray)} can be opened by people who can't open this trip:</strong>{" "}
            {named(astray)}.
          </p>
          <Button
            size="sm"
            variant="outline"
            disabled={disabled}
            onClick={() => state.closeBookings(trip.id, ids(astray))}
          >
            Remove their access
          </Button>
        </div>
      )}
      {apart.length > 0 && (
        <div>
          <p>
            <strong>
              {count(apart)} from Mail {apart.length === 1 ? "isn't" : "aren't"} shared.
            </strong>{" "}
            To share one, copy it into Trips first. Later emails won't change the copy.
          </p>
          <ul>
            {apart.map((item) => (
              <li key={item.id}>
                <span>{bookingName(item)}</span>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={disabled}
                  aria-label={`Copy ${bookingName(item)} into Trips`}
                  onClick={() => state.copyBooking(item.id, trip.id)}
                >
                  Copy into Trips
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
