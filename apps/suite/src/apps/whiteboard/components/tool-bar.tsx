// AUTHORED-BY Claude Opus 5.6
"use client";
import { isPolygonKind, POLYGONS, type PolygonKind } from "@jeswr/excalidraw-scene";
import { IconButton, Popover, PopoverContent, PopoverTrigger } from "@jeswr/suite-ui";
import { Lock, LockOpen } from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import { SHAPES, STICKERS, TOOLS, type Tool } from "./tools";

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
  const row = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a tool chosen by its key may be scrolled out of the row.
  useEffect(() => {
    row.current
      ?.querySelector('[aria-pressed="true"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [tool]);
  return (
    <div
      className="wb-toolbar"
      role="toolbar"
      aria-label={mayDraw ? "Drawing tools" : "Tools"}
      ref={row}
    >
      {TOOLS.filter(({ id }) => (id === "comment" ? canComment : mayDraw || id === "hand")).map(
        ({ id, label, key, icon: Icon }) =>
          id === "sticker" || id === "shape" ? (
            <Popover
              key={id}
              open={picking === id}
              onOpenChange={(open) => setPicking(open ? id : null)}
            >
              <PopoverTrigger asChild>
                <IconButton
                  data-tool={id}
                  label={`${label} (${key})`}
                  aria-pressed={id === "shape" ? isPolygonKind(tool) : tool === id}
                  variant="ghost"
                >
                  {id === "shape" && isPolygonKind(tool) ? (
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
                aria-label={id === "shape" ? "Shapes" : "Stickers"}
                onCloseAutoFocus={(event) => {
                  // The canvas has it once there is a sticker to put down.
                  if (picked.current) event.preventDefault();
                  picked.current = false;
                }}
              >
                {(id === "shape"
                  ? SHAPES.map(({ kind, name }) => ({
                      name,
                      picture: <Outline kind={kind} />,
                      pick: () => onShape(kind),
                    }))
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
