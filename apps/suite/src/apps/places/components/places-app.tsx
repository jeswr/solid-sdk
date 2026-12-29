// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  type DeletedRecord,
  type JourneyData,
  localDay,
  type PlaceData,
  type RecordValue,
  type VisitData,
} from "@jeswr/solid-places";
import { Button, EmptyState, ErrorState, LoadingSkeleton, Toaster, toast } from "@jeswr/suite-ui";
import {
  CalendarDays,
  ChartNoAxesColumn,
  FileUp,
  LockKeyhole,
  Map as MapIcon,
  MapPin,
  MapPinPlus,
  Plus,
} from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { CreateButton } from "@/components/create-button";
import { useDiscardQuestion } from "@/components/discard-question";
import { askWhileSaving } from "@/lib/ask-while-saving";
import { reloadOnChange } from "@/lib/pod-reloads";
import { type PodSession, PodSessionProvider, usePodSessionState } from "@/lib/session/pod-session";
import { useDateRefresh } from "@/lib/use-date-format";
import { AppFrame, AppHeading, AppSessionGuard } from "@/shell/app-frame";
import { reportAppQueue } from "@/shell/lib/app-queues";
import { isShortcutLayerTarget } from "@/shell/lib/shortcuts";
import { reportUnsaved } from "@/shell/lib/unsaved";
import { useOptionalPreferences } from "@/shell/settings/preferences";
import { useShortcut } from "@/shell/shortcuts/provider";
import { useConnectionState } from "@/shell/sync/connection-state";
import {
  filterOf,
  NO_FILTER,
  type PlacesRoute,
  placeKey,
  readRoute,
  routeFilter,
  routeHref,
  type View,
} from "../lib/address";
import { openPlaces } from "../lib/data";
import { brief, plural } from "../lib/format";
import { allLists, inList, sameList } from "../lib/lists";
import { localPlace, onDevice, placeCopies } from "../lib/offline";
import { type PlacesController, placesController } from "../state/controller";
import { ImportView } from "./import-view";
import { PlaceDetail } from "./place-detail";
import { AddPlaceDialog, type PlaceStart, placeFrom } from "./place-form";
import { MapView, PlacesList } from "./places-list";
import { StatsView } from "./stats-view";
import { TimelineView } from "./timeline-view";
import { VisitDialog } from "./visit-dialog";
import { WaitingPlace } from "./waiting-place";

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
  | (PlaceStart & {
      kind: "add-place";
      /** Another one follows, so stay where the person is. */
      stay?: boolean;
    })
  | {
      kind: "visit";
      visit?: RecordValue<VisitData>;
      place?: RecordValue<PlaceData> | undefined;
    };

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
/** The same button of the next row, or of the one before, for when this row is deleted. */
function neighbour(element: Element | null | undefined) {
  const row = element?.closest("li");
  const next = row?.nextElementSibling ?? row?.previousElementSibling;
  return [...(next?.querySelectorAll("button") ?? [])].at(-1);
}
interface Deletion {
  /** What was deleted, as it stands in a sentence. */
  what: string;
  description?: string | undefined;
  /** Resolves to whether it is back. */
  undo: () => Promise<boolean>;
  back?: string;
}
/**
 * Says what was deleted, and puts it back when asked: from the message, or with Ctrl+Z, which goes
 * on working once the message has gone.
 */
function useUndo() {
  const offers = useRef(new Map<string | number, () => void>());
  const closed = useRef(false);
  // Closing Places closes its storage, after which nothing can be put back.
  useEffect(() => {
    const open = offers.current;
    closed.current = false;
    return () => {
      closed.current = true;
      for (const id of open.keys()) toast.dismiss(id);
      open.clear();
    };
  }, []);
  const offer = (deletion: Deletion) => {
    if (closed.current) return;
    const { what, description, undo, back = "is back" } = deletion;
    let id: string | number = "";
    const run = () => {
      offers.current.delete(id);
      toast.dismiss(id);
      setTimeout(() => keepFocus());
      void undo().then((restored) => {
        if (restored) toast.success(`${what[0]?.toUpperCase()}${what.slice(1)} ${back}`);
        else offer(deletion);
      });
    };
    id = toast.success(`Deleted ${what}`, {
      description,
      action: { label: "Undo", onClick: run },
    });
    offers.current.set(id, run);
  };
  return {
    offer,
    latest: () => [...offers.current.values()].at(-1),
  };
}
/** Rendered inside the frame, because the shell that listens for keys is only there. */
function UndoKey({ latest }: { latest: () => (() => void) | undefined }) {
  useShortcut({
    id: "places.undo",
    keys: "Cmd/Ctrl+Z",
    label: "Undo deleting",
    group: "Places",
    scope: "app",
    allowInEditable: false,
    when: () => !!latest() && !isShortcutLayerTarget(document.activeElement),
    run: () => latest()?.(),
  });
  return null;
}
function Connected({
  controller,
  session,
  canWait,
  online,
}: {
  controller: PlacesController;
  session: PodSession;
  canWait: boolean;
  online: boolean;
}) {
  useDateRefresh();
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  const waiting = state.pending.filter((entry) => !entry.conflict).length;
  const away = !online || state.copy;
  useEffect(
    () =>
      reportAppQueue(
        "places",
        state.pending.map(({ key, data, created, conflict }) => ({
          id: "place " + key,
          label: (conflict ? "Review " : "Add ") + data.name,
          where: "Places",
          queuedAt: created,
          state: "pending" as const,
        })),
      ),
    [state.pending],
  );
  useEffect(() => {
    if (!online || (!state.copy && !waiting) || state.saving || state.status !== "ready") return;
    const retry = () => void controller.reconnect();
    if (!state.syncFailed) retry();
    const timer = window.setInterval(retry, 30000);
    window.addEventListener("focus", retry);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", retry);
    };
  }, [online, controller, state.copy, state.saving, state.syncFailed, state.status, waiting]);
  const pathname = usePathname();
  const route = readRoute(useSearchParams());
  const { view } = route;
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
  // Visits and imports need a pod address. Device entries can still be read on the map.
  const inPod = useMemo(
    () => ({ ...snapshot, places: snapshot.places.filter((item) => !onDevice(item.url)) }),
    [snapshot],
  );
  const { webId } = session;
  const resolved = route.place && placeKey(controller.resolve(route.place));
  const place = resolved
    ? snapshot.places.find(({ url }) => placeKey(url) === resolved)
    : undefined;
  useEffect(() => {
    if (resolved && route.place !== resolved) {
      const url = new URL(window.location.href);
      url.searchParams.set("place", resolved);
      window.history.replaceState(null, "", url.href);
    }
  }, [route.place, resolved]);
  // The version that is being edited, so that no refresh or change elsewhere takes the form away.
  const [edited, setEdited] = useState<RecordValue<PlaceData> | null>(null);
  const [unsaved, setUnsaved] = useState(false);
  const afterEdit = useRef<(() => void) | undefined>(undefined);
  const discard = useDiscardQuestion(unsaved, "Discard your changes?", () => {
    setEdited(null);
    afterEdit.current?.();
  });
  // Going back in the browser can't ask first: it closes an untouched form and keeps any other.
  if (edited && !unsaved && placeKey(edited.url) !== route.place) setEdited(null);
  const closeEdit = (then?: () => void) => {
    afterEdit.current = then;
    discard.close();
  };
  const shown = edited ?? (state.status === "ready" ? place : undefined);
  const open = !!shown;
  const wasOpen = useRef(open);
  /** What the open place was opened with, and whether by a key. */
  const row = useRef<HTMLElement | null>(null);
  const byKey = useRef(false);
  // Closing the pane, or deleting the place in it, takes the button that was pressed with it.
  useEffect(() => {
    const closing = wasOpen.current && !open;
    wasOpen.current = open;
    if (!closing) return;
    const timer = setTimeout(() => keepFocus(row.current));
    return () => clearTimeout(timer);
  }, [open]);
  const shownUrl = shown?.url;
  // Someone who opens a place with a key goes on in its details, and hears its name.
  useEffect(() => {
    if (!shownUrl || !byKey.current) return;
    byKey.current = false;
    const timer = setTimeout(() =>
      document.querySelector<HTMLElement>("[data-place-heading]")?.focus(),
    );
    return () => clearTimeout(timer);
  }, [shownUrl]);
  const left = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);
  // Next.js keeps useSearchParams in step with the history API; a router push to the same path
  // would ask the server for a page that never changes.
  const move = (next: Partial<PlacesRoute>, replace = false) => {
    // A save can end after the person has gone to another app, whose address this then is.
    if (left.current) return;
    // From the address, not this render: a deletion can end after the person has moved on.
    const now = readRoute(new URLSearchParams(window.location.search));
    const href = routeHref(pathname, { ...now, ...next });
    if (href === `${pathname}${window.location.search}`) return;
    if (replace) window.history.replaceState(null, "", href);
    else window.history.pushState(null, "", href);
  };
  const go = (next: Partial<PlacesRoute>) => {
    if (edited && "place" in next && next.place !== placeKey(edited.url))
      closeEdit(() => move(next));
    else move(next);
  };
  const search = (query: string) =>
    go({ view: view === "map" ? "map" : "places", place: undefined, query });
  const goTo = (next: View) => go({ view: next, place: undefined });
  const hrefTo = (next: View) => routeHref(pathname, { ...route, view: next, place: undefined });
  const select = (url: string) => {
    row.current = document.activeElement as HTMLElement | null;
    byKey.current = !!row.current?.matches(":focus-visible");
    go({ place: placeKey(url) });
  };
  useEffect(
    () =>
      reloadOnChange(
        session,
        () => controller.refresh(),
        (url) => url.startsWith(new URL("places/", session.storageUrl).href),
      ),
    [session, controller],
  );
  const { offer, latest } = useUndo();
  /** After a deletion. Without records nothing was deleted, and the controller has said why. */
  const deleted = (
    records: DeletedRecord[] | undefined,
    deletion: Omit<Deletion, "undo">,
    next?: Element | null,
  ) => {
    if (!records) return;
    // The keyboard was on what has gone.
    setTimeout(() => keepFocus(next));
    if (records.length)
      offer({ ...deletion, undo: async () => !!(await controller.restore(records)) });
  };
  const deleteVisit = async (visit: RecordValue<VisitData>, name: string) => {
    const next = neighbour(openedFrom(document.activeElement));
    deleted(await controller.removeVisit(visit), { what: `the visit to '${brief(name)}'` }, next);
  };
  const deleteJourney = async (journey: RecordValue<JourneyData>, name: string) => {
    const next = neighbour(openedFrom(document.activeElement));
    deleted(await controller.removeJourney(journey), { what: `'${name}'` }, next);
  };
  const deletePlace = async (target: RecordValue<PlaceData>) => {
    // The list marks its row, however the place was opened. Another view has only what was pressed,
    // which is not always where the keyboard was: a closing message takes that back to itself.
    const opened =
      document.querySelector<HTMLElement>('.pl-rows [aria-pressed="true"]') ?? row.current;
    const next = neighbour(opened);
    // The place leaves the list, and its details close, before the server has answered.
    const goneTo = next ?? null;
    row.current = goneTo;
    const name = brief(target.data.name);
    const records = await controller.removePlace(target);
    if (!records?.some(({ kind }) => kind === "Place") && row.current === goneTo)
      row.current = opened;
    if (records?.length && !records.some(({ kind }) => kind === "Place")) {
      deleted(records, {
        what: `${plural(records.length, "visit")} to '${name}'`,
        description: "The place itself is still here.",
        ...(records.length === 1 ? {} : { back: "are back" }),
      });
      return;
    }
    const now = readRoute(new URLSearchParams(window.location.search));
    if (records && now.place === placeKey(target.url)) move({ place: undefined });
    const visits = (records?.length ?? 0) - 1;
    deleted(
      records,
      {
        what: `'${name}'`,
        description:
          visits > 0
            ? `${visits === 1 ? "Its visit was" : `Its ${plural(visits, "visit")} were`} deleted with it.`
            : undefined,
      },
      next,
    );
  };
  const lists = useMemo(() => allLists(snapshot.places), [snapshot.places]);
  const members = (list: string) =>
    snapshot.places.filter(({ data }) => inList(data, list)).map(({ url }) => url);
  /** Follow the list that is being shown to its new name, or out of it. */
  const follow = (from: string, to: string | undefined) => {
    const { list } = readRoute(new URLSearchParams(window.location.search));
    if (list && sameList(list, from)) move({ list: to }, true);
  };
  const renameList = async (from: string, to: string) => {
    const renaming = controller.relist(members(from), { remove: from, add: to });
    follow(from, to);
    if (!(await renaming)) follow(to, from);
  };
  const deleteList = async (list: string) => {
    const deleting = controller.relist(members(list), { remove: list });
    follow(list, undefined);
    const urls = await deleting;
    setTimeout(() => keepFocus());
    if (!urls?.length) return;
    offer({
      what: `the list '${list}'`,
      description: `${urls.length === 1 ? "Its place is" : `Its ${plural(urls.length, "place")} are`} still here.`,
      undo: async () => !!(await controller.relist(urls, { add: list })),
    });
  };
  const ready = state.status === "ready";
  const locked = !ready || away;
  const logVisit = () =>
    setTask({ kind: "visit", place: place && onDevice(place.url) ? undefined : place });
  const newPlace = (start: Pick<PlaceStart, "query" | "position"> = {}) =>
    setTask({ kind: "add-place", ...start });
  const filter = filterOf(route);
  if (state.copy) {
    filter.visited = "all";
    if (filter.sort === "recent" || filter.sort === "visits") filter.sort = "name";
  }
  // A place that is added while a list is shown goes into it.
  const intoList = view === "places" || view === "map" ? route.list : undefined;
  const listProps = {
    snapshot,
    query: route.query ?? "",
    search,
    filter,
    setFilter: (next: typeof filter) => go(routeFilter(next)),
    clear: () => go({ query: undefined, ...routeFilter(NO_FILTER) }),
    lists,
    renameList: (from: string, to: string) => void renameList(from, to),
    deleteList: (name: string) => void deleteList(name),
    selected: place?.url,
    select,
    newPlace,
    showImport: () => goTo("import"),
    offline: away,
    listPending: state.pending.some((entry) => filter.list && inList(entry.data, filter.list)),
    canWait,
    historyMissing: state.copy,
  };
  return (
    <AppFrame
      app="places"
      sidebar={
        <div className="pl-sidebar">
          <CreateButton label="New visit" place="sidebar" onClick={logVisit} disabled={locked} />
          <ViewLinks view={view} href={hrefTo} go={goTo} className="pl-nav" />
          <p className="pl-privacy">
            <LockKeyhole size={16} aria-hidden="true" />
            Only you can see your places and history.
          </p>
        </div>
      }
      search={{
        placeholder: "Search places",
        action: pathname,
        scopeLabel: "in Places",
        query: route.query ?? "",
        onSubmit: search,
      }}
      actions={
        <Button
          variant="outline"
          className="pl-new-place"
          disabled={!ready || (away && !canWait)}
          onClick={() => newPlace()}
        >
          <MapPinPlus size={16} aria-hidden="true" />
          <span>New place</span>
        </Button>
      }
      details={
        shown ? (
          <PlaceDetail
            key={shown.url}
            webId={webId}
            place={shown}
            snapshot={snapshot}
            lists={lists}
            relist={(change) => void controller.relist([shown.url], change)}
            showList={(list) =>
              go({
                view: view === "map" ? "map" : "places",
                query: undefined,
                ...routeFilter({ ...NO_FILTER, list }),
              })
            }
            offline={away || onDevice(shown.url)}
            historyMissing={state.copy}
            editing={
              edited
                ? {
                    save: async (patch) => {
                      if (await controller.save(edited, patch, { form: true }))
                        setEdited((now) => (now === edited ? null : now));
                    },
                    cancel: () => closeEdit(),
                    onUnsaved: setUnsaved,
                    question: discard.question,
                  }
                : undefined
            }
            edit={() => setEdited(shown)}
            save={(patch) => void controller.save(shown, patch)}
            logVisit={logVisit}
            editVisit={(visit) => setTask({ kind: "visit", visit })}
            removeVisit={(visit) => void deleteVisit(visit, shown.data.name)}
            remove={() => void deletePlace(shown)}
            showDay={(day) => go({ view: "timeline", day, place: undefined })}
          />
        ) : undefined
      }
      onDetailsClose={() => go({ place: undefined })}
      detailsReturnFocus={row}
    >
      <UndoKey latest={latest} />
      <div className="pl-page">
        <ViewLinks view={view} href={hrefTo} go={goTo} className="pl-tabs" />
        {ready &&
          state.pending.map(
            (entry) =>
              entry.conflict && (
                <WaitingPlace
                  key={entry.key}
                  entry={entry}
                  disabled={locked || !!state.saving}
                  decide={(choice) =>
                    void controller.decide(entry, choice).then(() => {
                      if (
                        choice === "discard" &&
                        route.place === localPlace(entry).url &&
                        !controller.getSnapshot().pending.some((other) => other.key === entry.key)
                      )
                        move({ place: undefined }, true);
                    })
                  }
                />
              ),
          )}
        {(away || waiting > 0) && ready && (
          <div role="status" className="pl-notice">
            {state.copy
              ? "Showing starred places from this device. Visit history needs a connection. "
              : !online && "You’re offline. "}
            {waiting
              ? waiting === 1
                ? "One place is waiting on this device. "
                : "These " + waiting + " places are waiting on this device. "
              : canWait
                ? "You can add a place on this device. "
                : "Reconnect to make changes. "}
            {waiting > 0 &&
              !online &&
              "Places will try to send changes when you reconnect with this page open. "}
            {online && state.syncFailed && (
              <>
                <span>Couldn’t reach your pod or confirm access. </span>
                <Button size="sm" variant="outline" onClick={() => void controller.reconnect()}>
                  Try again
                </Button>
              </>
            )}
          </div>
        )}
        <div className="pl-heading">
          <AppHeading>{HEADINGS[view]}</AppHeading>
          {/* For a window too narrow for the sidebar, or with it closed. */}
          <Button className="pl-new suite-in-sidebar" disabled={locked} onClick={logVisit}>
            <Plus size={16} aria-hidden="true" />
            New visit
          </Button>
        </div>
        {state.status === "loading" ? (
          <LoadingSkeleton preset="list" label="Loading your places" />
        ) : state.status === "error" ? (
          <ErrorState error="unreachable" actions={{ retry: () => void controller.open() }}>
            <p>{state.error}</p>
          </ErrorState>
        ) : (
          <>
            {state.error && !away && (
              <div role="status" className="pl-notice">
                {state.error}
                <Button variant="outline" size="sm" onClick={() => void controller.refresh()}>
                  Try again
                </Button>
              </div>
            )}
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
            {state.copy && (view === "timeline" || view === "stats") && (
              <Button variant="outline" onClick={() => goTo("places")}>
                Show saved places
              </Button>
            )}
            {view === "timeline" && !state.copy && (
              <TimelineView
                webId={webId}
                snapshot={snapshot}
                day={route.day}
                setDay={(day) => go({ day })}
                selected={place?.url}
                select={select}
                offline={away}
                editVisit={(visit) => setTask({ kind: "visit", visit })}
                removeVisit={(...visit) => void deleteVisit(...visit)}
                showImport={() => goTo("import")}
                removeJourney={(...journey) => void deleteJourney(...journey)}
              />
            )}
            {view === "map" && <MapView {...listProps} webId={webId} />}
            {view === "places" && <PlacesList {...listProps} />}
            {view === "stats" && !state.copy && (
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
                offline={away}
                showDay={(day) => go({ view: "timeline", day, place: undefined })}
                showMap={() => goTo("map")}
                places={inPod.places}
                find={(known) =>
                  setTask({ kind: "add-place", query: known.name, ...known, stay: true })
                }
                addToLists={(url, names) => {
                  for (const add of names) void controller.relist([url], { add });
                }}
              />
            )}
          </>
        )}
        <p role="status" aria-live="polite" className="sr-only">
          {state.saving ? "Saving…" : ""}
        </p>
      </div>
      {/* Not over an open place, a form or an import. */}
      {!task && !shown && view !== "import" && (
        <CreateButton label="New visit" place="phone" onClick={logVisit} disabled={locked} />
      )}
      {task?.kind === "add-place" && (
        <AddPlaceDialog
          close={() => setTask(null)}
          webId={webId}
          snapshot={snapshot}
          position={task.position}
          name={task.name}
          query={task.query}
          notes={task.notes}
          lists={task.lists ?? (intoList ? [intoList] : [])}
          openPlace={(url) => {
            setTask(null);
            go({ place: placeKey(url) });
          }}
          offline={away}
          canWait={canWait}
          submit={async (data) => {
            const added = await controller.addPlace(placeFrom(data, true), { canWait });
            if (!added) return;
            setTask(null);
            if (!task.stay)
              go({
                place: placeKey(added.url),
                view: view === "map" ? "map" : "places",
                // Whatever was being shown, the new place is among it now.
                query: undefined,
                ...routeFilter({ ...NO_FILTER, list: intoList, sort: filter.sort }),
              });
            if (onDevice(added.url))
              toast(`${brief(added.data.name)} is on this device. It hasn’t reached your pod yet.`);
            else toast.success(`Added ${brief(added.data.name)}`);
          }}
        />
      )}
      {task?.kind === "visit" && (
        <VisitDialog
          key={task.visit?.url ?? "new"}
          webId={webId}
          snapshot={inPod}
          controller={controller}
          visit={task.visit}
          place={task.place}
          offline={away}
          close={() => setTask(null)}
          saved={({ data }) => {
            setTask(null);
            if (!task.visit)
              go({ view: "timeline", day: localDay(data.startTime), place: undefined });
            toast.success("Visit saved");
          }}
        />
      )}
    </AppFrame>
  );
}
function AccountPlaces({ session }: { session: PodSession }) {
  const [controller, setController] = useState<PlacesController | null>(null);
  const preferences = useOptionalPreferences();
  const loaded = !preferences || preferences.ready;
  const keep = !preferences || preferences.preferences.offline;
  const online = useConnectionState() === "online";
  const mode = useRef({ offline: !online, keep });
  mode.current = { offline: !online, keep };
  const device = useMemo(
    () => placeCopies(session, () => ({ ...mode.current, active: session.active?.() !== false })),
    [session],
  );
  useEffect(() => {
    if (loaded && !keep) device.forget();
  }, [device, loaded, keep]);
  useEffect(() => {
    if (!loaded) return;
    let active = true;
    const warn = (message: string) => {
      if (active) toast.warning(message);
    };
    const store = placesController(
      () => openPlaces(session, warn),
      session.mode === "demo",
      (message) => toast.error(message),
      warn,
      askWhileSaving(),
      (unsaved) => reportUnsaved(session, unsaved),
      device,
    );
    setController(store);
    void store.open();
    return () => {
      active = false;
      store.dispose();
    };
  }, [session, device, loaded]);
  return controller ? (
    <Connected controller={controller} session={session} canWait={keep} online={online} />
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
