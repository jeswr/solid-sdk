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
/** The shapes in clipboard text, or null when it is ordinary text. */
export function shapesFromText(text: string): Scene | null {
  if (!text.trimStart().startsWith("{")) return null;
  try {
    const { type, elements, files } = JSON.parse(text);
    if (!["excalidraw/clipboard", "excalidraw"].includes(type)) return null;
    return parseScene(JSON.stringify({ ...emptyScene(), elements, files: files ?? {} }));
  } catch {
    return null;
  }
}
