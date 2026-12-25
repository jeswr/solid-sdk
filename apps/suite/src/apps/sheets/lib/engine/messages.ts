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
const WORDS: Record<string, string> = {
  "Data validation management": "Data validation",
  "Create new data validation": "New rule",
  "Advance options": "More options",
  Dropdown: "Drop-down list",
  "Dropdown-Multiple": "Drop-down list with several answers",
  "Edit options": "Edit the options",
  "Clear Dropdown": "Remove the list",
  Checkbox: "Tick box",
  "Set Checkbox": "Add tick boxes",
  "Clear Checkbox": "Remove tick boxes",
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
  return (WORDS[words] ?? words)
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
