// AUTHORED-BY Claude Opus 5.6
/** Documents remembered; the least recently read go first. */
const MAX_MARKS = 4096;
/** A change already told of is told of again after this, in case reading it had failed. */
export const TELL_AGAIN_MS = 10_000;
/** What the documents of a room are asked for as, the same as when they are read in full. */
const ACCEPT = "text/turtle, application/ld+json;q=0.9";
/** The mark of a document that is not there, or not to be read. */
const NONE = "";

/**
 * What a view last read, by document, so that a look costs one conditional request per document
 * and the view is read again only when something in it changed.
 */
export class DocumentMarks {
  private readonly read = new Map<string, string>();
  private readonly told = new Map<string, { mark: string; at: number }>();
  /** A document as it was just read into the view. */
  note(url: string, etag: string | null, empty: boolean): void {
    this.read.delete(url);
    if (etag !== null) this.read.set(url, etag);
    else if (empty) this.read.set(url, NONE);
    if (this.read.size > MAX_MARKS) this.read.delete(this.read.keys().next().value as string);
  }
  /** Whether a document is other than the view has it. Rejects when the pod doesn't answer. */
  async changed(
    fetch: typeof globalThis.fetch,
    url: string,
    signal?: AbortSignal,
  ): Promise<boolean> {
    const known = this.read.get(url) ?? NONE;
    const response = await fetch(url, {
      headers: { accept: ACCEPT, ...(known ? { "if-none-match": known } : {}) },
      cache: "no-store",
      ...(signal ? { signal } : {}),
    });
    const etag = response.headers.get("etag");
    let mark = NONE;
    if (response.status === 304) mark = known;
    else if (response.ok) mark = etag ?? `body ${await response.text()}`;
    else if (response.status >= 429) throw new TypeError("The pod didn't answer");
    if (response.body && !response.bodyUsed) await response.body.cancel();
    if (mark === known) {
      this.told.delete(url);
      return false;
    }
    const told = this.told.get(url);
    // Without a validator the view can't say what it read, so each version is told of once.
    if (told?.mark === mark && (Date.now() - told.at < TELL_AGAIN_MS || mark.startsWith("body ")))
      return false;
    this.told.set(url, { mark, at: Date.now() });
    return true;
  }
}
