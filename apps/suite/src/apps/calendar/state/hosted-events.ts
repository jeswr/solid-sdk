// AUTHORED-BY Claude Opus 5.6
import { podScopedUrl } from "@jeswr/guarded-fetch";
import { useEffect, useMemo, useRef, useState } from "react";
import { decodeRef } from "@/lib/refs";
import type { CalendarEvent, StoredItem } from "../lib/model";
import { type CalendarReadCache, unreachable } from "./offline-cache";
import type { CalendarAccount, EventWrite } from "./repository";
import { type CalendarInfo, calendarColour, type Occurrence, occursIn } from "./view";

/**
 * The events a person hosts in the Events app, shown beside their calendars and never changed
 * here. They are read from the person's own pod only. An answer to somebody else's event is kept
 * by its host, not in this pod, so the events a person said yes to are here only once they are
 * added to a calendar.
 */

export const hostedFolder = (storageUrl: string) => new URL("events/", storageUrl).href;
export function hostedLayer(storageUrl: string, colour?: string): CalendarInfo {
  const url = hostedFolder(storageUrl);
  return {
    url,
    title: "Events",
    colour: calendarColour(url, colour),
    etag: null,
    container: url,
    hosted: true,
  };
}

type Items = readonly StoredItem<CalendarEvent>[];
interface Loaded {
  items: Items;
  /** Some events are there but couldn't be read just now. */
  partial: boolean;
}
/** Reads the events again; one that can't be read just now stays as it was `before`. */
export async function loadHosted(account: CalendarAccount, before: Items = []): Promise<Loaded> {
  const { readHosted } = await import("./hosted-source");
  const unread = new Set<string>();
  const items = await readHosted(account, (folder) => unread.add(folder));
  const kept = before.filter(({ url }) => unread.has(new URL(".", url).href));
  return { items: [...items, ...kept], partial: unread.size > 0 };
}

export interface HostedEvents {
  status: "loading" | "ready" | "failed";
  items: Items;
  /** The layer; none for someone who hosts nothing. */
  calendar: CalendarInfo | undefined;
  /** What to say when events may be missing. */
  problem: string | undefined;
}
const NONE: Items = [];
const FAILED = "Couldn't load the events you host, so some may be missing.";
const PARTIAL = "Some events you host couldn't be read, so they may be missing.";

/**
 * Loads the layer after everything else: `first` are the reads the first view waits for. Each new
 * `revision` reads it again, with what was there still shown; while it is `hidden`, once it is not.
 */
export function useHostedEvents(
  storageUrl: string,
  track: CalendarReadCache["track"],
  {
    ready,
    online,
    revision,
    hidden,
    colour,
    first,
  }: {
    ready: boolean;
    online: boolean;
    revision: number;
    hidden: boolean;
    colour: string | undefined;
    first: () => Iterable<Promise<unknown>>;
  },
): HostedEvents {
  const [state, setState] = useState<Pick<HostedEvents, "status" | "items" | "problem">>({
    status: "loading",
    items: NONE,
    problem: undefined,
  });
  const latest = useRef({ items: state.items, online, first });
  latest.current = { items: state.items, online, first };
  const [wanted, setWanted] = useState(revision);
  if (!hidden && wanted !== revision) setWanted(revision);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a revision, or being online again, asks for another reading
  useEffect(() => {
    if (!ready) return;
    let live = true;
    void Promise.allSettled(latest.current.first()).then(async () => {
      if (!live) return;
      try {
        const { items, partial } = await track(
          (account) => loadHosted(account, latest.current.items),
          "hosted",
        );
        if (live) setState({ status: "ready", items, problem: partial ? PARTIAL : undefined });
      } catch (error) {
        if (!live) return;
        const { items, online } = latest.current;
        // Offline, the calendar says so itself; what was loaded before is still there.
        const quiet = unreachable(error) && (items.length > 0 || !online);
        setState({ status: "failed", items, problem: quiet ? undefined : FAILED });
      }
    });
    return () => {
      live = false;
    };
  }, [track, ready, online, wanted]);
  return useMemo(
    () => ({
      ...state,
      calendar:
        state.items.length > 0 || state.problem === PARTIAL
          ? hostedLayer(storageUrl, colour)
          : undefined,
    }),
    [state, storageUrl, colour],
  );
}

const occurrence = (item: StoredItem<CalendarEvent>, calendar: CalendarInfo): Occurrence => ({
  ...item,
  id: JSON.stringify([item.url, item.data.start]),
  calendar,
});
/**
 * The hosted events in a range that the calendars don't hold. An event that is in one of the
 * person's own calendars, `events` with the changes in `writes`, is shown there and not twice.
 */
export function hostedInRange(
  { items, calendar }: Pick<HostedEvents, "items" | "calendar">,
  events: readonly Pick<Occurrence, "url" | "data">[],
  writes: readonly EventWrite[],
  from: string,
  to: string,
): Occurrence[] {
  if (!calendar) return [];
  const sources = new Map(events.map(({ url, data }) => [url, data.uid]));
  for (const write of writes)
    sources.set(write.url, write.kind === "delete" ? undefined : write.data.uid);
  const held = new Set(sources.values());
  return items
    .filter(({ data }) => !held.has(data.uid) && occursIn(data, from, to))
    .map((item) => occurrence(item, calendar));
}

/** The hosted event that an address names, by its document. */
export function hostedAddress(ref: string, storageUrl: string): string | undefined {
  try {
    return podScopedUrl(hostedFolder(storageUrl), decodeRef(ref), { allowRoot: false });
  } catch {
    return undefined;
  }
}
/** The event at an address, undefined when it is gone. Rejects when nobody can tell. */
export async function hostedSelection(
  { status, items, calendar, problem }: HostedEvents,
  url: string,
): Promise<Occurrence | undefined> {
  const item = items.find((item) => item.url === url);
  if (item && calendar) return occurrence(item, calendar);
  if (status !== "ready" || problem) throw new Error("The events you host could not be read");
  return undefined;
}
