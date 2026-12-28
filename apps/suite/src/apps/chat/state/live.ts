// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/**
 * How a new message gets on screen without a reload.
 *
 * A demo pod says what changed (`session.subscribe`), so nothing here runs for it. For a pod on a
 * server, the open conversation is looked at: one conditional request for each person's messages of
 * today, and the messages are read again only when one of those changed. It is looked at quickly
 * while people are talking, less and less often once it is quiet, not at all while the page is
 * hidden or offline, and at once when the reader comes back.
 *
 * | since something was sent, received, typed or opened | the last three to write | everyone |
 * | --- | --- | --- |
 * | up to 2 minutes | every 2 s (3 s with three people) | every 10 s |
 * | up to 10 minutes | every 5 s | every 10 s |
 * | longer | every 10 s | every 10 s |
 *
 * Whether one's newest message was seen is asked beside that, every 2 s for each person still to
 * see it. Whether the last three to write are typing is asked with a look, at most every 3 s. In a
 * direct conversation this comes to at most 90 requests a minute while talking and 24 when idle.
 * "Everyone" slows down so that it never takes more than 120 a minute.
 *
 * Where the account's own pod offers notifications at an address inside the pod, the people who
 * wrote last are also subscribed to, which makes it immediate. The suite sends the account nowhere
 * else, so a server that takes subscriptions outside the pod, and every room in another person's
 * pod (which was opened for its own folder alone), rely on looking.
 */
import { isWithinPodScope } from "@jeswr/guarded-fetch";
import type { ChatClient, Message } from "../lib/client";
import { TYPING_LOOK_MS } from "../lib/client/typing";
import { dayUrl, seenUrl, typingUrl } from "../lib/model";

/** How often the conversations are read again while Chat is on screen, on a pod on a server. */
export const LIST_POLL_MS = 60_000;
/** How often everyone in the conversation on screen is looked at for something new, there. */
export const ROOM_POLL_MS = 10_000;
/** How often the other conversations in the list are looked at, and how many documents of theirs. */
export const LIST_LOOK_MS = 15_000;
export const LIST_LOOK_DOCUMENTS = 12;
/** The same for the people who wrote last, while they are talking and a little after. */
export const QUICK_LOOK_MS = 2_000;
const QUICK_FOR_MS = 2 * 60_000;
export const CALM_LOOK_MS = 5_000;
const CALM_FOR_MS = 10 * 60_000;
const MAX_WAIT_MS = 120_000;
/** People looked at in between: more would make each look slower than it is worth. */
const TALKERS = 3;
/** The least time between two requests for the documents of everyone. */
const EVERYONE_PACE_MS = 500;
/** How long a subscription may take before the pod counts as one that offers none. */
const FEED_PATIENCE_MS = 15_000;
const DAY_MS = 86_400_000;

const attended = () => document.visibilityState === "visible" && navigator.onLine !== false;

/** Runs `work` when the reader comes back to the page or the connection does. */
function onReturn(work: () => void): () => void {
  const back = () => {
    if (attended()) work();
  };
  addEventListener("focus", back);
  addEventListener("online", back);
  document.addEventListener("visibilitychange", back);
  return () => {
    removeEventListener("focus", back);
    removeEventListener("online", back);
    document.removeEventListener("visibilitychange", back);
  };
}

/** Asks to be told about changes to some documents; returns what ends that. */
export type Feed = (
  documents: readonly string[],
  changed: (document?: string) => void,
) => () => void;

export interface RoomWatch {
  /** Something is going on: look quickly for a while. */
  stir(): void;
  stop(): void;
}
/** Keeps looking for something new in one conversation, until stopped. */
export function watchRoom({
  client,
  url,
  shown,
  changed,
  feed,
  canReadTyping = () => true,
}: {
  client: Pick<ChatClient, "webId" | "knownRoom" | "news" | "receipts" | "typing">;
  url: string;
  /** The messages on screen. */
  shown: () => readonly Message[] | undefined;
  /** There is something new to read. */
  changed: () => void;
  feed?: Feed | undefined;
  canReadTyping?: (person: string) => boolean;
}): RoomWatch {
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let looking = false;
  let again = false;
  let failures = 0;
  let stirred = Date.now();
  let everyoneAt = Date.now();
  let receiptsAt = 0;
  /** The pod said that something changed, which may be somebody's typing. */
  let told = false;
  let lastNote = Number.NEGATIVE_INFINITY;
  let lastNotice = Number.NEGATIVE_INFINITY;
  let fed = { key: "[]", end: () => {} };

  /** The others in the room, those who wrote last first; undefined where all write in one place. */
  const others = (): string[] | undefined => {
    const folders = client.knownRoom(url)?.memberContainers;
    if (!folders) return undefined;
    if (!folders.some(({ owner }) => owner === client.webId)) return [];
    const last = new Map(shown()?.map(({ author }, index) => [author, index]));
    return folders
      .map(({ owner }) => owner)
      .filter((owner) => owner !== client.webId)
      .sort((a, b) => (last.get(b) ?? -1) - (last.get(a) ?? -1));
  };
  const talkers = () => others()?.slice(0, TALKERS);
  const wait = (): number => {
    if (failures) return Math.min(ROOM_POLL_MS * 2 ** failures, MAX_WAIT_MS);
    const quiet = Date.now() - stirred;
    if (quiet >= CALM_FOR_MS) return ROOM_POLL_MS;
    if (quiet >= QUICK_FOR_MS) return CALM_LOOK_MS;
    return Math.max(QUICK_LOOK_MS, (talkers()?.length ?? 1) * 1000);
  };
  const plan = (after = wait()) => {
    clearTimeout(timer);
    if (!signal.aborted) timer = setTimeout(look, after);
  };
  const lookAtTyping = (now: boolean) => {
    void client.typing
      .refresh(url, (talkers() ?? []).filter(canReadTyping), now)
      .then((someone) => {
        if (someone) stir();
      });
  };
  const listen = () => {
    if (!feed) return;
    const today = new Date();
    const documents = (client.knownRoom(url)?.memberContainers ?? [])
      .filter(({ owner }) => talkers()?.includes(owner))
      .flatMap((folder) => [
        dayUrl(folder.url, today),
        seenUrl(folder.url),
        ...(canReadTyping(folder.owner) ? [typingUrl(folder.url)] : []),
      ])
      .sort();
    const key = JSON.stringify(documents);
    if (key === fed.key) return;
    fed.end();
    const changed = (document?: string) => {
      if (signal.aborted || !attended()) return;
      if (document !== undefined) {
        if (!documents.includes(document)) return;
        const now = Date.now();
        // Going live, reconnecting and writing a note can each cause a burst. A typing
        // change never needs a timeline read, a new receipt or a notification to the user.
        if (document.endsWith("/typing.ttl")) {
          if (now - lastNote < TYPING_LOOK_MS) return;
          lastNote = now;
          lookAtTyping(false);
          return;
        }
        if (failures || now - lastNotice < QUICK_LOOK_MS) return;
        lastNotice = now;
      } else told = true;
      soon();
    };
    fed = { key, end: documents.length ? feed(documents, changed) : () => {} };
  };
  const look = async () => {
    if (looking) {
      again = true;
      return;
    }
    // Before the messages were read there is nothing to compare with.
    if (!attended() || !shown()) {
      plan(attended() ? QUICK_LOOK_MS : ROOM_POLL_MS);
      return;
    }
    looking = true;
    try {
      listen();
      const now = Date.now();
      const newest = Date.parse(shown()?.at(-1)?.published ?? "");
      const everybody = client.knownRoom(url)?.memberContainers?.length ?? 1;
      // A reaction or an edit is kept with the day of its message, which may not be today.
      const days = [new Date(now)];
      if (
        now - newest < 366 * DAY_MS &&
        dayUrl(url, new Date(newest)) !== dayUrl(url, new Date(now))
      )
        days.push(new Date(newest));
      const all =
        now - everyoneAt >=
        Math.max(ROOM_POLL_MS, everybody * days.length * EVERYONE_PACE_MS) - 100;
      if (all) everyoneAt = now;
      const people = all ? undefined : talkers();
      const pending = client.receipts.pending(url).length;
      if (now - receiptsAt >= pending * QUICK_LOOK_MS - 100) {
        receiptsAt = now;
        void client.receipts.refresh(url);
      }
      lookAtTyping(told);
      told = false;
      const found = await client.news(url, {
        days: all ? days : days.slice(0, 1),
        ...(people && { people }),
        signal,
      });
      failures = 0;
      if (found && !signal.aborted) {
        stirred = Date.now();
        changed();
      }
    } catch {
      failures++;
    } finally {
      looking = false;
      plan(again && !failures ? 0 : undefined);
      again = false;
    }
  };
  /** Look now, or straight after the look under way. */
  const soon = () => {
    if (signal.aborted) return;
    clearTimeout(timer);
    void look();
  };
  const stir = () => {
    const before = wait();
    stirred = Date.now();
    if (!looking && before > wait() && !failures) plan();
  };
  const stopReturn = onReturn(() => {
    failures = 0;
    stirred = Date.now();
    soon();
  });
  plan();
  return {
    stir,
    stop() {
      controller.abort();
      clearTimeout(timer);
      stopReturn();
      fed.end();
    },
  };
}

/** Looks for something new in the other conversations of the list while the page is on screen. */
export function watchList(
  client: Pick<ChatClient, "newsElsewhere">,
  rooms: () => readonly string[],
  changed: () => void,
): () => void {
  const controller = new AbortController();
  let looking = false;
  const look = async () => {
    if (looking || !attended()) return;
    looking = true;
    try {
      const found = await client.newsElsewhere(rooms(), LIST_LOOK_DOCUMENTS, controller.signal);
      if (found && !controller.signal.aborted) changed();
    } finally {
      looking = false;
    }
  };
  const timer = setInterval(() => void look(), LIST_LOOK_MS);
  const stopReturn = onReturn(() => void look());
  return () => {
    controller.abort();
    clearInterval(timer);
    stopReturn();
  };
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** Pods found to offer no notifications that can be used, so that no other room asks again. */
const silent = new WeakSet<object>();
interface FeedSession {
  storageUrl: string;
  fetch: typeof globalThis.fetch;
}
/**
 * The account's own pod's Solid Notifications (see the note at the top). A pod that offers none,
 * refuses, or does not answer in time is not asked again in this session.
 */
export function podFeed(
  session: FeedSession,
  load: () => Promise<Pick<typeof import("@jeswr/pod-notifications"), "watchInvalidations">> = () =>
    import("@jeswr/pod-notifications"),
): Feed {
  const { storageUrl } = session;
  // The phone apps send the account to the notification address at the root of the pod's server too.
  const native = process.env.NEXT_PUBLIC_SUITE_TARGET === "native";
  const reachable = (url: string) =>
    isWithinPodScope(storageUrl, url) ||
    (native && new URL(url).origin === new URL(storageUrl).origin);
  return (documents, changed) => {
    if (silent.has(session)) return () => {};
    const controller = new AbortController();
    let live = false;
    const giveUp = () => {
      silent.add(session);
      controller.abort();
    };
    const patience = setTimeout(() => {
      if (!live) giveUp();
    }, FEED_PATIENCE_MS);
    void load()
      .then(({ watchInvalidations }) =>
        controller.signal.aborted
          ? undefined
          : watchInvalidations({
              storage: storageUrl,
              topics: documents,
              scope: reachable,
              pollIntervalMs: 0,
              signal: controller.signal,
              allowInsecureLoopback:
                process.env.NODE_ENV !== "production" && LOOPBACK.has(new URL(storageUrl).hostname),
              fetch: async (input, init) => {
                const response = await session.fetch(input, init);
                if (init?.method === "POST" && !response.ok) giveUp();
                return response;
              },
              // Going live says so once for each document, which is a good moment to look too.
              onInvalidate: ({ object }) => {
                live = true;
                changed(object);
              },
            }).ready,
      )
      .catch(giveUp);
    return () => {
      clearTimeout(patience);
      controller.abort();
    };
  };
}
