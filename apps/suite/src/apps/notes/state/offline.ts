// AUTHORED-BY Claude Opus 5.5
"use client";
import { toast } from "@jeswr/suite-ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { useOptionalAccounts } from "@/shell/session/accounts-context";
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
import {
  isNetworkFailure,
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
}) {
  const { session, store, lists, refresh } = options;
  const connection = useConnectionState();
  const online = connection === "online";
  const latestOnline = useRef(online);
  latestOnline.current = online;
  const createRef = useRef(options.create);
  createRef.current = options.create;
  const accounts = useOptionalAccounts();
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
    () => (failed ? readNotesSnapshot(storage, account) : undefined),
    [storage, account, failed],
  );
  useEffect(() => {
    if (!active.data || !archived.data || !trashed.data || failed) return;
    writeNotesSnapshot(
      storage,
      account,
      [...active.data, ...archived.data, ...trashed.data],
      new Date(),
    );
  }, [storage, account, active.data, archived.data, trashed.data, failed]);

  // The shell does not announce sign-out to Notes: drop copies of accounts that are gone.
  useEffect(() => {
    if (!accounts) return;
    purgeStaleNotesSnapshots(storage, [
      session.webId,
      ...accounts.accounts.map((item) => item.webId),
    ]);
  }, [accounts, storage, session.webId]);

  const view = (list: NotesList, location: NoteLocation): NotesListView =>
    list.error !== undefined && snapshot && isNetworkFailure(list.error, online)
      ? {
          ...list,
          data: snapshot.notes.filter((note) => note.location === location),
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
  // Leaving the device copy as soon as the pod is reachable again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only a reconnect triggers this refresh
  useEffect(() => {
    if (online && fromDevice) void refresh();
  }, [online]);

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
  const drain = useCallback(
    async (retryFailed = false) => {
      if (!storage || draining.current) return;
      draining.current = true;
      try {
        const result = await drainCaptureQueue({
          storage,
          webId: session.webId,
          create: (entry) => createRef.current(entry.input, entry.pinned, entry.colour, entry.id),
          unreachable: (error) => isNetworkFailure(error, latestOnline.current),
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
      } finally {
        draining.current = false;
        reload();
      }
    },
    [storage, session.webId, reload],
  );
  // Send waiting captures on reconnect, and whenever the pod answers again.
  useEffect(() => {
    if (online && !failed) void drain();
  }, [online, failed, drain]);

  /** Create a captured note, or keep it on this device when the pod can't be reached. */
  const capture = async (input: NoteChanges, pinned: boolean, colour: NoteColour) => {
    const id = crypto.randomUUID();
    if (latestOnline.current) {
      try {
        return await createRef.current(input, pinned, colour, id);
      } catch (error) {
        if (!isNetworkFailure(error, latestOnline.current)) throw error;
      }
    }
    if (!storage) throw new Error("This device can't keep notes while you're offline");
    const entry = enqueueCapture(storage, {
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
    });
    reload();
    toast.success("Saved on this device. It will be added to your notes when you're back online.");
    return queuedCaptureNote(entry, store.containers.active);
  };

  const discard = (entry: QueuedCapture) => {
    if (!storage) return;
    removeQueuedCapture(storage, entry);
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
    fromDevice,
    queued,
    queuedNotes: queued.map((entry) => queuedCaptureNote(entry, store.containers.active)),
    capture,
    retryQueued: () => drain(true),
    discardQueued: discard,
  };
}
