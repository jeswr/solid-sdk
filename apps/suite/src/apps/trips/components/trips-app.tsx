// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { Trip } from "@jeswr/solid-trips";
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
} from "@jeswr/suite-ui";
import { Archive, CalendarDays, ChevronDown, History, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type ComponentProps, useEffect, useState } from "react";
import { CreateButton } from "@/components/create-button";
import { PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppHeading, AppSessionGuard } from "@/shell/app-frame";
import { useConnectionState } from "@/shell/sync/connection-state";
import { useNeedsConnection } from "@/shell/sync/requires-online";
import { findTrip, readView, tripHref, tripsIn, viewHref, viewLabels, views } from "../lib/address";
import { localDay } from "../lib/when";
import { TripsProvider, useTrips } from "../state/trips-context";
import { BookingEditor, TripEditor } from "./editors";
import { ImportDialog } from "./import-dialog";
import { ReadNotice } from "./read-notice";
import { type Scan, ScanResults } from "./scan-results";
import { StorageNotice } from "./storage-notice";
import { TripList } from "./trip-list";
import { TripPage } from "./trip-page";
import "./trips.css";

const viewIcons = { upcoming: CalendarDays, past: History, archive: Archive };
/** The time, kept fresh so that "next" and "in 3 days" stay true on a page left open. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = setInterval(tick, 60_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  return now;
}
const empty = {
  upcoming: {
    title: "No trips planned",
    body: "Create a trip, or start from a confirmation email and Trips will set one up around it.",
  },
  past: { title: "No past trips", body: "A trip moves here the day after it ends." },
  archive: { title: "Nothing archived", body: "Trips you archive are kept here, out of the way." },
};
function Workspace() {
  const { trips, reservations, store, state, saving, error, notice } = useTrips();
  const router = useRouter();
  const params = useSearchParams();
  const now = useNow();
  const today = localDay(now);
  const view = readView(params.get("view"));
  const param = params.get("trip");
  const trip = param ? findTrip(trips, param, state.resolveId) : undefined;
  // Each form keeps the trip it opened with: a refresh that drops or renames the trip on screen
  // must not close the form, or turn "Edit trip" into "New trip".
  const [editing, setEditing] = useState<{ trip?: Trip }>();
  const [booking, setBooking] = useState<Omit<ComponentProps<typeof BookingEditor>, "close">>();
  const [importing, setImporting] = useState<{ file?: File }>();
  const [scan, setScan] = useState<Scan>();
  const online = useConnectionState() === "online";
  const connection = useNeedsConnection();
  // A new trip opens at a temporary address; once saved, the page takes its lasting one.
  const address = trip && !trip.id.startsWith("pending:") ? tripHref(trip.id) : undefined;
  useEffect(() => {
    if (param?.startsWith("pending:") && address) router.replace(address);
  }, [param, address, router]);
  // These finish when the person moves to another app, but not when the page closes. A booking that
  // Undo is putting back may be nowhere else.
  const unfinished = saving > 0;
  useEffect(() => {
    if (!unfinished) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [unfinished]);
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
        <Button variant={trip ? "default" : "outline"}>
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
        <DropdownMenuItem onSelect={() => setImporting({})}>From an email or file</DropdownMenuItem>
        <DropdownMenuItem
          onSelect={runScan}
          disabled={connection.disabled || scan?.status === "running"}
        >
          Find bookings in my pod
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const tabs = (className: string) => (
    <nav aria-label="Trips views" className={className}>
      {views.map((value) => {
        const Icon = viewIcons[value];
        return (
          <Link
            key={value}
            href={viewHref(value)}
            aria-current={!param && view === value ? "page" : undefined}
          >
            <Icon size={18} aria-hidden="true" />
            {viewLabels[value]}
          </Link>
        );
      })}
    </nav>
  );
  const create = () => setEditing({});
  return (
    <AppFrame
      app="trips"
      sidebar={
        <div className="tr-sidebar">
          <CreateButton label="New trip" place="sidebar" onClick={create} />
          {tabs("tr-views")}
        </div>
      }
      actions={
        trip ? undefined : (
          // For the widths between: no docked sidebar, and no floating button either.
          <Button className="tr-new suite-in-sidebar" onClick={create}>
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
          if (!file) return;
          event.preventDefault();
          setImporting({ file });
        }}
      >
        {!online && (
          <p className="tr-notice" role="status">
            You're offline. You can read your trips; wait until you're back online to change them.
          </p>
        )}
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
            book={(what) => setBooking({ trip, ...what })}
            leave={(list) => router.replace(list)}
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
            {tabs("tr-tabs")}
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
                  primaryAction: <Button onClick={create}>Create a trip</Button>,
                  secondaryAction: (
                    <Button variant="outline" onClick={() => setImporting({})}>
                      Use a confirmation
                    </Button>
                  ),
                })}
              />
            )}
          </>
        )}
        <p className="tr-save" role="status" aria-live="polite">
          {saving ? "Saving to your pod…" : (error ?? "")}
        </p>
      </div>
      {!param && !editing && !importing && (
        <CreateButton label="New trip" place="phone" onClick={create} />
      )}
      {editing && (
        <TripEditor
          trip={editing.trip}
          close={() => setEditing(undefined)}
          created={(id) => router.push(tripHref(id))}
        />
      )}
      {booking && <BookingEditor {...booking} close={() => setBooking(undefined)} />}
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
function Session() {
  const session = usePodSessionState();
  if (session.status !== "ready")
    return <Opening failed={session.status === "error"} retry={() => window.location.reload()} />;
  return (
    <TripsProvider
      key={`${session.session.webId}:${session.session.storageUrl}`}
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
