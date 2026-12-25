// AUTHORED-BY Claude Opus 5.6
import { sceneToSvg, serializeScene } from "@jeswr/excalidraw-scene";
import { toast } from "@jeswr/suite-ui";
import { withoutComments } from "../lib/comments";
import { downloadBoard, scenePng } from "../lib/export";
import type { Board } from "../lib/repository";

const svgFile = (scene: Board["scene"]) =>
  new Blob([sceneToSvg(scene, { background: true })], { type: "image/svg+xml" });
const excalidrawFile = (scene: Board["scene"]) =>
  new Blob([serializeScene(scene)], { type: "application/json" });
/** What a board can be downloaded as from the list, named as in the open board's Export menu. */
export const BOARD_FILES = [
  { extension: "png", label: "Picture (PNG)", make: scenePng },
  { extension: "svg", label: "Drawing (SVG)", make: svgFile },
  { extension: "excalidraw", label: "Excalidraw file", make: excalidrawFile },
] as const;

/** Comments stay with the board, not with a copy given to someone else. */
export async function saveBoardFile(
  { scene, title }: Pick<Board, "scene" | "title">,
  { extension, make }: (typeof BOARD_FILES)[number],
): Promise<void> {
  try {
    await downloadBoard(await make(withoutComments(scene)), title, extension);
  } catch {
    toast.error("Couldn't download this board. Try another format.");
  }
}
