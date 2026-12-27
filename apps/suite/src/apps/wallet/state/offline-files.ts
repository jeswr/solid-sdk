// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import type { WalletRecord } from "@jeswr/solid-wallet";
import { boundedRead } from "@/lib/session/bounded-read";
import { walletFile } from "../lib/files";
import { walletFilesDatabase } from "./offline-cache-key";

const STORE = "files";
const MAX_BYTES = 64 * 1024 * 1024;
const MAX_FILES = 100;
export const FILE_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
export const MAX_FILE_BYTES = 10_485_760;
export type Preview = (url: string) => Promise<Blob> | undefined;

interface FileSlot {
  url: string;
  /** Shared by reads until the file is forgotten. Older saved files have no revision yet. */
  revision?: string;
  blob?: Blob;
  savedAt: number;
}

function valid(blob: unknown): blob is Blob {
  return (
    blob instanceof Blob &&
    blob.size > 0 &&
    blob.size <= MAX_FILE_BYTES &&
    FILE_TYPES.includes(blob.type)
  );
}

function request<T>(op: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    op.onsuccess = () => resolve(op.result);
    op.onerror = () => reject(op.error);
  });
}

/**
 * Private attachments, never credentials. Each file belongs to a card in the currently saved
 * list. Check that again inside each transaction, since sign-out, a refusal or clearing saved
 * copies can race a read of the pod or even opening the database.
 */
export class WalletFiles {
  private readonly database: string;
  private session = new AbortController();
  constructor(
    key: string,
    private readonly folder: string,
    private readonly cards: () => WalletRecord[],
  ) {
    this.database = walletFilesDatabase(key);
  }

  private links() {
    const links = new Set<string>();
    for (const { file } of this.cards()) {
      const url = typeof file === "string" && walletFile(this.folder, file);
      if (url) links.add(url);
    }
    return links;
  }

  /** Keep handles short-lived so deletion from another tab never waits on an idle wallet. */
  private async run<T>(
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore) => Promise<T>,
  ): Promise<T | undefined> {
    const { signal } = this.session;
    try {
      // Another tab can block an open indefinitely. A device copy must not hold up either a
      // card the pod already accepted or a refusal that needs to discard the copy.
      return await boundedRead(
        async () => {
          const opening = indexedDB.open(this.database, 1);
          opening.onupgradeneeded = () =>
            opening.result.createObjectStore(STORE, { keyPath: "url" });
          const db = await request(opening);
          try {
            signal.throwIfAborted();
            const tx = db.transaction(STORE, mode);
            const done = new Promise<boolean>((resolve) => {
              tx.oncomplete = () => resolve(true);
              tx.onabort = () => resolve(false);
            });
            const result = await work(tx.objectStore(STORE));
            return (await done) ? result : undefined;
          } finally {
            db.close();
          }
        },
        5000,
        signal,
        globalThis,
      );
    } catch {
      return undefined; // Storage denied, full or unavailable. The pod save is independent.
    }
  }

  async read(file: string): Promise<Blob | undefined> {
    const url = walletFile(this.folder, file);
    if (!url || !this.links().has(url)) return;
    const { signal } = this.session;
    const stored = await this.run<FileSlot>("readonly", (store) => request(store.get(url)));
    if (!signal.aborted && this.links().has(url) && stored?.url === url && valid(stored.blob))
      return stored.blob;
    return undefined;
  }

  /**
   * Take a revision before asking the pod, even on the first download. Forgetting the file
   * deletes the revision with its bytes. A later read of the same URL starts a fresh one.
   */
  private async reserve(file: string) {
    const url = walletFile(this.folder, file);
    if (!url || !this.links().has(url)) return;
    const { signal } = this.session;
    return this.run("readwrite", async (store) => {
      const slot: FileSlot | undefined = await request(store.get(url));
      if (signal.aborted || !this.links().has(url)) return;
      if (slot?.revision) return slot.revision;
      const revision = crypto.randomUUID();
      store.put({ savedAt: 0, ...slot, url, revision });
      return revision;
    });
  }

  /** Only a successful upload or a checked preview can give this a file to save. */
  async save(file: string, blob: Blob, revision?: string): Promise<boolean> {
    const url = walletFile(this.folder, file);
    if (!url || !valid(blob) || !this.links().has(url)) return false;
    const { signal } = this.session;
    return !!(await this.run("readwrite", async (store) => {
      const saved: FileSlot[] = await request(store.getAll());
      const links = this.links();
      if (signal.aborted || !links.has(url)) return false;
      if (revision && saved.find((slot) => slot.url === url)?.revision !== revision) return false;
      // A newly opened or added card takes priority over the oldest files if space runs out.
      let room = MAX_BYTES - blob.size;
      let left = MAX_FILES - 1;
      for (const item of saved.sort((a, b) => b.savedAt - a.savedAt)) {
        if (item.url === url || (!item.blob && links.has(item.url))) continue;
        if (!links.has(item.url) || !valid(item.blob) || item.blob.size > room || !left)
          store.delete(item.url);
        else {
          room -= item.blob.size;
          --left;
        }
      }
      // Strip the original filename and device timestamp from a selected File.
      store.put({
        url,
        revision: revision ?? crypto.randomUUID(),
        blob: blob.slice(0, blob.size, blob.type),
        savedAt: Date.now(),
      });
      return true;
    }));
  }

  /** Only closing or clearing the Wallet cancels work for every card. */
  cancel() {
    this.session.abort();
    this.session = new AbortController();
  }

  async forget(file: string) {
    const url = walletFile(this.folder, file);
    if (!url) return true;
    const removed = await this.run("readwrite", async (store) => {
      await request(store.delete(url));
      return true;
    });
    return !!removed || !this.links().has(url);
  }

  async preview(
    file: string,
    read: (url: string) => Promise<Blob>,
    confirmed?: (saved: boolean) => void,
  ) {
    const { signal } = this.session;
    const revision = await this.reserve(file);
    signal.throwIfAborted();
    const blob = await read(file);
    // Viewing the photo doesn't wait for the write. The offline confirmation does.
    if (signal.aborted) return blob;
    const saving = revision ? this.save(file, blob, revision) : Promise.resolve(false);
    void saving.then((saved) => {
      if (!signal.aborted) confirmed?.(saved);
    });
    return blob;
  }

  /** The pod creates a fresh URL for every replacement. Fetch only missing files, one at a time. */
  async sync(preview?: Preview) {
    const { signal } = this.session;
    const kept = await this.run("readwrite", async (store) => {
      const saved: FileSlot[] = await request(store.getAll());
      const links = this.links();
      const sizes = new Map<string, number>();
      for (const { url, blob } of saved) {
        if (!links.has(url)) store.delete(url);
        else if (valid(blob)) sizes.set(url, blob.size);
      }
      return sizes;
    });
    if (!preview || !kept) return;
    let room = MAX_BYTES - [...kept.values()].reduce((sum, size) => sum + size, 0);
    let count = MAX_FILES - kept.size;
    for (const url of this.links()) {
      if (signal.aborted || room <= 0 || count <= 0) break;
      if (kept.has(url)) continue;
      const revision = await this.reserve(url);
      if (!revision || signal.aborted) continue;
      try {
        const blob = await preview(url);
        if (!blob) break;
        // Skip this card if its file cannot fit. A later, smaller photo may still fit.
        if (blob.size > room || !valid(blob)) continue;
        if (!signal.aborted && (await this.save(url, blob, revision))) {
          room -= blob.size;
          --count;
        }
      } catch {
        // An unreadable attachment needn't prevent another card opening at the counter.
      }
    }
  }
}
