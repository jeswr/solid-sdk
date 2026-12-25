// AUTHORED-BY Claude Opus 5.6
"use client";
import { type Scene, sceneBounds } from "@jeswr/excalidraw-scene";
import { IconButton, Input } from "@jeswr/suite-ui";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { findShapes } from "../lib/find";

/** Looks for words on the open board, and goes from one place that has them to the next. */
export function FindBar({
  scene,
  onShow,
  onClose,
}: {
  scene: Scene;
  /** Brings a shape into view and chooses it. */
  onShow: (id: string, box: ReturnType<typeof sceneBounds>) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [at, setAt] = useState(0);
  const asked = useDeferredValue(query);
  const found = useMemo(() => findShapes(scene, asked), [scene, asked]);
  const place = found.length ? Math.min(at, found.length - 1) : 0;
  const id = found[place];
  const show = useRef(() => {});
  show.current = () => {
    if (id) onShow(id, sceneBounds(scene, [id]));
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: goes to the match when it changes.
  useEffect(() => show.current(), [id, asked]);
  const step = (by: number) => {
    if (found.length) setAt((place + by + found.length) % found.length);
    if (found.length === 1) show.current();
  };
  return (
    <search className="wb-find" aria-label="Find on this board">
      <Input
        type="search"
        aria-label="Find on this board"
        placeholder="Find on this board"
        value={query}
        autoFocus
        onChange={(event) => {
          setQuery(event.target.value);
          setAt(0);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") step(event.shiftKey ? -1 : 1);
          else if (event.key === "Escape") onClose();
          else return;
          event.preventDefault();
          event.stopPropagation();
        }}
      />
      <span className="wb-find-count" role="status">
        {asked.trim() && (found.length ? `${place + 1} of ${found.length}` : "Not found")}
      </span>
      <IconButton
        label="Previous match"
        variant="ghost"
        disabled={!found.length}
        onClick={() => step(-1)}
      >
        <ChevronUp size={17} aria-hidden="true" />
      </IconButton>
      <IconButton
        label="Next match"
        variant="ghost"
        disabled={!found.length}
        onClick={() => step(1)}
      >
        <ChevronDown size={17} aria-hidden="true" />
      </IconButton>
      <IconButton label="Close find" variant="ghost" onClick={onClose}>
        <X size={17} aria-hidden="true" />
      </IconButton>
    </search>
  );
}
