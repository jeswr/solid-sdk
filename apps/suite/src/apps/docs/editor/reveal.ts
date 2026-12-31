// AUTHORED-BY GPT-6.3 Astra
import { coveredBelow } from "./bar-cover";

/** Moving a selection while the focus is in a control does not scroll the editor.
 * Use the first line of the result, including in a wide cell or a long footnote. */
export function revealInDocument(target: Element, range?: Range) {
  const main = target.closest<HTMLElement>("#main-content");
  const centre = () => target.scrollIntoView?.({ block: "center", inline: "nearest" });
  if (!main) return centre();
  const line = () => (range ?? target).getClientRects()[0] ?? target.getBoundingClientRect();
  const visible = () => {
    const viewport = main.getBoundingClientRect();
    const find = main.querySelector(".docs-find-bar");
    const top = find?.getBoundingClientRect().bottom ?? viewport.top;
    const bottom = viewport.bottom - coveredBelow();
    return { top: top + 8, bottom: bottom - 8, left: viewport.left, right: viewport.right };
  };
  const before = line();
  const bounds = visible();
  if (
    before.top >= bounds.top &&
    before.bottom <= bounds.bottom &&
    before.left >= bounds.left &&
    before.right <= bounds.right
  )
    return;
  centre();
  // Native centring uses the full scroll area, including any part behind a
  // sticky control. The controls may themselves have moved in the scroll.
  const { top, bottom } = visible();
  const after = line();
  if (after.top < top || after.bottom > bottom)
    main.scrollTop += after.top - top - Math.max(0, (bottom - top - after.height) / 2);
}
