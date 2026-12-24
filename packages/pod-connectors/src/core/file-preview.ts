// AUTHORED-BY Claude Opus 5.6
/**
 * What a file holds, told before any of it is added. The file goes through the same runner as a
 * real import, into a store that exists only for the length of the call: nothing reaches a pod,
 * and the numbers are those that the import itself would give for an empty one.
 */
import { NS } from "@jeswr/suite-vocab";
import type { DatasetCore } from "@rdfjs/types";
import { NothingToImportError } from "./errors.js";
import { type FileImportAdapter, type ImportFile, runFileImport } from "./file-import.js";
import { COLLECTION_CLASSES } from "./import-session.js";
import { datedRecords } from "./stored-records.js";
import type { NormalisedDoc, PodWriter } from "./types.js";

const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
/** Larger files are not read twice: say what they are, and let the import count. */
export const MAX_PREVIEW_BYTES = 4 * 1024 * 1024;

/** One kind of thing in a file. */
export interface PreviewKind {
  /** The class the import registers these records under. */
  readonly forClass: string;
  readonly items: number;
  /** A few of the names, in file order; empty when the records have none. */
  readonly names: readonly string[];
  /** The earliest and latest dates that the records carry. */
  readonly from?: Date;
  readonly to?: Date;
}
export interface FilePreview {
  /** Most numerous first. Empty when nothing in the file can be added. */
  readonly kinds: readonly PreviewKind[];
  /** Records that could not be read, and would be left out. */
  readonly skipped: number;
  /** Files that could not be read at all, where others could. */
  readonly unread: number;
}
export interface FilePreviewOptions {
  readonly adapter: FileImportAdapter;
  /** The chosen file, or every recognised file inside a chosen ZIP. */
  readonly files: readonly ImportFile[];
  readonly signal?: AbortSignal;
}

interface Held {
  readonly doc: NormalisedDoc;
  readonly etag: string;
}

/**
 * Read files without adding them. `undefined` when they are too large to read twice. A file with
 * nothing in it for this adapter counts for nothing. One that cannot be read leaves the others to
 * be counted, and its error is thrown only when there are no others.
 *
 * This reads a file as an import would, which can take seconds, and most of it does not pause: a
 * page should run it in a worker, and end that to stop it.
 */
export async function previewFileImport({
  adapter,
  files,
  signal,
}: FilePreviewOptions): Promise<FilePreview | undefined> {
  if (files.reduce((sum, { size }) => sum + size, 0) > MAX_PREVIEW_BYTES) return undefined;
  // Its own address, so that a preview never waits for, or stands in the way of, a real import.
  const root = `https://preview.invalid/${crypto.randomUUID()}/`;
  const held = new Map<string, Held>();
  let versions = 0;
  const podWriter: PodWriter = {
    webId: `${root}profile/card#me`,
    resolve: (slug) => new URL(slug, root).href,
    verifyPrivateDestination: async () => true,
    confirmPrivateWrite: async () => true,
    async read(slug) {
      const stored = held.get(podWriter.resolve(slug));
      return stored && { dataset: stored.doc.dataset, etag: stored.etag };
    },
    async write(doc) {
      const url = podWriter.resolve(doc.slug);
      const etag = `"${++versions}"`;
      held.set(url, { doc, etag });
      return { url, etag, category: doc.category, forClass: doc.forClass };
    },
    async writeBinary({ slug }) {
      return { url: podWriter.resolve(slug), created: true };
    },
    async remove(slug) {
      held.delete(podWriter.resolve(slug));
    },
    registerType: async () => ({ indexUrl: root }),
  };
  let skipped = 0;
  let failure: { readonly error: unknown } | undefined;
  let read = 0;
  let unread = 0;
  for (const file of files)
    try {
      const report = await runFileImport({ adapter, file, podWriter, ...(signal && { signal }) });
      skipped += report.skipped ?? 0;
      read++;
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof NothingToImportError) read++;
      else {
        unread++;
        failure ??= { error };
      }
    }
  if (failure && !read) throw failure.error;
  return { kinds: kindsOf([...held.values()].map(({ doc }) => doc)), skipped, unread };
}

/** A play has no name or date itself: they are on the track and the moment that it points to. */
const TOLD_BY_LINKS: ReadonlySet<string> = new Set([`${NS.MEDIA}PlaybackEvent`]);

function linkedFrom(dataset: DatasetCore, subjects: ReadonlySet<string>) {
  const linked = new Set<string>();
  for (const { subject, object } of dataset)
    if (subjects.has(subject.value) && object.termType === "NamedNode") linked.add(object.value);
  return { dataset, subjects: linked };
}

/** Every record counts once, under the first of its document's classes that it has. */
function kindsOf(docs: readonly NormalisedDoc[]): PreviewKind[] {
  const kinds = new Map<string, { dataset: DatasetCore; subjects: Set<string> }[]>();
  for (const { forClass, additionalClasses = [], dataset, slug } of docs) {
    if (slug.startsWith("_")) continue;
    const typed = new Map<string, Set<string>>();
    for (const { subject, predicate, object } of dataset) {
      if (predicate.value !== RDF_TYPE || subject.termType !== "NamedNode") continue;
      typed.set(object.value, (typed.get(object.value) ?? new Set()).add(subject.value));
    }
    const counted = new Set<string>();
    for (const name of [forClass, ...additionalClasses]) {
      const subjects = new Set([...(typed.get(name) ?? [])].filter((one) => !counted.has(one)));
      if (!subjects.size || COLLECTION_CLASSES.has(name)) continue;
      for (const one of subjects) counted.add(one);
      kinds.set(name, [...(kinds.get(name) ?? []), { dataset, subjects }]);
    }
  }
  return [...kinds]
    .map(([forClass, parts]) => {
      const own = datedRecords(parts);
      if (!TOLD_BY_LINKS.has(forClass)) return { forClass, ...own };
      const linked = parts.map(({ dataset, subjects }) => linkedFrom(dataset, subjects));
      return { forClass, ...datedRecords(linked), items: own.items };
    })
    .sort((a, b) => b.items - a.items);
}
