// AUTHORED-BY Claude Opus 5.6
/**
 * Pages as separate sheets. The browser breaks the text itself, with the rules it prints with:
 * the page is one column a sheet high, and columns wrap below each other. See docs.css.
 */
export const PAGES_CONDITION =
  "(column-wrap: wrap) and (column-height: 1px) and (width: calc(1px * (2px / 1px)))";
export const canShowPages = () => typeof CSS !== "undefined" && !!CSS.supports?.(PAGES_CONDITION);

/** From the top of one sheet to the top of the next, as the page canvas says; 0 without sheets. */
const pitchOf = (text: Element) =>
  Number(text.closest<HTMLElement>("[data-pages]")?.dataset.pages ?? 0);
/** The page a place in the text is on, counted from 1, or undefined while no sheets are shown. */
export function pageAt(text: HTMLElement, place: Element | undefined): number | undefined {
  const pitch = pitchOf(text);
  if (!pitch || !place) return undefined;
  const flow = text.closest<HTMLElement>(".docs-page-flow") ?? text;
  const box = flow.getBoundingClientRect();
  const scale = box.width / flow.offsetWidth;
  return Math.floor((place.getBoundingClientRect().top - box.top) / scale / pitch + 0.01) + 1;
}
/** The page across the middle of the screen, and how many there are. */
export function pagesShown(text: HTMLElement): { page: number; total: number } | undefined {
  const pitch = pitchOf(text);
  if (!pitch) return undefined;
  const flow = text.closest<HTMLElement>(".docs-page-flow") ?? text;
  const box = flow.getBoundingClientRect();
  const drawn = (pitch * box.width) / flow.offsetWidth;
  const total = Math.max(1, Math.ceil(box.height / drawn));
  const middle = Math.floor((window.innerHeight / 2 - box.top) / drawn) + 1;
  return { page: Math.min(total, Math.max(1, middle)), total };
}
