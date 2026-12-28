// AUTHORED-BY Claude Opus 5.6
"use client";
import { FilterChips, Input, Label } from "@jeswr/suite-ui";
import { useEffect, useId, useState } from "react";
import { dateRange, hasFilter, withDateRange, withFilter } from "../lib/search";

const FILTERS = [
  { id: "is:unread", label: "Unread" },
  { id: "is:starred", label: "Starred" },
  { id: "has:attachment", label: "Has attachment" },
];
const DATES = "dates";

/** What the person looks for besides the filters shown as chips. */
export function wordsOf(query: string): string {
  return withDateRange(
    FILTERS.reduce((rest, { id }) => withFilter(rest, id, false), query),
    {},
  );
}
/** The filters of a search, kept in its text, so that typing them and pressing them are the same. */
export function SearchFilters({
  query,
  results,
  onChange,
}: {
  query: string;
  /** How many conversations were found, once that is known. */
  results: number | undefined;
  onChange: (query: string) => void;
}) {
  const id = useId();
  const { first = "", last = "" } = dateRange(query);
  // A date is typed a part at a time, before it is a day to search for.
  const [typed, setTyped] = useState({ first, last });
  useEffect(() => setTyped({ first, last }), [first, last]);
  const [open, setOpen] = useState(false);
  const dates = open || !!first || !!last;
  // The count of the search before stays until the next one is in.
  const [found, setFound] = useState(0);
  useEffect(() => {
    if (results !== undefined) setFound(results);
  }, [results]);
  const search = (range: typeof typed) => {
    const next = withDateRange(query, {
      first: range.first || undefined,
      last: range.last || undefined,
    });
    if (range.first !== first || range.last !== last) onChange(next);
  };
  return (
    <div className="mail-search-filters">
      <FilterChips
        label="Filters"
        options={[...FILTERS, { id: DATES, label: "Dates" }]}
        value={[
          ...FILTERS.filter((filter) => hasFilter(query, filter.id)).map((filter) => filter.id),
          ...(dates ? [DATES] : []),
        ]}
        resultCount={results ?? found}
        onChange={(chosen) => {
          const kept = chosen.includes(DATES) ? query : withDateRange(query, {});
          setOpen(chosen.includes(DATES));
          const next = FILTERS.reduce(
            (rest, filter) =>
              hasFilter(rest, filter.id) === chosen.includes(filter.id)
                ? rest
                : withFilter(rest, filter.id, chosen.includes(filter.id)),
            kept,
          );
          if (next !== query) onChange(next);
        }}
      />
      {dates && (
        <fieldset className="mail-search-dates">
          <legend className="sr-only">Dates</legend>
          {(
            [
              ["first", "From"],
              ["last", "Until"],
            ] as const
          ).map(([name, label]) => (
            <div key={name}>
              <Label htmlFor={`${id}-${name}`}>{label}</Label>
              <Input
                id={`${id}-${name}`}
                type="date"
                max="9999-12-30"
                value={typed[name]}
                onChange={(event) => setTyped({ ...typed, [name]: event.target.value })}
                onBlur={() => search(typed)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") search(typed);
                }}
              />
            </div>
          ))}
        </fieldset>
      )}
    </div>
  );
}
