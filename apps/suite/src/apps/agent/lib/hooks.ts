// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  createContext,
  createElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import type { PodSession } from "../../../lib/session/pod-session";
import { useDateRefresh } from "../../../lib/use-date-format";
import { type AgentClient, createAgentClient } from "./client";
import { replyPollDelay } from "./conversation";
import { startDemoAgent } from "./demo-agent";
import { discoverWorkspace } from "./paths";

export type Query<T> =
  | { status: "loading"; data?: undefined; error?: undefined; reload(): void }
  | {
      status: "ready";
      data: T;
      error?: undefined;
      /** The last attempt to read this again failed, so the data may be out of date. */
      failed?: boolean | undefined;
      reload(): void;
    }
  | { status: "error"; data?: undefined; error: unknown; reload(): void };
export interface Workspace {
  session: PodSession;
  client: AgentClient;
}
const WorkspaceContext = createContext<Workspace | undefined>(undefined);
/** `quiet` notices (timed polls) refresh in place; others show loading like a pod notification. */
type Listener = (url: string, quiet?: boolean) => void;
/** Local change notices: successful writes through the workspace client, and status polls. */
function createNoticeBus() {
  const listeners = new Set<Listener>();
  return {
    invalidate(url: string, quiet = false) {
      for (const listener of [...listeners]) listener(url, quiet);
    },
    subscribe(listener: Listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
const InvalidationContext = createContext(createNoticeBus());
export function useAgentInvalidate() {
  return useContext(InvalidationContext).invalidate;
}
/**
 * Whether a change notice for `url` affects the query keyed `key`: the key itself, anything inside
 * it, or a container that holds it (the extension announces only its storage root on focus).
 * Containers end in "/", so the ancestor check stays on path boundaries.
 */
export function noticeAffects(url: string, key: string): boolean {
  if (url === key) return true;
  if (url.startsWith(key.endsWith("/") ? key : `${key}/`)) return true;
  return url.endsWith("/") && key.startsWith(url);
}
const READ_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
/** Heartbeats land without a change notice on some sessions, so status re-reads on a timer. */
export const STATUS_REFRESH_MS = 30_000;
/** The URL a successful write changed, or undefined for reads and failed requests. */
export function writtenUrl(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  response: Response,
): string | undefined {
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  if (!response.ok || READ_METHODS.has(method.toUpperCase())) return undefined;
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  // Messages are only deleted with their conversation, and its folder, the last to go, says so.
  return method === "DELETE" && /\/conversations\/[^/]+\/\d+\.ttl$/.test(url) ? undefined : url;
}
const ClockContext = createContext(0);
/** Shared by status, queue expiry, countdowns, and the sidebar waiting count. */
export function useAgentClock() {
  return Math.max(useContext(ClockContext), Date.now());
}
/**
 * The workspace tick: stable between ticks, so memoised results and effects keyed on it
 * don't change on every render. Outside a workspace it starts at the component's mount time.
 */
export function useAgentTick() {
  const tick = useContext(ClockContext);
  const [mounted] = useState(Date.now);
  return Math.max(tick, mounted);
}
export function useAgentWorkspace(): Workspace {
  useDateRefresh();
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error("Agent workspace is not ready");
  return context;
}
export function AgentWorkspaceProvider({
  session,
  children,
  fallback,
}: {
  session: PodSession;
  children: ReactNode;
  fallback: (query: Query<Workspace>) => ReactNode;
}) {
  const [attempt, setAttempt] = useState(0);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const timer = setInterval(tick, 5000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const [bus] = useState(createNoticeBus);
  const [state, setState] = useState<Query<Workspace>>({ status: "loading", reload });
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly retries this query
  useEffect(() => {
    let active = true;
    setState({ status: "loading", reload });
    void discoverWorkspace(
      session.fetch,
      session.webId,
      session.storageUrl,
      session.mode === "extension" ? session.publicFetch : undefined,
    ).then(
      (workspace) => {
        // Writes announce themselves, so sessions without push notices still refresh.
        const io: PodSession["fetch"] = async (input, init) => {
          const response = await session.fetch(input, init);
          const written = writtenUrl(input, init, response);
          if (written) bus.invalidate(written);
          return response;
        };
        if (active)
          setState({
            status: "ready",
            data: {
              session,
              client: createAgentClient({ fetch: io, storage: session.storageUrl, workspace }),
            },
            reload,
          });
      },
      (error) => {
        if (active) setState({ status: "error", error, reload });
      },
    );
    return () => {
      active = false;
    };
  }, [session, reload, attempt, bus]);
  const pollClient =
    state.status === "ready" && state.data.session === session ? state.data.client : undefined;
  useEffect(() => {
    if (pollClient) return startDemoAgent(session, pollClient);
  }, [pollClient, session]);
  useEffect(() => {
    if (!pollClient) return;
    // One poller per workspace; it names the exact keys it refreshes and skips hidden tabs. The
    // demo's own writes announce themselves, so only a real pod is asked about new requests.
    const { control, proposals, memoryPending } = pollClient.paths;
    const keys = session.mode === "demo" ? [control] : [control, proposals, memoryPending];
    const poll = () => {
      if (document.visibilityState !== "hidden") for (const key of keys) bus.invalidate(key, true);
    };
    const timer = setInterval(poll, STATUS_REFRESH_MS);
    // A tab shown again catches up at once instead of waiting for the next tick.
    document.addEventListener("visibilitychange", poll);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [pollClient, bus, session.mode]);
  if (state.status !== "ready") return fallback(state);
  if (state.data.session !== session) return fallback({ status: "loading", reload });
  return createElement(
    InvalidationContext,
    { value: bus },
    createElement(
      WorkspaceContext,
      { value: state.data },
      createElement(ClockContext, { value: now }, children),
    ),
  );
}
/**
 * Loads are fenced on unmount, retry, notifications and account changes. A quiet refresh hands
 * the loader what it returned last, so it can skip what never changes.
 */
export function useAgentQuery<T>(
  key: string,
  loader: (client: AgentClient, previous?: T) => Promise<T>,
  debounceMs = 150,
): Query<T> {
  const { client, session } = useAgentWorkspace();
  const local = useContext(InvalidationContext);
  const load = useRef(loader);
  load.current = loader;
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const [state, setState] = useState<{ key: string; client: AgentClient; query: Query<T> }>({
    key,
    client,
    query: { status: "loading", reload },
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly retries this query
  useEffect(() => {
    let active = true;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout>;
    let pendingQuiet = true;
    let waiting = false;
    let reading = false;
    let again = false;
    let previous: T | undefined;
    // A quiet notice refreshes in place: ready data stays on screen until the new read settles.
    const run = (refresh = false) => {
      const request = ++generation;
      reading = true;
      again = false;
      if (!refresh) setState({ key, client, query: { status: "loading", reload } });
      const settle = () => {
        reading = false;
        if (again) schedule(true);
      };
      void load.current(client, refresh ? previous : undefined).then(
        (data) => {
          if (!active || request !== generation) return;
          previous = data;
          setState({ key, client, query: { status: "ready", data, reload } });
          settle();
        },
        (error) => {
          if (!active || request !== generation) return;
          // A failed background poll keeps what is on screen; the next poll or notice retries.
          setState((current) =>
            refresh &&
            current.key === key &&
            current.client === client &&
            current.query.status === "ready"
              ? current.query.failed
                ? current
                : { key, client, query: { ...current.query, failed: true } }
              : { key, client, query: { status: "error", error, reload } },
          );
          settle();
        },
      );
    };
    const schedule = (quiet: boolean) => {
      clearTimeout(timer);
      waiting = true;
      // A pending loud refresh stays loud if a quiet poll lands inside its debounce.
      pendingQuiet = pendingQuiet && quiet;
      timer = setTimeout(() => {
        const refresh = pendingQuiet;
        pendingQuiet = true;
        waiting = false;
        run(refresh);
      }, debounceMs);
    };
    run();
    const notice = (url: string, quiet = false) => {
      // URL keys are scope-checked by the client before loading; subscription keys are local.
      // A quiet poll names the exact key it refreshes; it never fans out to ancestors.
      if (!(quiet ? url === key : noticeAffects(url, key))) return;
      // A poll never abandons a read that is under way, or a slow pod would never finish one. It
      // asks for one more afterwards, because that read may have started before the change.
      if (quiet && reading) again = true;
      else if (!quiet || !waiting) {
        ++generation;
        reading = false;
        schedule(quiet);
      }
    };
    const unsubscribe = session.subscribe(notice);
    const unsubscribeLocal = local.subscribe(notice);
    return () => {
      active = false;
      ++generation;
      clearTimeout(timer);
      unsubscribe();
      unsubscribeLocal();
    };
  }, [client, session, local, key, reload, attempt, debounceMs]);
  return state.key === key && state.client === client ? state.query : { status: "loading", reload };
}

/** Keep what is on screen while a query for the same thing is read again. */
export function useSteady<T>(query: Query<T>, key: string): Query<T> {
  const last = useRef<{ key: string; shown: Query<T> & { status: "ready" } }>(undefined);
  if (query.status === "ready") last.current = { key, shown: query };
  const kept = last.current;
  if (query.status === "ready" || kept?.key !== key) return query;
  // The same object for as long as nothing changes, so results built from it stay memoised.
  if (query.status === "error" && !kept.shown.failed)
    last.current = { key, shown: { ...kept.shown, failed: true } };
  return (last.current as typeof kept).shown;
}

/**
 * Ask again, ever more rarely, for as long as there is a reason to: many pods never announce a
 * change made elsewhere. A new reason starts over. A hidden page asks nothing, and catches up as
 * soon as it is shown. The demo announces its own changes, so it is never asked.
 */
export function useBackoffPoll(
  reason: string | undefined,
  poll: () => void,
  after: (attempt: number) => number | undefined = replyPollDelay,
) {
  const { session } = useAgentWorkspace();
  const ask = useRef(poll);
  ask.current = poll;
  const wait = useRef(after);
  wait.current = after;
  const active = reason !== undefined && session.mode !== "demo";
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new reason starts over
  useEffect(() => {
    if (!active) return;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = () => {
      const delay = wait.current(attempt++);
      if (delay === undefined) return;
      timer = setTimeout(() => {
        ask.current();
        next();
      }, delay);
    };
    const shown = () => {
      clearTimeout(timer);
      if (document.visibilityState === "hidden") return;
      attempt = 0;
      ask.current();
      next();
    };
    if (document.visibilityState !== "hidden") next();
    document.addEventListener("visibilitychange", shown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", shown);
    };
  }, [active, reason]);
}
