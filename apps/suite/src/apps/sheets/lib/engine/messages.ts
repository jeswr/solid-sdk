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
