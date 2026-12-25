// AUTHORED-BY Claude Opus 5.6
/**
 * What Trash holds, as a person deleted it: a document is one thing with its own title, though
 * some are kept as a file and a folder.
 */
import type { DocumentApp, DriveClient } from "../client/client";
import { nameOf } from "../files/paths";
import type { TrashEntry } from "../operations/trash-index";
import { asDocument, documentText, isTooLargeToRead } from "./documents";
import { appOfDocument } from "./shortcuts";

export interface TrashRow extends TrashEntry {
  /** The app whose document it is. */
  readonly app?: DocumentApp;
  /** Everything in Trash that this row stands for, itself first. */
  readonly parts: readonly TrashEntry[];
}

/** One row for each thing that was deleted. */
export function trashRows(entries: readonly TrashEntry[], storageUrl: string): TrashRow[] {
  const byUrl = new Map(entries.map((entry) => [entry.url, entry]));
  /** The other half, when each names the other. */
  const partnerOf = (entry: TrashEntry) => {
    const other = entry.pairedWith ? byUrl.get(entry.pairedWith) : undefined;
    return other?.pairedWith === entry.url ? other : undefined;
  };
  return entries.flatMap((entry) => {
    const partner = partnerOf(entry);
    const folder = entry.original.endsWith("/");
    if (partner && folder && !partner.original.endsWith("/")) return [];
    const app = appOfDocument(entry.original, storageUrl);
    const parts = partner ? [entry, partner] : [entry];
    const sizes = parts.flatMap(({ size }) => (size === undefined ? [] : [size]));
    return [
      {
        ...entry,
        ...(sizes.length > 0 ? { size: sizes.reduce((sum, size) => sum + size, 0) } : {}),
        // A partly moved half makes the whole a partial one.
        ...(partner?.status && !entry.status ? { status: partner.status } : {}),
        ...(app ? { app, name: readable(entry, storageUrl) } : {}),
        parts,
      },
    ];
  });
}

/** Everything that these rows stand for, each part under its row's name. */
export const wholeOf = (
  rows: readonly (TrashEntry & { readonly parts?: readonly TrashEntry[] })[],
): TrashEntry[] =>
  rows.flatMap((row) => (row.parts ?? [row]).map((part) => ({ ...part, name: row.name })));

/** How many things these are to a person: a document's folder is part of it. */
export function wholesIn(entries: readonly TrashEntry[]): TrashEntry[] {
  const urls = new Set(entries.map(({ url }) => url));
  return entries.filter(
    ({ original, pairedWith }) => !(original.endsWith("/") && pairedWith && urls.has(pairedWith)),
  );
}

const hasOwnName = (entry: TrashEntry) => entry.name !== nameOf(entry.original);
const readable = (entry: TrashEntry, storageUrl: string): string =>
  hasOwnName(entry) || entry.original.endsWith("/")
    ? entry.name
    : asDocument({ url: entry.original, name: entry.name, kind: "file" }, storageUrl).name;

/** The document rows that only have their file's name, whose title is in the file itself. */
export const untitled = (row: TrashRow): boolean =>
  row.app !== undefined && !row.original.endsWith("/") && !hasOwnName(row.parts[0] ?? row);

/** The title a document in Trash gives itself. */
export async function trashedTitle(
  client: DriveClient,
  row: TrashRow,
): Promise<string | undefined> {
  if (isTooLargeToRead(row)) return undefined;
  const read = await client.readRdf(row.url);
  if (!read) return undefined;
  // The copy still speaks of its first address, or of its own when it was written relative.
  return (
    documentText(read.dataset, row.original).title ?? documentText(read.dataset, row.url).title
  );
}
