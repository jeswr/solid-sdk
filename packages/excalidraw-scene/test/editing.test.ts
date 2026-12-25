// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import {
  absolutePoints,
  arrow,
  attachArrow,
  checkEdited,
  createElement,
  deleteElements,
  duplicateElements,
  elementBounds,
  elementParts,
  elementToSvg,
  elementTransform,
  embedSite,
  emptyScene,
  followArrows,
  frameName,
  freedraw,
  hitTest,
  insertPoint,
  isInk,
  isKnown,
  isRenderable,
  LIMITS,
  line,
  looksSame,
  moveElements,
  type Point,
  parseScene,
  rectangle,
  type Scene,
  type SceneElement,
  sceneToSvg,
  serializeScene,
  setLabel,
  settleFrames,
  shapeArrow,
  text,
  tidyElements,
  withMembers,
  withoutLabels,
} from "../src/index.js";

const sceneOf = (...elements: SceneElement[]): Scene => ({ ...emptyScene(), elements });
const one = (scene: Scene, id: string) => scene.elements.find((e) => e.id === id) as SceneElement;
const frame = (x: number, y: number, w: number, h: number, id = "f") =>
  createElement("frame", x, y, w, h, { id, name: "Ideas" });

it("checks an edit without looking again at what has not changed", () => {
  const shape = rectangle(0, 0, 10, 10, { id: "a" });
  const scene = { ...sceneOf(shape), files: { p: { dataURL: "data:" }, odd: 3 } };
  const bytes = checkEdited(scene);
  expect(Math.abs(bytes - serializeScene(scene).length)).toBeLessThan(40);
  expect(checkEdited(scene)).toBe(bytes);
  // Unknown types are weighed but never read.
  expect(checkEdited(sceneOf({ id: "x", type: "future" } as SceneElement))).toBeGreaterThan(0);
  expect(() => checkEdited(sceneOf({ ...shape, x: Number.NaN }))).toThrow("non-finite number");
  expect(() => checkEdited(sceneOf({ ...shape, width: -1 }))).toThrow("negative dimensions");
  expect(() => checkEdited(sceneOf(shape, shape))).toThrow("duplicate");
  const half = { type: "future", words: "x".repeat(LIMITS.bytes / 2) };
  expect(() =>
    checkEdited(sceneOf({ id: "1", ...half } as never, { id: "2", ...half } as never)),
  ).toThrow("too large");
  const many = { type: "future", list: Array.from({ length: LIMITS.nodes / 2 }, () => 0) };
  expect(() =>
    checkEdited(sceneOf({ id: "1", ...many } as never, { id: "2", ...many } as never)),
  ).toThrow("complexity");
});

it("draws sections and web pages, and keeps ones that make no sense as they are", () => {
  const section = frame(10, 20, 200, 100);
  expect(section).toMatchObject({ strokeColor: "#bbb", strokeWidth: 2, name: "Ideas" });
  expect(elementToSvg(section)).toContain(">Ideas</text>");
  expect(elementParts(section)?.body).not.toContain("<text");
  expect(frameName({ ...section, name: null })).toBe("Section");
  const page = createElement("embeddable", 0, 0, 100, 50, { link: "https://example.org/a" });
  expect(elementToSvg(page)).toContain(">example.org</text>");
  expect(embedSite({ ...page, link: null })).toBe("Web page");
  expect(embedSite({ ...page, link: "mailto:a@example.org" })).toBe("Web page");
  expect(hitTest(page, [50, 25])).toBe(true);
  // Inside a section is board; only its edge is the section.
  expect(hitTest(section, [100, 70])).toBe(false);
  expect(hitTest(section, [100, 20])).toBe(true);
  const broken = { id: "b", type: "frame", x: "left" } as unknown as SceneElement;
  expect(isKnown(broken)).toBe(false);
  expect(isKnown(broken)).toBe(false);
  expect(isKnown({ type: "future" })).toBe(false);
  expect(isRenderable(broken)).toBe(false);
  expect(elementBounds(broken)).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  const json = JSON.stringify(sceneOf(broken));
  expect(serializeScene(parseScene(json))).toBe(json);
});

it("moves and copies a section with what is in it, and leaves that behind when it goes", () => {
  let scene = sceneOf(rectangle(20, 20, 50, 50, { id: "a" }), frame(0, 0, 200, 200));
  scene = setLabel(scene, "a", "Hi", { labelId: "t" });
  scene = { ...scene, elements: [...scene.elements, rectangle(500, 0, 10, 10, { id: "out" })] };
  scene = settleFrames(scene, ["a", "out"]);
  expect(one(scene, "a").frameId).toBe("f");
  expect(one(scene, "t").frameId).toBe("f");
  expect(settleFrames(scene, ["a"])).toBe(scene);
  expect(settleFrames(sceneOf(rectangle(0, 0, 1, 1, { id: "a" })), ["a"]).elements).toHaveLength(1);
  expect(withMembers(scene, ["f"]).sort()).toEqual(["a", "f", "t"]);
  const label = one(scene, "t").x;
  const moved = moveElements(scene, ["f"], 5, 6);
  expect(one(moved, "a")).toMatchObject({ x: 25, y: 26 });
  expect(one(moved, "t").x).toBe(label + 5);
  expect(one(moved, "out").x).toBe(500);
  // A label whose own section was never written down still follows its shape.
  const loose = {
    ...scene,
    elements: scene.elements.map((e) => (e.id === "t" ? { ...e, frameId: null } : e)),
  };
  expect(one(moveElements(loose, ["f"], 5, 6), "t").x).toBe(label + 5);
  const copy = duplicateElements(scene, ["f"]);
  const [inner, , outer] = copy.scene.elements.slice(-3) as [SceneElement, unknown, SceneElement];
  expect(inner.frameId).toBe(outer.id);
  expect(duplicateElements(scene, ["a"]).scene.elements.at(-1)?.frameId).toBe("f");
  expect(
    duplicateElements(scene, ["a"], 0, {}, emptyScene()).scene.elements[0]?.frameId,
  ).toBeNull();
  const gone = deleteElements(scene, ["f"]);
  expect(one(gone, "a")).toMatchObject({ isDeleted: false, frameId: null });
  // Changing the section looks at every shape again.
  const shrunk = {
    ...scene,
    elements: scene.elements.map((e) => (e.id === "f" ? { ...e, width: 10, height: 10 } : e)),
  };
  expect(one(settleFrames(shrunk, ["f"]), "a").frameId).toBeNull();
});

const joined = (from: SceneElement, to: SceneElement) => {
  let scene = sceneOf(
    from,
    to,
    arrow(
      0,
      0,
      [
        [0, 0],
        [9, 9],
      ],
      { id: "l" },
    ),
  );
  scene = attachArrow(scene, "l", "startBinding", from.id);
  scene = attachArrow(scene, "l", "endBinding", to.id);
  return shapeArrow(scene, ["l"], "elbow");
};
const level = (points: Point[]) =>
  points.every((p, i) => !i || p[0] === points[i - 1]?.[0] || p[1] === points[i - 1]?.[1]);
it("takes an elbow arrow round corners, again when a shape moves", () => {
  const a = rectangle(0, 0, 100, 60, { id: "a" });
  let scene = joined(a, rectangle(300, 200, 100, 60, { id: "b" }));
  const points = () => absolutePoints(one(scene, "l")).map(([x, y]) => [x, y] as const);
  expect(points()).toEqual([
    [105, 30],
    [200, 30],
    [200, 230],
    [295, 230],
  ]);
  expect(one(scene, "l")).toMatchObject({
    elbowed: true,
    startBinding: { elementId: "a", fixedPoint: [1, 0.5001] },
    endBinding: { elementId: "b", fixedPoint: [0, 0.5001] },
  });
  expect(followArrows(scene, ["l"])).toBe(scene);
  // Under it, then back past it, then over it.
  scene = moveElements(scene, ["b"], -300, 0);
  expect(points()).toEqual([
    [50, 65],
    [50, 195],
  ]);
  scene = moveElements(scene, ["b"], -400, -190);
  expect(points()[0]?.[0]).toBe(-5);
  expect(level(points())).toBe(true);
  scene = moveElements(scene, ["b"], 420, 10);
  expect(level(points())).toBe(true);
  expect(Math.max(...points().map(([x, y]) => Math.max(x, y)))).toBeGreaterThan(100);
  // Straight again, it lets go of the places it held on the edges.
  scene = shapeArrow(scene, ["l", "a"], "straight");
  expect(one(scene, "l").elbowed).toBe(false);
  expect(one(scene, "l").startBinding).not.toHaveProperty("fixedPoint");
  expect(one(scene, "l").points).toHaveLength(2);
});
it("bends arrows and lines, keeping corners a person made", () => {
  const scene = sceneOf(
    arrow(
      0,
      0,
      [
        [0, 0],
        [100, 0],
      ],
      { id: "l" },
    ),
    line(
      0,
      0,
      [
        [0, 0],
        [50, 50],
        [100, 0],
      ],
      { id: "bent" },
    ),
  );
  const curved = shapeArrow(scene, ["l", "bent"], "curved");
  expect(one(curved, "l").points).toEqual([
    [0, 0],
    [50, -20],
    [100, 0],
  ]);
  expect(one(curved, "bent").points).toHaveLength(3);
  expect(one(curved, "bent").roundness).toEqual({ type: 2 });
  const loose = shapeArrow(scene, ["l"], "elbow");
  expect(one(loose, "l")).toMatchObject({
    elbowed: true,
    points: [
      [0, 0],
      [100, 0],
    ],
  });
  // A line has no elbow shape.
  expect(one(shapeArrow(scene, ["bent"], "elbow"), "bent").elbowed).toBe(false);
  const more = insertPoint(scene, "l", 0, [40, 30]);
  expect(one(more, "l").points).toEqual([
    [0, 0],
    [40, 30],
    [100, 0],
  ]);
});

it("tidies shapes into rows, or a pile into columns", () => {
  const scene = sceneOf(
    rectangle(0, 0, 100, 50, { id: "a" }),
    rectangle(130, 12, 80, 60, { id: "b" }),
    rectangle(6, 90, 60, 50, { id: "c" }),
  );
  const tidy = tidyElements(scene, ["a", "b", "c"]);
  expect(tidy.elements.map((e) => [e.x, e.y])).toEqual([
    [0, 0],
    [120, 0],
    [0, 80],
  ]);
  expect(tidyElements(scene, ["a"])).toBe(scene);
  expect(tidyElements(scene, [])).toBe(scene);
  const pile = sceneOf(
    ...[0, 1, 2, 3, 4].map((i) => rectangle(i * 3, i, 100, 100, { id: `${i}` })),
  );
  const spread = tidyElements(pile, ["0", "1", "2", "3", "4"]);
  expect(spread.elements.map((e) => [e.x, e.y])).toEqual([
    [0, 0],
    [120, 0],
    [240, 0],
    [0, 120],
    [120, 120],
  ]);
});

it("draws ink as wide as the pen was pressed, and rounds its corners", () => {
  const zigzag: Point[] = [
    [0, 0],
    [40, 0],
    [0, 2],
    [0, 2.01],
    [40, 40],
  ];
  const rough = { roughness: 1 };
  const ink = freedraw(0, 0, zigzag, { ...rough, simulatePressure: true });
  expect(isInk(ink)).toBe(true);
  const svg = elementToSvg(ink);
  expect(svg).toMatch(/<path d="M[^"]+Z" fill=/);
  // The sharp turn has a round corner of its own.
  expect(svg.match(/M/g)?.length).toBeGreaterThan(1);
  const pressed = (pressures: unknown[]) =>
    elementToSvg(
      freedraw(
        0,
        0,
        [
          [0, 0],
          [20, 0],
          [40, 0],
          [60, 0],
        ],
        {
          pressures,
          simulatePressure: false,
        } as never,
      ),
    );
  expect(pressed([1, 1, 1, 1])).not.toBe(pressed([0.1, 0.1, 0.1, 0.1]));
  expect(pressed([0.5])).toBe(pressed([0.5, "x"]));
  expect(isInk(freedraw(0, 0, zigzag, { pressures: null } as never))).toBe(false);
  expect(isInk(rectangle(0, 0, 1, 1, rough))).toBe(false);
  // A dot is a disc.
  expect(
    elementToSvg(
      freedraw(
        0,
        0,
        [
          [0, 0],
          [0.01, 0],
        ],
        rough,
      ),
    ),
  ).toContain("A");
  const odd = freedraw(
    0,
    0,
    [
      [0, 0],
      [30, 0],
    ],
    { ...rough, simulatePressure: false, pressures: 1 } as never,
  );
  expect(elementToSvg(odd)).toContain("<path");
});

it("draws the arrowheads and filled outlines Excalidraw has", () => {
  const head = (endArrowhead: string) =>
    elementToSvg(
      arrow(
        0,
        0,
        [
          [0, 0],
          [100, 0],
        ],
        { endArrowhead },
      ),
    );
  expect(head("circle_outline")).toMatch(/<circle [^>]*fill="none"/);
  expect(head("bar").match(/<polyline/g)).toHaveLength(2);
  expect(head("triangle_outline")).toMatch(/<polygon [^>]*fill="none"/);
  expect(
    head("diamond")
      .match(/<polygon points="([^"]*)"/)?.[1]
      ?.split(" "),
  ).toHaveLength(4);
  expect(head("diamond_outline")).toMatch(/<polygon [^>]*fill="none"/);
  const loop: Point[] = [
    [0, 0],
    [50, 0],
    [50, 50],
    [0, 0],
  ];
  const filled = { backgroundColor: "#ffec99" };
  expect(elementToSvg(line(0, 0, loop, filled))).toMatch(/<polygon [^>]*fill="#ffec99"/);
  expect(elementToSvg(line(0, 0, loop, { ...filled, roundness: { type: 2 } }))).toMatch(
    /<path [^>]*fill="#ffec99"/,
  );
  expect(elementToSvg(line(0, 0, loop))).not.toContain("polygon");
  expect(elementToSvg(line(0, 0, loop.slice(0, 3), filled))).not.toContain("ffec99");
});

it("tells a move from a change of looks", () => {
  const a = text(0, 0, "Hi", { id: "a" });
  const parts = elementParts(a);
  const moved = moveElements(sceneOf(a), ["a"], 10, 0).elements[0] as SceneElement;
  expect(looksSame(a, a)).toBe(true);
  expect(looksSame(a, moved)).toBe(true);
  expect(elementParts(moved)).toMatchObject({ body: parts?.body, opacity: 1 });
  expect(elementTransform(moved)).not.toBe(parts?.transform);
  expect(looksSame(a, { ...a, strokeColor: "#fff" })).toBe(false);
  expect(looksSame(a, { ...a, extra: 1 })).toBe(false);
  expect(elementParts({ ...a, isDeleted: true })).toBeNull();
  expect(sceneToSvg(sceneOf(a))).toContain(parts?.body as string);
});
it("misses the empty corners round a turned shape", () => {
  const turned = rectangle(0, 0, 100, 10, { angle: Math.PI / 4, backgroundColor: "#ffffff" });
  expect(hitTest(turned, [50, 5])).toBe(true);
  expect(hitTest(turned, [20, 38])).toBe(false);
});
it("tidies a row by where its shapes are, and routes an elbow arrow with a loose end", () => {
  const scene = sceneOf(
    rectangle(90, 0, 40, 40, { id: "b" }),
    rectangle(0, 0, 40, 40, { id: "a" }),
    rectangle(200, 0, 40, 40, { id: "c" }),
  );
  const tidy = tidyElements(scene, ["a", "b", "c"]);
  expect(["a", "b", "c"].map((id) => [one(tidy, id).x, one(tidy, id).y])).toEqual([
    [0, 0],
    [60, 0],
    [120, 0],
  ]);
  const loose = sceneOf(
    rectangle(0, 0, 40, 40, { id: "a" }),
    arrow(
      0,
      0,
      [
        [0, 0],
        [200, 100],
      ],
      { id: "l" },
    ),
    arrow(
      300,
      300,
      [
        [0, 0],
        [50, 80],
      ],
      { id: "free" },
    ),
  );
  const held = attachArrow(loose, "l", "startBinding", "a");
  const elbow = shapeArrow(held, ["l", "free"], "elbow");
  expect(absolutePoints(one(elbow, "l")).at(-1)).toEqual([200, 100]);
  expect(one(elbow, "l").endBinding).toBeNull();
  expect(level(absolutePoints(one(elbow, "free")))).toBe(true);
  const other = shapeArrow(attachArrow(loose, "free", "endBinding", "a"), ["free"], "elbow");
  expect(absolutePoints(one(other, "free"))[0]).toEqual([300, 300]);
});
it("inks a stroke that goes back exactly where it came from", () => {
  const back = freedraw(
    0,
    0,
    [
      [0, 0],
      [10, 0],
      [-4.25, 0],
    ],
    { roughness: 1 },
  );
  expect(elementToSvg(back)).not.toContain("NaN");
});
it("keeps one width along a stroke that was drawn without pressure", () => {
  // A highlighter used to thin out as the pointer sped up.
  const even = freedraw(0, 0, [0, 5, 20, 60, 140].map((x) => [x, 0] as const) as Point[], {
    roughness: 1,
    simulatePressure: false,
  });
  const radii = [...elementToSvg(even).matchAll(/A([\d.]+) /g)].map((m) => m[1]);
  expect(radii.length).toBeGreaterThan(1);
  const edges = new Set(radii);
  expect(edges.size).toBe(1);
});
it("goes round a shape that is in an elbow arrow's way, by one corner", () => {
  // From low on the right up to the first step, past the second one.
  const start = rectangle(0, 0, 100, 60, { id: "a" });
  const end = rectangle(200, 300, 100, 60, { id: "b" });
  const between = (id: string, x: number, y: number) => rectangle(x, y, 100, 60, { id });
  const path = (...others: SceneElement[]) => {
    const scene = joined(start, end);
    const again = { ...scene, elements: [...others, ...scene.elements] };
    return absolutePoints(one(shapeArrow(again, ["l"], "elbow"), "l"));
  };
  const usual = path();
  expect(usual).toHaveLength(4);
  expect(path(between("c", 0, 150))).toEqual([
    [105, 30],
    [250, 30],
    [250, 295],
  ]);
  expect(path(between("c", 150, 150))).toEqual([
    [50, 65],
    [50, 330],
    [195, 330],
  ]);
  // With every way blocked, it goes the usual one.
  expect(path(between("c", 0, 150), between("d", 200, 150))).toEqual(usual);
  // The other way about, and to the left.
  const back = shapeArrow(
    attachArrow(
      attachArrow(
        sceneOf(
          start,
          end,
          between("c", 200, 150),
          arrow(
            0,
            0,
            [
              [0, 0],
              [1, 1],
            ],
            { id: "l" },
          ),
        ),
        "l",
        "startBinding",
        "b",
      ),
      "l",
      "endBinding",
      "a",
    ),
    ["l"],
    "elbow",
  );
  expect(absolutePoints(one(back, "l"))).toEqual([
    [195, 330],
    [50, 330],
    [50, 65],
  ]);
});
it("swaps a chosen label for its shape, and chooses nothing for nothing", () => {
  const scene = setLabel(sceneOf(rectangle(0, 0, 90, 60, { id: "a" })), "a", "Words");
  const label = scene.elements.find((e) => e.type === "text") as SceneElement;
  expect(withoutLabels(scene, [label.id, "a", "gone"])).toEqual(["a"]);
  expect(withoutLabels(scene, [])).toEqual([]);
});
