// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import type { ElementType } from "@jeswr/excalidraw-scene";
import {
  ArrowRight,
  Circle,
  Diamond,
  Eraser,
  Hand,
  ImagePlus,
  Minus,
  MousePointer2,
  Pencil,
  Square,
  StickyNote,
  Type,
} from "lucide-react";

export type Tool = "select" | "hand" | "eraser" | "note" | Exclude<ElementType, "image">;
/** `image` opens a file instead of staying chosen. */
export const TOOLS = [
  { id: "select", label: "Select", key: "V", icon: MousePointer2 },
  { id: "hand", label: "Hand", key: "H", icon: Hand },
  { id: "rectangle", label: "Rectangle", key: "R", icon: Square },
  { id: "ellipse", label: "Ellipse", key: "O", icon: Circle },
  { id: "diamond", label: "Diamond", key: "D", icon: Diamond },
  { id: "arrow", label: "Arrow", key: "A", icon: ArrowRight },
  { id: "line", label: "Line", key: "L", icon: Minus },
  { id: "freedraw", label: "Pen", key: "P", icon: Pencil },
  { id: "text", label: "Text", key: "T", icon: Type },
  { id: "note", label: "Sticky note", key: "N", icon: StickyNote },
  { id: "image", label: "Image", key: "I", icon: ImagePlus },
  { id: "eraser", label: "Eraser", key: "E", icon: Eraser },
] as const;
/** Tools that make something, so their style matters before they are used. */
export const isDrawing = (tool: Tool) => !["select", "hand", "eraser"].includes(tool);
