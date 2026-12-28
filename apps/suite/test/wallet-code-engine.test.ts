// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { type CodeKind, formatCode } from "@/apps/wallet/lib/card-code";
import type { Drawing } from "@/apps/wallet/lib/code-engine";
import { photograph, serveZxing } from "./wallet-zxing";

let engine: typeof import("@/apps/wallet/lib/code-engine");
let served: ReturnType<typeof serveZxing>;
beforeEach(async () => {
  vi.unstubAllGlobals();
  vi.resetModules();
  served = serveZxing();
  engine = await import("@/apps/wallet/lib/code-engine");
});

const SAMPLES: [CodeKind, string][] = [
  ["qr", "https://tickets.example/t/AB34?seat=12:A"],
  ["qr", "Zoë Wilder ☃"],
  ["aztec", "Zoë Wilder"],
  ["qr", "line one\nline two"],
  ["aztec", "M1WILDER/ALICE        EEX4Q8R LHRLISEX 0204 330Y012A0042 100"],
  ["pdf417", "M1WILDER/ALICE        EEX4Q8R LHRLISEX 0204 330Y012A0042 100"],
  ["data-matrix", "AB34"],
  ["code128", "GYM 108"],
  ["code128", "6330055501928841"],
  ["ean", "2633005550195"],
  ["ean", "0036000291452"],
  ["ean", "96385074"],
  ["code39", "AB-34"],
  ["itf", "12345678"],
  ["codabar", "A40156B"],
];
it.each(SAMPLES)("a drawn %s code reads back as exactly %j", async (kind, content) => {
  const drawing = await engine.drawCode({ kind, content });
  expect(drawing.shape).toBe(
    ["qr", "aztec", "pdf417", "data-matrix"].includes(kind) ? "matrix" : "bars",
  );
  for (const thorough of [true, false])
    expect(await engine.readCode(photograph(drawing), thorough)).toEqual({
      state: "found",
      code: formatCode({ kind, content }),
    });
});
it("fetches each module once, from the suite itself, and only when it is needed", async () => {
  const [first] = await Promise.all([
    engine.drawCode({ kind: "qr", content: "A" }),
    engine.drawCode({ kind: "qr", content: "B" }),
  ]);
  expect(served.mock.calls.map(([url]) => String(url))).toEqual([
    expect.stringMatching(/zxing_writer\.wasm$/),
  ]);
  await engine.readCode(photograph(first), true);
  expect(served).toHaveBeenCalledTimes(2);
  for (const [url] of served.mock.calls) expect(String(url)).not.toMatch(/^https?:.*jsdelivr/);
});
it("says what is wrong instead of drawing something else", async () => {
  expect(await engine.drawCode({ kind: "ean", content: "12" })).toMatchObject({
    shape: "none",
    problem: expect.stringContaining("8, 12 or 13"),
  });
  expect(served).not.toHaveBeenCalled();
  expect(await engine.drawCode({ kind: "qr", content: "x".repeat(4000) })).toEqual({
    shape: "none",
    problem: "This is too long or has signs that don't fit in the kind “QR code”.",
  });
});
it("tries again after a module couldn't be fetched", async () => {
  served.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline"));
  await expect(engine.drawCode({ kind: "qr", content: "A" })).rejects.toThrow();
  served.mockClear();
  const drawing = await engine.drawCode({ kind: "qr", content: "A" });
  expect(drawing.shape).toBe("matrix");
  served.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline"));
  await expect(engine.readCode(photograph(drawing), true)).rejects.toThrow();
  expect(await engine.readCode(photograph(drawing), true)).toMatchObject({ state: "found" });
});
it("finds nothing in a picture without a code", async () => {
  const data = new Uint8ClampedArray(200 * 200 * 4).fill(255);
  expect(
    await engine.readCode({ data, width: 200, height: 200, colorSpace: "srgb" } as ImageData, true),
  ).toEqual({ state: "none" });
});
it("takes the largest code when a picture has several", async () => {
  const small = photograph(await engine.drawCode({ kind: "qr", content: "small" }), 3);
  const large = photograph(await engine.drawCode({ kind: "qr", content: "large" }), 8);
  const width = small.width + large.width;
  const data = new Uint8ClampedArray(width * large.height * 4).fill(255);
  for (const [image, left] of [
    [small, 0],
    [large, small.width],
  ] as const)
    for (let y = 0; y < image.height; y++)
      data.set(
        image.data.subarray(y * image.width * 4, (y + 1) * image.width * 4),
        (y * width + left) * 4,
      );
  expect(
    await engine.readCode({ data, width, height: large.height } as unknown as ImageData, true),
  ).toEqual({ state: "found", code: "qrCode:large" });
});
// Some railway tickets hold compressed bytes. Kept as text they would come out as another code.
it("refuses a code that holds data instead of text", async () => {
  const { writeBarcode } = await import("zxing-wasm/writer");
  await engine.drawCode({ kind: "qr", content: "loads the module" });
  const { symbol } = await writeBarcode(
    new Uint8Array([0x78, 0x9c, 0x01, 0xff, 0x00, 0xe9, 0x81, 0x03]),
    { format: "AztecCode", scale: 1 },
  );
  let path = "";
  for (let y = 0; y < symbol.height; y++)
    for (let x = 0; x < symbol.width; x++)
      if (!symbol.data[y * symbol.width + x]) path += `M${x + 4} ${y + 4}h1v1h-1z`;
  const picture = photograph({
    shape: "matrix",
    path,
    width: symbol.width + 8,
    height: symbol.height + 8,
  });
  expect(await engine.readCode(picture, true)).toEqual({ state: "inexact" });
});

// Its bars are a shorter form of the number, which drawing the number would not give back.
it("sees a UPC-E barcode, and says it can't be copied", async () => {
  const { writeBarcode } = await import("zxing-wasm/writer");
  await engine.drawCode({ kind: "qr", content: "loads the module" });
  const { symbol, error } = await writeBarcode("04252614", { format: "UPCE", scale: 1 });
  expect(error).toBe("");
  const bars = [...symbol.data.subarray(0, symbol.width)].flatMap((dot, x) =>
    dot ? [] : [{ x: x + 11, width: 1 }],
  );
  const drawing = { shape: "bars" as const, bars: { bars, width: symbol.width + 22 } };
  expect(await engine.readCode(photograph(drawing as unknown as Drawing), true)).toEqual({
    state: "inexact",
  });
});

// The pod's documents lose these separators without a word, and the code with them.
it("refuses a code with separators that would be lost on the way to the pod", async () => {
  const { writeBarcode } = await import("zxing-wasm/writer");
  await engine.drawCode({ kind: "qr", content: "loads the module" });
  const { symbol } = await writeBarcode("ID\u001dWILDER\u001eALICE", {
    format: "QRCode",
    scale: 1,
  });
  let path = "";
  for (let y = 0; y < symbol.height; y++)
    for (let x = 0; x < symbol.width; x++)
      if (!symbol.data[y * symbol.width + x]) path += `M${x + 4} ${y + 4}h1v1h-1z`;
  const picture = photograph({
    shape: "matrix",
    path,
    width: symbol.width + 8,
    height: symbol.height + 8,
  });
  expect(await engine.readCode(picture, true)).toEqual({ state: "inexact" });
});

it("keeps the drawing module for offline use, through the service worker", async () => {
  // jsdom has none.
  await engine.keepDrawingOffline();
  expect(served).not.toHaveBeenCalled();

  const workers = Object.assign(new EventTarget(), { controller: null as object | null });
  vi.stubGlobal("navigator", { serviceWorker: workers });
  const kept = engine.keepDrawingOffline();
  await Promise.resolve();
  // A first visit: nothing is in charge yet, so a fetch now would not be kept.
  expect(served).not.toHaveBeenCalled();
  await engine.drawCode({ kind: "qr", content: "opened early" });
  expect(served).toHaveBeenCalledTimes(1);
  workers.controller = {};
  workers.dispatchEvent(new Event("controllerchange"));
  await kept;
  // Fetched again, now through the worker.
  expect(served).toHaveBeenCalledTimes(2);
  await engine.keepDrawingOffline();
  expect(served).toHaveBeenCalledTimes(2);
});
// The script that fetches the module was loaded before the worker was in charge as well.
it("also keeps the scripts that were loaded before the worker was in charge", async () => {
  const workers = Object.assign(new EventTarget(), { controller: null as object | null });
  vi.stubGlobal("navigator", { serviceWorker: workers });
  const script = "https://suite.example/_next/static/chunks/writer.js";
  const loaded = vi
    .spyOn(performance, "getEntriesByType")
    .mockReturnValue([{ name: script }, { name: "https://pod.example/" }] as PerformanceEntry[]);
  const zxing = served.getMockImplementation() as typeof fetch;
  served.mockImplementation(async (url) => (url === script ? new Response("") : zxing(url)));
  const kept = engine.keepDrawingOffline();
  workers.dispatchEvent(new Event("controllerchange"));
  await kept;
  loaded.mockRestore();
  expect(served).toHaveBeenCalledWith(script);
  expect(served).not.toHaveBeenCalledWith("https://pod.example/");
});
it("does not mind being offline when it tries to keep the module", async () => {
  vi.stubGlobal("navigator", {
    serviceWorker: Object.assign(new EventTarget(), { controller: {} }),
  });
  served.mockRejectedValue(new Error("offline"));
  await expect(engine.keepDrawingOffline()).resolves.toBeUndefined();
});
