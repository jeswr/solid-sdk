// AUTHORED-BY Claude Opus 5.6
import type { Quad } from "@rdfjs/types";

/** A document as it was last read or saved here. */
export interface KeptDocument {
  etag: string | null;
  quads: readonly Quad[];
}
interface Entry {
  document?: KeptDocument;
  reading?: Promise<KeptDocument | undefined>;
  size: number;
  /** The folder listing's description of the document when it was read, if it can be relied on. */
  stamp?: string | undefined;
  /** Not looked at since the pod may have been changed elsewhere. */
  doubtful?: boolean;
}
interface Listing {
  /** Each document's size and time of its last change. */
  stamps: ReadonlyMap<string, string>;
}
/** Characters of mail kept at most; the documents read longest ago go first. */
export const KEPT_CHARACTERS = 64 * 1024 * 1024;
/** A document changed this shortly before it was listed could change again under the same time. */
const SETTLED_MS = 5_000;

export interface Listed {
  url: string;
  modified?: Date | undefined;
  /** As the listing writes it, only to be compared. */
  size?: string | number | undefined;
}
const containerOf = (url: string) => new URL(".", url).href;
const measure = (quads: readonly Quad[]) =>
  quads.reduce((size, quad) => size + quad.subject.value.length + quad.object.value.length, 0);

/**
 * The mail documents this tab has read, so that a list, its counts and a search don't each read
 * every message again. A change made here, or announced by the pod, replaces what is kept. Pods
 * don't announce most changes made elsewhere, so `doubt` has every document compared with its
 * folder's listing before it is used again: one request for a folder, not one for each message.
 *
 * What is kept is only for showing and as the starting point of a conditional save. The pod
 * refuses a save that starts from an outdated copy.
 */
export class KeptDocuments {
  private readonly entries = new Map<string, Entry>();
  private readonly listings = new Map<string, Promise<Listing | undefined>>();
  private size = 0;
  constructor(private readonly list: (container: string) => Promise<Listed[]>) {}

  /** The document, read with `read` unless a copy that can be relied on is kept. */
  async get(
    url: string,
    read: () => Promise<KeptDocument | undefined>,
  ): Promise<KeptDocument | undefined> {
    const known = this.entries.get(url);
    if (known?.reading) return known.reading;
    const good = !!known && (!known.doubtful || (await this.unchanged(url, known)));
    // It may have been replaced while the listing was read.
    if (this.entries.get(url) !== known) return this.get(url, read);
    this.drop(url);
    if (known && good) {
      // Last again, as the one used most recently.
      this.entries.set(url, known);
      this.size += known.size;
      return known.document;
    }
    const entry: Entry = { size: 0 };
    this.entries.set(url, entry);
    entry.reading = (async () => {
      try {
        // Before the read: a change made in between then shows as a different time.
        const stamp = (await this.listing(url))?.stamps.get(url);
        const document = await read();
        if (this.entries.get(url) !== entry) return document;
        if (document) this.fill(url, entry, document, stamp);
        else this.entries.delete(url);
        return document;
      } catch (error) {
        if (this.entries.get(url) === entry) this.entries.delete(url);
        throw error;
      } finally {
        delete entry.reading;
      }
    })();
    return entry.reading;
  }
  /** What was just saved, when the pod said which version that is. */
  saved(url: string, document: KeptDocument): void {
    this.drop(url);
    if (document.etag === null) return;
    const entry: Entry = { size: 0 };
    this.entries.set(url, entry);
    this.fill(url, entry, document);
  }
  drop(url: string): void {
    const entry = this.entries.get(url);
    if (!entry) return;
    this.size -= entry.size;
    this.entries.delete(url);
  }
  /** Something may have changed in the pod without word of it. */
  doubt(): void {
    this.listings.clear();
    for (const entry of this.entries.values()) entry.doubtful = true;
  }
  private fill(url: string, entry: Entry, document: KeptDocument, stamp?: string): void {
    entry.document = document;
    entry.stamp = stamp;
    entry.size = measure(document.quads);
    this.size += entry.size;
    for (const [oldest, { document: old }] of this.entries) {
      if (this.size <= KEPT_CHARACTERS) break;
      if (old && oldest !== url) this.drop(oldest);
    }
  }
  private async unchanged(url: string, entry: Entry): Promise<boolean> {
    if (entry.stamp === undefined) return false;
    if ((await this.listing(url))?.stamps.get(url) !== entry.stamp) return false;
    entry.doubtful = false;
    return true;
  }
  private listing(url: string): Promise<Listing | undefined> {
    const container = containerOf(url);
    let listing = this.listings.get(container);
    if (!listing) {
      listing = this.list(container).then(
        (children) => {
          const settled = Date.now() - SETTLED_MS;
          return {
            stamps: new Map(
              children.flatMap(({ url, modified, size }) =>
                modified && modified.getTime() < settled
                  ? [[url, `${modified.getTime()} ${size}`] as const]
                  : [],
              ),
            ),
          };
        },
        // Without a listing every document is simply read again.
        () => undefined,
      );
      this.listings.set(container, listing);
    }
    return listing;
  }
}
