// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  absolutePoints,
  type Bounds,
  canHoldLabel,
  elementCentre,
  type Guide,
  localBounds,
  type Point,
  polygonOf,
  resizeHandle,
  rotatePoint,
  type Scene,
  type SceneElement,
  sceneBounds,
} from "@jeswr/excalidraw-scene";
import { memo } from "react";

/** Past this many, one frame round them all says enough. */
const MOST_OUTLINES = 100;
const CORNERS = ["nw", "ne", "sw", "se"] as const;
/** Paths with a handle on each point have no box to resize or turn. */
const isLine = (e: SceneElement) =>
  (e.type === "line" || e.type === "arrow") && (e.points?.length ?? 0) <= 20 && !polygonOf(e);

function Handle({
  at,
  zoom,
  round,
  small,
  ...target
}: {
  at: Point;
  zoom: number;
  round?: boolean;
  small?: boolean;
  "data-resize"?: string;
  "data-point"?: number;
  "data-rotate"?: string;
  "data-middle"?: number;
}) {
  const size = (small ? 7 : 10) / zoom;
  // The invisible square is what a finger or pointer catches.
  const reach = 26 / zoom;
  return (
    <g {...target}>
      <rect
        x={at[0] - reach / 2}
        y={at[1] - reach / 2}
        width={reach}
        height={reach}
        fill="transparent"
      />
      <rect
        x={at[0] - size / 2}
        y={at[1] - size / 2}
        width={size}
        height={size}
        rx={round ? size / 2 : 2 / zoom}
        fill="var(--wb-handle)"
        stroke="var(--wb-accent)"
        strokeWidth={1.5 / zoom}
      />
    </g>
  );
}
/** Shapes a diagram is made of, which the next one can be added beside. */
export const canGrow = (e: SceneElement) => canHoldLabel(e) && e.type !== "arrow";
/** Out from the middle of each side. The turning handle is further out than the top one. */
const SIDES = { n: [0.5, 0, 0, -1], e: [1, 0.5, 1, 0], s: [0.5, 1, 0, 1], w: [0, 0.5, -1, 0] };
export type Side = keyof typeof SIDES;
/** The smallest a shape can be on screen and still have room for these. */
const ROOM = 44;
/** Buttons on each side that add the next shape, or start an arrow when dragged. */
function GrowHandles({ of: e, zoom }: { of: SceneElement; zoom: number }) {
  if (Math.min(e.width, e.height) * zoom < ROOM) return null;
  const box = localBounds(e);
  const centre = elementCentre(e);
  return (Object.keys(SIDES) as Side[]).map((name) => {
    const [across, down, dx, dy] = SIDES[name] as [number, number, number, number];
    const away = 22 / zoom;
    const [x, y] = rotatePoint(
      [e.x + box.x + box.width * across + dx * away, e.y + box.y + box.height * down + dy * away],
      centre,
      e.angle,
    );
    const r = 8 / zoom;
    const arm = 4 / zoom;
    return (
      <g key={name} data-grow={name}>
        <title>Click to add the next shape, or drag an arrow</title>
        <circle cx={x} cy={y} r={14 / zoom} fill="transparent" />
        <circle cx={x} cy={y} r={r} className="wb-grow" strokeWidth={1.5 / zoom} />
        <path
          d={`M${x - arm} ${y}h${arm * 2}M${x} ${y - arm}v${arm * 2}`}
          stroke="var(--wb-accent)"
          strokeWidth={1.5 / zoom}
        />
      </g>
    );
  });
}
function outlineOf(e: SceneElement, zoom: number, gap: number) {
  const box = localBounds(e);
  const [cx, cy] = elementCentre(e);
  const by = gap / zoom;
  return {
    x: e.x + box.x - by,
    y: e.y + box.y - by,
    width: box.width + by * 2,
    height: box.height + by * 2,
    transform: `rotate(${(e.angle * 180) / Math.PI} ${cx} ${cy})`,
  };
}
/** Everything drawn over the shapes: the selection, its handles, guides and the marquee. */
export const SelectionFrame = memo(function SelectionFrame({
  scene,
  selected,
  targets,
  zoom,
  marquee,
  guides,
  busy,
}: {
  scene: Scene;
  selected: SceneElement[];
  /** Shapes an arrow being drawn would attach to. */
  targets: string[];
  zoom: number;
  marquee: Bounds | null;
  guides: Guide[];
  /** Handles step aside while a shape is moving. */
  busy: boolean;
}) {
  const only = selected.length === 1 ? selected[0] : undefined;
  const locked = selected.some((e) => e.locked);
  const bounds =
    selected.length > 1
      ? sceneBounds(
          scene,
          selected.map((e) => e.id),
        )
      : null;
  const line = { fill: "none", stroke: "var(--wb-accent)", strokeWidth: 1.5 / zoom };
  const frame = only && !isLine(only) ? outlineOf(only, zoom, 4) : null;
  const grows = only && canGrow(only);
  const turn = (e: Bounds & { transform?: string }, arm = grows ? 46 : 20) => (
    <g data-rotate="" transform={e.transform}>
      <line
        x1={e.x + e.width / 2}
        x2={e.x + e.width / 2}
        y1={e.y}
        y2={e.y - arm / zoom}
        {...line}
      />
      <Handle at={[e.x + e.width / 2, e.y - arm / zoom]} zoom={zoom} round data-rotate="" />
    </g>
  );
  return (
    <g className="wb-selection">
      {scene.elements
        .filter((e) => targets.includes(e.id))
        .map((e) => (
          <rect key={e.id} {...outlineOf(e, zoom, 3)} {...line} strokeWidth={3 / zoom} />
        ))}
      {frame && (
        <>
          <rect {...frame} {...line} strokeDasharray={locked ? `${4 / zoom}` : undefined} />
          {only && !locked && !busy && (
            <>
              {only.type !== "frame" && turn(frame)}
              {grows && <GrowHandles of={only} zoom={zoom} />}
              {CORNERS.map((corner) => (
                <Handle
                  key={corner}
                  at={resizeHandle(only, corner)}
                  zoom={zoom}
                  data-resize={corner}
                />
              ))}
            </>
          )}
        </>
      )}
      {only && isLine(only) && (
        <>
          {locked && <rect {...outlineOf(only, zoom, 6)} {...line} strokeDasharray={4 / zoom} />}
          {!locked &&
            !busy &&
            only.elbowed !== true &&
            absolutePoints(only).map((point, i, all) => {
              const next = all[i + 1];
              if (!next || Math.hypot(next[0] - point[0], next[1] - point[1]) * zoom < 60)
                return null;
              return (
                <Handle
                  // biome-ignore lint/suspicious/noArrayIndexKey: a gap is its place along the path.
                  key={`middle-${i}`}
                  at={[(point[0] + next[0]) / 2, (point[1] + next[1]) / 2]}
                  zoom={zoom}
                  round
                  small
                  data-middle={i}
                />
              );
            })}
          {!locked &&
            absolutePoints(only)
              .map((point, i, all) => ({ point, i, end: i === 0 || i === all.length - 1 }))
              // An elbow arrow finds its own corners.
              .filter(({ end }) => end || only.elbowed !== true)
              .map(({ point, i }) => (
                <Handle key={i} at={point} zoom={zoom} round data-point={i} />
              ))}
        </>
      )}
      {bounds && (
        <>
          {(selected.length > MOST_OUTLINES ? [] : selected).map((e) => (
            <rect key={e.id} {...outlineOf(e, zoom, 2)} {...line} strokeWidth={1 / zoom} />
          ))}
          <rect
            x={bounds.x - 8 / zoom}
            y={bounds.y - 8 / zoom}
            width={bounds.width + 16 / zoom}
            height={bounds.height + 16 / zoom}
            {...line}
            strokeDasharray={`${4 / zoom} ${3 / zoom}`}
          />
          {!locked && !busy && (
            <>
              {turn({ ...bounds, y: bounds.y - 8 / zoom })}
              {CORNERS.map((corner) => (
                <Handle
                  key={corner}
                  at={[
                    corner.includes("w") ? bounds.x - 8 / zoom : bounds.x + bounds.width + 8 / zoom,
                    corner.includes("n")
                      ? bounds.y - 8 / zoom
                      : bounds.y + bounds.height + 8 / zoom,
                  ]}
                  zoom={zoom}
                  data-resize={corner}
                />
              ))}
            </>
          )}
        </>
      )}
      {guides.map((guide) => (
        <line
          key={guide.axis}
          className="wb-guide"
          strokeWidth={1 / zoom}
          {...(guide.axis === "x"
            ? { x1: guide.at, x2: guide.at, y1: guide.from, y2: guide.to }
            : { y1: guide.at, y2: guide.at, x1: guide.from, x2: guide.to })}
        />
      ))}
      {marquee && (
        <rect
          {...marquee}
          fill="var(--wb-accent)"
          fillOpacity="0.12"
          stroke="var(--wb-accent)"
          strokeWidth={1 / zoom}
        />
      )}
    </g>
  );
});
