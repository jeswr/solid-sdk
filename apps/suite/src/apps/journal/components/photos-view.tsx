// AUTHORED-BY Claude Opus 5.6
"use client";
import type { JournalEntry } from "@jeswr/solid-journal";
import { Button, EmptyState } from "@jeswr/suite-ui";
import { useMemo, useState } from "react";
import { dateLocale, formatDay } from "@/lib/dates";
import { entryHeading, photosByMonth } from "../lib/entries";
import { Photo } from "./photo";

/** Months are added this many photos at a time. */
const PAGE = 60;

/** Every photo in the journal, newest first. Each opens the entry it belongs to. */
export function PhotosView({
  entries,
  timeZone,
  open,
  write,
}: {
  entries: readonly JournalEntry[];
  timeZone: string;
  open: (entry: JournalEntry) => void;
  write: () => void;
}) {
  const [limit, setLimit] = useState(PAGE);
  const locale = dateLocale();
  // biome-ignore lint/correctness/useExhaustiveDependencies: the months are named in this locale
  const { months, total } = useMemo(
    () => photosByMonth(entries, timeZone, limit),
    [entries, timeZone, limit, locale],
  );
  if (!total)
    return (
      <EmptyState
        headingLevel={2}
        title="No photos yet"
        body="Add photos to an entry and they will all be here."
        primaryAction={<Button onClick={write}>New entry</Button>}
      />
    );
  return (
    <section aria-label="Photos">
      <p className="jn-muted">
        {total.toLocaleString()} {total === 1 ? "photo" : "photos"}
      </p>
      {months.map(({ month, name, photos }) => (
        <section key={month} className="jn-wall-month" aria-label={name}>
          <h2>{name}</h2>
          <ul className="jn-wall">
            {photos.map(({ url, entry, number }) => (
              <li key={`${entry.url} ${url}`}>
                <button
                  type="button"
                  aria-label={`Photo ${number} from “${entryHeading(entry)}”, ${formatDay(entry.created)}`}
                  onClick={() => open(entry)}
                >
                  <Photo url={url} number={number} thumb />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {total > limit && (
        <Button variant="outline" onClick={() => setLimit(limit + PAGE)}>
          Show older photos
        </Button>
      )}
    </section>
  );
}
