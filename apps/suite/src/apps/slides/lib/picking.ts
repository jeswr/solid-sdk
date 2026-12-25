// AUTHORED-BY Claude Opus 5.6
/** Choosing several slides at once, to move, copy, skip or delete them together. */

/** The slide being edited, and every slide chosen with it. */
export interface Picked {
  current: string | undefined;
  ids: ReadonlySet<string>;
}
/** How a slide is chosen: alone, with the others, or with all between it and `from`. */
export type Pick = "only" | "toggle" | "range";

/** `order` is every slide, first to last; `from` is where a range starts. */
export function pick(
  order: readonly string[],
  picked: Picked,
  id: string,
  how: Pick,
  from = picked.current,
): Picked {
  if (how === "range") {
    const [start, end] = [order.indexOf(from ?? id), order.indexOf(id)].sort((a, b) => a - b) as [
      number,
      number,
    ];
    return { current: id, ids: new Set(order.slice(Math.max(0, start), end + 1)) };
  }
  if (how === "only") return { current: id, ids: new Set([id]) };
  if (!picked.ids.has(id)) return { current: id, ids: new Set([...picked.ids, id]) };
  // One slide is always chosen: the one being edited.
  const rest = order.filter((other) => other !== id && picked.ids.has(other));
  if (!rest.length) return picked;
  return { current: picked.current === id ? rest[0] : picked.current, ids: new Set(rest) };
}
/** What an action on one slide applies to: all the chosen ones if it is among them. */
export const together = (ids: ReadonlySet<string>, id: string): ReadonlySet<string> =>
  ids.has(id) ? ids : new Set([id]);
/** "slide 3", or "3 slides". */
export const slidesCalled = (order: readonly string[], ids: ReadonlySet<string>) =>
  ids.size === 1 ? `slide ${order.findIndex((id) => ids.has(id)) + 1}` : `${ids.size} slides`;
