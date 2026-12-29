// AUTHORED-BY Claude Opus 5.6
const GAP = 4;
const EDGE = 8;
const TALLEST = 264;

/**
 * Put an open top-layer list against its field: below it, or above when there is more room there,
 * as wide as the field's row, and never taller than the part of the window that is on screen
 * (an on-screen keyboard shrinks that).
 */
export function placeSuggestions(list: HTMLElement, field: HTMLElement): void {
  const { top, bottom } = field.getBoundingClientRect();
  const row = (field.parentElement ?? field).getBoundingClientRect();
  const view = window.visualViewport;
  const start = view?.offsetTop ?? 0;
  const end = start + (view?.height ?? window.innerHeight);
  const below = end - bottom - GAP - EDGE;
  const above = top - start - GAP - EDGE;
  const wanted = Math.min(list.scrollHeight, TALLEST);
  const up = below < wanted && above > below;
  list.style.left = `${row.left}px`;
  list.style.width = `${row.width}px`;
  list.style.maxHeight = `${Math.max(0, Math.min(TALLEST, up ? above : below))}px`;
  // Measured after its height limit, so a short list above still touches the field.
  list.style.top = `${up ? top - GAP - list.offsetHeight : bottom + GAP}px`;
}
