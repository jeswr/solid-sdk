// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
/** A trip in someone else's pod, to view, or to change if its owner lets you. Everything on the page but the frame is their text. */
import {
  bookingName,
  isInline,
  NotATripError,
  type Reservation,
  type SharedTrip,
  tripBookings,
} from "@jeswr/solid-trips";
import { Button, IconButton, LoadingSkeleton, Toaster, toast } from "@jeswr/suite-ui";
import { ArrowLeft, Pencil, Plus, Trash2, TriangleAlert } from "lucide-react";
import Link from "next/link";
import {
  type ComponentProps,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { AddToCalendar } from "@/apps/calendar/components/add-to-calendar";
import { useForeignOwner } from "@/apps/drive/state/foreign-owner";
import { OpenSharedLink } from "@/components/open-shared-link";
import { AddressRefused, OtherPodFailure, WrongItem } from "@/components/other-pod-failure";
import { formatDays } from "@/lib/dates";
import { mayOpenAddress } from "@/lib/other-pods/address";
import { agreedAddresses, nameAgreement } from "@/lib/other-pods/agreements";
import { rememberOpenedItem } from "@/lib/other-pods/opened-items";
import { sharedTransport } from "@/lib/other-pods/transport";
import type { PodSession } from "@/lib/session/pod-session";
import { watchLive } from "@/lib/session/watch-live";
import { AppFrame, AppHeading } from "@/shell/app-frame";
import { reportAppQueue } from "@/shell/lib/app-queues";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { useOptionalPreferences } from "@/shell/settings/preferences";
import { useConnectionState } from "@/shell/sync/connection-state";
import { tripEntries } from "../lib/calendar-entries";
import { queued } from "../lib/data/offline-changes";
import { sharedChanges } from "../lib/data/shared-changes";
import {
  bookingsNamed,
  knownBookings,
  rememberBookings,
  sharedTripsKey,
  withheld,
} from "../lib/shared";
import { countdown, localDay } from "../lib/when";
import { createSharedTripState } from "../state/shared-trip-state";
import { SharedTripProvider } from "../state/trips-context";
import { BookingEditor, TripEditor } from "./editors";
import { Itinerary } from "./itinerary";
import { type PackingChange, usePackingDraft } from "./packing-list";
import { useNow } from "./use-now";
import { ViewLinks } from "./view-links";
import { WaitingEdits } from "./waiting-edits";
import "./trips.css";

const back = (
  <Button asChild variant="outline">
    <Link href="/trips">See your trips</Link>
  </Button>
);
const device = () => window.localStorage;
const nothing = () => () => {};
type Form =
  | { trip: true; unkept?: ComponentProps<typeof TripEditor>["unkept"] }
  | {
      booking?: Reservation;
      day?: string;
      idea?: boolean;
      unkept?: ComponentProps<typeof BookingEditor>["unkept"];
    };
const some = (count: number) => (count === 1 ? "1 booking" : `${count} bookings`);

export function SharedTripPage({
  session,
  url,
  named,
}: {
  session: PodSession;
  /** The trip's own address, which has the layout of one. */
  url: string;
  /** The file names of the bookings that its link mentions. */
  named: readonly string[];
}) {
  const now = useNow();
  const allowed = mayOpenAddress(session, url);
  const preferences = useOptionalPreferences();
  const connection = useConnectionState();
  const loaded = !preferences || preferences.ready;
  const offline = connection === "offline";
  const keep = !preferences || (preferences.ready && preferences.preferences.offline);
  const settings = useRef({ offline, keep });
  settings.current = { offline, keep };
  const edits = useMemo(
    () =>
      sharedChanges(device, session.webId, session.storageUrl, url, () => ({
        ...settings.current,
        active: session.active?.() !== false,
      })),
    [session, url],
  );
  useEffect(() => {
    if (loaded && !keep) edits.forget();
  }, [loaded, keep, edits]);
  const [attempt, setAttempt] = useState(0);
  const [read, setFound] = useState<SharedTrip>();
  const [form, setForm] = useState<Form>();
  const [refused, setRefused] = useState<Form[]>([]);
  const [failure, setFailure] = useState<unknown>();
  /** What the reader has agreed to open with their account. */
  const [asked, setAsked] = useState<ReadonlySet<string>>(
    () => new Set(agreedAddresses(session, url)),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt reads again.
  useEffect(() => {
    if (!allowed) return setFailure(new AddressRefused());
    if (!loaded) return;
    const controller = new AbortController();
    setFailure(undefined);
    edits.open(sharedTransport(session), controller.signal).then(
      (trip) => {
        if (!controller.signal.aborted) setFound(trip);
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setFailure(error instanceof NotATripError ? new WrongItem() : error);
      },
    );
    return () => controller.abort();
  }, [session, edits, allowed, attempt, loaded]);
  const state = useMemo(
    () =>
      read &&
      createSharedTripState(
        sharedTransport(session),
        url,
        read,
        (message) => toast.error(message),
        edits,
      ),
    [session, url, read, edits],
  );
  const view = useSyncExternalStore(
    state?.subscribe ?? nothing,
    () => state?.getSnapshot(),
    () => undefined,
  );
  const found = view?.found;
  const problem = failure ?? view?.unavailable;
  const waiting = edits.changes.read();
  const paused = !!waiting?.paused;
  const canEdit = !!found?.editable && !paused && (!offline || keep);
  const packing = usePackingDraft(canEdit && !problem);
  const wasOffline = useRef(offline);
  useEffect(() => {
    if (wasOffline.current && !offline) {
      if (state) void state.refresh();
      else setAttempt((n) => n + 1);
    }
    wasOffline.current = offline;
  }, [offline, state]);
  useEffect(() => {
    reportAppQueue("trips", queued(waiting));
  }, [waiting]);
  useEffect(() => () => void reportAppQueue("trips", []), []);
  const hasWaiting = !!waiting;
  useEffect(() => {
    if (!state || !hasWaiting || paused || offline) return;
    const timer = window.setInterval(() => void state.refresh(), 30000);
    return () => window.clearInterval(timer);
  }, [state, hasWaiting, paused, offline]);
  useEffect(() => warnBeforeLeaving(() => !!view?.saving || refused.length > 0), [view, refused]);
  useEffect(() => () => state?.dispose(), [state]);
  useEffect(() => {
    if (!state || offline) return;
    const account = { ...session, fetch: sharedTransport(session) };
    const stop = watchLive(account, url, () => void state.refresh());
    const focused = () => void state.refresh();
    window.addEventListener("focus", focused);
    window.addEventListener("online", focused);
    return () => {
      stop();
      window.removeEventListener("focus", focused);
      window.removeEventListener("online", focused);
    };
  }, [session, url, state, offline]);
  const owner = useForeignOwner(session, url, allowed && !offline);
  useEffect(() => {
    // An account that was signed out meanwhile has had its list removed.
    if (!found || problem || session.active?.() === false || edits.offline()) return;
    const listed = rememberOpenedItem(device, sharedTripsKey(session.webId), {
      url,
      name: found.trip.name,
      ...(owner && { owner }),
      opened: Date.now(),
    });
    nameAgreement(session, url, found.trip.name);
    rememberBookings(device, session.webId, listed, {
      url,
      bookings: found.bookings.flatMap(({ id }) => (isInline(found.trip.id, id) ? [] : [id])),
      unread: found.unread,
    });
  }, [session, url, found, owner, problem, edits]);
  const addresses = useMemo(
    () => [url, ...bookingsNamed(url, [...knownBookings(device, session.webId, url), ...named])],
    [session.webId, url, named],
  );
  const agreed = (to: readonly string[]) => {
    setAsked((before) => new Set([...before, ...to]));
    setAttempt((count) => count + 1);
  };
  const again = () => setAttempt((count) => count + 1);
  const page = (content: React.ReactNode) => (
    <AppFrame
      app="trips"
      sidebar={
        <div className="tr-sidebar">
          <ViewLinks className="tr-views" />
        </div>
      }
    >
      <div className="tr-page">
        {packing.notice}
        {refused.length > 0 && (
          <div className="tr-notice" role="alert">
            <p>{refused[0]?.unkept?.message}</p>
            <Button
              variant="outline"
              onClick={() => {
                setForm(refused[0]);
                setRefused((rest) => rest.slice(1));
              }}
            >
              Open what you typed
            </Button>
          </div>
        )}
        {waiting && (
          <WaitingEdits
            waiting={waiting}
            editable={!!found?.editable && !problem}
            offline={offline}
            retry={() => void state?.refresh(true)}
            discard={() => {
              if (state) state.discard();
              else {
                edits.changes.discard();
                again();
              }
            }}
          />
        )}
        {content}
        {form && found && state && (
          <SharedTripProvider state={state} session={session}>
            {"trip" in form ? (
              <TripEditor
                trip={found.trip}
                unkept={form.unkept}
                blocked={!canEdit}
                onRefused={(unkept) => setRefused((before) => [...before, { trip: true, unkept }])}
                close={() => setForm(undefined)}
              />
            ) : (
              <BookingEditor
                trip={found.trip}
                {...form}
                blocked={!canEdit}
                onRefused={(unkept) => setRefused((before) => [...before, { ...form, unkept }])}
                close={() => setForm(undefined)}
              />
            )}
          </SharedTripProvider>
        )}
      </div>
      <Toaster />
    </AppFrame>
  );
  if (problem !== undefined)
    return page(
      <>
        <AppHeading>Shared trip</AppHeading>
        <OtherPodFailure
          session={session}
          url={url}
          error={problem}
          kind="trip"
          addresses={addresses}
          back={back}
          onGranted={() => agreed(addresses)}
          onRetry={again}
        />
      </>,
    );
  if (!found || !state)
    return page(
      <>
        <AppHeading>Shared trip</AppHeading>
        <LoadingSkeleton preset="grid" label="Opening the trip" />
      </>,
    );
  const { trip, bookings } = found;
  const { host } = new URL(url);
  const away = countdown(trip, localDay(now));
  const grant = session.mode === "solid" ? session.grantResource : undefined;
  const { ask, closed, gone, failed } = withheld(found, asked, !!grant);
  return page(
    <div className="tr-trip-page">
      <Link className="tr-back" href="/trips">
        <ArrowLeft className="suite-rtl-mirror" size={16} aria-hidden="true" />
        Your trips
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
          </p>
        </div>
        <div className="tr-actions tr-trip-actions">
          {canEdit && (
            <>
              <Button onClick={() => setForm({})}>
                <Plus size={16} aria-hidden="true" />
                Add booking
              </Button>
              <Button variant="outline" onClick={() => setForm({ trip: true })}>
                <Pencil size={16} aria-hidden="true" />
                Edit trip
              </Button>
            </>
          )}
          <AddToCalendar
            session={session}
            entries={tripEntries(trip, tripBookings(trip, bookings))}
          />
        </div>
      </header>
      {edits.offline() && (
        <p role="status" className="tr-notice">
          Offline copy. Bookings kept in separate files need a connection.
        </p>
      )}
      <p className="tr-notice">
        <strong>{owner ?? host}</strong>
        {owner && ` (${host})`} shared this trip.{" "}
        {found.editable
          ? "You can edit it and add bookings. Only its owner can change the other bookings."
          : "You can view it, and not change it."}
      </p>
      {ask.length > 0 && grant && (
        <div className="tr-notice tr-sharing">
          <p>
            {some(ask.length)} on this trip {ask.length === 1 ? "is" : "are"} private. If{" "}
            {ask.length === 1 ? "it was" : "they were"} shared with you, open{" "}
            {ask.length === 1 ? "it" : "them"} with your account.
          </p>
          <OpenSharedLink
            grant={grant}
            addresses={ask}
            kind={ask.length === 1 ? "booking" : "bookings"}
            keep={{ session, item: { url, kind: "trip" } }}
            onGranted={() => agreed(ask)}
          />
        </div>
      )}
      {closed + gone + failed > 0 && (
        <div className="tr-notice tr-sharing" role="status">
          {closed > 0 && (
            <p>
              {some(closed)} on this trip {closed === 1 ? "isn't" : "aren't"} shared with you. Ask{" "}
              {owner ?? "the person who shared it"} if you need {closed === 1 ? "it" : "them"}.
            </p>
          )}
          {gone > 0 && (
            <p>
              {some(gone)} on this trip {gone === 1 ? "isn't" : "aren't"} there any more.
            </p>
          )}
          {failed > 0 && (
            <div>
              <p>
                {some(failed)} on this trip couldn't be read. Check your connection, then try again.
              </p>
              <Button size="sm" variant="outline" onClick={again}>
                Try again
              </Button>
            </div>
          )}
        </div>
      )}
      <Itinerary
        trip={trip}
        bookings={bookings}
        now={now}
        reader={session.displayName}
        mark={(item) =>
          item.trust === "unverified" && (
            <span className="tr-unverified">
              <TriangleAlert size={14} aria-hidden="true" />
              Not checked by its owner
            </span>
          )
        }
        {...(canEdit && {
          add: (day: string) => setForm({ day }),
          addIdea: () => setForm({ idea: true }),
          packingDraft: packing.draft,
          write: (...args: Parameters<PackingChange>) => state.editWords(trip.id, ...args),
          actions: (item: Reservation) =>
            state.editable(item) && (
              <>
                <IconButton
                  variant="ghost"
                  label={`Edit ${bookingName(item)}`}
                  onClick={() => setForm({ booking: item })}
                >
                  <Pencil size={16} aria-hidden="true" />
                </IconButton>
                <IconButton
                  variant="ghost"
                  label={`Remove ${bookingName(item)}`}
                  onClick={() => {
                    const undo = state.removeBooking(item.id);
                    toast(`Removed '${bookingName(item)}'`, {
                      action: { label: "Undo", onClick: undo },
                    });
                  }}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </IconButton>
              </>
            ),
        })}
      />
    </div>,
  );
}
