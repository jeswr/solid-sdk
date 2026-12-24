// AUTHORED-BY Claude Opus 5.5
"use client";
import { toast } from "@jeswr/suite-ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { useOptionalAccounts } from "@/shell/session/accounts-context";
import { useOptionalPreferences } from "@/shell/settings/preferences";
import { useConnectionState } from "@/shell/sync/connection-state";
import type { NoteLocation } from "../lib/model/note";
import type { NoteColour } from "../lib/model/prefs";
import type { NoteChanges, NotesStore, StoredNote } from "../lib/model/store";
import {
  drainCaptureQueue,
  enqueueCapture,
  listQueuedCaptures,
  type QueuedCapture,
  queuedCaptureNote,
  removeQueuedCapture,
} from "../lib/offline/capture-queue";
import type { NoteCopies, NoteCopy } from "../lib/offline/copies";
import {
  isNetworkFailure,
  notesOnDevice,
  notesSnapshotKey,
  purgeStaleNotesSnapshots,
  readNotesSnapshot,
  writeNotesSnapshot,
} from "../lib/offline/snapshot";
import type { useNotes } from "./use-notes";

type NotesList = ReturnType<typeof useNotes>;
export type NotesListView = NotesList & { fromDevice: boolean };
type Create = (
  input: NoteChanges,
  pinned: boolean,
  colour: NoteColour,
  key?: string,
) => Promise<StoredNote>;

/** First wait before sending a capture again whose create got no answer while online. */
export const CAPTURE_RETRY_MS = 2_000;
/** Wait before the lists are read a second time when the first failed although online. */
const RELOAD_MS = 1_000;
export const CAPTURE_RETRY_MAX_MS = 60_000;
const DRAIN_LOCK = "suite.notes.capture-drain";

function deviceStorage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

/**
 * Offline-first Notes: the most recent notes are kept on this device and shown when the pod
 * can't be reached, and quick captures made without a connection wait here until it returns.
 */
export function useNotesOffline(options: {
  session: PodSession;
  store: NotesStore;
  lists: Record<NoteLocation, NotesList>;
  create: Create;
  refresh: () => Promise<unknown>;
  copies?: NoteCopies | undefined;
}) {
  const { session, store, lists, refresh, copies } = options;
  const connection = useConnectionState();
  const online = connection === "online";
  const latestOnline = useRef(online);
  latestOnline.current = online;
  const createRef = useRef(options.create);
  createRef.current = options.create;
  const accounts = useOptionalAccounts();
  const preferences = useOptionalPreferences();
  // Settings > Offline: without a settings provider (previews, fixtures) the copy is kept.
  const keepCopy = preferences ? preferences.preferences.offline : true;
  // Until the account's settings have loaded, nothing new is written.
  const writeCopy = preferences ? preferences.ready && preferences.preferences.offline : true;
  const dropCopy = !!preferences?.ready && !preferences.preferences.offline;
  const storage = useMemo(deviceStorage, []);
  const account = useMemo(
    () => ({ webId: session.webId, podRoot: session.storageUrl }),
    [session.webId, session.storageUrl],
  );
  const { active, archived, trashed } = lists;
  const failed =
    active.error !== undefined || archived.error !== undefined || trashed.error !== undefined;
  // Read when a load fails, so a connection lost mid-session shows the latest saved copy.
  const snapshot = useMemo(
    () => (failed && keepCopy ? readNotesSnapshot(storage, account) : undefined),
    [storage, account, failed, keepCopy],
  );
  useEffect(() => {
    if (!dropCopy) return;
    try {
      storage?.removeItem(notesSnapshotKey(account.webId, account.podRoot));
    } catch {
      /* Unavailable storage holds no copy. */
    }
  }, [storage, account, dropCopy]);
  useEffect(() => {
    if (!writeCopy || !active.data || !archived.data || !trashed.data || failed) return;
    writeNotesSnapshot(
      storage,
      account,
      [...active.data, ...archived.data, ...trashed.data],
      new Date(),
    );
  }, [storage, account, active.data, archived.data, trashed.data, failed, writeCopy]);

  // The shell removes the copy at sign-out; this also drops copies an older build left behind.
  // Only a settled account list counts: one still loading would drop every other account's copy.
  useEffect(() => {
    if (accounts?.status !== "ready") return;
    purgeStaleNotesSnapshots(storage, [
      session.webId,
      ...accounts.accounts.map((item) => item.webId),
    ]);
  }, [accounts, storage, session.webId]);

  // The recent notes show at once; the rest are in a database that takes a moment to open.
  const [older, setOlder] = useState<readonly NoteCopy[]>([]);
  const partial = !!snapshot && snapshot.total > snapshot.notes.length;
  useEffect(() => {
    if (!partial || !copies) return;
    let alive = true;
    void copies.load().then((kept) => {
      if (alive) setOlder(kept);
    });
    return () => {
      alive = false;
      setOlder([]);
    };
  }, [partial, copies]);
  const device = useMemo(
    () => snapshot && notesOnDevice(snapshot, partial ? older : []),
    [snapshot, partial, older],
  );
  const view = (list: NotesList, location: NoteLocation): NotesListView =>
    list.error !== undefined && device && isNetworkFailure(list.error)
      ? {
          ...list,
          data: device.notes.filter((note) => note.location === location),
          loading: false,
          error: undefined,
          fromDevice: true,
        }
      : { ...list, fromDevice: false };
  const views = {
    active: view(active, "active"),
    archived: view(archived, "archived"),
    trashed: view(trashed, "trashed"),
  };
  const fromDevice =
    views.active.fromDevice || views.archived.fromDevice || views.trashed.fromDevice
      ? snapshot?.savedAt
      : undefined;
  // Leaving the device copy as soon as the pod is reachable again. A read that began without a
  // connection can fail just after it is back, so one that fails online is tried once more.
  const loaded = !failed && active.data !== undefined;
  const waiting = fromDevice !== undefined;
  const tries = useRef(0);
  useEffect(() => {
    if (!online || loaded) tries.current = 0;
  }, [online, loaded]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a reconnect or a failure starts this
  useEffect(() => {
    if (!online || !waiting || tries.current > 1) return;
    const timer = setTimeout(() => void refresh(), tries.current++ ? RELOAD_MS : 0);
    return () => clearTimeout(timer);
  }, [online, waiting]);

  const [queued, setQueued] = useState<QueuedCapture[]>(() =>
    storage ? listQueuedCaptures(storage, session.webId) : [],
  );
  const reload = useCallback(() => {
    if (storage) setQueued(listQueuedCaptures(storage, session.webId));
  }, [storage, session.webId]);
  useEffect(() => {
    // Another tab may have queued or sent captures.
    window.addEventListener("storage", reload);
    return () => window.removeEventListener("storage", reload);
  }, [reload]);

  const draining = useRef(false);
  const [sending, setSending] = useState(false);
  const retryDelay = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const drainRef = useRef<(retryFailed?: boolean) => Promise<void>>(async () => {});
  /** Send again later, backing off, when a create got no answer although the device is online. */
  const scheduleRetry = useCallback(() => {
    clearTimeout(retryTimer.current);
    retryDelay.current = Math.min(retryDelay.current * 2 || CAPTURE_RETRY_MS, CAPTURE_RETRY_MAX_MS);
    retryTimer.current = setTimeout(() => {
      if (latestOnline.current) void drainRef.current();
    }, retryDelay.current);
  }, []);
  useEffect(() => () => clearTimeout(retryTimer.current), []);
  const drain = useCallback(
    async (retryFailed = false) => {
      if (!storage || draining.current) return;
      draining.current = true;
      setSending(true);
      try {
        const run = async () => {
          const result = await drainCaptureQueue({
            storage,
            webId: session.webId,
            create: (entry) => createRef.current(entry.input, entry.pinned, entry.colour, entry.id),
            unreachable: isNetworkFailure,
            retryFailed,
          });
          if (result.created)
            toast.success(
              result.created === 1
                ? "A note saved on this device was added to your notes"
                : `${result.created} notes saved on this device were added to your notes`,
            );
          if (result.failed)
            toast.error("Some notes saved on this device couldn't be added to your notes");
          if (result.stopped && latestOnline.current) scheduleRetry();
          else retryDelay.current = 0;
        };
        // One tab sends at a time. The lock may be held by another tab's drain or by a Discard
        // (review F5): try again soon rather than leave this tab's captures until a reload.
        const locks = globalThis.navigator?.locks;
        if (locks)
          await locks.request(
            `${DRAIN_LOCK}\u0000${session.webId}`,
            { ifAvailable: true },
            (lock) => (lock ? run() : latestOnline.current ? scheduleRetry() : undefined),
          );
        else await run();
      } finally {
        draining.current = false;
        setSending(false);
        reload();
      }
    },
    [storage, session.webId, reload, scheduleRetry],
  );
  drainRef.current = drain;
  // Send waiting captures on reconnect, and after every load in which the pod answered.
  useEffect(() => {
    if (online && !failed && active.data) void drain();
  }, [online, failed, active.data, drain]);

  /** Create a captured note, or keep it on this device when the pod can't be reached. */
  const capture = async (input: NoteChanges, pinned: boolean, colour: NoteColour) => {
    const id = crypto.randomUUID();
    if (latestOnline.current) {
      try {
        return await createRef.current(input, pinned, colour, id);
      } catch (error) {
        if (!isNetworkFailure(error)) throw error;
      }
    }
    if (!storage) throw new Error("This device can't keep notes while you're offline");
    const entry = enqueueCapture(
      storage,
      {
        id,
        webId: session.webId,
        input: {
          title: input.title ?? "",
          body: input.body ?? "",
          labels: [...(input.labels ?? [])],
        },
        pinned,
        colour,
        queuedAt: new Date().toISOString(),
      },
      // The device copy can be read again from the pod; a capture can't.
      () => storage.removeItem(notesSnapshotKey(account.webId, account.podRoot)),
    );
    reload();
    // Online, the create may have landed with only its answer lost: try again soon.
    if (latestOnline.current) scheduleRetry();
    toast.success("Saved on this device. It will be added to your notes when you're back online.");
    return queuedCaptureNote(entry, store.containers.active);
  };

  const discard = async (entry: QueuedCapture) => {
    // A capture being sent can't be taken back; Discard is disabled meanwhile in this tab.
    if (!storage || draining.current) return;
    // Another tab may be sending the queue: Discard takes the same lock, so the drain's
    // re-check before each create and this removal never overlap (review D4).
    const locks = globalThis.navigator?.locks;
    const remove = () => {
      removeQueuedCapture(storage, entry);
      return true;
    };
    let removed: boolean;
    try {
      removed = locks
        ? await locks.request(
            `${DRAIN_LOCK}\u0000${session.webId}`,
            { ifAvailable: true },
            (lock) => (lock ? remove() : false),
          )
        : remove();
    } catch {
      // The browser refused the lock: nothing was removed (review F5).
      toast.error("This note couldn't be discarded. Try again.");
      return;
    }
    if (!removed) {
      toast.error("This note is being added to your notes right now, so it can't be discarded.");
      return;
    }
    reload();
    toast.success("Note discarded", {
      action: {
        label: "Undo",
        onClick: () => {
          const { version: _version, error: _error, ...rest } = entry;
          enqueueCapture(storage, rest);
          reload();
        },
      },
    });
  };

  return {
    lists: views,
    writeCopy,
    dropCopy,
    fromDevice,
    missing: fromDevice === undefined ? 0 : (device?.missing ?? 0),
    queued,
    sending,
    queuedNotes: queued.map((entry) => queuedCaptureNote(entry, store.containers.active)),
    capture,
    retryQueued: () => drain(true),
    discardQueued: discard,
  };
}
