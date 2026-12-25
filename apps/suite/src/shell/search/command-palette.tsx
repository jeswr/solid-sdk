// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import {
  AppGlyph,
  type AppSlug,
  Command,
  CommandCount,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Kbd,
  type NavigationApp,
  visibleNavigationApps,
} from "@jeswr/suite-ui";
import { type MouseEvent, useEffect, useRef, useState } from "react";
import { useShellNavigate } from "@/shell/shell-link";
import { appRegistry } from "../lib/registry";
import { type SearchResult, type SearchSource, searchCoverageNote } from "../lib/search-results";
import { runSearch, type SearchOutcome } from "../lib/search-run";
import { useShortcutSettings } from "../shortcuts/provider";
import { isSettingsPage, PLACES_LABEL, PlaceRow, useMatchingPlaces, usePlaces } from "./places";
import { SearchResultRow } from "./result-row";
import styles from "./search.module.css";
import { useOptionalShellSearchSource } from "./search-context";

export interface PaletteCreateAction {
  id: string;
  label: string;
  run: () => void;
  keys?: string;
  /** Other words that find it. */
  words?: string;
}
export interface PaletteRecent {
  id: string;
  title: string;
  href: string;
  app: AppSlug;
  keys?: string;
}
export interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  createActions?: readonly PaletteCreateAction[];
  /** Shell actions such as the theme toggle and switching account. */
  actions?: readonly PaletteCreateAction[];
  recent?: readonly PaletteRecent[];
  onSearch: (query: string) => void;
  /** Where matching items come from; the account's own search unless given. */
  source?: SearchSource | null;
  /**
   * Opens the keyboard-shortcut help, which holds the single-key on/off switch. Gets the
   * element focused before the palette opened, so help can return focus there.
   */
  onOpenHelp?: (returnTo: HTMLElement | null) => void;
  /** Opens the app launcher (02-suite-shell §3: Cmd/Ctrl+K → "Open app…"). */
  onOpenApps?: () => void;
  apps?: readonly NavigationApp[];
  showBacklog?: boolean;
}
export const appShortcutKeys: Partial<Record<AppSlug, string>> = {
  home: "g h",
  drive: "g d",
  docs: "g o",
  tasks: "g t",
  calendar: "g c",
  permissions: "g p",
};

function preserveModifiedNavigation(event: MouseEvent<HTMLAnchorElement>) {
  // Keep native new-tab/window navigation from also running cmdk's selection handler.
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) event.stopPropagation();
}

/** Keys that move the choice in the list. */
const choosingKeys = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);

const ITEM = "item:";
/** What follows tells two rows with one name apart, and is not for finding them. */
const ADDRESS = "address:";
/** Every word typed begins a word of the label. Actions keep their order, ahead of items. */
function matchScore(value: string, search: string): number {
  if (value.startsWith(ITEM)) return 0.1;
  const words = (value.split(ADDRESS)[0] as string).toLowerCase().split(/[^\p{L}\p{N}]+/u);
  const typed = search
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  return typed.length && typed.every((part) => words.some((word) => word.startsWith(part))) ? 1 : 0;
}

/** The best few items for what is typed, refreshed while the index is still being built. */
function useMatchingItems(source: SearchSource | null, open: boolean, query: string) {
  const [outcome, setOutcome] = useState<SearchOutcome | null>(null);
  useEffect(() => {
    setOutcome(null);
    if (!source || !open || query.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(
      () => void runSearch(source, query, { signal: controller.signal }, setOutcome),
      200,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [source, open, query]);
  if (outcome?.kind !== "results") return { items: [] as SearchResult[], note: undefined };
  return { items: outcome.results.slice(0, 6), note: searchCoverageNote(outcome) };
}

export function CommandPalette({
  open,
  onOpenChange,
  createActions = [],
  actions = [],
  recent = [],
  onSearch,
  source,
  onOpenHelp,
  onOpenApps,
  apps = appRegistry,
  showBacklog = process.env.NEXT_PUBLIC_SHOW_BACKLOG_APPS === "1",
}: CommandPaletteProps) {
  const navigate = useShellNavigate();
  // Single-key hints are noise (and wrong) once the user has turned those keys off.
  const { characterKeys } = useShortcutSettings();
  const [query, setQuery] = useState("");
  const accountSource = useOptionalShellSearchSource();
  const { items, note } = useMatchingItems(
    source === undefined ? accountSource : source,
    open,
    query.trim(),
  );
  const t = useT();
  // Apps and pages of Settings found by what they do; those found by name are under "Go to".
  const byPurpose = useMatchingPlaces(query).filter(({ named }) => !named);
  const settingsPages = usePlaces().filter(isSettingsPage);
  const chooser = useRef<HTMLDivElement>(null);
  // Items arrive after "Search for …" took the choice. Until the person chooses, it is the first row.
  const chose = useRef(false);
  useEffect(() => {
    if (!items.length) return;
    const frame = requestAnimationFrame(() => {
      if (chose.current) return;
      chooser.current
        ?.querySelector("input")
        ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
      chose.current = false;
    });
    return () => cancelAnimationFrame(frame);
  }, [items]);
  const returnFocus = useRef<HTMLElement | null>(null);
  const select = (run: () => void) => {
    onOpenChange(false);
    setQuery("");
    run();
  };
  const navigation = [
    ...visibleNavigationApps(apps, showBacklog).map((app) => ({
      id: app.slug,
      label: t(`apps.${app.slug}`),
      english: app.name,
      href: app.basePath,
      keys: appShortcutKeys[app.slug],
      app: app.slug,
    })),
    {
      id: "settings",
      label: t("settings.title"),
      english: "Settings",
      href: "/settings",
      keys: "g s",
      app: undefined,
    },
    {
      id: "notifications",
      label: t("notifications.title"),
      english: "Notifications",
      href: "/notifications",
      keys: "g n",
      app: undefined,
    },
  ];
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        onOpenChange(value);
        if (!value) setQuery("");
      }}
    >
      <DialogContent
        className="p-0 pt-6"
        onOpenAutoFocus={() => {
          returnFocus.current = document.activeElement as HTMLElement;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus.current?.focus();
        }}
      >
        <DialogTitle className="px-4">Command palette</DialogTitle>
        <DialogDescription className="sr-only">
          Open an app, create an item, or search your storage.
        </DialogDescription>
        <Command
          ref={chooser}
          onKeyDown={(event) => {
            if (choosingKeys.has(event.key) || event.ctrlKey) chose.current = true;
          }}
          label="Find an action"
          loop
          filter={matchScore}
          className={styles.palette as string}
        >
          <label className="sr-only" htmlFor="suite-command-query">
            Find an action
          </label>
          <CommandInput
            id="suite-command-query"
            value={query}
            onValueChange={(value) => {
              chose.current = false;
              setQuery(value);
            }}
            placeholder="Type an app, an action or the name of an item"
          />
          <CommandCount />
          <CommandList
            onPointerMove={() => {
              chose.current = true;
            }}
          >
            <CommandEmpty>No matching actions</CommandEmpty>
            {recent.length > 0 && (
              <CommandGroup heading="Recent">
                {recent.map((item) => (
                  <CommandItem
                    key={item.id}
                    // Two items can have the same name; their addresses differ.
                    value={`Recent ${item.title} ${t(`apps.${item.app}`)} ${ADDRESS}${item.id}`}
                    onSelect={() => select(() => navigate(item.href))}
                    asChild
                  >
                    <a
                      href={item.href}
                      onClickCapture={preserveModifiedNavigation}
                      onClick={(event) => event.preventDefault()}
                    >
                      <AppGlyph app={item.app} />
                      {item.title}
                      <span className="text-muted-foreground">{t(`apps.${item.app}`)}</span>
                      {item.keys && <Kbd className="ml-auto">{item.keys}</Kbd>}
                    </a>
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {createActions.length > 0 && (
              <CommandGroup heading="Create">
                {createActions.map((action) => (
                  <CommandItem
                    key={action.id}
                    value={`Create ${action.label} ${action.words ?? ""}`}
                    onSelect={() => select(action.run)}
                  >
                    {action.label}
                    {action.keys && <Kbd className="ml-auto">{action.keys}</Kbd>}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            <CommandGroup heading="Go to">
              {navigation.map((item) => (
                <CommandItem
                  key={item.id}
                  value={`Go to ${item.label} ${item.english}`}
                  onSelect={() => select(() => navigate(item.href))}
                  asChild
                >
                  <a
                    href={item.href}
                    onClickCapture={preserveModifiedNavigation}
                    onClick={(event) => event.preventDefault()}
                  >
                    {item.app && <AppGlyph app={item.app} />}
                    <span>{item.label}</span>
                    {item.keys && characterKeys && <Kbd className="ml-auto">{item.keys}</Kbd>}
                  </a>
                </CommandItem>
              ))}
              {/* A page of Settings each would make the list long before anything is typed. */}
              {query.trim() &&
                settingsPages.map((page) => (
                  <CommandItem
                    key={page.id}
                    value={`Go to ${t("settings.title")} ${page.names.join(" ")} Settings`}
                    onSelect={() => select(() => navigate(page.href))}
                    asChild
                  >
                    <a
                      href={page.href}
                      onClickCapture={preserveModifiedNavigation}
                      onClick={(event) => event.preventDefault()}
                    >
                      {t("settings.title")}: {page.names[0]}
                    </a>
                  </CommandItem>
                ))}
            </CommandGroup>
            {onOpenApps && (
              <CommandGroup heading="Apps">
                <CommandItem value="Open app…" onSelect={() => select(onOpenApps)}>
                  Open app…
                </CommandItem>
              </CommandGroup>
            )}
            {actions.length > 0 && (
              <CommandGroup heading="Actions">
                {actions.map((action) => (
                  <CommandItem
                    key={action.id}
                    value={action.label}
                    onSelect={() => select(action.run)}
                  >
                    {action.label}
                    {action.keys && <Kbd className="ml-auto">{action.keys}</Kbd>}
                  </CommandItem>
                ))}
              </CommandGroup>
            )}
            {onOpenHelp && (
              <CommandGroup heading="Help">
                <CommandItem
                  value="Keyboard shortcuts"
                  onSelect={() => select(() => onOpenHelp(returnFocus.current))}
                >
                  Keyboard shortcuts
                  {characterKeys && <Kbd className="ml-auto">?</Kbd>}
                </CommandItem>
              </CommandGroup>
            )}
            {/* cmdk fails when a group goes away as the words change, so these two stay, unseen. */}
            <CommandGroup heading="Your items" className={items.length ? "" : "hidden"}>
              {items.map((item) => (
                <CommandItem
                  key={item.id}
                  value={`${ITEM}${item.title} ${item.id}`}
                  onSelect={() => select(() => navigate(item.href))}
                  asChild
                >
                  <a
                    href={item.href}
                    onClickCapture={preserveModifiedNavigation}
                    onClick={(event) => event.preventDefault()}
                  >
                    <SearchResultRow result={item} />
                  </a>
                </CommandItem>
              ))}
            </CommandGroup>
            <CommandGroup heading={PLACES_LABEL} className={byPurpose.length ? "" : "hidden"}>
              {byPurpose.map((place) => (
                <CommandItem
                  key={place.id}
                  value={`${ITEM}${place.id}`}
                  onSelect={() => select(() => navigate(place.href))}
                  asChild
                >
                  <a
                    href={place.href}
                    onClickCapture={preserveModifiedNavigation}
                    onClick={(event) => event.preventDefault()}
                  >
                    <PlaceRow place={place} />
                  </a>
                </CommandItem>
              ))}
            </CommandGroup>
            {query.trim() && (
              <CommandItem
                forceMount
                value={`Search ${query}`}
                onSelect={() => select(() => onSearch(query.trim()))}
              >
                Search for “{query.trim()}”
              </CommandItem>
            )}
          </CommandList>
          {note && (
            <p role="status" className={styles.footer}>
              {note}
            </p>
          )}
        </Command>
      </DialogContent>
    </Dialog>
  );
}
