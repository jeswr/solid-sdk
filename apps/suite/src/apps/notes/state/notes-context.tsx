// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { isDirectChild } from "@jeswr/solid-docs/layout";
import { toast } from "@jeswr/suite-ui";
import { useRouter, useSearchParams } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { appFolderFetch } from "@/lib/app-folder";
import { encodeRef } from "@/lib/refs";
import { useRoutePathname } from "@/lib/route-params";
import type { PodSession } from "@/lib/session/pod-session";
import { useDateRefresh } from "@/lib/use-date-format";
import { reportAppQueue } from "@/shell/lib/app-queues";
import { useConnectionState } from "@/shell/sync/connection-state";
import { useOutboxSession } from "@/shell/sync/outbox-session";
import { NoteFailures } from "../components/note-failures";
import { ShareNote } from "../components/share-note";
import { ImageCleanupBlockedError, outboxWaiting } from "../lib/image-cleanup";
import {
  accessDenied,
  moveReview,
  NO_ACCESS,
  NoteConflictError,
  NoteMoveBlockedError,
  NoteMoveCleanupError,
  NoteMoveUncertainError,
} from "../lib/model/errors";
import {
  forgetPreferences,
  lendPreferences,
  type NoteColour,
  settlePreferences,
  togglePinned,
} from "../lib/model/prefs";
import {
  type CaptureKey,
  createNotesStore,
  type NoteChanges,
  type NoteFailure,
  type NoteMoveProgress,
  type StoredNote,
} from "../lib/model/store";
import {
  type NoteChange,
  projectNoteChanges,
  TooManyQueuedChangesError,
} from "../lib/offline/change-queue";
import { createNoteCopies } from "../lib/offline/copies";
import { notesSnapshotKey } from "../lib/offline/snapshot";
import { toggleChecklistItem } from "../lib/ui/checklist";
import { getPendingDrafts, HEARTBEAT_TTL, unsavedPictureTexts } from "./draft-registry";
import { useNotesMutations } from "./mutations";
import { useNotesOffline } from "./offline";
import { useNotesOfflineChanges } from "./offline-changes";
import { useNotesPreferences } from "./prefs";
import { notePicturesChanged, type PictureWork, resumePictures } from "./share-pictures";
import { useNoteShares } from "./use-note-shares";
import { useNotes } from "./use-notes";
import { useWaitingElsewhere } from "./waiting-elsewhere";

/** How long ticks on a card wait for the next one before they are saved together. */
const TICK_DELAY = 800;
const FIRST_RETRY = 4000;
const MAX_RETRY = 60_000;

function useNotesValue(session: PodSession) {
  const connection = useConnectionState();
  // A debounced save or a confirmation can outlive the connection. Read copies can
  // still be served, but even a reachable demo pod must wait for an online session.
  const connected = useRef(false);
  connected.current = connection === "online";
  // Changes made offline follow this device's own saves of a note (see change-queue.ts).
  const rebaseRef = useRef<(url: string, from: string, to: string | null) => void>(() => {});
  // Settings > Offline decides whether notes read before may be kept on this device.
  const keepCopies = useRef(false);
  const copies = useMemo(
    () =>
      typeof indexedDB === "undefined"
        ? undefined
        : createNoteCopies(session.webId, session.storageUrl, () => keepCopies.current),
    [session],
  );
  const [prefs, updatePrefs] = useNotesPreferences(session.webId, session);
  // Who sees a picture follows the note it is in (see share-pictures.ts).
  const picturesRef = useRef<Pick<PictureWork, "read" | "notes">>(undefined);
  const pictures = useMemo<PictureWork>(
    () => ({
      session,
      read: async (url) => picturesRef.current?.read(url),
      notes: () => picturesRef.current?.notes(),
    }),
    [session],
  );
  const store = useMemo(
    () =>
      createNotesStore({
        fetch: appFolderFetch(session, "notes", (input, init) => {
          const method = init?.method ?? (input instanceof Request ? input.method : "GET");
          if (!connected.current && !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase()))
            return Promise.reject(new TypeError("Failed to fetch"));
          return session.fetch(input, init);
        }),
        podRoot: session.storageUrl,
        webId: session.webId,
        active: session.active,
        ...(copies ? { copies } : {}),
        saved: (url, from, to) => rebaseRef.current(url, from, to),
        changed: (before, after, sent) => notePicturesChanged(pictures, before, after, sent),
        deleted: (url) => updatePrefs((value) => forgetPreferences(value, url)),
      }),
    [session, copies, updatePrefs, pictures],
  );
  const [sharing, setSharing] = useState<StoredNote>();
  const [batchFailures, setBatchFailures] = useState<NoteFailure[]>([]);
  const loadedActive = useNotes(store, { location: "active" });
  const loadedArchived = useNotes(store, { location: "archived" });
  const loadedTrashed = useNotes(store, { location: "trashed" });
  const refresh = useCallback(async () => {
    await Promise.all([loadedActive.refresh(), loadedArchived.refresh(), loadedTrashed.refresh()]);
  }, [loadedActive.refresh, loadedArchived.refresh, loadedTrashed.refresh]);
  const patches = useRef({
    active: loadedActive,
    archived: loadedArchived,
    trashed: loadedTrashed,
  });
  patches.current = { active: loadedActive, archived: loadedArchived, trashed: loadedTrashed };
  /** This device's own acknowledged write goes into the lists without reading them all again. */
  const commit = useCallback(
    (previous: StoredNote | undefined, saved: StoredNote | undefined, capture?: string) => {
      for (const location of ["active", "archived", "trashed"] as const)
        patches.current[location].patch((notes) => {
          const place = saved?.location === location ? saved : undefined;
          const index = place ? notes.findIndex((note) => note.url === place.url) : -1;
          // An answer that arrives late never replaces a newer version of the note.
          if (
            place &&
            index >= 0 &&
            (notes[index]?.localGeneration ?? 0) > (place.localGeneration ?? 0)
          )
            return notes;
          // A list started during a replay may contain the short-lived copy
          // that the replay has since withdrawn in favour of a moved note.
          const rest = notes.filter(
            (note) =>
              note.url === place?.url ||
              (note.url !== previous?.url && (!capture || note.instanceId !== capture)),
          );
          if (!place) return rest.length === notes.length ? notes : rest;
          return index >= 0
            ? rest.map((note) => (note.url === place.url ? place : note))
            : [...rest, place];
        });
    },
    [],
  );
  const mutations = useNotesMutations(store, refresh, commit);
  const createNow = async (
    input: NoteChanges,
    pinned: boolean,
    value: NoteColour,
    key?: CaptureKey,
    saved?: StoredNote,
  ): Promise<StoredNote> => {
    const note = saved ?? (await mutations.create(input, key));
    if (note.location === "trashed") return note;
    updatePrefs((prefs) => ({
      ...prefs,
      // Two tabs may adopt the same capture; pin it once.
      pinned:
        pinned && !prefs.pinned.includes(note.url) ? [...prefs.pinned, note.url] : prefs.pinned,
      colours: { [note.url]: value, ...prefs.colours },
    }));
    return note;
  };
  const offline = useNotesOffline({
    session,
    store,
    lists: { active: loadedActive, archived: loadedArchived, trashed: loadedTrashed },
    create: createNow,
    refresh,
    copies,
  });
  keepCopies.current = offline.writeCopy;
  useEffect(() => {
    keepCopies.current = offline.writeCopy;
    return () => {
      // A list still being read when the account signs out must not be kept on the device again.
      keepCopies.current = false;
    };
  }, [offline.writeCopy]);
  useEffect(() => {
    if (offline.dropCopy) copies?.drop();
    if (offline.writeCopy) copies?.flush();
  }, [copies, offline.dropCopy, offline.writeCopy]);
  const { active, archived, trashed } = offline.lists;
  /** Whether something kept on this device is for the storage that is open now. */
  const here = useCallback((url: string) => url.startsWith(store.containers.active), [store]);
  const own = useCallback(
    (url: string) =>
      Object.values(store.containers).some((container) => isDirectChild(url, container)),
    [store],
  );
  /** Everything in this storage was read from the pod, which can be reached. */
  const ready =
    connection === "online" &&
    !offline.cached &&
    loadedActive.data !== undefined &&
    loadedActive.error === undefined &&
    loadedArchived.error === undefined &&
    loadedTrashed.error === undefined;
  const pending = getPendingDrafts(session.webId);
  const recoverDrafts = useCallback(
    async (live: () => boolean) => {
      const held = new Set<string>();
      const closed = pending.outside(
        (url) => !own(url),
        (url) => held.add(url),
      );
      for (const { note } of closed) {
        if (!live()) break;
        if (!pending.get(note.url)) await pending.recover(note);
      }
      return held;
    },
    [own, pending],
  );
  const changes = useNotesOfflineChanges({
    webId: session.webId,
    active: () => session.active?.() !== false,
    here,
    ready,
    storageUrl: session.storageUrl,
    // Don't move a note out from under an active editor, including a
    // crashed page whose heartbeat has not expired yet.
    held: async () => {
      const held = await recoverDrafts(() => session.active?.() !== false);
      for (const { note, status } of pending.all())
        if (status === "conflict" || status === "read-only") held.add(note.url);
      return held;
    },
    read: async (url) => {
      // Save this device's own unsaved edit of the note first, so the change follows it.
      const draft = pending.get(url);
      if (draft) {
        try {
          await pending.flush(draft.note, (...args) => store.save(...args));
        } catch {
          // A failed text save is not a reason to discard the queued move.
          throw new Error("Save the changes to this note first.");
        }
      }
      return store.read(url);
    },
    apply: (note, change, progress) => applyChange(note, change, progress),
    makeRoom: () => {
      // The device copy can be read again from the pod; a change can't.
      localStorage.removeItem(notesSnapshotKey(session.webId, session.storageUrl));
    },
  });
  const [, redrawDrafts] = useState(0);
  rebaseRef.current = changes.rebase;
  useEffect(() => {
    const unsubscribe = pending.subscribe((url, saved) => {
      redrawDrafts((value) => value + 1);
      // Someone else's note, open here through a link, is saved by the same drafts.
      if (saved && own(url)) commit({ ...saved, url }, saved);
    });
    return unsubscribe;
  }, [pending, own, commit]);
  // A cold launch can have a different tab id. Adopt only this pod's edits from closed
  // pages. Keep other active editors independent, including across account switches.
  const [checking, setChecking] = useState(true);
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const resume = async (again = false) => {
      const recent = await recoverDrafts(() => live);
      if (!live) return;
      for (const { note } of pending.all()) {
        if (own(note.url)) pending.bind(note, (...args) => store.save(...args));
      }
      // A killed page may have left its last heartbeat behind. Check once more
      // after it expires, only if there really is another page's draft.
      if (recent.size && !again) timer = setTimeout(() => void resume(true), HEARTBEAT_TTL + 1);
      else setChecking(false);
      // Checking a remembered sign-in can finish without an online event.
      if (connection === "online") void pending.retry();
    };
    void resume();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [connection, pending, own, store, recoverDrafts]);
  const ticks = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  // A connection can be poor without being gone: what couldn't be saved is tried again by itself.
  const failing = pending.all().some((entry) => entry.status === "failed");
  const settled = pending.all().length === 0;
  const tries = useRef(0);
  useEffect(() => {
    if (settled) tries.current = 0;
    if (!failing || connection !== "online") return;
    const timer = setTimeout(
      () => {
        tries.current++;
        void pending.retry();
      },
      Math.min(MAX_RETRY, FIRST_RETRY * 2 ** tries.current),
    );
    return () => clearTimeout(timer);
  }, [failing, settled, connection, pending]);
  // A capture already in the pod shows once, even before its queue entry is gone.
  const sent = new Set(
    [active, archived, trashed].flatMap((list) => list.data?.map((note) => note.instanceId) ?? []),
  );
  const projected = mutations.project([
    ...offline.queuedNotes.filter((_note, index) => !sent.has(offline.queued[index]?.id)),
    ...(active.data ?? []),
    ...(archived.data ?? []),
    ...(trashed.data ?? []),
  ]);
  const recovered = pending.all().filter((entry) => own(entry.note.url));
  const [openedAt] = useState(() => new Date());
  const queuedAt = (stamp?: string | number) => {
    const time = new Date(stamp ?? Number.NaN);
    return Number.isFinite(time.getTime()) ? time : openedAt;
  };
  // The sheet carries no note content. A conflict needs review in the note editor.
  const waiting = [
    ...offline.queued.map((entry) => ({
      id: `capture-${entry.id}`,
      label: entry.error ? "Open Notes to retry a new note" : "New note",
      queuedAt: queuedAt(entry.queuedAt),
    })),
    ...changes.changes.map((entry) => ({
      id: `change-${entry.id}`,
      label: entry.error ? "Open Notes to review a change" : "Note change",
      queuedAt: queuedAt(entry.queuedAt),
    })),
    ...recovered.map(({ note, status }) => ({
      id: `draft-${note.url}`,
      label:
        status === "conflict" || status === "read-only"
          ? "Open Notes to review an edit"
          : "Note edit",
      queuedAt: queuedAt(pending.keptAt(note.url)),
    })),
  ];
  useEffect(() => {
    reportAppQueue(
      "notes",
      waiting.map((item) => ({ ...item, where: "Notes", state: "pending" })),
    );
  });
  useEffect(
    () => () => {
      reportAppQueue("notes", []);
    },
    [],
  );
  // Changes made offline show on recovered drafts too (an editor's move made offline).
  const notes = projectNoteChanges(
    [
      ...projected.filter((note) => !recovered.some((entry) => entry.note.url === note.url)),
      ...recovered.map(({ note, draft }) => {
        const current = projected.find((item) => item.url === note.url);
        const freshPermission =
          current?.readOnly !== undefined &&
          current.localGeneration !== undefined &&
          current.localGeneration > (note.localGeneration ?? -1);
        return { ...note, ...draft, ...(freshPermission ? { readOnly: current.readOnly } : {}) };
      }),
    ],
    changes.changes,
  );
  // A note that answered with an error is missing from the lists, and may show a picture too.
  const allRead =
    ready &&
    loadedArchived.data !== undefined &&
    loadedTrashed.data !== undefined &&
    store.incomplete === 0;
  picturesRef.current = {
    read: (url) => store.read(url),
    notes: () => (allRead && store.incomplete === 0 ? notes : undefined),
  };
  useEffect(() => {
    if (allRead) resumePictures(pictures, here);
  }, [allRead, pictures, here]);
  const elsewhere = useWaitingElsewhere({ session, here, offline, changes });
  const shares = useNoteShares(
    session,
    notes.filter((note) => note.etag !== null).map((note) => note.url),
  );
  const router = useRouter();
  const pathname = useRoutePathname();
  const query = useSearchParams().toString();
  const opener = useRef<HTMLElement | null>(null);
  const pendingFrom = useRef<string | undefined>(undefined);
  const listHref = `${pathname}${query ? `?${query}` : ""}`;
  const place = useRef<{ href: string; top: number } | undefined>(undefined);
  useLayoutEffect(() => {
    const saved = place.current;
    if (!saved || pathname.startsWith("/notes/n/")) return;
    place.current = undefined;
    if (saved.href !== listHref) return;
    const main = document.getElementById("main-content");
    if (!main) return;
    // This scroller belongs to the shell, outside the dialog portal. The list has kept
    // its loaded cards, so it can return to the same offset before the next paint.
    main.scrollTop = saved.top;
  }, [listHref, pathname]);
  const [extraLabels, setExtraLabels] = useState<string[]>([]);
  const labelsKey = `suite.notes.labels.${session.webId}`;
  useEffect(() => {
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem(labelsKey) ?? "[]");
      if (Array.isArray(parsed))
        setExtraLabels(
          parsed.filter((label): label is string => typeof label === "string" && !!label.trim()),
        );
    } catch {
      /* The notes themselves still supply their labels. */
    }
  }, [labelsKey]);
  const persistLabels = (labels: string[]) => {
    setExtraLabels(labels);
    try {
      localStorage.setItem(labelsKey, JSON.stringify(labels));
    } catch {
      toast.error("Couldn't remember unused labels on this device");
    }
  };
  const labels = [
    ...new Set([
      ...extraLabels,
      ...notes.filter((note) => note.location !== "trashed").flatMap((note) => note.labels),
    ]),
  ].sort((a, b) => a.localeCompare(b));
  useEffect(() => {
    if (pathname.startsWith("/notes/n/") && pendingFrom.current) {
      history.replaceState({ ...history.state, from: pendingFrom.current }, "");
      pendingFrom.current = undefined;
    }
  }, [pathname]);
  const openNote = (note: StoredNote, element: HTMLElement) => {
    if (!pathname.startsWith("/notes/n/")) {
      opener.current = element;
      place.current = {
        href: listHref,
        top: document.getElementById("main-content")?.scrollTop ?? 0,
      };
    }
    pendingFrom.current = place.current?.href ?? "/notes";
    router.push(`/notes/n/${encodeRef(note.url)}`, { scroll: false });
  };
  /** The list an open note was opened from. */
  const cameFrom = (): unknown => pendingFrom.current ?? history.state?.from;
  const closeNote = () => {
    const from: unknown = cameFrom() ?? place.current?.href;
    router.push(
      typeof from === "string" &&
        /^\/notes(?:\/(?:archive|trash|search|reminders|shared|label\/[^/?#]+))?(?:\?[^#]*)?$/.test(
          from,
        )
        ? from
        : "/notes",
      { scroll: false },
    );
  };
  const pin = (url: string) => updatePrefs((value) => togglePinned(value, url));
  const colour = (url: string, value: NoteColour) =>
    updatePrefs((prefs) => ({ ...prefs, colours: { ...prefs.colours, [url]: value } }));
  const move = async (
    note: StoredNote,
    action: "archive" | "unarchive" | "trash" | "restore",
    progress?: NoteMoveProgress,
  ) => {
    // Cards can act on a draft whose dialog has already unmounted. Finish that
    // writer before moving its URL, so it cannot recreate the old source later.
    const saved = await pending.flush(note, (...args) => store.save(...args));
    // The pin and colour wait where the move puts the note before it starts, so a page that
    // goes away before the move finishes keeps them. They are lent only to a name no note has:
    // every list is loaded and none has a note there (a taken name gets a suffixed one). What
    // such a name has is left over from a move that never finished, and is replaced.
    const target = store.destinationOf(saved, action);
    const lists = [active.data, archived.data, trashed.data];
    const lent =
      target !== undefined &&
      lists.every((list) => list !== undefined && !list.some((item) => item.url === target))
        ? target
        : undefined;
    if (lent) updatePrefs((value) => lendPreferences(value, note.url, lent));
    let moved: StoredNote;
    try {
      moved = await (progress
        ? mutations.queuedMove(saved, { type: action }, progress)
        : mutations[action](saved));
    } catch (error) {
      // Nothing moved, unless the move can't be confirmed or its new copy couldn't be removed:
      // that copy remains, wherever the move put it, and keeps what was lent.
      const copy =
        error instanceof NoteMoveUncertainError
          ? error.destination
          : error instanceof NoteMoveCleanupError
            ? error.copy
            : undefined;
      if (lent)
        updatePrefs((value) =>
          copy === undefined
            ? forgetPreferences(value, lent)
            : settlePreferences(value, lent, copy),
        );
      throw error;
    }
    // What was lent is rebuilt from the source's current pin and colour, so a change made during
    // the move (an unpin, a cleared colour) is kept; a name taken meanwhile sent the note
    // elsewhere, and the name gets back what it had (nothing).
    updatePrefs((value) =>
      settlePreferences(lent ? forgetPreferences(value, lent) : value, note.url, moved.url),
    );
    return moved;
  };
  /**
   * Tick or untick one item from its card. The tick is kept on this device at once and saved a
   * moment later with the others, so a whole list can be ticked quickly, also offline.
   */
  const toggleItem = (note: StoredNote, index: number) => {
    const entry = pending.get(note.url);
    const base =
      entry?.note ??
      [active.data, archived.data]
        .flatMap((list) => list ?? [])
        .find((item) => item.url === note.url) ??
      note;
    const { title, body, labels } = entry?.draft ?? base;
    const save: typeof store.save = (...args) => store.save(...args);
    pending.change(
      base,
      { ...entry?.draft, title, labels, body: toggleChecklistItem(body, index) },
      save,
    );
    clearTimeout(ticks.current.get(note.url));
    ticks.current.set(
      note.url,
      setTimeout(() => {
        ticks.current.delete(note.url);
        void pending.flush(pending.get(note.url)?.note ?? base, save).catch(() => {});
      }, TICK_DELAY),
    );
  };
  /** Make one change kept on this device; label changes merge with the labels in the pod. */
  const applyChange = (
    note: StoredNote,
    change: NoteChange,
    progress?: NoteMoveProgress,
  ): Promise<StoredNote> => {
    if (change.type === "addLabel")
      return mutations.save(note, { labels: [...new Set([...note.labels, change.label])] });
    if (change.type === "removeLabel")
      return mutations.save(note, {
        labels: note.labels.filter((label) => label !== change.label),
      });
    return move(note, change.type, progress);
  };
  const openShare = (url: string) => {
    if (session.active?.() === false) return;
    void store.read(url).then(
      (note) => {
        if (session.active?.() === false) return;
        if (note) setSharing(note);
        else toast.error("This note isn't here any more");
      },
      (error) => {
        if (session.active?.() !== false)
          toast.error(accessDenied(error) ? NO_ACCESS : "Couldn't open sharing for this note");
      },
    );
  };
  const reportError = (error: NoteMoveBlockedError) => {
    if (session.active?.() === false) return;
    toast.error(error.message, {
      action: { label: "Share", onClick: () => openShare(error.url) },
    });
  };
  const attempt = (work: () => Promise<unknown>, message = "Couldn't update this note") => {
    if (session.active?.() === false) return;
    void work().catch((error) => {
      if (session.active?.() === false) return;
      if (error instanceof NoteMoveBlockedError) reportError(error);
      else if (error instanceof NoteMoveUncertainError || error instanceof NoteMoveCleanupError) {
        toast.error(moveReview(error));
        void refresh();
      }
      // A conflict while saving the draft stops a move before its mutation
      // can explain it. A stale move itself has already refreshed the list.
      else if (error instanceof NoteConflictError) {
        if (pending.get(error.url)?.status === "conflict")
          toast.error("This note changed somewhere else. Open it to review your changes.");
      }
      // Trying again can't help until the waiting changes are saved.
      else if (error instanceof TooManyQueuedChangesError) toast.error(error.message);
      else
        toast.error(accessDenied(error) ? NO_ACCESS : message, {
          action: { label: "Retry", onClick: () => attempt(work, message) },
        });
    });
  };
  const moveMany = async (selected: readonly StoredNote[], action: "archive" | "trash") => {
    const moved: StoredNote[] = [];
    const failed: NoteFailure[] = [];
    for (const note of selected) {
      try {
        moved.push(await move(note, action));
      } catch (error) {
        failed.push({ url: note.url, error });
      }
    }
    if (session.active?.() !== false) setBatchFailures(failed);
    return { moved, failed };
  };
  return {
    session,
    store,
    prefs,
    updatePrefs,
    active,
    archived,
    trashed,
    notes,
    /** Whether `notes` is every note of this storage: nothing failed or is still loading. */
    allRead,
    checking,
    waiting: waiting.length > 0,
    /** How many notes the lists leave out because the pod answered with an error. */
    unread: ready ? store.incomplete : 0,
    refresh,
    commit,
    mutations,
    labels,
    persistLabels,
    extraLabels,
    openNote,
    cameFrom,
    closeNote,
    opener,
    pin,
    colour,
    move,
    moveMany,
    attempt,
    reportError,
    openShare,
    /** What this device has not been able to save, by note. */
    unsaved: (url: string) => {
      const status = pending.get(url)?.status;
      return status === "saving" ? undefined : status;
    },
    sharing,
    batchFailures,
    closeShare: () => {
      setSharing(undefined);
      if (sharing) shares.refreshSharing(sharing.url);
    },
    /** Creates the note, or keeps it on this device when the pod can't be reached. */
    create: offline.capture,
    offline: {
      fromDevice: offline.fromDevice,
      missing: offline.missing,
      queued: offline.queued,
      sending: offline.sending,
      retry: offline.retryQueued,
      discard: offline.discardQueued,
    },
    /** What this device keeps for another storage of the same account. */
    elsewhere,
    /** Keeps pictures on this device until the pod can have them. */
    pictures: offline.pictures,
    /** Moves and label changes made offline, waiting on this device. */
    offlineChanges: changes,
    ...shares,
    toggleItem,
  };
}
type NotesContextValue = ReturnType<typeof useNotesValue>;
const Context = createContext<NotesContextValue | null>(null);
/** Reuse the very same queue locks, picture uploads, merge rules and preference writes. */
export function NotesWriter({ session, done }: { session: PodSession; done(): void }) {
  const { waiting, checking } = useNotesValue(session);
  useEffect(() => {
    if (!checking && !waiting) done();
  }, [done, waiting, checking]);
  return null;
}
export function NotesProvider({ session, children }: { session: PodSession; children: ReactNode }) {
  const value = useNotesValue(session);
  const { allRead, store } = value;
  const outbox = useOutboxSession();
  useEffect(() => {
    if (!allRead || (session.mode !== "demo" && !outbox)) return;
    let open = true;
    const live = () =>
      open && store.incomplete === 0 && session.active?.() !== false && navigator.onLine;
    const denied = () => {
      if (live()) toast.error("You don't have access. Couldn't clear discarded files.");
    };
    void store
      .tidyUploads(
        live,
        () => unsavedPictureTexts(session.webId),
        outboxWaiting(() => outbox, session.mode === "demo"),
      )
      .then(
        (result) => {
          if (result?.denied) denied();
        },
        (error) => {
          // Interrupted checks leave the files and their receipts for a later visit.
          if (
            accessDenied(error) ||
            (error instanceof ImageCleanupBlockedError && error.message.startsWith(NO_ACCESS))
          )
            denied();
        },
      );
    return () => {
      open = false;
    };
  }, [allRead, outbox, session, store]);
  return (
    <Context value={value}>
      {children}
      <NoteFailures failures={value.batchFailures} />
      {value.sharing && (
        <ShareNote note={value.sharing} session={session} onClose={value.closeShare} />
      )}
    </Context>
  );
}
/**
 * The list behind an open note. Every key typed in the note changes its draft, and with hundreds
 * of cards redrawing them all first would hold up the typing, so there they follow when there is
 * time.
 */
export function NotesBehind({ covered, children }: { covered: boolean; children: ReactNode }) {
  const value = useNotesContext();
  const later = useDeferredValue(value);
  return <Context value={covered ? later : value}>{children}</Context>;
}
export function useNotesContext() {
  useDateRefresh();
  const value = useContext(Context);
  if (!value) throw new Error("NotesProvider is required");
  return value;
}
