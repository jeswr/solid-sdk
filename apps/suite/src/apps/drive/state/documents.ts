// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
"use client";
/** Real titles for the documents in a listing, read a few at a time and kept for the session. */
import { useEffect, useMemo, useState } from "react";
import { createConcurrentMapper } from "@/lib/parallel";
import type { PodSession } from "@/lib/session/types";
import { type DriveClient, DriveError, type DriveItem } from "../lib/client/client";
import { isOwnStorage } from "../lib/client/ownership";
import {
  asDocument,
  type DocumentText,
  isTooLargeToRead,
  readDocumentText,
} from "../lib/documents/documents";
import { asPlaced, findPlaced, foreignPlaced, shortcutName } from "../lib/documents/shortcuts";
import { isShortcut, nameOf } from "../lib/files/paths";
import { useDrive } from "./drive-context";

const caches = new WeakMap<DriveClient, ReturnType<typeof titleCache>>();
const readTitles = createConcurrentMapper(6);
const keyOf = (item: DriveItem) =>
  JSON.stringify([item.url, item.etag ?? null, item.size, item.modified?.getTime()]);
function titleCache() {
  const versions = new Map<string, DocumentText>();
  // CSS 8 may give just the name. Reuse the title within this listing, never
  // for a later file at the same address (including one restored from Trash).
  const listed = new WeakMap<DriveItem, DocumentText>();
  return {
    get: (item: DriveItem) =>
      item.etag || item.modified ? versions.get(keyOf(item)) : listed.get(item),
    set(item: DriveItem, text: DocumentText) {
      if (item.etag || item.modified) versions.set(keyOf(item), text);
      else listed.set(item, text);
    },
  };
}
const cacheFor = (client: DriveClient) => {
  const cache = caches.get(client) ?? titleCache();
  caches.set(client, cache);
  return cache;
};

const newestFirst = (a: DriveItem, b: DriveItem) =>
  (b.modified?.getTime() ?? 0) - (a.modified?.getTime() ?? 0);
const isTitled = (item: DriveItem) => Boolean(item.app) && !item.workbook && !item.target;
/** Titles read before a listing shows them; a longer listing fills in as the rest arrive. */
const TITLE_BATCH = 200;

/**
 * Read the titles that are not known yet, the documents changed last first. `onProgress` hears
 * of each batch. Returns how many documents still have only their file's name.
 */
export async function loadTitles(
  client: DriveClient,
  items: readonly DriveItem[],
  isLive: () => boolean = () => true,
  onProgress?: () => void,
): Promise<number> {
  const cache = cacheFor(client);
  const documents = items.filter(isTitled);
  const missing = documents.filter((item) => !cache.get(item)).sort(newestFirst);
  for (let start = 0; start < missing.length && isLive(); start += TITLE_BATCH) {
    await readTitles(missing.slice(start, start + TITLE_BATCH), async (item) => {
      if (!isLive() || cache.get(item)) return;
      // An unreadable document keeps its readable file name, and is asked for again next time.
      const text = await readDocumentText(client, item).catch(() => undefined);
      if (text) cache.set(item, text);
    });
    if (isLive()) onProgress?.();
  }
  return documents.filter((item) => !cache.get(item) || isTooLargeToRead(item)).length;
}

/** Items with their documents' titles filled in, as far as they are known. */
export function withTitles<T extends DriveItem>(client: DriveClient, items: readonly T[]): T[] {
  const cache = cacheFor(client);
  return items.map((item) => {
    const text = isTitled(item) ? cache.get(item) : undefined;
    if (!text) return item;
    return {
      ...item,
      ...(text.title ? { name: text.title } : {}),
      ...(text.excerpt ? { excerpt: text.excerpt } : {}),
      // As its own app says it.
      ...(text.modified ? { modified: text.modified } : {}),
    };
  });
}

/**
 * By a shortcut's address: its document, or that the document is gone, or that it is only a file.
 * It holds for that version of the shortcut: another can be made at the same address later.
 */
type Known = Map<string, { version: string; is: DriveItem | "gone" | "file" }>;
const knownOf = (known: Known, shortcut: DriveItem) => {
  const entry = known.get(shortcut.url);
  return entry?.version === keyOf(shortcut) ? entry.is : undefined;
};
const places = new WeakMap<DriveClient, Known>();
const placesFor = (client: DriveClient) => {
  const known = places.get(client) ?? (new Map() as Known);
  places.set(client, known);
  return known;
};

/**
 * Look up what the shortcuts in a listing stand for, with their titles. One that couldn't be read
 * keeps what was last known of it.
 */
async function loadPlaced(
  client: DriveClient,
  shortcuts: readonly DriveItem[],
  isLive: () => boolean,
  onProgress: () => void,
  foreign?: PodSession,
): Promise<void> {
  const known = placesFor(client);
  const { documents, gone, unread } = foreign
    ? await foreignPlaced(client, shortcuts, foreign)
    : await findPlaced(client, shortcuts);
  const settle = () => {
    for (const shortcut of shortcuts) {
      const { url } = shortcut;
      if (unread.has(url)) continue;
      const version = keyOf(shortcut);
      const document = documents.get(url);
      if (document) known.set(url, { version, is: withTitles(client, [document])[0] as DriveItem });
      else known.set(url, { version, is: gone.has(url) ? "gone" : "file" });
    }
  };
  if (!foreign) await loadTitles(client, [...documents.values()], isLive);
  if (!isLive()) return;
  settle();
  onProgress();
}

/** A document has a new title, which the listings that show it have yet to read. */
export function noteTitle(client: DriveClient, document: string, name: string): void {
  const known = placesFor(client);
  for (const [url, { version, is }] of known)
    if (typeof is === "object" && is.url === document)
      known.set(url, { version, is: { ...is, name } });
}

/**
 * Whether this row is a shortcut that hasn't been looked up yet. It has a readable name until then,
 * and one that turns out to stand for nothing is listed under its file's whole name.
 */
export const isUnplaced = (item: DriveItem, storageUrl: string): boolean =>
  isShortcut(item.url) &&
  !item.target &&
  item.name !== nameOf(item.url) &&
  isOwnStorage(item.url, storageUrl);

/**
 * These rows, with each shortcut among them as the document it stands for. Rejects when that can't
 * be told: a change would then reach the file that puts the document in the folder instead.
 */
export async function placedRows<T extends DriveItem>(
  client: DriveClient,
  rows: readonly T[],
): Promise<T[]> {
  const known = placesFor(client);
  const unplaced = rows.filter((row) => isUnplaced(row, client.storageUrl));
  const missing = unplaced.filter((row) => typeof knownOf(known, row) !== "object");
  if (missing.length > 0)
    await loadPlaced(
      client,
      missing,
      () => true,
      () => {},
    );
  return rows.map((row) => {
    if (!unplaced.includes(row)) return row;
    const document = knownOf(known, row);
    if (typeof document !== "object") throw new DriveError("not-found", 404, row.url);
    return asPlaced(row, document);
  });
}

/**
 * A listing in which documents from other suite apps carry their titles. Rows show at once
 * under readable file names and take their titles together, a batch at a time. A shortcut shows
 * as the document it stands for, and not at all while that is in Trash.
 */
export function useTitledItems<T extends DriveItem>(
  items: readonly T[] | undefined,
  folder?: string,
): readonly T[] | undefined {
  const { client, session } = useDrive();
  const foreign =
    folder && client.storageUrl === folder && !isOwnStorage(folder, session.storageUrl)
      ? session
      : undefined;
  const [version, setVersion] = useState(0);
  const documents = useMemo(() => {
    const mapped = items?.map((item) => asDocument(item, session.storageUrl));
    // Most listings hold none, and keep their identity.
    return mapped?.some((item) => item.app) ? mapped : items;
  }, [items, session.storageUrl]);
  const shortcuts = useMemo(
    () =>
      documents?.filter(
        (item) => isShortcut(item.url) && (foreign || isOwnStorage(item.url, session.storageUrl)),
      ) ?? [],
    [documents, session.storageUrl, foreign],
  );
  useEffect(() => {
    if (!documents?.some(isTitled) && shortcuts.length === 0) return;
    let live = true;
    const isLive = () => live;
    const announce = () => setVersion((value) => value + 1);
    if (documents?.some(isTitled)) void loadTitles(client, documents, isLive, announce);
    if (shortcuts.length > 0)
      // After a failure they stay as they were last seen.
      loadPlaced(client, shortcuts, isLive, announce, foreign).catch(() => {});
    return () => {
      live = false;
    };
  }, [client, documents, shortcuts, foreign]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: version announces new titles
  return useMemo(() => {
    const titled = documents?.some((item) => item.app) ? withTitles(client, documents) : documents;
    if (shortcuts.length === 0) return titled;
    const known = placesFor(client);
    const urls = new Set(shortcuts.map(({ url }) => url));
    return titled?.flatMap((item) => {
      if (!urls.has(item.url)) return [item];
      const document = knownOf(known, item);
      if (document === "gone") return [];
      if (document === "file") return [item];
      return [document ? asPlaced(item, document) : { ...item, name: shortcutName(item.url) }];
    });
  }, [client, documents, shortcuts, version]);
}
