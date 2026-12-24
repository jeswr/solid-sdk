// AUTHORED-BY Claude Opus 5.6
import {
  type Bounds,
  createElement,
  elementBounds,
  isRenderable,
  type Point,
  type Scene,
  type SceneElement,
  setLabel,
} from "@jeswr/excalidraw-scene";
import { kindOf, NOTE_DATA } from "../state/style";
import { INK, NOTE_FILL } from "./palette";
import { measureRow } from "./text-metrics";

export const NOTE_SIZE = 180;
const GAP = 20;
/** More than this at once is a document, not a set of notes. */
export const MOST_NOTES = 100;

/** The lines of some text that would each make a note, without list marks. */
export function linesForNotes(text: string): string[] {
  return text
    .split(/\r\n?|\n/)
    .map((line) => line.replace(/^\s*(?:[-*•–]|\d{1,3}[.)])\s+/, "").trim())
    .filter(Boolean);
}
export function makeNote([x, y]: Point, style: Partial<SceneElement> = {}): SceneElement {
  return createElement("rectangle", x, y, NOTE_SIZE, NOTE_SIZE, {
    backgroundColor: NOTE_FILL,
    ...style,
    strokeColor: "transparent",
    customData: NOTE_DATA,
  });
}
/** Adds a note for each line, in rows that make about a square, from its top left corner. */
export function addNotes(
  scene: Scene,
  lines: readonly string[],
  [x, y]: Point,
): { scene: Scene; ids: string[] } {
  const across = Math.max(1, Math.ceil(Math.sqrt(lines.length)));
  const notes = lines.map((_, i) =>
    makeNote([
      x + (i % across) * (NOTE_SIZE + GAP),
      y + Math.floor(i / across) * (NOTE_SIZE + GAP),
    ]),
  );
  let next: Scene = { ...scene, elements: [...scene.elements, ...notes] };
  for (const [i, { id }] of notes.entries())
    next = setLabel(
      next,
      id,
      lines[i] as string,
      { measure: measureRow, style: { strokeColor: INK } },
      { preview: true },
    );
  return { scene: next, ids: notes.map(({ id }) => id) };
}
const overlap = (a: Bounds, b: Bounds) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
/** Where the next note goes after this one: beside it, or beyond any already there. */
export function afterNote(scene: Scene, note: SceneElement): Point {
  const others = scene.elements
    .filter((e) => isRenderable(e) && e.type !== "frame" && e.id !== note.id)
    .map(elementBounds);
  let x = note.x;
  for (let i = 0; i < 200; i++) {
    x += note.width + GAP;
    const box = { x, y: note.y, width: note.width, height: note.height };
    if (!others.some((other) => overlap(box, other))) break;
  }
  return [x, note.y];
}
export const isNote = (e: SceneElement | undefined): e is SceneElement =>
  e !== undefined && kindOf(e) === "note";
