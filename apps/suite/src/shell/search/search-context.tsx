// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
/**
 * One search source per signed-in account, shared by the TopBar search and the
 * /search page. Demo search uses its seed; pod search owns an ephemeral SDK index.
 */
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { SearchSource } from "../lib/search-results";
import { useAccounts } from "../session/accounts-provider";
import type { SuiteAccount } from "../session/types";
import { type AppItems, withAppItems } from "./app-items";
import { demoSearchItems } from "./demo-items";
import { createLocalSearchSource } from "./local-source";
import { createPodSearchSource } from "./pod-source";

const SearchSourceContext = createContext<SearchSource | null>(null);
const AppItemsContext = createContext<((entry: AppItems) => void) | null>(null);

export function ShellSearchProvider({ children }: { children: ReactNode }) {
  const accounts = useAccounts();
  const latest = useRef(accounts);
  latest.current = accounts;
  const { active, status } = accounts;
  const key = JSON.stringify([active?.id, active?.webId, active?.storageUrl, active?.kind, status]);
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const usable = () => latest.current.active === active && latest.current.status === "ready";
    if (!usable()) throw new Error("Sign in to search");
    const response = await latest.current.fetch(input, init);
    if (!usable()) throw new Error("Sign in to search");
    return response;
  };
  const [source, setSource] = useState<SearchSource>(() => createLocalSearchSource([]));
  // Kept after an app closes, so the results page and other apps still find its items.
  const [opened, setOpened] = useState<readonly AppItems[]>([]);
  const register = useCallback(
    (entry: AppItems) =>
      setOpened((current) => [
        ...current.filter(({ app, webId }) => webId === entry.webId && app !== entry.app),
        entry,
      ]),
    [],
  );
  const accountWebId = active?.webId;
  useEffect(() => {
    setOpened((current) => {
      const kept = current.filter(({ webId }) => webId === accountWebId);
      return kept.length === current.length ? current : kept;
    });
  }, [accountWebId]);
  const webId = status === "ready" ? accountWebId : undefined;
  const combined = useMemo(
    () =>
      withAppItems(
        source,
        opened.filter((entry) => entry.webId === webId),
      ),
    [source, opened, webId],
  );
  // Only the source is rebuilt per account and session state, never the app beneath it:
  // consumers drop displayed results whenever the source changes. AUTHORED-BY Claude Opus 5.5
  return (
    <>
      <AccountSearchSource
        key={key}
        account={active}
        ready={status === "ready"}
        fetch={fetch}
        onSource={setSource}
      />
      <AppItemsContext.Provider value={register}>
        <SearchSourceContext.Provider value={combined}>{children}</SearchSourceContext.Provider>
      </AppItemsContext.Provider>
    </>
  );
}

function AccountSearchSource({
  account,
  ready,
  fetch,
  onSource: setSource,
}: {
  account: SuiteAccount | null;
  ready: boolean;
  fetch: typeof globalThis.fetch;
  onSource: (source: SearchSource) => void;
}) {
  const currentFetch = useRef(fetch);
  currentFetch.current = fetch;
  const storageUrl = account?.storageUrl;
  const demo = account?.kind === "demo";
  useEffect(() => {
    let cancelled = false;
    // A new account or session never sees the previous one's index.
    setSource(createLocalSearchSource([]));
    const pod =
      ready && !demo && storageUrl
        ? createPodSearchSource(storageUrl, (input, init) => currentFetch.current(input, init))
        : undefined;
    if (pod) {
      setSource(pod);
      void pod.warmed.then(() => {
        if (!cancelled) setSource({ search: pod.search });
      });
    }
    if (demo)
      void import("../../lib/demo-pod/search")
        .then(({ demoSearchSeed }) => demoSearchSeed())
        .then((seed) => {
          if (!cancelled) setSource(createLocalSearchSource(demoSearchItems(seed)));
        })
        .catch(() => {
          /* The empty index stays; search still works, with no demo results. */
        });
    return () => {
      cancelled = true;
      pod?.dispose();
    };
  }, [demo, ready, storageUrl, setSource]);
  return null;
}

export function useShellSearchSource(): SearchSource {
  const source = useContext(SearchSourceContext);
  if (!source) throw new Error("useShellSearchSource requires ShellSearchProvider");
  return source;
}

/** Standalone app previews can still offer contacts without creating a second search index. */
export function useOptionalShellSearchSource(): SearchSource | null {
  return useContext(SearchSourceContext);
}

/**
 * Let search find what this app has loaded, by title and by `body`. Pass undefined until all of it
 * is there: from then on, a search within the app looks only here.
 */
export function useAppSearchItems(
  webId: string,
  app: AppItems["app"],
  items: AppItems["items"] | undefined,
): void {
  const register = useContext(AppItemsContext);
  const latest = useRef(items);
  latest.current = items;
  // Lists are often rebuilt with nothing new in them, which must not start a search again.
  const key = items && JSON.stringify(items);
  useEffect(() => {
    if (key !== undefined && latest.current) register?.({ webId, app, items: latest.current });
  }, [register, webId, app, key]);
}
