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
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { SearchSource } from "../lib/search-results";
import { AccountsContext } from "../session/accounts-context";
import { type AccountsContextValue, useAccounts } from "../session/accounts-provider";
import type { SuiteAccount } from "../session/types";
import { createLocalSearchSource } from "./local-source";
import { createPodSearchSource } from "./pod-source";

const SearchSourceContext = createContext<SearchSource | null>(null);
const READS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Report each address that a successful request through `send` wrote or deleted. */
function reportWrites(send: typeof fetch, report: (url: string) => void): typeof fetch {
  return async (input, init) => {
    const request = input instanceof Request ? input : undefined;
    const response = await send(input, init);
    const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
    if (response.ok && !READS.has(method)) {
      const url = request?.url ?? String(input);
      const created = method === "POST" ? response.headers.get("location") : null;
      report(created && URL.canParse(created, url) ? new URL(created, url).href : url);
    }
    return response;
  };
}

/** The apps' accounts, whose requests tell search what they change. */
function useReportingAccounts(
  accounts: AccountsContextValue,
  report: (url: string) => void,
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
  const changed = useRef<(url: string) => void>(() => {});
  const [report] = useState(() => (url: string) => changed.current(url));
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
        <SearchSourceContext.Provider value={source}>{children}</SearchSourceContext.Provider>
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
  const storageUrl = account?.storageUrl;
  const webId = account?.webId;
  useEffect(() => {
    // A new account or session never sees the previous one's index.
    if (!ready || !storageUrl) {
      setSource(createLocalSearchSource([]));
      return;
    }
    const pod = createPodSearchSource(
      storageUrl,
      (input, init) => currentFetch.current(input, init),
      webId,
    );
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
