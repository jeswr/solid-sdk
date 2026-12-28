// AUTHORED-BY Claude Opus 5.6
"use client";
import { elementBounds, frameName, isRenderable, type Scene } from "@jeswr/excalidraw-scene";
import { memo } from "react";
import { type DrawnArea, isInArea } from "../lib/cull";
import { linkOf } from "../lib/links";

const LETTER = 7.5;
/** A section's name, cut to its width on screen so that it doesn't run into the next one. */
function nameWithin(name: string, width: number) {
  const room = Math.max(3, Math.floor(width / LETTER));
  return name.length > room ? `${name.slice(0, room - 1).trimEnd()}…` : name;
}
/** Section names and link marks, which stay one size on screen however far away the board is. */
export const BoardMarks = memo(function BoardMarks({
  elements,
  area,
  zoom,
}: {
  elements: Scene["elements"];
  area: DrawnArea | null;
  zoom: number;
}) {
  const shown = elements.filter(
    (e) => (e.type === "frame" || e.link) && isRenderable(e) && isInArea(e, area),
  );
  return (
    <g className="wb-marks">
      {shown.map((e) => {
        const { x, y, width } = elementBounds(e);
        const link = linkOf(e);
        return (
          <g key={e.id}>
            {e.type === "frame" && (
              <g data-frame={e.id}>
                <rect
                  x={x}
                  y={y - 28 / zoom}
                  width={Math.max(44, frameName(e).length * 8) / zoom}
                  height={26 / zoom}
                  fill="transparent"
                />
                <text x={x} y={y - 9 / zoom} fontSize={13 / zoom}>
                  {nameWithin(frameName(e), width * zoom)}
                </text>
              </g>
            )}
            {link && zoom > 0.3 && (
              <a
                href={link}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Open ${link}`}
                onPointerDown={(event) => event.stopPropagation()}
              >
                <title>{link}</title>
                <g transform={`translate(${x + width} ${y}) scale(${1 / zoom})`}>
                  <rect x={-14} y={-14} width={28} height={28} rx={14} />
                  <path d="M-5 5 5-5M-3-5h8v8" />
                </g>
              </a>
            )}
          </g>
        );
      })}
    </g>
  );
});
