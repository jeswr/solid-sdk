// AUTHORED-BY Claude Opus 5.6
"use client";
import { IconButton, Popover, PopoverContent, PopoverTrigger } from "@jeswr/suite-ui";
import { Lock, LockOpen } from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import { STICKERS, TOOLS, type Tool } from "./tools";

export const ToolBar = memo(function ToolBar({
  tool,
  keep,
  onTool,
  onKeep,
  onImage,
  sticker,
  onSticker,
  canComment,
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
  canComment: boolean;
}) {
  const [picking, setPicking] = useState(false);
  const picked = useRef(false);
  const row = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a tool chosen by its key may be scrolled out of the row.
  useEffect(() => {
    row.current
      ?.querySelector('[aria-pressed="true"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [tool]);
  return (
    <div className="wb-toolbar" role="toolbar" aria-label="Drawing tools" ref={row}>
      {TOOLS.filter(({ id }) => id !== "comment" || canComment).map(
        ({ id, label, key, icon: Icon }) =>
          id === "sticker" ? (
            <Popover key={id} open={picking} onOpenChange={setPicking}>
              <PopoverTrigger asChild>
                <IconButton
                  data-tool={id}
                  label={`${label} (${key})`}
                  aria-pressed={tool === id}
                  variant="ghost"
                >
                  {tool === id ? (
                    <span aria-hidden="true">{sticker}</span>
                  ) : (
                    <Icon size={19} aria-hidden="true" />
                  )}
                </IconButton>
              </PopoverTrigger>
              <PopoverContent
                className="wb-stickers"
                aria-label="Stickers"
                onCloseAutoFocus={(event) => {
                  // The canvas has it once there is a sticker to put down.
                  if (picked.current) event.preventDefault();
                  picked.current = false;
                }}
              >
                {STICKERS.map(({ emoji, name }) => (
                  <button
                    key={emoji}
                    type="button"
                    className="wb-sticker"
                    aria-label={name}
                    title={name}
                    onClick={() => {
                      picked.current = true;
                      setPicking(false);
                      onSticker(emoji);
                    }}
                  >
                    {emoji}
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
      <span className="wb-divider" />
      <IconButton
        label="Keep tool selected (Q)"
        aria-pressed={keep}
        variant="ghost"
        onClick={onKeep}
      >
        {keep ? <Lock size={17} aria-hidden="true" /> : <LockOpen size={17} aria-hidden="true" />}
      </IconButton>
    </div>
  );
});
