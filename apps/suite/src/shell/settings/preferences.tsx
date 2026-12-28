// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";

import { createTypeIndex } from "@jeswr/pod-type-index";
import { createPodClient } from "@jeswr/storage-client";
import { useT } from "@jeswr/suite-i18n/react";
import { createPreferences, type PreferencesHook } from "@jeswr/suite-sdk/preferences";
import { Toaster } from "@jeswr/suite-ui";
import { usePathname } from "next/navigation";
import { useTheme } from "next-themes";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  acknowledgeKeys,
  customisedKeys,
  defaultPreferences,
  differsFromPod,
  isPodSyncedKey,
  LEGACY_RAIL_KEY,
  mergePreferences,
  POD_PREFERENCES_KEY,
  type PodPreferences,
  type PodSyncedKey,
  type PodSyncState,
  type Preferences,
  parsePodSyncState,
  parsePreferences,
  podPreferences,
  podPreferencesSchema,
  podSyncKey,
  preferencesKey,
  readPreferences,
  reconcilePod,
} from "../lib/settings-preferences";
import { applyThemeColor } from "../lib/theme-color";
import { useAccounts } from "../session/accounts-provider";
import type { SuiteAccount } from "../session/types";
import { onReturn, openWithin, reopenDelay } from "../sync/opening";
import "./settings.css";

type SaveStatus = "" | "Saved" | "Changes are saved for this visit only";
interface Binding {
  preferences: Preferences;
  update: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void;
  status: SaveStatus;
  ready: boolean;
}
const Context = createContext<Binding | null>(null);

function read(accountId: string): Preferences {
  try {
    return parsePreferences(localStorage.getItem(preferencesKey(accountId)));
  } catch {
    return parsePreferences(null);
  }
}

/**
 * Load an account's preferences, moving the device-wide rail pins (`suite.rail.v1`) into the
 * first account that loads without its own. The legacy key is removed only after the account's
 * copy is saved, so a failed write retries on the next load instead of losing the pins.
 */
export function loadPreferences(accountId: string): Preferences {
  try {
    const key = preferencesKey(accountId);
    const { preferences, migrated } = readPreferences(
      localStorage.getItem(key),
      accountId ? localStorage.getItem(LEGACY_RAIL_KEY) : null,
    );
    if (migrated) {
      try {
        localStorage.setItem(key, JSON.stringify(preferences));
        localStorage.removeItem(LEGACY_RAIL_KEY);
      } catch {
        /* Storage is read-only this visit; the migration retries on the next load. */
      }
    }
    return preferences;
  } catch {
    return parsePreferences(null);
  }
}

/** Sync records browser storage refused, kept for this visit. */
const unstored = new Map<string, PodSyncState>();
function readSyncState(accountId: string): PodSyncState {
  const held = unstored.get(accountId);
  if (held) return held;
  try {
    return parsePodSyncState(localStorage.getItem(podSyncKey(accountId)));
  } catch {
    return parsePodSyncState(null);
  }
}
function writeSyncState(accountId: string, state: PodSyncState): void {
  try {
    localStorage.setItem(podSyncKey(accountId), JSON.stringify(state));
    unstored.delete(accountId);
  } catch {
    // Blocked storage: the edit is still pushed once the pod store opens this visit.
    unstored.set(accountId, state);
  }
}
/** Remember an account-wide edit until the pod store has it (review B M1). */
function markDirty(accountId: string, key: PodSyncedKey): void {
  const state = readSyncState(accountId);
  if (!state.dirty.includes(key))
    writeSyncState(accountId, { ...state, dirty: [...state.dirty, key] });
}

/** A tagged snapshot prevents a previous account's settings painting during a switch. */
export function PreferencesProvider({ children }: { children: ReactNode }) {
  const { active } = useAccounts();
  const accountId = active?.id ?? "";
  const push = useRef<PodPush | undefined>(undefined);
  const [snapshot, setSnapshot] = useState({
    accountId: "",
    preferences: defaultPreferences,
    ready: false,
    status: "" as SaveStatus,
  });
  const latest = useRef(snapshot);
  useLayoutEffect(() => {
    const load = () => {
      const next = {
        accountId,
        preferences: loadPreferences(accountId),
        ready: Boolean(accountId),
        status: "" as SaveStatus,
      };
      latest.current = next;
      setSnapshot(next);
    };
    load();
    const storage = (event: StorageEvent) => {
      if (event.key === preferencesKey(accountId) || event.key === null) load();
    };
    addEventListener("storage", storage);
    return () => removeEventListener("storage", storage);
  }, [accountId]);
  const current = snapshot.accountId === accountId ? snapshot.preferences : defaultPreferences;
  const update: Binding["update"] = (key, value) => {
    if (!accountId) return;
    const previous =
      latest.current.accountId === accountId ? latest.current.preferences : read(accountId);
    const preferences = mergePreferences(previous, { [key]: value });
    let status: SaveStatus = "Saved";
    try {
      localStorage.setItem(preferencesKey(accountId), JSON.stringify(preferences));
    } catch {
      status = "Changes are saved for this visit only";
    }
    const next = { accountId, preferences, ready: true, status };
    latest.current = next;
    setSnapshot(next);
    if (!isPodSyncedKey(key)) return;
    // Recorded first: until the pod store holds it, the pod's older copy must not revert it.
    markDirty(accountId, key);
    push.current?.(accountId, preferences);
  };
  /** The pod's copy wins when it loads or another tab changes it; this is not a person's edit. */
  const applyRemote = (id: string, remote: PodPreferences) => {
    if (id !== accountId) return;
    const previous =
      latest.current.accountId === accountId ? latest.current.preferences : read(accountId);
    if (!differsFromPod(previous, remote)) return;
    const preferences = mergePreferences(previous, remote);
    try {
      localStorage.setItem(preferencesKey(accountId), JSON.stringify(preferences));
    } catch {
      /* The pod copy still applies for this visit. */
    }
    const next = { accountId, preferences, ready: true, status: latest.current.status };
    latest.current = next;
    setSnapshot(next);
  };
  return (
    <Context.Provider
      value={{
        preferences: current,
        update,
        status: snapshot.accountId === accountId ? snapshot.status : "",
        ready: snapshot.accountId === accountId && snapshot.ready,
      }}
    >
      {active && (
        <PodPreferencesSync
          key={active.id}
          account={active}
          local={latest.current.accountId === accountId ? latest.current.preferences : current}
          apply={applyRemote}
          push={push}
        />
      )}
      {children}
    </Context.Provider>
  );
}

type PodPush = (accountId: string, preferences: Preferences) => void;
interface PodSyncProps {
  account: SuiteAccount;
  local: Preferences;
  apply: (accountId: string, remote: PodPreferences) => void;
  push: { current: PodPush | undefined };
}

/**
 * Keep a Solid account's account-wide preferences in its pod (sst-85f3). Browser storage stays the
 * fallback: it paints first, holds every choice while the pod is unreachable, and keeps device
 * choices. Edits made before the store opens are remembered per key and pushed once it does
 * (review B M1). Opening the store has a deadline and is retried after a growing delay, when the
 * window regains focus or the browser comes back online, and whenever the session changes (a
 * re-sign-in binds a new fetch). The SDK store queues writes made offline and
 * replays them; it is disposed whenever the account or its session changes.
 */
export function PodPreferencesSync({ account, ...props }: PodSyncProps) {
  const { fetchFor, status, sessionVersion } = useAccounts();
  const [store, setStore] = useState<{
    id: string;
    generation: number;
    usePreferences: PreferencesHook;
  }>();
  const [attempt, setAttempt] = useState(0);
  const retry = useRef(false);
  const failures = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef({ account, fetchFor });
  latest.current = { account, fetchFor };
  const usable = account.kind === "solid" && status === "ready" && Boolean(fetchFor);
  /** Reopen a store that never opened, could not confirm the pod's copy, or refused an edit. */
  const reopen = useCallback(() => {
    if (!retry.current) return;
    retry.current = false;
    setAttempt((value) => value + 1);
  }, []);
  const failed = () => {
    retry.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(reopen, reopenDelay(++failures.current));
  };
  useEffect(() => {
    const stop = onReturn(reopen);
    return () => {
      stop();
      clearTimeout(timer.current);
    };
  }, [reopen]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the account's identity, its session and each retry.
  useEffect(() => {
    const { account, fetchFor } = latest.current;
    if (!usable || !fetchFor) return;
    const controller = new AbortController();
    let opened: PreferencesHook | undefined;
    let fetch: typeof globalThis.fetch;
    try {
      fetch = fetchFor(account);
    } catch {
      return;
    }
    retry.current = false;
    clearTimeout(timer.current);
    void openWithin(
      (signal) => createPodClient({ storage: account.storageUrl, fetch, signal }),
      controller.signal,
    )
      .then(({ storage, features }) => {
        if (controller.signal.aborted) return;
        opened = createPreferences({
          storage,
          webId: account.webId,
          typeIndex: createTypeIndex({ storage, features, profile: account.webId, fetch }),
        });
        setStore({ id: account.id, generation: attempt, usePreferences: opened });
      })
      .catch(() => {
        // The pod can't be reached: this browser's copy stays in use until the next retry.
        if (!controller.signal.aborted) failed();
      });
    return () => {
      controller.abort();
      opened?.dispose();
      props.push.current = undefined;
      setStore(undefined);
    };
  }, [usable, account.id, account.webId, account.storageUrl, sessionVersion, attempt]);
  return store?.id === account.id ? (
    <PodPreferencesBinding
      key={`${store.id}\n${store.generation}`}
      accountId={account.id}
      store={store.usePreferences}
      unconfirmed={(offline) => {
        // An offline read that the browser has since recovered from is retried at once.
        if (offline && navigator.onLine) setAttempt((value) => value + 1);
        else failed();
      }}
      confirmed={() => {
        failures.current = 0;
      }}
      {...props}
    />
  ) : null;
}

/**
 * Reconcile once with the pod copy, then follow it. The first contact a browser has with an
 * existing copy merges: choices customised here stay, the pod's fill the rest, and the merge is
 * pushed (review B M2). Later contacts keep only the edits the pod store has not yet been given
 * (M1). An empty pod is seeded only after a read that reached it: an offline load, or an error,
 * is never taken for "nothing saved yet". Edits are pushed only after reconciling, so a store
 * that has not seen the pod never overwrites it with this browser's defaults.
 */
function PodPreferencesBinding({
  accountId,
  store,
  local,
  apply,
  push,
  unconfirmed,
  confirmed,
}: Omit<PodSyncProps, "account"> & {
  accountId: string;
  store: PreferencesHook;
  /** The pod's copy could not be confirmed (`offline`: the read never reached the pod). */
  unconfirmed: (offline: boolean) => void;
  /** The pod answered, and nothing waits to be sent to it. */
  confirmed: () => void;
}) {
  const remote = store(POD_PREFERENCES_KEY, podPreferencesSchema, null);
  const { set } = remote;
  const json = remote.value === null ? null : JSON.stringify(remote.value);
  const reconciled = useRef(false);
  // A read made while offline returns no value without reaching the pod.
  const offline = useRef(!navigator.onLine);
  const latest = useRef({ local, apply, unconfirmed, confirmed });
  latest.current = { local, apply, unconfirmed, confirmed };
  useEffect(() => {
    const away = () => {
      offline.current = true;
    };
    addEventListener("offline", away);
    return () => removeEventListener("offline", away);
  }, []);
  useEffect(() => {
    const { local, apply } = latest.current;
    if (remote.loading) return;
    if (remote.error) {
      // Also after reconciling: the store holds a value the pod refused, and sends it when reopened.
      latest.current.unconfirmed(false);
      return;
    }
    if (!remote.pending) latest.current.confirmed();
    if (reconciled.current) {
      if (json === null) return;
      // An edit the pod has not taken yet stays: this copy may be an earlier one of quick
      // changes coming back, or another device's.
      const { dirty } = readSyncState(accountId);
      apply(accountId, reconcilePod(local, JSON.parse(json) as PodPreferences, dirty).incoming);
      return;
    }
    const send = (preferences: Preferences) => {
      const sent = podPreferences(preferences);
      set(sent)
        .then(() => {
          const state = readSyncState(accountId);
          writeSyncState(accountId, {
            adopted: true,
            dirty: acknowledgeKeys(state.dirty, read(accountId), sent),
          });
        })
        // The edit stays marked unsent, so the next store to open sends it.
        .catch(() => {});
    };
    const state = readSyncState(accountId);
    if (json === null) {
      // Not found, or not read at all: only an online read may seed the pod.
      if (offline.current) {
        latest.current.unconfirmed(true);
        return;
      }
      reconciled.current = true;
      send(local);
    } else {
      const keep = state.adopted
        ? state.dirty
        : [...new Set([...state.dirty, ...customisedKeys(local)])];
      const { incoming, push: needed } = reconcilePod(
        local,
        JSON.parse(json) as PodPreferences,
        keep,
      );
      reconciled.current = true;
      apply(accountId, incoming);
      if (needed) send(mergePreferences(local, incoming));
      else writeSyncState(accountId, { adopted: true, dirty: [] });
    }
    push.current = (id, preferences) => {
      if (id === accountId) send(preferences);
    };
  }, [accountId, json, push, remote.error, remote.loading, remote.pending, set]);
  return null;
}

export function usePreferences<K extends keyof Preferences>(key: K) {
  const context = useContext(Context);
  if (!context) throw new Error("usePreferences requires PreferencesProvider");
  return {
    value: context.preferences[key],
    update: (value: Preferences[K]) => context.update(key, value),
    status: context.status,
  };
}

/** Optional binding for notification fixtures mounted outside the settings provider. */
export function useOptionalPreferences() {
  return useContext(Context);
}

export function useWeekStart() {
  const context = useOptionalPreferences();
  return context?.ready ? context.preferences.weekStart : null;
}

export function useAllPreferences() {
  const context = useContext(Context);
  if (!context) throw new Error("useAllPreferences requires PreferencesProvider");
  return context;
}

export function AutosaveStatus() {
  const t = useT();
  const { status } = useAllPreferences();
  return (
    <p className="settings-save-status" role="status">
      {status === "Saved" ? t("settings.saved") : status ? t("settings.visitOnly") : ""}
    </p>
  );
}

/** Apply per-account appearance before paint once the account's preferences are loaded. */
export function AppearanceEffect() {
  const pathname = usePathname();
  const { preferences, ready } = useAllPreferences();
  const { setTheme, theme } = useTheme();
  useLayoutEffect(() => {
    const html = document.documentElement;
    html.dataset.density = preferences.density;
    html.dataset.fontScale = preferences.fontScale;
    html.dataset.motion = preferences.motion;
    html.dataset.appColours = String(preferences.appColours);
  }, [preferences.density, preferences.fontScale, preferences.motion, preferences.appColours]);
  useLayoutEffect(() => {
    if (ready) setTheme(preferences.theme);
  }, [preferences.theme, ready, setTheme]);
  // The browser chrome follows the in-app theme. A navigation can re-create the metas, so
  // the route is a dependency as well.
  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname re-applies after navigation
  useLayoutEffect(() => {
    applyThemeColor(document, theme);
  }, [theme, pathname]);
  // The last-resort region: it renders only on routes where nothing else mounts a Toaster,
  // so a toast never shows twice (sst-46o4), and it keeps toasts across app hand-overs.
  return <Toaster fallback="shell" />;
}
