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
  renumber,
  type StoredDeck,
  serializeDeck,
} from "@jeswr/solid-slides";
import { DeckHistory } from "./history";
import { mergeDecks } from "./merge";
export interface DeckConflict {
  url: string;
  local: Deck;
  remote: StoredDeck;
}
export interface SlidesSnapshot {
  decks: StoredDeck[];
  /** Presentation files the last listing could not open. */
  broken: BrokenDeck[];
  pending: number;
  error: boolean;
  /** One per presentation, oldest first. */
  conflicts: DeckConflict[];
  /** The conflict to resolve now; the others wait their turn. */
  conflict: DeckConflict | null;
  /** Presentations from elsewhere that no longer take this account's changes. */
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
/** How often other people's newer versions are taken in before one save gives up. */
const MERGE_RETRIES = 5;
/** Whether a pod turned a save away because of who is asking. */
const turnedAway = (error: unknown) =>
  error instanceof Error &&
  "code" in error &&
  (error.code === "unauthenticated" || error.code === "forbidden");
/** Deck-specific serial autosave; failed snapshots remain editable and retryable. */
export class SlidesStore {
  private state: SlidesSnapshot;
  private listeners = new Set<() => void>();
  private dirty = new Map<string, number>();
  private generation = 0;
  private aliases = new Map<string, string>();
  resolveUrl = (url: string): string => this.aliases.get(url) ?? url;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private saving: Promise<void> | undefined;
  private queued: Promise<void> | undefined;
  private exitSaving: Promise<void> | undefined;
  private trash = new Map<string, Removal>();
  private sent = new Map<string, Deck[]>();
  /** Creations not yet on the pod: they use temporary URLs until the pod names them. */
  private unsaved = new Set<string>();
  /**
   * Edit history per presentation, for this visit only. It is never written to device storage,
   * and a presentation replaced by the pod's version starts a fresh history: the remembered
   * steps describe a deck that is no longer the one on screen.
   */
  private history = new Map<string, DeckHistory>();
  /** What the pod held at the version each presentation is on: what both sides' edits start from. */
  private base = new Map<string, Deck>();
  private refreshing = new Map<string, Promise<void>>();
  /**
   * Unsaved edits to presentations outside the collection, found on this device. They wait here
   * until the presentation is opened again: only then may its pod be asked for anything.
   */
  private parked = new Map<string, StoredDeck>();
  constructor(
    private repository: DeckRepository,
    decks: StoredDeck[],
    private report: (message: string) => void,
    private persist: (value: string) => void = () => {},
    broken: BrokenDeck[] = [],
  ) {
    this.state = {
      decks,
      broken,
      pending: 0,
      error: false,
      conflicts: [],
      conflict: null,
      refused: [],
    };
    for (const { url, deck } of decks) this.base.set(url, deck);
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
    };
    try {
      this.persist(
        JSON.stringify({
          drafts: [
            ...this.state.decks
              .filter((entry) => this.dirty.has(entry.url))
              .map((entry) => (this.unsaved.has(entry.url) ? { ...entry, unsaved: true } : entry)),
            ...this.parked.values(),
          ].map((entry) => ({ ...entry, base: this.base.get(entry.url) })),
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
        }),
      );
    } catch {
      this.report("Device storage is full. Keep this page open until your edits save.");
    }
    for (const listener of this.listeners) listener();
  }
  private inCollection(url: unknown): url is string {
    return typeof url === "string" && url.startsWith(this.repository.container);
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
  /** Each saved entry is restored on its own, so one bad entry never loses the others. */
  restore(value: string) {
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
        // Without it, a change made elsewhere meanwhile can't be told from one made here.
        if (draft.base) this.base.set(restored.url, decodeDeck(JSON.stringify(draft.base)));
        else this.base.delete(restored.url);
        if (!this.inCollection(restored.url)) {
          this.parked.set(restored.url, restored);
          continue;
        }
        this.state.decks = [
          ...this.state.decks.filter((entry) => entry.url !== restored.url),
          restored,
        ];
        this.dirty.set(restored.url, ++this.generation);
        if (draft.unsaved === true) this.unsaved.add(restored.url);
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
        // An unsaved creation is never deleted from the pod, and an undo resumes creating it.
        if (removed.unsaved === true) this.unsaved.add(item.url);
        if (removed.unsaved === true || removed.edited === true)
          this.dirty.set(item.url, ++this.generation);
        const deletion: Removal = { item, deadline: removed.deadline, timer: undefined };
        deletion.timer = setTimeout(
          () => {
            void this.deleteAfterUndo(removed.url, deletion);
          },
          Math.max(0, removed.deadline - Date.now()),
        );
        this.trash.set(removed.url, deletion);
        this.state.decks = this.state.decks.filter((entry) => entry.url !== item.url);
      } catch {
        failed++;
      }
    }
    this.publish({});
    if (failed) this.report("A saved draft could not be opened. Your pod files are unchanged.");
    if (this.dirty.size) this.schedule();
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
      entry === existing ? { ...existing, remote: next.remote } : entry,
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
    const draft = canWrite === false ? undefined : this.parked.get(url);
    if (draft) {
      this.parked.delete(url);
      this.dirty.set(url, ++this.generation);
    } else if (this.dirty.has(url)) return;
    else this.base.set(url, opened.deck);
    this.history.delete(url);
    this.publish({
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
    this.dirty.delete(url);
    this.history.delete(url);
    this.publish({
      refused: this.state.refused.filter((entry) => entry !== url),
      decks: this.state.decks.filter((entry) => entry.url !== url),
    });
    return this.add({ ...item.deck, name: `${item.deck.name} (your copy)` });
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
    for (let round = 0; round < 2 && !this.isSaved(url); round++) await this.flush();
    return this.isSaved(url) ? this.resolveUrl(url) : undefined;
  }
  /** Points slides at copies of the same pictures. Nothing changes to look at, so no undo step. */
  replacePictures(url: string, copies: ReadonlyMap<string, string>) {
    url = this.resolveUrl(url);
    const deck = this.state.decks.find((entry) => entry.url === url)?.deck;
    if (!deck || !copies.size) return;
    this.apply(url, {
      ...deck,
      slides: deck.slides.map((slide) => ({
        ...slide,
        ...(slide.image ? { image: copies.get(slide.image) ?? slide.image } : {}),
      })),
    });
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
      void this.flush();
    }, 650);
  }
  /**
   * `keepalive` lets the request outlive the page. Only a real teardown (`teardown`) sends a
   * second, concurrent snapshot while a save is in flight, because a normal request can be
   * cancelled by unload; otherwise the keepalive save waits for the one in flight.
   */
  flush(keepalive = false, teardown = keepalive): Promise<void> {
    clearTimeout(this.timer);
    if (this.saving) {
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
    this.saving = this.saveDirty(keepalive).finally(() => {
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
  private async saveDirty(keepalive: boolean, updatesOnly = false) {
    const failed = new Set<string>();
    for (const [url, version] of [...this.dirty]) {
      const item = this.state.decks.find((entry) => entry.url === url);
      if (!item) continue;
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
    version: number | undefined,
    keepalive: boolean,
  ): Promise<boolean> {
    let current = item;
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
        if (!(error instanceof DeckConflictError)) {
          const refused = !this.inCollection(url) && turnedAway(error);
          this.publish({
            error: true,
            ...(refused && !this.state.refused.includes(url)
              ? { refused: [...this.state.refused, url] }
              : {}),
          });
          // The editor explains a refusal and offers to keep a copy.
          if (refused) return false;
          this.report(
            error instanceof DeckVersionError
              ? "Your pod didn't confirm this presentation's version, so Slides can't save over it safely. Your edits are kept on this device."
              : "Couldn't save your presentation. Your edits are kept on this device. Retry when connected.",
          );
          return false;
        }
        const latest = this.state.decks.find((entry) => entry.url === url)?.deck ?? error.local;
        const latestVersion = this.dirty.get(url);
        const remote = await serializeDeck(url, error.remote.deck);
        if ((await serializeDeck(url, latest)) === remote) {
          this.settleSaved(url, error.remote, latestVersion);
          return true;
        }
        const ours = await this.sentBefore(url, remote);
        if (ours && attempt < OWN_VERSION_RETRIES) {
          // The pod holds a snapshot this store sent (say, an overlapping keepalive save):
          // carry on from that version instead of reporting a conflict with ourselves.
          this.base.set(url, error.remote.deck);
          current = { ...error.remote, deck: latest };
          version = latestVersion;
          continue;
        }
        // Someone else saved meanwhile: save both people's changes.
        const joined = !ours && attempt < MERGE_RETRIES && this.join(url, error.remote);
        if (joined) {
          current = joined;
          version = this.dirty.get(url);
          continue;
        }
        // Edits typed during the comparisons above are part of the local copy too: read the
        // deck again now, after the last await, so the conflict keeps them.
        const local = this.state.decks.find((entry) => entry.url === url)?.deck ?? latest;
        this.dirty.delete(url);
        // The pod's version replaces the deck on screen, so its earlier steps no longer apply.
        this.history.delete(url);
        this.base.set(url, error.remote.deck);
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
  private settleSaved(url: string, saved: StoredDeck, version: number | undefined) {
    if (url !== saved.url) {
      this.aliases.set(url, saved.url);
      const history = this.history.get(url);
      if (history) {
        this.history.delete(url);
        this.history.set(saved.url, history);
      }
    }
    this.unsaved.delete(url);
    this.base.delete(url);
    this.base.set(saved.url, saved.deck);
    if (this.dirty.get(url) === version || !this.dirty.has(url)) this.dirty.delete(url);
    else {
      this.dirty.delete(url);
      this.dirty.set(saved.url, ++this.generation);
    }
    this.publish({
      error: false,
      refused: this.state.refused.filter((entry) => entry !== url),
      decks: this.state.decks.map((entry) =>
        entry.url === url ? { ...saved, deck: entry.deck } : entry,
      ),
    });
    // A deck deleted while creation was in flight stays deleted, with its actual URL.
    const removed = this.trash.get(url);
    if (removed) removed.item = { ...saved, deck: removed.item.deck };
  }
  /**
   * Puts what someone else saved under the edits made here, and moves on to that version.
   * Undefined when the two can't be joined.
   */
  private join(url: string, remote: StoredDeck): StoredDeck | undefined {
    const base = this.base.get(url);
    const item = this.state.decks.find((entry) => entry.url === url);
    if (!base || !item) return;
    const over = (mine: Deck) => mergeDecks(base, mine, remote.deck);
    const deck = this.dirty.has(url) ? over(item.deck) : remote.deck;
    if (!deck) return;
    this.history.get(url)?.rebase(over);
    this.base.set(url, remote.deck);
    // While edits wait here, a save finds out for itself whether it is still allowed.
    const { canWrite = item.canWrite } = this.dirty.has(url) ? item : remote;
    const joined = {
      url,
      etag: remote.etag,
      deck,
      ...(canWrite === undefined ? {} : { canWrite }),
    };
    this.publish({
      decks: this.state.decks.map((entry) => (entry.url === url ? joined : entry)),
    });
    return joined;
  }
  /** Shows what others have saved since, with the edits made here. Fails when it can't be read. */
  refresh(url: string): Promise<void> {
    url = this.resolveUrl(url);
    const again = this.refreshing.get(url);
    if (again) return again;
    const run = this.takeLatest(url).finally(() => this.refreshing.delete(url));
    this.refreshing.set(url, run);
    return run;
  }
  private async takeLatest(url: string) {
    const version = () => this.state.decks.find((entry) => entry.url === url)?.etag;
    for (let attempt = 0; attempt < MERGE_RETRIES; attempt++) {
      // A save under way settles what the pod holds by itself.
      await this.saving;
      const before = version();
      if (before === undefined || this.unsaved.has(url)) return;
      const remote = await this.repository.read(url);
      const own =
        this.dirty.has(url) && (await this.sentBefore(url, await serializeDeck(url, remote.deck)));
      if (this.saving || version() !== before) continue;
      // The pod may have taken a save that this page never heard back about.
      if (own) this.base.set(url, remote.deck);
      if (remote.etag !== before) this.join(url, remote);
      return;
    }
  }
  /** Resolves the oldest conflict. */
  resolveConflict(keepCopy: boolean): string | undefined {
    const [conflict, ...rest] = this.state.conflicts;
    if (!conflict) return;
    this.publish({ conflicts: rest });
    if (keepCopy)
      return this.add({ ...conflict.local, name: `${conflict.local.name} (your copy)` });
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
    try {
      if (!this.unsaved.has(removed.item.url)) {
        // What comes back from Trash has to hold the last edits too.
        if (this.dirty.has(removed.item.url)) {
          const { deck } = removed.item;
          this.remember(removed.item.url, deck);
          removed.item = { ...(await this.repository.save(removed.item, deck)), deck };
          this.dirty.delete(removed.item.url);
        }
        await this.repository.remove(removed.item);
      }
      this.dirty.delete(url);
      this.dirty.delete(removed.item.url);
      this.unsaved.delete(removed.item.url);
      this.history.delete(url);
      this.history.delete(removed.item.url);
      this.trash.delete(url);
      this.publish({});
    } catch {
      this.putBack(url, removed);
      this.report("Couldn't delete this presentation. It has been restored.");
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
