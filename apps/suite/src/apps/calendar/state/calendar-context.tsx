// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { podScopedUrl } from "@jeswr/guarded-fetch";
import { ErrorState, LoadingSkeleton, toast } from "@jeswr/suite-ui";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type PodSession, usePodSessionState } from "@/lib/session/pod-session";
import { useDateRefresh } from "@/lib/use-date-format";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { useOptionalPreferences } from "@/shell/settings/preferences";
import { useConnectionState } from "@/shell/sync/connection-state";
import { type CalendarEvent, calendarIO, expandEvent, validateEvent } from "../lib/model";
import { type AddedCalendar, addCalendar, removeAdded, updateAdded } from "./added";
import { notKeptLater } from "./deletion";
import { calendarHolding, eventDocument, type SeriesMutations } from "./editing";
import { FIRST_CALENDAR, isGone, mayStillLoad, NOT_LOADED } from "./first-calendar";
import { type HostedEvents, hostedFolder, hostedInRange, useHostedEvents } from "./hosted-events";
import { discoverImports } from "./imported";
import { intentsKey } from "./intents";
import { CalendarNotEmptyError, deleteCalendar, updateCalendar } from "./manage";
import {
  CalendarReadCache,
  calendarCacheStorage,
  deviceOffline,
  unreachable,
} from "./offline-cache";
import { createEventOutbox, isNetworkUnavailable, networkUnavailable, outboxKey } from "./outbox";
import {
  isSettingsDocument,
  type SettingsPlace,
  useSettingsSync,
  withAccountPart,
} from "./pod-settings";
import {
  type CalendarAccount,
  CalendarPrivacyError,
  compareOccurrences,
  createCalendar,
  discoverCalendars,
  type EventWrite,
  eventContainer,
  eventMutations,
  loadRange,
} from "./repository";
import { findReturnPlace, placeOf, type ReturnPlace, type SavedEvent } from "./return-focus";
import { selectionHref } from "./selection";
import { useSharedCalendars } from "./shared-calendars";
import { createSharedOutbox, readyToReview, stoppedBy } from "./shared-outbox";
import { type CalendarAudience, calendarAudience } from "./sharing";
import { createTrash, type Trash } from "./trash";
import { versionOf } from "./undo-change";
import {
  browserWeekStart,
  type CalendarInfo,
  type CalendarView,
  calendarColour,
  forgetCalendar,
  isReadOnly,
  loadWindow,
  localDate,
  type Occurrence,
  occursIn,
  type Preferences,
  preferencesKey,
  rangeKey,
  readPreferences,
  reconcileOccurrence,
  storedPreferences,
} from "./view";

/** The person's own calendars, and beside them the imported ones, which are only shown. */
async function loadCalendars(account: CalendarAccount) {
  const { calendars, importFolders, added, warnings } = await discoverCalendars(account);
  const imports = await discoverImports(account, importFolders);
  return {
    calendars,
    imported: imports.imported,
    added,
    /** One of the person's own calendars is there but couldn't be read just now. */
    unread: warnings.some(({ error }) => mayStillLoad(error)),
    warnings: [...warnings, ...imports.warnings],
  };
}
type CalendarsState =
  | { status: "loading" }
  | { status: "error"; error: unknown }
  | ({ status: "ready" } & Awaited<ReturnType<typeof loadCalendars>>);
type RangeResult = Awaited<ReturnType<typeof loadRange>> & { acknowledged: EventWrite[] };
type EventsState =
  | { status: "loading" }
  | { status: "error"; error: unknown }
  | ({ status: "ready" } & RangeResult);
interface WaitingChanges {
  waiting: readonly EventWrite[];
  review: ReturnType<typeof createEventOutbox>["review"];
  kept: boolean;
}
interface CalendarContextValue {
  session: PodSession;
  calendars: CalendarsState;
  personal: WaitingChanges;
  /** Other people's calendars on this person's list, opened or not. */
  shared: ReturnType<typeof useSharedCalendars<RangeResult>> &
    WaitingChanges & {
      add: (calendar: Pick<AddedCalendar, "url" | "title" | "owner" | "colour">) => Promise<void>;
      recolour: (row: AddedCalendar, colour: string) => Promise<void>;
      remove: (row: AddedCalendar) => Promise<void>;
    };
  /** The events the person hosts in the Events app, loaded after the calendars. */
  hosted: HostedEvents;
  /** Every calendar whose events are known by address: the person's own, then those shared. */
  known: readonly CalendarInfo[];
  /** The calendars an event may be saved in. */
  writable: readonly CalendarInfo[];
  /** Who else sees each of the person's own calendars; none for one that couldn't be read. */
  audiences: ReadonlyMap<string, CalendarAudience>;
  /** Asked once for each calendar, or again after a change. */
  checkAudience: (
    calendar: Pick<CalendarInfo, "url" | "container">,
    again?: boolean,
  ) => Promise<void>;
  prefs: Preferences;
  setPrefs: (update: (value: Preferences) => Preferences) => void;
  reload: () => void;
  revision: number;
  /** Run a read through the saved copy kept for offline use. */
  track: CalendarReadCache["track"];
  /** Something on screen came from the saved copy because the pod could not be reached. */
  offlineCopy: boolean;
  cache: Map<string, Promise<RangeResult>>;
  writes: EventWrite[];
  syncStatus: string;
  mutate: (write: EventWrite, requireConfirmation?: boolean, exact?: boolean) => Promise<void>;
  compound: ReturnType<typeof createEventOutbox>["compound"];
  withdrawal: ReturnType<typeof createEventOutbox>["withdrawal"];
  trash: Trash;
  written: NonNullable<SeriesMutations["written"]>;
  /** Show a write's result without sending it; the returned function removes the preview. */
  preview: (write: EventWrite) => () => void;
  resolveEventEtag: (
    url: string,
    etag: string | null,
    requireConfirmation?: boolean,
  ) => Promise<string>;
  create: (title: string, colour: string) => Promise<void>;
  /** Change the name and colour of one of the person's own calendars. */
  editCalendar: (calendar: CalendarInfo, title: string, colour: string) => Promise<void>;
  /** Delete one of the person's own calendars, with every event in it. */
  deleteCalendar: (calendar: CalendarInfo) => Promise<void>;
  /** The person's own calendar to save in when they have none yet: made now, and known at once. */
  createFirst: () => Promise<CalendarInfo>;
  /** While the file dialog shows progress, refresh the calendar once, after the last write. */
  importBatch: <T>(target: CalendarInfo, work: () => Promise<T>) => Promise<T>;
  /** Whether the account's Calendar settings are kept in the pod; unknown until it has answered. */
  settingsPlace: SettingsPlace | undefined;
  selected: Occurrence | undefined;
  focusRequest: { current: { view: CalendarView; date: string; slot: number } | undefined };
  /** Where the calendar takes focus once the editor has closed. */
  returnPlace: { current: ReturnPlace | undefined };
  /** An event just saved, until the view has shown it or said where it is. */
  savedEvent: SavedEvent | undefined;
  setSavedEvent: (saved: SavedEvent | undefined) => void;
  openEvent: (event: Occurrence, trigger: HTMLElement, day?: HTMLElement) => void;
  /** Follow the address: open or close an event without changing the address or the focus. */
  showEvent: (event: Occurrence | undefined) => void;
  closeEvent: () => void;
  eventTrigger: RefObject<HTMLElement | null>;
  reconcile: (events: Occurrence[], from: string, to: string, failedCalendars: string[]) => void;
}
/** How long "Saved" stays on screen after the last change reached the pod. */
const SAVED_FOR = 3000;
/** Next's router follows the History API, so Back, reload and shared links keep the open event. */
function writeSelection(occurrence: Occurrence | undefined) {
  const { location, history } = window;
  const next = selectionHref(location.href, occurrence);
  if (next === `${location.pathname}${location.search}${location.hash}`) return;
  // Opening is a step to go Back from; moving on to another event, or closing, is not.
  const opened = new URLSearchParams(location.search).has("event");
  history[occurrence && !opened ? "pushState" : "replaceState"](null, "", next);
}
const NO_CALENDARS: readonly CalendarInfo[] = [];
const NO_ADDED: readonly AddedCalendar[] = [];
const Context = createContext<CalendarContextValue | undefined>(undefined);
function SessionCalendarProvider({
  session,
  children,
}: {
  session: PodSession;
  children: ReactNode;
}) {
  const connection = useConnectionState();
  const latestConnection = useRef(connection);
  latestConnection.current = connection;
  // Settings > Offline governs the saved copy; unknown (null) while the settings load.
  const preferences = useOptionalPreferences();
  const sharedWeekStart = preferences?.ready ? preferences.preferences.weekStart : null;
  const keepOffline = !preferences
    ? true
    : preferences.ready
      ? preferences.preferences.offline
      : null;
  const reader = useMemo(
    () =>
      new CalendarReadCache(session, calendarCacheStorage(session.mode), {
        enabled: null,
        offline: () => deviceOffline(latestConnection.current),
      }),
    [session],
  );
  useEffect(() => {
    if (keepOffline !== null) reader.setEnabled(keepOffline);
  }, [reader, keepOffline]);
  const [offlineCopy, setOfflineCopy] = useState(false);
  const track = useCallback<CalendarReadCache["track"]>(
    (run, group) => reader.track(run, group).finally(() => setOfflineCopy(reader.usedCopy)),
    [reader],
  );
  const [calendars, setCalendars] = useState<CalendarsState>({ status: "loading" });
  const [offline] = useState(() => () => deviceOffline(latestConnection.current));
  const shared = useSharedCalendars<RangeResult>(
    session,
    calendars.status === "ready" ? calendars.added : NO_ADDED,
    { offline, keepOffline, online: connection === "online" },
  );
  const sharedNow = useRef(shared);
  sharedNow.current = shared;
  const { reload: reloadShared } = shared;
  const [prefs, updatePrefs] = useState<Preferences>({ hidden: [], view: "week", weekStart: 1 });
  const [revision, setRevision] = useState(0);
  const cache = useMemo(() => new Map<string, Promise<RangeResult>>(), []);
  const [writes, setWrites] = useState<EventWrite[]>([]);
  const [queuedWrites, setQueuedWrites] = useState<EventWrite[]>([]);
  const [previews, setPreviews] = useState<EventWrite[]>([]);
  const preview = useCallback((write: EventWrite) => {
    setPreviews((current) => [...current, write]);
    return () => setPreviews((current) => current.filter((item) => item !== write));
  }, []);
  const [syncStatus, setSyncStatus] = useState("");
  const [tabOnly, setTabOnly] = useState(false);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(savedTimer.current), []);
  // Nothing is said until there is something to save; "Saved" then stays only for a moment.
  const queues = useRef({
    own: { waiting: 0, offline: false, stopped: false, kept: true },
    shared: { waiting: 0, offline: false, stopped: false, kept: true },
  });
  const reportSaving = useCallback(
    (
      which: "own" | "shared",
      entries: EventWrite[],
      offline: boolean,
      kept = true,
      failed = false,
    ) => {
      clearTimeout(savedTimer.current);
      const waiting = entries.filter((entry) => !entry.stopped).length;
      queues.current[which] = { waiting, offline, stopped: waiting !== entries.length, kept };
      const all = Object.values(queues.current);
      const active = all.filter((queue) => queue.waiting > 0);
      const inMemory = all.some((queue) => (queue.waiting > 0 || queue.stopped) && !queue.kept);
      setTabOnly(inMemory);
      setSyncStatus((current) => {
        if (inMemory) return "Keep this tab open until your changes are saved.";
        if (active.length)
          return active.some((queue) => queue.offline)
            ? "Saved on this device, will sync"
            : "Saving…";
        if (failed || all.some((queue) => queue.stopped)) return "";
        return current && "Saved";
      });
      if (!active.length && !inMemory)
        savedTimer.current = setTimeout(() => setSyncStatus(""), SAVED_FOR);
    },
    [],
  );
  useEffect(() => (tabOnly ? warnBeforeLeaving() : undefined), [tabOnly]);
  const calendarRef = useRef(calendars);
  calendarRef.current = calendars;
  const [selected, setSelected] = useState<Occurrence>();
  // The latest selection, read by reconcile: a range effect committed before a click can run
  // after it, and must reconcile the click's selection, not the one its render saw.
  const selectedRef = useRef<Occurrence | undefined>(undefined);
  const select = useCallback((next: Occurrence | undefined) => {
    selectedRef.current = next;
    setSelected(next);
  }, []);
  const trigger = useRef<HTMLElement>(null);
  const returnDay = useRef<HTMLElement | null>(null);
  const returnPlace = useRef<ReturnPlace | undefined>(undefined);
  const [savedEvent, setSavedEvent] = useState<SavedEvent>();
  const focusRequest = useRef<{ view: CalendarView; date: string; slot: number } | undefined>(
    undefined,
  );
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const importing = useRef(false);
  const [beforeImport, setBeforeImport] = useState<EventWrite[]>();
  const reload = useCallback(() => {
    if (importing.current) return;
    cache.clear();
    setRevision((n) => n + 1);
  }, [cache]);
  useEffect(() => {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(preferencesKey(session.webId));
    } catch {
      /* Private browsing can disable preferences. */
    }
    updatePrefs(readPreferences(raw, browserWeekStart(navigator.languages)));
    // What another tab hides stays hidden when this one next changes something.
    const follow = (event: StorageEvent) => {
      if (event.key !== preferencesKey(session.webId)) return;
      const stored = readPreferences(event.newValue, browserWeekStart(navigator.languages));
      updatePrefs(({ view }) => ({ ...stored, view }));
    };
    addEventListener("storage", follow);
    return () => removeEventListener("storage", follow);
  }, [session.webId]);
  const setPrefs = useCallback(
    (update: (value: Preferences) => Preferences) => {
      updatePrefs((current) => {
        const next = update(current);
        try {
          localStorage.setItem(preferencesKey(session.webId), storedPreferences(next));
        } catch {
          /* In-memory preferences remain usable. */
        }
        return next;
      });
    },
    [session.webId],
  );
  const settingsPlace = useSettingsSync(session, connection, prefs, (settings) => {
    const usual = browserWeekStart(navigator.languages);
    const key = preferencesKey(session.webId);
    // Stored before anything is drawn: the sync goes on from what this device now says.
    const stored = withAccountPart(
      readPreferences(localStorage.getItem(key), usual),
      settings,
      usual,
    );
    localStorage.setItem(key, storedPreferences(stored));
    updatePrefs((current) => withAccountPart(current, settings, usual));
  });
  useEffect(() => {
    return session.subscribe((url) => {
      if (isSettingsDocument(session, url)) return;
      clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(reload, 30);
    });
  }, [session, reload]);
  useEffect(() => () => clearTimeout(refreshTimer.current), []);
  // Back online after showing the saved copy: load everything from the pod again.
  useEffect(() => {
    if (connection !== "online" || !reader.usedCopy) return;
    reader.acknowledge();
    setOfflineCopy(false);
    reload();
  }, [connection, reader, reload]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision explicitly requests rediscovery
  useEffect(() => {
    let live = true;
    track(loadCalendars, "calendars").then(
      (result) => live && setCalendars({ status: "ready", ...result }),
      (error: unknown) =>
        live &&
        setCalendars((current) =>
          current.status === "ready" && unreachable(error) ? current : { status: "error", error },
        ),
    );
    return () => {
      live = false;
    };
  }, [track, revision, connection]);
  // The range being shown has asked for its events by now: effects run from the inside out.
  const hosted = useHostedEvents(session.storageUrl, track, {
    ready: calendars.status === "ready",
    online: connection === "online",
    revision,
    hidden: prefs.hidden.includes(hostedFolder(session.storageUrl)),
    colour: prefs.hostedColour,
    first: () => cache.values(),
  });
  /** The session as writes use it: one that can't reach the pod waits in the outbox. */
  const sending = useMemo<PodSession>(
    () => ({
      ...session,
      fetch: async (input, init) => {
        try {
          if (!navigator.onLine) throw new TypeError("Offline");
          return await session.fetch(input, init);
        } catch (error) {
          if (error instanceof TypeError) throw networkUnavailable();
          throw error;
        }
      },
    }),
    [session],
  );
  const trash = useMemo(
    () =>
      createTrash(sending, {
        notKept: (name) => toast(notKeptLater(name)),
        failed: () => toast.error("Couldn't delete the event. Please try again."),
      }),
    [sending],
  );
  const mutate = useMemo(
    () =>
      eventMutations(
        sending,
        setWrites,
        reload,
        (error, conflict) => {
          if (isNetworkUnavailable(error)) return;
          toast.error(
            Object(error).status === 403
              ? "You don't have access to this calendar."
              : conflict
                ? "This event changed elsewhere. The latest version has been loaded."
                : "Couldn't save the event. Your change was reverted.",
          );
        },
        // An event moved here from someone else's calendar brings its place from there.
        (url) => calendarHolding(sharedNow.current.calendars, url)?.shared?.account,
      ),
    [sending, reload],
  );
  const outbox = useMemo(
    () =>
      createEventOutbox(
        session.webId,
        {
          getItem: (key) => localStorage.getItem(key),
          setItem: (key, value) => localStorage.setItem(key, value),
        },
        async (write, followed) => {
          if (write.kind === "delete") return trash.removing(write, () => mutate(write));
          const etag = await mutate(write);
          if (etag || !followed) return etag;
          // The pod didn't name the version it saved: the next change would be refused without it.
          const { loadEvent } = calendarIO(session.fetch, session.storageUrl);
          return versionOf(loadEvent, write.url, write.data).catch(() => null);
        },
        (entries, offline, kept, failed) => {
          setQueuedWrites(entries);
          reportSaving("own", entries, offline, kept, failed);
        },
        (write) => {
          const current = calendarRef.current;
          if (current.status !== "ready") throw new Error("Calendars are still loading");
          eventDocument(write.url, session.storageUrl, current.calendars);
          if (write.kind !== "delete") validateEvent(write.data);
        },
        {
          ...session,
          warn: (message) => toast.error(message),
          notice: (message) => toast(message),
        },
        {
          key: outboxKey(session.webId),
          ready: () => session.active?.() !== false,
          problem: stoppedBy,
        },
      ),
    [session, mutate, trash, reportSaving],
  );
  const [sharedWrites, setSharedWrites] = useState<EventWrite[]>([]);
  const [sharedQueue, setSharedQueue] = useState<EventWrite[]>([]);
  const sharedOutbox = useMemo(() => {
    return createSharedOutbox(
      session,
      () => sharedNow.current,
      setSharedWrites,
      () => {
        if (!importing.current) reloadShared();
      },
      (entries, offline, kept, failed) => {
        setSharedQueue(entries);
        reportSaving(
          "shared",
          entries,
          offline ||
            entries.some(
              (entry) => !entry.stopped && !calendarHolding(sharedNow.current.calendars, entry.url),
            ),
          kept,
          failed,
        );
      },
    );
  }, [session, reloadShared, reportSaving]);
  /** Each write goes to the outbox of the calendar that holds it. */
  const writer = useMemo(() => {
    const isShared = (url: string) =>
      calendarHolding(sharedNow.current.calendars, url) !== undefined;
    const box = (url: string) => (isShared(url) ? sharedOutbox : outbox);
    const compound = outbox.compound as NonNullable<typeof outbox.compound>;
    return {
      mutate: (write: EventWrite, requireConfirmation?: boolean, exact?: boolean) =>
        box(write.url).save(write, requireConfirmation, exact),
      resolve: async (url: string, etag: string | null, requireConfirmation = true) => {
        try {
          return await box(url).resolve(url, etag, requireConfirmation);
        } catch (error) {
          if (etag !== null) throw error;
          // Some pods don't name the version they saved: ask for it.
          const { fetch, storageUrl } =
            calendarHolding(sharedNow.current.calendars, url)?.shared?.account ?? session;
          const saved = await calendarIO(fetch, storageUrl)
            .loadEvent(url)
            .catch(() => null);
          if (!saved?.etag) throw error;
          return saved.etag;
        }
      },
      withdrawal: (url: string) => box(url).withdrawal(url),
      written: (url: string, data: CalendarEvent) => box(url).written(data),
      // The journal recovers a change after a crash, within the person's own storage only.
      compound: async (...args: Parameters<typeof compound>) =>
        isShared(args[0].url) || isShared(args[1].url) ? false : compound(...args),
    };
  }, [session, outbox, sharedOutbox]);
  const ready = calendars.status === "ready";
  useEffect(() => {
    sharedOutbox.restore();
  }, [sharedOutbox]);
  // Wait for the list, then for each calendar's access check. The other pod may have
  // withdrawn access while we were away, even if this page is still open.
  const opened = ready
    ? JSON.stringify(
        shared.rows.map((row) => [
          row.url,
          row.calendar?.shared?.canEdit,
          readyToReview(session, row),
        ]),
      )
    : undefined;
  useEffect(() => {
    if (opened !== undefined && connection === "online") void sharedOutbox.flush();
  }, [sharedOutbox, connection, opened]);
  useEffect(() => {
    if (!ready) return;
    outbox.restore();
    const retry = () => {
      void outbox.flush();
    };
    if (connection === "online") retry();
    addEventListener("online", retry);
    const unsubscribe = session.subscribe(retry);
    const sync = (event: StorageEvent) => {
      if (event.key?.startsWith(intentsKey(session.webId, session.storageUrl))) retry();
    };
    addEventListener("storage", sync);
    return () => {
      unsubscribe();
      removeEventListener("online", retry);
      removeEventListener("storage", sync);
    };
  }, [outbox, ready, connection, session]);
  const create = useCallback(
    async (title: string, colour: string) => {
      try {
        await createCalendar(session, title, colour);
        reload();
      } catch (error) {
        // A privacy refusal names its real reason; another name would not help.
        throw error instanceof CalendarPrivacyError
          ? error
          : new Error("Couldn't create this calendar. Try another name or retry.");
      }
    },
    [session, reload],
  );
  const waiting = useRef(writes);
  waiting.current = [...writes, ...queuedWrites];
  const editCalendar = useCallback(
    async (calendar: CalendarInfo, title: string, colour: string) => {
      try {
        await updateCalendar(session, calendar, { title, colour });
      } catch {
        throw new Error("Couldn't save the calendar. Check your connection and try again.");
      } finally {
        reload();
      }
    },
    [session, reload],
  );
  const removeCalendar = useCallback(
    async (calendar: CalendarInfo) => {
      if (
        waiting.current.some(
          ({ url, confirmation }) => !confirmation && url.startsWith(calendar.container),
        )
      )
        throw new Error("Changes to this calendar are still being saved. Try again in a moment.");
      try {
        await deleteCalendar(session, calendar);
      } catch (error) {
        throw error instanceof CalendarNotEmptyError
          ? error
          : new Error("Couldn't delete the calendar. Check your connection and try again.");
      } finally {
        reload();
      }
      setPrefs((current) => forgetCalendar(current, calendar.url));
    },
    [session, reload, setPrefs],
  );
  const first = useRef<Promise<CalendarInfo>>(undefined);
  const createFirst = useCallback(() => {
    const make = async (): Promise<CalendarInfo> => {
      const current = calendarRef.current;
      if (current.status !== "ready")
        throw new Error("Your calendars are still loading. Try again.");
      const [own] = current.calendars;
      if (own) return own;
      // It may be the very calendar that couldn't be read: a second one would hide the first.
      if (current.unread) throw new Error(`${NOT_LOADED} Try again before saving.`);
      if (!navigator.onLine) throw new Error("You're offline. Reconnect to save your first event.");
      let url: string;
      try {
        url = await createCalendar(session, FIRST_CALENDAR.title, FIRST_CALENDAR.colour, {
          // A broken one may have the usual address.
          exclusive: current.warnings.some(({ error }) => !isGone(error)),
        });
      } catch (error) {
        // Another device may have made it meanwhile: the next attempt then finds it.
        reload();
        if (Object(error).status === 403)
          throw new Error("You don't have access to create a calendar here.");
        throw error instanceof CalendarPrivacyError
          ? error
          : new Error("Couldn't make a calendar for your event. Please try again.");
      }
      const made: CalendarInfo = {
        url,
        title: FIRST_CALENDAR.title,
        colour: calendarColour(url, FIRST_CALENDAR.colour),
        etag: null,
        container: eventContainer(url),
      };
      // The event is saved next, before the list has been read again.
      const latest = calendarRef.current;
      if (latest.status === "ready" && !latest.calendars.some((known) => known.url === url)) {
        const next = { ...latest, calendars: [...latest.calendars, made] };
        calendarRef.current = next;
        setCalendars(next);
      }
      return made;
    };
    // A second press of Save waits for the same calendar.
    first.current ??= make().finally(() => {
      first.current = undefined;
    });
    return first.current;
  }, [session, reload]);
  const sharedActions = useMemo(
    () => ({
      add: async (calendar: Parameters<typeof addCalendar>[1]) => {
        await addCalendar(session, calendar);
        reload();
      },
      recolour: async (row: AddedCalendar, colour: string) => {
        await updateAdded(session, row, { colour });
        reload();
      },
      remove: async (row: AddedCalendar) => {
        await removeAdded(session, row);
        // Added again later, it starts afresh.
        setPrefs((current) => forgetCalendar(current, row.url));
        reload();
      },
    }),
    [session, reload, setPrefs],
  );
  const [audiences, setAudiences] = useState<ReadonlyMap<string, CalendarAudience>>(new Map());
  const asked = useRef(new Set<string>());
  const checkAudience = useCallback(
    async (calendar: Pick<CalendarInfo, "url" | "container">, again = false) => {
      if (asked.current.has(calendar.url) && !again) return;
      asked.current.add(calendar.url);
      const audience = await calendarAudience(session, calendar);
      // Not known now, it is asked for the next time someone wants to know.
      if (!audience) asked.current.delete(calendar.url);
      setAudiences((current) => {
        const next = new Map(current);
        if (audience) next.set(calendar.url, audience);
        else next.delete(calendar.url);
        return next;
      });
    },
    [session],
  );
  const own = calendars.status === "ready" ? calendars.calendars : NO_CALENDARS;
  const known = useMemo(() => [...own, ...shared.calendars], [own, shared.calendars]);
  const writable = useMemo(() => known.filter((calendar) => !isReadOnly(calendar)), [known]);
  const openEvent = useCallback(
    (event: Occurrence, element: HTMLElement, day?: HTMLElement) => {
      trigger.current = element;
      returnDay.current = day ?? element.closest<HTMLElement>("[data-day]");
      select(event);
      writeSelection(event);
    },
    [select],
  );
  useEffect(() => {
    if (!selected || !prefs.hidden.includes(selected.calendar.url)) return;
    select(undefined);
    writeSelection(undefined);
  }, [selected, prefs.hidden, select]);
  const closeEvent = useCallback(() => {
    const closed = selectedRef.current;
    select(undefined);
    writeSelection(undefined);
    // Closed already, as when its deletion took it away first: focus isn't pulled back again.
    if (!closed) return;
    requestAnimationFrame(() => {
      const day = returnDay.current;
      const fallback = day?.isConnected
        ? (day.querySelector<HTMLElement>(".cal-more") ?? day)
        : (findReturnPlace(document, placeOf(closed.data)) ??
          document.getElementById("main-content"));
      const target = trigger.current?.isConnected ? trigger.current : fallback;
      trigger.current = target;
      target?.focus();
    });
  }, [select]);
  const reconcile = useCallback(
    (events: Occurrence[], from: string, to: string, failedCalendars: string[]) => {
      const current = selectedRef.current;
      const next = reconcileOccurrence(current, events, from, to, failedCalendars);
      if (current && !next) closeEvent();
      else select(next);
    },
    [closeEvent, select],
  );
  // Previews go first so real writes for the same event take precedence once they exist. An event
  // that is being taken away stays hidden, whatever was saved to it before.
  const visibleWrites = useMemo(() => {
    const going = previews.filter(({ kind }) => kind === "delete");
    const shown = previews.filter(({ kind }) => kind !== "delete");
    return [
      ...shown,
      ...writes,
      ...queuedWrites.filter((entry) => !entry.stopped),
      ...sharedWrites,
      ...sharedQueue.filter((entry) => !entry.stopped),
      ...going,
    ];
  }, [previews, writes, queuedWrites, sharedWrites, sharedQueue]);
  return (
    <Context
      value={{
        session,
        calendars,
        personal: { waiting: queuedWrites, review: outbox.review, kept: queues.current.own.kept },
        shared: {
          ...shared,
          ...sharedActions,
          waiting: sharedQueue,
          review: sharedOutbox.review,
          kept: queues.current.shared.kept,
        },
        hosted,
        known,
        writable,
        audiences,
        checkAudience,
        prefs: sharedWeekStart == null ? prefs : { ...prefs, weekStart: sharedWeekStart },
        setPrefs,
        reload,
        revision,
        track,
        offlineCopy,
        cache,
        writes: beforeImport ?? visibleWrites,
        importBatch: async (target, work) => {
          importing.current = true;
          setBeforeImport(visibleWrites);
          try {
            return await work();
          } finally {
            importing.current = false;
            setBeforeImport(undefined);
            clearTimeout(refreshTimer.current);
            reload();
            if (target.shared) reloadShared();
          }
        },
        syncStatus,
        mutate: writer.mutate,
        compound: writer.compound,
        withdrawal: writer.withdrawal,
        trash,
        written: writer.written,
        preview,
        resolveEventEtag: writer.resolve,
        create,
        editCalendar,
        deleteCalendar: removeCalendar,
        createFirst,
        settingsPlace,
        selected,
        focusRequest,
        returnPlace,
        savedEvent,
        setSavedEvent,
        openEvent,
        showEvent: select,
        closeEvent,
        eventTrigger: trigger,
        reconcile,
      }}
    >
      {children}
    </Context>
  );
}
/** On a refresh, a calendar the pod couldn't serve keeps its loaded events instead of emptying. */
function keepUnreachable(previous: RangeResult, next: RangeResult): RangeResult {
  const failed = new Set(
    next.warnings
      .filter(
        (warning) =>
          unreachable(warning.error) &&
          !previous.warnings.some((old) => old.calendarUrl === warning.calendarUrl),
      )
      .map((warning) => warning.calendarUrl),
  );
  if (!failed.size) return next;
  return {
    ...next,
    events: [
      ...next.events,
      ...previous.events.filter((event) => failed.has(event.calendar.url)),
    ].sort(compareOccurrences),
    warnings: next.warnings.filter((warning) => !failed.has(warning.calendarUrl)),
  };
}

export function CalendarProvider({ children }: { children: ReactNode }) {
  const state = usePodSessionState();
  if (state.status === "signed-out") return <p role="status">Sign in to open your Calendar</p>;
  if (state.status === "loading") return <LoadingSkeleton preset="grid" label="Opening Calendar" />;
  if (state.status === "error")
    return (
      <ErrorState
        error="unreachable"
        actions={{ retry: () => location.reload() }}
        headingLevel={2}
      />
    );
  return (
    <SessionCalendarProvider
      key={JSON.stringify([state.session.webId, state.session.storageUrl])}
      session={state.session}
    >
      {children}
    </SessionCalendarProvider>
  );
}
export function useCalendarState(): CalendarContextValue {
  useDateRefresh();
  const value = useContext(Context);
  if (!value) throw new Error("Calendar hooks require CalendarProvider");
  return value;
}
/** Who else sees one of the person's own calendars, looked up once something shows it. */
export function useAudience(calendar: CalendarInfo | undefined): CalendarAudience | undefined {
  const { audiences, checkAudience } = useCalendarState();
  const { url, container } = calendar && !calendar.shared && !calendar.imported ? calendar : {};
  useEffect(() => {
    if (url && container) void checkAudience({ url, container });
  }, [url, container, checkAudience]);
  return url ? audiences.get(url) : undefined;
}
export function useCalendars() {
  const { calendars, reload } = useCalendarState();
  return { ...calendars, reload };
}
interface SharedRange {
  events: Occurrence[];
  acknowledged: EventWrite[];
  /** Calendars whose events are on their way, or did not come. */
  incomplete: string[];
}
/** The events of other people's calendars in a range, each calendar loaded on its own. */
function useSharedRange(from: string, to: string, zone: string): SharedRange {
  const { session, shared, prefs, writes } = useCalendarState();
  const { cache, noteEvents, reader, revision, rows } = shared;
  const latestWrites = useRef(writes);
  latestWrites.current = writes;
  const wanted = rows.flatMap(({ calendar }) => {
    if (!calendar || prefs.hidden.includes(calendar.url)) return [];
    const identity = [JSON.stringify([calendar.url, calendar.etag, calendar.title])];
    const loaded = loadWindow(cache.keys(), session.webId, identity, from, to);
    return [{ calendar, loaded, key: rangeKey(session.webId, identity, loaded.from, loaded.to) }];
  });
  const keys = JSON.stringify(wanted.map(({ key }) => key));
  const [results, setResults] = useState<ReadonlyMap<string, RangeResult>>(new Map());
  // biome-ignore lint/correctness/useExhaustiveDependencies: keys name the calendars and their ranges, revision asks for them again
  useEffect(() => {
    let live = true;
    for (const { calendar, loaded, key } of wanted) {
      let request = cache.get(key);
      if (!request) {
        const acknowledged = latestWrites.current.filter(
          (write) => write.confirmation && write.url.startsWith(calendar.container),
        );
        request = reader
          .track(
            () =>
              loadRange(session, [calendar], localDate(loaded.from), localDate(loaded.to), zone),
            `${calendar.url} events`,
          )
          .then((result) => {
            const failed = result.warnings.some(({ whole }) => whole);
            noteEvents(
              calendar.url,
              failed ? "failed" : result.warnings.length ? "partial" : undefined,
            );
            return { ...result, acknowledged: failed ? [] : acknowledged };
          });
        cache.set(key, request);
      }
      void request.then((result) => {
        if (!live) return;
        setResults((current) => {
          const before = current.get(key);
          const kept = [...current].filter(([other]) => keys.includes(JSON.stringify(other)));
          return new Map(kept).set(key, before ? keepUnreachable(before, result) : result);
        });
      });
    }
    return () => {
      live = false;
    };
  }, [session, keys, revision, cache, zone]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: wanted follows from rows, the hidden calendars and keys
  return useMemo(() => {
    const events: Occurrence[] = [];
    const acknowledged: EventWrite[] = [];
    const incomplete = rows.filter(({ calendar }) => !calendar).map(({ url }) => url);
    for (const { calendar, key } of wanted) {
      const result = results.get(key);
      if (!result || result.warnings.some(({ whole }) => whole)) incomplete.push(calendar.url);
      // The calendar as it is now: its colour and what may be changed can differ from then.
      for (const event of result?.events ?? []) events.push({ ...event, calendar });
      acknowledged.push(...(result?.acknowledged ?? []));
    }
    return { events, acknowledged, incomplete };
  }, [results, rows, keys, prefs.hidden]);
}
export function useEventsInRange(
  from: string,
  to: string,
  reconcileSelection = true,
): EventsState & { reload: () => void } {
  const {
    session,
    track,
    calendars,
    shared,
    hosted,
    prefs,
    cache,
    revision,
    writes,
    reload,
    reconcile,
  } = useCalendarState();
  const latestWrites = useRef(writes);
  latestWrites.current = writes;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const beside = useSharedRange(from, to, zone);
  const visible =
    calendars.status === "ready"
      ? [...calendars.calendars, ...calendars.imported].filter((c) => !prefs.hidden.includes(c.url))
      : [];
  // Load the month-aligned window around the range (two months each side) and filter it here.
  const identities = visible.map((c) => JSON.stringify([c.url, c.etag, c.title, c.colour]));
  const loaded = loadWindow(cache.keys(), session.webId, identities, from, to);
  const key = rangeKey(session.webId, identities, loaded.from, loaded.to);
  const [snapshot, setSnapshot] = useState<{ key: string; state: EventsState }>({
    key: "",
    state: { status: "loading" },
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: key encodes the visible calendars, revision invalidates all ranges
  useEffect(() => {
    if (calendars.status !== "ready") return;
    let live = true;
    let request = cache.get(key);
    if (!request) {
      const acknowledged = latestWrites.current.filter(
        (write) => write.confirmation && !calendarHolding(shared.calendars, write.url),
      );
      request = track(
        (account) =>
          loadRange(account, visible, localDate(loaded.from), localDate(loaded.to), zone),
        "window",
      ).then((result) => ({
        ...result,
        acknowledged: acknowledged.filter(
          (write) =>
            !result.warnings.some((warning) =>
              write.url.startsWith(eventContainer(warning.calendarUrl)),
            ),
        ),
      }));
      cache.set(key, request);
    }
    request.then(
      (result) =>
        live &&
        setSnapshot((current) => ({
          key,
          state: {
            status: "ready",
            ...(current.key === key && current.state.status === "ready"
              ? keepUnreachable(current.state, result)
              : result),
          },
        })),
      (error: unknown) => {
        cache.delete(key);
        if (live) setSnapshot({ key, state: { status: "error", error } });
      },
    );
    return () => {
      live = false;
    };
  }, [session, key, revision, calendars.status, cache, zone]);
  // After a reload another window of the same calendars may be the one to load. What is on screen
  // stays until it has: a moment of "loading" would take the grid away, and the focus in it.
  const held = loadWindow(snapshot.key ? [snapshot.key] : [], session.webId, identities, from, to);
  const holds = snapshot.key === rangeKey(session.webId, identities, held.from, held.to);
  // biome-ignore lint/correctness/useExhaustiveDependencies: key includes visible calendar metadata
  const state: EventsState = useMemo(() => {
    if (calendars.status === "error") return calendars;
    if (calendars.status !== "ready" || !holds) return { status: "loading" };
    const state = snapshot.state;
    if (state.status !== "ready") return state;
    const shown = [
      ...visible,
      ...shared.calendars.filter((calendar) => !prefs.hidden.includes(calendar.url)),
    ];
    let events = [...state.events, ...beside.events].filter((event) =>
      occursIn(event.data, from, to),
    );
    for (const write of writes) {
      if (state.acknowledged.includes(write) || beside.acknowledged.includes(write)) continue;
      const knownCalendar = events.find((e) => e.url === write.url)?.calendar;
      events = events.filter((e) => e.url !== write.url);
      if (write.kind === "delete") continue;
      const calendar = write.data.inCalendar
        ? shown.find((c) => `${c.url}#it` === write.data.inCalendar)
        : (shown.find((c) => c.url === knownCalendar?.url) ??
          shown.find((c) => podScopedUrl(c.container, write.url, { allowRoot: false })));
      if (calendar)
        for (const data of expandEvent(write.data, localDate(from), localDate(to), zone))
          events.push({
            url: write.url,
            etag: write.confirmation
              ? write.confirmation.etag
              : write.kind === "update"
                ? write.etag
                : null,
            id: JSON.stringify([write.url, data.start]),
            data,
            calendar,
          });
    }
    if (hosted.calendar && !prefs.hidden.includes(hosted.calendar.url)) {
      const waiting = writes.filter((write) => !state.acknowledged.includes(write));
      events.push(...hostedInRange(hosted, state.events, waiting, from, to));
    }
    events = [...events].sort((a, b) => +new Date(a.data.start) - +new Date(b.data.start));
    return { ...state, events, warnings: [...calendars.warnings, ...state.warnings] };
  }, [snapshot, key, holds, writes, calendars, beside, hosted, prefs.hidden, from, to, zone]);
  useEffect(() => {
    if (reconcileSelection && state.status === "ready")
      reconcile(state.events, from, to, [
        ...state.warnings.map((warning) => warning.calendarUrl),
        ...beside.incomplete,
        ...(hosted.status === "ready" && !hosted.problem ? [] : [hostedFolder(session.storageUrl)]),
      ]);
  }, [state, beside, hosted, session, from, to, reconcile, reconcileSelection]);
  return { ...state, reload };
}
export function useEventMutations() {
  const { mutate, compound, withdrawal, written, preview, resolveEventEtag } = useCalendarState();
  return useMemo(
    () => ({
      resolve: resolveEventEtag,
      compound,
      withdrawal,
      written,
      preview,
      create: (url: string, data: CalendarEvent, requireConfirmation?: boolean) =>
        mutate({ kind: "create", url, data }, requireConfirmation),
      update: (
        url: string,
        data: CalendarEvent,
        etag: string,
        requireConfirmation?: boolean,
        exact?: boolean,
      ) => mutate({ kind: "update", url, data, etag }, requireConfirmation, exact),
      delete: (
        url: string,
        etag: string,
        requireConfirmation?: boolean,
        exact?: boolean,
        keep?: string,
      ) =>
        mutate(
          { kind: "delete", url, etag, ...(keep ? { keep } : {}) },
          requireConfirmation,
          exact,
        ),
    }),
    [mutate, compound, withdrawal, written, preview, resolveEventEtag],
  );
}
export type { CalendarInfo, CalendarView };
