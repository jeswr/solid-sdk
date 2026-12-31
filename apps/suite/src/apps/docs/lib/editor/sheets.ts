// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
/**
 * Pages as separate sheets. The browser breaks the text itself, with the rules it prints with:
 * the page is one column a sheet high, and columns wrap below each other. See docs.css.
 */
export const PAGES_CONDITION =
  "(column-wrap: wrap) and (column-height: 1px) and (width: calc(1px * (2px / 1px)))";
export const canShowPages = () => typeof CSS !== "undefined" && !!CSS.supports?.(PAGES_CONDITION);

/** The pitch is the distance from one sheet to the next, after zoom. An
 * integer offsetWidth can put the contents a page out in a long document. */
function layoutOf(text: HTMLElement) {
  const pitch = Number(text.closest<HTMLElement>("[data-pages]")?.dataset.pages);
  if (!pitch) return;
  const flow = text.closest<HTMLElement>(".docs-page-flow") ?? text;
  const box = flow.getBoundingClientRect();
  const width = Number.parseFloat(getComputedStyle(flow).width) || flow.offsetWidth;
  if (!box.width || !width) return;
  return { box, drawn: (pitch * box.width) / width };
}

/** The page a place in the text is on, counted from 1, or undefined while no sheets are shown. */
export function pageAt(text: HTMLElement, place: Element | undefined): number | undefined {
  const layout = layoutOf(text);
  if (!layout || !place) return undefined;
  return Math.floor((place.getBoundingClientRect().top - layout.box.top) / layout.drawn + 0.01) + 1;
}
/** The page at a visible place, or across the middle of the screen. */
export function pagesShown(
  text: HTMLElement,
  line?: number,
): { page: number; total: number } | undefined {
  const layout = layoutOf(text);
  if (!layout) return undefined;
  const { box, drawn } = layout;
  const total = Math.max(1, Math.ceil(box.height / drawn));
  const middle = Math.floor(((line ?? window.innerHeight / 2) - box.top) / drawn) + 1;
  return { page: Math.min(total, Math.max(1, middle)), total };
}
