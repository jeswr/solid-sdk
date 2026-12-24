// AUTHORED-BY Claude Opus 5.6
/**
 * Draws and reads codes with ZXing, compiled to WebAssembly. The two halves are separate files,
 * served by the suite itself and fetched only when first needed: about 350 KB to draw, 450 KB to
 * read. Nothing leaves the device.
 */
import type { ReadInputBarcodeFormat, ReadResult } from "zxing-wasm/reader";
import type { WriteInputBarcodeFormat } from "zxing-wasm/writer";
import { type CardCode, CODE_RULES, type CodeKind, codeProblem, formatCode } from "./card-code";
import type { Barcode } from "./code128";

const WRITER = () => new URL("zxing-wasm/writer/zxing_writer.wasm", import.meta.url).href;
const READER = () => new URL("zxing-wasm/reader/zxing_reader.wasm", import.meta.url).href;

/** Loads once. A failure is forgotten, so the next use tries again. */
function once<T>(load: () => Promise<T>): () => Promise<T> {
  let loading: Promise<T> | undefined;
  return () => {
    loading ??= load().catch((error) => {
      loading = undefined;
      throw error;
    });
    return loading;
  };
}
const writer = once(async () => {
  const zxing = await import("zxing-wasm/writer");
  try {
    // The library would otherwise fetch its module from another site.
    await zxing.prepareZXingModule({ overrides: { locateFile: WRITER }, fireImmediately: true });
  } catch (error) {
    zxing.purgeZXingModule();
    throw error;
  }
  return zxing.writeBarcode;
});
const reader = once(async () => {
  const zxing = await import("zxing-wasm/reader");
  try {
    await zxing.prepareZXingModule({ overrides: { locateFile: READER }, fireImmediately: true });
  } catch (error) {
    zxing.purgeZXingModule();
    throw error;
  }
  return zxing.readBarcodes;
});

const WRITE_AS: Record<CodeKind, WriteInputBarcodeFormat> = {
  qr: "QRCode",
  aztec: "AztecCode",
  pdf417: "PDF417",
  "data-matrix": "DataMatrix",
  code128: "Code128",
  ean: "EAN13",
  code39: "Code39",
  itf: "ITF",
  codabar: "Codabar",
};
const LOOK_FOR: ReadInputBarcodeFormat[] = [
  "QRCode",
  "Aztec",
  "PDF417",
  "DataMatrix",
  "Code128",
  "EAN13",
  "EAN8",
  "UPCA",
  "UPCE",
  "Code39Std",
  "ITF",
  "Codabar",
];
const FOUND_AS: Record<string, CodeKind> = {
  QRCode: "qr",
  Aztec: "aztec",
  PDF417: "pdf417",
  DataMatrix: "data-matrix",
  Code128: "code128",
  EANUPC: "ean",
  Code39: "code39",
  ITF: "itf",
  Codabar: "codabar",
};

/** Blank modules each side of the bars; an EAN barcode asks for the most. */
const LINEAR_QUIET = 11;
/** Blank modules around a square code; a QR code asks for the most. */
const MATRIX_QUIET = 4;

export type Drawing =
  | { shape: "bars"; bars: Extract<Barcode, { ok: true }> }
  | {
      shape: "matrix";
      /** An SVG path over the dark modules. */
      path: string;
      /** Modules across and down, quiet zone included. */
      width: number;
      height: number;
    }
  | { shape: "none"; problem: string };

/** The dark stretches of one row. */
function runs(row: Uint8ClampedArray): { x: number; width: number }[] {
  const found: { x: number; width: number }[] = [];
  let start = -1;
  for (let x = 0; x <= row.length; x++) {
    const dark = row[x] === 0;
    if (dark && start < 0) start = x;
    if (!dark && start >= 0) {
      found.push({ x: start, width: x - start });
      start = -1;
    }
  }
  return found;
}
/** Rejects only when the drawing module can't be fetched. */
export async function drawCode(code: CardCode): Promise<Drawing> {
  const problem = codeProblem(code);
  if (problem) return { shape: "none", problem };
  const { kind, content } = code;
  const write = await writer();
  const { symbol, error } = await write(content, {
    format: kind === "ean" && content.length === 8 ? "EAN8" : WRITE_AS[kind],
    scale: 1,
    // Accented letters go in as UTF-8 and marked as such, whatever they would otherwise fit in.
    ...(/^\p{ASCII}*$/u.test(content) ? {} : { options: "eci=26" }),
  });
  if (error)
    return {
      shape: "none",
      problem: `This is too long or has signs that don't fit in the kind “${CODE_RULES[kind].label}”.`,
    };
  const { data, width, height } = symbol;
  const row = (y: number) => runs(data.subarray(y * width, (y + 1) * width));
  if (CODE_RULES[kind].linear)
    return {
      shape: "bars",
      bars: {
        ok: true,
        text: content,
        bars: row(0).map((bar) => ({ ...bar, x: bar.x + LINEAR_QUIET })),
        width: width + 2 * LINEAR_QUIET,
      },
    };
  let path = "";
  for (let y = 0; y < height; y++)
    for (const run of row(y))
      path += `M${run.x + MATRIX_QUIET} ${y + MATRIX_QUIET}h${run.width}v1h-${run.width}z`;
  return {
    shape: "matrix",
    path,
    width: width + 2 * MATRIX_QUIET,
    height: height + 2 * MATRIX_QUIET,
  };
}

/** `inexact`: there is a code, but what it holds can't be kept as text without changing it. */
export type Found = { state: "found"; code: string } | { state: "inexact" } | { state: "none" };

const area = ({ position: { topLeft, topRight, bottomRight, bottomLeft } }: ReadResult) =>
  Math.abs(
    (bottomRight.x - topLeft.x) * (bottomLeft.y - topRight.y) -
      (bottomRight.y - topLeft.y) * (bottomLeft.x - topRight.x),
  );
/** Some tickets hold compressed data. Redrawn from text, a reader would get something else. */
function keepable(result: ReadResult, code: CardCode): boolean {
  const bytes = new TextEncoder().encode(result.text);
  return (
    // A UPC-E barcode is a shortened UPC-A one. Drawn from its number it would get other bars.
    result.format !== "UPCE" &&
    result.contentType === "Text" &&
    bytes.length === result.bytes.length &&
    bytes.every((byte, index) => byte === result.bytes[index]) &&
    !codeProblem(code)
  );
}
/** The largest code in a picture. `thorough` looks longer, for a still photo. */
export async function readCode(image: ImageData, thorough: boolean): Promise<Found> {
  const read = await reader();
  const results = await read(image, {
    formats: LOOK_FOR,
    tryHarder: thorough,
    textMode: "Plain",
  });
  const [largest] = results
    .filter((result) => result.isValid && FOUND_AS[result.symbology])
    .sort((a, b) => area(b) - area(a));
  if (!largest) return { state: "none" };
  const code = { kind: FOUND_AS[largest.symbology] as CodeKind, content: largest.text };
  return keepable(largest, code)
    ? { state: "found", code: formatCode(code) }
    : { state: "inexact" };
}

/** The scripts this page has loaded: what fetches the module is one of them. */
const loadedScripts = () =>
  performance
    .getEntriesByType("resource")
    .map(({ name }) => name)
    .filter((name) => name.includes("/_next/static/chunks/"));

/**
 * Fetches the drawing module through the service worker, which keeps it, so a stored code can be
 * drawn with no connection. Without a service worker there is nothing to keep it in.
 */
export async function keepDrawingOffline(): Promise<void> {
  const workers = globalThis.navigator?.serviceWorker;
  if (!workers) return;
  const early = !workers.controller;
  if (early)
    await new Promise((resolve) =>
      workers.addEventListener("controllerchange", resolve, { once: true }),
    );
  try {
    await writer();
    // Loaded before the worker was in charge, it went past the cache.
    if (early) await Promise.all([WRITER(), ...loadedScripts()].map((url) => fetch(url)));
  } catch {
    // Offline already, or the fetch failed: the next opening tries again.
  }
}
