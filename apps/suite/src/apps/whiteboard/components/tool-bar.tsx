// AUTHORED-BY Claude Opus 5.6
"use client";
import { IconButton } from "@jeswr/suite-ui";
import { Lock, LockOpen } from "lucide-react";
import { memo, useEffect, useRef } from "react";
import { TOOLS, type Tool } from "./tools";

export const ToolBar = memo(function ToolBar({
  tool,
  keep,
  onTool,
  onKeep,
  onImage,
}: {
  tool: Tool;
  /** Stay on the chosen tool after each shape. */
  keep: boolean;
  onTool: (tool: Tool, byPointer: boolean) => void;
  onKeep: () => void;
  onImage: () => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a tool chosen by its key may be scrolled out of the row.
  useEffect(() => {
    row.current
      ?.querySelector('[aria-pressed="true"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [tool]);
  return (
    <div className="wb-toolbar" role="toolbar" aria-label="Drawing tools" ref={row}>
      {TOOLS.map(({ id, label, key, icon: Icon }) => (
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
      ))}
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
