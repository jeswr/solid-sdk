// AUTHORED-BY Claude Opus 5.6
/** Edit, View, Insert, Format and Help: every command on the cells, by name. */
import { toast } from "@jeswr/suite-ui";
import type { FormatDialogName } from "../components/format-panels";
import type { MenuEntry, NamedMenu } from "../components/menu-bar";
import type { SheetEngine } from "./contract";
import type { CellLook } from "./engine/bar";
import type { SheetAction, SheetChange } from "./engine/commands";
import { numberFormats } from "./engine/number-formats";
import { FIND_KEYS, HELP_KEYS, paste } from "./shortcuts";

export const FONT_SIZES = [8, 9, 10, 11, 12, 14, 18, 24, 36];
export const ZOOMS = [50, 75, 90, 100, 125, 150, 200];
export const ROTATIONS: { label: string; degrees?: number }[] = [
  { label: "No rotation", degrees: 0 },
  { label: "Tilt up", degrees: 45 },
  { label: "Tilt down", degrees: -45 },
  { label: "Stack letters" },
  { label: "Turn up", degrees: 90 },
  { label: "Turn down", degrees: -90 },
];
export const TOTALS: { label: string; action: SheetAction }[] = [
  { label: "Sum", action: "sum" },
  { label: "Average", action: "average" },
  { label: "Count", action: "count" },
  { label: "Smallest value", action: "min" },
  { label: "Largest value", action: "max" },
];

const ONE_GROUP = "Select one group of cells first.";

/** Fill the screen with the spreadsheet, or go back to the window. */
export async function fullScreen(): Promise<void> {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen();
  } catch {
    toast.error("Your browser didn't allow full screen.");
  }
}

export function commandMenus({
  engine,
  look,
  locked,
  view,
  insert,
  format,
  help,
}: {
  engine: SheetEngine | null;
  look: CellLook | undefined;
  locked: boolean;
  /** The editor's own entries: side panels to show, and what else to insert. */
  view: MenuEntry[];
  insert: MenuEntry[];
  /** Opens a choice that needs more than a menu. */
  format: (name: FormatDialogName) => void;
  help: () => void;
}): NamedMenu[] {
  const command = (
    label: string,
    action: SheetAction,
    more: { keys?: string; disabled?: boolean; checked?: boolean } = {},
  ): MenuEntry => ({
    label,
    run: () => engine?.run?.(action),
    inGrid: true,
    ...more,
    disabled: more.disabled ?? locked,
  });
  const change = (
    label: string,
    what: SheetChange,
    more: { disabled?: boolean; checked?: boolean; reason?: string } = {},
  ): MenuEntry => ({
    label,
    run: () => engine?.change?.(what),
    inGrid: true,
    ...more,
    disabled: locked || more.disabled,
  });
  const pasting = (label: string, action: SheetAction, keys?: string): MenuEntry => ({
    label,
    run: () => paste(engine, action),
    disabled: locked,
    inGrid: true,
    ...(keys && { keys }),
  });
  const dialog = (label: string, name: FormatDialogName): MenuEntry => ({
    label,
    run: () => format(name),
    disabled: locked,
    after: true,
  });
  // Whole columns hold every row there is, which nobody means to insert or delete again.
  const everyRow = look?.whole === "columns" || look?.whole === "sheet";
  const everyColumn = look?.whole === "rows" || look?.whole === "sheet";
  const rows = everyRow ? 1 : (look?.rows ?? 1);
  const columns = everyColumn ? 1 : (look?.columns ?? 1);
  const some = (count: number, one: string) =>
    count === 1 ? one : `${count.toLocaleString()} ${one}s`;
  const first = (words: string) => words[0]?.toUpperCase() + words.slice(1);
  // The engine inserts beside one group of cells only.
  const together = (look?.groups ?? 1) > 1 ? { disabled: true, reason: ONE_GROUP } : {};
  const formats = numberFormats();
  const hidden = look?.hiddenSheets ?? [];
  return [
    {
      name: "Edit",
      entries: [
        command("Undo", "undo", { keys: "Mod+Z", disabled: locked || look?.canUndo === false }),
        command("Redo", "redo", { keys: "Mod+Y", disabled: locked || look?.canRedo === false }),
        command("Repeat", "repeat", { keys: "F4" }),
        null,
        command("Cut", "cut", { keys: "Mod+X" }),
        command("Copy", "copy", { keys: "Mod+C", disabled: !engine }),
        pasting("Paste", "paste", "Mod+V"),
        {
          label: "Paste special",
          disabled: locked,
          entries: [
            pasting("Values only", "pasteValues", "Mod+Shift+V"),
            pasting("Formatting only", "pasteFormat"),
            pasting("Formulas only", "pasteFormula"),
            pasting("Column widths only", "pasteWidths"),
          ],
        },
        null,
        {
          label: "Delete",
          disabled: locked,
          entries: [
            command("Values", "clearValues", { keys: "Delete" }),
            command(first(some(rows, "row")), "deleteRows", {
              disabled: locked || everyRow,
              keys: "Mod+Alt+-",
            }),
            command(first(some(columns, "column")), "deleteColumns", {
              disabled: locked || everyColumn,
            }),
            null,
            command("Cells, and move the rest left", "deleteCellsLeft"),
            command("Cells, and move the rest up", "deleteCellsUp"),
          ],
        },
        command("Select all", "selectAll", { keys: "Mod+A", disabled: !engine }),
        null,
        {
          label: "Find and replace",
          run: () => engine?.findReplace?.(),
          keys: FIND_KEYS,
          // After the menu has closed, or the menu's button takes focus back from the search box.
          inGrid: true,
        },
      ],
    },
    {
      name: "View",
      entries: [
        ...view,
        ...(view.length > 0 ? [null] : []),
        {
          label: "Freeze",
          disabled: locked,
          entries: [
            command("Freeze first row", "freezeRow"),
            command("Freeze first column", "freezeColumn"),
            command("Freeze up to selection", "freezeSelection"),
            command("Unfreeze", "unfreeze", { disabled: locked || look?.frozen === false }),
          ],
        },
        command("Gridlines", "gridlines", { checked: look?.gridlines ?? true }),
        {
          label: "Zoom",
          disabled: !engine,
          entries: ZOOMS.map((zoom) => ({
            label: `${zoom}%`,
            checked: look?.zoom === zoom,
            run: () => engine?.setZoom?.(zoom / 100),
            inGrid: true,
          })),
        },
        ...(hidden.length > 0
          ? [
              {
                label: "Hidden sheets",
                disabled: locked,
                entries: hidden.map(({ id, name }) => change(name, { kind: "showSheet", id })),
              },
            ]
          : []),
        ...(typeof document !== "undefined" && document.fullscreenEnabled
          ? [
              null,
              {
                label: document.fullscreenElement ? "Leave full screen" : "Full screen",
                run: fullScreen,
              },
            ]
          : []),
      ],
    },
    {
      name: "Insert",
      entries: [
        ...insert,
        ...(insert.length > 0 ? [null] : []),
        change(
          `${first(some(rows, "row"))} above`,
          { kind: "insertRows", side: "above", count: rows },
          together,
        ),
        change(
          `${first(some(rows, "row"))} below`,
          { kind: "insertRows", side: "below", count: rows },
          together,
        ),
        change(
          `${first(some(columns, "column"))} left`,
          { kind: "insertColumns", side: "left", count: columns },
          together,
        ),
        change(
          `${first(some(columns, "column"))} right`,
          { kind: "insertColumns", side: "right", count: columns },
          together,
        ),
        {
          label: "Cells",
          disabled: locked,
          entries: [
            command("Move the rest right", "insertCellsRight"),
            command("Move the rest down", "insertCellsDown"),
          ],
        },
        command("New sheet", "newSheet"),
        null,
        {
          label: "Functions",
          disabled: locked,
          entries: [
            ...TOTALS.map(({ label, action }) => command(label, action)),
            null,
            command("More functions…", "moreFunctions"),
          ],
        },
        {
          label: "Today's date",
          run: () => engine?.insertNow?.("date"),
          disabled: locked,
          inGrid: true,
          keys: "Mod+;",
        },
        {
          label: "The time now",
          run: () => engine?.insertNow?.("time"),
          disabled: locked,
          inGrid: true,
          keys: "Mod+Shift+;",
        },
      ],
    },
    {
      name: "Format",
      entries: [
        {
          label: "Number format",
          disabled: locked,
          entries: [
            ...formats.list.flatMap((group, index): MenuEntry[] => [
              ...(index > 0 ? [null] : []),
              ...group.map(({ name, pattern, example }) => ({
                label: name,
                example,
                checked: (look?.pattern ?? "") === pattern,
                run: () => engine?.setNumberFormat?.(pattern),
                inGrid: true,
                disabled: locked,
              })),
            ]),
            null,
            command("More decimal places", "moreDecimals"),
            command("Fewer decimal places", "fewerDecimals"),
            command("More number formats…", "numberFormats"),
          ],
        },
        {
          label: "Text",
          disabled: locked,
          entries: [
            command("Bold", "bold", { keys: "Mod+B", checked: look?.bold ?? false }),
            command("Italic", "italic", { keys: "Mod+I", checked: look?.italic ?? false }),
            command("Underline", "underline", {
              keys: "Mod+U",
              checked: look?.underline ?? false,
            }),
            command("Strikethrough", "strikethrough", {
              keys: "Mod+Shift+X",
              checked: look?.strikethrough ?? false,
            }),
          ],
        },
        {
          label: "Font size",
          disabled: locked,
          entries: FONT_SIZES.map((size) =>
            change(String(size), { kind: "fontSize", size }, { checked: look?.size === size }),
          ),
        },
        dialog("Text colour…", "textColour"),
        dialog("Fill colour…", "fillColour"),
        dialog("Borders…", "borders"),
        null,
        {
          label: "Align",
          disabled: locked,
          entries: [
            command("Align left", "alignLeft", {
              keys: "Mod+Shift+L",
              checked: look?.align === "left",
            }),
            command("Align centre", "alignCentre", {
              keys: "Mod+Shift+E",
              checked: look?.align === "centre",
            }),
            command("Align right", "alignRight", {
              keys: "Mod+Shift+R",
              checked: look?.align === "right",
            }),
            null,
            command("Align top", "alignTop", { checked: look?.vertical === "top" }),
            command("Align middle", "alignMiddle", { checked: look?.vertical === "middle" }),
            command("Align bottom", "alignBottom", {
              checked: (look?.vertical ?? "bottom") === "bottom",
            }),
          ],
        },
        {
          label: "Wrapping",
          disabled: locked,
          entries: [
            command("Let text overflow", "overflowText", {
              checked: (look?.wrap ?? "overflow") === "overflow",
            }),
            command("Wrap text", "wrapText", { checked: look?.wrap === "wrap" }),
            command("Clip text", "clipText", { checked: look?.wrap === "clip" }),
          ],
        },
        {
          label: "Rotation",
          disabled: locked,
          entries: ROTATIONS.map(({ label, degrees }) =>
            degrees === undefined
              ? command(label, "stackText", { checked: look?.degrees === "stacked" })
              : change(
                  label,
                  { kind: "rotate", degrees },
                  { checked: (look?.degrees ?? 0) === degrees },
                ),
          ),
        },
        {
          label: "Merge cells",
          disabled: locked,
          entries: [
            command("Merge all", "merge"),
            command("Merge each row", "mergeAcross"),
            command("Merge each column", "mergeDown"),
            command("Unmerge", "unmerge", { disabled: locked || look?.merged === false }),
          ],
        },
        null,
        {
          label: "Rows",
          disabled: locked,
          entries: [
            dialog("Row height…", "rowHeight"),
            command("Fit to data", "fitRows"),
            null,
            command(`Hide ${some(rows, "row")}`, "hideRows", {
              keys: "Mod+9",
              disabled: locked || everyRow,
            }),
            command("Show hidden rows", "showRows", {
              disabled: locked || look?.hiddenRows === false,
            }),
          ],
        },
        {
          label: "Columns",
          disabled: locked,
          entries: [
            dialog("Column width…", "columnWidth"),
            command("Fit to data", "fitColumns"),
            null,
            command(`Hide ${some(columns, "column")}`, "hideColumns", {
              keys: "Mod+Shift+0",
              disabled: locked || everyColumn,
            }),
            command("Show hidden columns", "showColumns", {
              disabled: locked || look?.hiddenColumns === false,
            }),
          ],
        },
        null,
        command("Conditional formatting…", "conditionalFormatting"),
        command("Clear formatting", "clearFormatting", { keys: "Mod+\\" }),
      ],
    },
    {
      name: "Help",
      entries: [{ label: "Keyboard shortcuts", run: help, after: true, keys: HELP_KEYS }],
    },
  ];
}
