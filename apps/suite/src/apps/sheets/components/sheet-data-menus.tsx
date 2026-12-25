// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@jeswr/suite-ui";
import { type Ref, useEffect, useRef, useState } from "react";
import { useLook } from "../hooks/use-look";
import { behindWindow, typedElsewhere, useSheetShortcuts } from "../hooks/use-shortcuts";
import { commandMenus } from "../lib/command-menus";
import type { SheetEngine, SortChoice, SortScope } from "../lib/contract";
import { FIND_KEYS, onMac, pressed } from "../lib/shortcuts";
import { FormatDialog, type FormatDialogName } from "./format-panels";
import { MenuBar, type MenuEntry, type NamedMenu } from "./menu-bar";
import { ShortcutsDialog } from "./shortcuts-dialog";

export type { MenuEntry } from "./menu-bar";

/**
 * The editor's menus: one bar on a wide screen, one button on a phone. The toolbar holds what a
 * person reaches for most; every other command is here, by name.
 */
export function DataMenus({
  engine,
  locked,
  viewOnly = false,
  comments = true,
  file = [],
  insert = [],
  view = [],
  data = [],
  compact = false,
  fileDisabled = false,
  fileTrigger,
}: {
  engine: SheetEngine | null;
  locked: boolean;
  /** For good: the list of shortcuts holds only a reader's. */
  viewOnly?: boolean;
  /** Whether this person can comment. */
  comments?: boolean;
  /** The editor's own entries: File, side panels to show, and what else to insert. */
  file?: MenuEntry[];
  view?: MenuEntry[];
  insert?: MenuEntry[];
  data?: MenuEntry[];
  /** While the spreadsheet is opening or a File command runs. */
  fileDisabled?: boolean;
  /** A phone: one menu holds them all. */
  compact?: boolean;
  /** Where focus returns after a dialog that File opened. */
  fileTrigger?: Ref<HTMLButtonElement>;
}) {
  const [sorting, setSorting] = useState(false);
  const [choices, setChoices] = useState<SortChoice[]>([]);
  const [scope, setScope] = useState<SortScope>("table");
  const [column, setColumn] = useState(0);
  const [ascending, setAscending] = useState(true);
  const [header, setHeader] = useState(true);
  const [error, setError] = useState<string>();
  const choose = (choice: SortChoice | undefined) => {
    if (!choice) return;
    setScope(choice.scope);
    setHeader(choice.header);
    setColumn(choice.column);
  };
  const openSort = (first = true) => {
    const found = engine?.sortChoices?.() ?? [];
    setChoices(found);
    choose(found[0]);
    setAscending(first);
    setError(undefined);
    setSorting(true);
  };
  const latest = useRef(openSort);
  latest.current = openSort;
  useEffect(
    () => engine?.onSortRequest?.((request) => latest.current(request.ascending)),
    [engine],
  );
  const choice = choices.find((each) => each.scope === scope);
  const notes = header ? choice?.withHeader : choice?.withoutHeader;
  useEffect(() => {
    if (!engine) return;
    const mac = onMac();
    const shortcut = (event: KeyboardEvent) => {
      const find = pressed(FIND_KEYS, event, mac);
      const link = pressed("Mod+K", event, mac);
      if (!find && !link && !pressed("Mod+F", event, mac)) return;
      const target = event.target instanceof Element ? event.target : undefined;
      // Find in the grid; preserve browser Find outside the spreadsheet canvas.
      if (!find && !target?.closest(".sht-univer")) return;
      if (link && target && typedElsewhere(target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (link) {
        if (!locked) void engine.editLink?.();
      } else if (!behindWindow()) void engine.findReplace?.();
    };
    document.addEventListener("keydown", shortcut, true);
    return () => document.removeEventListener("keydown", shortcut, true);
  }, [engine, locked]);
  const look = useLook(engine);
  const [format, setFormat] = useState<FormatDialogName>();
  const [help, setHelp] = useState(false);
  useSheetShortcuts(engine, { locked, help: () => setHelp(true) });
  const commands = commandMenus({
    engine,
    look,
    locked,
    view,
    insert,
    format: setFormat,
    help: () => setHelp(true),
  });
  const menus: NamedMenu[] = [
    { name: "File", entries: file },
    ...commands.slice(0, -1),
    {
      name: "Data",
      entries: [
        {
          label: "Sort range",
          run: () => openSort(),
          disabled: locked,
        },
        {
          label: look?.filtered ? "Remove filter" : "Create a filter",
          run: () => engine?.toggleFilter?.(),
        },
        { label: "Clear filter", run: () => engine?.clearFilter?.(), disabled: !look?.filtered },
        null,
        ...data,
        ...(data.length > 0 ? [null] : []),
        {
          label: "Data validation…",
          run: () => engine?.run?.("dataValidation"),
          disabled: locked,
          inGrid: true,
        },
      ],
    },
    ...commands.slice(-1),
  ];
  return (
    <>
      <MenuBar
        menus={menus}
        engine={engine}
        compact={compact}
        fileDisabled={fileDisabled}
        fileTrigger={fileTrigger}
      />
      <FormatDialog
        open={format}
        onClose={() => setFormat(undefined)}
        engine={engine}
        look={look}
      />
      <ShortcutsDialog
        open={help}
        onOpenChange={setHelp}
        onClosed={() => engine?.focus?.()}
        viewOnly={viewOnly}
        comments={comments}
      />
      <Dialog open={sorting} onOpenChange={setSorting}>
        <DialogContent
          // Back to the cells, where Ctrl+Z undoes the sort.
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            engine?.focus?.();
          }}
        >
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
              if (locked) return;
              const result = engine?.sortRange?.({ scope, column, ascending, header });
              if (result?.status === "sorted") setSorting(false);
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
                      checked={each.scope === scope}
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
            <label htmlFor="sht-sort-column">Sort by</label>
            <select
              id="sht-sort-column"
              value={column}
              onChange={(event) => setColumn(Number(event.target.value))}
            >
              {choice?.columns.map(({ index, letter, heading }) => (
                <option key={index} value={index}>
                  {header && heading ? `${heading} (column ${letter})` : `Column ${letter}`}
                </option>
              ))}
            </select>
            <label htmlFor="sht-sort-direction">Order</label>
            <select
              id="sht-sort-direction"
              value={ascending ? "asc" : "desc"}
              onChange={(event) => setAscending(event.target.value === "asc")}
            >
              <option value="asc">A–Z, smallest first</option>
              <option value="desc">Z–A, largest first</option>
            </select>
            <label className="sht-sort-header">
              <input
                type="checkbox"
                checked={header}
                onChange={(event) => setHeader(event.target.checked)}
              />
              Data has a header row
            </label>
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
            <Button type="submit" disabled={locked}>
              Sort
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
