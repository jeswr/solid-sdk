// AUTHORED-BY Claude Opus 5.6
/**
 * Arrows between boxes: right-angled paths that keep clear of the boxes and of each other.
 *
 * The router searches the lines through the ports and just outside the boxes, so two boxes that
 * stand opposite each other are joined by a straight line. It is deterministic: equal costs are
 * settled by the order in which points were found.
 */

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export type Side = "left" | "right" | "top" | "bottom";

/** A place where an arrow may leave or enter, and the side of the box that it is on. */
export interface Port extends Point {
  readonly side: Side;
  /** Added to the cost of a path that uses this port. */
  readonly cost?: number;
}

export type Path = readonly Point[];

/** Space between an arrow and a box that it passes. */
const CLEARANCE = 9;
const BEND = 45;
const CROSSING = 70;
/** For each unit that runs along, or nearly along, another arrow. */
const ALONGSIDE = 12;
const APART = 9;

const STEP: Record<Side, Point> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
};

const overlap = (a: number, b: number, c: number, d: number) =>
  Math.min(Math.max(a, b), Math.max(c, d)) - Math.max(Math.min(a, b), Math.min(c, d));

/** Does the segment from `a` to `b` run through the inside of the box, widened by `margin`? */
export function crossesRect(a: Point, b: Point, box: Rect, margin = 0): boolean {
  return (
    Math.max(a.x, b.x) > box.x - margin &&
    Math.min(a.x, b.x) < box.x + box.w + margin &&
    Math.max(a.y, b.y) > box.y - margin &&
    Math.min(a.y, b.y) < box.y + box.h + margin
  );
}

export function segments(path: Path): [Point, Point][] {
  return path.slice(1).map((point, index) => [path[index] as Point, point]);
}

/** What the segment costs beside the arrows that are already drawn. */
function conflict(a: Point, b: Point, drawn: readonly Path[]): number {
  const flat = a.y === b.y;
  let cost = 0;
  for (const path of drawn)
    for (const [c, d] of segments(path)) {
      const otherFlat = c.y === d.y;
      if (flat === otherFlat) {
        const gap = flat ? Math.abs(a.y - c.y) : Math.abs(a.x - c.x);
        const shared = flat ? overlap(a.x, b.x, c.x, d.x) : overlap(a.y, b.y, c.y, d.y);
        if (gap < APART && shared > 0) cost += shared * ALONGSIDE;
      } else if (
        flat
          ? overlap(a.x, b.x, c.x, c.x) >= 0 && overlap(a.y, a.y, c.y, d.y) >= 0
          : overlap(a.y, b.y, c.y, c.y) >= 0 && overlap(a.x, a.x, c.x, d.x) >= 0
      )
        cost += CROSSING;
    }
  return cost;
}

const sorted = (values: Iterable<number>) => [...new Set(values)].sort((a, b) => a - b);

/** A queue of [cost, state] pairs, smallest cost first and then the earliest added. */
class Queue {
  private readonly heap: { cost: number; order: number; state: number }[] = [];
  private added = 0;

  private before(a: number, b: number) {
    const x = this.heap[a];
    const y = this.heap[b];
    return !!x && !!y && (x.cost < y.cost || (x.cost === y.cost && x.order < y.order));
  }

  private swap(a: number, b: number) {
    const x = this.heap[a];
    const y = this.heap[b];
    if (x && y) {
      this.heap[a] = y;
      this.heap[b] = x;
    }
  }

  push(cost: number, state: number) {
    let at = this.heap.push({ cost, order: this.added++, state }) - 1;
    while (at > 0 && this.before(at, (at - 1) >> 1)) {
      this.swap(at, (at - 1) >> 1);
      at = (at - 1) >> 1;
    }
  }

  pop() {
    const first = this.heap[0];
    const last = this.heap.pop();
    if (first && last && this.heap.length) {
      this.heap[0] = last;
      let at = 0;
      for (;;) {
        let next = at;
        for (const child of [2 * at + 1, 2 * at + 2]) if (this.before(child, next)) next = child;
        if (next === at) break;
        this.swap(at, next);
        at = next;
      }
    }
    return first;
  }
}

function simplify(path: Point[]): Path {
  return path.filter((point, index) => {
    const before = path[index - 1];
    const after = path[index + 1];
    if (!before || !after) return true;
    return !(
      (before.x === point.x && point.x === after.x) ||
      (before.y === point.y && point.y === after.y)
    );
  });
}

/**
 * The cheapest path from one of `from` to one of `to`, or undefined when there is none. The first
 * and last stretch leave their box at a right angle.
 */
export function route(
  from: readonly Port[],
  to: readonly Port[],
  boxes: readonly Rect[],
  drawn: readonly Path[],
  canvas: Rect,
): Path | undefined {
  const stub = CLEARANCE + 3;
  const out = (port: Port): Point => ({
    x: port.x + STEP[port.side].x * stub,
    y: port.y + STEP[port.side].y * stub,
  });
  const clear = (a: Point, b: Point) => !boxes.some((box) => crossesRect(a, b, box, CLEARANCE));
  // The stretch beside a port may be inside the margin of its own box, but not inside another box.
  const reachable = (port: Port) => {
    const end = out(port);
    return !boxes.some((box) => crossesRect(port, end, box) || crossesRect(end, end, box, 1));
  };
  const starts = from.filter(reachable);
  const ends = to.filter(reachable);

  // Two ports that face each other closely need no search.
  let best: { cost: number; path: Path } | undefined;
  for (const a of starts)
    for (const b of ends) {
      const direct = STEP[a.side];
      const facing = STEP[b.side].x === -direct.x && STEP[b.side].y === -direct.y;
      const aligned = direct.x ? a.y === b.y : a.x === b.x;
      const length = (b.x - a.x) * direct.x + (b.y - a.y) * direct.y;
      if (!facing || !aligned || length <= 0) continue;
      if (boxes.some((box) => crossesRect(a, b, box))) continue;
      const cost = length + conflict(a, b, drawn) + (a.cost ?? 0) + (b.cost ?? 0);
      if (!best || cost < best.cost) best = { cost, path: [a, b] };
    }

  const near = (points: Iterable<number>, low: number, high: number) =>
    sorted(points).filter((value) => value >= low && value <= high);
  const beside = CLEARANCE + 3;
  const midway = (values: number[]) =>
    values.flatMap((value, index) => {
      const next = values[index + 1];
      return next !== undefined && next - value > 2 * APART ? [value, (value + next) / 2] : [value];
    });
  const lanes = drawn.flatMap((path) => segments(path));
  const xs = midway(
    near(
      [
        ...[...starts, ...ends].map((port) => out(port).x),
        ...boxes.flatMap((box) => [box.x - beside, box.x + box.w + beside]),
        ...lanes.flatMap(([a, b]) => (a.x === b.x ? [a.x - APART, a.x + APART] : [])),
      ],
      canvas.x,
      canvas.x + canvas.w,
    ),
  );
  const ys = midway(
    near(
      [
        ...[...starts, ...ends].map((port) => out(port).y),
        ...boxes.flatMap((box) => [box.y - beside, box.y + box.h + beside]),
        ...lanes.flatMap(([a, b]) => (a.y === b.y ? [a.y - APART, a.y + APART] : [])),
      ],
      canvas.y,
      canvas.y + canvas.h,
    ),
  );
  const columns = xs.length;
  const sides: readonly Side[] = ["left", "right", "top", "bottom"];
  const count = columns * ys.length * 4;
  const costs = new Float64Array(count).fill(Number.POSITIVE_INFINITY);
  const previous = new Int32Array(count).fill(-1);
  const pointOf = (state: number): Point => ({
    x: xs[(state >> 2) % columns] as number,
    y: ys[Math.floor((state >> 2) / columns)] as number,
  });
  const queue = new Queue();
  const startOf = new Map<number, Port>();
  for (const port of starts) {
    const point = out(port);
    const x = xs.indexOf(point.x);
    const y = ys.indexOf(point.y);
    if (x < 0 || y < 0) continue;
    const state = (y * columns + x) * 4 + sides.indexOf(port.side);
    const cost = stub + (port.cost ?? 0) + conflict(port, point, drawn);
    if (cost < (costs[state] as number)) {
      costs[state] = cost;
      startOf.set(state, port);
      queue.push(cost, state);
    }
  }
  const goals = new Map<number, Port[]>();
  for (const port of ends) {
    const point = out(port);
    const x = xs.indexOf(point.x);
    const y = ys.indexOf(point.y);
    if (x < 0 || y < 0) continue;
    const cell = y * columns + x;
    goals.set(cell, [...(goals.get(cell) ?? []), port]);
  }
  const conflicts = new Map<number, number>();
  for (let item = queue.pop(); item; item = queue.pop()) {
    const { cost, state } = item;
    if (cost > (costs[state] as number)) continue;
    if (best && cost >= best.cost) break;
    const cell = state >> 2;
    const heading = STEP[sides[state & 3] as Side];
    const here = pointOf(state);
    for (const port of goals.get(cell) ?? []) {
      const inward = STEP[port.side];
      if (heading.x === inward.x && heading.y === inward.y) continue;
      const turn = heading.x === -inward.x && heading.y === -inward.y ? 0 : BEND;
      const total = cost + turn + stub + (port.cost ?? 0) + conflict(here, port, drawn);
      if (best && total >= best.cost) continue;
      const path: Point[] = [port];
      let at = state;
      for (; at >= 0; at = previous[at] as number) {
        path.unshift(pointOf(at));
        if ((previous[at] as number) < 0) break;
      }
      const start = startOf.get(at);
      if (start) best = { cost: total, path: simplify([start, ...path]) };
    }
    for (const [index, side] of sides.entries()) {
      const step = STEP[side];
      if (step.x === -heading.x && step.y === -heading.y) continue;
      const x = (cell % columns) + step.x;
      const y = Math.floor(cell / columns) + step.y;
      if (x < 0 || y < 0 || x >= columns || y >= ys.length) continue;
      const next = (y * columns + x) * 4 + index;
      const there = pointOf(next);
      const lane = cell * 4 + index;
      let extra = conflicts.get(lane);
      if (extra === undefined) {
        extra = clear(here, there) ? conflict(here, there, drawn) : Number.POSITIVE_INFINITY;
        conflicts.set(lane, extra);
      }
      const total =
        cost +
        Math.abs(there.x - here.x) +
        Math.abs(there.y - here.y) +
        extra +
        (step === heading ? 0 : BEND);
      if (total < (costs[next] as number)) {
        costs[next] = total;
        previous[next] = state;
        queue.push(total, next);
      }
    }
  }
  return best?.path;
}
