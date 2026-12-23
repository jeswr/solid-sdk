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

const phoneQuery = "(max-width: 767px)";
const subscribe = (listener: () => void) => {
  const media = window.matchMedia(phoneQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
};

/** An app's own search: the pill in the header, or a search button and sheet on phones. */
export function AppSearch({ search }: { search: NonNullable<SuiteFrameProps["search"]> }) {
  const phone = useSyncExternalStore(
    subscribe,
    () => window.matchMedia(phoneQuery).matches,
    () => false,
  );
  const [open, setOpen] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  if (!phone) return <SearchBox search={search} />;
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
        <SearchBox search={search} />
      </SheetContent>
    </Sheet>
  );
}
