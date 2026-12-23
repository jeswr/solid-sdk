// AUTHORED-BY Claude Opus 5.6
import { emptyScene, parseScene, type Scene, withLabels } from "@jeswr/excalidraw-scene";

/** The chosen shapes with only the pictures they use. */
export function pickShapes(scene: Scene, ids: readonly string[]): Scene {
  const chosen = new Set(withLabels(scene, ids));
  const elements = scene.elements.filter((e) => chosen.has(e.id) && !e.isDeleted);
  const used = new Set(elements.map((e) => e.fileId));
  return {
    ...emptyScene(),
    elements,
    files: Object.fromEntries(Object.entries(scene.files).filter(([id]) => used.has(id))),
  };
}
/** Excalidraw's own clipboard text, so shapes can be pasted there and from there. */
export const shapesToText = ({ elements, files }: Scene) =>
  JSON.stringify({ type: "excalidraw/clipboard", elements, files });
/** The most text pasted at once, well past anything a person would read on a board. */
export const PASTED_TEXT = 20_000;
/** The shapes in clipboard text, "refused" when it holds damaged or too many, or null for words. */
export function shapesFromText(text: string): Scene | "refused" | null {
  if (!text.trimStart().startsWith("{")) return null;
  let copied: { type?: unknown; elements?: unknown; files?: unknown };
  try {
    copied = JSON.parse(text);
  } catch {
    return null;
  }
  const { type, elements, files } = copied;
  if (type !== "excalidraw/clipboard" && type !== "excalidraw") return null;
  try {
    return parseScene(JSON.stringify({ ...emptyScene(), elements, files: files ?? {} }));
  } catch {
    return "refused";
  }
}
