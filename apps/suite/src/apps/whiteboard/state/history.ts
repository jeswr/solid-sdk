// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import {
  addElement,
  checkEdited,
  deleteElements,
  dropDeleted,
  duplicateElements,
  followArrows,
  isFull,
  isKnown,
  type Point,
  type Scene,
  type SceneElement,
  setLabel,
  text,
  updateElements,
  wrapText,
  writtenIn,
} from "@jeswr/excalidraw-scene";
import { keepComments } from "../lib/comments";
import { measureRow } from "../lib/text-metrics";

export interface History {
  past: Scene[];
  present: Scene;
  future: Scene[];
}
export function history(opened: Scene): History {
  const scene = dropDeleted(opened);
  checkEdited(scene);
  return { past: [], present: scene, future: [] };
}
/** Every change to a shape gives it a new version, so its fields need no comparing. */
const isSameShape = (a: SceneElement, b: SceneElement | undefined) =>
  a === b ||
  (b !== undefined &&
    isKnown(a) &&
    a.id === b.id &&
    a.version === b.version &&
    a.versionNonce === b.versionNonce);
/** Whether two drawings are the same edit of a board. */
export function isSameScene(a: Scene, b: Scene): boolean {
  if (a.elements.length !== b.elements.length) return false;
  if (!a.elements.every((e, i) => isSameShape(e, b.elements[i]))) return false;
  const { elements: _a, files: before, ...rest } = a;
  const { elements: _b, files: after, ...other } = b;
  // Pictures are large and never change under their name.
  const names = Object.keys(before);
  return (
    names.length === Object.keys(after).length &&
    names.every((id) => Object.hasOwn(after, id)) &&
    JSON.stringify(rest) === JSON.stringify(other)
  );
}
export function commit(state: History, changed: Scene): History {
  if (state.present === changed) return state;
  // Undo brings a deleted shape back from the earlier drawing, so nothing needs its remains.
  const scene = dropDeleted(changed);
  if (isSameScene(dropDeleted(state.present), scene)) return state;
  checkEdited(scene);
  return { past: [...state.past.slice(-49), state.present], present: scene, future: [] };
}
/** What is said about a drawing is not a step to undo: only the drawing as it is now takes it. */
export function comment(state: History, commented: Scene): History {
  if (state.present === commented) return state;
  checkEdited(commented);
  return { ...state, present: commented };
}
/** Undo restores content but revisions still advance, as required for Excalidraw reconciliation. */
export function restored(current: Scene, target: Scene): Scene {
  const existing = new Map(current.elements.map((e) => [e.id, e]));
  const elements = target.elements.map((e) =>
    !isKnown(e)
      ? e
      : {
          ...e,
          version: Math.max(e.version, existing.get(e.id)?.version ?? 0) + 1,
          versionNonce: Math.floor(Math.random() * 2147483647),
          updated: Date.now(),
        },
  );
  const kept = new Set(elements.map((e) => e.id));
  for (const e of current.elements)
    if (!kept.has(e.id))
      elements.push({
        ...e,
        isDeleted: true,
        version: e.version + 1,
        versionNonce: Math.floor(Math.random() * 2147483647),
        updated: Date.now(),
      });
  return keepComments(current, { ...target, elements });
}
export function undo(state: History): History {
  const previous = state.past.at(-1);
  return previous
    ? {
        past: state.past.slice(0, -1),
        present: restored(state.present, previous),
        future: [state.present, ...state.future],
      }
    : state;
}
export function redo(state: History): History {
  const next = state.future[0];
  return next
    ? {
        past: [...state.past, state.present],
        present: restored(state.present, next),
        future: state.future.slice(1),
      }
    : state;
}
export function applyStyle(
  scene: Scene,
  ids: string[],
  patch: Parameters<typeof updateElements>[2],
) {
  return updateElements(scene, ids, patch);
}

/** Check the combined scene before duplication or React state updates. */
export function pasteScene(
  scene: Scene,
  copied: Scene,
  offset: number | Point = 24,
): { scene: Scene; ids: string[] } {
  const selected = copied.elements.filter((e) => !e.isDeleted);
  if (isFull(scene, selected.length)) throw new TypeError("Too many elements (maximum 5,000)");
  return duplicateElements(
    copied,
    selected.map((e) => e.id),
    offset,
    { preview: true },
    { ...scene, files: { ...scene.files, ...copied.files } },
  );
}

/** Re-measure using the stored font, rather than the toolbar's creation defaults. */
export function editText(scene: Scene, id: string, value: string): Scene {
  const original = scene.elements.find((e) => e.id === id);
  if (!original) return scene;
  const row = (text: string) => measureRow(text, original);
  // Text a person made narrower in Excalidraw keeps its width and wraps.
  const shown = original.autoResize === false ? wrapText(value, original.width, row) : value;
  const rows = shown.split("\n");
  const lineHeight = typeof original.lineHeight === "number" ? original.lineHeight : 1.25;
  return updateElements(
    scene,
    [id],
    {
      text: shown,
      originalText: value,
      ...(original.autoResize === false ? {} : { width: Math.max(1, ...rows.map(row)) }),
      height: Math.max(1, rows.length * (original.fontSize ?? 24) * lineHeight),
    },
    { preview: true },
  );
}
/** Text being typed on the canvas: free text, or the label of a shape. */
export interface TextEntry {
  /** The text element's id, chosen before it exists so every save while typing is the same one. */
  id: string;
  point: Point;
  value: string;
  containerId?: string;
  style?: Partial<SceneElement>;
  /** Where typing goes on when the editor is replaced part-way through. */
  caret?: number;
}
/** The board with this text in it. Blank text removes what was there, or adds nothing. */
export function applyText(scene: Scene, entry: TextEntry): Scene {
  const preview = { preview: true };
  const existing = scene.elements.find((e) => e.id === entry.id && !e.isDeleted);
  if (existing && entry.value === writtenIn(existing)) return scene;
  if (entry.containerId)
    return setLabel(
      scene,
      entry.containerId,
      entry.value,
      { labelId: entry.id, measure: measureRow, ...(entry.style ? { style: entry.style } : {}) },
      preview,
    );
  if (!entry.value.trim()) return existing ? deleteElements(scene, [entry.id], preview) : scene;
  if (existing) return followArrows(editText(scene, entry.id, entry.value), [entry.id], preview);
  const added = text(...entry.point, entry.value, { ...entry.style, id: entry.id });
  return editText(addElement(scene, added, preview), entry.id, entry.value);
}
