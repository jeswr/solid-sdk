// AUTHORED-BY Claude Opus 5.6

/**
 * Apply the order a person gave their cards. Notes they never placed (new ones, or ones that came
 * back) come first and keep the order they arrive in, newest first.
 */
export function arrangeCards<T extends { url: string }>(
  notes: readonly T[],
  order: readonly string[],
): T[] {
  if (!order.length) return [...notes];
  const rank = new Map(order.map((url, index) => [url, index]));
  return [
    ...notes.filter((note) => !rank.has(note.url)),
    ...notes
      .filter((note) => rank.has(note.url))
      .sort((a, b) => (rank.get(a.url) as number) - (rank.get(b.url) as number)),
  ];
}

/** Move the item at `from` so that it ends up at `to`; out-of-range moves change nothing. */
export function moveCard<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  if (from === to || from < 0 || to < 0 || from >= next.length || to >= next.length) return next;
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** The address of a card whose note is still being created (`mutations.ts`, `capture-queue.ts`). */
const STAND_IN = /\/pending-(?:offline-)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.ttl$/;

/**
 * The order to keep after one section was rearranged. Every other note keeps its place, also one
 * that is not `known`: it may not have loaded, or not be on this device while offline, and what
 * is left out here loses its place on every device. Deleting a note removes its place
 * (`forgetPreferences`). Only stand-ins for notes that have their own address by now are dropped.
 */
export function keepOrder(
  section: readonly string[],
  previous: readonly string[],
  known: ReadonlySet<string>,
): string[] {
  const moved = new Set(section);
  return [
    ...section,
    ...previous.filter((url) => !moved.has(url) && (known.has(url) || !STAND_IN.test(url))),
  ];
}
