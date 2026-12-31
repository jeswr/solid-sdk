// AUTHORED-BY Claude Opus 5.6
/**
 * The relationship layout: things placed on a canvas, and an arrow for each fact between them.
 *
 * The places come from the figure. Sizes, arrows and the places of their labels are worked out
 * here, and a figure in which two things or labels touch is reported, not drawn badly.
 */
import type { IconName } from "./icons.ts";
import {
  crossesRect,
  type Path,
  type Point,
  type Port,
  type Rect,
  route,
  type Side,
  segments,
} from "./route.ts";
import {
  arrow,
  type Color,
  circle,
  icon,
  type LineKind,
  paper,
  rect,
  seal,
  text,
  textBox,
} from "./svg.ts";
import { textWidth, wrap } from "./text.ts";

/** The article's text width is 393 points, so 14 units print at 6.9 points. */
export const CANVAS_WIDTH = 800;
const LABEL = 14;
const NAME = 15.5;
const LEADING = 16;
const GAP = 4;
/** Free space between a text and the edge of the figure. */
const EDGE = 6;

interface Placed {
  readonly id: string;
  readonly at: Point;
  readonly color: Color;
  readonly icon: IconName;
  readonly label: string;
}

export interface PartyNode extends Placed {
  readonly type: "party";
  readonly note?: string;
  readonly identifier?: string;
  /** Put the name to the right of the circle, for a thing at the top of the canvas. */
  readonly beside?: boolean;
}

export interface KeyNode extends Placed {
  readonly type: "key";
}

export interface DocumentNode extends Placed {
  readonly type: "document";
  readonly lines: readonly string[];
  readonly width: number;
  readonly sealed: boolean;
}

export interface MessageNode extends Placed {
  readonly type: "message";
  readonly width: number;
  readonly rows: readonly { readonly id: string; readonly name: string; readonly text: string }[];
  readonly signature: { readonly id: string; readonly icon: IconName; readonly text: string };
}

export type SceneNode = PartyNode | KeyNode | DocumentNode | MessageNode;

export interface SceneArrow {
  /** The id of a node, of a message row or of a message's signature. */
  readonly from: string;
  readonly to: string;
  readonly label: string;
  readonly color: Color;
  readonly kind: LineKind;
  readonly strong?: boolean;
}

interface Drawn {
  readonly body: string;
  /** What arrows and labels keep clear of. */
  readonly boxes: readonly Rect[];
  readonly ports: ReadonlyMap<string, readonly Port[]>;
  /** The lines of text that stand free, without a shape around them. */
  readonly names?: readonly Rect[];
}

const ROW = 41;
const MESSAGE_HEAD = 36;
const DOCUMENT_LINE = 17;

const centred = (at: Point, w: number, h: number): Rect => ({
  x: at.x - w / 2,
  y: at.y - h / 2,
  w,
  h,
});

/** Ports along the sides of a box, the middle of each side first. */
function sidePorts(box: Rect, sides: readonly Side[], extra = 0): Port[] {
  return sides.flatMap((side) => {
    const flat = side === "top" || side === "bottom";
    const length = flat ? box.w : box.h;
    const offsets = [0];
    for (let step = 12; step <= length / 2 - 12; step += 12) offsets.push(-step, step);
    return offsets.map((offset) => ({
      side,
      cost: extra + Math.abs(offset) * 0.25,
      x: flat ? box.x + box.w / 2 + offset : side === "left" ? box.x - GAP : box.x + box.w + GAP,
      y: flat ? (side === "top" ? box.y - GAP : box.y + box.h + GAP) : box.y + box.h / 2 + offset,
    }));
  });
}

function drawParty(node: PartyNode): Drawn {
  const { at, color, note, identifier } = node;
  const radius = 24;
  const boxes: Rect[] = [centred(at, 2 * radius, 2 * radius)];
  const names: Rect[] = [];
  let body = circle(at, radius, "paper", color, 2.2) + icon(node.icon, at, radius * 1.08, color);
  const write = (y: number, value: string, bold: boolean) => {
    const style = { size: bold ? NAME : LABEL, bold };
    const x = node.beside ? at.x + radius + 7 : at.x;
    const anchor = node.beside ? "start" : "middle";
    body += text(x, y, value, { ...style, color: bold ? "ink" : "grey", anchor, halo: true });
    names.push(textBox(x, y, value, style, anchor));
  };
  let y = node.beside ? at.y + (note ? -3 : 5) : at.y + radius + 16;
  write(y, node.label, true);
  if (note) {
    y += LEADING;
    write(y, note, false);
  }
  let bottom = node.beside ? at.y + radius : y + 5;
  if (identifier) {
    const style = { size: 12.5, mono: true };
    const pill = {
      x: at.x - textWidth(identifier, style) / 2 - 6,
      y: bottom + 2,
      w: textWidth(identifier, style) + 12,
      h: 21,
    };
    body +=
      rect(pill, 4, "row", color) +
      text(at.x, pill.y + 15, identifier, { ...style, anchor: "middle" });
    boxes.push(pill);
    bottom = pill.y + pill.h;
  }
  const ports: Port[] = [
    { side: "left", x: at.x - radius - GAP, y: at.y },
    { side: "right", x: at.x + radius + GAP, y: at.y },
    { side: "top", x: at.x, y: at.y - radius - GAP },
    ...[0, -30, 30].map((offset) => ({
      side: "bottom" as const,
      x: at.x + offset,
      y: bottom + GAP,
      cost: Math.abs(offset) * 0.25,
    })),
  ];
  // Beside a name on the right, an arrow would run through the letters.
  const usable = node.beside ? ports.filter(({ side }) => side !== "right") : ports;
  return { body, boxes: [...boxes, ...names], names, ports: new Map([[node.id, usable]]) };
}

function drawKey(node: KeyNode): Drawn {
  const style = { size: 14.5, bold: true };
  const box = centred(node.at, textWidth(node.label, style) + 44, 30);
  const body =
    rect(box, 15, node.color) +
    icon(node.icon, { x: box.x + 18, y: node.at.y }, 16, "ground") +
    text(box.x + 31, node.at.y + 5, node.label, { ...style, color: "ground" });
  return {
    body,
    boxes: [box],
    ports: new Map([[node.id, sidePorts(box, ["left", "right", "top", "bottom"])]]),
  };
}

function drawDocument(node: DocumentNode): Drawn {
  const style = { size: LABEL };
  const lines = node.lines.flatMap((line) => wrap(line, node.width - 20, style));
  const title = { size: 15, bold: true };
  const box = centred(node.at, node.width, 33 + lines.length * DOCUMENT_LINE + 8);
  let body =
    paper(box, node.color) +
    icon(node.icon, { x: box.x + 18, y: box.y + 18 }, 18, node.color) +
    text(box.x + 32, box.y + 23, node.label, title);
  for (const [index, line] of lines.entries())
    body += text(box.x + 10, box.y + 42 + index * DOCUMENT_LINE, line, { ...style, color: "grey" });
  const mark = { x: box.x + box.w - 5, y: box.y + box.h - 5 };
  if (node.sealed) body += seal(mark, node.color);
  const boxes = node.sealed ? [box, centred(mark, 28, 28)] : [box];
  const ports = sidePorts(box, ["left", "right", "top", "bottom"]);
  return { body, boxes, ports: new Map([[node.id, ports]]) };
}

function drawMessage(node: MessageNode): Drawn {
  const height = MESSAGE_HEAD + node.rows.length * ROW + 38;
  const box = centred(node.at, node.width, height);
  const { x, y, w } = box;
  let body =
    rect(box, 9, "paper", node.color, 2.8) +
    icon(node.icon, { x: x + 21, y: y + 19 }, 21, node.color) +
    text(x + 38, y + 25, node.label, { size: 16, bold: true });
  const ports = new Map<string, Port[]>([[node.id, sidePorts(box, ["top", "bottom"])]]);
  const beside = (id: string, at: number) =>
    ports.set(id, [
      { side: "left", x: x - GAP, y: at },
      { side: "right", x: x + w + GAP, y: at },
      { side: "left", x: x - GAP, y: at - 10, cost: 6 },
      { side: "left", x: x - GAP, y: at + 10, cost: 6 },
      { side: "right", x: x + w + GAP, y: at - 10, cost: 6 },
      { side: "right", x: x + w + GAP, y: at + 10, cost: 6 },
    ]);
  let top = y + MESSAGE_HEAD;
  for (const row of node.rows) {
    body +=
      rect({ x: x + 6, y: top, w: w - 12, h: ROW - 4 }, 5, "row") +
      text(x + 13, top + 15, row.name, { size: LABEL, bold: true }) +
      text(x + 13, top + 31, row.text, { size: LABEL });
    beside(row.id, top + (ROW - 4) / 2);
    top += ROW;
  }
  body +=
    rect({ x: x + 6, y: top, w: w - 12, h: 31 }, 5, node.color) +
    icon(node.signature.icon, { x: x + 22, y: top + 15.5 }, 15, "ground") +
    text(x + 34, top + 20.5, node.signature.text, { size: LABEL, bold: true, color: "ground" });
  beside(node.signature.id, top + 15.5);
  return { body, boxes: [box], ports };
}

function draw(node: SceneNode): Drawn {
  switch (node.type) {
    case "party":
      return drawParty(node);
    case "key":
      return drawKey(node);
    case "document":
      return drawDocument(node);
    case "message":
      return drawMessage(node);
  }
}

/** Text that is wider than the shape it is written in. */
function tooWide(node: SceneNode): string[] {
  const label = { size: LABEL };
  if (node.type === "document") {
    const lines = node.lines.flatMap((line) => wrap(line, node.width - 20, label));
    return [
      ...lines.filter((line) => textWidth(line, label) > node.width - 14),
      ...(textWidth(node.label, { size: 15, bold: true }) > node.width - 48 ? [node.label] : []),
    ];
  }
  if (node.type !== "message") return [];
  return [
    ...node.rows.map((row) => row.text).filter((line) => textWidth(line, label) > node.width - 22),
    ...(textWidth(node.signature.text, { size: LABEL, bold: true }) > node.width - 44
      ? [node.signature.text]
      : []),
    ...(textWidth(node.label, { size: 16, bold: true }) > node.width - 46 ? [node.label] : []),
  ];
}

const overlaps = (a: Rect, b: Rect, margin = 0) =>
  a.x < b.x + b.w + margin &&
  b.x < a.x + a.w + margin &&
  a.y < b.y + b.h + margin &&
  b.y < a.y + a.h + margin;

const area = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

interface LabelPlace {
  readonly x: number;
  readonly y: number;
  readonly anchor: "start" | "middle" | "end";
  readonly box: Rect;
}

function labelBox(
  x: number,
  y: number,
  lines: readonly string[],
  anchor: LabelPlace["anchor"],
): Rect {
  const boxes = lines.map((line, index) =>
    textBox(x, y + index * LEADING, line, { size: LABEL }, anchor),
  );
  const left = Math.min(...boxes.map((box) => box.x));
  const right = Math.max(...boxes.map((box) => box.x + box.w));
  const first = boxes[0] as Rect;
  return { x: left, y: first.y, w: right - left, h: first.h + (lines.length - 1) * LEADING };
}

/** Every place that a label may have beside, above, under or on its arrow, the usual ones first. */
function labelPlaces(path: Path, lines: readonly string[]): LabelPlace[] {
  const places: LabelPlace[] = [];
  const height = lines.length * LEADING;
  for (const [a, b] of segments(path)) {
    for (const share of [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.25, 0.42, 0.58, 0.75, 0.9]) {
      const x = a.x + (b.x - a.x) * share;
      const y = a.y + (b.y - a.y) * share;
      const middle = y - height / 2 + 12;
      const options: [number, number, LabelPlace["anchor"]][] =
        a.y === b.y
          ? [
              [x, y - 9 - (lines.length - 1) * LEADING, "middle"],
              [x, y + 17, "middle"],
            ]
          : [
              [x + 8, middle, "start"],
              [x - 8, middle, "end"],
            ];
      for (const [px, py, anchor] of options)
        places.push({ x: px, y: py, anchor, box: labelBox(px, py, lines, anchor) });
    }
  }
  return places;
}

export interface Layout {
  readonly body: string;
  readonly height: number;
  /** Reasons why this layout is not good enough to publish. */
  readonly problems: readonly string[];
}

export function layoutScene(
  nodes: readonly SceneNode[],
  arrows: readonly SceneArrow[],
  height: number,
): Layout {
  const canvas: Rect = { x: 0, y: 0, w: CANVAS_WIDTH, h: height };
  const problems: string[] = [];
  const drawn = nodes.map((node) => ({ node, ...draw(node) }));
  for (const [index, one] of drawn.entries()) {
    for (const line of tooWide(one.node))
      problems.push(`"${line}" is wider than its box in "${one.node.label}"`);
    if (
      one.boxes.some(
        (box) => box.x < 0 || box.y < 0 || box.x + box.w > canvas.w || box.y + box.h > canvas.h,
      )
    )
      problems.push(`"${one.node.label}" is partly outside the canvas`);
    for (const other of drawn.slice(index + 1))
      if (one.boxes.some((a) => other.boxes.some((b) => overlaps(a, b, 4))))
        problems.push(`"${one.node.label}" and "${other.node.label}" touch`);
  }
  const boxes = drawn.flatMap((one) => one.boxes);
  const names = drawn.flatMap((one) => one.names ?? []);
  for (const box of names)
    if (box.x < EDGE || box.x + box.w > canvas.w - EDGE)
      problems.push("the name or note of a thing is almost cut off at the edge");
  const ports = new Map(drawn.flatMap((one) => [...one.ports]));

  /** Add the ports of a side that stand exactly opposite the other end. */
  const facing = (own: readonly Port[], other: readonly Port[]): Port[] => {
    const added: Port[] = [];
    for (const side of ["left", "right", "top", "bottom"] as const) {
      const mine = own.filter((port) => port.side === side);
      if (mine.length < 3) continue;
      const flat = side === "top" || side === "bottom";
      const along = (port: Point) => (flat ? port.x : port.y);
      const low = Math.min(...mine.map(along));
      const high = Math.max(...mine.map(along));
      const middle = along(mine[0] as Port);
      for (const target of other.filter((port) => !port.cost)) {
        const at = along(target);
        if (at < low || at > high || mine.some((port) => along(port) === at)) continue;
        const cost = Math.abs(at - middle) * 0.25;
        const port = mine[0] as Port;
        added.push(flat ? { ...port, x: at, cost } : { ...port, y: at, cost });
      }
    }
    return [...own, ...added];
  };

  // Short arrows have the least choice, so they go first.
  const distance = (one: SceneArrow) => {
    const from = ports.get(one.from)?.[0];
    const to = ports.get(one.to)?.[0];
    return from && to ? Math.abs(from.x - to.x) + Math.abs(from.y - to.y) : 0;
  };
  const order = arrows
    .map((one, index) => ({ one, index }))
    .sort((a, b) => distance(a.one) - distance(b.one) || a.index - b.index);
  const paths = new Map<SceneArrow, Path>();
  for (const { one } of order) {
    const from = ports.get(one.from);
    const to = ports.get(one.to);
    const path =
      from && to
        ? route(facing(from, to), facing(to, from), boxes, [...paths.values()], canvas)
        : undefined;
    if (path) paths.set(one, path);
    else problems.push(`no room for the arrow "${one.label}" from ${one.from} to ${one.to}`);
  }

  const lines = [...paths.values()].flatMap((path) => segments(path));
  const labels: Rect[] = [];
  let written = "";
  // Labels on short arrows go first too.
  for (const { one } of order) {
    const path = paths.get(one);
    if (!path || !one.label) continue;
    const words = one.label.split("\n");
    const own = segments(path);
    let best: { place: LabelPlace; cost: number } | undefined;
    for (const [index, place] of labelPlaces(path, words).entries()) {
      const { box } = place;
      let cost = index * 0.5;
      const near = { x: box.x - 3, y: box.y - 2, w: box.w + 6, h: box.h + 4 };
      // Two lines of text that nearly touch read as one, so labels stay further apart.
      const far = { x: box.x - 6, y: box.y - 7, w: box.w + 12, h: box.h + 14 };
      for (const other of boxes) if (overlaps(near, other)) cost += 400 + area(box, other);
      for (const other of [...labels, ...names])
        if (overlaps(far, other)) cost += 400 + area(box, other);
      if (
        box.x < EDGE ||
        box.y < 2 ||
        box.x + box.w > canvas.w - EDGE ||
        box.y + box.h > canvas.h - 2
      )
        cost += 10_000;
      for (const [a, b] of lines) {
        const isOwn = own.some(([c, d]) => c === a && d === b);
        if (crossesRect(a, b, box, isOwn ? 4 : 3)) cost += 400;
      }
      if (!best || cost < best.cost) best = { place, cost };
    }
    if (!best) continue;
    if (best.cost >= 400) problems.push(`no free place for the label "${one.label}"`);
    labels.push(best.place.box);
    for (const [index, word] of words.entries())
      written += text(best.place.x, best.place.y + index * LEADING, word, {
        size: LABEL,
        anchor: best.place.anchor,
        halo: true,
      });
  }
  const strokes = arrows
    .map((one) => {
      const path = paths.get(one);
      return path ? arrow(path, one.color, one.kind, one.strong ? 2.6 : 1.9) : "";
    })
    .join("\n");
  return {
    body: [strokes, ...drawn.map((one) => one.body), written].filter(Boolean).join("\n"),
    height,
    problems,
  };
}
