// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";

import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  Toaster,
  toast,
} from "@jeswr/suite-ui";
import { ChevronDown, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type ComponentProps, useEffect, useMemo, useRef, useState } from "react";
import { CreateButton } from "@/components/create-button";
import { formatDateTime } from "@/lib/dates";
import { type PodSession, PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppHeading, AppSessionGuard } from "@/shell/app-frame";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { findTrip, othersTrip, readView, tripHolding, tripHref, tripsIn } from "../lib/address";
import { localDay } from "../lib/when";
import {
  TripsProvider,
  usePodAway,
  useReadOnly,
  useTrips,
  useWaiting,
} from "../state/trips-context";
import { BookingEditor, TripEditor } from "./editors";
import { ImportDialog } from "./import-dialog";
import { KeptBookingNotice } from "./kept-bookings";
import { OpenedTrips } from "./opened-trips";
import { ReadNotice } from "./read-notice";
import { type Scan, ScanResults } from "./scan-results";
import { SharedTripPage } from "./shared-trip";
import { StorageNotice } from "./storage-notice";
import { TripList } from "./trip-list";
import { TripPage } from "./trip-page";
import { useNow } from "./use-now";
import { ViewLinks } from "./view-links";
import { MissingEdits } from "./waiting-edits";
import "./trips.css";

const empty = {
  upcoming: {
    title: "No trips planned",
    body: "Create a trip, or start from a confirmation email and Trips will set one up around it.",
  },
  past: { title: "No past trips", body: "A trip moves here the day after it ends." },
  archive: { title: "Nothing archived", body: "Trips you archive are kept here, out of the way." },
};
function Workspace() {
  const {
    trips,
    reservations,
    store,
    state,
    saving,
    error,
    notice,
    session,
    savedAt,
    retry,
    missing,
    retained,
  } = useTrips();
  const router = useRouter();
  const params = useSearchParams();
  const waiting = useWaiting();
  const now = useNow();
  const today = localDay(now);
  const view = readView(params.get("view"));
  // A link to a booking stands for the trip that holds it.
  const booked = params.get("booking");
  const asked = params.get("trip") ?? (booked && tripHolding(trips, booked)?.id);
  /** The trip that was just deleted: its address stays a moment longer than it does. */
  const [left, setLeft] = useState<string>();
  useEffect(() => {
    if (!asked) setLeft(undefined);
  }, [asked]);
  const param = asked && asked === left ? undefined : asked;
  const current = param ? undefined : view;
  const trip = param ? findTrip(trips, param, state.resolveId) : undefined;
  // Each form keeps the trip it opened with: a refresh that drops or renames the trip on screen
  // must not close the form, or turn "Edit trip" into "New trip".
  const [editing, setEditing] =
    useState<Pick<ComponentProps<typeof TripEditor>, "trip" | "copyOf" | "unkept">>();
  const [booking, setBooking] =
    useState<Omit<ComponentProps<typeof BookingEditor>, "close" | "onRefused">>();
  const [importing, setImporting] = useState<{ file?: File }>();
  const formOpen = useRef(false);
  formOpen.current = !!(editing || booking || importing);
  /** A form that closed on changes that weren't saved: what was typed is offered back. */
  const offers = useRef(new Set<string | number>());
  useEffect(() => {
    const { current } = offers;
    const stop = warnBeforeLeaving(() => current.size > 0);
    return () => {
      stop();
      // They open forms of this page.
      for (const id of current) toast.dismiss(id);
    };
  }, []);
  function offerBack(message: string, open: () => void) {
    const id = toast.error(message, {
      duration: Number.POSITIVE_INFINITY,
      onDismiss: () => offers.current.delete(id),
      action: {
        label: "Open what you typed",
        onClick: (event) => {
          // Another form has words of its own, which this must not replace.
          if (formOpen.current) return event.preventDefault();
          offers.current.delete(id);
          open();
        },
      },
    });
    offers.current.add(id);
  }
  const latest = <T extends { id: string }>(
    records: (snapshot: ReturnType<typeof state.getSnapshot>) => readonly T[],
    record: T,
  ) => records(state.getSnapshot()).find(({ id }) => id === state.resolveId(record.id)) ?? record;
  const [scan, setScan] = useState<Scan>();
  const connection = useReadOnly();
  const away = usePodAway();
  // A new trip opens at a temporary address; once saved, the page takes its lasting one.
  const address = trip && !trip.id.startsWith("pending:") ? tripHref(trip.id) : undefined;
  useEffect(() => {
    // So does one that was opened by the link the person gave to others.
    if ((booked || param?.includes(":")) && address) router.replace(address);
  }, [booked, param, address, router]);
  const visible = tripsIn(view, trips, today);
  function runScan() {
    setScan({ status: "running" });
    void store.scan(trips, reservations).then(
      (found) => setScan({ status: "done", found }),
      () => setScan({ status: "failed" }),
    );
  }
  const addMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant={trip ? "default" : "outline"} disabled={connection.disabled}>
          Add bookings
          <ChevronDown size={16} aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {trip && (
          <DropdownMenuItem onSelect={() => setBooking({ trip })}>
            Enter the details
          </DropdownMenuItem>
        )}
        {trip && (
          <DropdownMenuItem onSelect={() => setBooking({ trip, idea: true })}>
            Something without a date
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => setImporting({})}>From an email or file</DropdownMenuItem>
        <DropdownMenuItem onSelect={runScan} disabled={away.disabled || scan?.status === "running"}>
          Find bookings in my pod
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const create = () => setEditing({});
  return (
    <AppFrame
      app="trips"
      sidebar={
        <div className="tr-sidebar">
          <CreateButton
            label="New trip"
            place="sidebar"
            disabled={connection.disabled}
            onClick={create}
          />
          <ViewLinks className="tr-views" current={current} />
        </div>
      }
      actions={
        trip ? undefined : (
          // For the widths between: no docked sidebar, and no floating button either.
          <Button
            className="tr-new suite-in-sidebar"
            disabled={connection.disabled}
            onClick={create}
          >
            <Plus size={16} aria-hidden="true" />
            New trip
          </Button>
        )
      }
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: dropping a file is a shortcut for the "From an email or file" menu item. */}
      <div
        className="tr-page"
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("Files")) event.preventDefault();
        }}
        onDrop={(event) => {
          const file = event.dataTransfer.files[0];
          if (!file || connection.disabled) return;
          event.preventDefault();
          setImporting({ file });
        }}
      >
        {savedAt !== undefined ? (
          <div className="tr-notice tr-sharing" role="status">
            <p>
              We couldn't reach your pod, so these are your trips as they were on{" "}
              {formatDateTime(savedAt)}.{" "}
              {connection.disabled
                ? "You can change them once you're connected."
                : waiting
                  ? "Your changes are on this device. Trips will try to send them when you reconnect."
                  : "You can make changes here. Trips will try to send them when you reconnect."}
            </p>
            <Button size="sm" variant="outline" onClick={retry}>
              Try again
            </Button>
          </div>
        ) : (
          connection.disabled && (
            <p className="tr-notice" role="status">
              You're offline. You can read your trips and make changes once you reconnect.
            </p>
          )
        )}
        {missing && <MissingEdits {...missing} />}
        {retained?.map((kept) => (
          <KeptBookingNotice
            key={kept.tripId}
            kept={kept}
            busy={saving > 0 || connection.disabled}
          />
        ))}
        <ReadNotice notice={notice} />
        <StorageNotice store={store} />
        {scan && <ScanResults scan={scan} again={runScan} close={() => setScan(undefined)} />}
        {trip ? (
          <TripPage
            key={state.resolveId(trip.id)}
            trip={trip}
            now={now}
            add={addMenu}
            edit={() => setEditing({ trip })}
            copy={() => setEditing({ copyOf: trip })}
            book={(what) => setBooking({ trip, ...what })}
            leave={(list) => {
              setLeft(param ?? undefined);
              router.replace(list);
            }}
          />
        ) : param ? (
          <>
            <AppHeading>Trip not found</AppHeading>
            <EmptyState
              headingLevel={2}
              title="This trip isn't here"
              body="It may have been deleted, or it belongs to another account."
              primaryAction={
                <Button asChild>
                  <Link href="/trips">See your trips</Link>
                </Button>
              }
            />
          </>
        ) : (
          <>
            <ViewLinks className="tr-tabs" current={current} />
            <header className="tr-head">
              <AppHeading>
                {view === "upcoming"
                  ? "Upcoming trips"
                  : view === "past"
                    ? "Past trips"
                    : "Archive"}
              </AppHeading>
              {view === "upcoming" && <div className="tr-actions">{addMenu}</div>}
            </header>
            {visible.length ? (
              <TripList trips={visible} now={now} />
            ) : (
              <EmptyState
                headingLevel={2}
                {...empty[view]}
                {...(view === "upcoming" && {
                  primaryAction: (
                    <Button disabled={connection.disabled} onClick={create}>
                      Create a trip
                    </Button>
                  ),
                  secondaryAction: (
                    <Button
                      variant="outline"
                      disabled={connection.disabled}
                      onClick={() => setImporting({})}
                    >
                      Use a confirmation
                    </Button>
                  ),
                })}
              />
            )}
            {view === "upcoming" && <OpenedTrips session={session} />}
          </>
        )}
        <p className="tr-save" role="status" aria-live="polite">
          {saving
            ? savedAt === undefined
              ? "Saving to your pod…"
              : "Saving on this device…"
            : (error ?? "")}
        </p>
      </div>
      {!param && !editing && !importing && (
        <CreateButton
          label="New trip"
          place="phone"
          disabled={connection.disabled}
          onClick={create}
        />
      )}
      {editing && (
        <TripEditor
          {...editing}
          close={() => setEditing(undefined)}
          created={(id) => router.push(tripHref(id))}
          onRefused={(unkept) =>
            offerBack(unkept.message, () =>
              setEditing({
                ...editing,
                trip: editing.trip && latest(({ trips }) => trips, editing.trip),
                unkept,
              }),
            )
          }
        />
      )}
      {booking && (
        <BookingEditor
          {...booking}
          close={() => setBooking(undefined)}
          onRefused={(unkept) =>
            offerBack(unkept.message, () =>
              setBooking({
                ...booking,
                trip: latest(({ trips }) => trips, booking.trip),
                booking:
                  booking.booking && latest(({ reservations }) => reservations, booking.booking),
                unkept,
              }),
            )
          }
        />
      )}
      {importing && (
        <ImportDialog
          trip={trip}
          file={importing.file}
          close={() => setImporting(undefined)}
          added={(id) => {
            if (id !== trip?.id) router.push(tripHref(id));
          }}
        />
      )}
      <Toaster />
    </AppFrame>
  );
}
function Opening({ failed = false, retry }: { failed?: boolean; retry?: () => void }) {
  return (
    <AppFrame app="trips" sidebar={<div />}>
      <div className="tr-page">
        <AppHeading>Trips</AppHeading>
        {failed ? (
          <ErrorState error="unreachable" actions={retry ? { retry } : undefined}>
            <p>We couldn't open your trips. Check your connection, then try again.</p>
          </ErrorState>
        ) : (
          <LoadingSkeleton preset="grid" label="Opening your trips" />
        )}
      </div>
    </AppFrame>
  );
}
function SharedTrip({ session, url }: { session: PodSession; url: string }) {
  const params = useSearchParams();
  const named = useMemo(() => params.getAll("with"), [params]);
  return <SharedTripPage session={session} url={url} named={named} />;
}
function Session() {
  const session = usePodSessionState();
  const params = useSearchParams();
  if (session.status !== "ready")
    return <Opening failed={session.status === "error"} retry={() => window.location.reload()} />;
  const { storageUrl } = session.session;
  const theirs = othersTrip(params.get("trip"), storageUrl);
  // Outside the provider: opening someone else's trip sets up nothing in the reader's own pod.
  if (theirs)
    return (
      <SharedTrip
        key={JSON.stringify([session.session.webId, storageUrl, theirs])}
        session={session.session}
        url={theirs}
      />
    );
  return (
    <TripsProvider
      key={`${session.session.webId}:${storageUrl}`}
      session={session.session}
      fallback={(failed, retry) => <Opening failed={failed} retry={retry} />}
    >
      <Workspace />
    </TripsProvider>
  );
}
export function TripsApp() {
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <Session />
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
