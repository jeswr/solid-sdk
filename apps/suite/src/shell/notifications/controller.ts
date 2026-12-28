// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import { OLD_NOTIFICATION_DAYS } from "@jeswr/pod-access/notify";
import type { UndoEntry } from "@jeswr/suite-sdk/undo";
import {
  type AccessDecider,
  type AccessDecision,
  dismissNotification,
  markNotificationsRead,
  mergeNotifications,
  type NotificationOverlay,
  type NotificationSource,
  type OlderNotifications,
  reconcileReadIds,
  type SuiteNotification,
  unreadCount,
} from "../lib/notifications-model";
import type { NotificationDismissals, NotificationReadState } from "./read-state";

export interface NotificationsSnapshot {
  items: SuiteNotification[];
  unread: number;
  loading: boolean;
  coreReady: boolean;
  error: string | null;
  /** What the sources hold but don't list; null when that is everything. */
  older: OlderNotifications | null;
  /** Whether old notifications can be cleared here. */
  clearable: boolean;
}
/** Old notifications that one source can delete for good. */
export interface FoundOld {
  source: string;
  urls: string[];
  /** There may be more once these are gone. */
  truncated: boolean;
  /** Set when the person has not read them on this device: what to show before asking. */
  unread?: SuiteNotification[];
}
/** How many more pages `findOld` lists in one go to reach the old notifications. */
export const OLD_PAGES = 10;
/** Tray actions stay undoable from anywhere for a few minutes, not for hours. */
export const NOTIFICATION_UNDO_MS = 5 * 60_000;
/** How long one source may take before the others stop waiting for it. */
export const SOURCE_DEADLINE_MS = 20_000;
/** Persisting an undo failed before any local state changed, so the entry can run again. */
export class RetryableUndoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RetryableUndoError";
  }
}
export const isRetryableUndoError = (error: unknown) => error instanceof RetryableUndoError;
/** Lists one source, giving up at the deadline even if the source ignores its signal. */
async function listWithin(
  source: NotificationSource,
  signal: AbortSignal,
): Promise<readonly SuiteNotification[]> {
  const own = new AbortController();
  const superseded = () => own.abort(signal.reason);
  signal.addEventListener("abort", superseded, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const reason = new DOMException("Notifications took too long to load", "TimeoutError");
      reject(reason);
      own.abort(reason);
    }, SOURCE_DEADLINE_MS);
  });
  try {
    return await Promise.race([source.list(own.signal), deadline]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", superseded);
  }
}

/** Account-scoped async boundary: source results and mutations cannot update another account. */
export function createNotificationsController(
  sources: readonly NotificationSource[],
  decider?: AccessDecider,
  onNew: (notification: SuiteNotification) => void = () => {},
  readState?: NotificationReadState,
  dismissals?: NotificationDismissals,
) {
  let snapshot: NotificationsSnapshot = {
    items: [],
    unread: 0,
    loading: true,
    coreReady: false,
    error: null,
    older: null,
    clearable: sources.some((source) => source.cleaner),
  };
  let coreReady = false;
  let overlay: NotificationOverlay = {
    read: readState?.load() ?? new Set(),
    dismissed: dismissals?.load() ?? new Set(),
  };
  /** Explicit local unread intent, with the source's own flag when it was set. */
  const readOverrides = new Map<string, { value: boolean; base: boolean }>();
  /** Ids whose latest markRead is still in flight, so an undone write cannot report a stale error. */
  const inflight = new Map<string, number>();
  let writes = 0;
  let lifetime = 0;
  const outcomes = new Map<string, string>();
  /** Each source's last good listing: a failure keeps showing it. */
  const results = new Map<string, readonly SuiteNotification[]>();
  const listeners = new Set<() => void>();
  let request: AbortController | undefined;
  let revision = 0;
  /** Sources that have listed once. Their first listing is history, not news. */
  const listed = new Set<string>();
  const seen = new Set<string>();
  /** In source order, so what is shown never depends on which source answered first. */
  const listings = () => sources.flatMap((source) => [results.get(source.id) ?? []]);
  const publish = (loading: boolean, error: string | null) => {
    const items = mergeNotifications(listings(), overlay).map((item) => ({
      ...item,
      read: readOverrides.get(item.id)?.value ?? item.read,
      ...(outcomes.has(item.id) ? { outcome: outcomes.get(item.id) ?? "" } : {}),
    }));
    const left = sources.flatMap((source) => source.older?.() ?? []);
    snapshot = {
      ...snapshot,
      items,
      unread: unreadCount(items),
      loading,
      coreReady,
      error,
      older: left.length
        ? {
            more: left.some(({ more }) => more),
            overflowing: left.some(({ overflowing }) => overflowing),
          }
        : null,
    };
    for (const listener of listeners) listener();
  };
  /** Takes in one source's listing: local intent it has caught up with is dropped. */
  const accept = (source: NotificationSource, items: readonly SuiteNotification[]) => {
    results.set(source.id, items);
    // Drop local unread intent once its item is gone or its source's flag changed since.
    const reported = new Map(
      listings()
        .flat()
        .map((item) => [item.id, item.read]),
    );
    for (const [id, { base }] of readOverrides)
      if (reported.get(id) !== base) readOverrides.delete(id);
    // A listing that leaves some out says nothing about the ones it leaves out.
    const forgotten = source.older?.()
      ? undefined
      : dismissals?.prune(
          source.id,
          items.map((item) => item.id),
        );
    overlay = {
      read: reconcileReadIds(overlay.read, listings()),
      dismissed: new Set(
        [...overlay.dismissed].filter((id) => reported.has(id) || !forgotten?.has(id)),
      ),
    };
  };
  /** Sources whose last listing left some out: the newest it held. Older ones that turn up later
   * were there all along. */
  const newest = new Map<string, number>();
  const announce = (source: NotificationSource, items: readonly SuiteNotification[]) => {
    const own = new Set(items.map((item) => item.id));
    const before = newest.get(source.id) ?? Number.NEGATIVE_INFINITY;
    for (const item of snapshot.items) {
      if (!own.has(item.id)) continue;
      if (
        listed.has(source.id) &&
        !seen.has(item.id) &&
        !item.read &&
        item.createdAt.getTime() >= before
      )
        onNew(item);
      seen.add(item.id);
    }
    listed.add(source.id);
    if (source.older?.())
      newest.set(source.id, Math.max(before, ...items.map((item) => item.createdAt.getTime())));
    else newest.delete(source.id);
  };
  /** Returns the completed listing's revision, or false when superseded. */
  const refresh = async (): Promise<number | false> => {
    const current = ++revision;
    request?.abort();
    const controller = new AbortController();
    request = controller;
    coreReady = false;
    publish(true, null);
    let failed = false;
    // Each source shows as soon as it answers; one that hangs holds up only itself.
    const list = async (source: NotificationSource, retry = source.retryOnTimeout) => {
      try {
        const items = await listWithin(source, controller.signal);
        if (controller.signal.aborted) return;
        accept(source, items);
        publish(snapshot.loading, snapshot.error);
        announce(source, items);
      } catch (error) {
        // Keep the last good items. A cold request listing can time out while its
        // code loads. Retry just that source, still bound to this account and refresh.
        if (!source.optional) failed = true;
        else if (
          retry &&
          !controller.signal.aborted &&
          error instanceof DOMException &&
          error.name === "TimeoutError"
        )
          void list(source, false);
      }
    };
    await Promise.all(sources.map((source) => list(source)));
    if (controller.signal.aborted || current !== revision) return false;
    coreReady = !failed;
    publish(false, failed ? "Couldn't load all notifications. Try again." : null);
    return current;
  };
  const markRead = async (ids: string[]) => {
    const currentLifetime = lifetime;
    const write = ++writes;
    for (const id of ids) {
      readOverrides.delete(id);
      inflight.set(id, write);
    }
    overlay = markNotificationsRead(overlay, ids);
    // Save before publishing or awaiting a source: opening an item can navigate immediately.
    // Keep these receipts even after a source confirms the in-memory overlay.
    readState?.save(overlay.read);
    publish(snapshot.loading, snapshot.error);
    const responses = await Promise.allSettled(
      sources.map((source) => {
        const owned = ids.filter((id) => results.get(source.id)?.some((item) => item.id === id));
        return owned.length ? source.markRead?.(owned) : undefined;
      }),
    );
    // An undo during the write retires it: its late rejection is not news.
    const current = ids.some((id) => inflight.get(id) === write);
    for (const id of ids) if (inflight.get(id) === write) inflight.delete(id);
    if (
      current &&
      currentLifetime === lifetime &&
      responses.some((response) => response.status === "rejected")
    )
      publish(
        snapshot.loading,
        "Couldn't save the read status. Your read items are kept on this device. Retry to save them.",
      );
  };
  /** Lists more of what the sources left out. Returns how many more there are to see. */
  const showOlder = async () => {
    const before = snapshot.items.length;
    for (const source of sources) if (source.older?.()?.more) source.showOlder?.();
    await refresh();
    return Math.max(0, snapshot.items.length - before);
  };
  /** What the sources can delete of the notifications `accepts` lets through. */
  const deletable = async (accepts: (id: string) => boolean, signal: AbortSignal) => {
    const found = await Promise.all(
      sources.map(async ({ id, cleaner }) => {
        const old = await cleaner?.find(accepts, signal);
        return old ? [{ source: id, ...old }] : [];
      }),
    );
    return found.flat();
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh: async () => {
      // A superseded refresh must not retry: its write can announce a change, which starts
      // another refresh that supersedes this one again (a microtask loop that hangs the page).
      const current = await refresh();
      if (current === false || current !== revision) return false;
      // Retry pending read writes too, including sources that previously failed.
      if (overlay.read.size) await markRead([...overlay.read]);
      return current === revision && !request?.signal.aborted;
    },
    /** Another tab of this account changed what is read or dismissed: show the same here. */
    sync() {
      const read = readState?.load() ?? overlay.read;
      for (const id of read) readOverrides.delete(id);
      overlay = {
        read: reconcileReadIds(read, listings()),
        dismissed: dismissals?.load() ?? overlay.dismissed,
      };
      publish(snapshot.loading, snapshot.error);
    },
    showOlder,
    /**
     * Finds the notifications `clearOld` may delete: old, and only news. First the ones read on this
     * device. When it knows of none, as on a new device, the ones that the tray lists: they come
     * with `unread`, to be shown before the person decides.
     */
    async findOld(signal: AbortSignal): Promise<FoundOld[]> {
      const read = new Set([...(readState?.load() ?? []), ...overlay.read]);
      for (const [id, { value }] of readOverrides) if (!value) read.delete(id);
      const before = Date.now() - OLD_NOTIFICATION_DAYS * 86_400_000;
      const listed = () =>
        new Map(
          snapshot.items
            .filter(({ id, createdAt }) => !read.has(id) && createdAt.getTime() < before)
            .map((item) => [item.id, item]),
        );
      const known: FoundOld[] = await deletable((id) => read.has(id), signal);
      if (known.some(({ urls }) => urls.length)) {
        const more = listed().size > 0;
        return known
          .filter(({ urls, truncated }) => urls.length || truncated)
          .map((found) => ({ ...found, truncated: found.truncated || more }));
      }
      if (!known.length) return [];
      // The oldest come last, so list on until there are no more, or for so many pages.
      for (let page = 0; page < OLD_PAGES && snapshot.older?.more; page += 1) {
        await showOlder();
        signal.throwIfAborted();
        if (snapshot.error) throw new Error(snapshot.error);
      }
      const shown = listed();
      const unlisted = snapshot.older?.more === true;
      return (await deletable((id) => shown.has(id), signal)).flatMap(({ source, ...old }) => {
        // Never more than what is shown.
        const unread = old.urls.flatMap((url) => shown.get(url) ?? []);
        const truncated = unlisted || (old.truncated && unread.length > 0);
        if (!unread.length && !truncated) return [];
        return [{ source, urls: unread.map(({ id }) => id), truncated, unread }];
      });
    },
    /** Deletes what `findOld` found, for good, and lists again. */
    async clearOld(found: readonly Pick<FoundOld, "source" | "urls">[], signal: AbortSignal) {
      const results = await Promise.all(
        found.map(({ source, urls }) =>
          sources.find(({ id }) => id === source)?.cleaner?.clear(urls, signal),
        ),
      );
      void refresh();
      return {
        cleared: results.flatMap((result) => result?.cleared ?? []).length,
        kept: results.flatMap((result) => result?.kept ?? []).length,
      };
    },
    markRead: (id: string) => markRead([id]),
    markManyRead: (ids: readonly string[]) => markRead([...ids]),
    markAllRead(pushUndo?: (entry: Omit<UndoEntry, "scope">) => void, only?: readonly string[]) {
      const ids = snapshot.items
        .filter((item) => !item.read && (!only || only.includes(item.id)))
        .map((item) => item.id);
      if (!ids.length) return Promise.resolve();
      const previousRead = new Set(overlay.read);
      const currentLifetime = lifetime;
      const operation = markRead(ids);
      const settled = () => {
        if (currentLifetime !== lifetime) throw new Error("Notification session changed");
      };
      pushUndo?.({
        label: `Marked ${ids.length} ${ids.length === 1 ? "notification" : "notifications"} as read`,
        expiresAt: Date.now() + NOTIFICATION_UNDO_MS,
        async undo(signal) {
          signal.throwIfAborted();
          settled();
          const restored = ids.filter((id) => !previousRead.has(id));
          // Persist first: a failure leaves every local flag as it was, so the entry can retry.
          const responses = await Promise.allSettled(
            sources.map((source) => {
              const owned = restored.filter((id) =>
                results.get(source.id)?.some((item) => item.id === id),
              );
              return owned.length ? source.markUnread?.(owned) : undefined;
            }),
          );
          if (responses.some((response) => response.status === "rejected"))
            throw new RetryableUndoError("Couldn't save the unread status");
          signal.throwIfAborted();
          settled();
          // Sources only support markRead. Explicit local unread intent must survive refreshes.
          const reported = new Map<string, boolean>();
          for (const items of listings())
            for (const item of items) reported.set(item.id, item.read);
          for (const id of ids) {
            inflight.delete(id);
            readOverrides.set(id, { value: false, base: reported.get(id) ?? false });
          }
          overlay = {
            ...overlay,
            read: new Set(
              [...overlay.read].filter((id) => !ids.includes(id) || previousRead.has(id)),
            ),
          };
          readState?.remove?.(new Set(restored));
          publish(snapshot.loading, snapshot.error);
        },
        async redo(signal) {
          signal.throwIfAborted();
          settled();
          await markRead(ids);
        },
      });
      return operation;
    },
    dismiss(id: string): Omit<UndoEntry, "scope"> | undefined {
      if (!snapshot.items.some((item) => item.id === id)) return;
      const currentLifetime = lifetime;
      const hide = () => {
        overlay = dismissNotification(overlay, id);
        dismissals?.save(
          id,
          sources
            .filter((source) => results.get(source.id)?.some((item) => item.id === id))
            .map((source) => source.id),
        );
      };
      hide();
      publish(snapshot.loading, snapshot.error);
      return {
        label: "Notification dismissed",
        expiresAt: Date.now() + NOTIFICATION_UNDO_MS,
        async undo(signal) {
          signal.throwIfAborted();
          if (currentLifetime !== lifetime) throw new Error("Notification session changed");
          overlay = {
            ...overlay,
            dismissed: new Set([...overlay.dismissed].filter((other) => other !== id)),
          };
          dismissals?.remove(id);
          publish(snapshot.loading, snapshot.error);
        },
        async redo(signal) {
          signal.throwIfAborted();
          if (currentLifetime !== lifetime) throw new Error("Notification session changed");
          hide();
          publish(snapshot.loading, snapshot.error);
        },
      };
    },
    async decide(id: string, decision: AccessDecision) {
      const item = snapshot.items.find((item) => item.id === id);
      if (!item?.request || !decider)
        throw new Error("Access decisions aren't available for this request.");
      if (decision.approve && !item.request.roles.some((role) => role === decision.role))
        throw new Error("Choose one of the requested roles.");
      await decider.decide(item.request, decision);
      outcomes.set(
        id,
        decision.approve
          ? `Approved for ${decision.role.charAt(0).toUpperCase() + decision.role.slice(1)}`
          : "Denied",
      );
      await markRead([id]);
      publish(snapshot.loading, snapshot.error);
    },
    stop() {
      ++lifetime;
      ++revision;
      readOverrides.clear();
      inflight.clear();
      request?.abort();
    },
  };
}
export type NotificationsController = ReturnType<typeof createNotificationsController>;
