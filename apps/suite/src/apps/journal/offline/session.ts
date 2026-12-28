// AUTHORED-BY Codex GPT-6
import type {
  EntryData,
  JournalEntry,
  JournalListOptions,
  JournalStore,
} from "@jeswr/solid-journal";
import { StorageError } from "@jeswr/storage-client";
import { openPodClient } from "@/lib/session/pod-client";
import type { PodSession } from "@/lib/session/pod-session";
import type { EditSession } from "@/shell/sync/edit-context";
import { openJournalData } from "../lib/data/store";
import { decodeEntry, isWaitingEntry, JOURNAL_REPLAY, journalFolder, keepEntry } from "./entry";

interface Availability {
  online: boolean;
  edits: EditSession | null;
}

/** A live journal with its own waiting versions projected over the most recent private list. */
export class EditableJournal implements JournalStore {
  private store?: JournalStore;
  private opening?: Promise<JournalStore> | undefined;
  private entries: JournalEntry[] = [];
  private pictures?: { session: EditSession; files: Map<string, Blob> } | undefined;
  private listing = 0;
  constructor(
    private session: PodSession,
    private current: () => Availability,
  ) {}
  get container() {
    return this.store?.container ?? journalFolder(this.session.storageUrl);
  }
  get registrationWarning() {
    return this.store?.registrationWarning;
  }
  private get edits() {
    const { edits } = this.current();
    return edits &&
      edits.account.webId === this.session.webId &&
      edits.account.storageUrl === this.session.storageUrl &&
      !edits.signal.aborted &&
      this.session.active?.() !== false
      ? edits
      : null;
  }
  private requireOnline() {
    if (!this.current().online || this.session.active?.() === false)
      throw new Error("Reconnect to make this change.");
  }
  /** Only normal, connected opening can initialise a missing folder or register the journal. */
  private open() {
    this.requireOnline();
    this.opening ??= (async () => {
      const store = await openJournalData(this.session);
      this.store = store;
      this.requireOnline();
      // The shell may have discovered the pod before this app's saved-read transport
      // opened. Let that transport see discovery too, so on a cold start the Journal
      // model can check the saved policies. No extra copy of the entries is needed.
      if (process.env.NEXT_PUBLIC_SUITE_TARGET === "native" && this.session.mode === "solid")
        void openPodClient(this.session).catch(() => {});
      await store.initialize({ opening: true });
      return store;
    })().catch((error: unknown) => {
      this.opening = undefined;
      throw error;
    });
    return this.opening;
  }
  async initialize() {
    if (this.current().online) await this.open();
    else if (this.session.mode !== "demo") {
      // Native's read-only transport can supply an earlier private list. Never provision or
      // change permissions while signed in from a saved account.
      try {
        this.entries = await (await openJournalData(this.session)).list();
      } catch {
        // With no verified list the only entries available here are the person's own edits.
      }
    }
  }
  async register() {
    if (this.current().online) await (await this.open()).register();
  }
  async makePrivate() {
    this.requireOnline();
    if (!this.store) throw new Error("Open your journal before changing access.");
    await this.store.makePrivate();
  }
  async list(options?: JournalListOptions): Promise<JournalEntry[]> {
    const request = ++this.listing;
    if (this.session.active?.() === false) return [];
    if (this.current().online) {
      try {
        const entries = await (await this.open()).list(options);
        if (request === this.listing) this.entries = entries;
      } catch (error) {
        if (this.current().online || !(error instanceof StorageError && error.code === "network")) {
          // Never re-expose an earlier list after the pod has refused access.
          if (request === this.listing) this.entries = [];
          throw error;
        }
      }
    }
    const visible = new Map(this.entries.map((entry) => [entry.url, entry]));
    const pictures = new Map<string, Blob>();
    const edits = this.edits;
    if (edits) {
      const { outbox } = edits;
      // If this device blocks the queue, the person's readable journal still opens.
      // Enqueue itself will reject and leave a failed save with its draft.
      await outbox.ready.catch(() => {});
      for (const item of outbox.pending()) {
        if (item.guard?.tag !== JOURNAL_REPLAY) continue;
        try {
          const bytes = await outbox.localBody(item.id);
          if (!bytes) continue; // Sent while reading.
          const { entry, pictures: local } = decodeEntry(this.session, item.url, bytes);
          visible.set(entry.url, entry);
          for (const photo of local) pictures.set(photo.url, photo.blob);
        } catch {
          // Leave unreadable work in Sync status. One broken item must not hide the others.
        }
      }
    }
    if (this.session.active?.() === false || edits !== this.edits) return [];
    if (request === this.listing)
      this.pictures = edits ? { session: edits, files: pictures } : undefined;
    return [...visible.values()];
  }
  async stage(data: EntryData, existing: JournalEntry | undefined, photos: readonly Blob[]) {
    const edits = this.edits;
    if (this.current().online && !(existing && isWaitingEntry(existing))) return;
    if (!edits || this.session.active?.() === false)
      throw new Error("This device can't keep this entry. Reconnect to save it.");
    const entry = await keepEntry(this.session, edits.outbox, data, existing, photos);
    if (this.current().online) void edits.adapter.reconnected().catch(() => {});
    return entry;
  }
  async read(url: string) {
    return (await this.open()).read(url);
  }
  async save(data: EntryData, existing?: JournalEntry) {
    try {
      return await (await this.open()).save(data, existing);
    } catch (error) {
      // Repeating a conditional edit is safe even if its answer, rather than the write, was lost.
      if (
        existing &&
        error instanceof StorageError &&
        error.code === "network" &&
        this.edits &&
        this.session.active?.() !== false
      )
        return keepEntry(this.session, this.edits.outbox, data, existing, []);
      throw error;
    }
  }
  async remove(entry: JournalEntry) {
    await this.moveAway(entry, async () => {
      const store = await this.open();
      this.requireOnline();
      await store.remove(entry);
    });
  }
  /** Deletes an entry with `move`. One that is still waiting has no document in the pod to move. */
  async moveAway(entry: JournalEntry, move: () => Promise<void>) {
    if (isWaitingEntry(entry)) throw new Error("Wait for this entry to sync before deleting it.");
    this.requireOnline();
    await move();
    // Don't show it again from the earlier list if the connection drops before the next read.
    this.entries = this.entries.filter((item) => item.url !== entry.url);
  }
  async attach(file: Blob) {
    return (await this.open()).attach(file);
  }
  async photo(url: string) {
    const local = this.pictures?.session === this.edits ? this.pictures?.files.get(url) : undefined;
    return local ?? (await this.open()).photo(url);
  }
}
