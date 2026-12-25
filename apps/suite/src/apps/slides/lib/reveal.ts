// AUTHORED-BY Claude Opus 5.6
/**
 * What comes onto a slide one click at a time while presenting. A slide opens at click 0; each
 * press forward shows what is set for the next click, and after the last one the next slide opens.
 */
import type { Slide, SlideObject } from "@jeswr/solid-slides";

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
export const lastObjectClick = ({ objects = [] }: Pick<Slide, "objects">): number =>
  Math.max(0, ...objects.map(({ entranceClick = 0 }) => entranceClick));
