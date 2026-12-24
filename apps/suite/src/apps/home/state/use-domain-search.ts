// AUTHORED-BY Claude Opus 5.5
"use client";
/**
 * The domain search box (03-home-permissions §6 `serverSearch`). With a search service the query
 * runs over the domain's classes on the server, debounced, and the latest answer wins; the loaded
 * cards are filtered locally meanwhile, and again if the service fails.
 */

import type { StorageClient } from "@jeswr/storage-client";
import { createSearch, type SearchResult } from "@jeswr/suite-sdk/search";
import type { TypedViewData } from "@jeswr/suite-ui";
import { useEffect, useMemo, useState } from "react";
import type { DomainItem } from "../lib/model/discovery";
import type { DataCategory } from "../lib/model/domains";
import { isHidden } from "../lib/model/rdf";
import { domainSearchTypes, matchesFilter, queryWords, serverMatches } from "../lib/model/search";

export const SEARCH_DEBOUNCE_MS = 250;
/** Server matches Home hasn't loaded are listed as links, at most this many. */
export const MAX_UNLOADED = 24;

const noLocal = { search: async () => ({ source: "local" as const, results: [] }) };

interface ServerAnswer {
  key: string;
  status: "ready" | "error";
  results: readonly SearchResult[];
}

export interface DomainSearch {
  /** "server" while a search service answers this domain, else "filter". */
  mode: "server" | "filter";
  items: DomainItem[];
  /** Server matches not among the loaded cards. */
  unloaded: { url: string; title: string }[];
  /** True while the server hasn't answered the current query yet. */
  searching: boolean;
  /** The service failed; the loaded cards were filtered instead. */
  failed: boolean;
}

export function useDomainSearch({
  domain,
  items,
  views,
  query,
  serverSearch,
  storage,
  storageUrl,
  fetch,
}: {
  domain: DataCategory;
  items: readonly DomainItem[];
  views: ReadonlyMap<DomainItem, TypedViewData>;
  query: string;
  serverSearch: boolean;
  storage: StorageClient | undefined;
  storageUrl: string;
  fetch: typeof globalThis.fetch;
}): DomainSearch {
  const words = queryWords(query).join(" ");
  const server = serverSearch && storage !== undefined && domain.dataTypes.length > 0;
  const key = JSON.stringify([domain.id, words]);
  const [answer, setAnswer] = useState<ServerAnswer>();
  const client = useMemo(
    () =>
      server && storage
        ? createSearch({ capabilities: storage, fetch, local: noLocal })
        : undefined,
    [server, storage, fetch],
  );
  useEffect(() => {
    if (!client || !words) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      client
        .search(
          { text: words, types: domainSearchTypes(domain), within: [storageUrl], limit: 200 },
          { signal: controller.signal },
        )
        .then(
          (page) => setAnswer({ key, status: "ready", results: page.results }),
          () => {
            if (!controller.signal.aborted) setAnswer({ key, status: "error", results: [] });
          },
        );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [client, words, key, domain, storageUrl]);

  const current = answer?.key === key ? answer : undefined;
  const filtered = items.filter((item) => matchesFilter(item, views.get(item), words));
  if (!server || !words || current?.status !== "ready")
    return {
      mode: server ? "server" : "filter",
      items: words ? filtered : [...items],
      unloaded: [],
      searching: server && !!words && current === undefined,
      failed: current?.status === "error",
    };
  const matched = serverMatches(
    items,
    current.results.map((result) => result.url).filter((url) => !isHidden(url, storageUrl)),
  );
  const titles = new Map(current.results.map((result) => [result.url.split("#")[0], result.title]));
  // A loaded card the service missed still matches what its card shows.
  const shown = new Set([...matched.items, ...filtered]);
  return {
    mode: "server",
    items: items.filter((item) => shown.has(item)),
    unloaded: matched.unloaded
      .slice(0, MAX_UNLOADED)
      .map((url) => ({ url, title: titles.get(url) || "" })),
    searching: false,
    failed: false,
  };
}
