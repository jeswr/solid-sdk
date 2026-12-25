// AUTHORED-BY Claude Opus 5.6
/**
 * Pictures, text boxes and shapes placed freely on a slide: what they look like and how they move.
 * Everything is measured as in `design.ts`, on a slide 960 wide.
 */
import type { Deck, Slide, SlideObject } from "@jeswr/solid-slides";
import { BODY_SIZE, type Box, isPlaced, SLIDE_WIDTH, slideHeight } from "./design";

/** Each shape's name, and what PowerPoint calls it. */
export const SHAPES = {
  rectangle: { label: "Rectangle", preset: "rect" },
  rounded: { label: "Rounded rectangle", preset: "roundRect" },
  ellipse: { label: "Ellipse", preset: "ellipse" },
  triangle: { label: "Triangle", preset: "triangle" },
  diamond: { label: "Diamond", preset: "diamond" },
  star: { label: "Star", preset: "star5" },
  "block-arrow": { label: "Block arrow", preset: "rightArrow" },
  line: { label: "Line", preset: "line" },
  arrow: { label: "Arrow", preset: "line" },
} as const;
export type Shape = keyof typeof SHAPES;
/** The shape to draw: one from an app that knows more shapes is drawn as a rectangle. */
export const shapeOf = ({ shape }: SlideObject): Shape | undefined =>
  shape === undefined ? undefined : Object.hasOwn(SHAPES, shape) ? (shape as Shape) : "rectangle";
export const isLine = (object: SlideObject) => object.shape === "line" || object.shape === "arrow";
/** Only pictures and lines never hold words. */
export const holdsText = (object: SlideObject) => !object.image && !isLine(object);
/** A box for text and nothing else, which grows with what is written in it. */
export const isTextBox = (object: SlideObject) => !object.image && !object.shape;

/** Colours that follow the theme, by the name a file keeps. */
export const THEME_COLOURS = {
  accent: "Accent",
  ink: "Text",
  muted: "Quiet text",
  soft: "Soft",
  paper: "Background",
} as const;
export type ThemeColour = keyof typeof THEME_COLOURS;
const CSS_COLOURS: Record<ThemeColour, string> = {
  accent: "var(--sld-accent)",
  ink: "var(--sld-ink)",
  muted: "var(--sld-muted)",
  soft: "var(--sld-soft)",
  paper: "var(--sld-ground)",
};
/** The theme's name for a colour, or the colour itself; undefined for anything else in a file. */
export function knownColour(colour: string | undefined): ThemeColour | `#${string}` | undefined {
  if (colour === undefined) return undefined;
  if (Object.hasOwn(THEME_COLOURS, colour)) return colour as ThemeColour;
  return /^#[0-9a-f]{6}$/i.test(colour) ? (colour as `#${string}`) : undefined;
}
export function cssColour(colour: string | undefined): string | undefined {
  const known = knownColour(colour);
  return known && (known.startsWith("#") ? known : CSS_COLOURS[known as ThemeColour]);
}

export const TEXT_SIZES = [12, 14, 18, 20, 24, 28, 36, 44, 54, 72, 96] as const;
export const textSizeOf = ({ textSize }: SlideObject) =>
  Math.min(400, Math.max(4, textSize ?? BODY_SIZE.content));
export const STROKE = 3;
export const strokeOf = ({ strokeWidth }: SlideObject) => Math.min(60, strokeWidth ?? STROKE);

/** The outline of a closed shape that is `w` wide and `h` high, as an SVG path. */
export function outline(shape: Shape, w: number, h: number): string {
  const polygon = (points: readonly (readonly [number, number])[]) =>
    `M${points.map(([x, y]) => `${+(x * w).toFixed(2)} ${+(y * h).toFixed(2)}`).join("L")}Z`;
  switch (shape) {
    case "ellipse":
      return `M0 ${h / 2}A${w / 2} ${h / 2} 0 0 1 ${w} ${h / 2}A${w / 2} ${h / 2} 0 0 1 0 ${h / 2}Z`;
    case "rounded": {
      const r = Math.min(w, h) / 6;
      const arc = (x: number, y: number) => `a${r} ${r} 0 0 1 ${x * r} ${y * r}`;
      return `M${r} 0H${w - r}${arc(1, 1)}V${h - r}${arc(-1, 1)}H${r}${arc(-1, -1)}V${r}${arc(1, -1)}Z`;
    }
    case "triangle":
      // biome-ignore format: a shape
      return polygon([[0.5, 0], [1, 1], [0, 1]]);
    case "diamond":
      // biome-ignore format: a shape
      return polygon([[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]]);
    case "star":
      return polygon(
        Array.from({ length: 10 }, (_, at) => {
          const angle = ((at * 36 - 90) * Math.PI) / 180;
          const reach = at % 2 ? 0.382 : 1;
          return [
            0.5 + 0.5 * 1.05146 * reach * Math.cos(angle),
            0.5 * 1.10557 * (1 + reach * Math.sin(angle)),
          ] as const;
        }),
      );
    case "block-arrow": {
      const head = 1 - Math.min(1, (h * 0.5) / Math.max(1, w));
      // biome-ignore format: a shape
      return polygon([[0, 0.25], [head, 0.25], [head, 0], [1, 0.5], [head, 1], [head, 0.75], [0, 0.75]]);
    }
    default:
      // biome-ignore format: a shape
      return polygon([[0, 0], [1, 0], [1, 1], [0, 1]]);
  }
}
/** Where a shape has room for text, as shares of its size: left, top, right, bottom. */
const TEXT_ROOM: Partial<Record<Shape, [number, number, number, number]>> = {
  ellipse: [0.146, 0.146, 0.146, 0.146],
  triangle: [0.25, 0.5, 0.25, 0],
  diamond: [0.25, 0.25, 0.25, 0.25],
  star: [0.31, 0.38, 0.31, 0.24],
  "block-arrow": [0, 0.25, 0.1, 0.25],
};
export const PADDING = { x: 8, y: 4 } as const;
/** Where the text goes, measured from the object's own corner. */
export function textRoom(object: SlideObject): Box {
  const { width: w, height: h } = object;
  const [left, top, right, bottom] = TEXT_ROOM[shapeOf(object) as Shape] ?? [0, 0, 0, 0];
  return {
    x: w * left + PADDING.x,
    y: h * top + PADDING.y,
    w: Math.max(1, w * (1 - left - right) - 2 * PADDING.x),
    h: Math.max(1, h * (1 - top - bottom) - 2 * PADDING.y),
  };
}

export interface Point {
  x: number;
  y: number;
}
export const flips = ({ flip }: SlideObject) => ({
  x: flip === "horizontal" || flip === "both",
  y: flip === "vertical" || flip === "both",
});
/** Where a line starts and ends; an arrow's head is at its end. */
export function lineEnds(line: SlideObject): [start: Point, end: Point] {
  const { x, y, width, height } = line;
  const turned = flips(line);
  const at = (far: boolean, down: boolean) => ({
    x: far ? x + width : x,
    y: down ? y + height : y,
  });
  return [at(turned.x, turned.y), at(!turned.x, !turned.y)];
}
/** The place and direction of a line between two points. */
export function lineBetween(start: Point, end: Point): Partial<SlideObject> {
  const x = end.x < start.x;
  const y = end.y < start.y;
  return {
    ...whole({
      x: Math.min(start.x, end.x),
      y: Math.min(start.y, end.y),
      width: Math.abs(start.x - end.x),
      height: Math.abs(start.y - end.y),
    }),
    flip: x && y ? "both" : x ? "horizontal" : y ? "vertical" : "none",
  };
}

type Place = Pick<SlideObject, "x" | "y" | "width" | "height">;
/** Files hold whole numbers. */
export const whole = ({ x, y, width, height }: Place): Place => ({
  x: Math.round(x),
  y: Math.round(y),
  width: Math.max(0, Math.round(width)),
  height: Math.max(0, Math.round(height)),
});
function turn({ x, y }: Point, degrees: number): Point {
  const angle = (degrees * Math.PI) / 180;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}
/** The upright box around an object, turned or not. */
export function bounds(object: SlideObject): Place {
  const { x, y, width, height, rotation = 0 } = object;
  if (rotation % 180 === 0) return { x, y, width, height };
  const corner = turn({ x: width / 2, y: height / 2 }, rotation);
  const other = turn({ x: width / 2, y: -height / 2 }, rotation);
  const w = 2 * Math.max(Math.abs(corner.x), Math.abs(other.x));
  const h = 2 * Math.max(Math.abs(corner.y), Math.abs(other.y));
  return { x: x + (width - w) / 2, y: y + (height - h) / 2, width: w, height: h };
}
/** The upright box around several places. */
export function around(places: readonly Place[]): Place {
  const x = Math.min(...places.map((place) => place.x));
  const y = Math.min(...places.map((place) => place.y));
  return {
    x,
    y,
    width: Math.max(...places.map((place) => place.x + place.width)) - x,
    height: Math.max(...places.map((place) => place.y + place.height)) - y,
  };
}

/** Which edges a handle moves: -1 for the left or top one, 1 for the right or bottom, 0 for none. */
export interface Handle {
  x: -1 | 0 | 1;
  y: -1 | 0 | 1;
}
export const SMALLEST = 12;
/** An object's new place when a handle is dragged; the opposite edge or corner stays where it is. */
export function resized(object: SlideObject, handle: Handle, by: Point, keepShape: boolean): Place {
  const { rotation = 0 } = object;
  const pull = turn(by, -rotation);
  let width = Math.max(SMALLEST, object.width + handle.x * pull.x);
  let height = Math.max(SMALLEST, object.height + handle.y * pull.y);
  if (keepShape && object.width && object.height) {
    const scale = Math.max(
      ...(handle.x ? [width / object.width] : []),
      ...(handle.y ? [height / object.height] : []),
      SMALLEST / Math.min(object.width, object.height),
    );
    width = object.width * scale;
    height = object.height * scale;
  }
  const shift = turn(
    { x: (handle.x * (width - object.width)) / 2, y: (handle.y * (height - object.height)) / 2 },
    rotation,
  );
  return whole({
    x: object.x + (object.width - width) / 2 + shift.x,
    y: object.y + (object.height - height) / 2 + shift.y,
    width,
    height,
  });
}
/** How far an object is turned when its handle, above it, is dragged to a point. */
export function turnedTo(object: SlideObject, to: Point, steps: boolean): number {
  const x = to.x - (object.x + object.width / 2);
  const y = to.y - (object.y + object.height / 2);
  const angle = (Math.atan2(y, x) * 180) / Math.PI + 90;
  // Upright and on its side are what people mean when they are close to it.
  const quarter = Math.round(angle / 90) * 90;
  const turned = steps
    ? Math.round(angle / 15) * 15
    : Math.abs(angle - quarter) < 4
      ? quarter
      : Math.round(angle);
  return (turned + 360) % 360;
}

/** A line shown while something is lined up with it. */
export interface Guide {
  axis: "x" | "y";
  at: number;
}
const LINES = [0, 0.5, 1];
/** What a moving edge can line up with: the slide's edges, margins and middle, and other objects. */
export function snapLines(others: readonly Place[], height: number): Guide[] {
  const slide = [
    { x: 0, y: 0, width: SLIDE_WIDTH, height },
    { x: 64, y: 44, width: SLIDE_WIDTH - 128, height: height - 88 },
  ];
  return [...slide, ...others].flatMap((place) =>
    LINES.flatMap((share): Guide[] => [
      { axis: "x", at: place.x + share * place.width },
      { axis: "y", at: place.y + share * place.height },
    ]),
  );
}
/** How far to nudge some edges so that the nearest one meets a line, and that line. */
export function snap(
  edges: Record<"x" | "y", readonly number[]>,
  lines: readonly Guide[],
  reach: number,
): { by: Point; guides: Guide[] } {
  const by: Point = { x: 0, y: 0 };
  const guides: Guide[] = [];
  for (const axis of ["x", "y"] as const) {
    let best: { gap: number; line: Guide } | undefined;
    for (const line of lines)
      if (line.axis === axis)
        for (const edge of edges[axis]) {
          const gap = line.at - edge;
          if (
            Math.abs(gap) <= reach &&
            Math.abs(gap) < Math.abs(best?.gap ?? Number.POSITIVE_INFINITY)
          )
            best = { gap, line };
        }
    if (!best) continue;
    by[axis] = best.gap;
    guides.push(best.line);
  }
  return { by, guides };
}
/** The edges and middles of a place, which line up while it moves. */
export const edgesOf = ({ x, y, width, height }: Place) => ({
  x: LINES.map((share) => x + share * width),
  y: LINES.map((share) => y + share * height),
});

export type Alignment = "left" | "center" | "right" | "top" | "middle" | "bottom";
type Patches = Map<string, Partial<SlideObject>>;
/** One object is lined up with the slide, several with each other. */
export function aligned(objects: readonly SlideObject[], to: Alignment, height: number): Patches {
  const places = objects.map(bounds);
  const area = places.length > 1 ? around(places) : { x: 0, y: 0, width: SLIDE_WIDTH, height };
  const share = { left: 0, center: 0.5, right: 1, top: 0, middle: 0.5, bottom: 1 }[to];
  const across = to === "left" || to === "center" || to === "right";
  return new Map(
    objects.map((object, at) => {
      const place = places[at] as Place;
      return [
        object.id,
        across
          ? { x: Math.round(object.x + area.x - place.x + share * (area.width - place.width)) }
          : { y: Math.round(object.y + area.y - place.y + share * (area.height - place.height)) },
      ];
    }),
  );
}
/** Makes the gaps between three or more objects the same; the outer ones stay. */
export function distributed(objects: readonly SlideObject[], axis: "x" | "y"): Patches {
  const side = axis === "x" ? "width" : "height";
  const placed = objects
    .map((object) => ({ object, place: bounds(object) }))
    .sort((a, b) => a.place[axis] - b.place[axis]);
  const area = around(placed.map(({ place }) => place));
  const used = placed.reduce((sum, { place }) => sum + place[side], 0);
  const gap = (area[side] - used) / Math.max(1, placed.length - 1);
  let next = area[axis];
  const patches: Patches = new Map();
  for (const { object, place } of placed) {
    patches.set(object.id, { [axis]: Math.round(object[axis] + next - place[axis]) });
    next += place[side] + gap;
  }
  return patches;
}

export type Layer = "front" | "forward" | "backward" | "back";
/** The slide's own title and text have a place in the pile too, between the objects around them. */
const TEXT = "";
/** The objects in their new order; which of them are behind the slide's text may change with it. */
export function layered(
  objects: readonly SlideObject[],
  ids: readonly string[],
  to: Layer,
): SlideObject[] {
  const order = [
    ...objects.filter(({ behindText }) => behindText).map(({ id }) => id),
    TEXT,
    ...objects.filter(({ behindText }) => !behindText).map(({ id }) => id),
  ];
  const chosen = (id: string | undefined) => id !== undefined && ids.includes(id);
  let moved = order;
  if (to === "front") moved = [...order.filter((id) => !chosen(id)), ...order.filter(chosen)];
  else if (to === "back") moved = [...order.filter(chosen), ...order.filter((id) => !chosen(id))];
  else {
    // Each steps past the next one that isn't moving too.
    const steps = to === "forward" ? [...order.keys()].reverse() : [...order.keys()];
    const by = to === "forward" ? 1 : -1;
    moved = [...order];
    for (const at of steps) {
      const other = moved[at + by];
      if (!chosen(moved[at]) || other === undefined || chosen(other)) continue;
      moved[at + by] = moved[at] as string;
      moved[at] = other;
    }
  }
  const text = moved.indexOf(TEXT);
  return moved.flatMap((id, at) => {
    const object = objects.find((entry) => entry.id === id);
    if (!object) return [];
    const { behindText: _, ...rest } = object;
    return [at < text ? { ...rest, behindText: true } : rest];
  });
}

/** `width` by `height` made to fit in an area without being enlarged. */
export function fitted(
  size: { width: number; height: number },
  area: { width: number; height: number },
): { width: number; height: number } {
  const scale = Math.min(1, area.width / size.width, area.height / size.height);
  return { width: Math.round(size.width * scale), height: Math.round(size.height * scale) };
}
/** A place with this middle, moved on a little for as long as something else is exactly there. */
export function freePlace(
  { width, height }: { width: number; height: number },
  middle: Point,
  others: readonly SlideObject[],
): Place {
  const place = whole({ x: middle.x - width / 2, y: middle.y - height / 2, width, height });
  while (others.some((other) => other.x === place.x && other.y === place.y)) {
    place.x += 24;
    place.y += 24;
  }
  return place;
}
export const middleOf = (deck: Pick<Deck, "aspectRatio">): Point => ({
  x: SLIDE_WIDTH / 2,
  y: slideHeight(deck.aspectRatio) / 2,
});
/** Several pictures side by side, in rows, each as large as its cell allows. */
export function tiled(sizes: readonly { width: number; height: number }[], area: Box): Place[] {
  const columns = Math.ceil(Math.sqrt(sizes.length * (area.w / area.h) * 0.75));
  const rows = Math.ceil(sizes.length / columns);
  const gap = 20;
  const cell = {
    width: (area.w - gap * (columns - 1)) / columns,
    height: (area.h - gap * (rows - 1)) / rows,
  };
  return sizes.map((size, at) => {
    const { width, height } = fitted(size, cell);
    // A last row that isn't full stays in the middle.
    const inRow = Math.min(columns, sizes.length - Math.floor(at / columns) * columns);
    const start = area.x + (area.w - inRow * cell.width - (inRow - 1) * gap) / 2;
    return whole({
      x: start + (at % columns) * (cell.width + gap) + (cell.width - width) / 2,
      y: area.y + Math.floor(at / columns) * (cell.height + gap) + (cell.height - height) / 2,
      width,
      height,
    });
  });
}

/**
 * A slide with other objects. The slide's own picture goes with the last object that shows it, and
 * keeps the same description, so that apps that know only that picture show the right one.
 */
export function withObjects(slide: Slide, objects: readonly SlideObject[]): Slide {
  const { objects: _, ...rest } = slide;
  const placed = isPlaced(slide);
  const shown = objects.find((object) => object.image && object.image === slide.image);
  return {
    ...rest,
    ...(placed ? { image: shown ? slide.image : "", imageAlt: shown?.alt ?? "" } : {}),
    ...(objects.length ? { objects: [...objects] } : {}),
  } as Slide;
}
const KINDS = { image: "Picture", text: "Text box" } as const;
/** What someone who can't see an object hears it called. */
export function objectName(object: SlideObject): string {
  const shape = shapeOf(object);
  const kind = object.image ? KINDS.image : shape ? SHAPES[shape].label : KINDS.text;
  const words = (object.alt || object.text || "").replace(/[*_#>`~|]+/g, "").replace(/\s+/g, " ");
  return words.trim() ? `${kind}: ${words.trim().slice(0, 80)}` : kind;
}
