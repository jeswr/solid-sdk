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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@jeswr/suite-ui";
import { ArrowLeft, ChevronRight, Menu as MenuIcon } from "lucide-react";
import Link from "next/link";
import { type ReactElement, type ReactNode, type Ref, useEffect, useRef, useState } from "react";
import type { SheetEngine } from "../lib/contract";
import { NUMBER_FORMATS, type NumberFormat, type SheetAction } from "../lib/engine/commands";
import { columnToIndex } from "../lib/refs/notation";

/** One entry of a menu; `null` draws a line between groups. */
export type MenuEntry = {
  label: string;
  /** Leave out for a link. */
  run?: () => unknown;
  href?: string;
  disabled?: boolean | undefined;
  keys?: string;
  /** Works on the cells, which take the keyboard back first. */
  inGrid?: boolean;
  /** Moves the keyboard somewhere itself, so it runs once the menu has closed. */
  after?: boolean;
} | null;

const ZOOMS = [50, 75, 100, 125, 150, 200];

/** Run what was chosen once the menu has closed and let go of the keyboard. */
type Choose = (entry: NonNullable<MenuEntry>) => void;

function Entries({ entries, choose }: { entries: MenuEntry[]; choose: Choose }) {
  return entries.map((entry, index) =>
    entry === null ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: a separator has no state or name
      <DropdownMenuSeparator key={index} />
    ) : entry.href ? (
      <DropdownMenuItem key={entry.label} asChild>
        <Link href={entry.href}>{entry.label}</Link>
      </DropdownMenuItem>
    ) : (
      <DropdownMenuItem
        key={entry.label}
        disabled={entry.disabled ?? false}
        aria-keyshortcuts={entry.keys?.replace("Ctrl", "Control")}
        data-keys={entry.keys}
        onSelect={() => (entry.inGrid || entry.after ? choose(entry) : void entry.run?.())}
      >
        {entry.label}
      </DropdownMenuItem>
    ),
  );
}

/** One menu's button and list. Commands on the cells give the keyboard back to the cells. */
function Menu({
  trigger,
  align,
  engine,
  children,
}: {
  trigger: ReactElement;
  align: "start" | "end";
  engine: SheetEngine | null;
  children: (choose: Choose) => ReactNode;
}) {
  const chosen = useRef<NonNullable<MenuEntry>>(undefined);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        className="sht-menu"
        onCloseAutoFocus={(event) => {
          const entry = chosen.current;
          chosen.current = undefined;
          if (!entry) return;
          event.preventDefault();
          if (entry.inGrid) engine?.focus?.();
          void entry.run?.();
        }}
      >
        {children((entry) => {
          chosen.current = entry;
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A phone's one menu: choose a section, then a command. */
function Sections({
  menus,
  choose,
}: {
  menus: { name: string; entries: MenuEntry[] }[];
  choose: Choose;
}) {
  const [section, setSection] = useState<string>();
  const list = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: focus follows each change of section
  useEffect(() => {
    // The item that had focus is gone, so the keyboard moves to the new list.
    if (moved.current) list.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [section]);
  const show = (next?: string) => (event: Event) => {
    event.preventDefault();
    moved.current = true;
    setSection(next);
  };
  const current = menus.find(({ name }) => name === section);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of menu items, not of form fields
    <div ref={list} role="group" aria-label={section ?? "Menus"}>
      {current ? (
        <>
          <DropdownMenuItem onSelect={show()}>
            <ArrowLeft aria-hidden="true" className="suite-rtl-mirror" />
            All menus
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <Entries entries={current.entries} choose={choose} />
        </>
      ) : (
        menus.map(({ name }) => (
          <DropdownMenuItem key={name} className="sht-menu-section" onSelect={show(name)}>
            {name}
            <ChevronRight aria-hidden="true" className="suite-rtl-mirror" />
          </DropdownMenuItem>
        ))
      )}
    </div>
  );
}

/**
 * The editor's menus: one bar on a wide screen, one button on a phone. The toolbar holds what a
 * person reaches for most; every other command is here, by name.
 */
export function DataMenus({
  engine,
  locked,
  file = [],
  insert = [],
  view = [],
  compact = false,
  fileDisabled = false,
  fileTrigger,
}: {
  engine: SheetEngine | null;
  locked: boolean;
  /** The editor's own entries: File, side panels to show, and what else to insert. */
  file?: MenuEntry[];
  view?: MenuEntry[];
  insert?: MenuEntry[];
  /** While the spreadsheet is opening or a File command runs. */
  fileDisabled?: boolean;
  /** A phone: one menu holds them all. */
  compact?: boolean;
  /** Where focus returns after a dialog that File opened. */
  fileTrigger?: Ref<HTMLButtonElement>;
}) {
  const [sorting, setSorting] = useState(false);
  const [scope, setScope] = useState<"range" | "sheet">("range");
  const [column, setColumn] = useState("A");
  const [ascending, setAscending] = useState(true);
  const [header, setHeader] = useState(true);
  const [filtered, setFiltered] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (!engine) return;
    const refresh = () => setFiltered(engine.hasFilter?.() ?? false);
    refresh();
    const values = engine.onValuesChange?.(refresh);
    const selection = engine.onSelection?.(refresh);
    return () => {
      values?.();
      selection?.();
    };
  }, [engine]);
  useEffect(() => {
    if (!engine) return;
    const shortcut = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (!["h", "f", "k"].includes(event.key.toLowerCase())) return;
      // Find in the grid; preserve browser Find outside the spreadsheet canvas.
      if (
        ["f", "k"].includes(event.key.toLowerCase()) &&
        !(event.target instanceof Element && event.target.closest(".sht-univer"))
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key.toLowerCase() === "k") {
        if (!locked) void engine.editLink?.();
      } else void engine.findReplace?.();
    };
    document.addEventListener("keydown", shortcut, true);
    return () => document.removeEventListener("keydown", shortcut, true);
  }, [engine, locked]);
  const command = (label: string, action: SheetAction, keys?: string): MenuEntry => ({
    label,
    run: () => engine?.run?.(action),
    disabled: locked,
    inGrid: true,
    ...(keys && { keys }),
  });
  const menus: { name: string; entries: MenuEntry[] }[] = [
    { name: "File", entries: file },
    {
      name: "Edit",
      entries: [
        command("Undo", "undo", "Ctrl+Z"),
        command("Redo", "redo", "Ctrl+Y"),
        null,
        {
          label: "Find and replace",
          run: () => engine?.findReplace?.(),
          keys: "Ctrl+F",
          // After the menu has closed, or the menu's button takes focus back from the search box.
          inGrid: true,
        },
        {
          label: "Insert or edit link",
          run: () => engine?.editLink?.(),
          disabled: locked,
          keys: "Ctrl+K",
          inGrid: true,
        },
        command("Clear formatting", "clearFormatting"),
      ],
    },
    {
      name: "View",
      entries: [
        ...view,
        ...(view.length > 0 ? [null] : []),
        command("Freeze first row", "freezeRow"),
        command("Freeze first column", "freezeColumn"),
        command("Freeze up to selection", "freezeSelection"),
        command("Unfreeze", "unfreeze"),
        null,
        command("Show or hide gridlines", "gridlines"),
        null,
        ...ZOOMS.map((zoom) => ({
          label: `Zoom ${zoom}%`,
          run: () => engine?.setZoom?.(zoom / 100),
          inGrid: true,
        })),
      ],
    },
    {
      name: "Insert",
      entries: [
        ...insert,
        ...(insert.length > 0 ? [null] : []),
        command("Row above", "rowAbove"),
        command("Row below", "rowBelow"),
        command("Column left", "columnLeft"),
        command("Column right", "columnRight"),
        command("New sheet", "newSheet"),
        null,
        command("Sum", "sum"),
        command("Average", "average"),
        command("Count", "count"),
        command("Smallest value", "min"),
        command("Largest value", "max"),
        command("More functions…", "moreFunctions"),
      ],
    },
    {
      name: "Format",
      entries: [
        command("Bold", "bold", "Ctrl+B"),
        command("Italic", "italic", "Ctrl+I"),
        command("Underline", "underline", "Ctrl+U"),
        command("Strikethrough", "strikethrough"),
        null,
        ...(Object.keys(NUMBER_FORMATS) as NumberFormat[]).map((format) => ({
          label: format,
          run: () => engine?.setNumberFormat?.(format),
          inGrid: true,
          disabled: locked,
        })),
        command("More decimal places", "moreDecimals"),
        command("Fewer decimal places", "fewerDecimals"),
        command("More number formats…", "numberFormats"),
        null,
        command("Align left", "alignLeft"),
        command("Align centre", "alignCentre"),
        command("Align right", "alignRight"),
        null,
        command("Wrap text", "wrapText"),
        command("Let text overflow", "overflowText"),
        command("Merge cells", "merge"),
        command("Unmerge cells", "unmerge"),
        null,
        command("Conditional formatting…", "conditionalFormatting"),
      ],
    },
    {
      name: "Data",
      entries: [
        {
          label: "Sort range",
          run: () => {
            setError(undefined);
            setSorting(true);
          },
          disabled: locked,
        },
        {
          label: filtered ? "Remove filter" : "Create a filter",
          run: async () => {
            await engine?.toggleFilter?.();
            setFiltered(engine?.hasFilter?.() ?? false);
          },
        },
        { label: "Clear filter", run: () => engine?.clearFilter?.(), disabled: !filtered },
        null,
        command("Data validation…", "dataValidation"),
      ],
    },
  ];
  const shown = menus.filter(({ entries }) => entries.length > 0);
  return (
    <>
      {compact ? (
        <Menu
          align="end"
          engine={engine}
          trigger={
            <Button ref={fileTrigger} variant="ghost" size="icon" disabled={fileDisabled}>
              <MenuIcon aria-hidden="true" />
              <span className="sr-only">Menu</span>
            </Button>
          }
        >
          {(choose) => <Sections menus={shown} choose={choose} />}
        </Menu>
      ) : (
        <nav className="sht-menubar" aria-label="Spreadsheet menus">
          {shown.map(({ name, entries }) => (
            <Menu
              key={name}
              align="start"
              engine={engine}
              trigger={
                <Button
                  ref={name === "File" ? fileTrigger : undefined}
                  variant="ghost"
                  size="sm"
                  disabled={name === "File" ? fileDisabled : !engine}
                >
                  {name}
                </Button>
              }
            >
              {(choose) => <Entries entries={entries} choose={choose} />}
            </Menu>
          ))}
        </nav>
      )}
      <Dialog open={sorting} onOpenChange={setSorting}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Sort range</DialogTitle>
            <DialogDescription>
              Sort cell contents by a column. Comments and chart ranges stay at their cell
              addresses.
            </DialogDescription>
          </DialogHeader>
          <form
            className="sht-data-options"
            onSubmit={(event) => {
              event.preventDefault();
              if (locked) return;
              try {
                const index = columnToIndex(column.toUpperCase());
                const result = engine?.sortRange?.({
                  scope,
                  column: index - 1,
                  ascending,
                  header,
                });
                if (!result) throw new Error("Sort unavailable");
                if (result.status === "blocked") setError(result.reason);
                else setSorting(false);
              } catch {
                setError("Select a range with data and enter a column within it.");
              }
            }}
          >
            <label htmlFor="sht-sort-scope">Sort</label>
            <select
              id="sht-sort-scope"
              value={scope}
              onChange={(event) => setScope(event.target.value as "range" | "sheet")}
            >
              <option value="range">Selected range</option>
              <option value="sheet">Whole sheet</option>
            </select>
            <label htmlFor="sht-sort-column">Column</label>
            <input
              id="sht-sort-column"
              value={column}
              onChange={(event) => setColumn(event.target.value)}
              placeholder="A"
            />
            <label htmlFor="sht-sort-direction">Order</label>
            <select
              id="sht-sort-direction"
              value={ascending ? "asc" : "desc"}
              onChange={(event) => setAscending(event.target.value === "asc")}
            >
              <option value="asc">A–Z</option>
              <option value="desc">Z–A</option>
            </select>
            <label>
              <input
                type="checkbox"
                checked={header}
                onChange={(event) => setHeader(event.target.checked)}
              />
              Data has a header row
            </label>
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
