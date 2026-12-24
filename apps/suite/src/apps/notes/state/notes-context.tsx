// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
"use client";
import { isDirectChild } from "@jeswr/solid-docs/layout";
import { toast } from "@jeswr/suite-ui";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { appFolderFetch } from "@/lib/app-folder";
import { encodeRef } from "@/lib/refs";
import type { PodSession } from "@/lib/session/pod-session";
import { useDateRefresh } from "@/lib/use-date-format";
import { useConnectionState } from "@/shell/sync/connection-state";
import { NoteFailures } from "../components/note-failures";
import { ShareNote } from "../components/share-note";
import {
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
  createNotesStore,
  type NoteChanges,
  type NoteFailure,
  type StoredNote,
} from "../lib/model/store";
import {
  type NoteChange,
  projectNoteChanges,
  TooManyQueuedChangesError,
} from "../lib/offline/change-queue";
import { notesSnapshotKey } from "../lib/offline/snapshot";
import { discoverNoteShares } from "../lib/sharing";
import { getPendingDrafts } from "./draft-registry";
import { useNotesMutations } from "./mutations";
import { useNotesOffline } from "./offline";
import { useNotesOfflineChanges } from "./offline-changes";
import { useNotesPreferences } from "./prefs";
import { useNotes } from "./use-notes";

function useNotesValue(session: PodSession) {
  // Changes made offline follow this device's own saves of a note (see change-queue.ts).
  const rebaseRef = useRef<(url: string, from: string, to: string | null) => void>(() => {});
  const store = useMemo(
    () =>
      createNotesStore({
        fetch: appFolderFetch(session, "notes"),
        podRoot: session.storageUrl,
        webId: session.webId,
        saved: (url, from, to) => rebaseRef.current(url, from, to),
      }),
    [session],
  );
  const [prefs, updatePrefs] = useNotesPreferences(session.webId);
  const [sharedNotes, setSharedNotes] = useState<Record<string, boolean>>({});
  const [collaborators, setCollaborators] = useState<Record<string, string[]>>({});
  // True while sharing discovery runs, so a sharing filter can wait instead of reporting 0.
  const [sharingPending, setSharingPending] = useState(false);
  const [shareRevision, setShareRevision] = useState(0);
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
  const commit = useCallback((previous: StoredNote | undefined, saved: StoredNote | undefined) => {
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
        const rest = notes.filter((note) => note.url !== previous?.url || note.url === place?.url);
        if (!place) return rest.length === notes.length ? notes : rest;
        return index >= 0
          ? rest.map((note) => (note.url === place.url ? place : note))
          : [...rest, place];
      });
  }, []);
  const mutations = useNotesMutations(store, refresh, commit);
  const createNow = async (
    input: NoteChanges,
    pinned: boolean,
    value: NoteColour,
    key?: string,
  ): Promise<StoredNote> => {
    const note = await mutations.create(input, key);
    updatePrefs((prefs) => ({
      ...prefs,
      // Two tabs may adopt the same capture; pin it once.
      pinned:
        pinned && !prefs.pinned.includes(note.url) ? [...prefs.pinned, note.url] : prefs.pinned,
      colours: { ...prefs.colours, [note.url]: value },
    }));
    return note;
  };
  const offline = useNotesOffline({
    session,
    store,
    lists: { active: loadedActive, archived: loadedArchived, trashed: loadedTrashed },
    create: createNow,
    refresh,
  });
  const { active, archived, trashed } = offline.lists;
  const connection = useConnectionState();
  const changes = useNotesOfflineChanges({
    webId: session.webId,
    ready:
      connection === "online" &&
      loadedActive.data !== undefined &&
      loadedActive.error === undefined &&
      loadedArchived.error === undefined &&
      loadedTrashed.error === undefined,
    read: async (url) => {
      // Save this device's own unsaved edit of the note first, so the change follows it.
      const draft = pending.get(url);
      if (draft) await pending.flush(draft.note, (...args) => store.save(...args)).catch(() => {});
      return store.read(url);
    },
    apply: (note, change) => applyChange(note, change),
    makeRoom: () => {
      // The device copy can be read again from the pod; a change can't.
      localStorage.removeItem(notesSnapshotKey(session.webId, session.storageUrl));
    },
  });
  const pending = getPendingDrafts(session.webId);
  const [, redrawDrafts] = useState(0);
  rebaseRef.current = changes.rebase;
  useEffect(() => {
    const unsubscribe = pending.subscribe((url, saved) => {
      redrawDrafts((value) => value + 1);
      if (saved) commit({ ...saved, url }, saved);
    });
    for (const entry of pending.all()) {
      if (
        Object.values(store.containers).some((container) =>
          isDirectChild(entry.note.url, container),
        )
      )
        pending.bind(entry.note, (...args) => store.save(...args));
    }
    void pending.retry();
    return unsubscribe;
  }, [pending, store, commit]);
  // A capture already in the pod shows once, even before its queue entry is gone.
  const sent = new Set(active.data?.map((note) => note.instanceId));
  const projected = mutations.project([
    ...offline.queuedNotes.filter((_note, index) => !sent.has(offline.queued[index]?.id)),
    ...(active.data ?? []),
    ...(archived.data ?? []),
    ...(trashed.data ?? []),
  ]);
  const recovered = pending
    .all()
    .filter((entry) =>
      Object.values(store.containers).some((container) => isDirectChild(entry.note.url, container)),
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
  const shareUrls = JSON.stringify(
    notes.filter((note) => note.etag !== null).map((note) => note.url),
  );
  // Discovery runs after rendering the list, never as part of its loading state.
  // biome-ignore lint/correctness/useExhaustiveDependencies: shareRevision explicitly invalidates ACL knowledge after the dialog closes
  useEffect(() => {
    const controller = new AbortController();
    setSharedNotes({});
    setCollaborators({});
    setSharingPending(true);
    const knownShared: Record<string, boolean> = {};
    const knownPeople: Record<string, string[]> = {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    const publish = () => {
      clearTimeout(timer);
      timer = undefined;
      setSharedNotes({ ...knownShared });
      setCollaborators({ ...knownPeople });
    };
    void discoverNoteShares(
      JSON.parse(shareUrls),
      session,
      controller.signal,
      (url, shared, people) => {
        knownShared[url] = shared;
        knownPeople[url] = people;
        // One redraw for many answers: with hundreds of notes, one each would stall typing.
        timer ??= setTimeout(publish, 250);
      },
    ).finally(() => {
      if (controller.signal.aborted) return;
      publish();
      setSharingPending(false);
    });
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [shareUrls, session, shareRevision]);
  const router = useRouter();
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const opener = useRef<HTMLElement | null>(null);
  const pendingFrom = useRef<string | undefined>(undefined);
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
    opener.current = element;
    pendingFrom.current = `${pathname}${query ? `?${query}` : ""}`;
    router.push(`/notes/n/${encodeRef(note.url)}`, { scroll: false });
  };
  const closeNote = () => {
    const from: unknown = history.state?.from;
    router.push(
      typeof from === "string" &&
        /^\/notes(?:\/(?:archive|trash|search|reminders|label\/[^/?#]+))?(?:\?[^#]*)?$/.test(from)
        ? from
        : "/notes",
      { scroll: false },
    );
  };
  const pin = (url: string) => updatePrefs((value) => togglePinned(value, url));
  const colour = (url: string, value: NoteColour) =>
    updatePrefs((prefs) => ({ ...prefs, colours: { ...prefs.colours, [url]: value } }));
  const move = async (note: StoredNote, action: "archive" | "unarchive" | "trash" | "restore") => {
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
      moved = await mutations[action](saved);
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
  /** Make one change kept on this device; label changes merge with the labels in the pod. */
  const applyChange = (note: StoredNote, change: NoteChange): Promise<StoredNote> => {
    if (change.type === "addLabel")
      return mutations.save(note, { labels: [...new Set([...note.labels, change.label])] });
    if (change.type === "removeLabel")
      return mutations.save(note, {
        labels: note.labels.filter((label) => label !== change.label),
      });
    return move(note, change.type);
  };
  const openShare = (url: string) => {
    void store.read(url).then(
      (note) => {
        if (note) setSharing(note);
        else toast.error("This note isn't here any more");
      },
      () => toast.error("Couldn't open sharing for this note"),
    );
  };
  const reportError = (error: NoteMoveBlockedError) => {
    toast.error(error.message, {
      action: { label: "Share", onClick: () => openShare(error.url) },
    });
  };
  const attempt = (work: () => Promise<unknown>, message = "Couldn't update this note") => {
    void work().catch((error) => {
      if (error instanceof NoteMoveBlockedError) reportError(error);
      // Trying again can't help until the waiting changes are saved.
      else if (error instanceof TooManyQueuedChangesError) toast.error(error.message);
      else
        toast.error(message, { action: { label: "Retry", onClick: () => attempt(work, message) } });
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
    setBatchFailures(failed);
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
    refresh,
    commit,
    mutations,
    labels,
    persistLabels,
    extraLabels,
    openNote,
    closeNote,
    opener,
    pin,
    colour,
    move,
    moveMany,
    attempt,
    reportError,
    openShare,
    sharing,
    batchFailures,
    closeShare: () => {
      setSharing(undefined);
      setShareRevision((value) => value + 1);
    },
    /** Creates the note, or keeps it on this device when the pod can't be reached. */
    create: offline.capture,
    offline: {
      fromDevice: offline.fromDevice,
      queued: offline.queued,
      sending: offline.sending,
      retry: offline.retryQueued,
      discard: offline.discardQueued,
    },
    /** Moves and label changes made offline, waiting on this device. */
    offlineChanges: changes,
    sharedNotes,
    collaborators,
    sharingPending,
    refreshSharing: () => setShareRevision((value) => value + 1),
  };
}
type NotesContextValue = ReturnType<typeof useNotesValue>;
const Context = createContext<NotesContextValue | null>(null);
export function NotesProvider({ session, children }: { session: PodSession; children: ReactNode }) {
  const value = useNotesValue(session);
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
