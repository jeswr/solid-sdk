// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
"use client";
import { toast } from "@jeswr/suite-ui";
import { useEffect, useRef, useState } from "react";
import { NoteCaptureUncertainError, NoteConflictError } from "../lib/model/errors";
import type {
  CaptureKey,
  NoteChanges,
  NoteMoveProgress,
  NotesStore,
  StoredNote,
} from "../lib/model/store";
import { QUEUED_NOTE_PREFIX } from "../lib/offline/capture-queue";
import type { NoteAction } from "../lib/state";

type Projection = (notes: readonly StoredNote[]) => StoredNote[];

/** Pending projections are replayed over the latest confirmed list. Removing a
 * failed intent never restores a stale snapshot or undoes a newer intent.
 * The UI applies project(data) before selecting/filtering its notes.
 */
export function useNotesMutations(
  store: NotesStore,
  refresh: () => Promise<unknown>,
  /**
   * Puts an acknowledged write into the loaded lists: the stored note replaces `previous`, and an
   * absent one removes it. With it, an action settles on its own answer instead of also waiting
   * for every note to be read again.
   */
  commit?: (
    previous: StoredNote | undefined,
    saved: StoredNote | undefined,
    capture?: string,
  ) => void,
) {
  const [pending, setPending] = useState<{ store: NotesStore; id: symbol; apply: Projection }[]>(
    [],
  );
  const [failure, setFailure] = useState<{ store: NotesStore; error: unknown }>();
  const owner = useRef(store);
  owner.current = store;
  useEffect(() => {
    setPending((items) => items.filter((item) => item.store === store));
    setFailure(undefined);
  }, [store]);
  async function run<T>(
    apply: Projection,
    write: () => Promise<T>,
    previous?: StoredNote,
    capture?: string,
  ): Promise<T> {
    const id = Symbol();
    setFailure(undefined);
    setPending((items) => [...items, { store, id, apply }]);
    try {
      const result = await write();
      if (owner.current === store) {
        if (commit)
          commit(previous, (result as StoredNote | null | undefined) ?? undefined, capture);
        else await refresh();
      }
      return result;
    } catch (error) {
      if (owner.current === store) setFailure({ store, error });
      if (owner.current === store && error instanceof NoteConflictError) {
        toast.error("This note changed somewhere else. The list has been refreshed.");
        await refresh();
      }
      if (owner.current === store && error instanceof NoteCaptureUncertainError) await refresh();
      throw error;
    } finally {
      setPending((items) => items.filter((item) => item.id !== id));
    }
  }
  const remove =
    (note: StoredNote): Projection =>
    (notes) =>
      notes.filter((item) => item.url !== note.url);
  return {
    pending: pending.some((item) => item.store === store),
    error: failure?.store === store ? failure.error : undefined,
    project: (notes: readonly StoredNote[]) =>
      pending
        .filter((item) => item.store === store)
        .reduce((data, item) => item.apply(data), [...notes]),
    /** With a capture key the create is idempotent (see NotesStore.createOnce). */
    create: (input: NoteChanges = {}, key?: CaptureKey) => {
      const draft: StoredNote = {
        url: `${store.containers.active}pending-${crypto.randomUUID()}.ttl`,
        title: input.title ?? "",
        body: input.body ?? "",
        labels: [...(input.labels ?? [])],
        reminder: input.reminder ?? undefined,
        repeat: input.repeat ?? undefined,
        created: new Date().toISOString(),
        modified: new Date().toISOString(),
        format: "text/html",
        location: "active",
        revisions: [],
        etag: null,
      };
      // A capture sent from this device's queue replaces its "Saved on this device" card
      // instead of showing a second card beside it while it is created.
      const queued =
        key === undefined
          ? undefined
          : `${store.containers.active}${QUEUED_NOTE_PREFIX}${key.id}.ttl`;
      return run(
        // A change notification can publish the stored note before its PUT
        // returns. Keep a single pending card until the server checks settle.
        (notes) => [
          draft,
          ...notes.filter((item) => item.url !== queued && (!key || item.instanceId !== key.id)),
        ],
        () =>
          key === undefined ? store.create(input) : store.createOnce(input, key.id, key.first),
        undefined,
        key?.id,
      );
    },
    save: (note: StoredNote, change: NoteChanges) =>
      run(
        (notes) =>
          notes.map((item) =>
            item.url === note.url
              ? {
                  ...item,
                  ...change,
                  reminder:
                    change.reminder === null ? undefined : (change.reminder ?? item.reminder),
                  repeat:
                    change.reminder === undefined ? item.repeat : (change.repeat ?? undefined),
                  labels: change.labels ? [...change.labels] : item.labels,
                }
              : item,
          ),
        () => store.save(note, change, note.etag),
        note,
      ),
    queuedMove: (note: StoredNote, action: NoteAction, progress: NoteMoveProgress) =>
      run(remove(note), () => store.move(note, action, progress), note),
    archive: (note: StoredNote) => run(remove(note), () => store.archive(note), note),
    unarchive: (note: StoredNote) => run(remove(note), () => store.unarchive(note), note),
    trash: (note: StoredNote) => run(remove(note), () => store.trash(note), note),
    restore: (note: StoredNote) => run(remove(note), () => store.restore(note), note),
    deleteForever: (note: StoredNote) =>
      run(remove(note), () => store.deleteForever(note.url, note.etag), note),
  };
}
