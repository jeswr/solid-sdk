// AUTHORED-BY Claude Opus 5.6
"use client";
/**
 * A conversation opened at a day long ago, or at an old message a link names. The timeline reads
 * back from today a week at a time, which would take minutes to reach last year. This starts at the
 * day itself instead, finds the next day with messages through the room's folders, and reads on
 * from there in both directions.
 */
import { useCallback, useMemo, useState } from "react";
import { formatDay } from "@/lib/dates";
import { encodeRef } from "@/lib/refs";
import type { ChatClient, Message } from "../lib/client";
import { messageDay } from "../lib/model";
import { type AsyncResult, useAsync, useChat } from "./chat-context";

const DAY_MS = 86_400_000;
/** Days read at a time. */
const WEEK = 7;
/** Weeks looked through for the first message to show, when a day holds only replies. */
const MAX_LOOKS = 4;

/** `start` is the beginning of the conversation, whenever that was. */
export type PastDay = string;
/** Opens a conversation at the first message of a day (`yyyy-mm-dd`), or at its `start`. */
export const roomDateHref = (room: string, day: PastDay): string =>
  `/chat/r/${encodeRef(room)}?${new URLSearchParams({ on: day })}`;
const midnight = (day: string) => new Date(`${day}T00:00:00`);
/** The day an address asks for; undefined for anything that is not one. */
export function readPastDay(value: string | null | undefined): PastDay | undefined {
  if (value === "start") return value;
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const at = midnight(value);
  // 31 February would quietly become 3 March.
  return !Number.isNaN(at.getTime()) && at.getDate() === Number(value.slice(8)) ? value : undefined;
}
export interface PastTarget {
  /** From `readPastDay`. */
  day?: PastDay | undefined;
  /** The address of a message, used when no day is given. */
  message?: string | undefined;
}
interface PastPage {
  messages: Message[];
  /** The next day further back to read, as `useMessages` has it. */
  next: Date | null;
  /** Whether there are later messages than these. */
  newer: boolean;
  /** The message to bring into view. */
  landed: string | undefined;
  /** The named message is a reply: it is read in its thread. */
  reply: boolean;
  /** What to say about where the reader has ended up; empty when it is where they asked. */
  notice: string;
}
const utcDay = (at: Date) => new Date(Math.floor(at.getTime() / DAY_MS) * DAY_MS);
const later = (day: Date, days: number) => new Date(day.getTime() + days * DAY_MS);
const byTime = (a: Message, b: Message) =>
  (a.published ?? "").localeCompare(b.published ?? "") || a.id.localeCompare(b.id);

export async function readPast(
  client: Pick<ChatClient, "messages" | "dayAfter" | "dayBefore">,
  url: string,
  target: PastTarget,
  {
    back = 0,
    forward = 0,
    since,
    signal,
  }: {
    /** Weeks of messages wanted before, and after, the first ones. */
    back?: number;
    forward?: number;
    since?: Date | undefined;
    signal?: AbortSignal | undefined;
  } = {},
): Promise<PastPage> {
  const today = utcDay(new Date());
  const from = target.day === "start" ? new Date(0) : target.day ? midnight(target.day) : undefined;
  const found = new Map<string, Message>();
  /** Reads a week, and says which of its messages a conversation shows (a reply is in its thread). */
  const week = async (options: { since: Date | undefined; before: Date }) => {
    const page = await client.messages(url, { ...options, days: WEEK, signal });
    for (const message of page.messages) found.set(message.id, message);
    return {
      next: page.next,
      shown: page.messages.filter((one) => one.inReplyTo === undefined).sort(byTime),
    };
  };
  let first = from ? utcDay(from) : target.message ? messageDay(target.message) : undefined;
  let cursor = first ?? later(today, 1);
  let landed: string | undefined;
  let notice = "";
  /** The following week that has messages; undefined when there is none. */
  const onwards = async () => {
    if (cursor > today) return undefined;
    const day = await client.dayAfter(url, cursor, signal);
    if (day === null) {
      cursor = later(today, 1);
      return undefined;
    }
    const start = day ?? cursor;
    cursor = later(start, WEEK);
    return { start, ...(await week({ since: start, before: later(cursor, -1) })) };
  };
  if (from) {
    for (let look = 0; !landed && look < MAX_LOOKS; look++) {
      const read = await onwards();
      if (!read) break;
      if (!look) first = read.start;
      const message = read.shown.find((one) => Date.parse(one.published ?? "") >= from.getTime());
      if (!message) continue;
      landed = message.id;
      const at = new Date(message.published as string);
      if (target.day !== "start" && at.getTime() >= later(from, 1).getTime())
        notice = `No messages on ${formatDay(from)}. These are the next ones, from ${formatDay(at)}.`;
    }
  } else if (first) {
    await week({ since: first, before: later(first, WEEK - 1) });
    cursor = later(first, WEEK);
    if (target.message && found.has(target.message)) landed = target.message;
    else notice = "This message couldn't be found. These are the messages from around that time.";
  } else notice = "This message couldn't be found.";
  let ahead = landed;
  for (let page = 0; page < forward; page++) {
    const read = await onwards();
    if (!read) break;
    // The reader goes on from the first of the new ones.
    ahead = read.shown[0]?.id ?? ahead;
  }
  let next: Date | null = first && target.day !== "start" ? later(first, -1) : null;
  if (from && !landed) {
    // Nothing was said since: the last thing that was is the nearest there is.
    next = today;
    cursor = later(today, 1);
    back = Math.max(back, 1);
  }
  for (let page = 0; page < back && next; page++) {
    const day = await client.dayBefore(url, next, signal);
    if (day === null) {
      next = null;
      break;
    }
    const read = await week({ since, before: day ?? next });
    next = read.next;
    if (from && !landed && read.shown.length) {
      ahead = landed = read.shown.at(-1)?.id;
      notice = `No messages since ${formatDay(from)}. These are the latest.`;
    }
  }
  if (!found.size) notice ||= "No messages in this conversation yet.";
  if (since && next && later(next, 1) <= since) next = null;
  // A button that then finds nothing is worse than one more look through the folders.
  const newer = cursor <= today && (await client.dayAfter(url, cursor, signal)) !== null;
  return {
    messages: [...found.values()].sort(byTime),
    next,
    newer,
    landed: ahead,
    reply: target.message !== undefined && found.get(target.message)?.inReplyTo !== undefined,
    notice,
  };
}

export interface PastMessages extends AsyncResult<PastPage> {
  loadOlder(): void;
  loadNewer(): void;
}
/**
 * The messages around `target`, in the shape of `useMessages`; undefined while nothing is asked
 * for. Give the timeline a `key` of its own for them, `landed` as its `messageId`, and leave them
 * (go to the room's plain address) when something is sent.
 */
export function usePastMessages(
  url: string,
  { day, message }: PastTarget,
  since?: string,
): PastMessages | undefined {
  const { client, roomRevisions } = useChat();
  const asked = day ?? message;
  // Another day or message starts afresh; its pages are its own.
  const resource = useMemo(
    () => ({ client, url, day, message: day ? undefined : message }),
    [client, url, day, message],
  );
  const [paging, setPaging] = useState({ resource, back: 0, forward: 0 });
  const { back, forward } = paging.resource === resource ? paging : { back: 0, forward: 0 };
  const read = useAsync(
    useCallback(
      async (signal: AbortSignal) =>
        resource.day === undefined && resource.message === undefined
          ? undefined
          : readPast(client, url, resource, {
              back,
              forward,
              since: since ? new Date(since) : undefined,
              signal,
            }),
      [client, url, resource, back, forward, since],
    ),
    true,
    resource,
    roomRevisions[url],
  );
  const loadOlder = useCallback(
    () => setPaging({ resource, back: back + 1, forward }),
    [resource, back, forward],
  );
  const loadNewer = useCallback(
    () => setPaging({ resource, back, forward: forward + 1 }),
    [resource, back, forward],
  );
  return asked === undefined
    ? undefined
    : { ...(read as AsyncResult<PastPage>), loadOlder, loadNewer };
}
