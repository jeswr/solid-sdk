// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
"use client";
import { AppGlyph, FileTypeIcon, suiteApps } from "@jeswr/suite-ui";
import { useDateFormat } from "@/lib/use-date-format";
import { type SearchResult, technicalAddress } from "../lib/search-results";
import { useDisplayPreferences } from "../settings/display";

/** "3 Dec", with the year once it is not this one. */
function shortDate(date: Date, locale: string | undefined): string {
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(date);
}

/** Two lines at most: the title, then the app with where the item is or a line of its text. */
export function SearchResultRow({ result }: { result: SearchResult }) {
  const { locale } = useDateFormat();
  // Settings › Advanced › "Show technical details" reveals where the result is stored.
  const address = useDisplayPreferences().technicalDetails ? technicalAddress(result) : undefined;
  const date = result.due ?? result.modified;
  const app = suiteApps.find(({ slug }) => slug === result.app)?.name;
  const context = [app, result.parent ?? result.detail].filter(Boolean).join(" · ");
  return (
    <span className="flex min-w-0 flex-1 items-center gap-3 py-1">
      {result.type === "file" ? (
        <FileTypeIcon name={result.title} />
      ) : (
        <AppGlyph app={result.app} />
      )}
      <span className="grid min-w-0 flex-1">
        <span className="truncate font-medium">{result.title}</span>
        <span className="truncate text-xs text-muted-foreground">{context}</span>
        {address && <code className="search-technical">{address}</code>}
      </span>
      {date && (
        <time className="shrink-0 text-xs text-muted-foreground" dateTime={date.toISOString()}>
          {/* A bare date beside a task would read as the day it is due. */}
          {result.due ? "Due " : result.type === "task" ? "Changed " : ""}
          {shortDate(date, locale)}
        </time>
      )}
    </span>
  );
}
