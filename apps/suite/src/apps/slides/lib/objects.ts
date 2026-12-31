// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
/**
 * Pictures, text boxes and shapes placed freely on a slide: what they look like and how they move.
 * Everything is measured as in `design.ts`, on a slide 960 wide.
 */
import type { Deck, Slide, SlideObject } from "@jeswr/solid-slides";
import { BODY_SIZE, type Box, isPlaced, SLIDE_WIDTH, slideHeight } from "./design";
import { groupsOf } from "./groups";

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
type Frame = Place & Pick<SlideObject, "rotation">;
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
  if (rotation % 90 === 0)
    return {
      x: x + (width - height) / 2,
      y: y + (height - width) / 2,
      width: height,
      height: width,
    };
  const corner = turn({ x: width / 2, y: height / 2 }, rotation);
  const other = turn({ x: width / 2, y: -height / 2 }, rotation);
  const w = 2 * Math.max(Math.abs(corner.x), Math.abs(other.x));
  const h = 2 * Math.max(Math.abs(corner.y), Math.abs(other.y));
  return { x: x + (width - w) / 2, y: y + (height - h) / 2, width: w, height: h };
}
/** The upright box around several places. */
export function around(places: readonly Place[]): Place {
  let x = Infinity,
    y = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const place of places) {
    x = Math.min(x, place.x);
    y = Math.min(y, place.y);
    right = Math.max(right, place.x + place.width);
    bottom = Math.max(bottom, place.y + place.height);
  }
  return { x, y, width: right - x, height: bottom - y };
}

/** Which edges a handle moves: -1 for the left or top one, 1 for the right or bottom, 0 for none. */
export interface Handle {
  x: -1 | 0 | 1;
  y: -1 | 0 | 1;
}
export const SMALLEST = 12;
/** An object's new place when a handle is dragged; the opposite edge or corner stays where it is. */
export function resized(object: Frame, handle: Handle, by: Point, keepShape: boolean): Place {
  const { rotation = 0 } = object;
  const pull = turn(by, -rotation);
  // A frame around a pair of lines can already be thinner than the handle.
  let width = Math.max(Math.min(SMALLEST, object.width), object.width + handle.x * pull.x);
  let height = Math.max(Math.min(SMALLEST, object.height), object.height + handle.y * pull.y);
  if (keepShape && object.width && object.height) {
    const scale = Math.max(
      ...(handle.x ? [width / object.width] : []),
      ...(handle.y ? [height / object.height] : []),
      Math.min(1, SMALLEST / Math.min(object.width, object.height)),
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
export function turnedTo(object: Frame, to: Point, steps: boolean): number {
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
/** The same upright frame is used to draw, move, scale, turn and align a group. */
export const groupFrame = (members: readonly SlideObject[]) => around(members.map(bounds));

/** A picture or a rotated box would be distorted by stretching just one axis. */
export const keepProportions = (members: readonly SlideObject[]) =>
  members.some(({ image, rotation }) => !!image || !!rotation);

export function resizedGroup(
  members: readonly SlideObject[],
  handle: Handle,
  by: Point,
  proportional: boolean,
): Patches {
  const frame = groupFrame(members);
  // A line with no extent on one axis has no edge to drag there. Keep that coordinate
  // fixed and scale its stroke and rotated geometry by the other axis.
  const edges = { x: frame.width ? handle.x : 0, y: frame.height ? handle.y : 0 } as const;
  const next = resized(frame, edges, by, proportional || keepProportions(members));
  const across = frame.width && next.width / frame.width;
  const down = frame.height && next.height / frame.height;
  const sx = across || down || 1;
  const sy = down || across || 1;
  const scale = Math.min(sx, sy);
  const patches: Patches = new Map();
  for (const member of members) {
    const { x, y, width, height } = member;
    const place = whole({
      x: next.x + (x - frame.x) * sx,
      y: next.y + (y - frame.y) * sy,
      width: width && Math.max(1, width * sx),
      height: height && Math.max(1, height * sy),
    });
    patches.set(member.id, {
      ...place,
      ...(member.text && scale !== 1
        ? { textSize: Math.max(4, Math.min(400, Math.round(textSizeOf(member) * scale))) }
        : {}),
      ...((member.stroke || isLine(member)) && scale !== 1
        ? { strokeWidth: Math.max(1, Math.min(60, Math.round(strokeOf(member) * scale))) }
        : {}),
    });
  }
  return patches;
}
export function turnedGroup(members: readonly SlideObject[], angle: number): Patches {
  const frame = groupFrame(members);
  const x = frame.x + frame.width / 2;
  const y = frame.y + frame.height / 2;
  const patches: Patches = new Map();
  for (const object of members) {
    const { width, height, rotation = 0 } = object;
    const shift = turn({ x: object.x + width / 2 - x, y: object.y + height / 2 - y }, angle);
    const position = {
      x: Math.round(x + shift.x - width / 2),
      y: Math.round(y + shift.y - height / 2),
    };
    const degrees = (angle + rotation) % 360;
    if (isLine(object)) {
      const rotated = (point: Point) => {
        const offset = turn({ x: point.x - width / 2, y: point.y - height / 2 }, degrees);
        return {
          x: Math.round(position.x + width / 2 + offset.x),
          y: Math.round(position.y + height / 2 + offset.y),
        };
      };
      const [start, end] = lineEnds({ ...object, x: 0, y: 0 });
      patches.set(object.id, { ...lineBetween(rotated(start), rotated(end)), rotation: 0 });
    } else patches.set(object.id, { ...position, rotation: degrees });
  }
  return patches;
}

/** One object or group lines up with the slide, several with each other. */
export function aligned(objects: readonly SlideObject[], to: Alignment, height: number): Patches {
  const units = groupsOf(objects);
  const places = units.map(groupFrame);
  const area = places.length > 1 ? around(places) : { x: 0, y: 0, width: SLIDE_WIDTH, height };
  const share = { left: 0, center: 0.5, right: 1, top: 0, middle: 0.5, bottom: 1 }[to];
  const across = to === "left" || to === "center" || to === "right";
  const axis = across ? "x" : "y";
  const side = across ? "width" : "height";
  const patches: Patches = new Map();
  units.forEach((unit, at) => {
    const place = places[at] as Place;
    const by = Math.round(area[axis] - place[axis] + share * (area[side] - place[side]));
    for (const object of unit) patches.set(object.id, { [axis]: object[axis] + by });
  });
  return patches;
}
/** Makes the gaps between three or more objects the same; the outer ones stay. */
export function distributed(objects: readonly SlideObject[], axis: "x" | "y"): Patches {
  const side = axis === "x" ? "width" : "height";
  const placed = groupsOf(objects)
    .map((members) => ({ members, place: groupFrame(members) }))
    .sort((a, b) => a.place[axis] - b.place[axis]);
  const area = around(placed.map(({ place }) => place));
  const used = placed.reduce((sum, { place }) => sum + place[side], 0);
  const gap = (area[side] - used) / Math.max(1, placed.length - 1);
  let next = area[axis];
  const patches: Patches = new Map();
  for (const { members, place } of placed) {
    const by = Math.round(next - place[axis]);
    for (const object of members) patches.set(object.id, { [axis]: object[axis] + by });
    next += place[side] + gap;
  }
  return patches;
}

export type Layer = "front" | "forward" | "backward" | "back";
/** The text is one layer of its own, distinct from every possible object identifier. */
type Level = SlideObject[] | null;
function moveLayers(order: Level[], selected: ReadonlySet<string>, to: Layer) {
  const chosen = (unit: Level) => unit?.some(({ id }) => selected.has(id));
  if (to === "front") return [...order.filter((unit) => !chosen(unit)), ...order.filter(chosen)];
  if (to === "back") return [...order.filter(chosen), ...order.filter((unit) => !chosen(unit))];
  const steps = to === "forward" ? [...order.keys()].reverse() : [...order.keys()];
  const by = to === "forward" ? 1 : -1;
  const moved = [...order];
  for (const at of steps) {
    const other = moved[at + by];
    const unit = moved[at] as Level;
    if (!chosen(unit) || other === undefined || chosen(other)) continue;
    moved[at + by] = unit;
    moved[at] = other;
  }
  return moved;
}
/** Outside a group, move it as one. Inside it, only its own stacking order changes. */
export function layered(
  objects: readonly SlideObject[],
  ids: readonly string[],
  to: Layer,
  inside = false,
): SlideObject[] {
  const selected = new Set(ids);
  const units = groupsOf(objects);
  if (inside) {
    return units.flatMap(
      (unit) =>
        moveLayers(
          unit.map((object) => [object]),
          selected,
          to,
        ).flat() as SlideObject[],
    );
  }
  const order = [
    ...units.filter((unit) => unit[0]?.behindText),
    null,
    ...units.filter((unit) => !unit[0]?.behindText),
  ];
  const moved = moveLayers(order, selected, to);
  const text = moved.indexOf(null);
  return moved.flatMap(
    (unit, at) =>
      unit?.map(({ behindText: _, ...object }) =>
        at < text ? { ...object, behindText: true } : object,
      ) ?? [],
  );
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
  const text = (object.text ?? "")
    .replace(/<!--sld-merge:\d+x\d+-->/g, "")
    .replace(/<br>/gi, " ")
    .replace(/<\/?(?:mark|span|strong|em|del)(?: [^>]*)?>/gi, "");
  if (!object.image && !shape && /^\|[^\n]*\|\r?\n\|[-:| ]+\|/.test(text)) {
    const heading = (object.alt || text.slice(0, text.indexOf("\n")))
      .replace(/[*_#>`~|]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    return heading ? `Table: ${heading.slice(0, 80)}` : "Table";
  }
  const kind = object.image ? KINDS.image : shape ? SHAPES[shape].label : KINDS.text;
  const words = (object.alt || text).replace(/[*_#>`~|]+/g, "").replace(/\s+/g, " ");
  return words.trim() ? `${kind}: ${words.trim().slice(0, 80)}` : kind;
}
