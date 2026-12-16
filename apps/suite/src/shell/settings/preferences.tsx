// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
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
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  defaultPreferences,
  differsFromPod,
  isPodSyncedKey,
  LEGACY_RAIL_KEY,
  mergePreferences,
  POD_PREFERENCES_KEY,
  type PodPreferences,
  type Preferences,
  parsePreferences,
  podPreferences,
  podPreferencesSchema,
  preferencesKey,
  readPreferences,
} from "../lib/settings-preferences";
import { applyThemeColor } from "../lib/theme-color";
import { useAccounts } from "../session/accounts-provider";
import type { SuiteAccount } from "../session/types";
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
    if (isPodSyncedKey(key)) push.current?.(accountId, preferences);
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
 * choices. The SDK store queues writes made offline and replays them; it is disposed whenever the
 * account or its session changes.
 */
export function PodPreferencesSync({ account, ...props }: PodSyncProps) {
  const { fetchFor, status } = useAccounts();
  const [store, setStore] = useState<{ id: string; usePreferences: PreferencesHook }>();
  const latest = useRef({ account, fetchFor });
  latest.current = { account, fetchFor };
  const usable = account.kind === "solid" && status === "ready" && Boolean(fetchFor);
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the account's identity.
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
    void createPodClient({ storage: account.storageUrl, fetch, signal: controller.signal })
      .then(({ storage, features }) => {
        if (controller.signal.aborted) return;
        opened = createPreferences({
          storage,
          webId: account.webId,
          typeIndex: createTypeIndex({ storage, features, profile: account.webId, fetch }),
        });
        setStore({ id: account.id, usePreferences: opened });
      })
      .catch(() => {
        /* The pod can't be reached: this browser's copy stays in use. */
      });
    return () => {
      controller.abort();
      opened?.dispose();
      props.push.current = undefined;
      setStore(undefined);
    };
  }, [usable, account.id, account.webId, account.storageUrl]);
  return store?.id === account.id ? (
    <PodPreferencesBinding
      key={store.id}
      accountId={account.id}
      store={store.usePreferences}
      {...props}
    />
  ) : null;
}

function PodPreferencesBinding({
  accountId,
  store,
  local,
  apply,
  push,
}: Omit<PodSyncProps, "account"> & { accountId: string; store: PreferencesHook }) {
  const remote = store(POD_PREFERENCES_KEY, podPreferencesSchema, null);
  const { set } = remote;
  push.current = (id, preferences) => {
    if (id === accountId) set(podPreferences(preferences)).catch(() => {});
  };
  const json = remote.value === null ? null : JSON.stringify(remote.value);
  const seeded = useRef(false);
  const latest = useRef({ local, apply });
  latest.current = { local, apply };
  useEffect(() => {
    if (remote.loading || remote.error) return;
    if (json !== null) {
      latest.current.apply(accountId, JSON.parse(json) as PodPreferences);
      return;
    }
    // Nothing in the pod yet: this browser's choices become the account's first copy.
    if (seeded.current) return;
    seeded.current = true;
    set(podPreferences(latest.current.local)).catch(() => {});
  }, [accountId, json, remote.error, remote.loading, set]);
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
