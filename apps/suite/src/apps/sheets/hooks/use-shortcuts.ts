// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useRef } from "react";
import type { SheetEngine } from "../lib/contract";
import { HELP_KEYS, onMac, pressed, SHORTCUTS } from "../lib/shortcuts";

/** The grid, and the engine's cell editor, which has the keyboard while cells are selected. */
const GRID = '.sht-univer, .sht-toolbar, [data-u-comp="editor"]';
/**
 * What keeps its keys to itself: charts, and any field that isn't a cell or the formula bar. The
 * engine's own panels have such fields, and so do its name box and a sheet's tab being renamed.
 */
const ELSEWHERE = `.sht-chart-layer, :is(input, textarea, select, [contenteditable]:not([contenteditable="false"])):not(${[
  "DOCS_NORMAL",
  "DOCS_FORMULA_BAR",
]
  .map((name) => `[id="__editor___INTERNAL_EDITOR__${name}"]`)
  .join(", ")})`;
/** Another window in front of the spreadsheet. The engine's own one for finding stays beside it. */
const WINDOW = ':is([role="dialog"], [role="alertdialog"]):not([class*="univer-"])';

export const typedElsewhere = (target: Element) => target.closest(ELSEWHERE) !== null;
export const behindWindow = () => document.querySelector(WINDOW) !== null;

/** Our keys, taken before the browser sees them. Never while a cell is being typed in. */
export function useSheetShortcuts(
  engine: SheetEngine | null,
  { locked, help }: { locked: boolean; help: () => void },
): void {
  const latest = useRef({ locked, help });
  latest.current = { locked, help };
  useEffect(() => {
    const mac = onMac();
    const take = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    const keydown = (event: KeyboardEvent) => {
      if (pressed(HELP_KEYS, event, mac)) {
        take(event);
        if (!behindWindow()) latest.current.help();
        return;
      }
      if (!engine || !(event.target instanceof Element) || !event.target.closest(GRID)) return;
      const shortcut = SHORTCUTS.find((each) => each.run && pressed(each.keys, event, mac));
      if (!shortcut || typedElsewhere(event.target) || engine.isEditing?.()) return;
      take(event);
      if (!latest.current.locked || shortcut.reads) void shortcut.run?.(engine);
    };
    document.addEventListener("keydown", keydown, true);
    return () => document.removeEventListener("keydown", keydown, true);
  }, [engine]);
}
