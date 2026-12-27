// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { crc32, deflateSync } from "node:zlib";
import { SCENE_HIGHLIGHTS, SCENE_PALETTE } from "@jeswr/excalidraw-scene";
import { expect, it } from "vitest";
import { drawn, redone, startHistory, undone } from "../src/apps/notes/lib/drawing/history";
import {
  DRAWING_BYTES,
  isDrawing,
  strokesIn,
  withStrokes,
} from "../src/apps/notes/lib/drawing/png";
import {
  DRAWING_LIMITS,
  type Drawing,
  drawingText,
  fitPaper,
  inkArea,
  inkOf,
  isFull,
  paperOf,
  parseDrawing,
  rub,
  type Stroke,
} from "../src/apps/notes/lib/drawing/strokes";

const ink = SCENE_PALETTE[0].hex;
const line = (y: number, more: Partial<Stroke> = {}): Stroke => ({
  tool: "pen",
  colour: ink,
  width: 1.5,
  points: [
    [10, y],
    [110, y],
  ],
  ...more,
});
const drawing = (...strokes: Stroke[]): Drawing => ({ width: 300, height: 400, strokes });
const stored = (more: object = {}, stroke: object = {}) =>
  JSON.stringify({
    v: 1,
    w: 300,
    h: 400,
    s: [{ t: "pen", c: ink, w: 1, p: [1, 2, 3, 4], ...stroke }],
    ...more,
  });
const chunk = (type: string, data: Uint8Array) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
  size.writeUInt32BE(data.length);
  sum.writeUInt32BE(crc32(body));
  return Buffer.concat([size, body, sum]);
};
const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const head = chunk("IHDR", Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0]));
const rest = [chunk("IDAT", deflateSync(Buffer.from([0, 0]))), chunk("IEND", Buffer.alloc(0))];
const file = (...parts: Uint8Array[]) =>
  new Blob([signature, head, ...parts, ...rest] as BlobPart[], { type: "image/png" });
const says = (text: string) => chunk("tEXt", Buffer.from(`Solid Suite drawing\0${text}`));

it("keeps a drawing in its own picture and finds the same strokes there", async () => {
  const given = drawing(
    line(20),
    line(40, { tool: "marker", colour: SCENE_HIGHLIGHTS[0].hex, width: 5 }),
    line(60, { pressures: [0.25, 0.9] }),
  );
  const picture = await withStrokes(file(), given);
  expect(picture.type).toBe("image/png");
  expect(await strokesIn(picture)).toEqual(given);
  expect(await isDrawing(picture)).toBe(true);
  // Every chunk is still whole, so any program can read the picture.
  const bytes = Buffer.from(await picture.arrayBuffer());
  const names: string[] = [];
  for (let at = 8; at < bytes.length; ) {
    const end = at + 8 + bytes.readUInt32BE(at);
    names.push(bytes.toString("latin1", at + 4, at + 8));
    expect(bytes.readUInt32BE(end)).toBe(crc32(bytes.subarray(at + 4, end)));
    at = end + 4;
  }
  expect(names).toEqual(["IHDR", "tEXt", "IDAT", "IEND"]);
  await expect(withStrokes(new Blob(["no picture"]), given)).rejects.toThrow("Not a PNG");
  await expect(withStrokes(new Blob([new Uint8Array(50)]), given)).rejects.toThrow("Not a PNG");
  await expect(withStrokes(file(new Uint8Array(DRAWING_BYTES)), given)).rejects.toThrow(
    "Drawing too large",
  );
});

it("reads only the header and stroke data, leaving the pixels in the blob", async () => {
  const drawingData = drawing(line(32));
  const protect = (image: Blob) =>
    Object.defineProperty(image, "arrayBuffer", {
      value: () => {
        throw new Error("Read every pixel");
      },
    });
  const original = protect(file());
  expect(await isDrawing(original)).toBe(false);
  const written = protect(await withStrokes(original, drawingData));
  expect(await isDrawing(written)).toBe(true);
  expect(await strokesIn(written)).toEqual(drawingData);
});

it("takes any other file for a plain picture", async () => {
  const none = async (blob: Blob) => expect(await strokesIn(blob)).toBeUndefined();
  await none(file());
  await none(file(chunk("tEXt", Buffer.from("Comment\0hello"))));
  await none(file(says("{")));
  await none(new Blob([await file(says(stored())).arrayBuffer()], { type: "image/jpeg" }));
  await none(new Blob(["short"], { type: "image/png" }));
  await none(new Blob(["not a picture, however long it may well be"], { type: "image/png" }));

  await none({ type: "image/png", size: DRAWING_BYTES + 1 } as Blob);
  expect(await isDrawing(file())).toBe(false);
  expect(await isDrawing(new Blob([], { type: "image/webp" }))).toBe(false);
  // Damaged: a length past the end of the file, and bytes that changed on the way.
  const bytes = new Uint8Array(await file(says(stored())).arrayBuffer());
  const changed = (at: number, value: number) => {
    const copy = bytes.slice();
    copy[at] = value;
    return new Blob([copy], { type: "image/png" });
  };
  expect(await strokesIn(new Blob([bytes], { type: "image/png" }))).toBeDefined();
  // A cut-off upload might end in the length field itself, or just after the strokes.
  for (const at of [33, 34, 35, 36, 37, bytes.length - 1])
    await none(new Blob([bytes.slice(0, at)], { type: "image/png" }));
  await none(changed(12, 0x41));
  await none(changed(29, 0));
  await none(changed(33, 0xff));
  await none(changed(70, 0x20));
  await none(file(says(" ".repeat(2 * 1024 * 1024 + 1))));
  expect(await isDrawing(changed(0, 0))).toBe(false);
  expect(await isDrawing(new Blob([bytes.slice(0, 63)], { type: "image/png" }))).toBe(false);
});

it("refuses strokes that Notes could not have written", () => {
  expect(parseDrawing(stored())?.strokes).toHaveLength(1);
  const many = (count: number, of: unknown) => Array.from({ length: count }, () => of);
  for (const text of [
    "null",
    "[]",
    "no json",
    stored({ v: 2 }),
    stored({ w: 0 }),
    stored({ h: DRAWING_LIMITS.side + 1 }),
    stored({ s: [] }),
    stored({ s: "not strokes" }),
    stored({ s: many(DRAWING_LIMITS.strokes + 1, { t: "pen", c: ink, w: 1, p: [1, 2] }) }),
    stored({ more: 1 }),
    stored({}, { t: "eraser" }),
    stored({}, { c: "url(https://evil.example/)" }),
    stored({}, { c: "red" }),
    stored({}, { w: 1000 }),
    stored({}, { w: null }),
    stored({}, { p: [] }),
    stored({}, { p: null }),
    stored({}, { p: "12" }),
    stored({}, { p: [1, 2, 3] }),
    stored({}, { p: [1, 2.5] }),
    stored({}, { p: [1, -2] }),
    stored({}, { p: [1, DRAWING_LIMITS.side * 10 + 1] }),
    stored({}, { p: ["1", "2"] }),
    stored({}, { p: many(DRAWING_LIMITS.strokePoints * 2 + 2, 1) }),
    stored({}, { f: [1] }),
    stored({}, { f: [1, 101] }),
    stored({}, { f: ["100", 0] }),
    stored({}, { f: null }),
    stored({}, { f: many(DRAWING_LIMITS.strokePoints + 1, 1) }),
    stored({}, { id: "x" }),
    `${stored()}${" ".repeat(2 * 1024 * 1024)}`,
  ])
    expect(parseDrawing(text), text.slice(0, 100)).toBeUndefined();
  const full = { t: "pen", c: ink, w: 1, p: many(DRAWING_LIMITS.strokePoints * 2, 1) };
  expect(parseDrawing(stored({ s: many(12, full) }))).toBeDefined();
  expect(parseDrawing(stored({ s: many(13, full) }))).toBeUndefined();
});

it("writes nothing its own reader refuses, wherever the hand went", () => {
  const wild = drawing(
    line(5, {
      points: [
        [-20, 99999],
        [0.123, 7.77],
      ],
    }),
  );
  expect(parseDrawing(drawingText({ ...wild, width: 300.4 }))).toMatchObject({
    width: 301,
    strokes: [
      {
        points: [
          [0, 4096],
          [0.1, 7.8],
        ],
      },
    ],
  });
});

it("says when a drawing can take no more", () => {
  expect(isFull([line(1)])).toBe(false);
  expect(isFull(Array.from({ length: DRAWING_LIMITS.strokes }, () => line(1)))).toBe(true);
  const long = line(1, {
    points: Array.from({ length: DRAWING_LIMITS.strokePoints }, () => [1, 1] as const),
  });
  expect(isFull(Array.from({ length: 11 }, () => long))).toBe(false);
  expect(isFull(Array.from({ length: 12 }, () => long))).toBe(true);
});

it("rubs out the strokes the eraser crosses, however fast it goes", () => {
  const [a, b, c] = [line(20), line(60), line(200)];
  const all = [a, b, c];
  expect(rub(all, [50, 21], [50, 21], 4)).toEqual([b, c]);
  expect(rub(all, [50, 0], [50, 100], 4)).toEqual([c]);
  // Touching nothing gives back the same strokes, so it is no step to undo.
  expect(rub(all, [50, 120], [50, 130], 4)).toBe(all);
});

it("catches dots between eraser events, the edge of a broad marker and only actual crossings", () => {
  const dot = line(20, { width: 0.1, points: [[10, 1.5]] });
  const thick = line(90, { tool: "marker", width: 9 });
  const beyond = line(40, {
    points: [
      [200, 40],
      [240, 40],
    ],
  });
  // One quick sweep: none of the end points of either line is near the crossing.
  expect(rub([line(40), beyond], [80, 0], [80, 80], 1)).toEqual([beyond]);
  expect(rub([dot], [10, 0], [10, 100], 1)).toEqual([]);
  // A marker uses a radius of about three times its width.
  expect(rub([thick], [40, 64], [40, 64], 1)).toEqual([]);
  expect(rub([thick], [40, 60], [40, 60], 1)).toEqual([thick]);
  expect(rub([line(40)], [0, 40], [120, 40], 1)).toEqual([]);
});

it("steps back and forward, and drawing again forgets what was undone", () => {
  const start = startHistory([]);
  expect(undone(start)).toBe(start);
  expect(redone(start)).toBe(start);
  const two = drawn(drawn(start, [line(1)]), [line(1), line(2)]);
  const back = undone(two);
  expect(back.now).toEqual([line(1)]);
  expect(redone(back).now).toBe(two.now);
  expect(undone(back).now).toBe(start.now);
  expect(drawn(back, []).future).toEqual([]);
});

it("shows the ink with room around it, and never as a sliver", () => {
  expect(inkArea([line(20)])).toMatchObject({ width: 320, height: 200, x: -100, y: -80 });
  const tall = inkArea([line(20), line(900)]);
  expect(tall.height).toBeGreaterThan(880);
  expect(tall.y).toBeLessThan(20);
});

it("fits paper to a smaller screen, and paper to its strokes", () => {
  expect(fitPaper({ width: 1000, height: 500 }, { width: 500, height: 500 })).toBe(0.5);
  expect(fitPaper({ width: 100, height: 50 }, { width: 500, height: 500 })).toBe(1);
  expect(paperOf(drawing(line(900)))).toEqual({ width: 300, height: 900 });
});

it("draws a marker evenly, a mouse by its speed and a pen by its pressure", () => {
  expect(inkOf(line(1))).toMatchObject({ simulatePressure: true, pressures: [] });
  expect(inkOf(line(1, { tool: "marker" }))).toMatchObject({ simulatePressure: false });
  expect(inkOf(line(1, { pressures: [0.2, 0.4] }))).toMatchObject({
    simulatePressure: false,
    pressures: [0.2, 0.4],
  });
});
