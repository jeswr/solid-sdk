// AUTHORED-BY Claude Opus 5.6
/**
 * Search inside the files of a Drive: text, Markdown, CSV and JSON, PDFs and Office files. A Solid
 * server has no search of its own, so the files are read here, newest first and a few at a time.
 * What they say stays in this page's memory, for one client, so the next search reads only what
 * changed.
 */
import type { DriveClient, DriveItem } from "../client/client";
import { previewKind } from "../view/view";
import { type Excerpt, excerptOf, fold, foldedHasWords } from "./match";
import type { FileWords } from "./pdf-text";

const MB = 1024 * 1024;
/** Characters kept of each file. */
export const TEXT_KEPT = 200_000;
const CONCURRENCY = 4;
/** What one search may read, so that a large Drive on a slow connection still gives an answer. */
export const MAX_READS = 300;
export const MAX_READ_BYTES = 60 * MB;
/** Characters kept of all files together. */
const MAX_KEPT = 20_000_000;

/** How far into an Office file a search looks. */
const EVERYTHING = { sheets: 50, rows: 20_000, slides: 500 };

/** The largest file that is read, by the kind of text in it. */
const LIMITS: Partial<Record<ReturnType<typeof previewKind>, number>> = {
  text: MB,
  markdown: MB,
  csv: MB,
  docx: 8 * MB,
  xlsx: 8 * MB,
  pptx: 8 * MB,
  pdf: 10 * MB,
};

/** The largest size at which this item's words are searched; `undefined` when it has none. */
export const readableLimit = (item: DriveItem): number | undefined =>
  item.kind === "file" ? LIMITS[previewKind(item.contentType, item.name)] : undefined;

/** Plain text as this machine's editors save it: UTF-8, or UTF-16 with the mark that says so. */
function decode(bytes: Uint8Array): string {
  const [first, second] = bytes;
  const encoding =
    first === 0xff && second === 0xfe
      ? "utf-16le"
      : first === 0xfe && second === 0xff
        ? "utf-16be"
        : "utf-8";
  return new TextDecoder(encoding).decode(bytes);
}

/** The words of a file, up to about `limit` characters of a PDF or a plain file. */
export async function wordsOf(
  kind: ReturnType<typeof previewKind>,
  blob: Blob,
  limit: number,
  office: { sheets: number; rows: number; slides: number },
): Promise<FileWords> {
  if (kind === "pdf") {
    const { readPdf } = await import("./pdf-reader");
    return readPdf(await blob.arrayBuffer(), limit);
  }
  if (kind === "docx" || kind === "xlsx" || kind === "pptx") {
    const { MAX_OFFICE_TEXT, officePreview } = await import("../preview/office");
    const text = await officePreview(kind, new Uint8Array(await blob.arrayBuffer()), office);
    return { text, complete: text !== "" && text.length < MAX_OFFICE_TEXT };
  }
  const text = decode(new Uint8Array(await blob.arrayBuffer()));
  return { text: text.slice(0, limit), complete: text.length <= limit };
}

interface Kept {
  readonly text: string;
  /** Whether that is all of them. */
  readonly complete: boolean;
  /** The same, ready to be compared with a search. */
  readonly folded: string;
}
// Another account, or another person's scoped client, never shares what was read.
const caches = new WeakMap<DriveClient, Map<string, Kept>>();
const versionOf = (item: DriveItem) =>
  JSON.stringify([item.url, item.etag ?? null, item.size, item.modified?.getTime()]);

function keep(cache: Map<string, Kept>, key: string, kept: Kept): void {
  cache.set(key, kept);
  let total = 0;
  for (const { folded } of cache.values()) total += folded.length;
  for (const [oldest, { folded }] of cache) {
    if (total <= MAX_KEPT || oldest === key) return;
    total -= folded.length;
    cache.delete(oldest);
  }
}

export interface ContentHit<T extends DriveItem> {
  readonly item: T;
  readonly excerpt: Excerpt;
}

export interface ContentSearch<T extends DriveItem> {
  readonly hits: readonly ContentHit<T>[];
  /** Files without a hit whose words this search could not see, or not all of them. */
  readonly unsearched: number;
}

/**
 * The files that have every word of a search in them. `onHits` hears of them as they are found.
 * A file that can't be read is counted, and never fails the search.
 */
export async function searchInside<T extends DriveItem>(
  client: DriveClient,
  files: readonly T[],
  words: readonly string[],
  options: { signal: AbortSignal; onHits?: (hits: readonly ContentHit<T>[]) => void },
): Promise<ContentSearch<T>> {
  const { signal } = options;
  const cache = caches.get(client) ?? new Map<string, Kept>();
  caches.set(client, cache);
  const queue = files
    .filter((item) => readableLimit(item) !== undefined)
    .sort((a, b) => (b.modified?.getTime() ?? 0) - (a.modified?.getTime() ?? 0));
  const found = new Map<T, Excerpt>();
  // In the order of the queue, whichever file was read first.
  const hits = () =>
    queue.flatMap((item) => {
      const excerpt = found.get(item);
      return excerpt ? [{ item, excerpt }] : [];
    });
  let unsearched = 0;
  let reads = 0;
  let bytes = 0;
  const look = async (item: T): Promise<void> => {
    const key = versionOf(item);
    let kept = cache.get(key);
    if (!kept) {
      const limit = readableLimit(item) as number;
      // Until it is here, a file of unknown size counts as the largest that would be read.
      const size = item.size ?? limit;
      if (size > limit || reads >= MAX_READS || bytes + size > MAX_READ_BYTES) {
        unsearched += 1;
        return;
      }
      reads += 1;
      bytes += size;
      const blob = await client.readLimited(item.url, limit, { signal }).catch(() => undefined);
      signal.throwIfAborted();
      if (blob && item.size === undefined) bytes += blob.size - size;
      if (!blob) {
        unsearched += 1;
        return;
      }
      const kind = previewKind(item.contentType, item.name);
      const { text, complete } = await wordsOf(kind, blob, TEXT_KEPT, EVERYTHING).then(
        (words) => ({ text: words.text.replace(/\s+/gu, " "), complete: words.complete }),
        () => ({ text: "", complete: false }),
      );
      kept = { text, complete, folded: fold(text) };
      signal.throwIfAborted();
      // Without a version there is no telling when it has changed.
      if (item.etag || item.modified) keep(cache, key, kept);
    }
    if (foldedHasWords(kept.folded, words)) {
      found.set(item, excerptOf(kept.text, words));
      options.onHits?.(hits());
    } else if (!kept.complete) unsearched += 1;
  };
  let next = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (next < queue.length) {
        signal.throwIfAborted();
        await look(queue[next++] as T);
      }
    }),
  );
  return { hits: hits(), unsearched };
}
