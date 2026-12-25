// AUTHORED-BY Claude Opus 5.6
"use client";
// The data tools' place in the editor: their menu entries, dialogs and side panels.
import { Button, toast } from "@jeswr/suite-ui";
import { Table2 } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import type { SheetEngine } from "../lib/contract";
import type { ToolResult } from "../lib/data/contract";
import { RemoveDuplicates, SplitText } from "./clean-dialogs";
import { ColumnStatsPanel } from "./column-stats";
import { DropdownDialog } from "./dropdown-dialog";
import { NamedRanges } from "./named-ranges";
import { PivotPanel } from "./pivot-panel";
import type { MenuEntry } from "./sheet-data-menus";
import "./data-tools.css";

export type DataPanel = "pivot" | "stats" | "names";
type Tool = "list" | "duplicates" | "split";

const cellCount = (count: number) =>
  `${count.toLocaleString("en-GB")} ${count === 1 ? "cell" : "cells"}`;

export function useDataTools({
  engine,
  locked,
  panel,
  onPanel,
}: {
  engine: SheetEngine | null;
  /** View only, or not to be changed now. */
  locked: boolean;
  /** The side panel that is open, one of these or another. */
  panel: string | undefined;
  onPanel(panel: DataPanel | undefined): void;
}): { insert: MenuEntry[]; data: MenuEntry[]; tools: ReactNode } {
  const [dialog, setDialog] = useState<Tool>();
  /** Counts the times a panel was asked for, so that it starts from the cells selected then. */
  const [asked, setAsked] = useState(0);
  const [onPivot, setOnPivot] = useState(false);
  const data = engine?.data;
  useEffect(() => {
    const look = () => setOnPivot(!!data?.chosenPivot());
    look();
    const stops = [engine?.onSelection?.(look), engine?.onValuesChange?.(look)];
    return () => {
      for (const stop of stops) stop?.();
    };
  }, [engine, data]);
  const open = (next: DataPanel) => () => {
    setAsked((count) => count + 1);
    onPanel(next);
  };
  const say = <T extends object>(
    result: ToolResult<T> | undefined,
    done: (result: T) => string,
  ) => {
    if (!result) return;
    if (result.status === "blocked") toast.error(result.reason);
    else toast(done(result));
  };
  const close = () => {
    onPanel(undefined);
    engine?.focus?.();
  };
  const off = locked || !data;
  const insert: MenuEntry[] = [
    {
      label: onPivot ? "Edit pivot table" : "Pivot table",
      after: true,
      disabled: off,
      run: open("pivot"),
    },
    {
      label: "Checkbox",
      inGrid: true,
      disabled: off,
      run: () => {
        const result = data?.addCheckboxes();
        // The boxes are there to see.
        if (result?.status === "blocked") toast.error(result.reason);
      },
    },
    { label: "Drop-down…", after: true, disabled: off, run: () => setDialog("list") },
  ];
  const entries: MenuEntry[] = [
    {
      label: "Remove duplicates…",
      after: true,
      disabled: off,
      run: () => setDialog("duplicates"),
    },
    {
      label: "Trim whitespace",
      inGrid: true,
      disabled: off,
      run: () =>
        say(data?.trimSpaces(), ({ cells }) =>
          cells ? `Trimmed ${cellCount(cells)}` : "There were no extra spaces to remove",
        ),
    },
    {
      label: "Split text to columns…",
      after: true,
      disabled: off,
      run: () => setDialog("split"),
    },
    null,
    { label: "Column stats", after: true, disabled: !data, run: open("stats") },
    { label: "Named ranges", after: true, disabled: !data, run: open("names") },
  ];
  const shut = () => setDialog(undefined);
  const tools = engine && data && (
    <>
      {dialog === "list" && <DropdownDialog engine={engine} data={data} onClose={shut} />}
      {dialog === "duplicates" && <RemoveDuplicates engine={engine} data={data} onClose={shut} />}
      {dialog === "split" && <SplitText engine={engine} data={data} onClose={shut} />}
      {panel === "pivot" && (
        <PivotPanel key={asked} engine={engine} data={data} readOnly={locked} onClose={close} />
      )}
      {panel === "stats" && <ColumnStatsPanel engine={engine} data={data} onClose={close} />}
      {panel === "names" && (
        <NamedRanges engine={engine} data={data} readOnly={locked} onClose={close} />
      )}
      {onPivot && !locked && panel === undefined && (
        <Button className="sht-pivot-edit" variant="secondary" size="sm" onClick={open("pivot")}>
          <Table2 aria-hidden="true" />
          Edit pivot table
        </Button>
      )}
    </>
  );
  return { insert, data: entries, tools };
}
