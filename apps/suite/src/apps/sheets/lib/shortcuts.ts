// AUTHORED-BY Claude Opus 5.6
/**
 * The keys that work in a spreadsheet: ours, which `run`, and the engine's own, listed so that
 * they can be found. "Mod" is Ctrl, or Command on a Mac.
 */
import type { SheetEngine } from "./contract";
import { numberFormats } from "./engine/number-formats";

export interface SheetShortcut {
  group: "Edit" | "Format" | "Move and select" | "Rows, columns and sheets" | "While typing";
  /** Other keys for the same thing follow a space and "or". */
  keys: string;
  label: string;
  /** Left out for the engine's own keys. */
  run?: (engine: SheetEngine) => unknown;
  /** Works in a view-only spreadsheet too. */
  reads?: true;
}

const format = (pick: (formats: ReturnType<typeof numberFormats>) => string) => (e: SheetEngine) =>
  e.setNumberFormat?.(pick(numberFormats()));
const whole = (engine: SheetEngine) => engine.look?.()?.whole;

export const SHORTCUTS: readonly SheetShortcut[] = [
  { group: "Edit", keys: "Mod+Z", label: "Undo" },
  { group: "Edit", keys: "Mod+Y", label: "Redo" },
  { group: "Edit", keys: "Mod+X", label: "Cut" },
  { group: "Edit", keys: "Mod+C", label: "Copy" },
  { group: "Edit", keys: "Mod+V", label: "Paste" },
  {
    group: "Edit",
    keys: "Mod+Shift+V",
    label: "Paste values only",
    run: (engine) => engine.run?.("pasteValues"),
  },
  { group: "Edit", keys: "F4", label: "Repeat the last change" },
  { group: "Edit", keys: "Delete", label: "Delete values" },
  { group: "Edit", keys: "Mod+D", label: "Copy the first cell down" },
  { group: "Edit", keys: "Mod+R", label: "Copy the first cell right" },
  { group: "Edit", keys: "Mod+F", label: "Find", reads: true },
  { group: "Edit", keys: "Mod+H", label: "Find and replace", reads: true },
  { group: "Edit", keys: "Mod+K", label: "Insert or edit link" },
  { group: "Edit", keys: "Mod+Alt+M", label: "Comment" },
  {
    group: "Edit",
    keys: "Mod+;",
    label: "Today's date",
    run: (engine) => engine.insertNow?.("date"),
  },
  {
    group: "Edit",
    keys: "Mod+Shift+;",
    label: "The time now",
    run: (engine) => engine.insertNow?.("time"),
  },
  { group: "Edit", keys: "Alt+=", label: "Add up the numbers above" },

  { group: "Format", keys: "Mod+B", label: "Bold" },
  { group: "Format", keys: "Mod+I", label: "Italic" },
  { group: "Format", keys: "Mod+U", label: "Underline" },
  { group: "Format", keys: "Mod+Shift+X", label: "Strikethrough" },
  { group: "Format", keys: "Mod+Shift+.", label: "Bigger text" },
  { group: "Format", keys: "Mod+Shift+,", label: "Smaller text" },
  {
    group: "Format",
    keys: "Mod+Shift+E",
    label: "Align centre",
    run: (engine) => engine.run?.("alignCentre"),
  },
  {
    group: "Format",
    keys: "Mod+Shift+R",
    label: "Align right",
    run: (engine) => engine.run?.("alignRight"),
  },
  {
    group: "Format",
    keys: "Mod+\\",
    label: "Clear formatting",
    run: (engine) => engine.run?.("clearFormatting"),
  },
  {
    group: "Format",
    keys: "Mod+Shift+1",
    label: "Show as a number",
    run: format(({ number }) => number),
  },
  {
    group: "Format",
    keys: "Mod+Shift+2",
    label: "Show as a time",
    run: format(({ time }) => time),
  },
  {
    group: "Format",
    keys: "Mod+Shift+3",
    label: "Show as a date",
    run: format(({ date }) => date),
  },
  {
    group: "Format",
    keys: "Mod+Shift+4",
    label: "Show as money",
    run: format(({ currency }) => currency.pattern),
  },
  {
    group: "Format",
    keys: "Mod+Shift+5",
    label: "Show as a percentage",
    run: format(({ percent }) => percent),
  },
  {
    group: "Format",
    keys: "Mod+Shift+6",
    label: "Show in scientific notation",
    run: format(({ scientific }) => scientific),
  },

  { group: "Move and select", keys: "Enter", label: "Edit the cell, or go down after typing" },
  { group: "Move and select", keys: "Tab", label: "Go right" },
  { group: "Move and select", keys: "Shift+Tab", label: "Go left" },
  { group: "Move and select", keys: "Mod+Arrow", label: "Go to the edge of the data" },
  { group: "Move and select", keys: "Shift+Arrow", label: "Select more cells" },
  { group: "Move and select", keys: "Mod+Shift+Arrow", label: "Select to the edge of the data" },
  { group: "Move and select", keys: "Mod+A", label: "Select all" },
  {
    group: "Move and select",
    keys: "Ctrl+Space",
    label: "Select the whole column",
    run: (engine) => engine.selectWhole?.("columns"),
    reads: true,
  },
  {
    group: "Move and select",
    keys: "Shift+Space",
    label: "Select the whole row",
    run: (engine) => engine.selectWhole?.("rows"),
    reads: true,
  },

  {
    group: "Rows, columns and sheets",
    keys: "Mod+Alt+=",
    label: "Insert as many rows as are selected (or columns)",
    run: (engine) => {
      const look = engine.look?.();
      if (!look || look.whole === "sheet") return;
      return engine.change?.(
        look.whole === "columns"
          ? { kind: "insertColumns", side: "left", count: look.columns }
          : { kind: "insertRows", side: "above", count: look.rows },
      );
    },
  },
  {
    group: "Rows, columns and sheets",
    keys: "Mod+Alt+-",
    label: "Delete the selected rows (or columns)",
    run: (engine) => engine.run?.(whole(engine) === "columns" ? "deleteColumns" : "deleteRows"),
  },
  { group: "Rows, columns and sheets", keys: "Mod+9", label: "Hide rows" },
  { group: "Rows, columns and sheets", keys: "Mod+Shift+0", label: "Hide columns" },
  { group: "Rows, columns and sheets", keys: "Mod+Shift+L", label: "Create or remove a filter" },
  {
    group: "Rows, columns and sheets",
    keys: "Mod+Shift+PageDown",
    label: "Next sheet",
    run: (engine) => engine.stepSheet?.(1),
    reads: true,
  },
  {
    group: "Rows, columns and sheets",
    keys: "Mod+Shift+PageUp",
    label: "Previous sheet",
    run: (engine) => engine.stepSheet?.(-1),
    reads: true,
  },
  { group: "Rows, columns and sheets", keys: "Mod+=", label: "Zoom in" },
  { group: "Rows, columns and sheets", keys: "Mod+-", label: "Zoom out" },
  { group: "Rows, columns and sheets", keys: "Mod+0", label: "Zoom to 100%" },

  { group: "While typing", keys: "F2", label: "Edit what the cell holds" },
  { group: "While typing", keys: "Alt+Enter", label: "New line in the cell" },
  { group: "While typing", keys: "F4", label: "Keep a row or column fixed in a formula ($A$1)" },
  { group: "While typing", keys: "Escape", label: "Leave the cell as it was" },
];

/** Opens the list of them. */
export const HELP_KEYS = "Mod+/";

/** Where a key sits, for those whose character changes with Shift or the keyboard's language. */
const CODES: Record<string, string> = {
  ";": "Semicolon",
  "\\": "Backslash",
  "/": "Slash",
  "=": "Equal",
  "-": "Minus",
  Space: "Space",
};

type KeyPress = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">;

export function pressed(keys: string, event: KeyPress, mac: boolean): boolean {
  const parts = keys.split("+");
  // "Mod+=" and "Mod+-" end in the key itself.
  const key = parts.at(-1) as string;
  const mod = parts.includes("Mod");
  const ctrl = parts.includes("Ctrl") || (mod && !mac);
  if (
    event.ctrlKey !== ctrl ||
    event.metaKey !== (mod && mac) ||
    event.shiftKey !== parts.includes("Shift") ||
    event.altKey !== parts.includes("Alt")
  )
    return false;
  const code = CODES[key] ?? (/^\d$/.test(key) ? `Digit${key}` : undefined);
  return event.key.toLowerCase() === key.toLowerCase() || (!!code && event.code === code);
}

export const onMac = () => /Mac|iPhone|iPad/.test(navigator.platform);

const MAC: Record<string, string> = {
  Mod: "⌘",
  Ctrl: "⌃",
  Alt: "⌥",
  Shift: "⇧",
};

/** Keys as the person's keyboard names them: "Ctrl+Shift+V", or "⇧⌘V" on a Mac. */
export function keyText(keys: string, mac: boolean): string {
  const parts = keys.split("+");
  if (!mac) return parts.map((part) => (part === "Mod" ? "Ctrl" : part)).join("+");
  const signs = ["Ctrl", "Alt", "Shift", "Mod"].filter((sign) => parts.includes(sign));
  return `${signs.map((sign) => MAC[sign]).join("")}${parts.at(-1)}`;
}

/** The same for `aria-keyshortcuts`. */
export const ariaKeys = (keys: string, mac: boolean) =>
  keys.replace("Mod", mac ? "Meta" : "Control").replace("Ctrl", "Control");
