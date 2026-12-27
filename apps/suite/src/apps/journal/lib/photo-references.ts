// AUTHORED-BY GPT-6.3 Astra
import type { EntryData, JournalEntry } from "@jeswr/solid-journal";
import { isAuxiliaryResource, type ReadResult, type StorageClient } from "@jeswr/storage-client";
import { DatasetWrapper, TermWrapper } from "@rdfjs/wrapper";
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import { containerData } from "@/apps/drive/lib/client/rdf";
import { type BinItem, isDirectChild, strongVersion } from "@/lib/bin";

// JournalStore.attach creates a v4 UUID followed by the extension for the uploaded type.
const UUID = /[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}/g;
const FILE = new RegExp(`^${UUID.source}\\.(jpg|gif|png|webp)$`);
/** The reference check includes the photos themselves, other documents and their folders. */
export const MAX_RESOURCES = 256;
export const MAX_BYTES = 4_000_000;

export const journalLockName = (container: string) => `journal-changes:${container}`;
export const pendingPhotoLock = (container: string) => `journal-pending-photos:${container}`;

/** A queued save or an unstored draft may wait indefinitely. Advertise it across tabs
 * without blocking a move or waiting for the current photo check to finish. */
export function reservePhotos(container: string) {
  const { promise, resolve } = Promise.withResolvers<void>();
  void globalThis.navigator?.locks?.request(
    pendingPhotoLock(container),
    { mode: "shared" },
    () => promise,
  );
  return resolve;
}

/** Saves linking to photos may run together. A move or a check for unused photos needs its own turn. */
export function withJournalChange<T>(container: string, mode: LockMode, work: () => Promise<T>) {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(journalLockName(container), { mode }, work) : work();
}

export function attachment(folder: string, url: string) {
  return isDirectChild(folder, url) && FILE.test(url.slice(folder.length));
}

/** Never adopt a replacement, an access document, or a different type of file. */
export function photoVersion(url: string, storedAt: number, head: ReadResult): string | undefined {
  const type = url.endsWith(".jpg") ? "image/jpeg" : `image/${url.split(".").pop()}`;
  if (
    head.url === url &&
    head.status === 200 &&
    head.kind === "resource" &&
    head.contentType?.split(";")[0]?.trim() === type &&
    strongVersion(head.etag) &&
    head.lastModified &&
    head.lastModified.getTime() <= storedAt &&
    !isAuxiliaryResource(url, head)
  )
    return head.etag;
  return undefined;
}

// CommonMark unescapes punctuation and character references in link destinations.
// Only ASCII can be part of an attachment ID or its percent encoding. Check the
// whole text as plain addresses, reference definitions and draft links count too.
const unescapeLinks = (value: string) =>
  value
    .replace(/\\([-%])/g, "$1")
    .replace(/&percnt;/g, "%")
    .replace(/&#(x[\da-f]{1,6}|\d{1,7});/gi, (entity, digits: string) => {
      const code = Number(/^[xX]/.test(digits) ? `0${digits}` : digits);
      return code < 128 ? String.fromCharCode(code) : entity;
    })
    .replace(/%(?:25)*([a-f0-9]{2})/gi, (_, pair: string) =>
      String.fromCharCode(Number.parseInt(pair, 16)),
    )
    .toLowerCase();

/** A linked attachment in another app can be in the address, notes or any other text. */
export function mentionsPhotoId(text: string) {
  return unescapeLinks(text).search(UUID) >= 0;
}

/** Link text can be the only reference to a photo. Keep just its ID alongside the attachments. */
export function photoLinks({
  text,
  title,
  tags = [],
  location,
  weather,
  images = [],
}: Pick<EntryData, "text" | "title" | "tags" | "location" | "weather" | "images">): string[] {
  const words = [text, title, location, weather, ...tags].join("\n");
  return [...images, ...(unescapeLinks(words).match(UUID) ?? [])];
}

const photoId = (photo: string) => photo.slice(photo.lastIndexOf("/") + 1, photo.lastIndexOf("."));

/** Also recognise a crop fragment, an escaped address, a relative link or a link in Markdown. */
export function mentions(values: Iterable<string>, photo: string): boolean {
  const id = photoId(photo);
  for (const value of values) if (unescapeLinks(value).includes(id)) return true;
  return false;
}

/** References in other apps need not use Journal's photo predicate. */
class References extends DatasetWrapper {
  *values() {
    for (const term of this.matchObjectsOf(TermWrapper)) yield term.value;
    for (const term of this.matchSubjectsOf(TermWrapper)) yield term.value;
  }
}

/**
 * Solid has no reverse index of references. For a permanent deletion only, check a bounded,
 * same-pod set of documents. Unknown file types, gaps, duplicate members and changes are all
 * reasons to keep the photos. Nothing fetched here is displayed, cached by us or followed.
 */
export async function photoReferences(
  storage: StorageClient,
  journal: string,
  entries: JournalEntry[],
  deleted: BinItem<JournalEntry>[],
  photos: ReadonlySet<string>,
): Promise<Set<string> | undefined> {
  const bin = `${journal}.trash/`;
  const options = { revalidate: true, maxBytes: MAX_BYTES, signal: AbortSignal.timeout(30_000) };
  const expected = new Map([...entries, ...deleted].map(({ url, etag }) => [url, etag]));
  const folders = new Map<string, Set<string>>([[storage.root, new Set()]]);
  const documents = new Map<string, string>();
  const pictures = new Set<string>();
  // Scan each document once, even when emptying a bin with many photos. Keep only IDs
  // of the photos being checked, never the other app's words or unrelated identifiers.
  const wanted = new Set([...photos].map(photoId));
  const used = new Set<string>();
  const check = (graph: References) => {
    for (const term of graph.values())
      for (const [id] of unescapeLinks(term).matchAll(UUID)) if (wanted.has(id)) used.add(id);
  };

  // Read the raw membership via the typed container as well as the storage listing below.
  // The latter can omit malformed or out-of-scope addresses. Never visit those addresses.
  for (const [folder, members] of folders) {
    const { dataset } = await storage.readRdf(folder, options);
    check(new References(containerData(dataset, folder), DataFactory));
    for (const { id } of new Container(folder, dataset, DataFactory).contains) {
      if (id.endsWith("/")) {
        if (id !== `${folder}.trash/` && !isDirectChild(folder, id.slice(0, -1))) return;
        if ((folder === journal && id !== bin) || folder === bin) return;
        folders.set(id, new Set());
      } else {
        if (!isDirectChild(folder, id)) return;
        if (folder === journal && attachment(journal, id)) {
          if (!photos.has(id)) pictures.add(id);
        } else {
          if ((folder === journal || folder === bin) && !expected.has(id)) return;
          documents.set(id, "");
        }
      }
      if (documents.size + folders.size + pictures.size + photos.size > MAX_RESOURCES) return;
      members.add(id);
    }
  }
  if (!folders.has(bin)) return;
  for (const url of photos) if (!folders.get(journal)?.has(url)) return;
  for (const url of expected.keys()) if (!documents.has(url)) return;
  // A file with a picture's name may actually be another app's document.
  for (const url of pictures) {
    if (!photoVersion(url, Infinity, await storage.head(url, options))) return;
  }

  for (const url of documents.keys()) {
    const { dataset, etag } = await storage.readRdf(url, options);
    if (!strongVersion(etag) || (expected.has(url) && expected.get(url) !== etag)) return;
    documents.set(url, etag);
    check(new References(dataset, DataFactory));
  }
  // No listed document may have changed while the others were being read.
  for (const [url, etag] of documents) {
    if ((await storage.head(url, options)).etag !== etag) return;
  }
  for (const [folder, members] of folders) {
    for await (const member of storage.listAll(folder, options)) {
      if (!members.delete(member.url) || member.url.endsWith("/") !== (member.kind === "container"))
        return;
    }
    if (members.size) return;
  }
  return new Set([...photos].filter((photo) => used.has(photoId(photo))));
}
