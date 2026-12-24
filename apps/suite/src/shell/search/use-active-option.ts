// AUTHORED-BY Claude Opus 5.6
"use client";
import { useEffect, useState } from "react";

/**
 * The highlighted option of a search box's list, held by ID: more results may arrive above it
 * while the index is built. Two options can share an ID, so its position decides while it still
 * holds. -1 is none.
 */
export function useActiveOption(listId: string, options: readonly string[]) {
  const [highlighted, setHighlighted] = useState<{ id: string; position: number }>();
  const active = !highlighted
    ? -1
    : options[highlighted.position] === highlighted.id
      ? highlighted.position
      : options.indexOf(highlighted.id);
  useEffect(() => {
    if (active >= 0)
      document.getElementById(`${listId}-option-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [active, listId]);
  /** Highlights the option at a position; -1 highlights none. */
  const setActive = (position: number) => {
    const id = options[position];
    setHighlighted(id === undefined ? undefined : { id, position });
  };
  /** Moves with the arrow keys, round from one end to the other. */
  const move = (key: "ArrowDown" | "ArrowUp") => {
    const count = options.length;
    setActive(key === "ArrowDown" ? (active + 1) % count : active <= 0 ? count - 1 : active - 1);
  };
  return { active, setActive, move };
}
