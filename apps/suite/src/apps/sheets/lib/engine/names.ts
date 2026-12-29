// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/** Univer draws these buttons as bare icons, so a screen reader hears only "button". */
const NAMES: readonly (readonly [string, string])[] = [
  ['[aria-haspopup="menu"] > [data-u-comp="sheet-bar-append-button"]', "All sheets"],
  ['[data-u-comp="sheet-bar-append-button"]', "Add sheet"],
  ['[aria-haspopup="dialog"][data-slot="popover-trigger"]', "More tools"],
];

/** Its fields, which show only what is in them. */
const FIELDS: readonly (readonly [string, string])[] = [
  ['[data-u-command="sheet.command.set-range-font-family"]', "Font"],
  ['[data-u-command="sheet.command.set-range-fontsize"]', "Font size"],
  ['[data-u-comp="defined-name"]', "Go to a cell or range"],
];

/** The element that has the keyboard while the grid does, and the one for the formula bar. */
export const CELL_EDITOR = "__editor___INTERNAL_EDITOR__DOCS_NORMAL";
export const BAR_EDITOR = "__editor___INTERNAL_EDITOR__DOCS_FORMULA_BAR";
/** The active cell when the grid is reached, and how to use the grid. */
export const GRID_CELL = "sht-grid-cell";
export const GRID_NOTE = "sht-grid-note";

function nameEditors() {
  for (const [id, label] of [
    [CELL_EDITOR, "Spreadsheet cells"],
    [BAR_EDITOR, "Formula bar"],
  ] as const) {
    const editor = document.getElementById(id);
    if (!editor || editor.hasAttribute("role")) continue;
    editor.setAttribute("role", "textbox");
    editor.setAttribute("aria-label", label);
    // They are drawn away from their place on the page, and the canvas is in it.
    editor.tabIndex = -1;
    if (id === CELL_EDITOR) editor.setAttribute("aria-describedby", `${GRID_CELL} ${GRID_NOTE}`);
  }
}

/** Names them, and again whenever Univer redraws one. */
export function nameButtons(container: HTMLElement): { dispose(): void } {
  // A filter's list opens beside the cells, at the end of the page.
  const page = container.ownerDocument;
  const name = () => {
    nameEditors();
    // Tab went to the canvases before anything else on the page, and could not leave them.
    for (const canvas of container.querySelectorAll<HTMLElement>('canvas[tabindex="1"]')) {
      const main = canvas.id.startsWith("univer-sheet-main-canvas");
      canvas.tabIndex = main ? 0 : -1;
      if (!main) continue;
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", "Spreadsheet cells");
    }
    for (const [selector, label] of FIELDS)
      for (const input of container.querySelectorAll(`${selector} input:not([aria-label])`))
        input.setAttribute("aria-label", label);
    // Univer calls its list of zoom levels "Menu", which says nothing.
    for (const button of container.querySelectorAll('button[aria-label="Menu"]'))
      button.setAttribute("aria-label", "Zoom levels");
    for (const [selector, label] of NAMES)
      for (const button of container.querySelectorAll(`button:is(${selector}):not([aria-label])`))
        if (!button.textContent?.trim()) button.setAttribute("aria-label", label);
    // Wrappers that open a menu but can't be focused, around the button or field that can.
    for (const wrapper of container.querySelectorAll(
      ":is(div, a)[aria-expanded]:not([role], [tabindex])",
    )) {
      wrapper.removeAttribute("aria-expanded");
      wrapper.removeAttribute("aria-haspopup");
    }
    for (const track of container.querySelectorAll('[role="track"]')) track.removeAttribute("role");
    // The words are beside the box rather than in its label.
    for (const box of page.querySelectorAll<HTMLInputElement>(
      '[data-u-comp="sheets-filter-panel"] input[type="checkbox"]:not([aria-label])',
    )) {
      const label = box.closest("label");
      const words = label?.parentElement?.querySelector(":scope > div")?.textContent;
      if (!label?.textContent?.trim() && words) box.setAttribute("aria-label", words);
    }
  };
  name();
  const observer = new MutationObserver(name);
  observer.observe(container, {
    childList: true,
    subtree: true,
    attributeFilter: ["aria-expanded"],
  });
  // The formula bar's editor is added to the page itself too.
  observer.observe(page.body, { childList: true, subtree: true });
  return { dispose: () => observer.disconnect() };
}
