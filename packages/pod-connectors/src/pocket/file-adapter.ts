// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2
// AUTHORED-BY Claude Opus 5.6
/**
 * Pocket → Documents (Tier-C file import).
 *
 * Pocket's export came in two shapes, both accepted (the content, not the name, decides):
 *
 *   CSV (2024–2025):  `title,url,time_added,tags,status` — Unix seconds, `|`-separated
 *                     tags, status `unread` or `archive`.
 *   ril_export.html:  `<a href time_added tags>` anchors under "Unread" / "Read Archive".
 *
 * Each saved link becomes a `book:Bookmark` in the `@jeswr/solid-bookmark` wire format
 * (see {@link Bookmark}): the saved URL, title, added time, archived flag and tags. Only
 * credential-free absolute http(s) URLs are kept; `javascript:`, `data:` and every other
 * scheme are skipped and counted. A link saved twice is one bookmark (its tags merge).
 * Pocket closed in 2025, so there is no live export page: users import a file they
 * downloaded earlier.
 */
import { DataFactory, Store } from "n3";
import {
  cappedText,
  httpUrl,
  MAX_TITLE_CHARS,
  tagList,
  unixSecondsDate,
} from "../core/export-fields.js";
import type {
  FileImportAdapter,
  FileImportContext,
  FileImportOutcome,
  ImportFile,
} from "../core/file-import.js";
import { csvRowsFromChunks, fileText } from "../core/file-stream.js";
import { strongRecordFragment } from "../core/slug.js";
import type { IntegrationMetadata } from "../core/types.js";
import { Bookmark, CLASSES } from "../core/vocab.js";
import { type PocketItem, pocketHtmlItems } from "./ril-export.js";
import { vocabMap } from "./vocab-map.js";

const ID = "pocket";
const SLUG = "documents/pocket-bookmarks.ttl";

/** Leading whitespace scanned before deciding between HTML and CSV. */
const SNIFF_CHARS = 64 * 1024;

const metadata: IntegrationMetadata = {
  id: ID,
  name: "Pocket",
  tier: "C",
  authKind: "export-file",
  scopes: [],
  categories: ["documents"],
  whatYouGet: "Your saved links, tags and archive, saved as bookmarks in Documents.",
  requirements: [],
};

export const pocketFileAdapter: FileImportAdapter = {
  vocabMap,
  metadata,
  accept: ".csv,text/csv,.html,text/html",
  fileHint:
    "Select the Pocket export you downloaded before Pocket closed: the CSV from the export ZIP (unzip it first) or the older ril_export.html.",

  async importFile(
    file: ImportFile,
    ctx: FileImportContext,
  ): Promise<FileImportOutcome | undefined> {
    ctx.progress({ label: "Reading your saved links…", done: 0, total: 1 });
    const doc = ctx.resolve(SLUG);
    const store = new Store();
    const seen = new Set<string>();
    let rows = 0;
    let invalid = 0;
    const skipInvalid = () => {
      invalid++;
      ctx.skip();
    };
    const links = pocketLinks(file, {
      admitRow: () => {
        ctx.signal?.throwIfAborted();
        return rows++ < ctx.maxRows;
      },
      skip: skipInvalid,
    });
    for await (const link of links) {
      // The link is attacker-chosen, so the discriminator is a 128-bit hash, not 32-bit FNV.
      const fragment = await strongRecordFragment(link.url.replace(/^https?:\/\//, ""), link.url);
      const bookmark = new Bookmark(`${doc}#bookmark-${fragment}`, store, DataFactory).mark();
      if (!seen.has(link.url)) {
        seen.add(link.url);
        bookmark.url = link.url;
        bookmark.title = link.title;
        bookmark.created = link.created;
        bookmark.archived = link.archived;
      }
      // The first occurrence keeps its fields; a duplicate only contributes tags.
      for (const tag of link.tags) bookmark.tags.add(tag);
    }

    // A capped snapshot omits even the staged rows, except invalid rows already counted.
    if (rows > ctx.maxRows) return { skipped: rows - invalid, warnings: ["row-cap"] };
    ctx.progress({ label: "Saving to your pod…", done: 1, total: 1 });
    if (store.size === 0) return;
    await ctx.write({
      slug: SLUG,
      category: "documents",
      forClass: CLASSES.Bookmark,
      dataset: store,
      // Pocket's ZIP splits long lists over several files: each adds to the others.
      writeMode: "merge",
    });
  },
};

/** One saved link of an export, checked and capped. The same link can appear twice. */
export interface PocketLink {
  /** A credential-free http(s) address. */
  readonly url: string;
  readonly title: string | undefined;
  readonly created: Date | undefined;
  readonly archived: boolean | undefined;
  readonly tags: readonly string[];
}

export interface PocketLinkHooks {
  /** Called for each row; false leaves the row out (a row cap). */
  admitRow(): boolean;
  /** Called for each admitted row that is not a usable link. */
  skip(): void;
}

/** The links of either export shape, for hosts that keep them in their own bookmark store. */
export async function* pocketLinks(
  file: ImportFile,
  { admitRow, skip }: PocketLinkHooks,
): AsyncGenerator<PocketLink> {
  const skipInput = () => {
    if (admitRow()) skip();
  };
  const { html, chunks } = await sniffMarkup(fileText(file));
  const items = html ? pocketHtmlItems(chunks, skipInput) : pocketCsvItems(chunks, skipInput);
  for await (const item of items) {
    if (!admitRow()) continue;
    const url = httpUrl(item.url);
    if (!url) {
      skip();
      continue;
    }
    yield {
      url,
      title: cappedText(item.title?.replace(/\s+/g, " "), MAX_TITLE_CHARS),
      created: unixSecondsDate(item.timeAdded?.trim()),
      archived: item.archived,
      tags: tagList(item.tags, html ? "," : "|"),
    };
  }
}

/** CSV rows as items; `status` is `archive` or `unread` (anything else leaves it unset). */
async function* pocketCsvItems(
  chunks: AsyncIterable<string>,
  onSkip: () => void,
): AsyncGenerator<PocketItem> {
  for await (const row of csvRowsFromChunks(chunks, onSkip)) {
    const status = row.status?.trim().toLowerCase();
    yield {
      url: row.url,
      title: row.title,
      timeAdded: row.time_added,
      tags: row.tags,
      archived: status === "archive" ? true : status === "unread" ? false : undefined,
    };
  }
}

/**
 * Decide between the HTML and CSV readers from the first non-whitespace character,
 * then replay the inspected chunks. The source is closed however the caller stops.
 */
export async function sniffMarkup(
  source: AsyncGenerator<string>,
): Promise<{ html: boolean; chunks: AsyncGenerator<string> }> {
  const buffered: string[] = [];
  let scanned = 0;
  let first: string | undefined;
  try {
    while (first === undefined && scanned < SNIFF_CHARS) {
      const next = await source.next();
      if (next.done) break;
      buffered.push(next.value);
      const content = next.value.replace(/^[\s﻿]+/, "");
      if (content) first = content[0];
      scanned += next.value.length;
    }
  } catch (error) {
    await source.return(undefined);
    throw error;
  }
  async function* replay(): AsyncGenerator<string> {
    try {
      yield* buffered.splice(0);
      yield* source;
    } finally {
      await source.return(undefined);
    }
  }
  return { html: first === "<", chunks: replay() };
}
