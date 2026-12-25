// AUTHORED-BY Claude Opus 5.6
// The engine explains a refused change as a "protected range" whose "creator" must be asked. Here
// a grid refuses changes only when the whole spreadsheet is view only, so say that instead.

const REFUSED =
  "This spreadsheet is view only, so it can't be changed here. Choose Make a copy from the File menu to work on your own version.";
/** One thing the engine can't do in any spreadsheet, which its own words explain. */
const KEEP = "insertOrDeleteMoveRangeErr";

type Messages = { [key: string]: string | Messages };
type Locale = Record<string, { permission?: { dialog?: Messages } } | undefined>;

/**
 * Plain wording for the permission messages of an engine locale. Merging locales replaces whole
 * sections, so each one comes back complete.
 */
export function viewOnlyMessages(locale: unknown) {
  const section = (name: string, more: Messages = {}) => {
    const all = (locale as Locale)[name];
    const dialog = { ...all?.permission?.dialog };
    for (const key of Object.keys(dialog))
      if (key.endsWith("Err") && key !== KEEP) dialog[key] = REFUSED;
    return { ...all, permission: { ...all?.permission, dialog: { ...dialog, ...more } } };
  };
  return {
    sheets: section("sheets"),
    "sheets-ui": section("sheets-ui", { alert: "View only", alertContent: REFUSED }),
  };
}

/** The panels' own words, where they are odd, wrong or not how the rest of the suite says it. */
const PANEL_WORDS: Record<string, string> = {
  "Data validation management": "Data validation",
  "Create new data validation": "New rule",
  "Advance options": "More options",
  Dropdown: "Drop-down",
  "Dropdown-Multiple": "Drop-down with several answers",
  "Edit options": "Edit the options",
  "Clear Dropdown": "Remove the list",
  "Set Checkbox": "Add checkboxes",
  "Clear Checkbox": "Remove checkboxes",
  "Selected value": "Value when ticked",
  "Unselected value": "Value when not ticked",
  Integer: "Whole number",
  "is legal type": "is valid",
  "Ranges are not legal": "Enter cells such as A1:B5",
  "Show TimePicker": "Offer a list of times",
  "Input must fall within specified range": "Choose one of the options in the list",
  "The content of this cell violates the validation rule": "This value isn't allowed here",
  "This cell's contents violate its validation rule": "This value isn't allowed here",
  "The selected range cannot intersect with the scope of the rules":
    "The options can't be in the cells that the list is for",
  "The list source must be a delimited list or a reference to a single row or column":
    "Enter options with commas between them, or cells in one row or column",
  "The reference range contains invisible data, please readjust the range":
    "Some of these cells are hidden. Choose others.",
  "Please input options": "Add the options",
  "Condition can not be empty": "Enter a value",
  "Wrong formula": "This formula can't be read",
  "Bad selection": "Enter cells such as A1:B5",
  "Apply Range": "Cells",
  "Create Rule": "Add rule",
  Submit: "Save",
  Native: "Negative",
  "Toggle Filter": "Filter",
  "Re-calc Filter Conditions": "Filter again",
  "Use space to separate keywords": "Search for values",
  "The selected range only has one row and not valid for filter.":
    "Select more than one row to filter.",
};
const SECTIONS = new Set([
  "sheets-data-validation",
  "sheets-data-validation-ui",
  "sheets-conditional-formatting-ui",
  "sheets-filter",
  "sheets-filter-ui",
]);

function plain(text: string, path: string[]): string {
  if (/protected|permission/.test(text)) return REFUSED;
  // It says "after 5" of a length, as if that were a date.
  const words = path.includes("textLength")
    ? text
        .replace("on or after", "at least")
        .replace("on or before", "at most")
        .replace("after", "more than")
        .replace("before", "less than")
    : text;
  return (PANEL_WORDS[words] ?? words)
    .replace(/^Please input (a )?/, "Enter a ")
    .replace("must be not", "must not be")
    .replace(/\blegal\b/g, "valid")
    .replace(/\bColor/g, "Colour")
    .replace(/\bcolor/g, "colour")
    .replace(/(?<=[^.]\s)[A-Z](?=[a-z])/g, (letter) => letter.toLowerCase());
}

/** The panels for rules, conditional formats and filters in the suite's own plain English. */
export function plainPanels(...locales: unknown[]) {
  const reword = (value: string | Messages, path: string[]): string | Messages =>
    typeof value === "string"
      ? plain(value, path)
      : Object.fromEntries(
          Object.entries(value).map(([key, part]) => [key, reword(part, [...path, key])]),
        );
  const all: [string, Messages][] = Object.entries(Object.assign({}, ...locales));
  return Object.fromEntries(
    all.flatMap(([name, part]) => (SECTIONS.has(name) ? [[name, reword(part, [name])]] : [])),
  );
}

/** Sections of the engine's words that belong to its menus, and so are written as ours are. */
const Menus = [
  "sheets",
  "sheets-ui",
  "sheets-sort-ui",
  "sheets-hyper-link-ui",
  "sheets-numfmt-ui",
  "sheets-formula-ui",
];
/** Names and descriptions of functions keep their own capitals. */
const Functions = /^function/;

const british = (text: string) =>
  text.replace(/(c)olor/gi, "$1olour").replace(/(c)ent(er)(?!\w)/gi, "$1entre");

/** "Paste Column Width" as "Paste column width"; a sentence's own capitals stay. */
const sentence = (text: string) =>
  /[.!?]\s/.test(text)
    ? text
    : text.replace(/(?<=\S\s)[A-Z](?=[a-z])/g, (letter) => letter.toLowerCase());

const each = (words: Messages, change: (text: string, key: string) => string): Messages =>
  Object.fromEntries(
    Object.entries(words).map(([key, value]) => [
      key,
      typeof value === "string"
        ? change(value, key)
        : each(value, Functions.test(key) ? british : change),
    ]),
  );

/** What the engine's right-click menus say, where its own words are hard to follow. */
const Words: Record<string, Messages> = {
  "sheets-ui": {
    sheetConfig: {
      copy: "Duplicate",
      deleteSheet: "Delete sheet",
      deleteSheetContent: "Delete this sheet?",
      deleteLargeSheetContent: "Delete this sheet? It has too much on it to bring back with undo.",
      unhide: "Show hidden sheet",
    },
    rightClick: {
      copySpecial: "Copy only",
      pasteSpecial: "Paste only",
      pasteValue: "Values",
      pasteFormat: "Format",
      pasteColWidth: "Column width",
      pasteBesidesBorder: "Everything but borders",
      pasteFormula: "Formulas",
      insertColsLeftSuffix: "columns left",
      insertColsRightSuffix: "columns right",
      insertRowsAfterSuffix: "rows below",
      deleteSelectedRow: "Delete rows",
      deleteSelectedColumn: "Delete columns",
      hideSelectedRow: "Hide rows",
      hideSelectedColumn: "Hide columns",
      showHideRow: "Show hidden rows",
      showHideColumn: "Show hidden columns",
      moveLeft: "Cells, then shift left",
      moveUp: "Cells, then shift up",
      moveRight: "Cells, then shift right",
      moveDown: "Cells, then shift down",
      clearContent: "Values",
      clearFormat: "Formatting",
      clearAll: "Everything",
      fitContent: "Fit to data",
      freezeCell: "Up to this cell ({0} rows, {1} columns)",
      freezeCol: "Up to column {0}",
      freezeRow: "Up to row {0}",
      freezeFirstCol: "First column",
      freezeFirstRow: "First row",
      cancelFreeze: "Unfreeze",
      textToNumber: "Turn text into numbers",
    },
    info: { convertToNumber: "Turn into a number" },
    clipboard: {
      paste: {
        exceedMaxCells: "That is too much to paste at once.",
        overlappingMergedCells: "Unmerge the cells here before pasting over part of them.",
      },
      shortCutNotify: {
        title: "Paste with the keyboard",
        useShortCutInstead: "To paste from Excel, press Ctrl+V, or Command+V on a Mac.",
      },
    },
    definedName: {
      managerTitle: "Named ranges",
      managerDescription: "Give cells or a formula a name to use in other formulas.",
      addButton: "Add a named range",
      featureTitle: "Named ranges",
      inputNamePlaceholder: "Name, without spaces",
      inputCommentPlaceholder: "Comment (optional)",
      formulaOrRefStringInvalid: "Enter cells or a formula",
      deleteConfirmText: "Delete this name?",
    },
    statusbar: { countA: "Filled cells", count: "Numbers", min: "Smallest", max: "Largest" },
  },
  "sheets-sort-ui": {
    general: {
      "sort-asc": "A to Z",
      "sort-desc": "Z to A",
      "sort-custom": "More choices…",
      "sort-asc-cur": "A to Z…",
      "sort-desc-cur": "Z to A…",
    },
  },
  "sheets-hyper-link-ui": { popup: { cancel: "Remove link" } },
};

const over = (words: Messages, ours: Messages): Messages => {
  const result = { ...words };
  for (const [key, value] of Object.entries(ours)) {
    const theirs = result[key];
    result[key] =
      typeof value === "string" || typeof theirs !== "object" ? value : over(theirs, value);
  }
  return result;
};

/** An engine locale in sentence case and British spelling. */
export function plainMessages<T extends object>(locale: T): T {
  return Object.fromEntries(
    Object.entries(locale as Messages).map(([section, words]) => {
      if (typeof words === "string") return [section, words];
      const said = each(
        words,
        Menus.includes(section) ? (text) => sentence(british(text)) : british,
      );
      return [section, over(said, Words[section] ?? {})];
    }),
  ) as T;
}

/**
 * The engine offers to protect cells and sheets, but everyone who opens a spreadsheet is its owner
 * there, so nothing stays protected from anybody. Sharing decides who can change a spreadsheet.
 */
const ProtectionMenus = [
  "sheet.contextMenu.permission",
  "sheet.command.add-range-protection-from-toolbar",
  "sheet.command.add-range-protection-from-sheet-bar",
  "sheet.command.delete-worksheet-protection-from-sheet-bar",
  "sheet.command.change-sheet-protection-from-sheet-bar",
  "sheet.command.view-sheet-permission-from-sheet-bar",
];
/** Every quick sort asks which cells to sort, so one of each is enough. */
const SameSorts = ["sheet.command.sort-range-asc-ext-ctx", "sheet.command.sort-range-desc-ext-ctx"];
export const HIDDEN_MENUS = Object.fromEntries(
  [...ProtectionMenus, ...SameSorts].map((id) => [id, { hidden: true }]),
);
const Protections = new Set([
  "SHEET_RANGE_PROTECTION_PLUGIN",
  "SHEET_WORKSHEET_PROTECTION_PLUGIN",
  "SHEET_WORKSHEET_PROTECTION_POINT_PLUGIN",
  "SHEET_AuthzIoMockService_PLUGIN",
]);

/** A workbook without the protections that an earlier version offered, now that none can be undone. */
export function withoutProtection<T extends { resources?: unknown }>(book: T): T {
  if (!Array.isArray(book.resources)) return book;
  const kept = book.resources.filter(
    (resource: { name?: string } | null) => !Protections.has(resource?.name ?? ""),
  );
  return kept.length === book.resources.length ? book : { ...book, resources: kept };
}
