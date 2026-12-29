// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  absolutePoints,
  addElement,
  arrow,
  attachArrow,
  canAttach,
  canHoldLabel,
  elementBounds,
  elementToSvg,
  emptyScene,
  fitLabels,
  followArrows,
  hitTest,
  isPolygonKind,
  labelBox,
  labelOf,
  labelTarget,
  line,
  movePoint,
  POLYGONS,
  type Point,
  type PolygonKind,
  parseScene,
  polygon,
  polygonOf,
  rectangle,
  resizeElement,
  resizeFromHandle,
  rotateElements,
  type Scene,
  type SceneElement,
  serializeScene,
  setLabel,
  shapeArrow,
  snapGuides,
} from "../src/index.js";

const kinds = Object.keys(POLYGONS) as PolygonKind[];
const holding = (...elements: SceneElement[]): Scene =>
  elements.reduce((scene, e) => addElement(scene, e), emptyScene());
const find = (scene: Scene, id: string) => scene.elements.find((e) => e.id === id) as SceneElement;
const filled = { backgroundColor: "#ffec99" };

describe("shapes made of a closed line", () => {
  it.each(kinds)("draws a %s that fills its box and is read back as one", (kind) => {
    const made = polygon(kind, 10, 20, 200, 100, { id: "a", customData: { mine: 1 } });
    const box = elementBounds(made);
    for (const [key, value] of Object.entries({ x: 10, y: 20, width: 200, height: 100 }))
      expect(box[key as "x"]).toBeCloseTo(value, 6);
    // An ordinary closed line, for every other reader.
    expect(made).toMatchObject({ type: "line", polygon: true, customData: { mine: 1 } });
    expect(made.points?.[0]).toEqual([0, 0]);
    expect(made.points?.at(-1)).toEqual([0, 0]);
    const [read] = parseScene(serializeScene(holding(made))).elements;
    expect(polygonOf(read as SceneElement)).toBe(kind);
    expect(canHoldLabel(made) && canAttach(made)).toBe(true);
    // Its label goes where there is shape all round it.
    const room = labelBox(made, 10);
    const inside = { ...made, ...filled };
    expect(hitTest(inside, [room.x + room.width / 2, room.y + room.height / 2], 0)).toBe(true);
    expect(room.width).toBeGreaterThan(50);
  });
  it("is only a line without its mark, or once it is opened", () => {
    expect(isPolygonKind("star") && !isPolygonKind("toString") && !isPolygonKind(4)).toBe(true);
    const plain = line(0, 0, [
      [0, 0],
      [9, 0],
      [9, 9],
      [0, 0],
    ]);
    expect(polygonOf(plain)).toBeUndefined();
    expect(canHoldLabel(plain) || canAttach(plain)).toBe(false);
    const star = polygon("star", 0, 0, 100, 100, { id: "a" });
    const open = movePoint(holding(star), "a", 0, [300, 300]);
    expect(polygonOf(find(open, "a"))).toBeUndefined();
    expect(polygonOf(rectangle(0, 0, 9, 9, { customData: { shape: "star" } }))).toBeUndefined();
  });
  it("is pressed anywhere inside when filled, and on its edge when not", () => {
    const cross = polygon("cross", 0, 0, 100, 100);
    expect(hitTest(cross, [50, 50], 2)).toBe(false);
    expect(hitTest(cross, [30, 10], 2)).toBe(true);
    expect(hitTest({ ...cross, ...filled }, [50, 50], 2)).toBe(true);
    // The notch between two arms is outside it.
    expect(hitTest({ ...cross, ...filled }, [10, 10], 2)).toBe(false);
    expect(labelTarget(holding(cross), [50, 50])?.id).toBe(cross.id);
    expect(labelTarget(holding(cross), [10, 10])).toBeUndefined();
  });
  it("fills with lines that stop at each edge it has", () => {
    const star = polygon("star", 0, 0, 200, 200, { ...filled, fillStyle: "hachure" });
    const svg = elementToSvg(star);
    const runs = svg.match(/<path d="([^"]*)" stroke="#ffec99"/)?.[1]?.match(/M[^M]*/g) ?? [];
    expect(runs.length).toBeGreaterThan(10);
    for (const run of runs) {
      const [a, b] = [...run.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map(
        ([, x, y]): Point => [Number(x) + star.x, Number(y) + star.y],
      ) as [Point, Point];
      const middle: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      expect(hitTest({ ...star, strokeWidth: 0 }, middle, 0.1)).toBe(true);
    }
    expect(elementToSvg({ ...star, fillStyle: "solid" })).toContain('fill="#ffec99"');
  });
  it("keeps its words in the middle of the room it has, and grows for them", () => {
    const triangle = polygon("triangle", 0, 0, 200, 100, { id: "a" });
    let scene = setLabel(holding(triangle), "a", "Go");
    const label = () => labelOf(scene, "a") as SceneElement;
    const room = labelBox(find(scene, "a"), 20);
    expect(label().y + label().height / 2).toBeCloseTo(room.y + room.height / 2);
    expect(label().y + label().height / 2).toBeGreaterThan(60);
    scene = setLabel(scene, "a", "A good many words that need rather more room than that");
    const box = elementBounds(find(scene, "a"));
    expect(box).toMatchObject({ x: expect.closeTo(0), y: expect.closeTo(0) });
    expect(box.height).toBeGreaterThan(200);
    expect(polygonOf(find(scene, "a"))).toBe("triangle");
    expect(label().y + label().height).toBeLessThan(box.height);
    // Turned over, the words go with the wide part.
    scene = rotateElements(scene, ["a"], [100, box.height / 2], Math.PI);
    expect(label().y + label().height / 2).toBeLessThan(box.height / 2);
    const before = label().y;
    scene = fitLabels(scene, ["a"]);
    expect(label().y).toBeCloseTo(before);
  });
  it("comes back from being squeezed flat", () => {
    const scene = holding(polygon("hexagon", 0, 0, 100, 80, { id: "a" }));
    const flat = resizeFromHandle(scene, "a", "se", [0, 0]);
    const back = find(resizeFromHandle(flat, "a", "se", [100, 80]), "a").points as Point[];
    for (const [i, point] of (find(scene, "a").points as Point[]).entries()) {
      const [x, y] = back[i] as Point;
      expect(Math.hypot(x - point[0], y - point[1])).toBeLessThan(1);
    }
    const wide = elementBounds(find(resizeElement(scene, "a", 300, 0), "a"));
    expect(wide).toMatchObject({ width: 300, height: 1 });
  });
  it("has arrows that end at its own edge, whichever way they go", () => {
    const scene = holding(
      polygon("triangle", 0, 0, 100, 100, { id: "a" }),
      rectangle(300, 0, 100, 100, { id: "b" }),
      arrow(
        0,
        0,
        [
          [0, 0],
          [9, 9],
        ],
        { id: "go" },
      ),
    );
    const joined = attachArrow(
      attachArrow(scene, "go", "startBinding", "a"),
      "go",
      "endBinding",
      "b",
    );
    const start = (now: Scene) => absolutePoints(find(now, "go"))[0] as Point;
    // Half way up, the triangle's side is a quarter of the way in from its box.
    for (const shape of ["straight", "elbow"] as const) {
      const [x, y] = start(shapeArrow(followArrows(joined, ["go"]), ["go"], shape));
      expect(y).toBeCloseTo(50);
      expect(x).toBeGreaterThan(76);
      expect(x).toBeLessThan(83);
    }
    // One fixed to a place by Excalidraw goes to that place.
    const fixed = joined.elements.map((e) =>
      e.id === "go"
        ? { ...e, startBinding: { elementId: "a", mode: "inside", fixedPoint: [0.5, 1] as const } }
        : e,
    );
    expect(start(followArrows({ ...joined, elements: fixed }, ["a"]))).toEqual([
      expect.closeTo(50),
      expect.closeTo(100),
    ]);
  });
  it("is something for others to line up with, as a loose line is not", () => {
    const scene = holding(
      polygon("star", 0, 0, 100, 100),
      line(400, 0, [
        [0, 0],
        [9, 9],
      ]),
    );
    expect(snapGuides(scene, [])).toHaveLength(6);
  });
});
