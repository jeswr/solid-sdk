// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import {
  AppIcon,
  AppRail,
  type AppSlug,
  BottomTabBar,
  NavigationLinkProvider,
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
import { type ReactNode, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { followsDrawerLink } from "@/components/interim-shell/suite-frame";
import { useRoutePathname } from "@/lib/route-params";
import { WalkthroughDock } from "@/welcome/walkthrough";
import { AccountMenu } from "./account/account-menu";
import { BootFrame } from "./boot-frame";
import { useSuiteEnvironment } from "./environment";
import { pageMoved } from "./focus-keeper";
import { useHeadingTitle } from "./heading-title";
import { useBackLayer } from "./lib/back-layer";
import { setDocumentTitle } from "./lib/document-title";
import { parseRailPreferences } from "./lib/preferences";
import { withCreateActions } from "./lib/registry";
import { type SearchSource, searchPageHref } from "./lib/search-results";
import { defaultPreferences } from "./lib/settings-preferences";
import { NotificationsBell } from "./notifications/notifications-bell";
import { appRegistry, visibleApps } from "./registry";
import { GlobalSearch } from "./search/global-search";
import { useShellSearchSource } from "./search/search-context";
import { useAccounts } from "./session/accounts-provider";
import { SessionGuard } from "./session/session-guard";
import { useOptionalPreferences } from "./settings/preferences";
import { ShellLink, useShellNavigate } from "./shell-link";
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
  /** The context replaces the app name (an editor's title field). */
  contextOnly?: boolean;
  /** Who renders the page's h1; see ShellFrame. */
  heading?: ShellFrameProps["heading"];
  /** Let the page lay out its own edges. */
  flush?: boolean;
  actions?: ReactNode;
  details?: ShellFrameProps["details"];
  /** App-specific search UI and routing, when supplied by an existing app. */
  search?: ReactNode;
  /** Overrides the account's shared search source (ShellSearchProvider) for this page. */
  searchSource?: SearchSource;
  /** What a results page is searching for, kept in the search box. */
  searchQuery?: string;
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

/** These keep no items of their own (Settings, Search and Notifications use Home's frame). */
const suiteWideApps = new Set<AppSlug>(["home", "permissions", "ask", "agent", "insights"]);

const desktopQuery = "(min-width: 1024px)";
const subscribeDesktop = (listener: () => void) => {
  const media = window.matchMedia(desktopQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
};
/** The shell frame's own breakpoint: a modal drawer below it, a docked sidebar above. */
function useDesktop() {
  return useSyncExternalStore(
    subscribeDesktop,
    () => window.matchMedia(desktopQuery).matches,
    () => false,
  );
}

function Frame({
  app: slug,
  pageTitle,
  sidebar,
  context,
  contextOnly = false,
  heading = "frame",
  flush = false,
  actions,
  details,
  search,
  searchSource,
  searchQuery,
  children,
}: SuiteShellProps) {
  const t = useT();
  // The registry compares slash-free routes; the native export adds a trailing slash.
  const pathname = useRoutePathname();
  const navigate = useShellNavigate();
  const shellSource = useShellSearchSource();
  const sync = useSyncSnapshot();
  const [syncOpen, setSyncOpen] = useState(false);
  const { active } = useAccounts();
  const { characterKeys } = useShortcutSettings();
  const env = useSuiteEnvironment();
  const app = appRegistry
    .map((item) => ({ ...item, name: t(`apps.${item.slug}`) }))
    .find((item) => item.slug === slug);
  const under = (path: string) => pathname === path || pathname.startsWith(`${path}/`);
  // The shell's own pages (Search, Notifications, Settings) show Home's frame but aren't Home.
  const area =
    slug !== "home" || under("/home")
      ? app?.name
      : under("/settings")
        ? t("settings.title")
        : under("/notifications")
          ? t("notifications.title")
          : under("/search")
            ? t("search.label")
            : under("/connect")
              ? pageTitle
              : undefined;
  const title = app
    ? [...new Set([pageTitle, ...(area ? [area] : []), "Solid Suite"])].join(" · ")
    : undefined;
  useEffect(() => {
    if (title) setDocumentTitle(title, document, "shell");
  }, [title]);
  useRecentTitle(title);
  // Pages that pass no title of their own (a Drive folder, an album) are named by their heading.
  useHeadingTitle(
    app && slug !== "home" && pageTitle === app.name ? `${app.name} · Solid Suite` : undefined,
    pathname,
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: the address is what moved.
  useEffect(pageMoved, [pathname]);
  const [preferences, setPreferences] = useState<ShellPreferences>(defaultShellPreferences);
  // Below 1024px the sidebar is a modal drawer whose open state lives in memory only: closing it
  // never overwrites the saved desktop preference, and a reload never reopens it (#620 F4).
  const desktop = useDesktop();
  const [drawerOpen, setDrawerOpen] = useState(false);
  useBackLayer(!desktop && drawerOpen, () => setDrawerOpen(false));
  const previousPathname = useRef(pathname);
  useEffect(() => {
    if (previousPathname.current === pathname) return;
    previousPathname.current = pathname;
    setDrawerOpen(false);
  }, [pathname]);
  // Query-only navigation keeps the pathname, so a link followed or a form submitted inside the
  // drawer closes it too (#620 F3). Links take the drawer down before the route changes. A click
  // that follows no link here (a modifier key or another button for a new tab or window, an
  // anchor acting as a button, a link to another browsing context, a download) leaves it open.
  // `defaultPrevented` cannot tell the rest apart: Next's Link prevents every click it routes.
  useEffect(() => {
    if (desktop || !drawerOpen) return;
    const close = (event: Event) => {
      if (!(event.target instanceof Element)) return;
      const drawer = event.target.closest(".suite-sheet-left");
      if (!drawer) return;
      if (event.type === "submit") return setDrawerOpen(false);
      const mouse = event as MouseEvent;
      const followed = followsDrawerLink({
        target: event.target,
        currentTarget: drawer,
        button: mouse.button,
        altKey: mouse.altKey,
        ctrlKey: mouse.ctrlKey,
        metaKey: mouse.metaKey,
        shiftKey: mouse.shiftKey,
      });
      if (!followed) return;
      const link = event.target.closest("a[href]") as Element;
      const context = link.getAttribute("target");
      if ((context && context !== "_self") || link.hasAttribute("download")) return;
      setDrawerOpen(false);
    };
    document.addEventListener("click", close);
    document.addEventListener("submit", close);
    return () => {
      document.removeEventListener("click", close);
      document.removeEventListener("submit", close);
    };
  }, [desktop, drawerOpen]);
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
    if (!desktop) setDrawerOpen(value.sidebarOpen ?? false);
    const saved = desktop ? value : { ...value, sidebarOpen: preferences.sidebarOpen };
    setPreferences(saved);
    saveShellPreferences(saved);
  };
  const account = active && <AccountMenu />;
  const apps = withCreateActions(
    visibleApps(env.NEXT_PUBLIC_SHOW_BACKLOG_APPS).map((item) => ({
      ...item,
      name: t(`apps.${item.slug}`),
    })),
    (href) => navigate(href),
  );
  return (
    <NavigationLinkProvider value={ShellLink}>
      <RailPreferencesProvider value={railBinding}>
        <ShellFrame
          skipLink={false}
          ownsTitle={false}
          app={slug}
          heading={heading}
          flush={flush}
          characterShortcuts={characterKeys}
          pageTitle={pageTitle}
          preferences={desktop ? preferences : { ...preferences, sidebarOpen: drawerOpen }}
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
              : sidebar && {
                  ...sidebar,
                  brand: sidebar.brand ?? (
                    <>
                      <AppIcon app={slug} size={32} decorative />
                      {app.name}
                    </>
                  ),
                }
          }
          {...(details ? { details } : {})}
          topBar={{
            appName: area ?? app.name,
            context,
            contextOnly,
            actions,
            account: <div className="shell-mobile-account">{account}</div>,
            bell: <NotificationsBell mobile />,
            offlinePill: <OfflinePill snapshot={sync} onOpen={() => setSyncOpen(true)} />,
            search:
              search !== undefined ? (
                search
              ) : (
                <GlobalSearch
                  source={searchSource ?? shellSource}
                  {...(suiteWideApps.has(slug) ? {} : { scope: { app: slug, label: app.name } })}
                  {...(searchQuery === undefined ? {} : { query: searchQuery })}
                  onOpen={(result) => navigate(result.href)}
                  onSeeAll={(query, scope) => navigate(searchPageHref(query, scope))}
                />
              ),
          }}
        >
          {children}
        </ShellFrame>
        <ShellSyncSheet open={syncOpen} onOpenChange={setSyncOpen} />
        <WalkthroughDock />
      </RailPreferencesProvider>
    </NavigationLinkProvider>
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
  const loading = <BootFrame sidebar={props.sidebar !== null} />;
  return (
    <Suspense fallback={loading}>
      <SessionGuard loading={loading}>
        <ShortcutsProvider>
          <ReadyShortcuts hasSidebar={props.sidebar !== null} />
          <Frame {...props} />
        </ShortcutsProvider>
      </SessionGuard>
    </Suspense>
  );
}
