// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  IconButton,
} from "@jeswr/suite-ui";
import { X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { SheetEngine, SortChoice, SortKey } from "../lib/contract";

interface SortProps {
  engine: SheetEngine | null;
  locked: boolean;
  /** The order that the first column starts with. */
  ascending: boolean;
}

/** Sorts the rows around the selection by one column, and then by others where rows are equal. */
export function SortDialog({
  open,
  onOpenChange,
  ...sort
}: SortProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        // Back to the cells, where Ctrl+Z undoes the sort.
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          sort.engine?.focus?.();
        }}
      >
        <SortForm {...sort} onSorted={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function Order({
  id,
  name,
  sortKey,
  onChange,
}: {
  id: string;
  /** For a select without a label of its own. */
  name?: string;
  sortKey: SortKey;
  onChange: (ascending: boolean) => void;
}) {
  return (
    <select
      id={id}
      aria-label={name}
      value={sortKey.ascending ? "asc" : "desc"}
      onChange={(event) => onChange(event.target.value === "asc")}
    >
      <option value="asc">A–Z, smallest first</option>
      <option value="desc">Z–A, largest first</option>
    </select>
  );
}

/** It is on the page only while the dialog is open, so it starts afresh each time. */
function SortForm({ engine, locked, ascending, onSorted }: SortProps & { onSorted: () => void }) {
  const [choices] = useState<SortChoice[]>(() => engine?.sortChoices?.() ?? []);
  const [sheet] = useState(() => engine?.activeSheet().id);
  const [stale, setStale] = useState(false);
  const [choice, setChoice] = useState(choices[0]);
  const [first, setFirst] = useState<SortKey>({ column: choice?.column ?? 0, ascending });
  const [thenBy, setThenBy] = useState<SortKey[]>([]);
  const [header, setHeader] = useState(choice?.header ?? true);
  const [error, setError] = useState<string>();
  const columns = choice?.columns ?? [];
  const notes = header ? choice?.withHeader : choice?.withoutHeader;
  // A column was added or taken out: the keyboard goes to what comes next.
  const focusNext = useRef<string>(undefined);
  useEffect(() => {
    if (focusNext.current) document.getElementById(focusNext.current)?.focus();
    focusNext.current = undefined;
  });

  const choose = (next: SortChoice) => {
    setChoice(next);
    setHeader(next.header);
    setFirst({ ...first, column: next.column });
    setThenBy(
      thenBy.filter(
        ({ column }) =>
          column !== next.column && next.columns.some(({ index }) => index === column),
      ),
    );
  };
  const change = (at: number, next: Partial<SortKey>) =>
    setThenBy(thenBy.map((key, index) => (index === at ? { ...key, ...next } : key)));
  /** The columns that one part of the sort can use: its own, and those no other part uses. */
  const free = (own?: number) =>
    columns.filter(
      ({ index }) => index === own || ![first, ...thenBy].some(({ column }) => column === index),
    );
  const options = (own: number) =>
    free(own).map(({ index, letter, heading }) => (
      <option key={index} value={index}>
        {header && heading ? `${heading} (column ${letter})` : `Column ${letter}`}
      </option>
    ));
  const [spare] = free();
  return (
    <>
      <DialogHeader>
        <DialogTitle>Sort range</DialogTitle>
        <DialogDescription>
          {choice ? `Puts the rows of ${choice.range} in order. ` : ""}Comments and charts stay
          where they are.
        </DialogDescription>
      </DialogHeader>
      <form
        className="sht-data-options"
        onSubmit={(event) => {
          event.preventDefault();
          if (locked || stale) return;
          // A remote row or column change can move the headings or extend the table while
          // someone is choosing the order. Sort only the range and columns they reviewed.
          const current = engine?.sortChoices?.().find((item) => item.scope === choice?.scope);
          if (
            sheet !== engine?.activeSheet().id ||
            JSON.stringify(current) !== JSON.stringify(choice)
          ) {
            setStale(true);
            setError(
              "The range has changed. Close and open Sort range again to check the columns.",
            );
            return;
          }
          const result = engine?.sortRange?.({
            scope: choice?.scope ?? "table",
            ...first,
            header,
            ...(thenBy.length > 0 && { thenBy }),
          });
          if (result?.status === "sorted") onSorted();
          else setError(result?.reason ?? "Select a range with data to sort.");
        }}
      >
        {choices.length > 1 && (
          <fieldset className="sht-sort-scope">
            <legend>What to sort</legend>
            {choices.map((each) => (
              <label key={each.scope}>
                <input
                  type="radio"
                  name="sht-sort-scope"
                  value={each.scope}
                  checked={each === choice}
                  onChange={() => choose(each)}
                />
                {each.scope === "table"
                  ? "Sort the whole table"
                  : each.scope === "sheet"
                    ? "Sort the whole sheet"
                    : each.narrow
                      ? "Only these cells"
                      : "Only the selected rows"}{" "}
                ({each.range})
              </label>
            ))}
          </fieldset>
        )}
        {choice?.narrow && (
          <p className="sht-sort-note">
            The cells beside these won't move, so the rows will no longer match up.
          </p>
        )}
        <label className="sht-sort-header">
          <input
            type="checkbox"
            checked={header}
            onChange={(event) => setHeader(event.target.checked)}
          />
          Data has a header row
        </label>
        <label htmlFor="sht-sort-column">Sort by</label>
        <select
          id="sht-sort-column"
          value={first.column}
          onChange={(event) => setFirst({ ...first, column: Number(event.target.value) })}
        >
          {options(first.column)}
        </select>
        <label htmlFor="sht-sort-direction">Order</label>
        <Order
          id="sht-sort-direction"
          sortKey={first}
          onChange={(next) => setFirst({ ...first, ascending: next })}
        />
        {thenBy.map((key, at) => (
          <fieldset key={key.column} className="sht-sort-key">
            <legend>Then by</legend>
            <select
              id={`sht-sort-column-${at + 2}`}
              aria-label={`Column ${at + 2} to sort by`}
              value={key.column}
              onChange={(event) => {
                focusNext.current = event.target.id;
                change(at, { column: Number(event.target.value) });
              }}
            >
              {options(key.column)}
            </select>
            <IconButton
              type="button"
              variant="ghost"
              size="icon"
              label={`Remove column ${at + 2}`}
              onClick={() => {
                focusNext.current = "sht-sort-add";
                setThenBy(thenBy.filter((each) => each !== key));
              }}
            >
              <X size={16} aria-hidden="true" />
            </IconButton>
            <Order
              id={`sht-sort-direction-${at + 2}`}
              name={`Direction for column ${at + 2}`}
              sortKey={key}
              onChange={(next) => change(at, { ascending: next })}
            />
          </fieldset>
        ))}
        {spare && (
          <Button
            id="sht-sort-add"
            type="button"
            variant="outline"
            onClick={() => {
              focusNext.current = `sht-sort-column-${thenBy.length + 2}`;
              setThenBy([...thenBy, { column: spare.index, ascending: true }]);
            }}
          >
            Add another column
          </Button>
        )}
        {notes && notes.totals > 0 && (
          <p className="sht-sort-note">
            {notes.totals === 1
              ? "The last row adds up the rows above it, so it stays at the bottom."
              : `The last ${notes.totals} rows add up the rows above them, so they stay at the bottom.`}
          </p>
        )}
        {notes && notes.unsettled > 0 && (
          <p className="sht-sort-note" role="status">
            {notes.unsettled === 1
              ? "1 formula uses a row that will move, so its result may change."
              : `${notes.unsettled} formulas use rows that will move, so their results may change.`}{" "}
            You can undo the sort.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <Button type="submit" disabled={locked || stale}>
          Sort
        </Button>
      </form>
    </>
  );
}
