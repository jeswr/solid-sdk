// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex
// AUTHORED-BY Claude Opus 5.6
"use client";
/**
 * Interim suite frame for the Drive and Docs first cut: rail, top bar, app
 * sidebar, main and an optional details pane, following 02-suite-shell §2.
 * It stands in for DS-03/DS-04 (AppRail, TopBar, SidebarNav, DetailsPane) and
 * SH-01's `(suite)` layout; when those land, app layouts render their content
 * into the shell instead and this folder is deleted.
 */

import {
  AppGlyph,
  type AppSlug,
  BottomTabBar,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@jeswr/suite-ui";
import { Menu, Search } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import { useSuiteEnvironment } from "@/shell/environment";
import type { SearchResult } from "@/shell/lib/search-results";
import { characterShortcutsEnabled } from "@/shell/lib/shortcut-settings";
import { isEditableTarget } from "@/shell/lib/shortcuts";
import { appRegistry, visibleApps } from "@/shell/registry";
import { OptionalGuide } from "@/welcome/optional-guide";

export type SuiteAppId = AppSlug;

export interface SuiteFrameProps {
  app: SuiteAppId;
  /** The app's sidebar navigation (also the mobile drawer). */
  sidebar: ReactNode;
  /** Top bar context slot (breadcrumbs or title). */
  context?: ReactNode;
  /** Top bar trailing actions. */
  actions?: ReactNode;
  /** Search placeholder and target (`?q=` is appended). */
  search?: {
    placeholder: string;
    action: string;
    scopeLabel: string;
    query?: string;
    onSubmit?: (query: string) => void;
    /** The page behind filters as someone types, so its matches are not also listed under the box. */
    onChange?: (text: string) => void;
    /**
     * Show the app's own matches while someone types, where search knows its items. An app that has
     * them loaded gives a function that finds them itself, best first.
     */
    suggest?: boolean | ((query: string) => readonly SearchResult[]);
  };
  /** Details shown in a pane at ≥1024px and a modal Sheet below that. */
  details?: ReactNode;
  onDetailsClose?: () => void;
  detailsReturnFocus?: RefObject<HTMLElement | null>;
  children: ReactNode;
}

function Rail({ app, apps }: { app: SuiteAppId; apps: ReturnType<typeof visibleApps> }) {
  return (
    <nav className="ish-rail" aria-label="Apps">
      <Link href="/drive" className="ish-brand" aria-label="Solid Suite home">
        <svg viewBox="0 0 40 40" aria-hidden="true" width="32" height="32">
          <polygon points="20,4 34,12 34,28 20,36 6,28 6,12" />
        </svg>
      </Link>
      <ul>
        {apps.map(({ slug: id, name: label, basePath: href }) => (
          <li key={id}>
            <Link
              href={href}
              className="ish-rail-item"
              aria-current={id === app ? "page" : undefined}
              title={label}
            >
              <AppGlyph app={id} />
              <span className="ish-rail-label">{label}</span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function SearchBox({
  search,
  scope = <span className="ish-scope">{search.scopeLabel}</span>,
}: {
  search: NonNullable<SuiteFrameProps["search"]>;
  /** Where the box searches, when the person can change that. */
  scope?: ReactNode;
}) {
  const router = useRouter();
  const [value, setValue] = useState(search.query ?? "");
  useEffect(() => setValue(search.query ?? ""), [search.query]);
  return (
    <search className="ish-search">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const q = value.trim();
          if (search.onSubmit) search.onSubmit(q);
          else router.push(q ? `${search.action}?q=${encodeURIComponent(q)}` : search.action);
        }}
      >
        <Search aria-hidden="true" size={18} strokeWidth={1.75} />
        {scope}
        <input
          type="search"
          aria-label={search.placeholder}
          placeholder={search.placeholder}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          data-global-search
        />
      </form>
    </search>
  );
}

/**
 * Whether a click in the navigation drawer follows one of its own links, so the drawer closes.
 * A link to the current path with a different query changes no pathname, so any followed link
 * counts. Next's Link prevents the native default for client navigation, so that flag cannot
 * tell whether the link was followed. Not followed here (PR 562 review F4): a modified click
 * (new tab or window, or Alt's download), a button other than the main one, an anchor that acts
 * as a button, and a link in a menu or popover portalled out of the drawer (React bubbles its
 * clicks through the portal, but it is not inside the drawer's DOM).
 */
export function followsDrawerLink(event: {
  target: EventTarget | null;
  currentTarget: EventTarget | null;
  button: number;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}): boolean {
  if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
    return false;
  if (!(event.target instanceof Element) || !(event.currentTarget instanceof Node)) return false;
  const link = event.target.closest("a[href]");
  return (
    link !== null && link.getAttribute("role") !== "button" && event.currentTarget.contains(link)
  );
}

export function SuiteFrame({
  app,
  sidebar,
  context,
  actions,
  search,
  details,
  onDetailsClose,
  detailsReturnFocus,
  children,
}: SuiteFrameProps) {
  const pathname = usePathname();
  const env = useSuiteEnvironment();
  const apps = visibleApps(env.NEXT_PUBLIC_SHOW_BACKLOG_APPS);
  const [drawer, setDrawer] = useState(false);
  const [detailsSide, setDetailsSide] = useState<"bottom" | "right" | "pane">("pane");
  const navigationTrigger = useRef<HTMLButtonElement>(null);
  const detailsTrigger = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const narrow = window.matchMedia("(max-width: 1023px)");
    const phone = window.matchMedia("(max-width: 639px)");
    const update = () =>
      setDetailsSide(narrow.matches ? (phone.matches ? "bottom" : "right") : "pane");
    update();
    narrow.addEventListener("change", update);
    phone.addEventListener("change", update);
    return () => {
      narrow.removeEventListener("change", update);
      phone.removeEventListener("change", update);
    };
  }, []);
  // Close the drawer on navigation; pathname is the trigger, not a value we read.
  // biome-ignore lint/correctness/useExhaustiveDependencies: pathname change is the event
  useEffect(() => setDrawer(false), [pathname]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        isEditableTarget(event.target) ||
        document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]')
      )
        return;
      if (event.key === "/" && !event.metaKey && !event.ctrlKey && characterShortcutsEnabled()) {
        const input = document.querySelector<HTMLInputElement>("[data-global-search]");
        if (input) {
          event.preventDefault();
          input.focus();
        }
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="ish-frame" data-app={app} data-has-details={details ? "" : undefined}>
      <Rail app={app} apps={apps} />
      {sidebar ? (
        <aside
          className="ish-sidebar"
          aria-label={`${appRegistry.find((a) => a.slug === app)?.name} navigation`}
        >
          {sidebar}
        </aside>
      ) : null}
      <Sheet open={drawer} onOpenChange={setDrawer}>
        <SheetContent
          side="left"
          className="ish-drawer"
          onClick={(event) => {
            if (followsDrawerLink(event)) setDrawer(false);
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            navigationTrigger.current?.focus();
          }}
        >
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <SheetDescription className="sr-only">App navigation</SheetDescription>
          {sidebar}
        </SheetContent>
      </Sheet>
      <header className="ish-topbar">
        {sidebar ? (
          <button
            type="button"
            className="ish-menu-button"
            ref={navigationTrigger}
            aria-label="Open navigation"
            onClick={() => setDrawer(true)}
          >
            <Menu aria-hidden="true" size={20} strokeWidth={1.75} />
          </button>
        ) : null}
        <div className="ish-context">{context}</div>
        {search ? <SearchBox search={search} /> : <div className="ish-spacer" />}
        <div className="ish-actions">
          {actions}
          <Link className="suite-feedback-link" href="/feedback">
            Give feedback
          </Link>
        </div>
      </header>
      <main id="main-content" className="ish-main" tabIndex={-1}>
        {children}
      </main>
      {details && detailsSide === "pane" ? (
        <aside className="ish-details" aria-label="Details">
          {details}
        </aside>
      ) : null}
      {detailsSide !== "pane" ? (
        <Sheet open={Boolean(details)} onOpenChange={(open) => !open && onDetailsClose?.()}>
          <SheetContent
            side={detailsSide}
            className="ish-details-sheet"
            showCloseButton={false}
            onOpenAutoFocus={() => {
              detailsTrigger.current =
                document.activeElement instanceof HTMLElement ? document.activeElement : null;
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              const trigger = detailsReturnFocus?.current ?? detailsTrigger.current;
              (trigger?.isConnected ? trigger : document.getElementById("main-content"))?.focus();
            }}
          >
            <SheetTitle className="sr-only">Details</SheetTitle>
            <SheetDescription className="sr-only">Details of the selected items</SheetDescription>
            {details}
          </SheetContent>
        </Sheet>
      ) : null}
      <BottomTabBar currentApp={app} apps={apps} showBacklog={env.NEXT_PUBLIC_SHOW_BACKLOG_APPS} />
      <OptionalGuide />
    </div>
  );
}
