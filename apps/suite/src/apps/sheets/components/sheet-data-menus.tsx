// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
"use client";

import { type Ref, useCallback, useEffect, useState } from "react";
import { useLook } from "../hooks/use-look";
import { behindWindow, typedElsewhere, useSheetShortcuts } from "../hooks/use-shortcuts";
import { commandMenus } from "../lib/command-menus";
import type { SheetEngine } from "../lib/contract";
import { FIND_KEYS, onMac, pressed } from "../lib/shortcuts";
import { FormatDialog, type FormatDialogName } from "./format-panels";
import { MenuBar, type MenuEntry, type NamedMenu } from "./menu-bar";
import { ShortcutsDialog } from "./shortcuts-dialog";
import { SortDialog } from "./sort-dialog";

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
  const [ascending, setAscending] = useState(true);
  const openSort = useCallback((first = true) => {
    setAscending(first);
    setSorting(true);
  }, []);
  useEffect(
    () => engine?.onSortRequest?.((request) => openSort(request.ascending)),
    [engine, openSort],
  );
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
      <SortDialog
        open={sorting}
        onOpenChange={setSorting}
        engine={engine}
        locked={locked}
        ascending={ascending}
      />
    </>
  );
}
