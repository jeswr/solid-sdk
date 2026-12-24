// AUTHORED-BY Claude Opus 5.6
/**
 * The drop-down list panel: "Add" is a link that only a mouse can press, and it left the keyboard
 * in the cells, so the words for the new option went into the spreadsheet.
 */
import { FIRST_OPTION } from "./commands";

const PANEL = '[data-u-comp="sidebar"]';

/** The panel's "Add" links, which go nowhere and so can't take the keyboard by themselves. */
const adds = (root: ParentNode) => [
  ...root.querySelectorAll<HTMLElement>(`${PANEL} a:not([href])`),
];
/** The options above a link. */
const options = (link: HTMLElement) => [
  ...(link.parentElement as HTMLElement).querySelectorAll<HTMLInputElement>(
    "input:not([type=radio])",
  ),
];
const edit = (option: HTMLInputElement | undefined) => {
  option?.focus();
  option?.select();
};

export function easeLists(container: HTMLElement): { dispose(): void } {
  /** The list that is getting another option, and how many it had. */
  let growing: { link: HTMLElement; from: number } | undefined;
  const look = () => {
    for (const link of adds(container)) {
      // A link says 0 here even where the keyboard can't reach it.
      if (link.hasAttribute("tabindex")) continue;
      link.setAttribute("role", "button");
      link.tabIndex = 0;
      const [first] = options(link);
      // A new list: the next thing to do is to say what its options are.
      if (first?.value === FIRST_OPTION) edit(first);
    }
    if (!growing) return;
    const all = options(growing.link);
    if (all.length <= growing.from) return;
    growing = undefined;
    edit(all.at(-1));
  };
  look();
  const observer = new MutationObserver(look);
  observer.observe(container, { childList: true, subtree: true });
  const pressed = (event: MouseEvent) => {
    const link = (event.target as Element).closest<HTMLElement>("a:not([href])");
    if (link?.closest(PANEL)) growing = { link, from: options(link).length };
  };
  const key = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.isComposing) return;
    const target = event.target as HTMLInputElement;
    for (const link of adds(container)) {
      const all = options(link);
      const place = all.indexOf(target);
      if (link !== target && place < 0) continue;
      event.preventDefault();
      event.stopPropagation();
      // Enter goes down the options and asks for another one after the last.
      if (place >= 0 && place < all.length - 1) edit(all[place + 1]);
      else link.click();
      return;
    }
  };
  // First, because the panel stops some of these from going further.
  container.addEventListener("click", pressed, true);
  container.addEventListener("keydown", key);
  return {
    dispose() {
      observer.disconnect();
      container.removeEventListener("click", pressed, true);
      container.removeEventListener("keydown", key);
    },
  };
}
