// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.5
"use client";

import { useT } from "@jeswr/suite-i18n/react";
import { Toaster } from "@jeswr/suite-ui";
import { usePathname } from "next/navigation";
import { useTheme } from "next-themes";
import {
  createContext,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  defaultPreferences,
  LEGACY_RAIL_KEY,
  mergePreferences,
  type Preferences,
  parsePreferences,
  preferencesKey,
  readPreferences,
} from "../lib/settings-preferences";
import { applyThemeColor } from "../lib/theme-color";
import { useAccounts } from "../session/accounts-provider";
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
      {children}
    </Context.Provider>
  );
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
const OWN_TOASTER = [
  "/drive",
  "/dev",
  "/docs",
  "/tasks",
  "/notes",
  "/contacts",
  "/money",
  "/music",
  "/photos",
  "/health",
  "/mail",
  "/chat",
  "/home",
  "/permissions",
  "/connect",
];

/** True where the page mounts its own toast region, so the shell must not add a second. */
export function ownsToaster(pathname: string): boolean {
  return OWN_TOASTER.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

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
  // These apps and the dev fixtures mount their own toast region; a second one would
  // render every toast twice.
  return ownsToaster(pathname) ? null : <Toaster />;
}
