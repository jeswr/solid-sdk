// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import {
  type AppSlug,
  Button,
  IconButton,
  Input,
  Label,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@jeswr/suite-ui";
import { Search } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import {
  emptySearchMessage,
  groupSearchResults,
  readRecentSearches,
  recentSearchesKey,
  recentSearchesKeyFor,
  type SearchResult,
  type SearchSource,
  searchCoverageNote,
  searchPageHref,
  updateRecentSearches,
} from "../lib/search-results";
import { runSearch, type SearchOutcome } from "../lib/search-run";
import { useOptionalAccounts } from "../session/accounts-context";
import { useShortcut } from "../shortcuts/provider";
import {
  CREATES_LABEL,
  PLACES_LABEL,
  PlaceRow,
  useMatchingCreates,
  useMatchingPlaces,
} from "./places";
import { SearchResultRow } from "./result-row";
import { ScopeChip } from "./scope-chip";
import styles from "./search.module.css";
import { useActiveOption } from "./use-active-option";

/** Stands for "See all results" among the options; no result or recent search has this ID. */
const SEE_ALL = "\u0000all";

export type { SearchResult, SearchSource } from "../lib/search-results";
export interface GlobalSearchProps {
  source: SearchSource;
  /** The app the box is in: its matches come first, until the person removes the limit. */
  scope?: { app: AppSlug; label: string };
  /** What the page is already searching for, kept in the box. */
  query?: string;
  onOpen: (result: Pick<SearchResult, "href" | "title">) => void;
  onSeeAll: (query: string, scope?: AppSlug) => void;
}

function SearchBox({
  source,
  scope,
  query: pageQuery = "",
  onOpen,
  onSeeAll,
  scopeEnabled,
  setScopeEnabled,
  onClose,
}: GlobalSearchProps & {
  scopeEnabled: boolean;
  setScopeEnabled: (enabled: boolean) => void;
  onClose?: () => void;
}) {
  const [query, setQuery] = useState(pageQuery);
  useEffect(() => setQuery(pageQuery), [pageQuery]);
  const [expanded, setExpanded] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  // Recent searches belong to the signed-in account, never to the device (02 §5).
  const accountId = useOptionalAccounts()?.active?.id;
  const recentKey = recentSearchesKeyFor(accountId);
  const t = useT();
  const [outcome, setOutcome] = useState<SearchOutcome | null>(null);
  const root = useRef<HTMLElement>(null);
  const input = useRef<HTMLInputElement>(null);
  /** Where the person was before `/` or a click brought them here, for Escape to return to. */
  const cameFrom = useRef<HTMLElement | null>(null);
  const id = useId();
  const term = query.trim();
  const app = scopeEnabled ? scope?.app : undefined;
  const apps = useMatchingPlaces(term, 3);
  // Only the sheet on a phone can be closed.
  const creates = useMatchingCreates(term, !!onClose);
  const places = [...apps, ...creates].map((place) => ({ ...place, title: place.names[0] }));
  const placeGroups = [
    { label: PLACES_LABEL, matches: places.slice(0, apps.length) },
    { label: CREATES_LABEL, matches: places.slice(apps.length) },
  ].filter(({ matches }) => matches.length);
  const response = outcome?.kind === "results" ? outcome : undefined;
  const found = response?.results ?? [];
  const inApp = found.filter((result) => !app || result.app === app);
  const elsewhere = found.filter((result) => !inApp.includes(result)).slice(0, 5);
  const groups: { type: string; label: string; results: readonly SearchResult[] }[] = [
    ...groupSearchResults(inApp),
    ...(elsewhere.length ? [{ type: "other", label: "In other apps", results: elsewhere }] : []),
  ];
  const note = found.length && response ? searchCoverageNote(response) : undefined;
  const results = groups.flatMap((group) => group.results);
  // The apps and settings come first: they are known at once, so nothing moves below the pointer.
  const matches = [...places, ...results];
  const options = term ? [...matches.map((match) => match.id), SEE_ALL] : recent;
  const count = options.length;
  const { active, setActive, move } = useActiveOption(id, options);
  const open = expanded && (!!term || recent.length > 0);
  useEffect(() => {
    try {
      // The old device-wide list cannot be attributed to an account, so it is retired unread.
      if (recentKey !== recentSearchesKey) localStorage.removeItem(recentSearchesKey);
      setRecent(readRecentSearches(localStorage.getItem(recentKey)));
    } catch {
      setRecent([]);
    }
  }, [recentKey]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `setActive(-1)` needs nothing of this render
  useEffect(() => {
    const controller = new AbortController();
    setOutcome(null);
    setActive(-1);
    // The query a page put in the box is searched there only when someone comes to the box.
    if (!term || !expanded) return;
    const timer = setTimeout(
      () => void runSearch(source, term, { signal: controller.signal }, setOutcome),
      250,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [source, term, expanded]);
  const remember = () => {
    const updated = updateRecentSearches(recent, term);
    setRecent(updated);
    try {
      localStorage.setItem(recentKey, JSON.stringify(updated));
    } catch {
      /* Search still works without browser storage. */
    }
  };
  const close = () => {
    setExpanded(false);
    setActive(-1);
    onClose?.();
  };
  const seeAll = () => {
    remember();
    close();
    onSeeAll(term, app);
  };
  const selectResult = (result: Pick<SearchResult, "href" | "title">) => {
    remember();
    close();
    onOpen(result);
  };
  const selectRecent = (value: string) => {
    setQuery(value);
    setActive(-1);
    input.current?.focus();
  };
  const keydown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.isDefaultPrevented() || event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      input.current?.blur();
      if (cameFrom.current?.isConnected) cameFrom.current.focus();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setExpanded(true);
      if (count) move(event.key);
    } else if (event.key === "Enter" && term) {
      event.preventDefault();
      const result = matches[active];
      if (result) selectResult(result);
      else seeAll();
    } else if (event.key === "Enter" && recent[active]) {
      event.preventDefault();
      selectRecent(recent[active]);
    }
  };
  let index = 0;
  const optionLink = (match: Pick<SearchResult, "id" | "href" | "title">, row: ReactNode) => {
    const option = index++;
    return (
      <a
        href={match.href}
        role="option"
        aria-selected={active === option}
        tabIndex={-1}
        id={`${id}-option-${option}`}
        key={match.id}
        className={styles.option}
        onPointerMove={() => setActive(option)}
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          selectResult(match);
        }}
      >
        {row}
      </a>
    );
  };
  return (
    <search
      ref={root}
      className={styles.root}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setExpanded(false);
      }}
    >
      <Label className="sr-only" htmlFor={`${id}-input`}>
        {t("search.label")}
      </Label>
      <div className={styles.field}>
        <Search className={styles.icon} aria-hidden="true" size={18} strokeWidth={1.75} />
        {scope ? (
          <ScopeChip
            label={scope.label}
            enabled={scopeEnabled}
            onToggle={() => {
              setScopeEnabled(!scopeEnabled);
              setExpanded(true);
              input.current?.focus();
            }}
          />
        ) : null}
        <Input
          ref={input}
          id={`${id}-input`}
          data-global-search
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-activedescendant={
            open && active >= 0 && active < count ? `${id}-option-${active}` : undefined
          }
          value={query}
          autoComplete="off"
          placeholder={scope && scopeEnabled ? `Search in ${scope.label}` : t("search.placeholder")}
          onChange={(event) => {
            setQuery(event.target.value);
            setExpanded(true);
            setActive(-1);
          }}
          onFocus={({ relatedTarget }) => {
            // Within the search itself (its scope chip, a result), or back from another tab of the
            // browser, the way back stays the same.
            if (!root.current?.contains(relatedTarget) && (relatedTarget || !expanded))
              cameFrom.current = relatedTarget as HTMLElement | null;
            setExpanded(true);
          }}
          onKeyDown={keydown}
        />
      </div>
      {open && (
        <div className={styles.panel}>
          {response && (
            <p role="status" className="sr-only">
              {t("search.count", { count: matches.length })}
            </p>
          )}
          {term && !outcome && (
            <p role="status" className="p-3">
              Searching…
            </p>
          )}
          {outcome?.kind === "error" && (
            <p role="status" className="p-3">
              Search couldn't finish. Try another search.
            </p>
          )}
          {response && !found.length && (
            <p role="status" className="p-3">
              {emptySearchMessage(term, response, places.length > 0)}
            </p>
          )}
          {!!elsewhere.length && !inApp.length && scope && (
            <p className="p-3 pb-0">Nothing in {scope.label} matches.</p>
          )}
          <div
            id={`${id}-list`}
            role="listbox"
            aria-label={term ? "Search results" : "Recent searches"}
            className={styles.list}
          >
            {term ? (
              <>
                {placeGroups.map(({ label, matches }) => (
                  <fieldset aria-label={label} key={label}>
                    <div
                      aria-hidden="true"
                      className="px-2 py-1 text-xs font-semibold text-muted-foreground"
                    >
                      {label}
                    </div>
                    {matches.map((place) => optionLink(place, <PlaceRow place={place} />))}
                  </fieldset>
                ))}
                {groups.map((group) => (
                  <fieldset aria-label={group.label} key={group.type}>
                    <div
                      aria-hidden="true"
                      className="px-2 py-1 text-xs font-semibold text-muted-foreground"
                    >
                      {group.label}
                    </div>
                    {group.results.map((result) =>
                      optionLink(result, <SearchResultRow result={result} />),
                    )}
                  </fieldset>
                ))}
                <a
                  role="option"
                  aria-selected={active === matches.length}
                  tabIndex={-1}
                  id={`${id}-option-${matches.length}`}
                  className={styles.option}
                  href={searchPageHref(term, app)}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={(event) => {
                    event.preventDefault();
                    seeAll();
                  }}
                  onPointerMove={() => setActive(matches.length)}
                >
                  See all results
                </a>
              </>
            ) : (
              recent.map((value, option) => (
                <button
                  key={value}
                  type="button"
                  role="option"
                  aria-selected={active === option}
                  tabIndex={-1}
                  id={`${id}-option-${option}`}
                  className={`${styles.option} w-full text-left`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => selectRecent(value)}
                  onPointerMove={() => setActive(option)}
                >
                  {value}
                </button>
              ))
            )}
          </div>
          {!term && (
            <Button
              variant="ghost"
              onClick={() => {
                setRecent([]);
                try {
                  localStorage.removeItem(recentKey);
                } catch {
                  /* Storage may be disabled. */
                }
              }}
            >
              Clear recent searches
            </Button>
          )}
          {note && (
            <div className={styles.footer}>
              <p>{note}</p>
            </div>
          )}
        </div>
      )}
    </search>
  );
}

export function GlobalSearch(props: GlobalSearchProps) {
  const t = useT();
  const [mobile, setMobile] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [scopeEnabled, setScopeEnabled] = useState(true);
  const trigger = useRef<HTMLButtonElement>(null);
  /** Where the person was: the search key opens the sheet from anywhere on the page. */
  const cameFrom = useRef<Element | null>(null);
  useEffect(() => {
    const media = matchMedia("(max-width: 767px)");
    const update = () => {
      setMobile(media.matches);
      if (!media.matches) setSheetOpen(false);
    };
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useShortcut({
    id: "global.search.scope",
    keys: "Cmd/Ctrl+Shift+F",
    label: "Toggle search scope",
    group: "Global",
    when: () => !!props.scope,
    run: () => setScopeEnabled((value) => !value),
  });
  const box = (
    <SearchBox
      {...props}
      scopeEnabled={scopeEnabled}
      setScopeEnabled={setScopeEnabled}
      {...(mobile ? { onClose: () => setSheetOpen(false) } : {})}
    />
  );
  return mobile ? (
    <Sheet
      open={sheetOpen}
      onOpenChange={(open) => {
        if (open) cameFrom.current = document.activeElement;
        setSheetOpen(open);
      }}
    >
      <SheetTrigger asChild>
        <IconButton ref={trigger} data-global-search label={t("search.label")} variant="ghost">
          <Search aria-hidden="true" />
        </IconButton>
      </SheetTrigger>
      <SheetContent
        side="top"
        className={styles.sheet}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          requestAnimationFrame(() =>
            document
              .querySelector<HTMLInputElement>('[role="dialog"] input[data-global-search]')
              ?.focus(),
          );
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const place = cameFrom.current;
          const back = place instanceof HTMLElement && place.isConnected && place !== document.body;
          (back ? place : trigger.current)?.focus();
        }}
      >
        <SheetTitle className="sr-only">{t("search.placeholder")}</SheetTitle>
        <div className={styles.mobile}>{box}</div>
        <SheetDescription className={styles.hint}>
          Find files, documents, tasks, people, apps and settings.
        </SheetDescription>
      </SheetContent>
    </Sheet>
  ) : (
    box
  );
}
