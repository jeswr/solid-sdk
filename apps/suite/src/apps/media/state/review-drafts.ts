// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import type { MediaEntry, MediaRecord } from "@jeswr/solid-media-log";
import { StorageError } from "@jeswr/storage-client";

/** What is written about an item: a review, or a note that is nobody else's business. */
export type DraftField = "review" | "privateNote";
/** Why a review isn't in the pod: a save failed, another device changed it, or its item went. */
export type ReviewState = "idle" | "saving" | "failed" | "conflict" | "gone";
export interface ReviewDraft {
  /** The item, by the identifier and the address it had when it was last seen. */
  id: string;
  url: string | null;
  title: string;
  /** Exactly what was typed. It is trimmed for saving only. */
  text: string;
  /** The saved review that the typing started from. */
  base: string | undefined;
  /** The box has focus, so what is in it stays as it is. */
  focused: boolean;
  state: ReviewState;
  /** Undo failed. Keep the words for copying, never for an automatic write. */
  detached?: boolean;
}
/** What drafts need of the open library. */
export interface ReviewLibrary {
  records: () => readonly MediaRecord[];
  /** Whether the records have been read, so that a missing one is really missing. */
  loaded: () => boolean;
  offline: () => boolean;
  change: (record: MediaRecord, patch: Partial<MediaEntry>) => Promise<void>;
  /** Media has been closed and a review could not be saved. */
  onUnsaved: (draft: ReviewDraft) => void;
}
type Item = Pick<MediaRecord, "id" | "url">;
const PAUSE_MS = 1200;
const saved = (text: string | undefined) => text?.trim() || undefined;
export const isUnsaved = (draft: ReviewDraft) => saved(draft.text) !== saved(draft.base);

/**
 * Reviews, or private notes, that are being written. They are kept apart from the page that shows them, so that a
 * save which fails after the person has moved on loses nothing and can be tried again.
 */
export class ReviewDrafts {
  private drafts: readonly ReviewDraft[] = [];
  private listeners = new Set<() => void>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private library: ReviewLibrary | undefined;
  private closed = true;
  private warning = false;
  constructor(readonly field: DraftField = "review") {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  getSnapshot = () => this.drafts;
  hasUnsaved = () => this.drafts.some(isUnsaved);

  /** Drafts are saved through this library until another one opens. Returns what closes it. */
  open(library: ReviewLibrary): () => void {
    this.library = library;
    this.closed = false;
    return () => {
      if (this.library !== library) return;
      this.closed = true;
      for (const { id } of this.drafts) void this.leave({ id, url: null });
    };
  }
  find({ id, url }: Item): ReviewDraft | undefined {
    return this.drafts.find((draft) => draft.id === id || (!!url && draft.url === url));
  }
  /** The box was entered: from here on, only the person changes what is in it. */
  focus(record: MediaRecord) {
    const draft = this.find(record);
    if (draft) this.put({ ...draft, focused: true });
    else this.put(this.start(record));
  }
  type(record: MediaRecord, text: string) {
    const draft = this.find(record) ?? this.start(record);
    this.put({
      ...draft,
      text,
      focused: true,
      state: draft.state === "failed" ? "idle" : draft.state,
    });
    this.later(draft.id);
  }
  /** The box was left, or its page was: save now, except over someone else's version. */
  leave(item: Item): Promise<void> {
    const draft = this.find(item);
    if (!draft) return Promise.resolve();
    this.put({ ...draft, focused: false });
    return this.save(draft.id);
  }
  /** Try everything that waits, once the library is open and connected. */
  saveAll() {
    for (const { id } of this.drafts) void this.save(id);
  }
  retry(item: Item): Promise<void> {
    const draft = this.find(item);
    return draft ? this.save(draft.id) : Promise.resolve();
  }
  /** The person has seen both versions and chose this one. */
  keepMine(record: MediaRecord): Promise<void> {
    const draft = this.find(record);
    if (!draft) return Promise.resolve();
    this.put({ ...draft, base: record.data[this.field], state: "idle" });
    return this.save(draft.id);
  }
  /** Take a draft away, such as with its item. Returned so that undo can put it back. */
  take(item: Item): ReviewDraft | undefined {
    const draft = this.find(item);
    if (draft) this.publish(this.drafts.filter((other) => other !== draft));
    return draft;
  }
  keepForCopy(draft: ReviewDraft): ReviewDraft {
    // Another item may have taken the deleted one's address.
    const copy: ReviewDraft = {
      ...draft,
      id: crypto.randomUUID(),
      url: null,
      focused: false,
      state: "gone",
      detached: true,
    };
    this.put(copy);
    return copy;
  }
  putBack(draft: ReviewDraft): Promise<void> {
    this.put({ ...draft, state: draft.state === "saving" ? "idle" : draft.state });
    return this.save(draft.id);
  }

  private start(record: MediaRecord): ReviewDraft {
    const { id, url, data } = record;
    const base = data[this.field];
    return { id, url, title: data.title, text: base ?? "", base, focused: true, state: "idle" };
  }
  private put(draft: ReviewDraft) {
    const others = this.drafts.filter(({ id }) => id !== draft.id);
    this.publish([...others, draft]);
  }
  private publish(drafts: readonly ReviewDraft[]) {
    this.drafts = drafts;
    const unsaved = this.hasUnsaved();
    if (unsaved !== this.warning) {
      this.warning = unsaved;
      if (unsaved) window.addEventListener("beforeunload", warn);
      else window.removeEventListener("beforeunload", warn);
    }
    for (const listener of this.listeners) listener();
  }
  private later(id: string) {
    clearTimeout(this.timers.get(id));
    this.timers.set(
      id,
      setTimeout(() => void this.save(id), PAUSE_MS),
    );
  }
  private async save(id: string): Promise<void> {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    const draft = this.drafts.find((other) => other.id === id);
    const library = this.library;
    // A save that is under way looks again at the text when it ends.
    if (!draft || draft.detached || !library || draft.state === "saving") return;
    if (!isUnsaved(draft)) {
      if (!draft.focused) this.take(draft);
      return;
    }
    const stop = (state: ReviewState) => {
      const current = this.drafts.find((other) => other.id === id);
      if (!current) return;
      const stopped = { ...current, state };
      this.put(stopped);
      if (this.closed) library.onUnsaved(stopped);
    };
    if (draft.state === "conflict") return stop("conflict");
    if (library.offline()) return stop("idle");
    const text = saved(draft.text);
    const find = () =>
      library
        .records()
        .find((record) => record.id === draft.id || (!!draft.url && record.url === draft.url));
    const record = find();
    if (!record) return stop(library.loaded() ? "gone" : "idle");
    const other = saved(record.data[this.field]);
    if (other !== saved(draft.base) && other !== text) return stop("conflict");
    this.put({ ...draft, state: "saving" });
    try {
      await library.change(record, { [this.field]: text });
    } catch (error) {
      if (!find()) return stop("gone");
      return stop(
        error instanceof StorageError && error.code === "precondition-failed"
          ? "conflict"
          : "failed",
      );
    }
    const current = this.drafts.find((later) => later.id === id);
    if (!current) return;
    this.put({ ...current, url: find()?.url ?? current.url, base: text, state: "idle" });
    // Typing that went on meanwhile is saved at its own pause, or at once if the box was left.
    if (!current.focused) return this.save(id);
    if (saved(current.text) !== text) this.later(id);
  }
}
function warn(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = "";
}

const accounts = new Map<string, ReviewDrafts>();
/** One account's drafts, kept in memory until the tab closes and never shown to another account. */
export function reviewDraftsFor(account: string, field: DraftField = "review"): ReviewDrafts {
  const key = `${field} ${account}`;
  let drafts = accounts.get(key);
  if (!drafts) {
    drafts = new ReviewDrafts(field);
    accounts.set(key, drafts);
  }
  return drafts;
}
