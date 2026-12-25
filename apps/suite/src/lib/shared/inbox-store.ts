// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * One Shared with me inbox read per session (504-F8): Home's card, the Shared page, the
 * Requests listing and Drive share it instead of each reading the inbox. A newer read aborts the one it
 * supersedes. Change events reload it only when they concern the inbox or the profile that names
 * it; a revalidation of an enclosing container (the extension signals its storage root on window
 * focus) reloads it at most once a minute; a failed read is retried on the next of these.
 */

import { isWithinPodScope } from "@jeswr/guarded-fetch";
import { readSharedInbox, type SharedInboxRead } from "@jeswr/suite-sdk/shared";
import { onBlockedListChange } from "@/lib/chat-blocked";
import type { PodSession } from "@/lib/session/pod-session";
import { createBlockedSenders } from "@/shell/notifications/blocked-senders";
import { onInboxChange } from "./inbox-change";

/** Container revalidations and remounts reuse a read younger than this. */
export const INBOX_REFRESH_MS = 60_000;
const CHANGE_DEBOUNCE_MS = 300;

export interface SharedInboxStore {
  /** The latest settled read; undefined until the first read settles. */
  getSnapshot(): SharedInboxRead | undefined;
  /** The first listener starts a read unless a recent one is cached, and attaches change events. */
  subscribe(listener: () => void): () => void;
  /** Read now, aborting a read in flight. */
  refresh(): Promise<SharedInboxRead>;
  /** The read in flight, else a read younger than {@link INBOX_REFRESH_MS}, else a new read. */
  current(): Promise<SharedInboxRead>;
}

/** Goes up when this tab turns the inbox on or off: what was read before says nothing now. */
let inboxVersion = 0;
onInboxChange(() => {
  inboxVersion += 1;
});

const stores = new WeakMap<PodSession, SharedInboxStore>();

export function sharedInboxStore(session: PodSession): SharedInboxStore {
  let store = stores.get(session);
  if (!store) {
    store = createStore(session);
    stores.set(session, store);
  }
  return store;
}

function within(base: string, url: string): boolean {
  return base.endsWith("/") && isWithinPodScope(base, url);
}

function createStore(session: PodSession): SharedInboxStore {
  let snapshot: SharedInboxRead | undefined;
  let readAt = 0;
  let readVersion = 0;
  let pending:
    | { controller: AbortController; promise: Promise<SharedInboxRead>; version: number }
    | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let detach: (() => void) | undefined;
  const listeners = new Set<() => void>();
  const profileUrl = session.webId.split("#")[0];
  // Credentials only reach the user's storage; a WebID elsewhere is read credential-free.
  const publicFetch = session.mode === "demo" ? undefined : session.publicFetch;
  const blocked = session.mode === "demo" ? undefined : createBlockedSenders(session);
  /** What people blocked in Chat shared is left out here as in the tray. */
  const withoutBlocked = async (read: SharedInboxRead): Promise<SharedInboxRead> => {
    if (!blocked || read.status !== "ok" || !read.notifications.some(({ actor }) => actor))
      return read;
    const isBlocked = await blocked();
    return {
      ...read,
      notifications: read.notifications.filter(({ actor }) => !actor || !isBlocked(actor)),
    };
  };

  /**
   * The demo is made in the browser before its first answer, which on a slow device takes longer
   * than the reader waits for one. A pod that can't be opened fails in the read itself.
   */
  const opening = session.mode === "demo" ? session.made : undefined;

  const load = (): Promise<SharedInboxRead> => {
    pending?.controller.abort();
    const controller = new AbortController();
    const version = inboxVersion;
    const transport =
      (fetchImpl: typeof fetch): typeof fetch =>
      (input, init) => {
        controller.signal.throwIfAborted();
        const signal = init?.signal
          ? AbortSignal.any([controller.signal, init.signal])
          : controller.signal;
        return fetchImpl(input, { ...init, signal });
      };
    const start = () =>
      readSharedInbox({
        webId: session.webId,
        storageUrl: session.storageUrl,
        fetch: transport(session.fetch),
        ...(publicFetch ? { publicFetch: transport(publicFetch) } : {}),
        signal: controller.signal,
      });
    const promise = (opening ? opening().then(start, start) : start())
      .then(withoutBlocked)
      .catch((): SharedInboxRead => ({ status: "failed", reason: "network" }))
      .then((read) => {
        // A superseded read never replaces the snapshot of the read that superseded it.
        if (pending?.controller === controller) {
          pending = undefined;
          snapshot = read;
          readAt = Date.now();
          readVersion = version;
          for (const listener of listeners) listener();
        }
        return read;
      });
    pending = { controller, promise, version };
    return promise;
  };
  // A failed read is never reused: remounts, revalidations and current() read again.
  const fresh = () =>
    snapshot !== undefined &&
    snapshot.status !== "failed" &&
    readVersion === inboxVersion &&
    Date.now() - readAt < INBOX_REFRESH_MS;
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void load(), CHANGE_DEBOUNCE_MS);
  };
  const changed = (url: string) => {
    const inbox = snapshot?.status === "ok" ? snapshot.inbox : undefined;
    if (url === profileUrl || (inbox !== undefined && (url === inbox || within(inbox, url))))
      later();
    else if (within(url, inbox ?? session.storageUrl) && !fresh()) later();
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      if (listeners.size === 1) {
        const stops = [
          session.subscribe(changed),
          onBlockedListChange(later),
          onInboxChange(() => void load()),
        ];
        detach = () => {
          for (const stop of stops) stop();
        };
        if (!pending && !fresh()) void load();
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size) return;
        detach?.();
        detach = undefined;
        clearTimeout(timer);
      };
    },
    refresh: load,
    current: () =>
      (pending?.version === inboxVersion ? pending.promise : undefined) ??
      (fresh() ? Promise.resolve(snapshot as SharedInboxRead) : load()),
  };
}
