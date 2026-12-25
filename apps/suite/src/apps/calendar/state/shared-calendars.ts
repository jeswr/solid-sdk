// AUTHORED-BY Claude Opus 5.6
"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sharedTransport } from "@/lib/other-pods/transport";
import { createConcurrentMapper } from "@/lib/parallel";
import type { PodSession } from "@/lib/session/pod-session";
import type { AddedCalendar } from "./added";
import {
  CalendarReadCache,
  calendarCacheStorage,
  sharedCacheKey,
  unreachable,
} from "./offline-cache";
import { loadSharedCalendar, noteConsent, type OpenedCalendar } from "./shared";
import type { CalendarInfo } from "./view";

/** Other people's calendars opened at the same time. */
const OPENED_AT_ONCE = 6;
/** Coming back to the page looks for other people's changes, though not more often than this. */
export const SHARED_REFRESH_MS = 60_000;

/** A calendar on the person's list, and what came of opening it. */
export interface SharedRow extends AddedCalendar {
  host: string;
  /** Present once it has opened; it stays while its pod can't be reached. */
  calendar?: CalendarInfo;
  mayAsk?: boolean;
  /** Why it did not open. */
  error?: unknown;
  /** Its events did not load, or not all of them. */
  events?: "failed" | "partial";
}
type Result = { opened: OpenedCalendar } | { error: unknown };

/**
 * Other people's calendars, opened beside the person's own: each on its own, so one that is slow
 * or gone holds up neither the others nor anything of theirs.
 */
export function useSharedCalendars<Loaded>(
  session: PodSession,
  added: readonly AddedCalendar[],
  { offline, keepOffline }: { offline: () => boolean; keepOffline: boolean | null },
) {
  const reader = useMemo(
    () =>
      new CalendarReadCache(
        { ...session, fetch: sharedTransport(session) },
        calendarCacheStorage(session.mode),
        { enabled: null, offline },
        sharedCacheKey(session.webId, session.storageUrl),
      ),
    [session, offline],
  );
  useEffect(() => {
    if (keepOffline !== null) reader.setEnabled(keepOffline);
  }, [reader, keepOffline]);
  const [results, setResults] = useState<ReadonlyMap<string, Result>>(new Map());
  const [events, setEvents] = useState<ReadonlyMap<string, SharedRow["events"]>>(new Map());
  const [revision, setRevision] = useState(0);
  const refreshed = useRef(0);
  /** Their events by range, for as long as nobody asks for them again. */
  const cache = useMemo(() => new Map<string, Promise<Loaded>>(), []);
  const reload = useCallback(() => {
    cache.clear();
    refreshed.current = Date.now();
    setRevision((n) => n + 1);
  }, [cache]);
  const addresses = JSON.stringify(added.map(({ url }) => url));
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new name or colour opens nothing again
  useEffect(() => {
    let live = true;
    const note = (url: string, next: (before: Result | undefined) => Result) => {
      if (live) setResults((current) => new Map(current).set(url, next(current.get(url))));
    };
    void createConcurrentMapper(OPENED_AT_ONCE)(added, async (known) => {
      if (!live) return;
      try {
        const opened = await reader.track(
          ({ fetch }) => loadSharedCalendar(session, known.url, { transport: fetch, known }),
          known.url,
        );
        note(known.url, () => ({ opened }));
      } catch (error) {
        note(known.url, (before) =>
          before && "opened" in before && unreachable(error) ? before : { error },
        );
      }
    });
    return () => {
      live = false;
    };
  }, [session, reader, addresses, revision]);
  // Nobody tells this page about a change in someone else's pod.
  useEffect(() => {
    if (addresses === "[]") return;
    refreshed.current = Date.now();
    const look = () => {
      if (
        document.visibilityState === "visible" &&
        Date.now() - refreshed.current > SHARED_REFRESH_MS
      )
        reload();
    };
    document.addEventListener("visibilitychange", look);
    addEventListener("online", reload);
    return () => {
      document.removeEventListener("visibilitychange", look);
      removeEventListener("online", reload);
    };
  }, [addresses, reload]);
  const rows = useMemo<SharedRow[]>(
    () =>
      added.map((entry) => {
        const result = results.get(entry.url);
        const trouble = events.get(entry.url);
        return {
          ...entry,
          host: new URL(entry.url).host,
          ...(result && "error" in result ? { error: result.error } : {}),
          ...(result && "opened" in result
            ? {
                calendar: { ...result.opened.calendar, colour: entry.colour },
                mayAsk: result.opened.mayAsk,
                ...(trouble ? { events: trouble } : {}),
              }
            : {}),
        };
      }),
    [added, results, events],
  );
  const calendars = useMemo(() => rows.flatMap(({ calendar }) => calendar ?? []), [rows]);
  const noteEvents = useCallback((url: string, state: SharedRow["events"]) => {
    setEvents((current) =>
      current.get(url) === state ? current : new Map(current).set(url, state),
    );
  }, []);
  /** The person agreed, just now, to use their account for these. */
  const agreed = useCallback(
    (urls: readonly string[]) => {
      for (const url of urls) noteConsent(session, url);
      reload();
    },
    [session, reload],
  );
  return { rows, calendars, revision, reader, cache, reload, noteEvents, agreed };
}
