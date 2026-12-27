// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import { isPolygonKind, POLYGONS, type PolygonKind } from "@jeswr/excalidraw-scene";
import { IconButton, Popover, PopoverContent, PopoverTrigger } from "@jeswr/suite-ui";
import { Lock, LockOpen } from "lucide-react";
import { type KeyboardEvent, memo, useRef, useState } from "react";
import { SHAPES, STICKERS, TOOLS, type Tool } from "./tools";
import { useCompactTools, usePhone } from "./use-phone";

// Keep the same DOM, visual and keyboard order. On a phone these are two rows of seven.
const compactOrder: readonly (typeof TOOLS)[number]["id"][] = [
  "select",
  "hand",
  "freedraw",
  "highlighter",
  "eraser",
  "text",
  "note",
  "rectangle",
  "shape",
  "arrow",
  "sticker",
  "comment",
  "image",
];
const compactTools = compactOrder.map(
  (id) => TOOLS.find((tool) => tool.id === id) as (typeof TOOLS)[number],
);
const moreShapes = TOOLS.filter(({ id }) => !compactOrder.includes(id));

/** One Tab stop for the whole toolbar. Arrow keys explore it without changing the tool. */
function moveFocus(event: KeyboardEvent<HTMLDivElement>, rows: boolean) {
  const { currentTarget: bar, target, key } = event;
  if (event.altKey || event.metaKey || event.ctrlKey || !bar.contains(target as Node)) return;
  const buttons = [...bar.querySelectorAll("button")];
  const index = buttons.indexOf(target as HTMLButtonElement);
  const count = buttons.length;
  const step = rows ? 7 : 1;
  const next =
    key === "ArrowLeft"
      ? index - 1
      : key === "ArrowRight"
        ? index + 1
        : key === "ArrowUp"
          ? index - step
          : key === "ArrowDown"
            ? index + step
            : key === "Home"
              ? 0
              : key === "End"
                ? count - 1
                : undefined;
  if (next === undefined) return;
  event.preventDefault();
  buttons[(next + count) % count]?.focus();
}

function Outline({ kind }: { kind: PolygonKind }) {
  const corners = POLYGONS[kind].corners.map(([x, y]) => `${2 + x * 20},${3 + y * 18}`);
  return (
    <svg width={22} height={22} viewBox="0 0 24 24" className="wb-outline" aria-hidden="true">
      <polygon points={corners.join(" ")} />
    </svg>
  );
}
export const ToolBar = memo(function ToolBar({
  tool,
  keep,
  onTool,
  onKeep,
  onImage,
  sticker,
  onSticker,
  onShape,
  canComment,
  mayDraw,
}: {
  tool: Tool;
  /** Stay on the chosen tool after each shape. */
  keep: boolean;
  onTool: (tool: Tool, byPointer: boolean) => void;
  onKeep: () => void;
  onImage: () => void;
  sticker: string;
  /** Chooses a sticker to put on the board. */
  onSticker: (emoji: string) => void;
  /** Chooses one of the shapes behind "More shapes" to draw. */
  onShape: (kind: PolygonKind) => void;
  canComment: boolean;
  /** Someone who may comment and no more has the tools for that. */
  mayDraw: boolean;
}) {
  const [picking, setPicking] = useState<"sticker" | "shape" | null>(null);
  const picked = useRef(false);
  const compact = useCompactTools();
  const phone = usePhone();
  const shown = (compact ? compactTools : TOOLS).filter(({ id }) =>
    id === "comment" ? canComment : mayDraw || id === "hand",
  );
  const extra = compact ? moreShapes : [];
  const shape = extra.find(({ id }) => id === tool);
  const shapeChosen = !!shape || isPolygonKind(tool);
  const [focus, setFocus] = useState<string>();
  const stop =
    shown.some(({ id }) => id === focus) || (mayDraw && focus === "keep")
      ? focus
      : ((shapeChosen ? "shape" : shown.find(({ id }) => id === tool)?.id) ?? shown[0]?.id);
  return (
    <div
      className="wb-toolbar"
      role="toolbar"
      aria-label={mayDraw ? "Drawing tools" : "Tools"}
      data-draw={mayDraw ? "" : undefined}
      onFocus={(event) => {
        if (event.currentTarget.contains(event.target)) setFocus(event.target.dataset.tool);
      }}
      onKeyDown={(event) => moveFocus(event, phone && mayDraw)}
    >
      {shown.map(({ id, label, key, icon: Icon }) =>
        id === "sticker" || id === "shape" ? (
          <Popover
            key={id}
            open={picking === id}
            onOpenChange={(open) => setPicking(open ? id : null)}
          >
            <PopoverTrigger asChild>
              <IconButton
                data-tool={id}
                tabIndex={stop === id ? 0 : -1}
                label={`${label} (${key})`}
                aria-pressed={id === "shape" ? shapeChosen : tool === id}
                variant="ghost"
              >
                {id === "shape" && shape ? (
                  <shape.icon size={19} aria-hidden="true" />
                ) : id === "shape" && isPolygonKind(tool) ? (
                  <Outline kind={tool} />
                ) : tool === id ? (
                  <span aria-hidden="true">{sticker}</span>
                ) : (
                  <Icon size={19} aria-hidden="true" />
                )}
              </IconButton>
            </PopoverTrigger>
            <PopoverContent
              className="wb-stickers"
              data-compact-shapes={id === "shape" && compact ? "" : undefined}
              aria-label={id === "shape" ? "Shapes" : "Stickers"}
              onCloseAutoFocus={(event) => {
                // The canvas has it once there is a sticker to put down.
                if (picked.current) event.preventDefault();
                picked.current = false;
              }}
            >
              {(id === "shape"
                ? [
                    ...extra.map(({ id, label, key, icon: Picture }) => ({
                      name: `${label} (${key})`,
                      picture: <Picture size={20} aria-hidden="true" />,
                      pick: () => onTool(id as Tool, true),
                    })),
                    ...SHAPES.map(({ kind, name }) => ({
                      name,
                      picture: <Outline kind={kind} />,
                      pick: () => onShape(kind),
                    })),
                  ]
                : STICKERS.map(({ emoji, name }) => ({
                    name,
                    picture: emoji,
                    pick: () => onSticker(emoji),
                  }))
              ).map(({ name, picture, pick }) => (
                <button
                  key={name}
                  type="button"
                  className="wb-sticker"
                  aria-label={name}
                  title={name}
                  onClick={() => {
                    picked.current = true;
                    setPicking(null);
                    pick();
                  }}
                >
                  {picture}
                </button>
              ))}
            </PopoverContent>
          </Popover>
        ) : (
          <IconButton
            key={id}
            data-tool={id}
            tabIndex={stop === id ? 0 : -1}
            label={`${label} (${key})`}
            {...(id === "image" ? {} : { "aria-pressed": tool === id })}
            variant="ghost"
            // A click made by a key has no detail; the keyboard then stays on the row.
            onClick={(event) => (id === "image" ? onImage() : onTool(id, event.detail > 0))}
          >
            <Icon size={19} aria-hidden="true" />
          </IconButton>
        ),
      )}
      {mayDraw && (
        <>
          <span className="wb-divider" />
          <IconButton
            label="Keep tool selected (Q)"
            data-tool="keep"
            tabIndex={stop === "keep" ? 0 : -1}
            aria-pressed={keep}
            variant="ghost"
            onClick={onKeep}
          >
            {keep ? (
              <Lock size={17} aria-hidden="true" />
            ) : (
              <LockOpen size={17} aria-hidden="true" />
            )}
          </IconButton>
        </>
      )}
    </div>
  );
});
