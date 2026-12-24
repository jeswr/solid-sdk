// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  elementCentre,
  elementToSvg,
  imageSource,
  isRenderable,
  pictureView,
  type Scene,
  type SceneElement,
  writtenIn,
} from "@jeswr/excalidraw-scene";
import { memo } from "react";
import { kindOf } from "../state/style";

const SceneShape = memo(function SceneShape({
  element,
  source,
  halo,
}: {
  element: SceneElement;
  source: string | null;
  halo: string | undefined;
}) {
  // A picture is passed as an attribute, so moving it never parses its data again.
  if (source) {
    const [x, y] = elementCentre(element);
    const { crop, flip } = pictureView(element);
    const { width, height } = element;
    const turned = `rotate(${(element.angle * 180) / Math.PI} ${x} ${y})`;
    return (
      <g
        opacity={element.opacity / 100}
        transform={`${turned} translate(${element.x} ${element.y})${flip ? ` ${flip}` : ""}`}
      >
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
    );
  }
  // Each changed element crosses the sanitiser; unchanged immutable elements keep their SVG.
  let markup = "";
  try {
    markup = elementToSvg(element, halo);
  } catch {
    // Invalid transient geometry stays out of markup; commit reports the validation error.
  }
  // biome-ignore lint/security/noDangerouslySetInnerHtml lint/style/useNamingConvention: escaped SDK SVG only.
  return <g dangerouslySetInnerHTML={{ __html: markup }} />;
});
/** The drawing itself. `hidden` is the text being typed, which the text box shows instead. */
export const SceneLayer = memo(function SceneLayer({
  elements,
  files,
  background,
  hidden,
}: {
  elements: Scene["elements"];
  files: Scene["files"];
  background: string;
  hidden: string | null;
}) {
  const arrows = new Set(elements.filter((e) => e.type === "arrow").map((e) => e.id));
  return elements
    .filter((e) => isRenderable(e) && e.id !== hidden)
    .map((element) => (
      <SceneShape
        key={element.id}
        element={element}
        source={imageSource(files, element)}
        halo={arrows.has(element.containerId as string) ? background : undefined}
      />
    ));
});

const NAMES: Record<string, string> = { note: "sticky note", freedraw: "pen stroke" };
/** Every shape as a button, for people who can't use the canvas by sight or pointer. */
export const ShapeList = memo(function ShapeList({
  elements,
  onSelect,
}: {
  elements: Scene["elements"];
  onSelect: (id: string) => void;
}) {
  const labels = new Map(
    elements
      .filter((e) => e.type === "text" && !e.isDeleted && e.containerId)
      .map((e) => [e.containerId as string, e]),
  );
  const inside = new Set([...labels.values()].map((e) => e.id));
  const ids = new Set(elements.filter((e) => !e.isDeleted).map((e) => e.id));
  return (
    <div className="wb-sr-only">
      <h2>Shapes on this board</h2>
      <ul>
        {elements
          .filter((e) => isRenderable(e) && !(inside.has(e.id) && ids.has(e.containerId as string)))
          .map((e, index) => (
            <li key={e.id}>
              <button type="button" onClick={() => onSelect(e.id)}>
                {index + 1}.{" "}
                {e.type === "text"
                  ? writtenIn(e)
                  : `${NAMES[kindOf(e)] ?? e.type}${labels.has(e.id) ? ` “${writtenIn(labels.get(e.id) as SceneElement)}”` : ""}`}{" "}
                at {Math.round(e.x)}, {Math.round(e.y)}
                {e.locked ? ", locked" : ""}
              </button>
            </li>
          ))}
      </ul>
    </div>
  );
});
