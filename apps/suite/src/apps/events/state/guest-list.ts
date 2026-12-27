// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * The guest list that people with an event's link can see (`showsGuestList`). Only the host can
 * write it, so the host's own copy of this app keeps it up to date whenever it has read the
 * replies; guests read what was written last.
 */
import {
  type GuestList,
  type Invitation,
  type ListedGuest,
  listedGuests,
  type Reply,
  readGuestList,
  readReplies,
  repeatOf,
  repliesOn,
  showsGuestList,
  summariseRsvps,
} from "@jeswr/solid-events";
import { StorageError } from "@jeswr/storage-client";
import { DataFactory } from "n3";
import { useCallback, useEffect, useState } from "react";
import type { EventsController } from "./controller";
import type { RepliesState, useReplies } from "./replies";

export interface HostedList {
  /** `missing`: the event says that there is a list, but guests can't see one. */
  status: "off" | "loading" | "shown" | "missing" | "error";
  /** Guests who answered before the list was turned on, and so aren't on it. */
  earlier: number;
}
const OFF: HostedList = { status: "off", earlier: 0 };

/** Every reply: the ones that are loaded, and the pages of the same listing that aren't. */
async function everyReply(
  fetch: typeof globalThis.fetch,
  url: string,
  state: Pick<RepliesState, "replies" | "nextOffset" | "members" | "missed" | "listingLimited">,
): Promise<Reply[]> {
  // A missing one may be somebody's latest answer, and the one before it would be shown instead.
  // Files that aren't replies don't count, or anyone could stop the list with one.
  const missing = () => new Error("Some replies couldn't be read");
  if (state.missed || state.listingLimited) throw missing();
  const replies = [...state.replies];
  let offset = state.nextOffset;
  while (offset !== null) {
    const page = await readReplies(fetch, url, { offset, members: state.members });
    if (page.missed) throw missing();
    replies.push(...page.replies);
    offset = page.nextOffset;
  }
  return replies;
}
/** Counts the updates of each event's list. Only the last one started may write: an older one still
 * knows replies that the host has deleted since. */
const turns = new Map<string, number>();

/** Write the current answers to the list guests see, unless it says so already. */
export async function bringUpToDate(
  { repository }: Pick<EventsController, "repository">,
  fetch: typeof globalThis.fetch,
  event: Invitation,
  state: RepliesState,
): Promise<HostedList> {
  const turn = (turns.get(event.url) ?? 0) + 1;
  turns.set(event.url, turn);
  const overtaken = () => turns.get(event.url) !== turn;
  let stale = false;
  const update = async (invitation: Invitation): Promise<HostedList> => {
    const read: typeof fetch = stale
      ? (input, init) => fetch(input, { ...init, cache: "no-store" })
      : fetch;
    const snapshot = stale ? await readReplies(read, event.url) : state;
    const replies = await everyReply(read, event.url, snapshot);
    // Keep non-reply files in the snapshot too. An invalid file isn't a new reply
    // on every check. A reply we just sent may not yet be in the original listing.
    const known = new Set(snapshot.members);
    for (const reply of replies) known.add(reply.url);
    let earlier = 0;
    let kept: Reply[] = [];
    const ensureCurrent = (present?: ReadonlySet<string>) => {
      if (overtaken()) throw new Error("A later update has started");
      if (kept.some((reply) => state.deleted?.has(reply.url)))
        throw new Error("A reply was deleted");
      if (
        present &&
        (kept.some((reply) => !present.has(reply.url)) ||
          [...present].some((url) => !known.has(url)))
      ) {
        stale = true;
        throw new Error("The replies changed elsewhere");
      }
    };
    const list = await repository.updateGuestList(
      invitation,
      ({ since }) => {
        kept = replies.filter((reply) => !state.deleted?.has(reply.url));
        ensureCurrent();
        // One person may appear on several dates, or only on a date beyond the public list.
        const { latest, unverified } = summariseRsvps(
          repeatOf(invitation) ? kept : repliesOn(kept, undefined),
          invitation,
        );
        earlier = [...latest, ...unverified].filter(
          (reply) => (reply.receivedAt ?? reply.repliedAt) <= since,
        ).length;
        return listedGuests(kept, invitation, since);
      },
      ensureCurrent,
    );
    if (!list) return { status: "missing", earlier: 0 };
    return { status: "shown", earlier };
  };
  try {
    return await update(event);
  } catch (error) {
    // Another tab that wrote the list just now makes this fail once.
    if (overtaken()) throw error;
    if (error instanceof StorageError && error.code === "precondition-failed") {
      // The invitation and public list are separate, independently versioned documents.
      // Rebuild from the current schedule and replies, even if their URLs have not changed.
      const latest = await repository.read(event.url);
      if (latest.publication !== "published" || !showsGuestList(latest)) return OFF;
      stale = true;
      return update(latest);
    }
    return update(event);
  }
}

/** Keep the list of one of the person's own events up to date while it is open. */
export function useHostedList(
  controller: Pick<EventsController, "repository">,
  fetch: typeof globalThis.fetch,
  event: Invitation,
  { state: replies, reload }: Pick<ReturnType<typeof useReplies>, "state" | "reload">,
  /** False while the event is being saved: the list is part of that. */
  settled: boolean,
): HostedList & { retry(): void } {
  const shown = event.publication === "published" && event.etag !== null && showsGuestList(event);
  const [state, setState] = useState(OFF);
  const [attempt, setAttempt] = useState(0);
  const ready = shown && settled && replies.status === "ready" && !replies.listingLimited;
  // biome-ignore lint/correctness/useExhaustiveDependencies: every change of the replies or the saved event, and a retry, check again
  useEffect(() => {
    if (!shown) setState(OFF);
    else setState((before) => (before.status === "shown" ? before : { ...OFF, status: "loading" }));
    if (!ready) return;
    let live = true;
    bringUpToDate(controller, fetch, event, replies).then(
      (next) => live && setState(next),
      () => live && setState({ ...OFF, status: "error" }),
    );
    return () => {
      live = false;
    };
  }, [controller, fetch, event.url, event.etag, replies.replies, shown, ready, attempt]);
  const { missed } = replies;
  const retry = useCallback(() => {
    if (missed) reload();
    else setAttempt((count) => count + 1);
  }, [missed, reload]);
  return { ...state, retry };
}

/** The part of the list that is about one date. A guest without a day answered an event that
 * didn't repeat when the list was written, so they count for each. */
export const guestsOn = (guests: readonly ListedGuest[], day: string | undefined) =>
  guests.filter((guest) => !guest.day || guest.day === day);

/** What a guest sees of it. */
export interface SeenList {
  status: "loading" | "shown" | "missing" | "error";
  guests: readonly ListedGuest[];
}
const NOTHING: SeenList = { status: "loading", guests: [] };
export function useSeenList(
  fetch: typeof globalThis.fetch,
  url: string,
  enabled: boolean,
): SeenList & { reload(): void } {
  const [state, setState] = useState(NOTHING);
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly reads again
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    readGuestList(fetch, url, DataFactory).then(
      (list: GuestList | undefined) =>
        live &&
        setState(
          list ? { status: "shown", guests: list.guests } : { ...NOTHING, status: "missing" },
        ),
      () => live && setState({ ...NOTHING, status: "error" }),
    );
    return () => {
      live = false;
    };
  }, [fetch, url, enabled, attempt]);
  return { ...state, reload: useCallback(() => setAttempt((count) => count + 1), []) };
}
