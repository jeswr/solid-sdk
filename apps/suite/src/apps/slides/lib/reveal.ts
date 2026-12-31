// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/**
 * What comes onto a slide one click at a time while presenting. A slide opens at click 0; each
 * press forward shows what is set for the next click, and after the last one the next slide opens.
 */
import { renderSlideMarkdown, type Slide, type SlideObject } from "@jeswr/solid-slides";
import { slideRegions } from "./design";
import { slideParts } from "./text/markdown";

/** How something can come in, by the name a file keeps. */
export const ENTRANCES = {
  appear: "Appear",
  fade: "Fade in",
  rise: "Rise",
  grow: "Grow",
} as const;
export type Entrance = keyof typeof ENTRANCES;
/** One from an app that knows more ways just appears; undefined for what is there from the start. */
export const entranceOf = ({ entrance, entranceClick }: SlideObject): Entrance | undefined =>
  entranceClick === undefined
    ? undefined
    : entrance !== undefined && Object.hasOwn(ENTRANCES, entrance)
      ? (entrance as Entrance)
      : "appear";
/** The last click any object waits for; 0 when none does. */
export const lastObjectClick = ({ objects = [] }: { objects?: readonly SlideObject[] }): number =>
  objects.reduce((last, { entranceClick = 0 }) => Math.max(last, entranceClick), 0);
/** How far a slide has come, and whether what this click brings should play its way in. */
export interface Reveal {
  click: number;
  arriving: boolean;
}
/** What marks something that comes at click `at`: still to come, on its way in, or just there. */
export const revealMark = (
  at: number,
  effect: Entrance,
  { click, arriving }: Reveal,
): { "data-waiting"?: ""; "data-enter"?: Entrance } =>
  at > click ? { "data-waiting": "" } : at === click && arriving ? { "data-enter": effect } : {};

const INLINE = ["br", "strong", "em", "del", "code", "a", "mark", "span"];
const VOID = ["br", "hr"];
/**
 * Gives every point in a slide's rendered text the attributes `mark` has for it, counting from 1.
 * A point is an item of a top-level list, or any other top-level block. Words that are in no block
 * of their own, such as those left of an HTML element slides don't show, are one point together.
 * `html` must be from `renderSlideMarkdown`, which closes every element and escapes < and >.
 */
export function markPoints(html: string, mark: (point: number) => string) {
  let points = 0;
  let depth = 0;
  let list = false;
  let loose = false;
  const endLoose = () => {
    const end = loose ? "</span>" : "";
    loose = false;
    return end;
  };
  const marked = html.replace(
    /<(\/?)([a-z0-9]+)([^>]*)>|[^<]+/g,
    (piece, close?: string, name?: string, rest?: string) => {
      const top = depth === 0;
      if (close) depth -= 1;
      else if (name && !VOID.includes(name)) depth += 1;
      if (close) return piece;
      const point = () => `<${name}${mark(++points)}${rest}>`;
      if (!top) return list && depth === 2 && name === "li" ? point() : piece;
      if (name && !INLINE.includes(name)) {
        list = name === "ul" || name === "ol";
        return endLoose() + (list ? piece : point());
      }
      if (loose || !(name || piece.trim())) return piece;
      list = false;
      loose = true;
      return `<span${mark(++points)}>${piece}`;
    },
  );
  return { html: marked + endLoose(), points };
}
/** How many points some of a slide's text has, as it is drawn. */
export const pointsOf = (markdown: string): number =>
  slideParts(markdown).reduce(
    (points, part) =>
      points +
      (typeof part === "string" ? markPoints(renderSlideMarkdown(part), () => "").points : 1),
    0,
  );
/** The text shown by this layout uses consecutive clicks starting at 1. */
export function textClicks(slide: Slide): number {
  if (!slide.pointByPoint) return 0;
  // Text that the layout has no room for waits for nothing. The shape of the slide changes no box.
  const { body, second } = slideRegions(slide, "16:9");
  return (body ? pointsOf(slide.body ?? "") : 0) + (second ? pointsOf(slide.secondBody ?? "") : 0);
}
/** The opening, then only clicks that reveal something. Never allocate by a file's click number. */
export function clickOrder(objects: readonly SlideObject[], points: number): number[] {
  const later = new Set<number>();
  for (const { entranceClick = 0 } of objects) if (entranceClick > points) later.add(entranceClick);
  return Array.from({ length: points + 1 }, (_, i) => i).concat([...later].sort((a, b) => a - b));
}
export const revealClicks = (slide: Slide) => clickOrder(slide.objects ?? [], textClicks(slide));
/** The click after which everything on the slide is there; 0 if it all is from the start. */
export function lastClick(slide: Slide): number {
  return Math.max(lastObjectClick(slide), textClicks(slide));
}
