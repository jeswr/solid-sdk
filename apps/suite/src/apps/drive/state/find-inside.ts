// AUTHORED-BY Claude Opus 5.6
"use client";
/** Matches for a Drive search in what files and documents say, found after those by name. */
import { useEffect, useMemo, useState } from "react";
import { runSearch } from "@/shell/lib/search-run";
import { useOptionalShellSearchSource } from "@/shell/search/search-context";
import type { DriveClient, DriveItem } from "../lib/client/client";
import { searchInside } from "../lib/find/contents";
import { type Excerpt, excerptOf, queryWords } from "../lib/find/match";

export type FoundInside<T extends DriveItem> = T & { readonly match: Excerpt };

export interface InsideSearch<T extends DriveItem> {
  readonly items: readonly FoundInside<T>[];
  /** More may follow. */
  readonly searching: boolean;
  /** Files and documents that could have been searched and weren't. */
  readonly unsearched: number;
}

const NONE = { items: [], searching: false, unsearched: 0 } as const;

/**
 * `files` and `documents` are what may be searched, and stay undefined until the search by name is
 * done, which goes first. Documents from other apps are matched by the suite's own search, which
 * knows how each app writes its text; files are read here.
 */
export function useInsideSearch<T extends DriveItem>(
  client: DriveClient,
  query: string,
  files: readonly T[] | undefined,
  documents: readonly T[] | undefined,
): InsideSearch<T> {
  const source = useOptionalShellSearchSource();
  const words = useMemo(() => queryWords(query), [query]);
  const [inFiles, setInFiles] = useState<
    InsideSearch<T> & { query: string; client: DriveClient }
  >();
  const [texts, setTexts] = useState<{
    query: string;
    source: typeof source;
    /** The line that matched, by the document's address. */
    found: ReadonlyMap<string, string>;
    searching: boolean;
    partial: boolean;
  }>();

  useEffect(() => {
    if (!files || words.length === 0) return;
    const controller = new AbortController();
    const { signal } = controller;
    const show = (found: Awaited<ReturnType<typeof searchInside<T>>>, searching: boolean) => {
      if (signal.aborted) return;
      const items = found.hits.map(({ item, excerpt }) => ({ ...item, match: excerpt }));
      setInFiles({ query, client, items, searching, unsearched: found.unsearched });
    };
    // A change in Drive searches again, mostly from memory: what was found stays meanwhile.
    setInFiles((current) =>
      current?.query === query && current.client === client
        ? { ...current, searching: true }
        : { ...NONE, query, client, searching: true },
    );
    searchInside(client, files, words, {
      signal,
      onHits: (hits) => show({ hits, unsearched: 0 }, true),
    }).then(
      (found) => show(found, false),
      () => {
        if (!signal.aborted) setInFiles({ ...NONE, query, client, unsearched: files.length });
      },
    );
    return () => controller.abort();
  }, [client, files, query, words]);

  const waiting = !documents;
  useEffect(() => {
    if (!source || waiting || words.length === 0) return;
    const controller = new AbortController();
    void runSearch(source, query, { signal: controller.signal }, (outcome) =>
      setTexts({
        query,
        source,
        found: new Map(
          outcome.kind === "results"
            ? outcome.results.flatMap(({ id, detail }) =>
                detail ? [[id.split("#")[0] as string, detail] as const] : [],
              )
            : [],
        ),
        searching: outcome.kind === "results" && outcome.indexing === true,
        partial: outcome.kind === "error" || outcome.partial === true,
      }),
    );
    return () => controller.abort();
  }, [source, query, words, waiting]);

  return useMemo(() => {
    if (words.length === 0) return NONE;
    const own = inFiles?.query === query && inFiles.client === client ? inFiles : undefined;
    const said = texts?.query === query && texts.source === source ? texts : undefined;
    const fromApps = (documents ?? []).flatMap((item) => {
      const line = said?.found.get(item.url);
      return line === undefined ? [] : [{ ...item, match: excerptOf(line, words) }];
    });
    return {
      items: [...(own?.items ?? []), ...fromApps],
      searching: !own || own.searching || (source !== null && (!said || said.searching)),
      unsearched: (own?.unsearched ?? 0) + (said?.partial ? 1 : 0),
    };
  }, [client, documents, inFiles, query, source, texts, words]);
}
