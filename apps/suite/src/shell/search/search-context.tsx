// AUTHORED-BY Codex GPT-6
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
const AppItemsContext = createContext<{
  register: (entry: AppItems) => void;
  /** Whose lists these are, and since when search has been keeping them. */
  owner: string;
  key: string;
} | null>(null);
const READS = new Set(["GET", "HEAD", "OPTIONS"]);
const empty = createLocalSearchSource([]);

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
  const savedOnly = useShellPodCache(accounts);
  const { active, status } = accounts;
  const key = JSON.stringify([
    active?.id,
    active?.webId,
    active?.storageUrl,
    active?.kind,
    status,
    accounts.sessionVersion,
    savedOnly,
  ]);
  // A new lifetime even when signing back into the same storage. A WebID can own several pods.
  const webId = status === "ready" ? active?.webId : undefined;
  const scope = useMemo(
    () => ({ key, webId, changed: { current: (_url: string): void => {} } }),
    [key, webId],
  );
  const latest = useRef({ accounts, scope });
  latest.current = { accounts, scope };
  // Loaded app lists can answer without consulting the disposable pod index.
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const isCurrent = useCallback(() => {
    const current = latest.current;
    if (!live.current || current.scope !== scope) return false;
    // The sign-in can end before React commits a change of account.
    const { active, isActiveAccount, sessionVersion } = current.accounts;
    return !scope.webId || (!!active && isActiveAccount?.(active.id, sessionVersion) !== false);
  }, [scope]);
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const usable = () => webId && isCurrent();
    if (!usable()) throw new Error("Sign in to search");
    const send = (active && shellPodFetch(active)) || latest.current.accounts.fetch;
    const response = await send(input, init);
    if (!usable()) throw new Error("Sign in to search");
    return response;
  };
  const [index, setIndex] = useState<{ scope: typeof scope; source: SearchSource }>();
  const setSource = useCallback((source: SearchSource) => setIndex({ scope, source }), [scope]);
  // Kept after an app closes, so the results page and other apps still find its items.
  const [opened, setOpened] = useState<{ scope: typeof scope; entries: readonly AppItems[] }>();
  // Keep the callback stable. Changing it would re-register the last list from the previous pod.
  const register = useCallback((entry: AppItems) => {
    const owner = latest.current.scope;
    if (!owner.webId || entry.webId !== owner.webId) return;
    setOpened((current) => {
      const entries = current?.scope === owner ? current.entries : [];
      return { scope: owner, entries: [...entries.filter(({ app }) => app !== entry.app), entry] };
    });
  }, []);
  useEffect(() => {
    setOpened((current) => (current?.scope === scope ? current : undefined));
  }, [scope]);
  // An app that stays open while the sign-in is renewed or confirmed hands in its list again.
  const owner = JSON.stringify([active?.id, active?.webId, active?.storageUrl, active?.kind]);
  const items = useMemo(() => ({ register, owner, key }), [register, owner, key]);
  const source = index?.scope === scope ? index.source : empty;
  const entries = opened?.scope === scope ? opened.entries : undefined;
  const combined = useMemo<SearchSource>(() => {
    const search = withAppItems(source, entries ?? []);
    const check = () => {
      if (!isCurrent()) throw new Error("Sign in to search");
    };
    return {
      async search(query, options) {
        check();
        const result = await search.search(query, options);
        check();
        return result;
      },
    };
  }, [source, entries, isCurrent]);
  const report = useCallback<ReportWrite>(
    (url, deleted) => {
      if (!isCurrent()) return;
      scope.changed.current(url);
      if (deleted)
        setOpened((current) => {
          if (current?.scope !== scope) return current;
          const entries = withoutDocument(current.entries, url);
          return entries === current.entries ? current : { scope, entries };
        });
    },
    [scope, isCurrent],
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
        changed={scope.changed}
        onSource={setSource}
      />
      <AccountsContext.Provider value={reporting}>
        <AppItemsContext.Provider value={items}>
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
  const { register, owner, key: lifetime } = useContext(AppItemsContext) ?? {};
  const latest = useRef(items);
  latest.current = items;
  // Lists are often rebuilt with nothing new in them, which must not start a search again.
  const key = useMemo(() => items && JSON.stringify(items), [items]);
  const given = useRef<{ key: string; owner: string | undefined }>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new lifetime has no lists yet.
  useEffect(() => {
    if (key === undefined || !latest.current) return;
    // Another account or storage must wait for a list of its own.
    if (given.current?.key === key && given.current.owner !== owner) return;
    given.current = { key, owner };
    register?.({ webId, app, items: latest.current, extra });
  }, [register, owner, lifetime, webId, app, key, extra]);
}
