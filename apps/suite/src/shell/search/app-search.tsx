// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  IconButton,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@jeswr/suite-ui";
import { Search } from "lucide-react";
import { useRef, useState, useSyncExternalStore } from "react";
import { SearchBox, type SuiteFrameProps } from "@/components/interim-shell/suite-frame";
import { ShellLink } from "../shell-link";
import styles from "./search.module.css";

const phoneQuery = "(max-width: 767px)";
const subscribe = (listener: () => void) => {
  const media = window.matchMedia(phoneQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
};

/** The app's search box, with a way on to the rest of the suite once something is typed. */
function SearchBoxWithSuite({
  search,
  onLeave,
}: {
  search: NonNullable<SuiteFrameProps["search"]>;
  onLeave?: () => void;
}) {
  const [typed, setTyped] = useState("");
  const link = useRef<HTMLAnchorElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const query = typed.trim();
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: listens for the keys of the box and link inside it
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
        if (event.key === "ArrowDown") {
          event.preventDefault();
          link.current?.focus();
        } else if (event.key === "ArrowUp") {
          event.preventDefault();
          root.current?.querySelector("input")?.focus();
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          root.current?.querySelector("input")?.focus();
          setTyped("");
        }
      }}
    >
      <SearchBox search={search} />
      {query && (
        <div className={styles.everywhere}>
          <ShellLink
            ref={link}
            href={`/search?${new URLSearchParams({ q: query })}`}
            // Keeps the row there until the click: a pressed link takes no focus in Safari.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setTyped("");
              onLeave?.();
            }}
          >
            Search all of Solid Suite for “{query}”
          </ShellLink>
        </div>
      )}
    </div>
  );
}

/** An app's own search: the pill in the header, or a search button and sheet on phones. */
export function AppSearch({ search }: { search: NonNullable<SuiteFrameProps["search"]> }) {
  const phone = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(phoneQuery).matches,
    () => false,
  );
  const [open, setOpen] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  if (!phone) return <SearchBoxWithSuite search={search} />;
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
        onSubmit={() => setOpen(false)}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          content.current?.querySelector("input")?.focus();
        }}
      >
        <SheetTitle>{search.placeholder}</SheetTitle>
        <SheetDescription className="sr-only">Type a word, then press Enter.</SheetDescription>
        <SearchBoxWithSuite search={search} onLeave={() => setOpen(false)} />
      </SheetContent>
    </Sheet>
  );
}
