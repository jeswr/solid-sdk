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
import { tripAccess } from "../lib/sharing";
import { createTripsState, type TripsState } from "./trips-state";

type Ready = {
  state: TripsState;
  store: TripsStore;
  session: PodSession;
  /** When the trips shown were read, if they are the copy on this device. */
  savedAt?: number | undefined;
  /** Opens the pod again. */
  retry: () => void;
};
const device = () => window.localStorage;
const Context = createContext<Ready | null>(null);
export function TripsProvider({
  session,
  children,
  fallback,
}: {
  session: PodSession;
  children: ReactNode;
  fallback: (error: boolean, retry: () => void) => ReactNode;
}) {
  const [ready, setReady] = useState<Ready>();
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
  const copies = session.mode !== "demo";
  const connection = useConnectionState();
  const shown = useRef(ready);
  shown.current = ready;
  useEffect(() => {
    if (connection === "online" && shown.current?.savedAt !== undefined) retry();
  }, [connection, retry]);
  useEffect(() => {
    if (!copies || keep === undefined) return;
    if (!keep) return forgetTrips(device, key);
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
  }, [ready, session, copies, keep, key]);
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
        const saved = copies && unreachable(cause) ? recallTrips(device, key) : undefined;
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
  }, [session, attempt, copies, key, retry]);
  return ready?.session === session ? (
    <Context value={ready}>{children}</Context>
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
