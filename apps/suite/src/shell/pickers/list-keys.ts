// AUTHORED-BY Claude Opus 5.6
import { type KeyboardEvent, useState } from "react";

const ITEM = "[data-picker-item]";

/** Arrow keys, Home and End move between the items of a list or a grid, whatever its columns. */
export function moveFocus(event: KeyboardEvent<HTMLElement>): void {
  const from = (event.target as Element).closest<HTMLElement>(ITEM);
  if (!from || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(ITEM)];
  const at = items.indexOf(from);
  const next = target(event.key, items, at);
  if (next === undefined) return;
  event.preventDefault();
  next?.focus();
}

/** The item to go to, null for none in that direction, or undefined for another key. */
function target(key: string, items: HTMLElement[], at: number): HTMLElement | null | undefined {
  const from = items[at] as HTMLElement;
  const forward = getComputedStyle(from).direction === "rtl" ? "ArrowLeft" : "ArrowRight";
  switch (key) {
    case "Home":
      return items[0];
    case "End":
      return items.at(-1);
    case "ArrowLeft":
    case "ArrowRight":
      return items[at + (key === forward ? 1 : -1)] ?? null;
    case "ArrowDown":
      return nextRow(from, items.slice(at + 1));
    case "ArrowUp":
      return nextRow(from, items.slice(0, at).reverse());
    default:
      return undefined;
  }
}

/** The closest item in the first other row: `others` starts beside `from` and leads away. */
function nextRow(from: HTMLElement, others: HTMLElement[]): HTMLElement | null {
  const { left, top } = from.getBoundingClientRect();
  const boxes = others.map((item) => ({ item, box: item.getBoundingClientRect() }));
  // Items side by side may differ by less than a pixel.
  const row = boxes.find(({ box }) => Math.abs(box.top - top) > 1);
  if (!row) return null;
  return boxes
    .filter(({ box }) => Math.abs(box.top - row.box.top) <= 1)
    .reduce((best, next) =>
      Math.abs(next.box.left - left) < Math.abs(best.box.left - left) ? next : best,
    ).item;
}

/** One stop for the Tab key in each list: the item last focused, or the first. */
export function useOneStop(ids: readonly string[]) {
  const [last, setLast] = useState<string>();
  const stop = last !== undefined && ids.includes(last) ? last : ids[0];
  return (id: string) => ({
    "data-picker-item": "",
    tabIndex: id === stop ? 0 : -1,
    onFocus: () => setLast(id),
  });
}
