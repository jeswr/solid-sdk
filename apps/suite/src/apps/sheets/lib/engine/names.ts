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
  };
  name();
  const observer = new MutationObserver(name);
  observer.observe(container, { childList: true, subtree: true });
  return { dispose: () => observer.disconnect() };
}
