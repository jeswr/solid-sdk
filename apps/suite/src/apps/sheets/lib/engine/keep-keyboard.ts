// AUTHORED-BY Claude Opus 5.6
/**
 * The engine puts the keyboard in the cells whenever it selects them again, also when that is
 * because of somebody else's change. That closed the menu a person had just opened, and what
 * they typed in a comment went into a cell. So the cells take the keyboard from these only when
 * the person pressed the grid, or when this app gives it to them.
 */
import { CELL_EDITOR } from "./names";

const KEPT =
  ':is([role="menu"], [role="menu"] *, [role="listbox"] *, [role="dialog"] *, [role="alertdialog"] *, input, textarea, select, [contenteditable="true"])';
/** The engine's own lists, panels and editors, which it opens and closes itself. */
const OWN = '[data-u-comp], [id^="__editor_"]';

export function keepKeyboard(container: HTMLElement): {
  /** Runs something that may give the keyboard to the cells. */
  allow(give: () => void): void;
  dispose(): void;
} {
  const page: Document | undefined = container.ownerDocument;
  // The engine also runs without a page, where there is no keyboard to keep.
  if (!page) return { allow: (give) => give(), dispose() {} };
  let allowed = false;
  /** Whether the last press was on the grid, with nothing else reached since. */
  let pressed = false;
  const inGrid = (target: EventTarget | null) =>
    target instanceof Node && container.contains(target);
  const kept = () => {
    const { activeElement } = page;
    return (
      !allowed &&
      !pressed &&
      activeElement !== null &&
      !inGrid(activeElement) &&
      activeElement.matches(KEPT) &&
      !activeElement.closest(OWN)
    );
  };
  const guarded = new Set<HTMLElement>();
  const guard = () => {
    const editor = page.getElementById(CELL_EDITOR);
    if (!editor || guarded.has(editor)) return;
    guarded.add(editor);
    editor.focus = (options) => {
      if (!kept()) HTMLElement.prototype.focus.call(editor, options);
    };
  };
  const pointerdown = (event: Event) => {
    pressed = inGrid(event.target);
  };
  const focusin = (event: Event) => {
    if (!inGrid(event.target)) pressed = false;
  };
  guard();
  // The engine draws its editor after it has started, and may draw it again.
  const observer = new MutationObserver(guard);
  observer.observe(page.body, { childList: true, subtree: true });
  page.addEventListener("pointerdown", pointerdown, true);
  page.addEventListener("focusin", focusin, true);
  return {
    allow(give) {
      allowed = true;
      try {
        give();
      } finally {
        allowed = false;
      }
    },
    dispose() {
      observer.disconnect();
      page.removeEventListener("pointerdown", pointerdown, true);
      page.removeEventListener("focusin", focusin, true);
      for (const editor of guarded) Reflect.deleteProperty(editor, "focus");
    },
  };
}
