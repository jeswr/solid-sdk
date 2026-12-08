// AUTHORED-BY Claude Opus 5.5
/**
 * `s` and `v` (06-tasks §8) open the row menu straight into its "Move to section…" or
 * "Move to project…" submenu, so the keyboard reaches the same pickers as the pointer.
 */
export type MoveSubmenu = "section" | "project";

const LABELS: Readonly<Record<MoveSubmenu, string>> = {
  section: "Move to section",
  project: "Move to project",
};

/**
 * Focus the submenu trigger in the open menu and open it with ArrowRight, the menu's own
 * keyboard gesture. Returns false when the menu has no such enabled item (for example a
 * project without sections), leaving the menu open on its first item.
 */
export function openMoveSubmenu(which: MoveSubmenu, root: ParentNode = document): boolean {
  const trigger = [...root.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].find(
    (item) =>
      item.textContent?.startsWith(LABELS[which]) &&
      item.getAttribute("aria-disabled") !== "true" &&
      !item.hasAttribute("data-disabled"),
  );
  if (!trigger) return false;
  trigger.focus();
  trigger.dispatchEvent(
    new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
  );
  return true;
}
