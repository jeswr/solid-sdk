// AUTHORED-BY Claude Opus 5.6
"use client";
import { elementBounds, isRenderable, type Scene } from "@jeswr/excalidraw-scene";
import { memo, useEffect, useRef, useState } from "react";
import { type DrawnArea, isInArea } from "../lib/cull";

/** As long as the outline takes to fade in whiteboard.css. */
export const MARKED_MS = 2000;
const GAP = 5;
/** Outlines what someone else has just drawn. Each new list in `arrived` is shown for a moment. */
export const ArrivalMarks = memo(function ArrivalMarks({
  arrived,
  elements,
  area,
  zoom,
}: {
  arrived: readonly string[];
  elements: Scene["elements"];
  area: DrawnArea | null;
  zoom: number;
}) {
  // The next change may come while the last one still fades, and leaves it to do so.
  const [lists, setLists] = useState<{ ids: readonly string[]; key: number }[]>([]);
  const made = useRef(0);
  const [timers] = useState(() => new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    if (!arrived.length) return;
    const key = ++made.current;
    setLists((now) => [
      ...now.map((list) => ({ ...list, ids: list.ids.filter((id) => !arrived.includes(id)) })),
      { ids: arrived, key },
    ]);
    const timer = setTimeout(() => {
      timers.delete(timer);
      setLists((now) => now.filter((list) => list.key !== key));
    }, MARKED_MS);
    timers.add(timer);
  }, [arrived, timers]);
  useEffect(
    () => () => {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
    },
    [timers],
  );
  if (!lists.length) return null;
  const shapes = new Map(elements.map((e) => [e.id, e]));
  const gap = GAP / zoom;
  return (
    // biome-ignore lint/a11y/noAriaHiddenOnFocusable: nothing in here takes the focus.
    <g className="wb-arrivals" aria-hidden="true" pointerEvents="none">
      {lists.flatMap(({ ids, key }) =>
        ids.map((id) => {
          const e = shapes.get(id);
          if (!e || !isRenderable(e) || !isInArea(e, area)) return null;
          const { x, y, width, height } = elementBounds(e);
          return (
            <rect
              key={`${key} ${id}`}
              className="wb-arrived"
              x={x - gap}
              y={y - gap}
              width={width + gap * 2}
              height={height + gap * 2}
              rx={gap}
              strokeWidth={2.5 / zoom}
            />
          );
        }),
      )}
    </g>
  );
});
