// AUTHORED-BY Claude Opus 5.6
"use client";
/** Drawing the pictures, text boxes and shapes placed on a slide. */
import type { SlideObject } from "@jeswr/solid-slides";
import type { CSSProperties, ReactNode } from "react";
import {
  cssColour,
  flips,
  holdsText,
  isLine,
  lineEnds,
  outline,
  shapeOf,
  strokeOf,
  textRoom,
  textSizeOf,
} from "../lib/objects";
import { entranceOf, type Reveal, revealMark } from "../lib/reveal";
import { type PictureMode, SlidePicture } from "./slide-picture";
import { FitText, SlideMarkdown } from "./slide-text";

export const placeOf = ({ x, y, width, height, rotation }: SlideObject): CSSProperties => ({
  left: x,
  top: y,
  width,
  height,
  ...(rotation ? { rotate: `${rotation}deg` } : {}),
});
/** The path of a line, from its start to where its arrow's head begins, and the head. */
function linePaths(object: SlideObject) {
  const [from, to] = lineEnds({ ...object, x: 0, y: 0 });
  const stroke = strokeOf(object);
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (object.shape !== "arrow" || !length) return { line: `M${from.x} ${from.y}L${to.x} ${to.y}` };
  const size = Math.min(length, 3 * stroke + 6);
  const [ux, uy] = [(to.x - from.x) / length, (to.y - from.y) / length];
  const base = { x: to.x - ux * size, y: to.y - uy * size };
  const half = size / 2;
  return {
    line: `M${from.x} ${from.y}L${base.x} ${base.y}`,
    head: `M${to.x} ${to.y}L${base.x - uy * half} ${base.y + ux * half}L${base.x + uy * half} ${base.y - ux * half}Z`,
  };
}
export function ShapeArt({ object }: { object: SlideObject }) {
  const shape = shapeOf(object);
  const { width, height, alt } = object;
  const stroke = cssColour(object.stroke);
  const named = alt ? { role: "img", "aria-label": alt } : { "aria-hidden": true as const };
  if (isLine(object)) {
    const { line, head } = linePaths(object);
    const colour = stroke ?? "var(--sld-ink)";
    return (
      // biome-ignore lint/a11y/noSvgWithoutTitle: named by its description, or hidden without one.
      <svg className="sld-shape" {...named} width={width} height={height}>
        <path d={line} fill="none" stroke={colour} strokeWidth={strokeOf(object)} />
        {head && <path d={head} fill={colour} />}
      </svg>
    );
  }
  const flip = flips(object);
  const fill = cssColour(object.fill);
  if (!fill && !stroke) return null;
  return (
    // biome-ignore lint/a11y/noSvgWithoutTitle: named by its description, or hidden without one.
    <svg className="sld-shape" {...named} width={width} height={height}>
      <path
        d={outline(shape ?? "rectangle", width, height)}
        fill={fill ?? "none"}
        strokeLinejoin="round"
        {...(stroke ? { stroke, strokeWidth: strokeOf(object) } : {})}
        {...(flip.x || flip.y
          ? {
              transform: `translate(${flip.x ? width : 0} ${flip.y ? height : 0}) scale(${flip.x ? -1 : 1} ${flip.y ? -1 : 1})`,
            }
          : {})}
      />
    </svg>
  );
}
/** The box for an object's words, shown or being typed. */
export function ObjectText({ object, children }: { object: SlideObject; children?: ReactNode }) {
  const { text = "" } = object;
  const align = object.textAlign;
  return (
    <div
      className="sld-object-text"
      data-middle={object.shape ? "" : undefined}
      style={{
        color: cssColour(object.textColour) ?? "var(--sld-ink)",
        ...(align === "center" || align === "end" ? { textAlign: align } : {}),
      }}
    >
      <FitText
        box={textRoom(object)}
        size={textSizeOf(object)}
        className="sld-placed-text"
        watch={text}
      >
        {children ?? <SlideMarkdown text={text} />}
      </FitText>
    </div>
  );
}
export function ObjectView({
  object,
  mode,
  reveal,
  onSize,
  children,
}: {
  object: SlideObject;
  mode: PictureMode;
  /** How far the slide has come while presenting; everything is there without it. */
  reveal?: Reveal | undefined;
  onSize?: ((size: { width: number; height: number }) => void) | undefined;
  /** The editor for its text, while someone writes in it. */
  children?: ReactNode;
}) {
  const entrance = entranceOf(object);
  return (
    <div
      className="sld-object"
      style={placeOf(object)}
      {...(reveal && entrance && revealMark(object.entranceClick ?? 0, entrance, reveal))}
    >
      {object.image ? (
        <SlidePicture
          url={object.image}
          kind="image"
          mode={mode}
          alt={object.alt ?? ""}
          onSize={onSize}
        />
      ) : (
        <ShapeArt object={object} />
      )}
      {holdsText(object) && (children || object.text?.trim()) && (
        <ObjectText object={object}>{children}</ObjectText>
      )}
    </div>
  );
}
export function SlideObjects({
  objects = [],
  behind,
  mode,
  reveal,
}: {
  objects: readonly SlideObject[] | undefined;
  /** Those drawn behind the slide's title and text, or those in front. */
  behind: boolean;
  mode: PictureMode;
  reveal?: Reveal | undefined;
}) {
  return objects
    .filter((object) => !!object.behindText === behind)
    .map((object) => <ObjectView key={object.id} object={object} mode={mode} reveal={reveal} />);
}
