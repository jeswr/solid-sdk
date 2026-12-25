// AUTHORED-BY Claude Opus 5.6
import { type Scene, withoutLabels, writtenIn } from "@jeswr/excalidraw-scene";
import { formatDay } from "@/lib/dates";
import type { Board } from "./repository";

const DAY = 86_400_000;
const newest = new WeakMap<object, number>();
/** Looked at once for each drawing: the list is sorted again after every save. */
function newestShape(elements: Scene["elements"], now: number): number {
  let time = newest.get(elements);
  if (time === undefined) {
    time = 0;
    // Shapes of a type this app doesn't know are not checked, so a time may be anything.
    for (const { updated } of elements)
      if (typeof updated === "number" && updated > time && updated < now + DAY) time = updated;
    newest.set(elements, time);
  }
  return time;
}
/**
 * When a board last changed: the newest of its shapes' own times and its description's dates.
 * Null when it records none, or only times ahead of the clock.
 */
export function boardUpdated(
  board: Pick<Board, "scene" | "metadata">,
  now = Date.now(),
): number | null {
  const times = [
    newestShape(board.scene.elements, now),
    Date.parse(board.metadata.modified ?? ""),
    Date.parse(board.metadata.created ?? ""),
  ].filter((time) => time > 0 && time < now + DAY);
  return times.length ? Math.max(...times) : null;
}
/** Boards changed most recently first; undated ones last, by name. */
export function recentBoards(boards: readonly Board[], now = Date.now()): Board[] {
  return boards
    .map((board) => ({ board, at: boardUpdated(board, now) ?? 0 }))
    .sort((a, b) => b.at - a.at || a.board.title.localeCompare(b.board.title))
    .map(({ board }) => board);
}
/** The calendar day here, as `yyyy-mm-dd`. */
const dayOf = (time: number) =>
  new Date(time - new Date(time).getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
/** "today", "yesterday", days ago up to a week, then a date. */
export function updatedLabel(time: number, now = Date.now(), locale?: string): string {
  const days = (Date.parse(dayOf(now)) - Date.parse(dayOf(time))) / DAY;
  if (days < 1) return "today";
  if (days === 1) return "yesterday";
  return days <= 7 ? `${days} days ago` : formatDay(dayOf(time), locale);
}
/** Boards whose name or written text contains every word asked for. */
export function searchBoards(boards: readonly Board[], query: string): Board[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...boards];
  return boards.filter((board) => {
    const text = [board.title, ...board.scene.elements.filter((e) => !e.isDeleted).map(writtenIn)]
      .join("\n")
      .toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  });
}
/** How many shapes a person would count: a label is part of its shape. */
export const shapeCount = (scene: Scene) =>
  withoutLabels(
    scene,
    scene.elements.map((e) => e.id),
  ).length;
