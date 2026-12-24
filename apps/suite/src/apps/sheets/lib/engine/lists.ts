// AUTHORED-BY Claude Opus 5.6
/**
 * The drop-down list panel: "Add" is a link that only a mouse can press, and it left the keyboard
 * in the cells, so the words for the new option went into the spreadsheet.
 */

const PANEL = '[data-u-comp="sidebar"]';

/** The panel's "Add" links, which go nowhere and so can't take the keyboard by themselves. */
const adds = (root: ParentNode) => [
  ...root.querySelectorAll<HTMLElement>(`${PANEL} a:not([href])`),
];

export function easeLists(container: HTMLElement): { dispose(): void } {
  const name = () => {
    for (const link of adds(container)) {
      // A link says 0 here even where the keyboard can't reach it.
      if (link.hasAttribute("tabindex")) continue;
      link.setAttribute("role", "button");
      link.tabIndex = 0;
    }
  };
  name();
  const observer = new MutationObserver(name);
  observer.observe(container, { childList: true, subtree: true });
  /** The options above a link. */
  const options = (link: Element) =>
    link.parentElement?.querySelectorAll<HTMLInputElement>("input:not([type=radio])") ?? [];
  const pressed = (event: MouseEvent) => {
    const link = (event.target as Element).closest<HTMLElement>("a:not([href])");
    if (!link?.closest(PANEL)) return;
    // The new option is there once the panel has drawn it.
    setTimeout(() => [...options(link)].at(-1)?.focus());
  };
  const key = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.isComposing) return;
    const target = event.target as Element;
    const link = adds(container).find(
      (link) => link === target || [...options(link)].includes(target as HTMLInputElement),
    );
    if (!link) return;
    event.preventDefault();
    event.stopPropagation();
    link.click();
  };
  container.addEventListener("click", pressed);
  container.addEventListener("keydown", key);
  return {
    dispose() {
      observer.disconnect();
      container.removeEventListener("click", pressed);
      container.removeEventListener("keydown", key);
    },
  };
}
