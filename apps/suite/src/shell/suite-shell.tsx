// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import {
  AppRail,
  type AppSlug,
  BottomTabBar,
  type RailPreferences,
  type RailPreferencesBinding,
  RailPreferencesProvider,
} from "@jeswr/suite-ui";
import {
  defaultShellPreferences,
  parseShellPreferences,
  ShellFrame,
  type ShellFrameProps,
  type ShellPreferences,
} from "@jeswr/suite-ui/shell";
import { OfflinePill } from "@jeswr/suite-ui/sync";
import { useRouter } from "next/navigation";
import { type ReactNode, Suspense, useEffect, useRef, useState } from "react";
import { useRoutePathname } from "@/lib/route-params";
import { WalkthroughDock } from "@/welcome/walkthrough";
import { AccountMenu } from "./account/account-menu";
import { useSuiteEnvironment } from "./environment";
import { setDocumentTitle } from "./lib/document-title";
import { parseRailPreferences } from "./lib/preferences";
import { withCreateActions } from "./lib/registry";
import type { SearchSource } from "./lib/search-results";
import { defaultPreferences } from "./lib/settings-preferences";
import { NotificationsBell } from "./notifications/notifications-bell";
import { appRegistry, visibleApps } from "./registry";
import { GlobalSearch } from "./search/global-search";
import { useShellSearchSource } from "./search/search-context";
import { useAccounts } from "./session/accounts-provider";
import { SessionGuard } from "./session/session-guard";
import { useOptionalPreferences } from "./settings/preferences";
import { GlobalShortcuts } from "./shortcuts/global-shortcuts";
import { ShortcutsProvider, useShortcutSettings } from "./shortcuts/provider";
import { useRecentTitle } from "./sync/offline-provider";
import { useSyncSnapshot } from "./sync/online";
import { ShellSyncSheet } from "./sync/shell-sync-sheet";
import { UndoShortcuts } from "./undo/shortcuts";

export interface SuiteShellProps {
  app: AppSlug;
  pageTitle: string;
  sidebar?: ShellFrameProps["sidebar"];
  context?: ReactNode;
  actions?: ReactNode;
  details?: ShellFrameProps["details"];
  /** App-specific search UI and routing, when supplied by an existing app. */
  search?: ReactNode;
  /** Overrides the account's shared search source (ShellSearchProvider) for this page. */
  searchSource?: SearchSource;
  children: ReactNode;
}

function saveShellPreferences(value: ShellPreferences) {
  try {
    localStorage.setItem("suite.shell.v1", JSON.stringify(value));
  } catch {
    /* Memory-only preferences. */
  }
}

/**
 * Rail pins live in the active account's preferences (`usePreferences("rail")`, 02 §3), so they
 * follow the account rather than the device. Outside the provider (isolated previews) the pins are
 * kept for the visit only.
 */
function useRailBinding(): RailPreferencesBinding {
  const preferences = useOptionalPreferences();
  const [memory, setMemory] = useState<RailPreferences>(defaultPreferences.rail);
  if (!preferences)
    return {
      value: memory,
      update: (value) => setMemory(parseRailPreferences(value)),
      status: "ready",
      retry: () => {},
    };
  return {
    value: preferences.preferences.rail,
    update: (value) => preferences.update("rail", parseRailPreferences(value)),
    status: preferences.ready ? "ready" : "loading",
    retry: () => {},
  };
}

function Frame({
  app: slug,
  pageTitle,
  sidebar,
  context,
  actions,
  details,
  search,
  searchSource,
  children,
}: SuiteShellProps) {
  const t = useT();
  // The registry compares slash-free routes; the native export adds a trailing slash.
  const pathname = useRoutePathname();
  const router = useRouter();
  const shellSource = useShellSearchSource();
  const sync = useSyncSnapshot();
  const [syncOpen, setSyncOpen] = useState(false);
  const { active } = useAccounts();
  const { characterKeys } = useShortcutSettings();
  const env = useSuiteEnvironment();
  const app = appRegistry
    .map((item) => ({ ...item, name: t(`apps.${item.slug}`) }))
    .find((item) => item.slug === slug);
  const title = app
    ? `${pageTitle === app.name ? app.name : `${pageTitle} · ${app.name}`} · Solid Suite`
    : undefined;
  useEffect(() => {
    if (title) setDocumentTitle(title);
  }, [title]);
  useRecentTitle(title);
  const [preferences, setPreferences] = useState<ShellPreferences>(defaultShellPreferences);
  const previousPathname = useRef(pathname);
  useEffect(() => {
    if (previousPathname.current === pathname) return;
    previousPathname.current = pathname;
    if (!preferences.sidebarOpen || window.matchMedia("(min-width: 1024px)").matches) return;
    // Save the close like the sheet's own close does, so a reload doesn't reopen the drawer.
    const closed = { ...preferences, sidebarOpen: false };
    setPreferences(closed);
    saveShellPreferences(closed);
  }, [pathname, preferences]);
  const railBinding = useRailBinding();
  useEffect(() => {
    try {
      setPreferences(
        parseShellPreferences(JSON.parse(localStorage.getItem("suite.shell.v1") ?? "null")),
      );
    } catch {
      /* Defaults. */
    }
  }, []);
  if (!app) return null;
  const updateShell = (value: ShellPreferences) => {
    setPreferences(value);
    saveShellPreferences(value);
  };
  const account = active && <AccountMenu />;
  const apps = withCreateActions(
    visibleApps(env.NEXT_PUBLIC_SHOW_BACKLOG_APPS).map((item) => ({
      ...item,
      name: t(`apps.${item.slug}`),
    })),
    (href) => router.push(href),
  );
  return (
    <RailPreferencesProvider value={railBinding}>
      <ShellFrame
        skipLink={false}
        characterShortcuts={characterKeys}
        pageTitle={pageTitle}
        preferences={preferences}
        onPreferencesChange={updateShell}
        rail={
          <AppRail
            currentApp={slug}
            apps={apps}
            showBacklog={env.NEXT_PUBLIC_SHOW_BACKLOG_APPS}
            account={account}
            notifications={<NotificationsBell onOpenSync={() => setSyncOpen(true)} />}
          />
        }
        tabBar={
          <BottomTabBar
            currentApp={slug}
            apps={apps}
            showBacklog={env.NEXT_PUBLIC_SHOW_BACKLOG_APPS}
          />
        }
        sidebar={
          sidebar === undefined
            ? {
                label: t("shell.sections", { name: app.name }),
                sections: app.sidebar?.({ pathname }) ?? [],
              }
            : sidebar
        }
        {...(details ? { details } : {})}
        topBar={{
          appName: app.name,
          context,
          actions: (
            <>
              {actions}
              <a className="suite-feedback-link" href="/feedback">
                {t("shell.feedback")}
              </a>
            </>
          ),
          account: <div className="shell-mobile-account">{account}</div>,
          bell: <NotificationsBell mobile />,
          offlinePill: <OfflinePill snapshot={sync} onOpen={() => setSyncOpen(true)} />,
          search: search ?? (
            <GlobalSearch
              source={searchSource ?? shellSource}
              scope={{ app: slug, label: app.name }}
              onOpen={(result) => router.push(result.href)}
              onSeeAll={(query, scope) =>
                router.push(
                  `/search?q=${encodeURIComponent(query)}${scope ? `&scope=${scope}` : ""}`,
                )
              }
            />
          ),
        }}
      >
        {children}
      </ShellFrame>
      <ShellSyncSheet open={syncOpen} onOpenChange={setSyncOpen} />
      <WalkthroughDock />
    </RailPreferencesProvider>
  );
}

/**
 * Global shortcuts (and the palette and help sheet they open) exist only while the
 * session is usable: an expired session's re-auth dialog must stay the only layer.
 */
function ReadyShortcuts({ hasSidebar }: { hasSidebar: boolean }) {
  const { status } = useAccounts();
  return status === "ready" ? (
    <>
      <UndoShortcuts />
      <GlobalShortcuts
        hasSidebar={hasSidebar}
        onOpenApps={() => {
          // The rail and mobile tab bar own their launchers. Activate the visible native
          // trigger once the palette has closed, so focus and cleanup match pointer entry.
          setTimeout(() => {
            const triggers = document.querySelectorAll<HTMLButtonElement>(
              '[data-slot="app-launcher-trigger"]',
            );
            [...triggers].find((trigger) => trigger.getClientRects().length > 0)?.click();
          }, 0);
        }}
      />
    </>
  ) : null;
}

export function SuiteShell(props: SuiteShellProps) {
  return (
    <Suspense>
      <SessionGuard>
        <ShortcutsProvider>
          <ReadyShortcuts hasSidebar={props.sidebar !== null} />
          <Frame {...props} />
        </ShortcutsProvider>
      </SessionGuard>
    </Suspense>
  );
}
