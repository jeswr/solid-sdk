// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import type { TripSnapshot, TripsStore } from "@jeswr/solid-trips";
import { toast } from "@jeswr/suite-ui";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { askWhileSaving } from "@/lib/ask-while-saving";
import type { PodSession } from "@/lib/session/pod-session";
import { useDateRefresh } from "@/lib/use-date-format";
import { reportUnsaved } from "@/shell/lib/unsaved";
import { useOptionalPreferences } from "@/shell/settings/preferences";
import { useConnectionState } from "@/shell/sync/connection-state";
import { useNeedsConnection } from "@/shell/sync/requires-online";
import { openTrips } from "../lib/data/open";
import {
  forgetTrips,
  keepTrips,
  recallTrips,
  savedStore,
  savedTripsKey,
  unreachable,
} from "../lib/data/saved";
import { spareTickets, ticketCopies } from "../lib/data/tickets";
import { tripAccess } from "../lib/sharing";
import { createTripTickets, type TripTickets } from "./trip-tickets";
import { createTripsState, type TripsState } from "./trips-state";

type Ready = {
  state: TripsState;
  store: TripsStore;
  tickets: TripTickets;
  session: PodSession;
  /** When the trips shown were read, if they are the copy on this device. */
  savedAt?: number | undefined;
  /** Opens the pod again. */
  retry: () => void;
};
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
  useEffect(() => {
    if (connection === "online" && shown.current?.savedAt !== undefined) retry();
  }, [connection, retry]);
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
      keepTrips(device, key, { ...rest, trips, reservations }, Date.now());
    };
    save();
    return state.subscribe(save);
  }, [ready, session, copyable, keep, key]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly retries opening this session.
  useEffect(() => {
    let active = true;
    let state: TripsState | undefined;
    // A copy on screen stays there until the pod has answered.
    setReady((now) => (now?.savedAt !== undefined && now.session === session ? now : undefined));
    setFailed(false);
    void openTrips(session).then(
      ({ store, snapshot }) => {
        if (!active) return;
        state = createTripsState(
          store,
          snapshot,
          (message) => toast.error(message),
          askWhileSaving(),
          (unsaved) => reportUnsaved(session, unsaved),
          tripAccess(session),
        );
        setReady({ state, store, session, retry });
      },
      (cause) => {
        if (!active) return;
        const saved = copyable && unreachable(cause) ? recallTrips(device, key) : undefined;
        if (!saved) {
          setReady(undefined);
          return setFailed(true);
        }
        const store = savedStore(session.storageUrl);
        const state = createTripsState(store, saved.snapshot, (message) => toast.error(message));
        setReady({ state, store, session, savedAt: saved.at, retry });
      },
    );
    return () => {
      active = false;
      state?.dispose();
    };
  }, [session, attempt, copyable, key, retry]);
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
        // Until the settings are known, copies are only read.
        keep: keep === true,
        spare: copyable && !saved ? spareTickets(device, webId, storageUrl) : undefined,
      }),
    };
  }, [ready, copyable, keep]);
  useEffect(() => {
    if (!following || !ready) return;
    // The copies are all there is while the pod can't be reached.
    if (ready.savedAt !== undefined) return () => following.copies?.close();
    const follow = () => {
      const now = ready.state.getSnapshot();
      if (!now.saving && !now.incomplete && !now.outdated) following.follow(now);
    };
    follow();
    void following.tidy();
    const stop = ready.state.subscribe(follow);
    return () => {
      stop();
      following.copies?.close();
    };
  }, [following, ready]);
  const value = useMemo(
    () => ready && following && { ...ready, tickets: following.tickets },
    [ready, following],
  );
  return value?.session === session ? (
    <Context value={value}>{children}</Context>
  ) : (
    fallback(failed, retry)
  );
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
  return { ...connection, disabled: connection.disabled || savedAt !== undefined };
}
