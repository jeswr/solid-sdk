// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
"use client";

import { fetchRdf } from "@jeswr/fetch-rdf";
import { assertWithinPodScope } from "@jeswr/guarded-fetch";
import { toast } from "@jeswr/suite-ui";
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { demoPublicFetch } from "@/lib/demo-pod/constants";
import type { PodSession } from "@/lib/session/types";
import { groupDirectory } from "@/shell/groups/client";
import { BUTTON_ONLY_TOAST } from "@/shell/undo/toasts";
import { useHomeSession } from "../components/home-app";
import { httpUrl, inStorage, subjectOf } from "../lib/model/rdf";
import { readTypeIndexes } from "../lib/model/type-index";
import {
  type AgentRow,
  applyRevoke,
  type ClientMetadata,
  endsGroupSharing,
  isClientIdDocument,
  isProfileLine,
  LockoutError,
  loadPermissions,
  PartialRevokeError,
  type PermissionLine,
  type PermissionsSnapshot,
  PROFILE_STAYS_PUBLIC,
  ProfileNotKeptError,
  planRevoke,
  profileLines,
  RestoreConflictError,
  type RevokePlan,
  resolveClientName,
  splitGroupsFolder,
  UncheckedAccessError,
  UnsupportedAccessError,
} from "../lib/permissions";
import { leftOverPlaces, removeLeftOver } from "../lib/permissions/left-over";
import { changeLwsExpiry, isLwsGrantStorage, loadLwsPermissions } from "../lib/permissions/lws";
import type { RestoreDelta } from "../lib/permissions/revoke";
import { showsProfile } from "../lib/permissions/set-up";
import {
  accessLeft,
  agentName,
  cleanUpText,
  consequenceText,
  GROUPS_STAY_PUBLIC,
  GROUPS_STOPPED,
  keptLines,
  type LabelCaps,
  leftText,
  type PermissionsView,
  relativePath,
} from "../lib/permissions/view";
import { discoverCaps, useHomeCaps } from "./caps";
import { sessionOwnerOnly } from "./owner-only";
import { onStorageChange } from "./storage-changes";

interface RemovedLine {
  row: AgentRow;
  line: PermissionLine;
  token?: string;
  /** The removed rules were changed elsewhere, so this Undo can no longer apply. */
  stale?: boolean;
}
export interface PermissionsState {
  status: "loading" | "ready" | "error";
  rows: AgentRow[];
  failures: PermissionsSnapshot["failures"];
  truncated: boolean;
  /** Where the check stopped before the end, when `truncated`. */
  unchecked?: string[] | undefined;
  /** The access records folder isn't proven owner-only, so purposes and expiry aren't shown. */
  recordsUntrusted?: boolean;
  openToAll?: boolean;
  removed: Record<string, RemovedLine>;
  busy: boolean;
}
export const initialPermissionsState: PermissionsState = {
  status: "loading",
  rows: [],
  failures: [],
  truncated: false,
  removed: {},
  busy: false,
};
export type PermissionsAction =
  | { type: "reset" }
  | { type: "undo-start" }
  | { type: "settled" }
  | { type: "loaded"; snapshot: PermissionsSnapshot }
  | { type: "error" }
  | { type: "start"; row: AgentRow; line?: PermissionLine }
  | { type: "line-done"; key: string; token: string }
  | { type: "row-done"; keys: string[]; kept?: AgentRow[] }
  | { type: "write-error"; key?: string }
  | { type: "undo-done"; token: string }
  | { type: "undo-unavailable"; token: string }
  | { type: "named"; key: string; name: string }
  | { type: "collapse"; key: string };

export function permissionsReducer(
  state: PermissionsState,
  action: PermissionsAction,
): PermissionsState {
  switch (action.type) {
    case "undo-start":
      return { ...state, busy: true };
    case "settled":
      return { ...state, busy: false };
    case "reset":
      return initialPermissionsState;
    case "loaded": {
      const rows = action.snapshot.rows.map((row) => ({ ...row, lines: [...row.lines] }));
      const removed = { ...state.removed };
      for (const [key, entry] of Object.entries(removed)) {
        let row = rows.find((r) => r.key === entry.row.key);
        // A fresh active grant supersedes a completed removal, including regrants
        // by another client. Pending writes keep their optimistic switch state.
        if (entry.token && row?.lines.some((line) => line.key === key)) {
          delete removed[key];
          continue;
        }
        if (!row) {
          row = { ...entry.row, lines: [] };
          rows.push(row);
        }
        if (!row.lines.some((l) => l.key === entry.line.key)) row.lines.push(entry.line);
      }
      return {
        ...state,
        ...action.snapshot,
        unchecked: action.snapshot.unchecked,
        recordsUntrusted: action.snapshot.recordsUntrusted === true,
        openToAll: action.snapshot.openToAll === true,
        rows,
        removed,
        status: "ready",
      };
    }
    case "error":
      return { ...state, status: "error" };
    case "start":
      return {
        ...state,
        busy: true,
        removed: action.line
          ? { ...state.removed, [action.line.key]: { row: action.row, line: action.line } }
          : state.removed,
      };
    case "line-done": {
      const entry = state.removed[action.key];
      return {
        ...state,
        busy: false,
        removed: entry
          ? { ...state.removed, [action.key]: { ...entry, token: action.token } }
          : state.removed,
      };
    }
    case "row-done":
      return {
        ...state,
        busy: false,
        rows: state.rows.flatMap((r) =>
          action.keys.includes(r.key)
            ? (action.kept ?? []).filter((kept) => kept.key === r.key)
            : [r],
        ),
        removed: Object.fromEntries(
          Object.entries(state.removed).filter(([, e]) => !action.keys.includes(e.row.key)),
        ),
      };
    case "write-error":
      return {
        ...state,
        busy: false,
        removed: Object.fromEntries(
          Object.entries(state.removed).filter(([key]) => key !== action.key),
        ),
      };
    case "undo-done":
      return {
        ...state,
        busy: false,
        removed: Object.fromEntries(
          Object.entries(state.removed).filter(([, e]) => e.token !== action.token),
        ),
      };
    case "undo-unavailable":
      return {
        ...state,
        busy: false,
        removed: Object.fromEntries(
          Object.entries(state.removed).map(([key, e]) => [
            key,
            e.token === action.token ? { ...e, stale: true } : e,
          ]),
        ),
      };
    case "named":
      return {
        ...state,
        rows: state.rows.map((r) => (r.key === action.key ? { ...r, name: action.name } : r)),
      };
    case "collapse": {
      const keys = new Set(
        Object.entries(state.removed)
          .filter(([, e]) => e.row.key === action.key && e.token)
          .map(([key]) => key),
      );
      return {
        ...state,
        rows: state.rows
          .map((r) => ({ ...r, lines: r.lines.filter((l) => !keys.has(l.key)) }))
          .filter((r) => r.lines.length),
        removed: Object.fromEntries(
          Object.entries(state.removed).filter(([key]) => !keys.has(key)),
        ),
      };
    }
  }
}

// Public profile reads never use the pod's authenticated transport, except that the demo answers
// for its own fictional people. Cache failures too.
export function createPeopleNameResolver(session?: Pick<PodSession, "fetch" | "mode">) {
  const publicFetch: typeof globalThis.fetch =
    session?.mode === "demo"
      ? demoPublicFetch(session)
      : (input, init) => globalThis.fetch(input, init);
  const names = new Map<string, Promise<string | undefined>>();
  return (id: string): Promise<string | undefined> => {
    let pending = names.get(id);
    if (!pending) {
      pending = (async () => {
        if (!httpUrl(id)) return undefined;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        try {
          const plainFetch: typeof globalThis.fetch = (input, init) =>
            publicFetch(input, {
              ...init,
              credentials: "omit",
              redirect: "error",
              // The address comes from pod data: don't tell that server which app asked.
              referrerPolicy: "no-referrer",
            });
          const { dataset } = await fetchRdf(id.split("#")[0] as string, {
            fetch: plainFetch,
            signal: controller.signal,
          });
          const person = subjectOf(dataset, id);
          return ["http://xmlns.com/foaf/0.1/name", "http://www.w3.org/2006/vcard/ns#fn"]
            .flatMap((predicate) => person.texts(predicate))
            .find((name) => name.trim());
        } catch {
          return undefined;
        } finally {
          clearTimeout(timer);
        }
      })();
      names.set(id, pending);
    }
    return pending;
  };
}

interface SessionCache {
  identity: string;
  people: ReturnType<typeof createPeopleNameResolver>;
  snapshot?: PermissionsSnapshot;
  /** How often access was changed here, and how often it had been when the snapshot was read. */
  writes: number;
  readAfter: number;
  /**
   * Who had the whole pod checked. Later checks go as far, so that nothing found drops out. One that
   * the page started by itself does so only while the connection does not ask for little data.
   */
  whole?: "asked" | "automatic";
  /** The latest check went as far as this page can go. */
  thorough?: boolean;
  /** When a check of the whole pod last ended. */
  checkedAt?: number;
  clients: Record<string, ClientMetadata>;
  /** Resolved display names by agent key, applied to every later snapshot. */
  names: Record<string, string>;
  /** Undo plans outlive the page, so a toast's Undo still works after navigating away. */
  undos: Map<string, UndoEntry>;
  /** One access write at a time per session, including writes from an earlier mount. */
  writing?: object | undefined;
  /** The mounted page's refresh, run when a write started by an earlier mount settles. */
  settled: Set<() => void>;
  /** The mounted page's busy marker, run whenever any write takes the lock. */
  busy: Set<() => void>;
}
interface UndoEntry {
  plan: RevokePlan;
  /** Pod-relative item names by ACL document, to say which parts an Undo restored. */
  items: Record<string, string[]>;
}
/**
 * The snapshot, unless access was changed here since it was read: then it no longer says who has it.
 * While that change is saving, the page is marked as busy and may show it.
 */
const usable = (cache: SessionCache): PermissionsSnapshot | undefined =>
  cache.writing || cache.readAfter === cache.writes ? cache.snapshot : undefined;
const CHANGED_ELSEWHERE = "This access was changed elsewhere, so it can't be restored here";
const ANOTHER_WRITE = "Another change is saving. Try again in a moment.";
const CHANGED_ACCOUNT = "Your account changed. Check access again.";
function undoEntry(plan: RevokePlan, changes: RevokePlan, storage: string): UndoEntry {
  const items: Record<string, string[]> = {};
  for (const delta of plan.restore ?? []) {
    if (delta.copy) items[delta.source] = [relativePath(delta.copy.resource, storage)];
  }
  for (const change of changes.changes) {
    const path = relativePath(change.resource, storage);
    const names = items[change.source] ?? [];
    items[change.source] = [...new Set([...names, path === "/" ? "your pod" : path])];
  }
  return { plan, items };
}
function itemNames(entry: UndoEntry, sources: string[]): string {
  const names = [...new Set(sources.flatMap((source) => entry.items[source] ?? []))];
  return names.length
    ? names.join(", ")
    : `${sources.length} ${sources.length === 1 ? "item" : "items"}`;
}
/** Docs keeps its updates below the fourth folder level; Home's own check goes as deep. */
const CHECK = { maxDepth: 8 };
/** What "Check the rest" may use on a large pod (LWS counts resources, not requests). */
const THOROUGH = { maxDepth: 24, maxRequests: 20_000, maxResources: 5_000 };
/** A change waits this long after a check of the whole pod before it is checked again. */
const WHOLE_PAUSE_MS = 30_000;
const caches = new WeakMap<typeof globalThis.fetch, SessionCache>();
/** Whether the person or their connection asks for little data. */
export function savesData(): boolean {
  const { connection } = navigator as {
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  return !!connection?.saveData || !!connection?.effectiveType?.endsWith("2g");
}
export function readPermissionsView(): PermissionsView {
  try {
    return localStorage.getItem("suite.permissions.view") === "advanced" ? "advanced" : "overview";
  } catch {
    return "overview";
  }
}
export function writePermissionsView(view: PermissionsView): void {
  try {
    localStorage.setItem("suite.permissions.view", view);
  } catch {
    /* Best effort preference. */
  }
}
export function technicalDetailsEnabled(): boolean {
  try {
    return localStorage.getItem("suite.settings.advanced") === "1";
  } catch {
    return false;
  }
}

/** Optional binding fields, so test doubles and other mounts can leave them out. */
export interface PermissionsExtras {
  /** Label and gating flags (§6); absent flags keep the grant records' own labels. */
  caps?: LabelCaps;
  /** Writes a new expiry for one line; absent while no access API can change one. */
  changeDuration?: (line: PermissionLine, expiresAt: string | undefined) => Promise<void>;
  /** Takes off a row's access that was copied from folders which no longer give it. */
  cleanUp?: (row: AgentRow) => Promise<void>;
}

export function usePermissions() {
  const session = useHomeSession();
  const identity = `${session.webId}\u0000${session.storageUrl}`;
  let cache = caches.get(session.fetch);
  if (!cache || cache.identity !== identity) {
    cache = {
      identity,
      people: createPeopleNameResolver(session),
      writes: 0,
      readAfter: 0,
      clients: {},
      names: {},
      undos: new Map(),
      settled: new Set(),
      busy: new Set(),
    };
    caches.set(session.fetch, cache);
  }
  const sessionCache = cache;
  const [state, dispatch] = useReducer(permissionsReducer, initialPermissionsState, (initial) => {
    const snapshot = usable(sessionCache);
    return snapshot ? permissionsReducer(initial, { type: "loaded", snapshot }) : initial;
  });
  const [online, setOnline] = useState(true);
  const [checking, setChecking] = useState(false);
  const { grantExpiry, grantPurpose, storage: discovered, storageId } = useHomeCaps(session);
  // On LWS, grants are records the storage enforces, expiry included (sst-65b3).
  const lws =
    isLwsGrantStorage(discovered) && storageId !== undefined
      ? { storage: discovered, storageId }
      : undefined;
  const caps: LabelCaps = {
    ...(grantExpiry === undefined ? {} : { grantExpiry }),
    ...(grantPurpose === undefined ? {} : { grantPurpose }),
  };
  const capsRef = useRef(caps);
  capsRef.current = caps;
  const [clients, setClients] = useState(sessionCache.clients);
  const generation = useRef(0);
  /** Stops a check of the whole pod that a newer one, or leaving the page, has replaced. */
  const walk = useRef<AbortController>(undefined);
  const mounted = useRef(false);
  const stateOwner = useRef(sessionCache);
  const stateRef = useRef(state);
  const scopedState = stateOwner.current === sessionCache ? state : initialPermissionsState;
  stateRef.current = scopedState;

  /** The check of the whole pod that is under way, and whether something changed meanwhile. */
  const running = useRef<{ seq: number; changed: boolean }>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** After a change elsewhere. A long check goes on, and one more follows it, after a pause. */
  const refreshSoon = useRef((_ms: number) => {});
  const refresh = useCallback(async () => {
    if (sessionCache.writing || (!navigator.onLine && usable(sessionCache))) return;
    // Whatever was waiting to be checked is part of this.
    clearTimeout(timer.current);
    const seq = ++generation.current;
    const { writes } = sessionCache;
    walk.current?.abort();
    walk.current = new AbortController();
    const { signal } = walk.current;
    const whole =
      sessionCache.whole === "asked" || (sessionCache.whole === "automatic" && !savesData());
    sessionCache.thorough = whole;
    const limits = whole ? THOROUGH : CHECK;
    const run = { seq, changed: false };
    running.current = whole ? run : undefined;
    setChecking(true);
    const showEarlier = () => {
      const earlier = usable(sessionCache);
      if (!earlier) return false;
      dispatch({ type: "loaded", snapshot: earlier });
      return true;
    };
    try {
      // Existing discovery supplies registrations; the permissions model owns all aggregation.
      let locations: Awaited<ReturnType<typeof readTypeIndexes>>["locations"] = [];
      try {
        const profile = session.webId.split("#")[0] as string;
        if (!httpUrl(profile)) throw new TypeError("Expected an HTTP(S) profile URL");
        const scoped: typeof globalThis.fetch = (input, init) =>
          session.fetch(assertWithinPodScope(session.storageUrl, String(input)), {
            ...init,
            redirect: "error",
          });
        const plain: typeof globalThis.fetch = (input, init) =>
          globalThis.fetch(input, { ...init, credentials: "omit", redirect: "error" });
        const { dataset } = await fetchRdf(profile, {
          fetch: inStorage(profile, session.storageUrl) ? scoped : plain,
        });
        locations = (await readTypeIndexes(scoped, session.webId, dataset, session.storageUrl))
          .locations;
      } catch {
        /* The permissions walk reports inaccessible storage separately. */
      }
      const found = await discoverCaps(session);
      const snapshot =
        found && isLwsGrantStorage(found.storage)
          ? await loadLwsPermissions({
              storage: found.storage,
              storageId: found.storageId,
              webId: session.webId,
              typeIndex: locations,
              ...limits,
            })
          : await loadPermissions({
              fetch: session.fetch,
              storage: session.storageUrl,
              webId: session.webId,
              typeIndex: locations,
              ...limits,
              signal,
              // Purpose and expiry labels come from the records only when, as in History, the
              // records folder is proven to be the owner's alone (sst-6c73).
              recordsOwnerOnly: sessionOwnerOnly(session),
            });
      if (snapshot.rows.some((row) => row.kind === "group")) {
        try {
          const { groups } = await (await groupDirectory(session)).listing();
          snapshot.rows = snapshot.rows.map((row) => {
            const group = row.kind === "group" && groups.find((group) => group.id === row.id);
            return group ? { ...row, name: group.name, members: group.members } : row;
          });
        } catch {
          /* Symbolic group grants stay visible when membership cannot be read. */
        }
      }
      if (!mounted.current || seq !== generation.current) return;
      // The connection went during the check. What an earlier one found says more than the rest of
      // this one, and "nothing shared" would be a guess. The page checks again once it is back.
      if (!navigator.onLine && snapshot.failures.length) {
        if (showEarlier()) return;
        if (!snapshot.rows.length) {
          dispatch({ type: "error" });
          return;
        }
      }
      if (!snapshot.rows.length && snapshot.failures.some((f) => f.url === session.storageUrl)) {
        dispatch({ type: "error" });
        return;
      }
      const named = (rows: AgentRow[]): AgentRow[] =>
        rows.map((row) => {
          const name = sessionCache.names[row.key];
          return name ? { ...row, name } : row;
        });
      const current: PermissionsSnapshot = { ...snapshot, rows: named(snapshot.rows) };
      sessionCache.snapshot = current;
      sessionCache.readAfter = writes;
      dispatch({ type: "loaded", snapshot: current });
      // Paint fallback names immediately and apply each foreign name as it settles:
      // one slow profile or Client ID Document never holds back the others.
      const apply = (key: string, name: string | undefined) => {
        if (!name || sessionCache.names[key] === name) return;
        sessionCache.names[key] = name;
        const latest = sessionCache.snapshot ?? current;
        sessionCache.snapshot = { ...latest, rows: named(latest.rows) };
        if (mounted.current && stateOwner.current === sessionCache)
          dispatch({ type: "named", key, name });
      };
      for (const row of snapshot.rows) {
        if (row.kind === "app" && isClientIdDocument(row.id))
          void resolveClientName(row.id).then((metadata) => {
            sessionCache.clients[row.id] = metadata;
            if (mounted.current && stateOwner.current === sessionCache)
              setClients({ ...sessionCache.clients });
            apply(row.key, metadata.name);
          });
        else if (row.kind === "person")
          void sessionCache.people(row.id).then((name) => apply(row.key, name));
      }
    } catch {
      if (!mounted.current || seq !== generation.current) return;
      if (navigator.onLine || !showEarlier()) dispatch({ type: "error" });
    } finally {
      if (mounted.current && walk.current?.signal === signal) {
        setChecking(false);
        running.current = undefined;
        if (whole) sessionCache.checkedAt = Date.now();
        if (run.changed) refreshSoon.current(0);
      }
    }
  }, [session, sessionCache]);
  refreshSoon.current = (ms) => {
    const { whole, checkedAt = 0 } = sessionCache;
    const pause = whole ? checkedAt + WHOLE_PAUSE_MS - Date.now() : 0;
    clearTimeout(timer.current);
    timer.current = setTimeout(
      () => {
        if (running.current && running.current.seq === generation.current)
          running.current.changed = true;
        else void refresh();
      },
      Math.max(ms, pause),
    );
  };
  /** `automatic` when nobody asked for it. */
  const checkRest = useCallback(
    (automatic = false) => {
      if (!automatic) sessionCache.whole = "asked";
      else sessionCache.whole ??= "automatic";
      return refresh();
    },
    [refresh, sessionCache],
  );

  useEffect(() => {
    mounted.current = true;
    stateOwner.current = sessionCache;
    dispatch({ type: "reset" });
    const known = usable(sessionCache);
    if (known) dispatch({ type: "loaded", snapshot: known });
    // A write from an earlier mount may still be saving; it refreshes this page when done.
    if (sessionCache.writing) dispatch({ type: "undo-start" });
    const settled = () => {
      dispatch({ type: "settled" });
      void refresh();
    };
    sessionCache.settled.add(settled);
    // Another page's write (a toast's Undo, say) still shows this page as saving.
    const busy = () => dispatch({ type: "undo-start" });
    sessionCache.busy.add(busy);
    setClients({ ...sessionCache.clients });
    setOnline(navigator.onLine);
    void refresh();
    let lastFocus = Date.now();
    const unsubscribe = onStorageChange(session, () => refreshSoon.current(250));
    const focus = () => {
      if (!unsubscribe && Date.now() - lastFocus >= 60_000) {
        lastFocus = Date.now();
        refreshSoon.current(0);
      }
    };
    const connection = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine) void refresh();
    };
    window.addEventListener("focus", focus);
    window.addEventListener("online", connection);
    window.addEventListener("offline", connection);
    return () => {
      mounted.current = false;
      generation.current++;
      walk.current?.abort();
      sessionCache.settled.delete(settled);
      sessionCache.busy.delete(busy);
      clearTimeout(timer.current);
      unsubscribe?.();
      window.removeEventListener("focus", focus);
      window.removeEventListener("online", connection);
      window.removeEventListener("offline", connection);
    };
  }, [refresh, session, sessionCache]);

  /** Take the session's write lock and show whichever page is mounted as saving. */
  const acquire = useCallback(() => {
    const lock = {};
    sessionCache.writing = lock;
    sessionCache.writes++;
    for (const listener of sessionCache.busy) listener();
    return lock;
  }, [sessionCache]);

  /** Release the session's write lock; refresh this page, or the one mounted now. */
  const settle = useCallback(
    (lock: object, live: boolean) => {
      if (sessionCache.writing === lock) sessionCache.writing = undefined;
      if (live) void refresh();
      else for (const listener of sessionCache.settled) listener();
    },
    [refresh, sessionCache],
  );

  // A toast or a folder walk can outlive its page. Check again between reading
  // and writing, even for sessions that share a fetch function.
  const sameAccount = useCallback(
    () => stateOwner.current === sessionCache && caches.get(session.fetch) === sessionCache,
    [session.fetch, sessionCache],
  );
  const accountFetch = useCallback<typeof globalThis.fetch>(
    (input, init) => {
      if (!sameAccount()) throw new Error(CHANGED_ACCOUNT);
      return session.fetch(input, init);
    },
    [sameAccount, session],
  );

  /**
   * Restore a revoke. From a toast (`event` given), a click while another change saves
   * is announced and the toast, with its Undo, stays open.
   */
  const undo = useCallback(
    async (token: string, event?: { preventDefault(): void }): Promise<void> => {
      const entry = sessionCache.undos.get(token);
      if (!entry) return;
      const changed = () => {
        sessionCache.undos.delete(token);
        toast.error(CHANGED_ACCOUNT);
      };
      if (!sameAccount()) return changed();
      // A clean-up leaves no switch or row with a second Undo. Give the person
      // another chance to restore the same checked versions after a lost connection.
      const copies = entry.plan.restore?.some((delta) => delta.copy);
      const retryCopies = (message: string) =>
        toast.error(message, {
          className: BUTTON_ONLY_TOAST,
          action: { label: "Undo", onClick: (click) => void undo(token, click) },
        });
      if (!navigator.onLine) {
        if (copies) retryCopies("You're offline. Connect and try again.");
        else event?.preventDefault();
        return;
      }
      if (sessionCache.writing) {
        if (event) {
          event.preventDefault();
          toast.info(ANOTHER_WRITE);
        }
        return;
      }
      const lock = acquire();
      const seq = ++generation.current;
      dispatch({ type: "undo-start" });
      // The result is always announced, even after navigating away from the page.
      const live = () => mounted.current && seq === generation.current && sameAccount();
      try {
        await applyRevoke(entry.plan, {
          fetch: accountFetch,
          storage: session.storageUrl,
          webId: session.webId,
        });
        sessionCache.undos.delete(token);
        if (live()) dispatch({ type: "undo-done", token });
        toast.success("Access restored");
      } catch (error) {
        if (!sameAccount()) return changed();
        const partial = error instanceof PartialRevokeError ? error : undefined;
        const cause = partial ? partial.cause : error;
        const restored = [...new Set(partial?.undo.restore?.map((delta) => delta.source))];
        const unrestored = (entry.plan.restore ?? []).filter(
          (delta) => !restored.includes(delta.source),
        );
        // The refused document can't come back here; documents after it still can.
        const conflict =
          cause instanceof RestoreConflictError
            ? (cause.source ?? unrestored[0]?.source)
            : undefined;
        const remaining = unrestored.filter((delta) => delta.source !== conflict);
        if (restored.length || (conflict && remaining.length)) {
          if (remaining.length)
            sessionCache.undos.set(token, { ...entry, plan: { changes: [], restore: remaining } });
          else sessionCache.undos.delete(token);
          if (live())
            dispatch(conflict ? { type: "undo-unavailable", token } : { type: "write-error" });
          const message = [
            ...(restored.length ? [`Access restored for ${itemNames(entry, restored)}.`] : []),
            ...(cause instanceof UncheckedAccessError
              ? ["We couldn't check the last change. Refresh to see who has access."]
              : []),
            conflict
              ? `Access to ${itemNames(entry, [conflict])} was changed elsewhere, so it can't be restored here`
              : remaining.length &&
                `Couldn't restore access to ${itemNames(
                  entry,
                  remaining.map((delta) => delta.source),
                )}. Refresh and try again.`,
          ]
            .filter(Boolean)
            .join(" ");
          // Stays until dismissed: once the line goes stale this is the only way back.
          if (remaining.length)
            toast.error(message, {
              duration: Number.POSITIVE_INFINITY,
              ...(remaining.some((delta) => delta.copy) && { className: BUTTON_ONLY_TOAST }),
              action: {
                label: "Undo remaining",
                onClick: (click) => void undo(token, click),
              },
            });
          else toast.error(message);
        } else if (cause instanceof RestoreConflictError) {
          sessionCache.undos.delete(token);
          if (live()) dispatch({ type: "undo-unavailable", token });
          toast.error(CHANGED_ELSEWHERE);
        } else {
          if (live()) dispatch({ type: "write-error" });
          if (copies) retryCopies("Couldn't restore access. Try again.");
          else toast.error("Couldn't restore access. Refresh and try again.");
        }
      } finally {
        settle(lock, live());
      }
    },
    [accountFetch, acquire, sameAccount, session, sessionCache, settle],
  );

  const revoke = useCallback(
    async (target: AgentRow | PermissionLine | "makePrivate", protectSignIn = false) => {
      if (sessionCache.writing || !navigator.onLine) return;
      const current = stateRef.current;
      const line = typeof target !== "string" && "resources" in target ? target : undefined;
      const rows =
        target === "makePrivate"
          ? current.rows.filter((r) => r.kind === "public" || r.kind === "authenticated")
          : line
            ? current.rows.filter((r) => r.lines.some((l) => l.key === line.key))
            : [target as AgentRow];
      const row = rows[0];
      if (!row) return;
      const name = agentName(row);
      const activeRows = rows.map((r) => ({
        ...r,
        lines: r.lines.filter((l) => !current.removed[l.key]),
      }));
      if (line && current.removed[line.key]) return;
      // Group sharing needs these, so no single switch or "Make private" takes them away.
      const splits = rows.map((r) => splitGroupsFolder(r, session.storageUrl));
      const own = line && splits.flatMap(({ row }) => row.lines).find((l) => l.key === line.key);
      if (line && !own) return;
      const kept =
        target === "makePrivate"
          ? splits.flatMap(({ row, groups }) => {
              const lines = [...profileLines(row, session.webId), ...groups];
              return lines.length ? [{ ...row, lines }] : [];
            })
          : [];
      const keepsGroups = target === "makePrivate" && splits.some(({ groups }) => groups.length);
      // Signing in needs the profile: only its own line, switched off by itself, closes it.
      const keepsProfile = line
        ? !isProfileLine(line, session.webId) &&
          rows.some(
            (r) => r.kind === "public" && showsProfile({ ...r, lines: [line] }, session.webId),
          )
        : rows.some((r) => r.kind === "public" && showsProfile(r, session.webId));
      const lock = acquire();
      const seq = ++generation.current;
      // The plan and its toast outlive the page; only this page's state needs it live.
      const live = () => mounted.current && seq === generation.current && sameAccount();
      dispatch({ type: "start", row, ...(line ? { line } : {}) });
      let plan: RevokePlan = { changes: [] };
      try {
        plan = own
          ? planRevoke(own, "line", session.storageUrl, session.webId)
          : target === "makePrivate"
            ? planRevoke(
                {
                  rows: activeRows,
                  failures: current.failures,
                  truncated: current.truncated,
                  summary: { people: 0, apps: 0, publicItems: 0 },
                },
                "make-private",
                session.storageUrl,
                session.webId,
              )
            : planRevoke(activeRows[0] as AgentRow, "all", session.storageUrl, session.webId);
        const result = await applyRevoke(plan, {
          fetch: accountFetch,
          storage: session.storageUrl,
          webId: session.webId,
          ...(session.mode !== "demo" && { protectSignIn }),
        });
        if (!sameAccount()) throw new Error(CHANGED_ACCOUNT);
        const token = crypto.randomUUID();
        sessionCache.undos.set(token, undoEntry(result.undo, plan, session.storageUrl));
        if (live()) {
          if (line) dispatch({ type: "line-done", key: line.key, token });
          else dispatch({ type: "row-done", keys: rows.map((r) => r.key), kept });
        }
        // What this did not cover: a toast must not say access ended when it has not.
        const left = accessLeft(row, current, line);
        const stops =
          target === "makePrivate" &&
          activeRows.some((active) => endsGroupSharing(active, session.storageUrl));
        const rest = [
          keepsProfile ? PROFILE_STAYS_PUBLIC : "",
          keepsGroups ? GROUPS_STAY_PUBLIC : "",
          stops ? GROUPS_STOPPED : "",
          leftText(name, left),
        ]
          .filter(Boolean)
          .join(" ");
        toast.success(
          line
            ? consequenceText(
                line,
                name,
                session.storageUrl,
                capsRef.current,
                keptLines(row, line, current.removed),
              )
            : target === "makePrivate"
              ? left.incomplete
                ? "The public and signed-in access found was removed"
                : keepsProfile || keepsGroups
                  ? "Other public and signed-in access removed"
                  : "Public and signed-in access removed"
              : rest
                ? `The access given to ${name} was removed`
                : `${name} no longer has access`,
          {
            duration: rest ? 20000 : 8000,
            ...(rest ? { description: rest } : {}),
            action: { label: "Undo", onClick: (click) => void undo(token, click) },
          },
        );
      } catch (error) {
        if (!sameAccount()) {
          toast.error(CHANGED_ACCOUNT);
          return;
        }
        if (live()) dispatch({ type: "write-error", ...(line ? { key: line.key } : {}) });
        const message =
          error instanceof UnsupportedAccessError
            ? "This storage doesn't support changing access here yet"
            : error instanceof LockoutError
              ? "This change would remove your own access"
              : error instanceof ProfileNotKeptError
                ? error.message
                : error instanceof PartialRevokeError && error.cause instanceof UncheckedAccessError
                  ? `Changed access for ${name}, but couldn't check the result`
                  : `Couldn't change access for ${name}`;
        if (error instanceof PartialRevokeError) {
          const token = crypto.randomUUID();
          sessionCache.undos.set(token, undoEntry(error.undo, plan, session.storageUrl));
          toast.error(message, {
            duration: Infinity,
            // It stays until it is answered, and Ctrl+Z on another page must not give access back.
            className: BUTTON_ONLY_TOAST,
            description: "Some changes were saved. Undo them or refresh before trying again.",
            action: { label: "Undo", onClick: (click) => void undo(token, click) },
          });
        } else toast.error(message, { duration: Infinity });
      } finally {
        settle(lock, live());
      }
    },
    [accountFetch, acquire, sameAccount, session, sessionCache, settle, undo],
  );

  /** Remove what is left over from folders that no longer give this row access. */
  const cleanUp = useCallback(
    async (row: AgentRow) => {
      if (sessionCache.writing || !navigator.onLine) return;
      const places = leftOverPlaces(
        row.lines.filter((line) => !stateRef.current.removed[line.key]),
      );
      if (!places.size) return;
      const lock = acquire();
      try {
        const restore: RestoreDelta[] = [];
        const result = await removeLeftOver(
          row,
          places,
          { fetch: accountFetch, storageUrl: session.storageUrl, webId: session.webId },
          undefined,
          (delta) => restore.push(delta),
        );
        if (!sameAccount()) {
          toast.error(CHANGED_ACCOUNT);
          return;
        }
        const text = cleanUpText(row, result, session.storageUrl);
        const notify = result.failed.length ? toast.error : toast.success;
        const duration = result.failed.length ? Infinity : 8000;
        if (!restore.length) notify(text, { duration });
        else {
          const token = crypto.randomUUID();
          const plan = { changes: [], restore };
          sessionCache.undos.set(token, undoEntry(plan, plan, session.storageUrl));
          notify(text, {
            duration,
            className: BUTTON_ONLY_TOAST,
            action: { label: "Undo", onClick: (click) => void undo(token, click) },
          });
        }
      } finally {
        const live = mounted.current && sameAccount();
        if (live) dispatch({ type: "settled" });
        settle(lock, live);
      }
    },
    [accountFetch, acquire, sameAccount, session, sessionCache, settle, undo],
  );

  /** A new end date for one line's LWS grants; refuses while another change saves. */
  const lwsStorage = lws?.storage;
  const changeDuration = useCallback(
    async (line: PermissionLine, expiresAt: string | undefined) => {
      if (!lwsStorage || storageId === undefined) throw new UnsupportedAccessError();
      if (sessionCache.writing) throw new Error(ANOTHER_WRITE);
      const lock = acquire();
      try {
        await changeLwsExpiry(line, expiresAt, { storage: lwsStorage, storageId });
      } finally {
        if (mounted.current) dispatch({ type: "settled" });
        settle(lock, mounted.current);
      }
    },
    [acquire, lwsStorage, sessionCache, settle, storageId],
  );

  return {
    ...scopedState,
    online,
    clients: stateOwner.current === sessionCache ? clients : {},
    refresh,
    checking,
    thorough: !!sessionCache.thorough,
    checkRest,
    revoke,
    undo,
    collapse: (key: string) => dispatch({ type: "collapse", key }),
    // Only LWS grants carry an expiry the storage enforces; on WAC and ACP the control explains
    // that expiring access isn't available.
    ...({ caps, cleanUp, ...(lws ? { changeDuration } : {}) } as PermissionsExtras),
  };
}
export type PermissionsBinding = ReturnType<typeof usePermissions>;
