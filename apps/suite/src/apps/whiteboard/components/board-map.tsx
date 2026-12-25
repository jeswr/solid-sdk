// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  type Bounds,
  elementBounds,
  isColour,
  isRenderable,
  type Scene,
  sceneBounds,
} from "@jeswr/excalidraw-scene";
import { memo, type PointerEvent, useDeferredValue, useMemo, useState } from "react";
import { canvasPoint, type Viewport } from "../lib/viewport";

const MAP = { width: 200, height: 130 };
/** The shapes as plain blocks, drawn again only when the board changes. */
const Blocks = memo(function Blocks({ elements }: { elements: Scene["elements"] }) {
  const paths = useMemo(() => {
    const byColour = new Map<string, string>();
    for (const e of elements) {
      if (!isRenderable(e) || e.containerId) continue;
      const { x, y, width, height } = elementBounds(e);
      const filled = e.backgroundColor !== "transparent" && isColour(e.backgroundColor);
      const colour = e.type === "frame" ? "" : filled ? e.backgroundColor : "currentColor";
      byColour.set(
        colour,
        `${byColour.get(colour) ?? ""}M${x} ${y}h${Math.max(1, width)}v${Math.max(1, height)}h${-Math.max(1, width)}z`,
      );
    }
    return [...byColour];
  }, [elements]);
  return paths.map(([colour, d]) =>
    colour ? (
      <path key={colour} d={d} fill={colour} fillOpacity={colour === "currentColor" ? 0.35 : 1} />
    ) : (
      <path
        key="sections"
        d={d}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.5}
        vectorEffect="non-scaling-stroke"
      />
    ),
  );
});
/** The least box round both. */
function around(a: Bounds, b: Bounds): Bounds {
  const [x, y] = [Math.min(a.x, b.x), Math.min(a.y, b.y)];
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}
/** The whole board, small, with a frame round what is on screen. Press or drag to go there. */
export function BoardMap({
  scene,
  view,
  size,
  onCentre,
}: {
  scene: Scene;
  view: Viewport;
  size: { width: number; height: number };
  onCentre: (x: number, y: number) => void;
}) {
  const settled = useDeferredValue(scene);
  const drawing = useMemo(
    () => (settled.elements.some(isRenderable) ? sceneBounds(settled) : null),
    [settled],
  );
  const [x, y] = canvasPoint(view, 0, 0);
  const seen: Bounds = { x, y, width: size.width / view.zoom, height: size.height / view.zoom };
  // The map holds still while it is dragged on, or it would run away from the pointer.
  const [held, setHeld] = useState<Bounds | null>(null);
  const all = held ?? (drawing ? around(drawing, seen) : seen);
  const room = Math.max(all.width / MAP.width, all.height / MAP.height, 1) * 1.1;
  const [width, height] = [MAP.width * room, MAP.height * room];
  const [left, top] = [all.x + (all.width - width) / 2, all.y + (all.height - height) / 2];
  const go = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    onCentre(
      left + ((event.clientX - box.left) / box.width) * width,
      top + ((event.clientY - box.top) / box.height) * height,
    );
  };
  return (
    <div className="wb-map">
      <svg
        className="wb-map-picture"
        viewBox={`${left} ${top} ${width} ${height}`}
        width={MAP.width}
        height={MAP.height}
        role="img"
        aria-label="Map of the board"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          setHeld(all);
          go(event);
        }}
        onPointerMove={(event) => event.buttons && go(event)}
        onPointerUp={() => setHeld(null)}
        onPointerCancel={() => setHeld(null)}
      >
        <Blocks elements={settled.elements} />
        <rect {...seen} className="wb-map-view" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}
