// AUTHORED-BY Claude Opus 5.6
/** Univer draws these buttons as bare icons, so a screen reader hears only "button". */
const NAMES: readonly (readonly [string, string])[] = [
  ['[aria-haspopup="menu"] > [data-u-comp="sheet-bar-append-button"]', "All sheets"],
  ['[data-u-comp="sheet-bar-append-button"]', "Add sheet"],
  ['[aria-haspopup="dialog"][data-slot="popover-trigger"]', "More tools"],
];

/** Names them, and again whenever Univer redraws one. */
export function nameButtons(container: HTMLElement): { dispose(): void } {
  const name = () => {
    // Univer calls its list of zoom levels "Menu", which says nothing.
    for (const button of container.querySelectorAll('button[aria-label="Menu"]'))
      button.setAttribute("aria-label", "Zoom levels");
    for (const [selector, label] of NAMES)
      for (const button of container.querySelectorAll(`button:is(${selector}):not([aria-label])`))
        if (!button.textContent?.trim()) button.setAttribute("aria-label", label);
    // The words are beside the box rather than in its label.
    for (const box of container.querySelectorAll<HTMLInputElement>(
      '[data-u-comp="sheets-filter-panel"] input[type="checkbox"]:not([aria-label])',
    )) {
      const label = box.closest("label");
      const words = label?.parentElement?.querySelector(":scope > div")?.textContent;
      if (!label?.textContent?.trim() && words) box.setAttribute("aria-label", words);
    }
  };
  name();
  const observer = new MutationObserver(name);
  observer.observe(container, { childList: true, subtree: true });
  return { dispose: () => observer.disconnect() };
}
