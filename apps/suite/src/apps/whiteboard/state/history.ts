// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import {
  addElement,
  deleteElements,
  dropDeleted,
  duplicateElements,
  ELEMENT_TYPES,
  followArrows,
  isFull,
  type Point,
  type Scene,
  type SceneElement,
  serializeScene,
  setLabel,
  text,
  updateElements,
  wrapText,
  writtenIn,
} from "@jeswr/excalidraw-scene";
import { measureRow } from "../lib/text-metrics";

export interface History {
  past: Scene[];
  present: Scene;
  future: Scene[];
  serialised?: string;
}
export function history(opened: Scene): History {
  const scene = dropDeleted(opened);
  return { past: [], present: scene, future: [], serialised: serializeScene(scene) };
}
export function commit(state: History, changed: Scene): History {
  if (state.present === changed) return state;
  // Undo brings a deleted shape back from the earlier drawing, so nothing needs its remains.
  const scene = dropDeleted(changed);
  const serialised = serializeScene(scene);
  if ((state.serialised ?? serializeScene(dropDeleted(state.present))) === serialised) return state;
  return {
    past: [...state.past.slice(-49), state.present],
    present: scene,
    future: [],
    serialised,
  };
}
/** Undo restores content but revisions still advance, as required for Excalidraw reconciliation. */
function restored(current: Scene, target: Scene): Scene {
  const existing = new Map(current.elements.map((e) => [e.id, e]));
  const elements = target.elements.map((e) =>
    !(ELEMENT_TYPES as readonly string[]).includes(e.type)
      ? e
      : {
          ...e,
          version: Math.max(e.version, existing.get(e.id)?.version ?? 0) + 1,
          versionNonce: Math.floor(Math.random() * 2147483647),
          updated: Date.now(),
        },
  );
  for (const e of current.elements)
    if (!elements.some((t) => t.id === e.id))
      elements.push({
        ...e,
        isDeleted: true,
        version: e.version + 1,
        versionNonce: Math.floor(Math.random() * 2147483647),
        updated: Date.now(),
      });
  return { ...target, elements };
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
