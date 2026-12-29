// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import type { ElementType, PolygonKind } from "@jeswr/excalidraw-scene";
import {
  ArrowRight,
  Circle,
  Diamond,
  Eraser,
  Frame,
  Hand,
  Highlighter,
  ImagePlus,
  MessageSquare,
  Minus,
  MousePointer2,
  Pencil,
  Shapes,
  Smile,
  Square,
  StickyNote,
  Type,
} from "lucide-react";

export type Tool =
  | "select"
  | "hand"
  | "eraser"
  | "note"
  | "highlighter"
  | "sticker"
  | "comment"
  | PolygonKind
  | Exclude<ElementType, "image" | "embeddable">;
/** `image` opens a file instead of staying chosen. */
export const TOOLS = [
  { id: "select", label: "Select", key: "V", icon: MousePointer2 },
  { id: "hand", label: "Hand", key: "H", icon: Hand },
  { id: "rectangle", label: "Rectangle", key: "R", icon: Square },
  { id: "ellipse", label: "Ellipse", key: "O", icon: Circle },
  { id: "diamond", label: "Diamond", key: "D", icon: Diamond },
  { id: "shape", label: "More shapes", key: "G", icon: Shapes },
  { id: "arrow", label: "Arrow", key: "A", icon: ArrowRight },
  { id: "line", label: "Line", key: "L", icon: Minus },
  { id: "freedraw", label: "Pen", key: "P", icon: Pencil },
  { id: "highlighter", label: "Highlighter", key: "M", icon: Highlighter },
  { id: "text", label: "Text", key: "T", icon: Type },
  { id: "note", label: "Sticky note", key: "N", icon: StickyNote },
  { id: "frame", label: "Section", key: "F", icon: Frame },
  { id: "sticker", label: "Sticker", key: "S", icon: Smile },
  { id: "comment", label: "Comment", key: "C", icon: MessageSquare },
  { id: "image", label: "Image", key: "I", icon: ImagePlus },
  { id: "eraser", label: "Eraser", key: "E", icon: Eraser },
] as const;
/** Behind "More shapes", in the order they are shown. */
export const SHAPES: readonly { kind: PolygonKind; name: string }[] = [
  { kind: "triangle", name: "Triangle" },
  { kind: "parallelogram", name: "Parallelogram" },
  { kind: "trapezoid", name: "Trapezoid" },
  { kind: "pentagon", name: "Pentagon" },
  { kind: "hexagon", name: "Hexagon" },
  { kind: "octagon", name: "Octagon" },
  { kind: "star", name: "Star" },
  { kind: "cross", name: "Cross" },
  { kind: "block-arrow", name: "Block arrow" },
  { kind: "chevron", name: "Chevron" },
  { kind: "speech-bubble", name: "Speech bubble" },
  { kind: "cloud", name: "Cloud" },
];
export const nameOfPolygon = (kind: PolygonKind) =>
  (SHAPES.find((shape) => shape.kind === kind) as { name: string }).name.toLowerCase();
/** Tools that make something, so their style matters before they are used. */
export const isDrawing = (tool: Tool) =>
  !["select", "hand", "eraser", "sticker", "comment"].includes(tool);
/** What people add to a retro or a vote. Each is text, so it is the same in Excalidraw. */
export const STICKERS = [
  { emoji: "👍", name: "Thumbs up" },
  { emoji: "👎", name: "Thumbs down" },
  { emoji: "❤️", name: "Heart" },
  { emoji: "🎉", name: "Party" },
  { emoji: "⭐", name: "Star" },
  { emoji: "🔥", name: "Fire" },
  { emoji: "💡", name: "Idea" },
  { emoji: "✅", name: "Done" },
  { emoji: "❌", name: "Cross" },
  { emoji: "❓", name: "Question" },
  { emoji: "⚠️", name: "Warning" },
  { emoji: "😀", name: "Smile" },
] as const;
