// AUTHORED-BY Claude Opus 5.6
"use client";
/** Real titles for the documents in a listing, read a few at a time and kept for the session. */
import { useEffect, useMemo, useState } from "react";
import { createConcurrentMapper } from "@/lib/parallel";
import type { DriveClient, DriveItem } from "../lib/client/client";
import {
  asDocument,
  type DocumentText,
  isTooLargeToRead,
  readDocumentText,
} from "../lib/documents/documents";
import { useDrive } from "./drive-context";

const caches = new WeakMap<DriveClient, Map<string, DocumentText>>();
const readTitles = createConcurrentMapper(6);
const keyOf = (item: DriveItem) =>
  JSON.stringify([item.url, item.etag ?? null, item.size, item.modified?.getTime()]);
const cacheFor = (client: DriveClient) => {
  const cache = caches.get(client) ?? new Map<string, DocumentText>();
  caches.set(client, cache);
  return cache;
};

const newestFirst = (a: DriveItem, b: DriveItem) =>
  (b.modified?.getTime() ?? 0) - (a.modified?.getTime() ?? 0);
const isTitled = (item: DriveItem) => Boolean(item.app) && !item.workbook;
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
  const missing = documents.filter((item) => !cache.has(keyOf(item))).sort(newestFirst);
  for (let start = 0; start < missing.length && isLive(); start += TITLE_BATCH) {
    await readTitles(missing.slice(start, start + TITLE_BATCH), async (item) => {
      if (!isLive() || cache.has(keyOf(item))) return;
      // An unreadable document keeps its readable file name, and is asked for again next time.
      const text = await readDocumentText(client, item).catch(() => undefined);
      if (text) cache.set(keyOf(item), text);
    });
    if (isLive()) onProgress?.();
  }
  return documents.filter((item) => !cache.has(keyOf(item)) || isTooLargeToRead(item)).length;
}

/** Items with their documents' titles filled in, as far as they are known. */
export function withTitles<T extends DriveItem>(client: DriveClient, items: readonly T[]): T[] {
  const cache = cacheFor(client);
  return items.map((item) => {
    const text = item.app && !item.workbook ? cache.get(keyOf(item)) : undefined;
    if (!text?.title && !text?.excerpt) return item;
    return {
      ...item,
      ...(text.title ? { name: text.title } : {}),
      ...(text.excerpt ? { excerpt: text.excerpt } : {}),
    };
  });
}

/**
 * A listing in which documents from other suite apps carry their titles. Rows show at once
 * under readable file names and take their titles together, a batch at a time.
 */
export function useTitledItems<T extends DriveItem>(
  items: readonly T[] | undefined,
): readonly T[] | undefined {
  const { client, session } = useDrive();
  const [version, setVersion] = useState(0);
  const documents = useMemo(() => {
    const mapped = items?.map((item) => asDocument(item, session.storageUrl));
    // Most listings hold none, and keep their identity.
    return mapped?.some((item) => item.app) ? mapped : items;
  }, [items, session.storageUrl]);
  useEffect(() => {
    if (!documents?.some((item) => item.app && !item.workbook)) return;
    let live = true;
    const announce = () => setVersion((value) => value + 1);
    void loadTitles(client, documents, () => live, announce);
    return () => {
      live = false;
    };
  }, [client, documents]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: version announces new titles
  return useMemo(
    () => (documents?.some((item) => item.app) ? withTitles(client, documents) : documents),
    [client, documents, version],
  );
}
