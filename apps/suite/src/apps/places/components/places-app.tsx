// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  type JourneyData,
  localDay,
  type PlaceData,
  type RecordValue,
  type VisitData,
} from "@jeswr/solid-places";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  Toaster,
  toast,
} from "@jeswr/suite-ui";
import {
  CalendarDays,
  CalendarPlus,
  ChartNoAxesColumn,
  FileUp,
  LockKeyhole,
  Map as MapIcon,
  MapPin,
  Plus,
} from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { type PodSession, PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { AppFrame, AppHeading, AppSessionGuard } from "@/shell/app-frame";
import { useConnectionState } from "@/shell/sync/connection-state";
import { openPlaces } from "../lib/data";
import { plural, shortDate } from "../lib/format";
import type { Position } from "../lib/map";
import { type PlacesRoute, placeKey, readRoute, routeHref, type View } from "../lib/route";
import { type PlacesController, placesController } from "../state/controller";
import { useSubjects } from "./common";
import { ImportView } from "./import-view";
import { PlaceDetail } from "./place-detail";
import { AddPlaceDialog, PlaceForm } from "./place-form";
import { MapView, NO_FILTER, PlacesList } from "./places-list";
import { StatsView } from "./stats-view";
import { TimelineView } from "./timeline-view";
import { VisitDialog } from "./visit-dialog";

const NAV = [
  { id: "timeline", label: "Timeline", Icon: CalendarDays },
  { id: "map", label: "Map", Icon: MapIcon },
  { id: "places", label: "Places", Icon: MapPin },
  { id: "stats", label: "Stats", Icon: ChartNoAxesColumn },
  { id: "import", label: "Import", Icon: FileUp },
] as const;
const HEADINGS: Record<View, string> = {
  timeline: "Timeline",
  map: "Map",
  places: "Places",
  stats: "Stats",
  import: "Import",
};
function ViewLinks({
  view,
  href,
  go,
  className,
}: {
  view: View;
  href: (view: View) => string;
  go: (view: View) => void;
  className: string;
}) {
  return (
    <nav aria-label="Places views" className={className}>
      {NAV.map(({ id, label, Icon }) => (
        <a
          key={id}
          href={href(id)}
          aria-current={view === id ? "page" : undefined}
          onClick={(event) => {
            // Other clicks open a new tab or window, as for any link.
            if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
              return;
            event.preventDefault();
            go(id);
          }}
        >
          <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
          {label}
        </a>
      ))}
    </nav>
  );
}
type Task =
  | { kind: "add-place"; position?: Position | undefined; thenVisit?: boolean }
  | {
      kind: "visit";
      visit?: RecordValue<VisitData>;
      place?: RecordValue<PlaceData> | undefined;
      here?: boolean;
    }
  | { kind: "delete"; title: string; body: string; run: () => Promise<unknown> };

/** What to go back to after a dialog. A menu closes with the choice, so that is its button. */
function openedFrom(element: Element | null) {
  const menu = element?.closest('[role="menu"]')?.getAttribute("aria-labelledby");
  return menu ? document.getElementById(menu) : element;
}
/** Give the keyboard somewhere to be when what it was on has gone. */
function keepFocus(target?: Element | null) {
  if (document.activeElement !== document.body) return;
  (target?.isConnected ? (target as HTMLElement) : document.querySelector("main"))?.focus();
}
function Connected({ controller, session }: { controller: PlacesController; session: PodSession }) {
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const offline = useConnectionState() !== "online";
  const pathname = usePathname();
  const route = readRoute(useSearchParams());
  const { view } = route;
  const [filter, setFilter] = useState(NO_FILTER);
  const [task, showTask] = useState<Task | null>(null);
  const opener = useRef<Element | null>(null);
  const setTask = (next: Task | null) => {
    if (next && !task) opener.current = openedFrom(document.activeElement);
    showTask(next);
  };
  const closed = !task;
  // These dialogs have no trigger of their own, so Radix would leave the keyboard nowhere.
  useEffect(() => {
    if (!closed || !opener.current) return;
    const timer = setTimeout(() => {
      const target = opener.current;
      opener.current = null;
      keepFocus(target);
    });
    return () => clearTimeout(timer);
  }, [closed]);
  const { snapshot } = state;
  const { webId } = session;
  const place = route.place
    ? snapshot.places.find(({ url }) => placeKey(url) === route.place)
    : undefined;
  const subjects = useSubjects(snapshot);
  // Next.js keeps useSearchParams in step with the history API; a router push to the same path
  // would ask the server for a page that never changes.
  const go = (next: Partial<PlacesRoute>) => {
    const href = routeHref(pathname, { ...route, ...next });
    if (href !== `${pathname}${window.location.search}`) window.history.pushState(null, "", href);
  };
  const goTo = (next: View) => go({ view: next, place: undefined });
  const hrefTo = (next: View) => routeHref(pathname, { ...route, view: next, place: undefined });
  const select = (url: string) => go({ place: placeKey(url) });
  useEffect(
    () =>
      session.subscribe((url) => {
        if (url.startsWith(new URL("places/", session.storageUrl).href)) void controller.refresh();
      }),
    [session, controller],
  );
  const deleteVisit = (visit: RecordValue<VisitData>, name: string) =>
    setTask({
      kind: "delete",
      title: "Delete this visit?",
      body: `Your visit to ${name} on ${shortDate(visit.data.startTime)} will be deleted. The place stays.`,
      run: () => controller.removeVisit(visit),
    });
  const deleteJourney = (journey: RecordValue<JourneyData>, name: string) =>
    setTask({
      kind: "delete",
      title: "Delete this journey?",
      body: `“${name}” on ${shortDate(journey.data.startTime)} will be deleted.`,
      run: () => controller.removeJourney(journey),
    });
  const deletePlace = (target: RecordValue<PlaceData>) => {
    const visits = snapshot.visits.filter(({ data }) => subjects.get(data.place) === target).length;
    setTask({
      kind: "delete",
      title: `Delete ${target.data.name}?`,
      body: visits
        ? `Its ${visits === 1 ? "visit" : plural(visits, "visit")} will be deleted with it and disappear from your timeline and stats. This can’t be undone.`
        : "It has no visits. This can’t be undone.",
      run: async () => {
        if (await controller.removePlace(target)) go({ place: undefined });
      },
    });
  };
  const ready = state.status === "ready";
  return (
    <AppFrame
      app="places"
      sidebar={
        <div className="pl-sidebar">
          <ViewLinks view={view} href={hrefTo} go={goTo} className="pl-nav" />
          <p className="pl-privacy">
            <LockKeyhole size={16} aria-hidden="true" />
            Only you can see your places and history.
          </p>
        </div>
      }
      actions={
        <>
          <Button
            size="sm"
            variant="outline"
            disabled={!ready || offline}
            onClick={() => setTask({ kind: "add-place" })}
          >
            <Plus size={16} aria-hidden="true" />
            Add a place
          </Button>
          <Button
            size="sm"
            disabled={!ready || offline}
            onClick={() => setTask({ kind: "visit", place })}
          >
            <CalendarPlus size={16} aria-hidden="true" />
            Log a visit
          </Button>
        </>
      }
      details={
        ready && place ? (
          <PlaceDetail
            key={place.url}
            webId={webId}
            place={place}
            snapshot={snapshot}
            offline={offline}
            save={(patch) => controller.save(place, patch)}
            logVisit={() => setTask({ kind: "visit", place })}
            editVisit={(visit) => setTask({ kind: "visit", visit })}
            removeVisit={(visit) => deleteVisit(visit, place.data.name)}
            remove={() => deletePlace(place)}
            showDay={(day) => go({ view: "timeline", day, place: undefined })}
          />
        ) : undefined
      }
      detailsTitle="Place"
      onDetailsClose={() => go({ place: undefined })}
    >
      <div className="pl-page">
        <ViewLinks view={view} href={hrefTo} go={goTo} className="pl-tabs" />
        {offline && (
          <p role="status" className="pl-notice">
            You’re offline. You can look at your places, and change them once you reconnect.
          </p>
        )}
        <AppHeading>{HEADINGS[view]}</AppHeading>
        {state.status === "loading" ? (
          <LoadingSkeleton preset="list" label="Loading your places" />
        ) : state.status === "error" ? (
          <ErrorState error="unreachable" actions={{ retry: () => void controller.open() }}>
            <p>{state.error}</p>
          </ErrorState>
        ) : (
          <>
            {!!snapshot.skipped && (
              <p role="status" className="pl-notice">
                {plural(snapshot.skipped, "record")} could not be opened safely and{" "}
                {snapshot.skipped === 1 ? "is" : "are"} not shown. Check your connection or storage
                permissions, then reload.
              </p>
            )}
            {view !== "import" &&
              (state.import.stage === "saving" || state.import.stage === "reading") && (
                <div role="status" className="pl-notice">
                  {state.import.stage === "reading"
                    ? `Reading ${state.import.filename}…`
                    : `Saving ${state.import.progress.done} of ${state.import.progress.total} records…`}
                  <Button variant="outline" size="sm" onClick={() => goTo("import")}>
                    View import
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => controller.cancelImport()}>
                    Cancel {state.import.stage === "reading" ? "reading" : "import"}
                  </Button>
                </div>
              )}
            {view === "timeline" && (
              <TimelineView
                webId={webId}
                snapshot={snapshot}
                day={route.day}
                setDay={(day) => go({ day })}
                selected={place?.url}
                select={select}
                offline={offline}
                editVisit={(visit) => setTask({ kind: "visit", visit })}
                removeVisit={deleteVisit}
                removeJourney={deleteJourney}
              />
            )}
            {view === "map" && (
              <MapView
                webId={webId}
                snapshot={snapshot}
                filter={filter}
                setFilter={setFilter}
                selected={place?.url}
                select={select}
              />
            )}
            {view === "places" && (
              <PlacesList
                snapshot={snapshot}
                filter={filter}
                setFilter={setFilter}
                selected={place?.url}
                select={select}
              />
            )}
            {view === "stats" && (
              <StatsView
                snapshot={snapshot}
                period={route.period}
                setPeriod={(period) => go({ period })}
                select={select}
              />
            )}
            {view === "import" && (
              <ImportView
                controller={controller}
                offline={offline}
                showDay={(day) => go({ view: "timeline", day, place: undefined })}
                showMap={() => goTo("map")}
              />
            )}
          </>
        )}
        <p role="status" aria-live="polite" className="sr-only">
          {state.saving ? "Saving…" : ""}
        </p>
      </div>
      {task?.kind === "add-place" && (
        <AddPlaceDialog close={() => setTask(null)}>
          <PlaceForm
            webId={webId}
            snapshot={snapshot}
            position={task.position}
            offline={offline}
            submitLabel="Add place"
            cancel={() => setTask(null)}
            submit={async ({ address, notes, ...data }) => {
              const added = await controller.addPlace({
                name: data.name,
                category: data.category,
                latitude: data.latitude,
                longitude: data.longitude,
                saved: !task.thenVisit,
                ...(address ? { address } : {}),
                ...(notes ? { notes } : {}),
              });
              if (!added) return;
              if (task.thenVisit) {
                setTask({ kind: "visit", place: added, here: !!task.position });
                return;
              }
              setTask(null);
              go({ place: placeKey(added.url), ...(view === "map" ? {} : { view: "places" }) });
              toast.success(`Added ${added.data.name}`);
            }}
          />
        </AddPlaceDialog>
      )}
      {task?.kind === "visit" && (
        <VisitDialog
          key={task.visit?.url ?? "new"}
          snapshot={snapshot}
          controller={controller}
          visit={task.visit}
          place={task.place}
          here={task.here ?? false}
          offline={offline}
          close={() => setTask(null)}
          addPlace={(position) => setTask({ kind: "add-place", position, thenVisit: true })}
          saved={({ data }) => {
            setTask(null);
            if (task.visit) toast.success("Visit saved");
            else {
              go({ view: "timeline", day: localDay(data.startTime), place: undefined });
              toast.success("Visit logged");
            }
          }}
        />
      )}
      <AlertDialog open={task?.kind === "delete"} onOpenChange={(open) => !open && setTask(null)}>
        {task?.kind === "delete" && (
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{task.title}</AlertDialogTitle>
              <AlertDialogDescription>{task.body}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                onClick={() => void task.run().then(() => setTimeout(() => keepFocus()))}
              >
                Delete
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        )}
      </AlertDialog>
    </AppFrame>
  );
}
function AccountPlaces({ session }: { session: PodSession }) {
  const [controller, setController] = useState<PlacesController | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt retries opening the selected storage
  useEffect(() => {
    let active = true;
    let store: PlacesController | undefined;
    setError(false);
    setController(null);
    void openPlaces(session, (message) => {
      if (active) toast.warning(message);
    }).then(
      (repo) => {
        if (!active) return;
        store = placesController(
          repo,
          session.mode === "demo",
          (message) => toast.error(message),
          (message) => toast.warning(message),
        );
        setController(store);
        void store.open();
      },
      () => {
        if (active) setError(true);
      },
    );
    return () => {
      active = false;
      store?.dispose();
    };
  }, [session, attempt]);
  if (error)
    return (
      <div className="pl-page">
        <AppHeading>Can’t open Places</AppHeading>
        <ErrorState
          error="unreachable"
          actions={{ retry: () => setAttempt((value) => value + 1) }}
        />
      </div>
    );
  return controller ? (
    <Connected controller={controller} session={session} />
  ) : (
    <div className="pl-page">
      <LoadingSkeleton preset="list" label="Opening Places" />
    </div>
  );
}
function SessionPlaces() {
  const result = usePodSessionState();
  if (result.status === "loading")
    return <LoadingSkeleton preset="list" label="Opening Places session" />;
  if (result.status === "signed-out")
    return (
      <EmptyState
        title="Sign in to open your places"
        body="Your places and history will be here."
      />
    );
  if (result.status === "error")
    return <ErrorState error="unreachable" actions={{ retry: () => location.reload() }} />;
  return (
    <AccountPlaces
      key={`${result.session.webId}:${result.session.storageUrl}`}
      session={result.session}
    />
  );
}
export function PlacesApp() {
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        {/* The address decides the view, which a static export only knows in the browser. */}
        <Suspense fallback={<LoadingSkeleton preset="list" label="Opening Places" />}>
          <SessionPlaces />
        </Suspense>
        <Toaster />
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
