// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import {
  absolutePoints,
  alignElements,
  arrow,
  attachArrow,
  attachTarget,
  createElement,
  deleteElements,
  diamond,
  distributeElements,
  duplicateElements,
  elementCentre,
  elementToSvg,
  ellipse,
  emptyScene,
  fitLabels,
  followArrows,
  freedraw,
  groupElements,
  imageReference,
  imageSource,
  labelOf,
  labelTarget,
  line,
  moveElements,
  movePoint,
  type Point,
  parseScene,
  rectangle,
  reorderElements,
  resizeFromHandle,
  rotateElements,
  type Scene,
  type SceneElement,
  scaleElements,
  sceneToSvg,
  serializeScene,
  setLabel,
  shapeArrow,
  shiftElements,
  snapBox,
  snapGuides,
  text,
  updateElements,
  validateScene,
  withLabels,
  withoutLabels,
  wrapText,
} from "../src/index.js";

const scene = (...elements: SceneElement[]): Scene => ({ ...emptyScene(), elements });
const get = (s: Scene, id: string) => {
  const found = s.elements.find((e) => e.id === id);
  if (!found) throw new Error(`Missing ${id}`);
  return found;
};
const ten = (row: string) => row.length * 10;
const revision = { now: 5, nonce: 6 };

it("wraps between words, splits a word that is too long and keeps blank rows", () => {
  expect(wrapText("one two three", 70, ten)).toBe("one two\nthree");
  expect(wrapText("a abcdefgh\n\nx", 30, ten)).toBe("a\nabc\ndef\ngh\n\nx");
  expect(wrapText("abcdef", 5, ten)).toBe("a\nb\nc\nd\ne\nf");
});

it("centres a label in its shape, stores Excalidraw's links and grows the shape to fit", () => {
  const s = scene(rectangle(0, 0, 110, 60, { id: "box" }), rectangle(300, 0, 10, 10));
  const labelled = setLabel(s, "box", "Hello", { labelId: "label", measure: ten }, revision);
  expect(labelled.elements.map((e) => e.id).slice(0, 2)).toEqual(["box", "label"]);
  expect(get(labelled, "box").boundElements).toEqual([{ id: "label", type: "text" }]);
  expect(get(labelled, "label")).toMatchObject({
    containerId: "box",
    text: "Hello",
    x: 30,
    y: 17.5,
    width: 50,
    height: 25,
    textAlign: "center",
    verticalAlign: "middle",
  });
  const long = setLabel(labelled, "box", "One two three four", { measure: ten });
  expect(get(long, "label")).toMatchObject({
    originalText: "One two three four",
    text: "One two\nthree four",
  });
  const longer = setLabel(labelled, "box", "One two three four five six", { measure: ten });
  expect(get(longer, "box").height).toBe(85);
  expect(get(longer, "label").y).toBe(5);
  expect(parseScene(serializeScene(longer)).elements).toHaveLength(3);
  const cleared = setLabel(longer, "box", "  ");
  expect(labelOf(cleared, "box")).toBeUndefined();
  expect(get(cleared, "box").boundElements).toEqual([]);
  expect(setLabel(s, "box", " ")).toBe(s);
  expect(setLabel(s, "missing", "x")).toBe(s);
  expect(setLabel(scene(line(0, 0, [[0, 0]], { id: "l" })), "l", "x").elements).toHaveLength(1);
  expect(
    setLabel(s, "box", "Estimated", { style: { strokeColor: "red" } }, { preview: true })
      .elements[1],
  ).toMatchObject({ strokeColor: "red", width: 7 * 13 });
});

it("fits labels in round, slanted and turned shapes, at any alignment", () => {
  const shapes = [
    ellipse(0, 0, 200, 100, { id: "e" }),
    diamond(0, 0, 200, 100, { id: "d", angle: 1 }),
    rectangle(0, 0, 200, 100, { id: "r", boundElements: [null, 3, { nope: 1 }] }),
  ];
  let s = scene(...shapes);
  for (const id of ["e", "d", "r"])
    s = setLabel(s, id, "Ab cd ef gh", { labelId: `${id}l`, measure: ten });
  expect(get(s, "dl")).toMatchObject({ angle: 1, text: "Ab cd ef\ngh" });
  expect(get(s, "d").height).toBe(120);
  expect(get(s, "rl")).toMatchObject({ text: "Ab cd ef gh", x: 45 });
  const put = (textAlign: string, verticalAlign: string) =>
    get(
      fitLabels(
        updateElements(s, ["rl"], { textAlign, verticalAlign, lineHeight: "odd", originalText: 3 }),
        ["r"],
        ten,
      ),
      "rl",
    );
  expect(put("left", "top")).toMatchObject({ x: 5, y: 5 });
  expect(put("right", "bottom")).toMatchObject({ x: 85, y: 70 });
  expect(fitLabels(s, ["missing"])).toBe(s);
  expect(
    fitLabels(updateElements(s, ["rl"], { type: "text", isDeleted: true }), ["r"]).elements,
  ).toHaveLength(6);
  // A shape narrower than one letter still shows its label, one letter to a row.
  const thin = setLabel(scene(rectangle(0, 0, 1, 1, { id: "t" })), "t", "ab", { measure: ten });
  expect(labelOf(thin, "t")?.text).toBe("ab");
});

it("moves, orders, groups, copies and deletes a label with its shape", () => {
  const s = setLabel(
    scene(rectangle(0, 0, 100, 60, { id: "box" }), ellipse(300, 0, 50, 50, { id: "other" })),
    "box",
    "Hi",
    { labelId: "label" },
  );
  expect(withLabels(s, ["box"])).toEqual(["box", "label"]);
  expect(withoutLabels(s, ["label", "other"])).toEqual(["box", "other"]);
  const moved = moveElements(s, ["box"], 10, 20);
  expect(get(moved, "label").x).toBe(get(s, "label").x + 10);
  expect(reorderElements(s, ["box"], "front").elements.map((e) => e.id)).toEqual([
    "other",
    "box",
    "label",
  ]);
  expect(get(groupElements(s, ["box"], "g"), "label").groupIds).toEqual(["g"]);
  const copy = duplicateElements(s, ["box"], [7, -7]);
  expect(copy.scene.elements[3]).toMatchObject({ x: 7, y: -7 });
  expect(copy.scene.elements[4]).toMatchObject({ containerId: copy.ids[0], text: "Hi" });
  const gone = deleteElements(s, ["box"]);
  expect(get(gone, "label").isDeleted).toBe(true);
  expect(withoutLabels(gone, ["label", "other"])).toEqual(["other"]);
  expect(withoutLabels(scene(text(0, 0, "x", { id: "t", containerId: "gone" })), ["t"])).toEqual([
    "t",
  ]);
  const full = { ...s, elements: Array(5000).fill(get(s, "other")) };
  expect(() => setLabel(full, "other", "x")).toThrow("Too many");
});

const pair = () => {
  let s = scene(
    rectangle(0, 0, 100, 100, { id: "a" }),
    rectangle(300, 0, 100, 100, { id: "b" }),
    arrow(
      50,
      50,
      [
        [0, 0],
        [300, 0],
      ],
      { id: "arrow" },
    ),
  );
  s = attachArrow(s, "arrow", "startBinding", "a");
  return attachArrow(s, "arrow", "endBinding", "b");
};
const ends = (s: Scene, id = "arrow") => {
  const points = absolutePoints(get(s, id));
  return [points[0], points.at(-1)].map((p) => p?.map((v) => Math.round(v)));
};

it("attaches an arrow at both outlines and follows either shape", () => {
  const s = followArrows(pair(), ["arrow"], revision);
  expect(get(s, "arrow").startBinding).toEqual({ elementId: "a", focus: 0, gap: 5 });
  expect(get(s, "b").boundElements).toEqual([{ id: "arrow", type: "arrow" }]);
  expect(ends(s)).toEqual([
    [105, 50],
    [295, 50],
  ]);
  const moved = moveElements(s, ["b"], 0, 300);
  expect(ends(moved)).toEqual([
    [105, 105],
    [295, 295],
  ]);
  expect(get(moved, "arrow").endBinding).toMatchObject({ elementId: "b" });
  // Moved with one of its shapes it stays attached; moved alone it lets go.
  expect(get(moveElements(s, ["a", "arrow"], 5, 5), "arrow").endBinding).not.toBeNull();
  const alone = moveElements(s, ["arrow"], 0, 40);
  expect(get(alone, "arrow")).toMatchObject({ startBinding: null, endBinding: null });
  expect(get(alone, "a").boundElements).toEqual([]);
  expect(ends(alone)[0]).toEqual([105, 90]);
  const deleted = deleteElements(s, ["a"]);
  expect(get(deleted, "arrow").startBinding).toBeNull();
  expect(get(deleted, "arrow").endBinding).not.toBeNull();
  expect(get(deleteElements(s, ["arrow"]), "a").boundElements).toEqual([]);
  expect(followArrows(s, ["arrow"])).toBe(s);
  expect(followArrows(scene(rectangle(0, 0, 1, 1, { id: "x" })), ["x"]).elements).toHaveLength(1);
});

it("changes, repeats and releases an attachment without losing the other links", () => {
  const s = pair();
  expect(attachArrow(s, "missing", "startBinding", "a")).toBe(s);
  expect(attachArrow(s, "arrow", "startBinding", "a")).toBe(s);
  const both = attachArrow(s, "arrow", "startBinding", "b");
  expect(get(both, "a").boundElements).toEqual([]);
  expect(get(both, "b").boundElements).toEqual([{ id: "arrow", type: "arrow" }]);
  const one = attachArrow(both, "arrow", "startBinding", null);
  expect(get(one, "b").boundElements).toEqual([{ id: "arrow", type: "arrow" }]);
});

it("follows round, slanted, turned and overlapping shapes", () => {
  const to = (shape: SceneElement) => {
    const s = scene(
      { ...shape, id: "a" },
      arrow(
        50,
        50,
        [
          [0, 0],
          [250, 0],
        ],
        { id: "arrow", startBinding: { elementId: "a", focus: 0.4, gap: 0 } },
      ),
    );
    return followArrows(s, ["a"]);
  };
  expect(ends(to(ellipse(0, 0, 100, 60)))[0]).toEqual([100, 34]);
  expect(ends(to(diamond(0, 0, 100, 60)))[0]).toEqual([94, 34]);
  expect(ends(to(rectangle(0, 0, 100, 40, { angle: Math.PI / 2 })))[0]).toEqual([70, 22]);
  expect(get(to(ellipse(0, 0, 100, 60)), "arrow").startBinding).toMatchObject({ focus: 0 });
  // The far end is inside the shape, so the arrow runs from its middle.
  expect(ends(to(rectangle(0, 0, 900, 900)))[0]).toEqual([450, 450]);
});

it("keeps fixed points and level runs in imported arrows", () => {
  const box = () => rectangle(0, 0, 100, 100, { id: "a" });
  const make = (startBinding: unknown, style: Partial<SceneElement> = {}) =>
    followArrows(
      moveElements(
        scene(
          box(),
          arrow(
            100,
            50,
            [
              [0, 0],
              [50, 0],
              [50, 200],
              [150, 200],
            ],
            { id: "arrow", startBinding, ...style },
          ),
        ),
        ["a"],
        20,
        10,
      ),
      ["a"],
    );
  const elbow = make({ elementId: "a", fixedPoint: [1, 0.5], gap: -4 }, { elbowed: true });
  expect(absolutePoints(get(elbow, "arrow"))).toEqual([
    [120, 60],
    [120 + 50 * (130 / 150), 60],
    [120 + 50 * (130 / 150), 250],
    [250, 250],
  ]);
  expect(ends(make({ elementId: "a", fixedPoint: [0.5, 0.5], mode: "inside" }))[0]).toEqual([
    70, 60,
  ]);
  expect(ends(make({ elementId: "a", fixedPoint: [2, 2], mode: "orbit" }))[0]).toEqual([220, 210]);
  expect(ends(make({ elementId: "a", fixedPoint: ["x", 1] }))[0]).toEqual([125, 53]);
  expect(ends(make({ elementId: "gone" }))[0]).toEqual([100, 50]);
  const flat = followArrows(
    moveElements(
      scene(
        box(),
        arrow(
          100,
          50,
          [
            [0, 0],
            [50, 0],
            [150, 0],
          ],
          { id: "arrow", elbowed: true, startBinding: { elementId: "a", fixedPoint: [1, 0.5] } },
        ),
      ),
      ["a"],
      0,
      10,
    ),
    [],
  );
  expect(absolutePoints(get(flat, "arrow"))[1]).toEqual([150, 60]);
  const dot = scene(box(), arrow(0, 0, [[0, 0]], { startBinding: { elementId: "a" } }));
  expect(followArrows(dot, ["a"])).toBe(dot);
});

it("keeps an arrow's label upright at the middle of the arrow", () => {
  let s = setLabel(followArrows(pair(), ["arrow"]), "arrow", "yes", {
    labelId: "label",
    measure: ten,
  });
  expect(elementCentre(get(s, "label"))).toEqual([200, 50]);
  s = moveElements(s, ["b"], 0, 300);
  expect(elementCentre(get(s, "label"))[1]).toBeCloseTo(200);
  s = rotateElements(s, ["arrow"], [0, 0], 1);
  expect(get(s, "label").angle).toBe(0);
  const bent = movePoint(s, "arrow", 1, [1000, 1000], ten, revision);
  expect(ends(bent)[1]).toEqual([1000, 1000]);
  expect(ends(movePoint(s, "arrow", 0, [-9, -9]))[0]).toEqual([-9, -9]);
  const middle = elementCentre(get(bent, "label"));
  expect(middle[0]).toBeCloseTo((absolutePoints(get(bent, "arrow"))[0]?.[0] as number) / 2 + 500);
});

it("finds what an arrow or a label would attach to", () => {
  const s = scene(
    rectangle(-500, -500, 2000, 2000, { id: "backdrop" }),
    rectangle(0, 0, 100, 100, { id: "a" }),
    diamond(300, 0, 100, 100, { id: "b" }),
    text(0, 200, "words", { id: "t" }),
    arrow(20, 20, [
      [0, 0],
      [10, 10],
    ]),
  );
  expect(attachTarget(s, [50, 50], 0)?.id).toBe("a");
  expect(attachTarget(s, [50, 50], 0, [60, 60])).toBeUndefined();
  expect(attachTarget(s, [50, 50], 0, [350, 50])?.id).toBe("a");
  expect(attachTarget(s, [290, 50], 12, [50, 50])?.id).toBe("b");
  expect(attachTarget(s, [5, 210], 0)?.id).toBe("t");
  expect(labelTarget(s, [50, 50])?.id).toBe("a");
  expect(labelTarget(s, [5, 210])?.id).toBe("backdrop");
  expect(labelTarget(s, [9000, 0])).toBeUndefined();
});

it("aligns and spaces shapes, treating a group as one and leaving attached arrows to follow", () => {
  let s = scene(
    rectangle(0, 0, 100, 100, { id: "a" }),
    rectangle(110, 40, 20, 20, { id: "b" }),
    rectangle(300, 10, 40, 60, { id: "c", groupIds: ["g"] }),
    rectangle(340, 10, 20, 20, { id: "d", groupIds: ["g"] }),
    arrow(
      0,
      0,
      [
        [0, 0],
        [9, 9],
      ],
      { id: "arrow" },
    ),
  );
  s = attachArrow(s, "arrow", "startBinding", "a");
  const ids = ["a", "b", "c", "d", "arrow"];
  const xs = (next: Scene) => ["a", "b", "c", "d"].map((id) => get(next, id).x);
  const ys = (next: Scene) => ["a", "b", "c", "d"].map((id) => get(next, id).y);
  expect(xs(alignElements(s, ids, "left"))).toEqual([0, 0, 0, 40]);
  expect(xs(alignElements(s, ids, "centre", revision))).toEqual([130, 170, 150, 190]);
  expect(xs(alignElements(s, ids, "right"))).toEqual([260, 340, 300, 340]);
  expect(ys(alignElements(s, ids, "top"))).toEqual([0, 0, 0, 0]);
  expect(ys(alignElements(s, ids, "middle"))).toEqual([0, 40, 20, 20]);
  expect(ys(alignElements(s, ids, "bottom"))).toEqual([0, 80, 40, 40]);
  expect(xs(distributeElements(s, ids, "x"))).toEqual([0, 190, 300, 340]);
  expect(ys(distributeElements(s, ids, "y", revision))).toEqual([-5, 40, 10, 10]);
  expect(distributeElements(s, ["a", "b"], "x")).toBe(s);
  expect(distributeElements(s, [], "x")).toBe(s);
});

it("scales and turns several shapes together", () => {
  const s = setLabel(
    scene(
      rectangle(10, 10, 100, 60, { id: "a" }),
      line(
        0,
        0,
        [
          [0, 0],
          [10, 20],
        ],
        { id: "l" },
      ),
    ),
    "a",
    "Hi",
    { labelId: "label" },
  );
  const big = scaleElements(s, ["a", "l"], [0, 0], 2);
  expect(get(big, "a")).toMatchObject({ x: 20, y: 20, width: 200, height: 120 });
  expect(get(big, "label").fontSize).toBe(40);
  expect(get(big, "l").points?.[1]).toEqual([20, 40]);
  expect(() => scaleElements(s, ["a"], [0, 0], 0)).toThrow("scale");
  expect(() => scaleElements(s, ["a"], [0, 0], Number.NaN)).toThrow("scale");
  const turned = rotateElements(s, ["a"], [60, 40], -Math.PI / 2, revision);
  expect(get(turned, "a").angle).toBeCloseTo(Math.PI * 1.5);
  expect(get(turned, "label").angle).toBeCloseTo(Math.PI * 1.5);
  expect(get(turned, "a").x).toBeCloseTo(10);
});

it("keeps proportions when asked while resizing from a corner", () => {
  const s = scene(rectangle(100, 100, 100, 50, { id: "a" }));
  const size = (handle: string, point: readonly [number, number]) => {
    const { x, y, width, height } = get(
      resizeFromHandle(s, "a", handle, point, { ratio: true }),
      "a",
    );
    return [x, y, width, height].map(Math.round);
  };
  expect(size("se", [300, 110])).toEqual([100, 100, 200, 100]);
  expect(size("nw", [0, 140])).toEqual([0, 50, 200, 100]);
  const flat = scene(
    line(
      0,
      0,
      [
        [0, 0],
        [10, 0],
      ],
      { id: "l" },
    ),
  );
  expect(get(resizeFromHandle(flat, "l", "se", [20, 5], { ratio: true }), "l").height).toBe(5);
});

it("snaps a moving box to the nearest edges and middles in view", () => {
  const s = setLabel(
    scene(rectangle(0, 0, 100, 100, { id: "a" }), rectangle(5000, 0, 10, 10, { id: "far" })),
    "a",
    "x",
  );
  expect(snapGuides(s, [])).toHaveLength(12);
  const guides = snapGuides(s, ["me"], { x: -10, y: -10, width: 500, height: 500 });
  expect(guides).toHaveLength(6);
  for (const within of [
    { x: 200, y: 0, width: 10, height: 10 },
    { x: -200, y: 0, width: 10, height: 10 },
    { x: 0, y: 200, width: 10, height: 10 },
    { x: 0, y: -200, width: 10, height: 10 },
  ])
    expect(snapGuides(s, [], within)).toEqual([]);
  const near = snapBox({ x: 103, y: 197, width: 30, height: 30 }, guides, 6);
  expect(near).toMatchObject({ dx: -3, dy: 0 });
  expect(near.lines).toEqual([{ axis: "x", at: 100, from: 0, to: 227 }]);
  expect(snapBox({ x: 200, y: 2, width: 30, height: 30 }, guides, 6).lines).toEqual([
    { axis: "y", at: 0, from: 0, to: 230 },
  ]);
  const line = (at: number) => ({ axis: "x" as const, at, from: 0, to: 1 });
  expect(snapBox({ x: 0, y: 0, width: 0, height: 0 }, [line(1), line(3)], 6).dx).toBe(1);
  expect(snapBox({ x: 900, y: 900, width: 1, height: 1 }, guides, 6)).toEqual({
    dx: 0,
    dy: 0,
    lines: [],
  });
});

const picture = "data:image/png;base64,iVBORw0KGgo=";
it("draws only raster pictures held in the file and marks the place of any other", () => {
  const image = imageReference(0, 0, 40, 30, "f");
  const draw = (dataURL: unknown) =>
    sceneToSvg({ ...scene(image), files: { f: { dataURL, mimeType: "image/png" } } });
  expect(draw(picture)).toContain(`<image href="${picture}" width="40" height="30"`);
  for (const bad of [
    "https://evil.example/x.png",
    "data:image/svg+xml;base64,PHN2Zz4=",
    'data:image/png;base64,AA"/><script>',
    "data:image/png;base64,",
    7,
  ]) {
    expect(draw(bad)).not.toContain("<image");
    expect(draw(bad)).toContain('stroke-dasharray="6 5"');
  }
  const files = { f: { dataURL: picture }, n: null };
  expect(imageSource(files, image)).toBe(picture);
  expect(imageSource(files, image)).toBe(picture);
  for (const fileId of ["n", "missing", "toString", null])
    expect(imageSource(files, { type: "image", fileId })).toBeNull();
  expect(imageSource(files, { type: "text", fileId: "f" })).toBeNull();
});

it("drops a deleted image's picture unless another image shows it", () => {
  const s = {
    ...scene(
      imageReference(0, 0, 1, 1, "one"),
      imageReference(0, 0, 1, 1, "two"),
      imageReference(0, 0, 1, 1, "two"),
      createElement("image", 0, 0),
    ),
    files: { one: { dataURL: picture }, two: { dataURL: picture }, unnamed: { vendor: true } },
  };
  const [a, b] = s.elements.map((e) => e.id);
  expect(deleteElements(s, [b as string]).files).toBe(s.files);
  const next = deleteElements(s, [a as string]);
  expect(Object.keys(next.files)).toEqual(["two", "unnamed"]);
  expect(deleteElements(next, [b as string]).files).toBe(next.files);
});

it("draws sketched, hatched, rounded and curved shapes the same way every time", () => {
  const svg = (e: SceneElement, halo?: string) => {
    const drawn = elementToSvg(e, halo);
    expect(elementToSvg(e, halo)).toBe(drawn);
    expect(drawn).not.toMatch(/NaN|Infinity/);
    return drawn;
  };
  const rough = { roughness: 1, seed: 42 };
  expect(svg(rectangle(0, 0, 100, 60, rough))).toContain("<path");
  expect(svg(rectangle(0, 0, 100, 60, { ...rough, seed: "x" }))).toContain("C");
  expect(svg(ellipse(0, 0, 100, 60, rough))).toContain("Z");
  expect(svg(diamond(0, 0, 100, 60, { ...rough, roughness: 99 }))).toContain("<path");
  expect(
    svg(
      line(
        0,
        0,
        [
          [0, 0],
          [50, 0],
        ],
        rough,
      ),
    ),
  ).toContain("<path");
  const paint = { backgroundColor: "gold", seed: 3 };
  const hatched = svg(rectangle(0, 0, 100, 60, { ...paint, fillStyle: "hachure" }));
  expect(hatched).toContain('stroke="gold"');
  expect(hatched).toContain('fill="none"/></g>');
  expect(svg(ellipse(0, 0, 80, 80, { ...paint, fillStyle: "cross-hatch" })).length).toBeGreaterThan(
    svg(ellipse(0, 0, 80, 80, { ...paint, fillStyle: "zigzag" })).length,
  );
  expect(svg(rectangle(0, 0, 50, 50, { fillStyle: "hachure" }))).not.toContain("<path");
  const { fillStyle: _, ...plain } = rectangle(0, 0, 50, 50, paint);
  expect(svg(plain as SceneElement)).not.toContain("<path");
  // A huge imported shape is still drawn with a bounded number of lines.
  const huge = svg(rectangle(0, 0, 9e6, 9e6, { ...paint, fillStyle: "hachure" }));
  expect(huge.match(/M/g)?.length).toBeLessThan(400);
  const radius = (roundness: unknown) =>
    / rx="([\d.]+)"/.exec(svg(rectangle(0, 0, 400, 400, { roundness })))?.[1];
  expect(radius({ type: 3 })).toBe("32");
  expect(radius({ type: 3, value: 12 })).toBe("12");
  expect(radius({ type: 3, value: -1 })).toBe("32");
  expect(radius({ type: 2 })).toBe("100");
  expect(radius("odd")).toBeUndefined();
  expect(svg(rectangle(0, 0, 100, 100, { ...rough, roundness: { type: 3 } }))).toContain("Z");
  const bend = [
    [0, 0],
    [50, 50],
    [100, 0],
  ] as const;
  const round = { roundness: { type: 2 } };
  expect(svg(line(0, 0, [...bend], round))).toContain('<path d="M0,0C');
  expect(svg(arrow(0, 0, [...bend], { ...round, elbowed: true }))).toContain("<polyline");
  // Even strokes made here before pressure was kept stay as they were.
  expect(svg(freedraw(0, 0, [...bend]))).toContain("<polyline");
});

it("draws every arrowhead, monospace text and a clear gap behind an arrow's label", () => {
  const run = [
    [0, 0],
    [50, 0],
  ] as const;
  const head = (startArrowhead: unknown, endArrowhead: unknown) =>
    elementToSvg(arrow(0, 0, [...run], { startArrowhead, endArrowhead, strokeStyle: "dashed" }));
  expect(head("dot", null)).toContain("<circle");
  expect(head("circle", null)).toContain("<circle");
  expect(head(null, "triangle")).toContain("<polygon");
  const { endArrowhead: _, ...older } = arrow(0, 0, [...run], { startArrowhead: "bar" });
  expect(elementToSvg(older as SceneElement).match(/<polyline/g)).toHaveLength(3);
  expect(elementToSvg(text(0, 0, "x", { fontFamily: 3 }))).toContain("monospace");
  const label = text(0, 0, "x");
  expect(elementToSvg(label, "white")).toContain('paint-order="stroke"');
  expect(elementToSvg(label, "url(x)")).not.toContain("paint-order");
  expect(elementToSvg({ ...label, isDeleted: true })).toBe("");
  expect(() => elementToSvg({ ...label, x: Number.NaN })).toThrow();
  const s = setLabel(scene(arrow(0, 0, [...run], { id: "arrow" })), "arrow", "yes");
  s.appState.viewBackgroundColor = "white";
  expect(sceneToSvg(s, { background: true })).toContain('paint-order="stroke"');
  expect(sceneToSvg(s)).not.toContain("paint-order");
  expect(() => validateScene(s)).not.toThrow();
});

it("arranges many shapes in one step, so an arrow between two of them is drawn again once", () => {
  // Each shape used to rebuild the whole board, which took seconds with hundreds chosen.
  let s = scene(
    rectangle(0, 0, 100, 100, { id: "a" }),
    rectangle(300, 50, 100, 100, { id: "b" }),
    rectangle(600, 80, 100, 100, { id: "c" }),
    arrow(
      0,
      0,
      [
        [0, 0],
        [1, 1],
      ],
      { id: "arrow" },
    ),
  );
  s = attachArrow(attachArrow(s, "arrow", "startBinding", "b"), "arrow", "endBinding", "c");
  const version = get(s, "arrow").version;
  const ids = ["a", "b", "c"];
  const aligned = alignElements(s, ids, "top");
  expect(get(aligned, "arrow").version).toBe(version + 1);
  expect(alignElements(aligned, ids, "top")).toBe(aligned);
  expect(distributeElements(aligned, ids, "x")).toBe(aligned);
});

it("writes the place an elbow arrow holds even when its path is already right", () => {
  // Excalidraw lets go of an elbow arrow whose binding has no fixedPoint. One between two shapes in
  // line needed no new path, so it was written without.
  const path = arrow(0, 0, [[0, 0] as const, [1, 1] as const], { id: "arrow" });
  let s = scene(
    rectangle(0, 0, 100, 60, { id: "a" }),
    rectangle(300, 0, 100, 60, { id: "b" }),
    path,
  );
  s = attachArrow(attachArrow(s, "arrow", "startBinding", "a"), "arrow", "endBinding", "b");
  s = shapeArrow(followArrows(s, ["arrow"]), ["arrow"], "elbow");
  expect(get(s, "arrow")).toMatchObject({
    elbowed: true,
    startIsSpecial: null,
    endIsSpecial: null,
    startBinding: { elementId: "a", fixedPoint: [1, 0.5001] },
    endBinding: { elementId: "b", fixedPoint: [0, 0.5001] },
  });
  expect(followArrows(s, ["arrow"])).toBe(s);
  // Straight arrows say so too, as Excalidraw's own do.
  expect(path.elbowed).toBe(false);
});

it("keeps an arrow from outside a section on the section's edge", () => {
  const s = scene(
    createElement("frame", 200, 0, 100, 100, { id: "frame" }),
    rectangle(0, 0, 100, 100, { id: "a" }),
    arrow(105, 50, [[0, 0] as const, [90, 0] as const], {
      id: "arrow",
      startBinding: { elementId: "a", focus: 0, gap: 5 },
      endBinding: { elementId: "frame", focus: 0, gap: 5 },
    }),
  );
  const moved = moveElements(s, ["frame"], 200, 0);
  expect(absolutePoints(get(moved, "arrow")).at(-1)?.[0]).toBeCloseTo(395);
  // And one that starts at the section.
  const back = scene(
    createElement("frame", 200, 0, 100, 100, { id: "frame" }),
    arrow(195, 50, [[0, 0] as const, [-90, 0] as const], {
      id: "arrow",
      startBinding: { elementId: "frame", focus: 0, gap: 5 },
    }),
  );
  const gone = moveElements(back, ["frame"], 200, 0);
  expect(absolutePoints(get(gone, "arrow"))[0]?.[0]).toBeCloseTo(395);
});
it("leaves an arrow's end on the section that its other end is in", () => {
  // It used to jump to the middle of the section when the shape inside was moved.
  const inside = (elbow: boolean) => {
    const s = scene(
      createElement("frame", 0, 0, 1000, 600, { id: "frame" }),
      rectangle(100, 0, 100, 100, { id: "a" }),
      arrow(205, 50, [[0, 0] as const, [785, 0] as const], {
        id: "arrow",
        startBinding: { elementId: "a", focus: 0, gap: 5 },
        endBinding: { elementId: "frame", focus: 0, gap: 10 },
      }),
    );
    return elbow ? shapeArrow(s, ["arrow"], "elbow") : s;
  };
  for (const elbow of [false, true])
    expect(absolutePoints(get(moveElements(inside(elbow), ["a"], 0, 5), "arrow")).at(-1)).toEqual([
      990, 50,
    ]);
});
it("knows by the shapes, not the old arrow, whether it is inside the section", () => {
  const dragged = scene(
    createElement("frame", 0, 0, 1000, 600, { id: "frame" }),
    rectangle(1200, 0, 100, 100, { id: "a" }),
    arrow(1195, 50, [[0, 0] as const, [-190, 0] as const], {
      id: "arrow",
      startBinding: { elementId: "a", focus: 0, gap: 5 },
      endBinding: { elementId: "frame", focus: 0, gap: 5 },
    }),
  );
  const into = moveElements(dragged, ["a"], -900, 0);
  expect(absolutePoints(get(into, "arrow")).at(-1)).toEqual([1005, 50]);
  // A section that takes its shape along, far enough to leave the old arrow behind.
  const carried = scene(
    createElement("frame", 0, 0, 1000, 600, { id: "frame" }),
    rectangle(100, 0, 100, 100, { id: "a", frameId: "frame" }),
    arrow(205, 50, [[0, 0] as const, [785, 0] as const], {
      id: "arrow",
      startBinding: { elementId: "a", focus: 0, gap: 5 },
      endBinding: { elementId: "frame", focus: 0, gap: 10 },
    }),
  );
  // A loose end is where the arrow has it.
  const loose = scene(
    createElement("frame", 0, 0, 1000, 600, { id: "frame" }),
    arrow(205, 50, [[0, 0] as const, [785, 0] as const], {
      id: "arrow",
      endBinding: { elementId: "frame", focus: 0, gap: 10 },
    }),
  );
  const nudged = moveElements(loose, ["frame"], 5, 0);
  expect(absolutePoints(get(nudged, "arrow")).at(-1)).toEqual([990, 50]);
  const along = moveElements(carried, ["frame", "a"], 400, 0);
  expect(absolutePoints(get(along, "arrow")).at(-1)).toEqual([990, 50]);
});
it("keeps an arrow that Excalidraw attached to a web page or a section on it", () => {
  // The arrow used to stay behind, so the file showed it hanging in the air.
  const page = createElement("embeddable", 200, 0, 100, 100, { id: "page" });
  let s = scene(
    rectangle(0, 0, 100, 100, { id: "a" }),
    page,
    arrow(105, 50, [[0, 0] as const, [90, 0] as const], {
      id: "arrow",
      startBinding: { elementId: "a", focus: 0, gap: 5 },
      endBinding: { elementId: "page", focus: 0, gap: 5 },
    }),
  );
  s = moveElements(s, ["page"], 200, 0);
  expect(absolutePoints(get(s, "arrow")).at(-1)?.[0]).toBeCloseTo(395);
});

it.each([false, true])("moves each end between overlapping sections, reversed %s", (reverse) => {
  const f = createElement("frame", 0, 0, 1000, 600, { id: "f" });
  const g = createElement("frame", 300, 100, 600, 300, { id: "g" });
  const joined = scene(
    f,
    g,
    arrow(reverse ? 5 : 295, 250, [[0, 0] as const, [reverse ? 290 : -290, 0] as const], {
      id: "arrow",
      startBinding: { elementId: reverse ? "f" : "g", focus: 0, gap: 5 },
      endBinding: { elementId: reverse ? "g" : "f", focus: 0, gap: 5 },
    }),
  );
  const ends = (s: Scene) => {
    const points = absolutePoints(get(s, "arrow"));
    return reverse ? points.reverse() : points;
  };
  const inner = moveElements(joined, ["g"], 50, 0);
  expect(ends(inner)[0]?.[0]).toBeCloseTo(345);
  expect(ends(inner)[1]).toEqual([5, 250]);
  const outer = moveElements(inner, ["f"], 20, 10);
  expect(ends(outer)[1]).toEqual([25, 260]);
  const both = moveElements(joined, ["f", "g"], -2000, 700);
  expect(ends(both)[0]?.[0]).toBeCloseTo(-1705);
  expect(ends(both)[1]).toEqual([-1995, 950]);
  const redrawn = followArrows(updateElements(joined, ["g"], { x: 350 }), ["g"]);
  expect(ends(redrawn)[0]?.[0]).toBeCloseTo(345);
  expect(ends(redrawn)[1]).toEqual([5, 250]);
});

it.each([false, true])("carries a section end beyond its old position, elbow %s", (elbow) => {
  const section = createElement("frame", 0, 0, 1000, 600, { id: "f" });
  const member = rectangle(100, 0, 100, 100, { id: "a", frameId: "f" });
  const drawing = scene(
    section,
    member,
    arrow(205, 50, [[0, 0] as const, [785, 0] as const], {
      id: "arrow",
      startBinding: { elementId: "a", focus: 0, gap: 5 },
      endBinding: { elementId: "f", focus: 0, gap: 10 },
    }),
  );
  const start = elbow ? shapeArrow(drawing, ["arrow"], "elbow") : drawing;
  const moved = moveElements(start, ["f"], 2000, -700);
  const points = absolutePoints(get(moved, "arrow"));
  expect(points[0]?.[0]).toBeCloseTo(2205);
  expect(points.at(-1)).toEqual([2990, -650]);
  expect(absolutePoints(get(moveElements(moved, ["f"], -2000, 700), "arrow")).at(-1)).toEqual([
    990, 50,
  ]);
  // If selected as well, the arrow itself already moved.
  expect(absolutePoints(get(moveElements(start, ["f", "arrow"], 2000, 0), "arrow")).at(-1)).toEqual(
    [2990, 50],
  );
});

it("preserves the two facing edges even when both lie in the overlap", () => {
  const joined = scene(
    createElement("frame", 0, 0, 600, 300, { id: "f" }),
    createElement("frame", 200, 0, 600, 300, { id: "g" }),
    arrow(595, 120, [[0, 0] as const, [-390, 0] as const], {
      id: "arrow",
      startBinding: { elementId: "f", focus: 0, gap: 5 },
      endBinding: { elementId: "g", focus: 0, gap: 5 },
    }),
  );
  const inner = moveElements(joined, ["g"], 50, 5);
  expect(absolutePoints(get(inner, "arrow"))).toEqual([
    [595, 120],
    [255, 125],
  ]);
  const outer = moveElements(inner, ["f"], -20, -10);
  expect(absolutePoints(get(outer, "arrow"))).toEqual([
    [575, 110],
    [255, 125],
  ]);
});

it("keeps each endpoint with its section across a narrow overlap", () => {
  const drawing = scene(
    createElement("frame", 0, 0, 600, 300, { id: "f" }),
    createElement("frame", 400, 0, 600, 300, { id: "g" }),
    arrow(595, 120, [[0, 0] as const, [-190, 0] as const], {
      id: "arrow",
      frameId: "g",
      startBinding: { elementId: "f", focus: 0, gap: 5 },
      endBinding: { elementId: "g", focus: 0, gap: 5 },
    }),
  );
  const moved = shiftElements(
    drawing,
    new Map<string, Point>([
      ["f", [-10, 30]],
      ["g", [15, -30]],
    ]),
  );
  expect(absolutePoints(get(moved, "arrow"))).toEqual([
    [585, 150],
    [420, 90],
  ]);
  // Once clear of one another, use the same clipped edges as an ordinary redraw.
  // The intersection search returns sub-pixel coordinates, so compare the full result.
  const apart = moveElements(drawing, ["g"], 400, 0);
  const right = followArrows(updateElements(drawing, ["g"], { x: 800 }), ["g"]);
  expect(absolutePoints(get(apart, "arrow"))).toEqual(absolutePoints(get(right, "arrow")));
  const below = moveElements(drawing, ["g"], -400, 400);
  const down = followArrows(updateElements(drawing, ["g"], { x: 0, y: 400 }), ["g"]);
  expect(absolutePoints(get(below, "arrow"))).toEqual(absolutePoints(get(down, "arrow")));
});

it.each([
  null,
  "f",
  "g",
])("carries an arrow with a selection of overlapping sections and membership %s", (frameId) => {
  const drawing = scene(
    createElement("frame", 0, 0, 600, 300, { id: "f" }),
    createElement("frame", 200, 0, 600, 300, { id: "g" }),
    arrow(595, 120, [[0, 0] as const, [-390, 0] as const], {
      id: "arrow",
      frameId,
      startBinding: { elementId: "f", focus: 0, gap: 5 },
      endBinding: { elementId: "g", focus: 0, gap: 5 },
    }),
  );
  for (const moving of [
    ["f"],
    ["g"],
    ["f", "g"],
    ["f", "arrow"],
    ["g", "arrow"],
    ["f", "g", "arrow"],
  ]) {
    const moved = moveElements(drawing, moving, 30, 20);
    expect(absolutePoints(get(moved, "arrow"))).toEqual([
      moving.includes("f") ? [625, 140] : [595, 120],
      moving.includes("g") ? [235, 140] : [205, 120],
    ]);
    const back = moveElements(moved, moving, -30, -20);
    expect(absolutePoints(get(back, "arrow"))).toEqual([
      [595, 120],
      [205, 120],
    ]);
  }
});
