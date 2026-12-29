// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6

import { safeHttpIri } from "@jeswr/rdf-serialize";
import {
  type BrokenDeck,
  type Deck,
  DeckConflictError,
  type DeckRepository,
  DeckVersionError,
  decodeDeck,
  movePictures,
  renumber,
  type StoredDeck,
  serializeDeck,
  slidePictures,
} from "@jeswr/solid-slides";
import { turnedAway } from "../lib/access-error";
import { mergeDecks } from "../lib/merge";
import { DeckHistory } from "./history";
export interface DeckConflict {
  url: string;
  local: Deck;
  /** The last known version. When missing, there is no confirmation that it still exists. */
  remote: StoredDeck;
  missing?: true;
}
export interface SlidesSnapshot {
  decks: StoredDeck[];
  /** Presentation files the last listing could not open. */
  broken: BrokenDeck[];
  pending: number;
  error: boolean;
  /** At least one edit isn't backed up on this device. */
  deviceError: boolean;
  /** One per presentation, oldest first. */
  conflicts: DeckConflict[];
  /** The conflict to resolve now; the others wait their turn. */
  conflict: DeckConflict | null;
  /** Presentations the storage no longer lets this account read. */
  unreadable: readonly string[];
  /** Presentations that no longer take this account's changes. */
  refused: readonly string[];
}
interface Removal {
  item: StoredDeck;
  deadline: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** Set once the deletion is under way. */
  running?: Promise<void>;
  /** The file is on its way to Trash, so this can no longer be taken back here. */
  moving?: boolean;
}
/** Snapshots remembered per presentation to recognise this store's own earlier writes. */
const SENT_LIMIT = 4;
/** Retries from a version this store wrote itself before a mismatch counts as a conflict. */
const OWN_VERSION_RETRIES = 2;
/** Attempts at bringing in what others save while this store is saving. */
const MERGE_ATTEMPTS = 5;
/** Focus and change notices wait for the read in progress, but only for this long. */
const REFRESH_TIMEOUT_MS = 90_000;
const isGone = (error: unknown) =>
  error instanceof Error && "code" in error && error.code === "not-found";
/** Deck-specific serial autosave; failed snapshots remain editable and retryable. */
export class SlidesStore {
  private state: SlidesSnapshot;
  private listeners = new Set<() => void>();
  private savedListeners = new Set<(url: string) => void>();
  onSaved(listener: (url: string) => void) {
    this.savedListeners.add(listener);
    return () => this.savedListeners.delete(listener);
  }
  private dirty = new Map<string, number>();
  private failures = new Set<string>();
  hasEdits(url: string) {
    return this.dirty.has(this.resolveUrl(url));
  }
  failed(url: string) {
    return this.failures.has(this.resolveUrl(url));
  }
  private generation = 0;
  private acknowledged = new Map<string, number>();
  private aliases = new Map<string, string>();
  resolveUrl = (url: string): string => this.aliases.get(url) ?? url;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private saving: Promise<void> | undefined;
  private queued: Promise<void> | undefined;
  private exitSaving: Promise<void> | undefined;
  private trash = new Map<string, Removal>();
  private sent = new Map<string, Deck[]>();
  /** What the pod last held, as far as this store knows: the version edits here started from. */
  private bases = new Map<string, StoredDeck>();
  /** Creations not yet on the pod: they use temporary URLs until the pod names them. */
  private unsaved = new Set<string>();
  /**
   * Edit history per presentation, for this visit only. It is never written to device storage,
   * and a presentation replaced by the pod's version starts a fresh history: the remembered
   * steps describe a deck that is no longer the one on screen.
   */
  private history = new Map<string, DeckHistory>();
  /**
   * Unsaved edits to presentations outside the collection, found on this device. They wait here
   * until the presentation is opened again: only then may its pod be asked for anything.
   */
  private parked = new Map<string, StoredDeck & { refused?: boolean }>();
  constructor(
    private repository: DeckRepository,
    decks: StoredDeck[],
    private report: (message: string) => void,
    private persist: (value: string) => void = () => {},
    broken: BrokenDeck[] = [],
  ) {
    for (const deck of decks) this.bases.set(deck.url, deck);
    this.state = {
      decks,
      broken,
      pending: 0,
      error: false,
      deviceError: false,
      conflicts: [],
      conflict: null,
      refused: [],
      unreadable: [],
    };
  }
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  private publish(patch: Partial<SlidesSnapshot>) {
    const conflicts = patch.conflicts ?? this.state.conflicts;
    this.state = {
      ...this.state,
      ...patch,
      conflicts,
      conflict: conflicts[0] ?? null,
      pending: this.dirty.size,
      error: this.failures.size > 0,
    };
    const drafts = [
      ...this.state.decks.filter((entry) => this.dirty.has(entry.url)),
      ...this.parked.values(),
    ];
    const record = {
      drafts: drafts.map((entry) => ({
        ...entry,
        ...(this.unsaved.has(entry.url) ? { unsaved: true } : {}),
        ...(this.state.refused.includes(entry.url) ? { refused: true } : {}),
      })),
      conflicts: this.state.conflicts,
      trash: [...this.trash].map(([url, removed]) => ({
        url,
        item: removed.item,
        deadline: removed.deadline,
        ...(this.unsaved.has(removed.item.url)
          ? { unsaved: true }
          : this.dirty.has(removed.item.url)
            ? { edited: true }
            : {}),
      })),
    };
    const previousError = this.state.deviceError;
    try {
      // The version a person started from allows an offline draft to join later changes.
      // If the device is almost full, keep the person's writing even without that version.
      const backed = record.drafts.map((entry) => {
        const base = this.bases.get(entry.url);
        return base && base.etag === entry.etag ? { ...entry, base: base.deck } : entry;
      });
      try {
        this.persist(JSON.stringify({ ...record, drafts: backed }));
      } catch (error) {
        if (!backed.some((entry) => "base" in entry)) throw error;
        this.persist(JSON.stringify(record));
      }
      this.state.deviceError = false;
    } catch {
      this.state.deviceError = !!(drafts.length || conflicts.length || this.trash.size);
      if (this.state.deviceError && !previousError)
        this.report(
          "Device storage is full or unavailable. Keep this page open until your edits save.",
        );
    }
    for (const listener of this.listeners) listener();
  }
  private inCollection(url: unknown): url is string {
    const { container } = this.repository;
    if (typeof url !== "string" || !url.startsWith(container) || safeHttpIri(url) !== url)
      return false;
    const leaf = url.slice(container.length);
    // A recovered address must still denote a direct child after URL normalisation.
    return leaf.length > 0 && !/[/?#]|%(?:2f|5c)/i.test(leaf) && new URL(url).href === url;
  }
  /** `anywhere` also allows a presentation opened by its address. */
  private decodeStored(
    value: { url: unknown; etag: unknown; deck: unknown },
    anywhere = false,
  ): StoredDeck {
    if (
      typeof value.url !== "string" ||
      typeof value.etag !== "string" ||
      !(this.inCollection(value.url) || (anywhere && safeHttpIri(value.url) === value.url))
    )
      throw new TypeError("Draft outside this collection");
    return { url: value.url, etag: value.etag, deck: decodeDeck(JSON.stringify(value.deck)) };
  }
  /** Adopt all the closed windows in a single durable write, even when they share a URL. */
  restore(records: string | readonly string[]) {
    const deletions: (() => void)[] = [];
    for (const value of typeof records === "string" ? [records] : records)
      this.restoreRecord(value, deletions);
    // Look for edits from all the other windows before acting on any one window's deletion.
    for (const resume of deletions) resume();
    this.publish({});
    if (this.dirty.size) this.schedule();
  }
  /** Each saved entry is restored on its own, so one bad entry never loses the others. */
  private restoreRecord(value: string, deletions: (() => void)[]) {
    let saved: {
      drafts?: unknown;
      conflict?: unknown;
      conflicts?: unknown;
      trash?: unknown;
    };
    try {
      const parsed = JSON.parse(value);
      saved = Array.isArray(parsed) ? { drafts: parsed } : parsed;
      if (!saved || typeof saved !== "object") throw new TypeError("Not a draft record");
    } catch {
      this.report("A saved draft could not be opened. Your pod files are unchanged.");
      return;
    }
    let failed = 0;
    const list = (entries: unknown) => (Array.isArray(entries) ? entries : []);
    for (const draft of list(saved.drafts)) {
      try {
        const restored = this.decodeStored(draft, true);
        const { url, etag } = restored;
        const previous = this.dirty.has(url)
          ? this.state.decks.find((entry) => entry.url === url)
          : this.parked.get(url);
        const known = this.bases.get(url);
        let base = known?.etag === etag ? known : undefined;
        if (!base && draft.base && !draft.unsaved) {
          try {
            base = { url, etag, deck: decodeDeck(JSON.stringify(draft.base)) };
          } catch {
            failed++;
          }
        }
        if (previous) {
          if (JSON.stringify(restored.deck) === JSON.stringify(previous.deck)) continue;
          const joined =
            base && previous.etag === etag && mergeDecks(base.deck, restored.deck, previous.deck);
          if (!joined) {
            this.state.conflicts = this.withConflict(this.state.conflicts, {
              url,
              local: restored.deck,
              remote: previous,
            });
            continue;
          }
          restored.deck = joined;
        }
        if (base) this.bases.set(url, base);
        if (!this.inCollection(url)) {
          const refused = draft.refused === true || this.parked.get(url)?.refused;
          this.parked.set(url, refused ? { ...restored, refused } : restored);
          continue;
        }
        this.state.decks = [
          ...this.state.decks.filter((entry) => entry.url !== restored.url),
          restored,
        ];
        this.dirty.set(restored.url, ++this.generation);
        if (draft.unsaved === true) this.unsaved.add(restored.url);
        if (draft.refused === true && !this.state.refused.includes(url)) {
          this.failures.add(url);
          this.state.refused = [...this.state.refused, url];
        }
      } catch {
        failed++;
      }
    }
    for (const conflict of [
      ...list(saved.conflicts),
      ...(saved.conflict ? [saved.conflict] : []),
    ]) {
      try {
        const remote = this.decodeStored(conflict.remote, true);
        // withConflict may replace the state with one that holds an extra copy.
        const conflicts = this.withConflict(this.state.conflicts, {
          url: remote.url,
          local: decodeDeck(JSON.stringify(conflict.local)),
          remote,
          ...(conflict.missing === true ? { missing: true } : {}),
        });
        this.state.conflicts = conflicts;
      } catch {
        failed++;
      }
    }
    for (const removed of list(saved.trash)) {
      try {
        if (!this.inCollection(removed.url) || !Number.isFinite(removed.deadline)) continue;
        const item = this.decodeStored(removed.item);
        deletions.push(() => {
          const wrote = removed.edited === true || removed.unsaved === true;
          // A creation may have acquired a permanent address while the window was closing.
          // Match that address, and reconcile edits before scheduling one move to Trash.
          const waiting = this.trash.get(item.url);
          if (waiting) {
            if (!wrote) return;
            const otherEdit = this.dirty.has(item.url);
            if (otherEdit && JSON.stringify(waiting.item.deck) === JSON.stringify(item.deck))
              return;
            clearTimeout(waiting.timer);
            this.trash.delete(item.url);
            if (otherEdit) this.state.decks = [waiting.item, ...this.state.decks];
          }
          const edited = this.state.decks.find(
            (entry) => entry.url === item.url && this.dirty.has(item.url),
          );
          if (edited) {
            if (wrote && JSON.stringify(edited.deck) !== JSON.stringify(item.deck))
              this.state.conflicts = this.withConflict(this.state.conflicts, {
                url: item.url,
                local: item.deck,
                remote: edited,
              });
            this.report(
              "A presentation has changes in another tab. It hasn’t been moved to Trash.",
            );
            return;
          }
          // An unsaved creation is never deleted from the pod, and an undo resumes creating it.
          if (removed.unsaved === true) this.unsaved.add(item.url);
          if (wrote) this.dirty.set(item.url, ++this.generation);
          const deletion: Removal = { item, deadline: removed.deadline, timer: undefined };
          deletion.timer = setTimeout(
            () => {
              void this.deleteAfterUndo(item.url, deletion);
            },
            Math.max(0, removed.deadline - Date.now()),
          );
          this.trash.set(item.url, deletion);
          this.state.decks = this.state.decks.filter((entry) => entry.url !== item.url);
        });
      } catch {
        failed++;
      }
    }
    if (failed) this.report("A saved draft could not be opened. Your pod files are unchanged.");
  }
  /**
   * The first conflict for a presentation keeps its local edits; a later one updates the pod
   * side, and its different local edits become a separate unsaved copy instead of being lost.
   * The copy is added to the decks in place; the caller publishes.
   */
  private withConflict(conflicts: DeckConflict[], next: DeckConflict): DeckConflict[] {
    const existing = conflicts.find((entry) => entry.url === next.url);
    if (!existing) return [...conflicts, next];
    if (JSON.stringify(existing.local) !== JSON.stringify(next.local)) {
      const copy = this.draft({ ...next.local, name: `${next.local.name} (your copy)` });
      this.state = { ...this.state, decks: [copy, ...this.state.decks] };
      this.schedule();
    }
    return conflicts.map((entry) =>
      entry === existing ? { ...next, local: existing.local } : entry,
    );
  }
  /** Registers an unsaved creation without publishing it. */
  private draft(deck: Deck): StoredDeck {
    const url = `${this.repository.container}draft-${crypto.randomUUID()}.ttl`;
    this.unsaved.add(url);
    this.dirty.set(url, ++this.generation);
    return { url, etag: "", deck };
  }
  /**
   * Shows a presentation opened by its address rather than from the collection: another person's,
   * or one kept elsewhere in this pod. Unsaved edits left on this device come back first, on the
   * version they were made to, so a change made since is still noticed. If this account can only
   * view the presentation, they stay aside (`parkedDraft`).
   */
  adopt(opened: StoredDeck) {
    const { url, canWrite } = opened;
    const parked = canWrite === false ? undefined : this.parked.get(url);
    let draft: StoredDeck | undefined;
    if (parked) {
      const { refused, ...entry } = parked;
      draft = entry;
      if (refused) this.failures.add(url);
      this.parked.delete(url);
      this.dirty.set(url, ++this.generation);
    } else if (this.dirty.has(url)) return;
    if (!draft || this.bases.get(url)?.etag !== draft.etag) this.bases.set(url, opened);
    this.history.delete(url);
    this.publish({
      ...(parked?.refused ? { refused: [...this.state.refused, url] } : {}),
      decks: [
        draft ? { ...draft, ...(canWrite ? { canWrite } : {}) } : opened,
        ...this.state.decks.filter((entry) => entry.url !== url),
      ],
    });
    if (draft) this.schedule();
  }
  /** Edits made earlier on this device to a presentation this account can now only view. */
  parkedDraft(url: string): Deck | undefined {
    return this.parked.get(url)?.deck;
  }
  /** Saves those edits as a presentation in this account's own pod. */
  keepParked(url: string): string | undefined {
    const draft = this.parked.get(url);
    if (!draft) return;
    this.parked.delete(url);
    return this.add({ ...draft.deck, name: `${draft.deck.name} (your copy)` });
  }
  /** Moves the edits a pod turned away into a copy in this account's own pod. */
  keepRefused(url: string): string | undefined {
    const item = this.state.decks.find((entry) => entry.url === url);
    if (!item || !this.state.refused.includes(url)) return;
    this.finishEdits(url);
    this.history.delete(url);
    const copy = this.draft({ ...item.deck, name: `${item.deck.name} (your copy)` });
    this.publish({
      refused: this.state.refused.filter((entry) => entry !== url),
      decks: [copy, ...this.state.decks.filter((entry) => entry.url !== url)],
    });
    this.schedule();
    return copy.url;
  }
  add(deck: Deck): string {
    const created = this.draft(deck);
    this.publish({ decks: [created, ...this.state.decks] });
    this.schedule();
    return created.url;
  }
  /**
   * `coalesce` names the field being typed in; rapid edits under one name share an undo step.
   */
  edit(url: string, deck: Deck, coalesce?: string) {
    url = this.resolveUrl(url);
    const current = this.state.decks.find((entry) => entry.url === url);
    if (!current || current.canWrite === false) return;
    let history = this.history.get(url);
    if (!history) {
      history = new DeckHistory();
      this.history.set(url, history);
    }
    history.record(current.deck, coalesce);
    this.apply(url, deck);
  }
  /** Whether a presentation is on the pod yet, rather than waiting for its first save. */
  isSaved(url: string): boolean {
    return !this.unsaved.has(this.resolveUrl(url));
  }
  /** Saves a new presentation now and gives its address on the pod, or nothing if that failed. */
  async whenSaved(url: string): Promise<string | undefined> {
    // The first round may join a save that started before this presentation was added.
    for (
      let round = 0;
      round < 2 && !this.isSaved(url) && !this.state.refused.includes(url);
      round++
    )
      await this.flush(false, false, false);
    return this.isSaved(url) ? this.resolveUrl(url) : undefined;
  }
  /** Saves everything done to a presentation so far; false if the pod doesn't have it all. */
  async settle(url: string): Promise<boolean> {
    const left = () => this.dirty.has(this.resolveUrl(url));
    // The first round may join a save that started before the latest edit.
    for (
      let round = 0;
      round < 2 && left() && !this.state.refused.includes(this.resolveUrl(url));
      round++
    )
      await this.flush(false, false, false);
    return !!this.settled(url);
  }
  /** A conflict can clear the save queue while the local version still needs a decision. */
  private settled(url: string) {
    url = this.resolveUrl(url);
    if (
      this.dirty.has(url) ||
      this.state.unreadable.includes(url) ||
      this.state.conflicts.some((entry) => entry.url === url)
    )
      return;
    return this.state.decks.find((entry) => entry.url === url && entry.canWrite !== false);
  }
  /** Only the uploaded pictures the saved presentation actually shows may be shared. */
  async savedPictures(url: string, pictures: readonly string[]) {
    await this.settle(url);
    const item = this.settled(url);
    if (!item) return;
    const shown = new Set(item.deck.slides.flatMap(slidePictures));
    return pictures.filter((image) => shown.has(image));
  }
  /** A refresh while the current version was being archived must not be overwritten. */
  restoreVersion(url: string, before: Deck, version: Deck) {
    const item = this.settled(url);
    if (!item || item.deck !== before) return false;
    this.edit(url, { ...version, created: before.created });
    return true;
  }
  /** Points slides at copies of the same pictures, without an undo step. Only return
   * copies that are still wanted when the uploads finish, for sharing with readers. */
  replacePictures(url: string, copies: ReadonlyMap<string, string>): string[] {
    url = this.resolveUrl(url);
    const item = this.state.decks.find((entry) => entry.url === url);
    if (!item || item.canWrite === false || !copies.size) return [];
    const { deck } = item;
    const moved = (from: Deck): Deck => ({
      ...from,
      slides: from.slides.map((slide) => movePictures(slide, copies)),
    });
    // Undo and redo go back to the same copies, not to the pictures they were made from.
    this.history.get(url)?.rebase(moved);
    const shown = new Set(deck.slides.flatMap(slidePictures));
    const added = [...copies].filter(([image]) => shown.has(image)).map(([, copy]) => copy);
    if (added.length) this.apply(url, moved(deck));
    return added;
  }
  canUndoEdit(url: string): boolean {
    return this.history.get(this.resolveUrl(url))?.canUndo ?? false;
  }
  canRedoEdit(url: string): boolean {
    return this.history.get(this.resolveUrl(url))?.canRedo ?? false;
  }
  /**
   * Steps a presentation's edits back or forward. The restored deck is an ordinary unsaved
   * edit, so autosave, retries and conflict handling treat it like any other change.
   * Returns the deck before and after the step, or undefined when there is nothing to do.
   */
  private step(url: string, direction: "undo" | "redo") {
    url = this.resolveUrl(url);
    const item = this.state.decks.find((entry) => entry.url === url);
    const before = item?.canWrite === false ? undefined : item?.deck;
    const after = before && this.history.get(url)?.[direction](before);
    if (!before || !after) return;
    this.apply(url, after);
    return { before, after };
  }
  undoEdit(url: string) {
    return this.step(url, "undo");
  }
  redoEdit(url: string) {
    return this.step(url, "redo");
  }
  /**
   * Takes over what someone else, or this account on another device, has saved since. Edits not
   * saved yet stay as they are: saving them brings the two together.
   */
  async refresh(url: string, retry = false) {
    url = this.resolveUrl(url);
    const busy = () =>
      this.dirty.has(url) ||
      this.unsaved.has(url) ||
      this.state.conflicts.some((entry) => entry.url === url);
    const shown = this.state.decks.find((entry) => entry.url === url);
    if (!shown || busy() || (!retry && this.state.unreadable.includes(url))) return;
    let remote: StoredDeck;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Discovery or a stalled transport can take longer than the request it is given.
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error("Checking for changes took too long"));
      }, REFRESH_TIMEOUT_MS);
    });
    try {
      remote = await Promise.race([this.repository.read(url, controller.signal), timeout]);
    } catch (error) {
      if (!turnedAway(error)) throw error;
      if (!busy() && this.state.decks.includes(shown) && !this.state.unreadable.includes(url))
        this.publish({ unreadable: [...this.state.unreadable, url] });
      return;
    } finally {
      clearTimeout(timer);
    }
    if (busy() || !this.state.decks.includes(shown)) return;
    if (this.state.unreadable.includes(url))
      this.publish({ unreadable: this.state.unreadable.filter((entry) => entry !== url) });
    // A public read can be silent about editing rights. Silence cannot grant them.
    if (shown.canWrite === false && remote.canWrite === undefined)
      remote = { ...remote, canWrite: false };
    if (remote.etag && remote.etag === shown.etag && remote.canWrite === shown.canWrite) return;
    this.takeOver(url, remote, remote.deck, shown.deck);
  }
  /** Shows `deck`, which holds what the pod now has as `remote`, in place of `before`. */
  private takeOver(url: string, remote: StoredDeck, deck: Deck, before: Deck) {
    this.bases.set(url, remote);
    // A step back over words that someone has written anew since would mix the two.
    this.history.get(url)?.rebase((step) => mergeDecks(before, step, deck, true));
    this.publish({
      decks: this.state.decks.map((entry) => (entry.url === url ? { ...remote, deck } : entry)),
    });
  }
  private apply(url: string, deck: Deck) {
    this.dirty.set(url, ++this.generation);
    this.publish({
      decks: this.state.decks.map((entry) =>
        entry.url === url ? { ...entry, deck: { ...deck, modified: new Date() } } : entry,
      ),
    });
    this.schedule();
  }
  private schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.flush(false, false, false);
    }, 650);
  }
  /**
   * `keepalive` lets the request outlive the page. Only a real teardown (`teardown`) sends a
   * second, concurrent snapshot while a save is in flight, because a normal request can be
   * cancelled by unload; otherwise the keepalive save waits for the one in flight.
   */
  flush(
    keepalive = false,
    teardown = keepalive,
    retryRefused: boolean | string = !keepalive,
  ): Promise<void> {
    clearTimeout(this.timer);
    if (this.saving) {
      if (typeof retryRefused === "string" && this.failures.has(retryRefused)) {
        // A retry chosen while another deck is saving still belongs to this file.
        return this.saving.then(() =>
          this.failures.has(retryRefused) ? this.flush(false, false, retryRefused) : undefined,
        );
      }
      if (!keepalive) return this.saving;
      if (!teardown) {
        this.queued ??= this.saving.then(() => {
          this.queued = undefined;
          return this.dirty.size ? this.flush(true, false) : undefined;
        });
        return this.queued;
      }
      this.exitSaving ??= this.saveDirty(true, true).finally(() => {
        this.exitSaving = undefined;
      });
      return this.exitSaving;
    }
    this.saving = this.saveDirty(keepalive, false, retryRefused).finally(() => {
      this.saving = undefined;
    });
    return this.saving;
  }
  private remember(url: string, deck: Deck) {
    this.sent.set(url, [deck, ...(this.sent.get(url) ?? [])].slice(0, SENT_LIMIT));
  }
  private async sentBefore(url: string, body: string) {
    for (const deck of this.sent.get(url) ?? [])
      if ((await serializeDeck(url, { ...deck, slides: renumber(deck.slides) })) === body)
        return true;
    return false;
  }
  private async saveDirty(
    keepalive: boolean,
    updatesOnly = false,
    retryRefused: boolean | string = false,
  ) {
    const failed = new Set<string>();
    for (const url of [...this.dirty.keys()]) {
      // While an earlier file was saving a new edit or a teardown save may have arrived.
      const version = this.dirty.get(url);
      if (version === undefined) continue;
      const item = this.state.decks.find((entry) => entry.url === url);
      if (
        !item ||
        (this.state.refused.includes(url) && retryRefused !== true && retryRefused !== url)
      ) {
        failed.add(url);
        continue;
      }
      if (updatesOnly && this.unsaved.has(url)) continue;
      if (!(await this.saveOne(url, item, version, keepalive))) failed.add(url);
    }
    // One presentation that can't be saved waits for the next edit or a retry; it must not hold
    // up what was typed in the others meanwhile.
    if (!updatesOnly && [...this.dirty.keys()].some((url) => !failed.has(url))) this.schedule();
  }
  private async saveOne(
    url: string,
    item: StoredDeck,
    version: number,
    keepalive: boolean,
  ): Promise<boolean> {
    let current = item;
    const pendingVersion = () =>
      (this.acknowledged.get(url) ?? -1) >= version ? undefined : this.dirty.get(url);
    for (let attempt = 0; ; attempt++) {
      try {
        if (this.unsaved.has(url)) {
          this.settleSaved(url, await this.repository.create(current.deck), version);
          return true;
        }
        this.remember(url, current.deck);
        this.settleSaved(
          url,
          await this.repository.save(current, current.deck, keepalive),
          version,
        );
        return true;
      } catch (error) {
        const latestVersion = pendingVersion();
        if (latestVersion === undefined) return true;
        if (isGone(error) && !this.unsaved.has(url)) {
          // If the file is being removed here too, the move to Trash checks the last save.
          const shown = this.state.decks.find((entry) => entry.url === url);
          if (!shown) return false;
          this.finishEdits(url);
          this.history.delete(url);
          this.publish({
            conflicts: this.missingFile(shown),
            refused: this.state.refused.filter((entry) => entry !== url),
          });
          return false;
        }
        if (!(error instanceof DeckConflictError)) {
          const refused = turnedAway(error);
          this.failures.add(url);
          this.publish({
            ...(refused && !this.state.refused.includes(url)
              ? { refused: [...this.state.refused, url] }
              : {}),
          });
          // The editor explains a refusal and offers to keep a copy.
          if (refused) return false;
          if (this.state.deviceError) return false;
          this.report(
            error instanceof DeckVersionError
              ? "Your pod didn't confirm this presentation's version, so Slides can't save over it safely. Your edits are kept on this device."
              : "Couldn't save your presentation. Your edits are kept on this device. Retry when connected.",
          );
          return false;
        }
        const latest = this.state.decks.find((entry) => entry.url === url)?.deck ?? error.local;
        const remote = await serializeDeck(url, error.remote.deck);
        if ((await serializeDeck(url, latest)) === remote) {
          this.settleSaved(url, error.remote, latestVersion);
          return true;
        }
        const own = attempt < OWN_VERSION_RETRIES && (await this.sentBefore(url, remote));
        const localVersion = pendingVersion();
        if (localVersion === undefined) return true;
        if (own) {
          // The pod holds a snapshot this store sent (say, an overlapping keepalive save):
          // carry on from that version instead of reporting a conflict with ourselves.
          current = { ...error.remote, deck: latest };
          version = latestVersion;
          continue;
        }
        // Edits typed during the comparisons above are part of the local copy too: read the
        // deck again now, after the last await, so the conflict keeps them.
        const shown = this.state.decks.find((entry) => entry.url === url);
        const local = shown?.deck ?? latest;
        const base = this.bases.get(url);
        // Only a version that the edits are known to have started from can tell who changed what.
        const merged =
          shown && base?.etag === shown.etag && attempt < MERGE_ATTEMPTS
            ? mergeDecks(base.deck, local, error.remote.deck)
            : undefined;
        if (merged) {
          this.takeOver(url, error.remote, merged, local);
          current = { ...error.remote, deck: merged };
          version = localVersion;
          continue;
        }
        this.finishEdits(url);
        this.bases.set(url, error.remote);
        // The pod's version replaces the deck on screen, so its earlier steps no longer apply.
        this.history.delete(url);
        const conflicts = this.withConflict(this.state.conflicts, {
          url,
          local,
          remote: error.remote,
        });
        this.publish({
          conflicts,
          refused: this.state.refused.filter((entry) => entry !== url),
          decks: this.state.decks.map((entry) => (entry.url === url ? error.remote : entry)),
        });
        this.report(
          "This presentation changed elsewhere. Keep a copy of your edits or reload the pod version.",
        );
        return false;
      }
    }
  }
  /** Retire in-flight saves too, even if this address is opened again before they answer. */
  private finishEdits(url: string, version = this.generation) {
    this.acknowledged.set(url, version);
    this.dirty.delete(url);
    this.failures.delete(url);
    // Once confirmed, an earlier snapshot appearing again could be a deliberate restore.
    this.sent.delete(url);
  }
  private settleSaved(url: string, saved: StoredDeck, version: number) {
    // A teardown request and the ordinary save may finish in either order.
    if ((this.acknowledged.get(url) ?? -1) >= version) return;
    const latest = this.dirty.get(url);
    this.finishEdits(url, version);
    // An edit made after this request started may itself be on its way to the pod.
    if (latest !== undefined && latest > version) this.dirty.set(saved.url, latest);
    this.bases.set(saved.url, saved);
    if (url !== saved.url) {
      this.aliases.set(url, saved.url);
      const history = this.history.get(url);
      if (history) {
        this.history.delete(url);
        this.history.set(saved.url, history);
      }
    }
    this.unsaved.delete(url);
    // Persist a deletion that raced a creation under its actual URL and version, too.
    const removed = this.trash.get(url);
    if (removed) removed.item = { ...saved, deck: removed.item.deck };
    this.publish({
      refused: this.state.refused.filter((entry) => entry !== url),
      decks: this.state.decks.map((entry) =>
        entry.url === url ? { ...saved, deck: entry.deck } : entry,
      ),
    });
    for (const listener of this.savedListeners) listener(saved.url);
  }
  private missingFile(item: StoredDeck) {
    return this.withConflict(this.state.conflicts, {
      url: item.url,
      local: item.deck,
      remote: this.bases.get(item.url) ?? item,
      missing: true,
    });
  }
  /** Resolves the oldest conflict. */
  resolveConflict(keepCopy: boolean): string | undefined {
    const [conflict, ...rest] = this.state.conflicts;
    if (!conflict) return;
    // Only take away the exact local snapshot still on screen. A reload or a restore
    // can have brought back a file of its own at the same address.
    const decks = this.state.decks.filter(
      (item) => !conflict.missing || item.url !== conflict.url || item.deck !== conflict.local,
    );
    if (!keepCopy) {
      this.publish({ conflicts: rest, decks });
      return;
    }
    const copy = this.draft({ ...conflict.local, name: `${conflict.local.name} (your copy)` });
    this.publish({ conflicts: rest, decks: [copy, ...decks] });
    this.schedule();
    return copy.url;
  }
  remove(url: string) {
    const item = this.state.decks.find((entry) => entry.url === url);
    // Only presentations in the collection are deleted here, never another person's.
    if (!item || !this.inCollection(url)) return;
    clearTimeout(this.trash.get(url)?.timer);
    const deletion: Removal = { item, deadline: Date.now() + 6000, timer: undefined };
    deletion.timer = setTimeout(() => {
      void this.deleteAfterUndo(url, deletion);
    }, 6000);
    this.trash.set(url, deletion);
    this.publish({ decks: this.state.decks.filter((entry) => entry.url !== url) });
  }
  /** Whether the presentation is back; not if it is already in Trash, or on its way there. */
  undo(url: string): boolean {
    const removed = this.trash.get(url);
    if (!removed || removed.moving) return false;
    this.putBack(url, removed);
    return true;
  }
  private putBack(url: string, removed: Removal) {
    clearTimeout(removed.timer);
    this.trash.delete(url);
    this.publish({ decks: [removed.item, ...this.state.decks] });
    if (this.dirty.has(removed.item.url)) this.schedule();
  }
  private deleteAfterUndo(url: string, removed: Removal): Promise<void> {
    removed.running ??= this.deleteDeck(url, removed);
    return removed.running;
  }
  /**
   * Deletes the presentation file only. Its uploaded images stay: another window, device or
   * unsaved draft may still show them, and unused uploads are not garbage-collected yet.
   */
  private async deleteDeck(url: string, removed: Removal) {
    if (this.saving) await this.saving;
    if (this.trash.get(url) !== removed) return;
    removed.moving = true;
    let missing = false;
    try {
      if (!this.unsaved.has(removed.item.url)) {
        // What comes back from Trash has to hold the last edits too.
        if (this.dirty.has(removed.item.url)) {
          const { deck } = removed.item;
          this.remember(removed.item.url, deck);
          try {
            removed.item = { ...(await this.repository.save(removed.item, deck)), deck };
          } catch (error) {
            // The page could have closed during a move. Another tab could also have
            // moved an earlier version. Close its sharing in either case, keeping the
            // unconfirmed words available until the person decides what to do.
            if (!isGone(error)) throw error;
            missing = true;
          }
          if (!missing) {
            this.finishEdits(removed.item.url);
            this.bases.set(removed.item.url, removed.item);
            // If the page closes now, the next visit has nothing to save before it carries on.
            this.publish({
              refused: this.state.refused.filter((entry) => entry !== removed.item.url),
            });
          }
        }
        await this.repository.remove(removed.item);
      }
      this.finishEdits(removed.item.url);
      this.unsaved.delete(removed.item.url);
      this.history.delete(url);
      this.history.delete(removed.item.url);
      this.trash.delete(url);
      this.publish({
        ...(missing ? { conflicts: this.missingFile(removed.item) } : {}),
        refused: this.state.refused.filter((entry) => entry !== url),
      });
    } catch (error) {
      const refused = turnedAway(error);
      const savedUrl = removed.item.url;
      if (refused && this.dirty.has(savedUrl)) {
        this.failures.add(savedUrl);
        this.publish({ refused: [...new Set([...this.state.refused, savedUrl])] });
      }
      this.putBack(url, removed);
      this.report(
        refused
          ? "You don’t have permission to save or move this presentation to Trash."
          : error instanceof DeckVersionError
            ? "Slides couldn’t confirm the version you chose. Check the presentation before moving it to Trash."
            : "Couldn't delete this presentation. It has been restored.",
      );
    }
  }
  /** Saves what is pending and carries out confirmed deletions instead of dropping them. */
  async dispose() {
    clearTimeout(this.timer);
    const deletions = [...this.trash].map(([url, removed]) => {
      clearTimeout(removed.timer);
      return this.deleteAfterUndo(url, removed);
    });
    await Promise.allSettled([this.flush(true, false), ...deletions]);
  }
}
