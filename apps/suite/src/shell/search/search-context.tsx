// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
/**
 * One search source per signed-in account, shared by the TopBar search, the command palette,
 * mentions and the /search page. The demo pod is searched exactly as a real one is.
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
import { sharePodDescription } from "../../lib/session/pod-client";
import { shellPodFetch, useShellPodCache } from "../../lib/session/use-shell-pod-cache";
import type { SearchSource } from "../lib/search-results";
import { AccountsContext } from "../session/accounts-context";
import { type AccountsContextValue, useAccounts } from "../session/accounts-provider";
import type { SuiteAccount } from "../session/types";
import { type AppItems, withAppItems, withoutDocument } from "./app-items";
import { createLocalSearchSource } from "./local-source";
import { createPodSearchSource } from "./pod-source";

const SearchSourceContext = createContext<SearchSource | null>(null);
const AppItemsContext = createContext<((entry: AppItems) => void) | null>(null);
const READS = new Set(["GET", "HEAD", "OPTIONS"]);

type ReportWrite = (url: string, deleted: boolean) => void;

/** Report each address that a successful request through `send` wrote or deleted. */
function reportWrites(send: typeof fetch, report: ReportWrite): typeof fetch {
  return async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    const response = await send(input, init);
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    if (response.ok && !READS.has(method)) {
      const url = request?.url ?? String(input);
      const created = method === "POST" ? response.headers.get("location") : null;
      report(
        created && URL.canParse(created, url) ? new URL(created, url).href : url,
        method === "DELETE",
      );
    }
    return response;
  };
}

/** The apps' accounts, whose requests tell search what they change. */
function useReportingAccounts(
  accounts: AccountsContextValue,
  report: ReportWrite,
): AccountsContextValue {
  return useMemo(() => {
    const { fetchFor } = accounts;
    return {
      ...accounts,
      ...(accounts.fetch ? { fetch: reportWrites(accounts.fetch, report) } : {}),
      ...(fetchFor ? { fetchFor: (...args) => reportWrites(fetchFor(...args), report) } : {}),
    };
  }, [accounts, report]);
}

export function ShellSearchProvider({ children }: { children: ReactNode }) {
  const accounts = useAccounts();
  const latest = useRef(accounts);
  latest.current = accounts;
  const savedOnly = useShellPodCache(accounts);
  const { active, status } = accounts;
  const key = JSON.stringify([
    active?.id,
    active?.webId,
    active?.storageUrl,
    active?.kind,
    status,
    savedOnly,
  ]);
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const usable = () => latest.current.active === active && latest.current.status === "ready";
    if (!usable()) throw new Error("Sign in to search");
    const send = (active && shellPodFetch(active)) || latest.current.fetch;
    const response = await send(input, init);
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
  const changed = useRef<(url: string) => void>(() => {});
  const [report] = useState(
    (): ReportWrite => (url, deleted) => {
      changed.current(url);
      if (deleted) setOpened((current) => withoutDocument(current, url));
    },
  );
  const reporting = useReportingAccounts(accounts, report);
  // Only the source is rebuilt per account and session state, never the app beneath it:
  // consumers drop displayed results whenever the source changes. AUTHORED-BY Claude Opus 5.5
  return (
    <>
      <AccountSearchSource
        key={key}
        account={active}
        ready={status === "ready"}
        fetch={fetch}
        changed={changed}
        onSource={setSource}
      />
      <AccountsContext.Provider value={reporting}>
        <AppItemsContext.Provider value={register}>
          <SearchSourceContext.Provider value={combined}>{children}</SearchSourceContext.Provider>
        </AppItemsContext.Provider>
      </AccountsContext.Provider>
    </>
  );
}

function AccountSearchSource({
  account,
  ready,
  fetch,
  changed,
  onSource: setSource,
}: {
  account: SuiteAccount | null;
  ready: boolean;
  fetch: typeof globalThis.fetch;
  changed: { current: (url: string) => void };
  onSource: (source: SearchSource) => void;
}) {
  const currentFetch = useRef(fetch);
  currentFetch.current = fetch;
  const currentAccount = useRef(account);
  currentAccount.current = account;
  const storageUrl = account?.storageUrl;
  const webId = account?.webId;
  useEffect(() => {
    // A new account or session never sees the previous one's index.
    const owner = currentAccount.current;
    if (!ready || !owner || !storageUrl) {
      setSource(createLocalSearchSource([]));
      return;
    }
    const send: typeof globalThis.fetch = (input, init) => currentFetch.current(input, init);
    sharePodDescription(send, owner);
    const pod = createPodSearchSource(storageUrl, send, webId);
    setSource(pod);
    changed.current = pod.changed;
    // Changes saved while offline are sent by a queue above this provider.
    window.addEventListener("online", pod.expire);
    return () => {
      window.removeEventListener("online", pod.expire);
      changed.current = () => {};
      pod.dispose();
    };
  }, [ready, storageUrl, webId, changed, setSource]);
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
  /** Add these to what is found in the account's storage, instead of searching only them. */
  extra = false,
): void {
  const register = useContext(AppItemsContext);
  const latest = useRef(items);
  latest.current = items;
  // Lists are often rebuilt with nothing new in them, which must not start a search again.
  const key = useMemo(() => items && JSON.stringify(items), [items]);
  useEffect(() => {
    if (key !== undefined && latest.current)
      register?.({ webId, app, items: latest.current, extra });
  }, [register, webId, app, key, extra]);
}
