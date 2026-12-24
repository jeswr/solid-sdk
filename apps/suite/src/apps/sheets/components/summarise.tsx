// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  toast,
} from "@jeswr/suite-ui";
import { useState } from "react";
import type { SheetEngine } from "../lib/contract";
import { indexToColumn } from "../lib/refs/notation";
import {
  type SummaryKind,
  type SummarySource,
  suggestSummary,
  summaryKinds,
  summarySheet,
} from "../lib/summary";

const NONE = "none";

/** Asks what to group and add up, then puts the answer on a sheet of its own. */
export function Summarise({
  table,
  engine,
  onClose,
}: {
  /** Null when there is no table around the selected cell. */
  table: (SummarySource & { range: string }) | null;
  engine: SheetEngine | null;
  onClose: () => void;
}) {
  const [choice, setChoice] = useState(() => table && suggestSummary(table));
  const [error, setError] = useState<string>();
  const columns = table?.headings.map((heading, index) => {
    const letter = indexToColumn(table.startColumn + index + 1);
    return (
      <option key={letter} value={index}>
        {heading ? `${heading} (column ${letter})` : `Column ${letter}`}
      </option>
    );
  });
  const change = (part: Partial<NonNullable<typeof choice>>) => {
    setChoice((now) => now && { ...now, ...part });
    setError(undefined);
  };
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent
        // To the cells of the new sheet, where Ctrl+Z takes it away again.
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          engine?.focus?.();
        }}
      >
        <DialogHeader>
          <DialogTitle>Summarise</DialogTitle>
          <DialogDescription>
            {table
              ? `Adds a sheet with the totals of ${table.range}. They change when its cells do.`
              : "Select a cell in the table to summarise, then try again."}
          </DialogDescription>
        </DialogHeader>
        {table && choice && (
          <form
            className="sht-data-options"
            onSubmit={(event) => {
              event.preventDefault();
              try {
                const { name, cells, leftOut } = summarySheet(table, choice);
                if (!engine?.addSheet?.(name, cells)) {
                  setError("This spreadsheet can't be changed right now.");
                  return;
                }
                onClose();
                if (leftOut)
                  toast(
                    leftOut === 1
                      ? "1 row had nothing to group it by, so it was left out."
                      : `${leftOut} rows had nothing to group them by, so they were left out.`,
                  );
              } catch (failure) {
                setError((failure as Error).message);
              }
            }}
          >
            <label htmlFor="sht-summary-by">One row for each</label>
            <select
              id="sht-summary-by"
              value={choice.by}
              onChange={(event) => change({ by: Number(event.target.value) })}
            >
              {columns}
            </select>
            <label htmlFor="sht-summary-across">One column for each</label>
            <select
              id="sht-summary-across"
              value={choice.across ?? NONE}
              onChange={({ target: { value } }) =>
                change({ across: value === NONE ? undefined : Number(value) })
              }
            >
              <option value={NONE}>Nothing, only totals</option>
              {columns}
            </select>
            <label htmlFor="sht-summary-kind">Show</label>
            <select
              id="sht-summary-kind"
              value={choice.kind}
              onChange={(event) => change({ kind: event.target.value as SummaryKind })}
            >
              {Object.entries(summaryKinds).map(([kind, label]) => (
                <option key={kind} value={kind}>
                  {label}
                </option>
              ))}
            </select>
            {choice.kind !== "count" && (
              <>
                <label htmlFor="sht-summary-value">Of</label>
                <select
                  id="sht-summary-value"
                  value={choice.value}
                  onChange={(event) => change({ value: Number(event.target.value) })}
                >
                  {columns}
                </select>
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <Button type="submit">Add the summary</Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
