// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  elementParts,
  elementTransform,
  frameName,
  imageSource,
  isRenderable,
  looksSame,
  pictureView,
  polygonOf,
  type Scene,
  type SceneElement,
  writtenIn,
} from "@jeswr/excalidraw-scene";
import { memo, useDeferredValue, useRef } from "react";
import { type DrawnArea, isInArea, isTooSmallToRead } from "../lib/cull";
import { kindOf } from "../state/style";
import { nameOfPolygon } from "./tools";

/** Words too small to read, as one bar for each row. */
function TextBars({ element }: { element: SceneElement }) {
  const rows = (element.text as string).split("\n");
  const longest = Math.max(1, ...rows.map((row) => row.length));
  const height = element.height / rows.length;
  const share = element.textAlign === "center" ? 0.5 : element.textAlign === "right" ? 1 : 0;
  const path = rows.map((row, i) => {
    const width = (element.width * row.trim().length) / longest;
    return `M${(element.width - width) * share} ${height * (i + 0.25)}h${width}v${height / 2}h${-width}z`;
  });
  return <path d={path.join("")} fill={element.strokeColor} fillOpacity={0.5} />;
}
const SceneShape = memo(function SceneShape({
  element,
  source,
  halo,
  tiny,
}: {
  element: SceneElement;
  source: string | null;
  halo: string | undefined;
  tiny: boolean;
}) {
  // Kept while the shape only moves, which then changes one attribute.
  const drawn = useRef<{ element: SceneElement; halo: string | undefined; body: string } | null>(
    null,
  );
  const place = { opacity: element.opacity / 100, transform: elementTransform(element) };
  // A picture is passed as an attribute, so moving it never parses its data again.
  if (source) {
    const { crop, flip } = pictureView(element);
    const { width, height } = element;
    return (
      <g {...place}>
        <g transform={flip ?? undefined}>
          {crop ? (
            <svg
              aria-hidden="true"
              width={width}
              height={height}
              viewBox={`${crop.x} ${crop.y} ${crop.width} ${crop.height}`}
              preserveAspectRatio="none"
              overflow="hidden"
            >
              <image
                href={source}
                width={crop.naturalWidth}
                height={crop.naturalHeight}
                preserveAspectRatio="none"
              />
            </svg>
          ) : (
            <image href={source} width={width} height={height} preserveAspectRatio="none" />
          )}
        </g>
      </g>
    );
  }
  if (tiny)
    return (
      <g {...place}>
        <TextBars element={element} />
      </g>
    );
  let kept = drawn.current;
  if (!kept || kept.halo !== halo || !looksSame(kept.element, element)) {
    let body = "";
    try {
      // Each changed element crosses the sanitiser.
      body = elementParts(element, halo)?.body ?? "";
    } catch {
      // Invalid transient geometry stays out of markup; commit reports the validation error.
    }
    kept = { element, halo, body };
    drawn.current = kept;
  }
  return (
    // biome-ignore lint/security/noDangerouslySetInnerHtml lint/style/useNamingConvention: escaped SDK SVG only.
    <g {...place} dangerouslySetInnerHTML={{ __html: kept.body }} />
  );
});
/** The drawing itself. `hidden` is the text being typed, which the text box shows instead. */
export const SceneLayer = memo(function SceneLayer({
  elements,
  files,
  background,
  hidden,
  area,
}: {
  elements: Scene["elements"];
  files: Scene["files"];
  background: string;
  hidden: string | null;
  /** Shapes outside it are not drawn. */
  area: DrawnArea | null;
}) {
  const shown = elements.filter((e) => isRenderable(e) && e.id !== hidden && isInArea(e, area));
  const arrows = new Set(shown.filter((e) => e.type === "arrow").map((e) => e.id));
  return shown.map((element) => (
    <SceneShape
      key={element.id}
      element={element}
      source={imageSource(files, element)}
      halo={arrows.has(element.containerId as string) ? background : undefined}
      tiny={isTooSmallToRead(element, area)}
    />
  ));
});

const NAMES: Record<string, string> = {
  note: "sticky note",
  freedraw: "pen stroke",
  highlighter: "highlighter stroke",
  frame: "section",
  embeddable: "web page",
};
/** What a shape is called, with its words when it has any. */
function nameWith(e: SceneElement, label: SceneElement | undefined): string {
  if (e.type === "text") return writtenIn(e);
  const words = e.type === "frame" ? frameName(e) : label && writtenIn(label);
  const polygon = polygonOf(e);
  return `${polygon ? nameOfPolygon(polygon) : (NAMES[kindOf(e)] ?? e.type)}${words === undefined ? "" : ` “${words}”`}`;
}
export const nameOfShape = (scene: Scene, e: SceneElement) =>
  nameWith(
    e,
    scene.elements.find((other) => other.containerId === e.id && !other.isDeleted),
  );
const ShapeButton = memo(function ShapeButton({
  element: e,
  label,
  place,
  chosen,
  onSelect,
}: {
  element: SceneElement;
  label: SceneElement | undefined;
  place: number;
  chosen: boolean;
  onSelect: (id: string, more: boolean) => void;
}) {
  return (
    <li>
      <button
        type="button"
        aria-pressed={chosen}
        onClick={(event) => onSelect(e.id, event.shiftKey || event.ctrlKey || event.metaKey)}
      >
        {place}. {nameWith(e, label)} at {Math.round(e.x)}, {Math.round(e.y)}
        {e.locked ? ", locked" : ""}
      </button>
    </li>
  );
});
/** Include a label in the name of its shape. A label left on its own still counts. */
function shapesAndLabels(elements: Scene["elements"]) {
  const labels = new Map(
    elements
      .filter((e) => e.type === "text" && !e.isDeleted && e.containerId)
      .map((e) => [e.containerId as string, e]),
  );
  const inside = new Set([...labels.values()].map((e) => e.id));
  const ids = new Set(elements.filter((e) => !e.isDeleted).map((e) => e.id));
  const shapes = elements.filter(
    (e) => isRenderable(e) && !(inside.has(e.id) && ids.has(e.containerId as string)),
  );
  return { shapes, labels };
}
/** Read a preview without needing to see the drawing or zoom in to read its words. */
export function ShapeNames({ scene, label }: { scene: Scene; label: string }) {
  const { shapes, labels } = shapesAndLabels(scene.elements);
  return shapes.length ? (
    <ol aria-label={label} className="wb-shape-names">
      {shapes.map((e) => (
        <li key={e.id} dir="auto">
          {nameWith(e, labels.get(e.id))}
        </li>
      ))}
    </ol>
  ) : (
    <p>This drawing is empty.</p>
  );
}
/** Every shape as a button, for people who can't use the canvas by sight or pointer. */
export const ShapeList = memo(function ShapeList({
  elements: latest,
  selected,
  onSelect,
}: {
  elements: Scene["elements"];
  selected: readonly string[];
  onSelect: (id: string, more: boolean) => void;
}) {
  // The canvas comes first: on a large board this follows when there is time.
  const { shapes, labels } = shapesAndLabels(useDeferredValue(latest));
  const chosen = new Set(selected);
  return (
    <div className="wb-sr-only">
      <h2>Shapes on this board</h2>
      <p>Enter selects a shape. Shift and Enter selects more than one.</p>
      <ul>
        {shapes.map((e, index) => (
          <ShapeButton
            key={e.id}
            element={e}
            label={labels.get(e.id)}
            place={index + 1}
            chosen={chosen.has(e.id)}
            onSelect={onSelect}
          />
        ))}
      </ul>
    </div>
  );
});
