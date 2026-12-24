// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useRef } from "react";
import type { SheetEngine } from "../lib/contract";
import { HELP_KEYS, onMac, pressed, SHORTCUTS } from "../lib/shortcuts";

/** The grid, and the engine's cell editor, which has the keyboard while cells are selected. */
const GRID = '.sht-univer, .sht-toolbar, [data-u-comp="editor"]';

/** Our keys, taken before the engine and the browser see them. Never while a cell is being typed in. */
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
        latest.current.help();
        return;
      }
      if (!engine || !(event.target instanceof Element) || !event.target.closest(GRID)) return;
      const shortcut = SHORTCUTS.find((each) => each.run && pressed(each.keys, event, mac));
      if (!shortcut || engine.isEditing?.()) return;
      take(event);
      if (!latest.current.locked || shortcut.reads) void shortcut.run?.(engine);
    };
    document.addEventListener("keydown", keydown, true);
    return () => document.removeEventListener("keydown", keydown, true);
  }, [engine]);
}
