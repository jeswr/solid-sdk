// AUTHORED-BY Claude Opus 5.6
"use client";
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
import { type MouseEvent, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { SearchBox, type SuiteFrameProps } from "@/components/interim-shell/suite-frame";
import { searchPageHref } from "../lib/search-results";
import { runSearch, type SearchOutcome } from "../lib/search-run";
import { ShellLink, useShellNavigate } from "../shell-link";
import { SearchResultRow } from "./result-row";
import { ScopeChip } from "./scope-chip";
import styles from "./search.module.css";
import { useOptionalShellSearchSource } from "./search-context";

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

/** What this app has that matches, while someone types. */
function useSuggestions(app: AppSlug, query: string) {
  const source = useOptionalShellSearchSource();
  const [found, setFound] = useState<{ query: string; outcome: SearchOutcome }>();
  useEffect(() => {
    if (!source || !query) return;
    const controller = new AbortController();
    const timer = setTimeout(
      () =>
        void runSearch(source, query, { scope: app, signal: controller.signal }, (outcome) =>
          setFound({ query, outcome }),
        ),
      250,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [source, app, query]);
  // Earlier matches stay in view while the next ones are found.
  return query && found?.outcome.kind === "results"
    ? found.outcome.results.slice(0, SUGGESTIONS)
    : [];
}

/** The app's search box, with a way on to the rest of the suite once something is typed. */
function SearchBoxWithSuite({ app, search, onLeave }: AppSearchProps & { onLeave?: () => void }) {
  const [typed, setTyped] = useState("");
  const [everywhere, setEverywhere] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const navigate = useShellNavigate();
  const query = typed.trim();
  const suggest = !everywhere && search.suggest;
  const found = useSuggestions(app, suggest === true ? query : "");
  const suggestions =
    typeof suggest === "function" && query ? suggest(query).slice(0, SUGGESTIONS) : found;
  const label = search.scopeLabel.replace(/^in /, "");
  const input = () => root.current?.querySelector("input");
  const leave = (event: MouseEvent) => {
    // Opening a result in a new tab leaves this page, its search and its focus as they are.
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    setTyped("");
    onLeave?.();
  };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: listens for the keys of the box and links inside it
    <div
      ref={root}
      className={styles.appSearch}
      onInput={(event) => setTyped((event.target as HTMLInputElement).value)}
      onFocus={(event) => {
        if (event.target instanceof HTMLInputElement) setTyped(event.target.value);
      }}
      onSubmit={() => setTyped("")}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setTyped("");
      }}
      onKeyDown={(event) => {
        if (!query) return;
        if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          const stops = [
            input(),
            ...(root.current as HTMLDivElement).querySelectorAll<HTMLElement>("a"),
          ];
          const at = stops.indexOf(document.activeElement as HTMLInputElement);
          const next = event.key === "ArrowDown" ? at + 1 : Math.max(at - 1, 0);
          stops[Math.min(next, stops.length - 1)]?.focus();
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          input()?.focus();
          setTyped("");
        }
      }}
    >
      <SearchBox
        search={
          everywhere
            ? {
                ...search,
                placeholder: "Search everywhere",
                onSubmit: (q) => q && navigate(searchPageHref(q)),
              }
            : search
        }
        scope={
          <ScopeChip
            label={label}
            enabled={!everywhere}
            onToggle={() => {
              setEverywhere(!everywhere);
              input()?.focus();
            }}
          />
        }
      />
      {query && (
        <div className={styles.everywhere}>
          {suggestions.length > 0 && (
            <ul aria-label={`Matches in ${label}`}>
              {suggestions.map((result) => (
                <li key={result.id}>
                  <ShellLink
                    href={result.href}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={leave}
                  >
                    <SearchResultRow result={result} />
                  </ShellLink>
                </li>
              ))}
            </ul>
          )}
          <ShellLink
            href={searchPageHref(query)}
            // Keeps the row there until the click: a pressed link takes no focus in Safari.
            onMouseDown={(event) => event.preventDefault()}
            onClick={leave}
          >
            Search all of Solid Suite for “{query}”
          </ShellLink>
        </div>
      )}
    </div>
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
