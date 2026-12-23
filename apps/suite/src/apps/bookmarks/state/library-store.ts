// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import type { BookmarkData } from "@jeswr/solid-bookmark";
import {
  type BookmarkListing,
  type BookmarkPatch,
  BookmarkPrivacyError,
  type BookmarkRegistrationStatus,
  type BookmarkRepository,
  type StoredBookmark,
} from "@jeswr/solid-bookmark/pod";
import { StorageError } from "@jeswr/storage-client";
import { type BookmarkItem, cleanTags } from "../lib/library";
import { createUndoWindow } from "./undo-window";

type Change =
  | { kind: "add"; items: BookmarkItem[]; importing?: boolean }
  | { kind: "edit"; ids: string[]; patch: BookmarkPatch; opening: BookmarkData | undefined }
  /** Add `tags`, and drop `from` when a tag is renamed, merged or deleted. */
  | { kind: "tag"; ids: string[]; tags: readonly string[]; from?: string }
  | { kind: "remove"; ids: string[] };
export interface LibrarySnapshot {
  items: BookmarkItem[];
  status: "loading" | "ready" | "error";
  error: unknown;
  saving: number;
  skipped: BookmarkListing["skipped"];
  registration: BookmarkRegistrationStatus;
  importRemaining: number;
}
/** How much of a change was left undone. */
export interface Unsaved {
  left: number;
  total: number;
  /** Set once Bookmarks has closed, when no form is left to give the words back to. */
  closed?: { text: string };
}
/** What the person typed or pasted for a change. */
const typedText = (change: Change): string => {
  if (change.kind === "add") return change.items.map((item) => item.data.url).join("\n");
  if (change.kind !== "edit") return "";
  return Object.values(change.patch)
    .flat()
    .filter((value) => typeof value === "string" && value)
    .join("\n");
};
const sameValue = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
const editConflict = () =>
  new Error(
    "This bookmark changed while you were editing it. Check it, then save again to keep your version.",
  );
const matchesOpening = (
  data: BookmarkData | undefined,
  patch: BookmarkPatch,
  opening: BookmarkData,
) =>
  data &&
  (Object.keys(patch) as (keyof BookmarkPatch)[]).every((key) =>
    sameValue(data[key], opening[key]),
  );
const isConflict = (error: unknown) =>
  error instanceof StorageError && error.code === "precondition-failed";
/** One bookmark's content however its pod orders the tags. */
const content = (data: BookmarkData) =>
  JSON.stringify({ ...data, tags: [...(data.tags ?? [])].sort() });
const stopsBatch = (error: unknown) =>
  error instanceof BookmarkPrivacyError ||
  (error instanceof StorageError &&
    ["unauthenticated", "forbidden", "rate-limited"].includes(error.code));

export function createLibraryStore(
  repository: BookmarkRepository,
  onFailure: (error: unknown, unsaved: Unsaved) => void,
  /** One bookmark as its pod has it now; undefined once it is gone. */
  read: (url: string) => Promise<StoredBookmark | undefined>,
) {
  const confirmed = new Map<string, StoredBookmark>();
  const pending: Change[] = [];
  const undoWindow = createUndoWindow();
  const remainingImports = new Map<string, BookmarkItem>();
  const listeners = new Set<() => void>();
  let snapshot: LibrarySnapshot = {
    items: [],
    skipped: [],
    registration: repository.registration,
    status: "loading",
    error: null,
    saving: 0,
    importRemaining: 0,
  };
  let queue = Promise.resolve();
  let generation = 0;
  let readGeneration = 0;
  let disposed = false;
  const patchFor = (
    change: Extract<Change, { kind: "edit" | "tag" }>,
    data: BookmarkData,
  ): BookmarkPatch =>
    change.kind === "edit"
      ? change.patch
      : {
          tags: [
            ...new Set([...(data.tags ?? []).filter((tag) => tag !== change.from), ...change.tags]),
          ].sort(),
        };
  const publish = () => {
    if (disposed) return;
    const items = new Map<string, BookmarkData>(
      [...confirmed].map(([id, record]) => [id, record.data]),
    );
    for (const change of pending) {
      if (change.kind === "add") for (const item of change.items) items.set(item.id, item.data);
      else
        for (const id of change.ids) {
          const data = items.get(id);
          if (change.kind === "remove") items.delete(id);
          else if (data) items.set(id, { ...data, ...patchFor(change, data) });
        }
    }
    snapshot = {
      ...snapshot,
      items: [...items].map(([id, data]) => ({ id, data })),
      saving: pending.length,
      importRemaining: remainingImports.size,
      registration: repository.registration,
    };
    for (const listener of listeners) listener();
  };
  /** Some pods, such as Community Solid Server, give no version for a write: ask for it before
   * the next change, and only build on it while the bookmark is still as it was written. */
  const versioned = async (record: StoredBookmark): Promise<StoredBookmark> => {
    if (record.etag) return record;
    const fresh = await read(record.url);
    if (fresh && content(fresh.data) === content(record.data)) return fresh;
    throw new StorageError("precondition-failed", {
      url: record.url,
      method: "GET",
      message: "This bookmark changed elsewhere",
    });
  };
  /** After a conflict: without the newer version every retry would meet the same refusal. */
  const refresh = async (id: string, record: StoredBookmark) => {
    const fresh = await read(record.url).catch(() => record);
    if (fresh) confirmed.set(id, fresh);
    else confirmed.delete(id);
  };
  const load = async () => {
    const read = ++readGeneration;
    const started = generation;
    try {
      const { items: records, skipped } = await repository.list();
      if (disposed || read !== readGeneration || started !== generation || pending.length) return;
      const knownIds = new Map([...confirmed].map(([id, record]) => [record.url, id]));
      confirmed.clear();
      for (const record of records) confirmed.set(knownIds.get(record.url) ?? record.url, record);
      snapshot = { ...snapshot, skipped, status: "ready", error: null };
      publish();
      // The bookmarks are shown before the Type Index answers; its outcome follows.
      void repository.registrationSettled?.then(() => {
        if (snapshot.registration !== repository.registration) publish();
      });
    } catch (error) {
      if (disposed || read !== readGeneration || started !== generation) return;
      // Access failures never leave previously read private content on screen.
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        ["forbidden", "unauthenticated"].includes(String(error.code))
      )
        confirmed.clear();
      snapshot = { ...snapshot, status: "error", error };
      publish();
    }
  };
  const addPending = (change: Change) => {
    generation++;
    pending.push(change);
    publish();
  };
  const finishPending = (change: Change) => {
    generation++;
    pending.splice(pending.indexOf(change), 1);
    publish();
  };
  /** Resolves to false when part of the change could not be saved, so typed text can come back. */
  const schedule = (change: Change): Promise<boolean> => {
    // Runs on after `dispose`: the session still sends briefly, and only as this account.
    const run = async () => {
      let failure: unknown;
      let left = 0;
      const ids = change.kind === "add" ? change.items.map((item) => item.id) : change.ids;
      for (const [position, id] of ids.entries()) {
        const record = confirmed.get(id);
        try {
          if (change.kind === "add") {
            const item = change.items[position] as BookmarkItem;
            if (!record) confirmed.set(id, await repository.create(item.data));
            remainingImports.delete(id);
          } else {
            if (
              change.kind === "edit" &&
              change.opening &&
              !matchesOpening(record?.data, change.patch, change.opening)
            )
              throw editConflict();
            if (!record) continue;
            const current = await versioned(record);
            if (change.kind === "remove") {
              await repository.remove(current);
              confirmed.delete(id);
            } else
              confirmed.set(id, await repository.update(current, patchFor(change, record.data)));
          }
        } catch (error) {
          failure = error;
          left++;
          if (record && isConflict(error)) await refresh(id, record);
          if (stopsBatch(error)) {
            left += ids.length - position - 1;
            break;
          }
        }
      }
      finishPending(change);
      if (failure)
        onFailure(failure, {
          left,
          total: ids.length,
          ...(disposed ? { closed: { text: typedText(change) } } : {}),
        });
      return !failure;
    };
    const task = queue.then(run);
    const done = () => {};
    queue = task.then(done, done);
    return task;
  };
  const enqueue = (change: Change): Promise<boolean> => {
    if (disposed) return Promise.resolve(false);
    if (change.kind === "edit" || change.kind === "tag") {
      const edit = change;
      change.ids = change.ids.filter((id) => {
        const data = snapshot.items.find((item) => item.id === id)?.data;
        if (edit.kind === "edit" && edit.opening && !matchesOpening(data, edit.patch, edit.opening))
          throw editConflict();
        return (
          data &&
          Object.entries(patchFor(edit, data)).some(
            ([key, value]) => !sameValue(data[key as keyof BookmarkData], value),
          )
        );
      });
      if (!change.ids.length) return Promise.resolve(true);
    }
    if (change.kind === "add" && change.importing)
      for (const item of change.items) remainingImports.set(item.id, item);
    addPending(change);
    return schedule(change);
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    load,
    add: (items: BookmarkItem[]) => enqueue({ kind: "add", items }),
    importBookmarks: (items: BookmarkItem[]) => enqueue({ kind: "add", items, importing: true }),
    retryImport: () => {
      if (pending.some((change) => change.kind === "add" && change.importing))
        return Promise.resolve(true);
      return enqueue({ kind: "add", items: [...remainingImports.values()], importing: true });
    },
    edit: (ids: string[], patch: BookmarkPatch, opening?: BookmarkData) =>
      enqueue({ kind: "edit", ids, patch, opening }),
    /** Every tag in one change, so each bookmark is written once. */
    tag: (ids: string[], raw: readonly string[]) => {
      const tags = cleanTags(raw);
      return tags.length ? enqueue({ kind: "tag", ids, tags }) : Promise.resolve(true);
    },
    /** Rename a tag everywhere; a name already in use merges the two, and null deletes it. */
    retag: (from: string, to: string | null) => {
      const tag = to?.trim() ?? null;
      if (tag === "" || tag === from) return Promise.resolve(true);
      const ids = snapshot.items
        .filter((item) => item.data.tags?.includes(from))
        .map((item) => item.id);
      return enqueue({ kind: "tag", ids, tags: tag ? [tag] : [], from });
    },
    /** Deletes after the undo window, which stays open while `held`, as when Undo is hovered. */
    remove(ids: string[], onCommit: () => void, held: () => boolean = () => false) {
      if (disposed) return () => {};
      const change: Change = { kind: "remove", ids };
      addPending(change);
      return undoWindow.open(
        () => {
          void schedule(change);
          onCommit();
        },
        () => finishPending(change),
        held,
      );
    },
    settled: () => queue,
    dispose() {
      // Leaving Bookmarks confirms a removal still inside its undo window, and lets changes
      // already queued finish, instead of dropping what the person asked for.
      undoWindow.flush();
      disposed = true;
      readGeneration++;
      remainingImports.clear();
      listeners.clear();
    },
  };
}
export type LibraryStore = ReturnType<typeof createLibraryStore>;
