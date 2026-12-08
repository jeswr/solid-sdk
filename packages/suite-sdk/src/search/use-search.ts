// AUTHORED-BY Codex GPT-6.1-Sol
"use client";

import { useContext, useEffect, useState } from "react";
import { ConnectionContext } from "../react/context.js";
import type { Search, SearchPage, SearchQuery } from "./types.js";

/** Debounced query state. A null query suspends searching and returns idle. */
export interface UseSearchResult {
  status: "idle" | "loading" | "ready" | "error";
  page: SearchPage | undefined;
  error: unknown;
}

/**
 * Debounce 250 ms; abort replaced/unmounted requests and ignore late settlements. Without a
 * `search`, inside a `<SuiteSdkProvider>`, searches the active storage (server or local).
 */
export function useSearch(q: SearchQuery | null, provided?: Search): UseSearchResult {
  const facade = useContext(ConnectionContext)?.search;
  const search = provided ?? facade;
  if (search === undefined)
    throw new Error("useSearch() needs a search function or a <SuiteSdkProvider>");
  const [state, setState] = useState<UseSearchResult>({
    status: "idle",
    page: undefined,
    error: undefined,
  });
  // Value equality allows inline query objects without restarting the debounce on every render.
  const key = JSON.stringify(q);
  useEffect(() => {
    if (key === "null") {
      setState({ status: "idle", page: undefined, error: undefined });
      return;
    }
    const abort = new AbortController();
    setState({ status: "loading", page: undefined, error: undefined });
    const timer = setTimeout(async () => {
      try {
        const page = await search(JSON.parse(key) as SearchQuery, { signal: abort.signal });
        if (!abort.signal.aborted) setState({ status: "ready", page, error: undefined });
      } catch (error) {
        if (!abort.signal.aborted) setState({ status: "error", page: undefined, error });
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [key, search]);
  return state;
}
