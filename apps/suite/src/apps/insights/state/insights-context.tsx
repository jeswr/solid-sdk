// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import { calendarDay } from "@jeswr/suite-insights";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { useDateRefresh } from "@/lib/use-date-format";
import { useConnectionState } from "@/shell/sync/connection-state";
import { createInsightsStore } from "./store";
import { offKey } from "./switched-off";

const Context = createContext<{
  store: ReturnType<typeof createInsightsStore>;
  session: PodSession;
  timeZone: string;
} | null>(null);
export function InsightsProvider({
  session,
  children,
}: {
  session: PodSession;
  children: ReactNode;
}) {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const store = useMemo(() => createInsightsStore(session, timeZone), [session, timeZone]);
  const connection = useConnectionState();
  useEffect(() => {
    if (connection === "online" || store.getSnapshot().status === "loading") void store.refresh();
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
      store.cancel();
    };
  }, [session, store, connection, timeZone]);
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
