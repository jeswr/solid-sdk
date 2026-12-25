// AUTHORED-BY Claude Opus 5.6
"use client";
import { useT } from "@jeswr/suite-i18n/react";
import {
  type AppSlug,
  IconButton,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@jeswr/suite-ui";
import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { SuiteFrameProps } from "@/components/interim-shell/suite-frame";
import { searchPageHref } from "../lib/search-results";
import { runSearch, type SearchOutcome } from "../lib/search-run";
import { ShellLink, useShellNavigate } from "../shell-link";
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
import { useOptionalShellSearchSource } from "./search-context";
import { useActiveOption } from "./use-active-option";

const phoneQuery = "(max-width: 767px)";
const subscribe = (listener: () => void) => {
  const media = window.matchMedia(phoneQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
};

type AppSearchProps = {
  app: AppSlug;
  search: NonNullable<SuiteFrameProps["search"]>;
};
/** The app's own matches listed under its box. */
const SUGGESTIONS = 6;

/** What matches while someone types: in this app, or in all of them without one. */
function useSuggestions(app: AppSlug | undefined, query: string) {
  const source = useOptionalShellSearchSource();
  const [found, setFound] = useState<{
    app: AppSlug | undefined;
    query: string;
    outcome: SearchOutcome;
  }>();
  useEffect(() => {
    if (!source || !query) return;
    const controller = new AbortController();
    const timer = setTimeout(
      () =>
        void runSearch(
          source,
          query,
          { ...(app ? { scope: app } : {}), signal: controller.signal },
          (outcome) => setFound({ app, query, outcome }),
        ),
      250,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [source, app, query]);
  // Earlier matches stay in view while the next ones are found.
  const outcome = query && found?.app === app ? found?.outcome : undefined;
  return {
    results: outcome?.kind === "results" ? outcome.results.slice(0, SUGGESTIONS) : [],
    /** These are the answer to what is typed now, so their number can be announced. */
    settled: outcome?.kind === "results" && found?.query === query,
  };
}

/** Stands for "Search all of Solid Suite" among the options; no result has this ID. */
const EVERYWHERE = "\u0000all";

/**
 * The app's search box: as someone types it lists apps and settings, this app's own matches and a
 * way on to the rest of the suite. Enter without choosing one opens the app's own results.
 */
function SearchBoxWithSuite({ app, search, onLeave }: AppSearchProps & { onLeave?: () => void }) {
  const [value, setValue] = useState(search.query ?? "");
  const [expanded, setExpanded] = useState(false);
  const [everywhere, setEverywhere] = useState(false);
  const elsewhere = useRef(false);
  elsewhere.current = everywhere;
  useEffect(() => {
    // Words meant for the whole suite are not the page's to change.
    if (!elsewhere.current) setValue(search.query ?? "");
  }, [search.query]);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const navigate = useShellNavigate();
  const router = useRouter();
  const t = useT();
  const id = useId();
  const query = value.trim();
  const open = expanded && !!query;
  const sought = open ? query : "";
  const apps = useMatchingPlaces(sought, 3);
  const creates = useMatchingCreates(sought, !!onLeave);
  const places = [...apps, ...creates];
  // In the phone sheet the page is covered, so matches are listed there whatever the page does.
  const filters = onLeave || everywhere ? undefined : search.onChange;
  const suggest = search.suggest !== false && !filters;
  // An app that has its items loaded finds them itself.
  const own = suggest && !everywhere && typeof search.suggest === "function" && search.suggest;
  const found = useSuggestions(everywhere ? undefined : app, suggest && !own ? sought : "");
  const { results, settled } = own
    ? { results: sought ? own(sought).slice(0, SUGGESTIONS) : [], settled: open }
    : found;
  const options = open ? [...places, ...results].map((match) => match.id).concat(EVERYWHERE) : [];
  const { active, setActive, move } = useActiveOption(id, options);
  const label = search.scopeLabel.replace(/^in /, "");
  const placeholder = everywhere ? "Search everywhere" : search.placeholder;
  const close = () => {
    setExpanded(false);
    setActive(-1);
  };
  const submit = () => {
    close();
    if (everywhere) {
      if (query) navigate(searchPageHref(query));
    } else if (search.onSubmit) search.onSubmit(query);
    else router.push(query ? `${search.action}?q=${encodeURIComponent(query)}` : search.action);
  };
  const keydown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && query) {
      event.preventDefault();
      if (open) move(event.key);
      else setExpanded(true);
    } else if (event.key === "Enter" && active >= 0) {
      event.preventDefault();
      list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.click();
    }
  };
  let index = 0;
  const option = (key: string, href: string, row: ReactNode) => {
    const position = index++;
    return (
      <ShellLink
        key={key}
        href={href}
        role="option"
        aria-selected={active === position}
        tabIndex={-1}
        id={`${id}-option-${position}`}
        className={styles.option}
        onPointerMove={() => setActive(position)}
        // Keeps the list there until the click: a pressed link takes no focus in Safari.
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          // Opening a result in a new tab leaves this page, its search and its focus as they are.
          if (event.metaKey || event.ctrlKey || event.shiftKey) return;
          close();
          onLeave?.();
        }}
      >
        {row}
      </ShellLink>
    );
  };
  return (
    <search
      className={styles.appSearch}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      }}
    >
      <div className="ish-search">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Search aria-hidden="true" size={18} strokeWidth={1.75} />
          <ScopeChip
            label={label}
            enabled={!everywhere}
            onToggle={() => {
              setEverywhere(!everywhere);
              // The words no longer filter this page, or do so again.
              if (!onLeave) search.onChange?.(everywhere ? value : "");
              setExpanded(true);
              input.current?.focus();
            }}
          />
          <input
            ref={input}
            data-global-search
            role="combobox"
            aria-label={placeholder}
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={`${id}-list`}
            aria-activedescendant={active >= 0 ? `${id}-option-${active}` : undefined}
            autoComplete="off"
            enterKeyHint="search"
            placeholder={placeholder}
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              filters?.(event.target.value);
              setExpanded(true);
              setActive(-1);
            }}
            onFocus={() => setExpanded(true)}
            onKeyDown={keydown}
          />
        </form>
      </div>
      <span role="status" className="sr-only">
        {settled && t("search.count", { count: places.length + results.length })}
      </span>
      {open && (
        <div
          ref={list}
          id={`${id}-list`}
          role="listbox"
          aria-label={t("search.results")}
          className={styles.everywhere}
        >
          {apps.length > 0 && (
            <fieldset aria-label={PLACES_LABEL}>
              {apps.map((place) => option(place.id, place.href, <PlaceRow place={place} />))}
            </fieldset>
          )}
          {creates.length > 0 && (
            <fieldset aria-label={CREATES_LABEL}>
              {creates.map((place) => option(place.id, place.href, <PlaceRow place={place} />))}
            </fieldset>
          )}
          {results.length > 0 && (
            <fieldset aria-label={everywhere ? "Matches everywhere" : `Matches in ${label}`}>
              {results.map((result) =>
                option(result.id, result.href, <SearchResultRow result={result} />),
              )}
            </fieldset>
          )}
          {option(
            EVERYWHERE,
            searchPageHref(query),
            `Search all of Solid Suite for \u201c${query}\u201d`,
          )}
        </div>
      )}
    </search>
  );
}

/** An app's own search: the pill in the header, or a search button and sheet on phones. */
export function AppSearch({ app, search }: AppSearchProps) {
  const phone = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(phoneQuery).matches,
    () => false,
  );
  const [open, setOpen] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  /** The search led to another page, so focus goes there and not back to the button. */
  const left = useRef(false);
  const leave = () => {
    left.current = true;
    setOpen(false);
  };
  if (!phone) return <SearchBoxWithSuite app={app} search={search} />;
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <IconButton data-global-search label={search.placeholder} variant="ghost">
          <Search aria-hidden="true" size={20} strokeWidth={1.75} />
        </IconButton>
      </SheetTrigger>
      <SheetContent
        ref={content}
        side="top"
        className="shell-search-sheet"
        onSubmit={leave}
        onCloseAutoFocus={(event) => {
          if (!left.current) return;
          event.preventDefault();
          document.getElementById("main-content")?.focus({ preventScroll: true });
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          left.current = false;
          content.current?.querySelector("input")?.focus();
        }}
      >
        <SheetTitle>{search.placeholder}</SheetTitle>
        <SheetDescription className="sr-only">Type a word, then press Enter.</SheetDescription>
        <SearchBoxWithSuite app={app} search={search} onLeave={leave} />
      </SheetContent>
    </Sheet>
  );
}
