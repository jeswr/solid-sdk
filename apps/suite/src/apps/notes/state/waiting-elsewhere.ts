// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { useCallback, useEffect, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import {
  type CaptureDraft,
  DRAFT_SETTLED,
  draftSettled,
  forOtherStorage,
  type KeptCaptureDraft,
  listCaptureDrafts,
  submittingDrafts,
} from "../lib/offline/capture-drafts";
import { splitImages } from "../lib/offline/pictures";
import { openedNotes } from "../lib/opened-notes";
import { isRecording } from "../lib/recordings";
import { fitNoteTitle, recoveredNote } from "../lib/ui/capture";
import { getPendingDrafts, heartbeatLive } from "./draft-registry";
import type { useNotesOffline } from "./offline";
import type { useNotesOfflineChanges } from "./offline-changes";

/** Something this device keeps for a storage that is not the one open now. */
export interface WaitingItem {
  id: string;
  title: string;
  /** What it is: a new note, words changed in a note, or a move or label change. */
  kind: "note" | "words" | "change";
  /** The storage it is for; undefined when an earlier version of Notes did not say. */
  storage: string | undefined;
  /** It shows pictures that are in the other storage and stay there. */
  pictures: boolean;
  /** Some of them are recordings. */
  recordings?: true;
  /** The note doesn't take this person's words any more, so only they can decide. */
  refused?: boolean;
  /** Put it in the storage open now. Absent for changes to notes that are not there. */
  saveHere?: () => Promise<unknown>;
  discard: () => Promise<unknown>;
}

/** The storage of a note's address, which ends before its `notes/` folder. */
const storageOf = (url: string) => url.slice(0, url.lastIndexOf("/notes/") + 1) || url;
const filesIn = (html: string) => {
  const sources = [...html.matchAll(/<img\b[^>]*?\ssrc="([^"]*)"/gi)].map(([, src = ""]) => src);
  return {
    pictures: /<img\b/i.test(html),
    ...(sources.some(isRecording) ? { recordings: true as const } : {}),
  };
};

/** A capture as it was being written, with its pictures apart. */
export function draftNote({ title, body, items, images }: CaptureDraft) {
  const { sent, kept } = splitImages(images ?? []);
  const input = recoveredNote(title, body, items, sent);
  return { input: input ?? (kept.length ? { title: "", body: "" } : undefined), kept };
}

/**
 * An account keeps its id when its storage changes, and one person can sign in to several. What
 * was written for another storage is never sent here by itself: it is listed, and the person
 * decides, or goes back to that storage, where it is sent.
 */
export function useWaitingElsewhere({
  session,
  here,
  offline,
  changes,
}: {
  session: PodSession;
  /** Whether a note is in the storage open now. */
  here: (url: string) => boolean;
  offline: ReturnType<typeof useNotesOffline>;
  changes: ReturnType<typeof useNotesOfflineChanges>;
}): WaitingItem[] {
  const { webId, storageUrl } = session;
  const pending = getPendingDrafts(webId);
  const read = useCallback(() => {
    let captures: KeptCaptureDraft[] = [];
    try {
      captures = listCaptureDrafts(localStorage, webId).filter(
        (draft) =>
          forOtherStorage(draft, storageUrl) &&
          // Being saved, in its own storage or in this one.
          !submittingDrafts.has(draft.key) &&
          (draft.saved.tabId === pending.tabId ||
            !heartbeatLive(localStorage, draft.saved.tabId as string, Date.now())),
      );
    } catch {
      // Blocked storage keeps no drafts.
    }
    // Other people's notes are saved from "Shared with me", in whatever storage they are, for as
    // long as they take this person's words.
    const shared = new Set(openedNotes(webId).map((note) => note.url));
    const words = pending
      .outside(here)
      .map((entry) => ({
        ...entry,
        refused: entry.status === "read-only" && shared.has(entry.note.url),
      }))
      .filter(({ note, refused }) => refused || !shared.has(note.url));
    return { captures, words };
  }, [webId, storageUrl, pending, here]);
  const [found, setFound] = useState(read);
  const reload = useCallback(() => setFound(read()), [read]);
  useEffect(() => {
    reload();
    window.addEventListener("storage", reload);
    window.addEventListener(DRAFT_SETTLED, reload);
    return () => {
      window.removeEventListener("storage", reload);
      window.removeEventListener(DRAFT_SETTLED, reload);
    };
  }, [reload]);
  const { capture, elsewhere: notes, saveHere, discardQueued } = offline;
  const settle = (work: () => Promise<unknown> | undefined) => async () => {
    try {
      await work();
    } finally {
      reload();
    }
  };
  /** False when the draft was saved, changed or moved since it was listed, or is being saved. */
  const waits = ({ key, text }: KeptCaptureDraft) =>
    !submittingDrafts.has(key) && localStorage.getItem(key) === text;
  return [
    ...notes.map(
      (entry): WaitingItem => ({
        id: entry.id,
        title: entry.input.title,
        kind: "note",
        storage: entry.podRoot,
        ...filesIn(entry.input.body),
        saveHere: () => saveHere(entry),
        discard: () => discardQueued(entry),
      }),
    ),
    ...found.captures.flatMap((draft): WaitingItem[] => {
      const { input, kept } = draftNote(draft.saved);
      if (!input) return [];
      const { labels, pinned, colour, podRoot } = draft.saved;
      return [
        {
          id: draft.key,
          title: input.title,
          kind: "note",
          storage: podRoot,
          ...filesIn(input.body),
          saveHere: settle(async () => {
            if (!waits(draft)) return;
            submittingDrafts.add(draft.key);
            try {
              await capture({ ...input, labels }, pinned, colour, kept);
              if (localStorage.getItem(draft.key) === draft.text)
                localStorage.removeItem(draft.key);
            } finally {
              submittingDrafts.delete(draft.key);
              // The box for new notes waits for a draft in this tab's own place.
              draftSettled(draft.key);
            }
          }),
          discard: settle(async () => {
            if (waits(draft)) localStorage.removeItem(draft.key);
          }),
        },
      ];
    }),
    ...found.words.map(({ note, draft, refused }): WaitingItem => {
      const save = (input: Parameters<typeof capture>[0]) => capture(input, false, "default");
      return {
        id: note.url,
        title: draft.title,
        kind: "words",
        storage: storageOf(note.url),
        ...filesIn(draft.body),
        ...(refused ? { refused } : {}),
        saveHere: settle(async () => {
          // Different words from several tabs become a note each, as they do in their own storage.
          await pending.recover(note, save);
          const latest = pending.get(note.url)?.draft;
          if (!latest) return;
          await save({ ...fitNoteTitle(latest.title, latest.body), labels: latest.labels });
          pending.discard(note.url);
        }),
        discard: settle(async () => pending.discardAll(note.url)),
      };
    }),
    ...changes.elsewhere.map(
      (entry): WaitingItem => ({
        id: entry.id,
        title: entry.title,
        kind: "change",
        storage: storageOf(entry.url),
        pictures: false,
        discard: async () => changes.discard(entry),
      }),
    ),
  ];
}
