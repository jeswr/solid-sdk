// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { calendarDay } from "@jeswr/suite-insights";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import { registerOpenCopy } from "@/lib/session/open-copies";
import type { PodSession } from "@/lib/session/pod-session";
import { useDateRefresh } from "@/lib/use-date-format";
import { useOptionalAccounts } from "@/shell/session/accounts-context";
import { useOptionalPreferences } from "@/shell/settings/preferences";
import { useConnectionState } from "@/shell/sync/connection-state";
import { InsightsCopy, refusedRead } from "./offline-cache";
import { insightsCacheKey } from "./offline-cache-key";
import { createInsightsStore, type LastRead } from "./store";
import { offKey } from "./switched-off";

const Context = createContext<{
  store: ReturnType<typeof createInsightsStore>;
  session: PodSession;
  timeZone: string;
} | null>(null);
/**
 * What was read last for each account, so coming back from another app shows it at once while it is
 * read again. Held by the account signed in. The optional offline copy holds only daily values.
 */
const lastReads = new WeakMap<object, LastRead & { timeZone: string; key: string }>();
export function InsightsProvider({
  session,
  children,
}: {
  session: PodSession;
  children: ReactNode;
}) {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const account = useOptionalAccounts()?.active;
  const preferences = useOptionalPreferences();
  const keep = !preferences ? true : preferences.ready ? preferences.preferences.offline : null;
  const enabled = useRef(false);
  const copy = useMemo(() => new InsightsCopy(session, timeZone), [session, timeZone]);
  const store = useMemo(() => {
    const key = insightsCacheKey(session);
    const last = account ? lastReads.get(account) : undefined;
    return createInsightsStore(
      session,
      timeZone,
      undefined,
      last?.timeZone === timeZone && last.key === key ? last : undefined,
      (read) => {
        if (account) {
          if (refusedRead(read)) lastReads.delete(account);
          else lastReads.set(account, { ...read, timeZone, key });
        }
        if (enabled.current) void copy.update(read);
      },
    );
  }, [session, timeZone, account, copy]);
  const connection = useConnectionState();
  // A network change ends pending pod reads. It must let a refusal already received
  // reach the device copy, even if another tab is still holding the write lock.
  useEffect(() => () => copy.cancel(), [copy]);
  useEffect(() => {
    enabled.current = keep === true;
    if (keep === false) copy.clear();
    const online = connection === "online";
    store.connection(online, !online && keep ? copy.latest() : undefined);
    if (online && keep !== null) void store.refresh();
    const unregister = registerOpenCopy(session.webId, async () => {
      enabled.current = false;
      copy.cancel();
      store.connection(false);
      if (account) lastReads.delete(account);
    });
    let timer: ReturnType<typeof setTimeout>;
    const unsubscribe = session.subscribe(() => {
      if (connection !== "online") return;
      clearTimeout(timer);
      timer = setTimeout(() => void store.refresh(), 500);
    });
    // Left open overnight, "the last 7 days" would otherwise still end the day before.
    const newDay = () => {
      const { now, refreshing } = store.getSnapshot();
      if (document.visibilityState !== "visible" || connection !== "online" || refreshing) return;
      if (calendarDay(new Date(), timeZone) !== calendarDay(now, timeZone)) void store.refresh();
    };
    // Another tab turned a source on or off, or, with no key, cleared all that was stored.
    const stored = ({ key }: StorageEvent) => {
      if (key === null || key === offKey(session.webId)) void store.follow();
    };
    window.addEventListener("storage", stored);
    document.addEventListener("visibilitychange", newDay);
    window.addEventListener("focus", newDay);
    return () => {
      window.removeEventListener("storage", stored);
      document.removeEventListener("visibilitychange", newDay);
      window.removeEventListener("focus", newDay);
      clearTimeout(timer);
      unsubscribe();
      unregister();
      store.cancel();
    };
  }, [session, store, connection, timeZone, copy, keep, account]);
  return <Context value={{ store, session, timeZone }}>{children}</Context>;
}
export function useInsights() {
  useDateRefresh();
  const context = useContext(Context);
  if (!context) throw new Error("InsightsProvider is required");
  const snapshot = useSyncExternalStore(
    context.store.subscribe,
    context.store.getSnapshot,
    context.store.getSnapshot,
  );
  return {
    ...context,
    ...snapshot,
    refresh: () => void context.store.refresh(),
    setOn: (id: string, on: boolean) => void context.store.setOn(id, on),
  };
}
