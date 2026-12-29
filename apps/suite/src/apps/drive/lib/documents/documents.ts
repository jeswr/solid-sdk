// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
/**
 * What the other suite apps keep in the pod, as Drive sees it: which folders belong to which
 * app, the documents people made there with their real titles, and what Drive may change.
 */
import { isDirectChild } from "@jeswr/suite-sdk/shared";
import { type AppSlug, suiteApps } from "@jeswr/suite-ui";
import { NS } from "@jeswr/suite-vocab";
import type { DatasetCore } from "@rdfjs/types";
import { SetFrom, TermAs, TermFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { mapConcurrent } from "@/lib/parallel";
import { encodeRef } from "@/lib/refs";
import { deckHref, isDeckAddress } from "../../../slides/lib/deck-link";
import {
  type DocumentApp,
  type DriveClient,
  type DriveItem,
  isMissingItem,
} from "../client/client";
import { isOwnStorage } from "../client/ownership";
import { nameOf } from "../files/paths";

export type AppDocument = DriveItem & { readonly folder: string };

/** The folders whose direct children are documents a person made and named. */
const DOCUMENT_FOLDERS: readonly (readonly [folder: string, app: DocumentApp])[] = [
  ["docs", "docs"],
  ["pod-docs", "docs"],
  ["sheets", "sheets"],
  ["slides", "slides"],
  ["notes", "notes"],
];

/** The addresses of those folders in a storage. */
export const documentFolders = (storageUrl: string): string[] =>
  DOCUMENT_FOLDERS.map(([folder]) => new URL(`${folder}/`, storageUrl).href);

const NOUN: Record<DocumentApp, string> = {
  docs: "Document",
  notes: "Note",
  sheets: "Spreadsheet",
  slides: "Presentation",
};

export function appName(app: AppSlug): string {
  return suiteApps.find(({ slug }) => slug === app)?.name ?? app;
}

export function appHref(app: AppSlug): string {
  return suiteApps.find(({ slug }) => slug === app)?.basePath ?? "/home";
}

export function documentNoun(app: DocumentApp): string {
  return NOUN[app];
}

/**
 * The app that opens this item as a document, by where it is kept. In another person's pod the
 * address only suggests it: Drive's page for the item checks before the app opens.
 */
export function documentApp(
  item: Pick<DriveItem, "url" | "kind" | "workbook">,
  storageUrl: string,
): DocumentApp | undefined {
  if (item.workbook) return "sheets";
  if (item.kind !== "file" || !item.url.endsWith(".ttl")) return undefined;
  if (!isOwnStorage(item.url, storageUrl)) return isDeckAddress(item.url) ? "slides" : undefined;
  return DOCUMENT_FOLDERS.find(
    ([folder, app]) =>
      app !== "sheets" && isDirectChild(item.url, new URL(`${folder}/`, storageUrl).href),
  )?.[1];
}

export function documentHref(app: DocumentApp, url: string): string {
  switch (app) {
    case "docs":
      return `/docs/d/${encodeRef(url)}`;
    case "notes":
      return `/notes/n/${encodeRef(url)}`;
    case "sheets":
      return `/sheets/s/${encodeRef(url)}`;
    case "slides":
      return deckHref(url);
  }
}

/** A readable stand-in for a file name until its title is known. */
function readableName(item: DriveItem, app: DocumentApp): string {
  const stem = nameOf(item.url).replace(/\.ttl$/i, "");
  // An address made of random characters says nothing.
  if (/^[\da-f-]{16,}$/i.test(stem) || /^[\w-]*\d[\w-]{18,}$/.test(stem)) return NOUN[app];
  const words = stem.replace(/[-_]+/g, " ").trim();
  return words ? words[0]?.toUpperCase() + words.slice(1) : NOUN[app];
}

/** The item as the document it is, under a readable name; other items are returned as they are. */
export function asDocument<T extends DriveItem>(item: T, storageUrl: string): T {
  const app = item.app ?? documentApp(item, storageUrl);
  if (!app || item.app) return item;
  // A workbook's listing already carries its title.
  return { ...item, app, name: item.workbook ? item.name : readableName(item, app) };
}

class DocumentNode extends TermWrapper {
  private text(predicate: string): string | undefined {
    try {
      const terms = SetFrom.subjectPredicate(this, predicate, TermAs.term, TermFrom.itself);
      for (const term of terms)
        if (term.termType === "Literal" && term.value.trim()) return term.value.trim();
    } catch {
      // A title that is not text is no title.
    }
    return undefined;
  }
  get title(): string | undefined {
    return (
      this.text(`${NS.DCT}title`) ??
      this.text(`${NS.SCHEMA}name`) ??
      this.text("http://schema.org/name")
    );
  }
  /** When it was last changed: its file gets a new date when it is copied or restored. */
  get modified(): Date | undefined {
    const value =
      this.text(`${NS.DCT}modified`) ??
      this.text(`${NS.SCHEMA}dateModified`) ??
      this.text("http://schema.org/dateModified");
    const date = value === undefined ? undefined : new Date(value);
    return date && !Number.isNaN(date.getTime()) ? date : undefined;
  }
  get body(): string | undefined {
    return this.text(`${NS.POD_DOCS}body`);
  }
}

/** The first words of stored document HTML, without its markup. */
function firstWords(html: string): string {
  return html
    .slice(0, 6000)
    .replace(/<\/(?:p|h\d|li|div|tr|blockquote)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>?/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n\s*\n+/g, "\n")
    .trim()
    .slice(0, 400);
}

export interface DocumentText {
  readonly title?: string;
  readonly excerpt?: string;
  /** The date the document gives itself. */
  readonly modified?: Date;
}

export function documentText(dataset: DatasetCore, url: string): DocumentText {
  const node = new DocumentNode(`${url}#it`, dataset, DataFactory);
  const { title, body, modified } = node;
  const excerpt = body && firstWords(body);
  return {
    ...(title ? { title } : {}),
    ...(excerpt ? { excerpt } : {}),
    ...(modified ? { modified } : {}),
  };
}

/** A larger document keeps its readable file name: a listing should not cost its whole text. */
const MAX_READ = 512 * 1024;
export const isTooLargeToRead = (item: Pick<DriveItem, "size">): boolean =>
  (item.size ?? 0) > MAX_READ;

export async function readDocumentText(
  client: DriveClient,
  item: DriveItem,
): Promise<DocumentText> {
  if (isTooLargeToRead(item)) return {};
  const read = await client.readRdf(item.url);
  return read ? documentText(read.dataset, item.url) : {};
}

export interface DocumentList {
  readonly items: AppDocument[];
  /** Folders that are there but could not be read. */
  readonly failed: readonly { readonly folder: string; readonly error: unknown }[];
}

/**
 * Every document made in Docs, Sheets, Slides and Notes, one request for each app's folder. An
 * app that has not been used has no folder; one that cannot be read leaves the others showing.
 */
export async function listDocuments(
  client: DriveClient,
  wanted: (folder: string) => boolean = () => true,
  requireKnownWorkbooks = false,
  signal?: AbortSignal,
): Promise<DocumentList> {
  const failed: { folder: string; error: unknown }[] = [];
  const folders = documentFolders(client.storageUrl).filter(wanted);
  const listings = await mapConcurrent(folders, async (folder) => {
    const items = await client
      .list(folder, signal ? { signal } : undefined)
      .catch((error: unknown) => {
        if (!isMissingItem(error)) failed.push({ folder, error });
        return [];
      });
    return items.flatMap((item) => {
      if (requireKnownWorkbooks && item.workbookUnknown)
        throw new Error("Couldn't check every spreadsheet.");
      const document = asDocument(item, client.storageUrl);
      return document.app ? [{ ...document, folder }] : [];
    });
  });
  return { items: listings.flat(), failed };
}
