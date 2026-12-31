// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
"use client";
import { toast } from "@jeswr/suite-ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { useOptionalAccounts } from "@/shell/session/accounts-context";
import { useOptionalPreferences } from "@/shell/settings/preferences";
import { useConnectionState } from "@/shell/sync/connection-state";
import { NoteCaptureUncertainError } from "../lib/model/errors";
import type { NoteLocation } from "../lib/model/note";
import type { NoteColour } from "../lib/model/prefs";
import type { CaptureKey, NoteChanges, NotesStore, StoredNote } from "../lib/model/store";
import { listCaptureDrafts } from "../lib/offline/capture-drafts";
import {
  drainCaptureQueue,
  enqueueCapture,
  listQueuedCaptures,
  type QueuedCapture,
  type QueuedPicture,
  queuedCaptureNote,
  removeQueuedCapture,
  restoreQueuedCapture,
  updateQueuedCapture,
} from "../lib/offline/capture-queue";
import type { NoteCopies, NoteCopy } from "../lib/offline/copies";
import { createPictureStore, sendPictures } from "../lib/offline/pictures";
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
  key: CaptureKey,
  saved?: StoredNote,
) => Promise<StoredNote>;

/** First wait before sending a capture again whose create got no answer while online. */
export const CAPTURE_RETRY_MS = 2_000;
/** First wait before the lists are read again when reading them failed although online. */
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
  const accounts = useOptionalAccounts();
  const connected = connection === "online" && !accounts?.unverified;
  // The phone can answer a folder read from the last visit. That answer can be older
  // than this device's last acknowledged write, even an empty list before a first PUT.
  // Keep the Notes copy until a fresh read completes with a checked sign-in.
  const savedOnly = session.mode !== "demo" && !connected;
  const [recheck, setRecheck] = useState(savedOnly);
  const cached = savedOnly || recheck;
  useEffect(() => {
    if (savedOnly) {
      setRecheck(true);
      return;
    }
    if (!recheck) return;
    let current = true;
    // Each list reports its own error. A network failure goes on to the retry below.
    void refresh().finally(() => {
      if (current) setRecheck(false);
    });
    return () => {
      current = false;
    };
  }, [savedOnly, recheck, refresh]);
  const online = connected && !cached;
  const latestOnline = useRef(online);
  latestOnline.current = online;
  const createRef = useRef(options.create);
  createRef.current = options.create;
  const preferences = useOptionalPreferences();
  // Settings > Offline: without a settings provider (previews, fixtures) the copy is kept.
  const keepCopy = preferences ? preferences.preferences.offline : true;
  // Until the account's settings have loaded, nothing new is written.
  const writeCopy =
    !cached && (!preferences || (preferences.ready && preferences.preferences.offline));
  const dropCopy = !!preferences?.ready && !preferences.preferences.offline;
  const storage = useMemo(deviceStorage, []);
  const account = useMemo(
    () => ({ webId: session.webId, podRoot: session.storageUrl }),
    [session.webId, session.storageUrl],
  );
  const { active, archived, trashed } = lists;
  // A list that is being read again has no error meanwhile: its last one still counts, so that
  // the device copy stays on the screen until the pod has answered.
  const lastErrors = useRef<Partial<Record<NoteLocation, unknown>>>({});
  const errorOf = (location: NoteLocation) => {
    const list = lists[location];
    if (list.error !== undefined || list.data !== undefined)
      lastErrors.current[location] = list.error;
    return lastErrors.current[location];
  };
  const errors = {
    active: errorOf("active"),
    archived: errorOf("archived"),
    trashed: errorOf("trashed"),
  };
  const failed = Object.values(errors).some((error) => error !== undefined);
  // Read when a load fails, so a connection lost mid-session shows the latest saved copy.
  const snapshot = useMemo(
    () => ((cached || failed) && keepCopy ? readNotesSnapshot(storage, account) : undefined),
    [storage, account, failed, keepCopy, cached],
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
    device && (isNetworkFailure(errors[location]) || (cached && errors[location] === undefined))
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
  // Leaving the device copy, or the failure when there was none, as soon as the pod is reachable
  // again: notes waiting on this device are sent once a load answers. Reads can go on failing for
  // a while after the connection is back, so they are tried until one succeeds, ever less often.
  const waiting = Object.values(errors).some(isNetworkFailure);
  const latestRefresh = useRef(refresh);
  latestRefresh.current = refresh;
  useEffect(() => {
    if (!online || !waiting) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const readIn = (wait: number) => {
      timer = setTimeout(async () => {
        await latestRefresh.current();
        if (!stopped) readIn(Math.min(wait * 2 || RELOAD_MS, CAPTURE_RETRY_MAX_MS));
      }, wait);
    };
    readIn(0);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [online, waiting]);

  const [waitingNotes, setWaitingNotes] = useState<QueuedCapture[]>(() =>
    storage ? listQueuedCaptures(storage, session.webId) : [],
  );
  const reload = useCallback(() => {
    if (storage) setWaitingNotes(listQueuedCaptures(storage, session.webId));
  }, [storage, session.webId]);
  // One account can have used several storages: a note waits for the one it was written for.
  const [queued, elsewhere] = useMemo(() => {
    const here = (entry: QueuedCapture) => entry.podRoot === session.storageUrl;
    return [waitingNotes.filter(here), waitingNotes.filter((entry) => !here(entry))];
  }, [waitingNotes, session.storageUrl]);

  const pictures = useMemo(() => createPictureStore(session.webId), [session.webId]);
  /** Create a note whose pictures may still be on this device only. */
  const createWith = async (
    input: NoteChanges,
    kept: readonly QueuedPicture[],
    pinned: boolean,
    colour: NoteColour,
    key: CaptureKey,
    progress?: (pictures: QueuedPicture[]) => void,
  ) => {
    // An earlier save can have succeeded before its reply was lost. Check the
    // pod lists before sending any files, including after a move to Trash.
    const matches = [active, archived, trashed].flatMap(
      (list) => list.data?.filter((note) => note.instanceId === key.id) ?? [],
    );
    if (matches.length > 1) throw new NoteCaptureUncertainError();
    const [saved] = matches;
    if (saved) {
      // The first write may have landed before its pin and colour were saved.
      await createRef.current(input, pinned, colour, key, saved);
      tidyPictures(kept.map((picture) => picture.id));
      return saved;
    }
    if (!kept.length) return createRef.current(input, pinned, colour, key);
    const { html, missing } = await sendPictures(kept, {
      read: pictures.read,
      upload: (picture, id) => store.uploadImage(picture, id),
      ...(progress ? { progress } : {}),
    });
    const note = await createRef.current(
      { ...input, body: (input.body ?? "") + html },
      pinned,
      colour,
      key,
    );
    const noun = kept.some(({ voice }) => voice) ? "file" : "picture";
    if (missing && session.active?.() !== false)
      toast.error(
        missing === 1
          ? `A ${noun} for a note is no longer on this device. The note was added without it.`
          : `${missing} ${noun}s for a note are no longer on this device. The note was added without them.`,
      );
    tidyPictures(kept.map((picture) => picture.id));
    return note;
  };
  const createWithRef = useRef(createWith);
  createWithRef.current = createWith;
  /** Delete the pictures sent, and those left behind by notes that were discarded. */
  const tidyPictures = (sent: readonly string[]) => {
    const named = new Set<string>();
    try {
      for (const entry of storage ? listQueuedCaptures(storage, session.webId) : [])
        for (const picture of entry.pictures ?? []) named.add(picture.id);
      for (const { saved } of storage ? listCaptureDrafts(storage, session.webId) : [])
        for (const { picture } of saved.images ?? []) if (picture) named.add(picture);
    } catch {
      return;
    }
    void pictures.tidy(sent, named);
  };
  const latestTidy = useRef(tidyPictures);
  latestTidy.current = tidyPictures;
  useEffect(() => latestTidy.current([]), []);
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
            podRoot: session.storageUrl,
            create: (entry) =>
              createWithRef.current(
                entry.input,
                entry.pictures ?? [],
                entry.pinned,
                entry.colour,
                { id: entry.id, first: false },
                (sent) => {
                  // Whatever the drain writes about this entry next keeps the addresses too.
                  const changes = { pictures: sent, tries: undefined };
                  if (updateQueuedCapture(storage, entry, changes)) Object.assign(entry, changes);
                },
              ),
            unreachable: isNetworkFailure,
            answers: () =>
              session.fetch(store.containers.active, { method: "HEAD", redirect: "error" }).then(
                () => true,
                () => false,
              ),
            retryFailed,
          });
          if (session.active?.() === false) return;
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
    [storage, session, store, reload, scheduleRetry],
  );
  drainRef.current = drain;
  // Send waiting captures on reconnect, and after every load in which the pod answered.
  useEffect(() => {
    if (online && !failed && active.data) void drain();
  }, [online, failed, active.data, drain]);

  /** Create a captured note, or keep it on this device when the pod can't be reached. */
  const capture = async (
    input: NoteChanges,
    pinned: boolean,
    colour: NoteColour,
    kept: readonly QueuedPicture[] = [],
    /** The note's identity: asked again with the same one, the pod gets no second note. */
    suppliedId?: string,
    /** Only when the caller minted the id synchronously for this first attempt. */
    attempt?: "first",
  ) => {
    const id = suppliedId ?? crypto.randomUUID();
    const key = { id, first: suppliedId === undefined || attempt === "first" };
    let waitingPictures = kept;
    if (latestOnline.current) {
      try {
        return await createWith(input, kept, pinned, colour, key, (sent) => {
          waitingPictures = sent;
        });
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
        podRoot: session.storageUrl,
        input: {
          title: input.title ?? "",
          body: input.body ?? "",
          labels: [...(input.labels ?? [])],
        },
        pinned,
        colour,
        queuedAt: new Date().toISOString(),
        ...(waitingPictures.length ? { pictures: [...waitingPictures] } : {}),
      },
      // The device copy can be read again from the pod; a capture can't.
      () => storage.removeItem(notesSnapshotKey(account.webId, account.podRoot)),
    );
    reload();
    // Online, the create may have landed with only its answer lost: try again soon.
    if (session.active?.() !== false) {
      if (latestOnline.current) scheduleRetry();
      toast.success(
        "Saved on this device. It will be added to your notes when you're back online.",
      );
    }
    return queuedCaptureNote(entry, store.containers.active);
  };

  /**
   * Another tab may be sending the queue: this takes the same lock, so the drain's re-check
   * before each create and a change to the queue never overlap (review D4). False when it is busy.
   */
  const alone = async (change: () => void): Promise<boolean> => {
    const run = () => {
      change();
      return true;
    };
    const locks = globalThis.navigator?.locks;
    return locks
      ? await locks.request(`${DRAIN_LOCK}\u0000${session.webId}`, { ifAvailable: true }, (lock) =>
          lock ? run() : false,
        )
      : run();
  };

  /** The person chose to have a note that waits for another storage in this one. */
  const saveHere = async (entry: QueuedCapture) => {
    if (!storage) return;
    // The addresses of pictures already in the other storage are of no use here.
    const kept = entry.pictures?.map(({ src: _src, ...picture }) => picture);
    try {
      const moved = await alone(() => {
        if (
          session.active?.() === false ||
          !updateQueuedCapture(storage, entry, {
            podRoot: session.storageUrl,
            error: undefined,
            tries: undefined,
            ...(kept ? { pictures: kept } : {}),
          })
        )
          throw new Error("Couldn't change the storage for this note");
      });
      if (!moved) throw new Error("Another tab is sending notes");
    } finally {
      reload();
    }
    if (latestOnline.current) await drain();
  };

  const discard = async (entry: QueuedCapture) => {
    // A capture being sent can't be taken back; Discard is disabled meanwhile in this tab.
    if (!storage || draining.current) return;
    let removed: boolean;
    try {
      removed = await alone(() => {
        if (session.active?.() === false || !removeQueuedCapture(storage, entry))
          throw new Error("Couldn't remove this capture");
      });
    } catch {
      // The browser refused the lock, so the note may still be waiting here.
      reload();
      if (session.active?.() !== false) toast.error("This note couldn't be discarded. Try again.");
      return;
    }
    if (session.active?.() === false) return;
    if (!removed) {
      toast.error("This note is being added to your notes right now, so it can't be discarded.");
      return;
    }
    reload();
    toast.success("Note discarded", {
      action: {
        label: "Undo",
        onClick: () => {
          if (session.active?.() === false) return;
          try {
            restoreQueuedCapture(storage, entry);
            if (latestOnline.current) scheduleRetry();
          } catch {
            toast.error("Couldn't restore this note on this device.");
          }
          reload();
        },
      },
    });
  };

  return {
    lists: views,
    cached,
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
    /** Notes made offline that wait for another storage, or for no known one. */
    elsewhere,
    saveHere,
    pictures,
  };
}
