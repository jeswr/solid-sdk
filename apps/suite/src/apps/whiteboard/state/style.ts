// AUTHORED-BY Claude Opus 5.6
import {
  fitLabels,
  followArrows,
  isRenderable,
  type Scene,
  type SceneElement,
  updateElements,
  withLabels,
  writtenIn,
} from "@jeswr/excalidraw-scene";
import { INK } from "../lib/palette";
import { measureRow } from "../lib/text-metrics";
import { editText } from "./history";

/** The look given to the next shape, and what the style panel shows for chosen ones. */
export interface DrawStyle {
  strokeColor: string;
  backgroundColor: string;
  strokeWidth: number;
  opacity: number;
  strokeStyle: "solid" | "dashed" | "dotted";
  fillStyle: "solid" | "hachure" | "cross-hatch";
  /** 0 draws clean lines; 1 draws them by hand. */
  roughness: number;
  rounded: boolean;
  fontSize: number;
  textAlign: "left" | "center" | "right";
  startArrowhead: string | null;
  endArrowhead: string | null;
}
export const DEFAULT_DRAW_STYLE: DrawStyle = {
  strokeColor: INK,
  backgroundColor: "transparent",
  strokeWidth: 2,
  opacity: 100,
  strokeStyle: "solid",
  fillStyle: "solid",
  roughness: 0,
  rounded: false,
  fontSize: 20,
  textAlign: "left",
  startArrowhead: null,
  endArrowhead: "arrow",
};
export type StyleKey = keyof DrawStyle;
const BOXES = ["rectangle", "ellipse", "diamond"];
/** Notes are ordinary filled rectangles, marked in the field Excalidraw keeps for other apps. */
export const NOTE_DATA = { whiteboard: "note" };
export const kindOf = (e: SceneElement): string =>
  e.type === "rectangle" && (e.customData as { whiteboard?: unknown } | null)?.whiteboard === "note"
    ? "note"
    : e.type;
/** Which choices mean something for a kind of shape. */
export function stylesFor(type: string): StyleKey[] {
  if (type === "image") return ["opacity"];
  if (type === "text") return ["strokeColor", "fontSize", "textAlign", "opacity"];
  if (type === "freedraw") return ["strokeColor", "strokeWidth", "opacity"];
  if (type === "note") return ["strokeColor", "backgroundColor", "fontSize", "opacity"];
  return [
    "strokeColor",
    ...(BOXES.includes(type) ? (["backgroundColor", "fillStyle"] as const) : []),
    "strokeWidth",
    "strokeStyle",
    "roughness",
    ...(type === "rectangle" ? (["rounded"] as const) : []),
    ...(type === "arrow" ? (["startArrowhead", "endArrowhead"] as const) : []),
    "opacity",
  ];
}
/** The element fields for one kind of shape, so a pen stroke never carries a text size. */
export function elementStyle(style: Partial<DrawStyle>, type: string): Partial<SceneElement> {
  const allowed = new Set<string>(stylesFor(type));
  const { rounded, ...fields } = Object.fromEntries(
    Object.entries(style).filter(([key]) => allowed.has(key)),
  ) as Partial<DrawStyle>;
  // A note has no outline: its colour is that of its text.
  if (type === "note") delete fields.strokeColor;
  return {
    ...fields,
    ...(rounded === undefined ? {} : { roundness: rounded ? { type: 3 } : null }),
  };
}
/** A file from elsewhere may hold anything in the fields that say how a shape looks. */
const fits = (key: string, value: unknown) =>
  key.endsWith("Arrowhead")
    ? value === null || typeof value === "string"
    : typeof value === typeof DEFAULT_DRAW_STYLE[key as StyleKey];
/** What a shape looks like now, with the defaults for anything it does not say. */
export function styleOf(e: SceneElement): DrawStyle {
  const known = Object.fromEntries(
    Object.keys(DEFAULT_DRAW_STYLE)
      .filter((key) => fits(key, e[key]))
      .map((key) => [key, e[key]]),
  ) as Partial<DrawStyle>;
  return {
    ...DEFAULT_DRAW_STYLE,
    ...known,
    roughness: (known.roughness ?? 0) > 0 ? 1 : 0,
    rounded: !!e.roundness,
  };
}
/** Restyles the chosen shapes, each with the parts that apply to it, and their labels. */
export function restyle(scene: Scene, ids: readonly string[], style: Partial<DrawStyle>): Scene {
  const preview = { preview: true };
  const chosen = new Set(ids);
  const all = withLabels(scene, ids);
  let next = updateElements(
    scene,
    all,
    (e) => {
      const patch = elementStyle(style, kindOf(e));
      // Alignment belongs to free text; a shape's label stays centred unless it is chosen itself.
      if (!chosen.has(e.id) && e.type === "text") delete patch.textAlign;
      return patch;
    },
    preview,
  );
  if (style.fontSize !== undefined) {
    for (const e of next.elements)
      if (all.includes(e.id) && e.type === "text" && !e.containerId && isRenderable(e))
        next = editText(next, e.id, writtenIn(e));
    next = followArrows(fitLabels(next, ids, measureRow, preview), ids, preview);
  }
  return next;
}
/** The text elements a shape's text choices apply to: itself, or its label. */
export const hasText = (scene: Scene, ids: readonly string[]) => {
  const all = new Set(withLabels(scene, ids));
  return scene.elements.some((e) => all.has(e.id) && e.type === "text" && !e.isDeleted);
};
