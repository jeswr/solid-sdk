// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { TripSnapshot, TripsStore } from "@jeswr/solid-trips";
import { toast } from "@jeswr/suite-ui";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { askWhileSaving } from "@/lib/ask-while-saving";
import type { PodSession } from "@/lib/session/pod-session";
import { watchLive } from "@/lib/session/watch-live";
import { useDateRefresh } from "@/lib/use-date-format";
import { appQueueItems, reportAppQueue, subscribeAppQueues } from "@/shell/lib/app-queues";
import { reportUnsaved } from "@/shell/lib/unsaved";
import { useOptionalPreferences } from "@/shell/settings/preferences";
import { useConnectionState } from "@/shell/sync/connection-state";
import { useNeedsConnection } from "@/shell/sync/requires-online";
import {
  addressed,
  type KeptChanges,
  keptChanges,
  type Operation,
  offlineStore,
  over,
  queued,
  type Records,
  replay,
} from "../lib/data/offline-changes";
import { tripChangesKey } from "../lib/data/offline-key";
import { openTrips } from "../lib/data/open";
import {
  forgetTrips,
  keepTrips,
  recallTrips,
  type SeenReaders,
  savedTripsKey,
  seenReaders,
  unreachable,
} from "../lib/data/saved";
import { namedTickets, spareTickets, ticketCopies, ticketUploads } from "../lib/data/tickets";
import { tripAccess } from "../lib/sharing";
import { tellReplayed } from "./replay-notices";
import type { SharedTripState } from "./shared-trip-state";
import { createTripTickets, type TripTickets } from "./trip-tickets";
import { createTripsState, type TripsState } from "./trips-state";

type Ready = {
  state: TripsState;
  store: TripsStore;
  /** Only the owner can attach or open tickets. */
  tickets?: TripTickets;
  /** The changes the owner can copy from a trip or booking that has since gone. */
  missing?: { edits: Operation[]; discard: () => void } | undefined;
  session: PodSession;
  /** When the trips shown were read, if they are the copy on this device. */
  savedAt?: number | undefined;
  /** Opens the pod again. */
  retry: () => void;
};
/** Watching each trip is one more connection or request every few seconds. */
const MOST_WATCHED = 5;
const device = () => window.localStorage;
const Context = createContext<Ready | null>(null);
type Opened = Omit<Ready, "tickets">;
export function TripsProvider({
  session,
  children,
  fallback,
}: {
  session: PodSession;
  children: ReactNode;
  fallback: (error: boolean, retry: () => void) => ReactNode;
}) {
  const [ready, setReady] = useState<Opened>();
  const [failed, setFailed] = useState(false);
  const [unsent, setUnsent] = useState(false);
  const [missing, setMissing] = useState<Operation[]>([]);
  const [attempt, setAttempt] = useState(0);
  const retry = useRef(() => setAttempt((n) => n + 1)).current;
  const preferences = useOptionalPreferences();
  // Settings > Offline; undefined while the settings load.
  const keep = !preferences
    ? true
    : preferences.ready
      ? preferences.preferences.offline
      : undefined;
  const key = savedTripsKey(session.webId, session.storageUrl);
  // The demo's pod is on this device already.
  const copyable = session.mode !== "demo";
  const connection = useConnectionState();
  const shown = useRef(ready);
  shown.current = ready;
  /** Whether changes made with no connection are kept here: not with Settings > Offline off. */
  const keeps = useRef(false);
  keeps.current = copyable && keep === true;
  const changes = useMemo(
    () => keptChanges(device, tripChangesKey(session.webId, session.storageUrl)),
    [session],
  );
  const uploads = useMemo(
    () => (copyable ? ticketUploads(session.webId, session.storageUrl) : undefined),
    [copyable, session],
  );
  useEffect(() => {
    if (!uploads) return;
    void uploads
      .tidy(() => namedTickets(changes.read()?.now ?? { reservations: [] }))
      .catch(() => {});
    return () => uploads.close();
  }, [uploads, changes]);
  const report = useCallback(() => {
    if (copyable) reportAppQueue("trips", queued(changes.read()));
  }, [changes, copyable]);
  useEffect(() => {
    report();
    return () => void reportAppQueue("trips", []);
  }, [report]);
  /** Shows trips from this device and takes changes to them. */
  const showKept = useCallback(
    (records: Records, savedAt: number, readers?: SeenReaders) => {
      const store = offlineStore(session.storageUrl, records, (before, after) => {
        const kept = keeps.current && changes.add(before, after, Date.now(), readers);
        report();
        return kept;
      });
      const state = createTripsState(store, records, (message) => toast.error(message));
      setReady({ state, store, session, savedAt, retry });
    },
    [session, changes, report, retry],
  );
  useEffect(() => {
    const now = shown.current;
    if (!now || now.session !== session) return;
    if (connection === "online") {
      if (now.savedAt !== undefined) retry();
    } else if (connection === "offline" && now.savedAt === undefined && keep && copyable) {
      const { state } = now;
      const move = () => {
        const { trips, reservations, saving } = state.getSnapshot();
        // What is still on its way fails by itself, and is then kept with the rest.
        if (saving) return;
        stop();
        state.dispose();
        showKept(
          over(changes.read(), { trips, reservations }),
          Date.now(),
          seenReaders({ trips, reservations }, now.store),
        );
      };
      const stop = state.subscribe(move);
      move();
      return stop;
    }
  }, [connection, retry, session, keep, copyable, changes, showKept]);
  useEffect(() => {
    if (!copyable || keep === undefined) return;
    if (!keep) {
      void ticketCopies(session.webId, session.storageUrl)
        .forget()
        .catch(() => {});
      return forgetTrips(device, key);
    }
    if (!ready || ready.savedAt !== undefined || ready.session !== session) return;
    const { state } = ready;
    let last: Pick<TripSnapshot, "trips" | "reservations"> | undefined;
    const save = () => {
      const { saving, trips, reservations, ...rest } = state.getSnapshot();
      // While something is on its way, the pod doesn't hold what is on screen.
      if (saving || (last?.trips === trips && last.reservations === reservations)) return;
      last = { trips, reservations };
      keepTrips(
        device,
        key,
        { ...rest, trips, reservations },
        Date.now(),
        seenReaders({ trips, reservations }, ready.store),
      );
    };
    save();
    return state.subscribe(save);
  }, [ready, session, copyable, keep, key]);
  // A failed request can be the only indication of an outage. Browsers need not send an
  // offline event for it. Try again here when connectivity returns or this tab is revisited.
  useEffect(() => {
    if (!ready || (ready.savedAt === undefined && !unsent) || connection !== "online") return;
    const back = () => {
      if (!ready.state.getSnapshot().saving) retry();
    };
    const timer = window.setTimeout(back, Math.min(120_000, 30_000 * (attempt + 1)));
    window.addEventListener("online", back);
    window.addEventListener("focus", back);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("online", back);
      window.removeEventListener("focus", back);
    };
  }, [ready, connection, retry, attempt, unsent]);
  // A background retry must keep any form open with the words the person is typing.
  useEffect(() => () => ready?.state.dispose(), [ready]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly retries opening this session.
  useEffect(() => {
    let active = true;
    let state: TripsState | undefined;
    const stop = new AbortController();
    // A copy on screen stays there until the pod has answered.
    setReady((now) => (now?.session === session ? now : undefined));
    setUnsent(false);
    setFailed(false);
    const open = async () => {
      if (!active) return;
      await openTrips(session).then(
        async ({ store, snapshot }) => {
          if (!active) return;
          const waiting = copyable ? changes.read() : undefined;
          state = createTripsState(
            store,
            snapshot,
            (message) => toast.error(message),
            askWhileSaving(),
            (unsaved) => reportUnsaved(session, unsaved),
            tripAccess(session),
            {
              seen: waiting?.base,
              prepareTickets:
                uploads &&
                ((input) =>
                  uploads.prepare(
                    input,
                    store,
                    spareTickets(device, session.webId, session.storageUrl),
                  )),
              keepUnsent: (confirmed, now) => {
                if (!keeps.current) return false;
                const after = addressed(now, session.storageUrl);
                const readers = seenReaders(confirmed, store);
                if (!changes.add(confirmed, after, Date.now(), readers)) return false;
                report();
                stop.abort();
                state?.dispose();
                showKept(over(changes.read(), confirmed), Date.now(), readers);
                return true;
              },
            },
          );
          setReady({ state, store, session, retry });
          if (waiting) {
            const live = state;
            const stopReporting = live.subscribe(report);
            try {
              const result = await replay(changes, live, stop.signal, {
                readers: (id) => store.readers(id),
                retainMissing: true,
              });
              if (active) {
                setUnsent(result.failed.length > 0);
                setMissing(result.gone);
                tellReplayed(result, changes, live, stop.signal, report, retry);
              }
            } finally {
              stopReporting();
              // An abort stops new requests. The current save may still reach the pod.
              await live.finished();
              if (active) report();
            }
          }
        },
        (cause) => {
          if (!active) return;
          const saved = copyable && unreachable(cause) ? recallTrips(device, key) : undefined;
          if (!saved) {
            setReady(undefined);
            return setFailed(true);
          }
          // One that is shown already has the changes made since.
          if (shown.current?.savedAt !== undefined && shown.current.session === session) return;
          showKept(over(changes.read(), saved.snapshot), saved.at, saved.readers);
        },
      );
    };
    // Take the lock before reading, so even a reopen in another tab sees the previous write.
    const load = copyable && changes.read() ? inOrder(key, open) : open();
    void load.catch(() => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
      stop.abort();
      if (state !== shown.current?.state) state?.dispose();
    };
  }, [session, attempt, copyable, key, retry, changes, showKept, report, uploads]);
  const following = useMemo(() => {
    if (!ready) return undefined;
    const { webId, storageUrl } = ready.session;
    const saved = ready.savedAt !== undefined;
    const copies = copyable && keep !== false ? ticketCopies(webId, storageUrl) : undefined;
    return {
      copies,
      ...createTripTickets({
        store: ready.store,
        copies,
        uploads,
        offline: saved,
        // Until the settings are known, copies are only read.
        keep: keep === true,
        spare: copyable && !saved ? spareTickets(device, webId, storageUrl) : undefined,
      }),
    };
  }, [ready, copyable, keep, uploads]);
  useEffect(() => {
    if (!following || !ready) return;
    // The copies are all there is while the pod can't be reached.
    if (ready.savedAt !== undefined) return () => following.copies?.close();
    const follow = () => {
      const now = ready.state.getSnapshot();
      if (!now.saving && !now.incomplete && !now.outdated) following.follow(now);
    };
    follow();
    // A file might be uploaded while the booking that names it is still waiting.
    if (!changes.read()) void following.tidy();
    const stop = ready.state.subscribe(follow);
    return () => {
      stop();
      following.copies?.close();
    };
  }, [following, ready, changes]);
  // A trip that others may edit changes without this page doing it.
  const watched = useRef("");
  const editable = useCallback(
    () =>
      ready && ready.savedAt === undefined && ready.session === session
        ? ready.state
            .getSnapshot()
            .trips.filter(({ id }) => ready.store.readers(id)?.editors.length)
            .map(({ id }) => id.split("#")[0] as string)
            .sort()
        : [],
    [ready, session],
  );
  useEffect(() => {
    if (!ready || ready.session !== session || ready.savedAt !== undefined) return;
    let stops: (() => void)[] = [];
    const { state } = ready;
    const follow = () => {
      const topics = editable().slice(0, MOST_WATCHED);
      if (watched.current === topics.join(" ")) return;
      watched.current = topics.join(" ");
      for (const stop of stops) stop();
      stops = topics.map((topic) => watchLive(session, topic, () => void state.refresh()));
    };
    follow();
    const leave = state.subscribe(follow);
    return () => {
      leave();
      watched.current = "";
      for (const stop of stops) stop();
    };
  }, [ready, session, editable]);
  const value = useMemo(
    () =>
      ready &&
      following && {
        ...ready,
        tickets: following.tickets,
        missing: missing.length
          ? {
              edits: missing,
              discard: () => {
                for (const op of missing) changes.settle(op);
                setMissing([]);
                report();
              },
            }
          : undefined,
      },
    [ready, following, missing, changes, report],
  );
  return value?.session === session ? (
    <Context value={value}>{children}</Context>
  ) : (
    fallback(failed, retry)
  );
}
/** One writer per account, including browsers without Web Locks in the same tab. */
const turns = new Map<string, Promise<void>>();
async function inOrder(key: string, open: () => Promise<void>) {
  const turn = (turns.get(key) ?? Promise.resolve()).then(() => {
    const { locks } = navigator;
    return locks ? locks.request(`suite-trips-changes:${key}`, open) : open();
  });
  turns.set(
    key,
    turn.catch(() => {}),
  );
  const current = turns.get(key);
  try {
    await turn;
  } finally {
    if (turns.get(key) === current) turns.delete(key);
  }
}
/** Lets the forms and lists of Trips change a trip that is in someone else's pod. */
export function SharedTripProvider({
  state,
  session,
  children,
}: {
  state: SharedTripState;
  session: PodSession;
  children: ReactNode;
}) {
  const value = useMemo(
    () => ({
      // The forms ask for these alone.
      state: state as unknown as TripsState,
      store: { readers: () => undefined, owns: () => false } as unknown as TripsStore,
      session,
      retry: () => void state.refresh(),
    }),
    [state, session],
  );
  return <Context value={value}>{children}</Context>;
}
export function useTrips() {
  useDateRefresh();
  const context = useContext(Context);
  if (!context) throw new Error("Trips provider is required");
  const snapshot = useSyncExternalStore(
    context.state.subscribe,
    context.state.getSnapshot,
    context.state.getSnapshot,
  );
  return { ...context, ...snapshot };
}
/** Whether trips can only be read just now, and why. */
export function useReadOnly(): { disabled: boolean; reason: string } {
  const { savedAt } = useTrips();
  const connection = useNeedsConnection();
  const preferences = useOptionalPreferences();
  const kept = !preferences || (preferences.ready && preferences.preferences.offline);
  // Shown from this device, they take changes that are saved to the pod later.
  if (savedAt !== undefined) return { ...connection, disabled: !kept };
  return connection;
}
/** Whether changes made here are still to go to the pod. */
export function useWaiting(): boolean {
  const items = useSyncExternalStore(subscribeAppQueues, appQueueItems, appQueueItems);
  return items.some(({ where }) => where === "Trips");
}
/** Whether what needs the pod itself can't be done now: sharing, Mail, and reading a link. */
export function usePodAway(): { disabled: boolean; reason: string } {
  const { savedAt } = useTrips();
  const connection = useNeedsConnection();
  return { ...connection, disabled: connection.disabled || savedAt !== undefined };
}
