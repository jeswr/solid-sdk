// AUTHORED-BY Claude Opus 5.6
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { vi } from "vitest";
import type { Drawing } from "@/apps/wallet/lib/code-engine";

const require = createRequire(import.meta.url);
/** Serves ZXing's own modules from the package, as the suite serves them, and nothing else. */
export function serveZxing() {
  const served = vi.fn(async (input: RequestInfo | URL) => {
    const name = /zxing_(reader|writer)\.wasm$/.exec(String(input))?.[1];
    if (!name) throw new Error(`Unexpected request: ${input}`);
    return new Response(readFileSync(require.resolve(`zxing-wasm/${name}/zxing_${name}.wasm`)), {
      headers: { "content-type": "application/wasm" },
    });
  });
  vi.stubGlobal("fetch", served);
  return served;
}
/** A drawn code as the picture a camera would take of it. */
export function photograph(drawing: Drawing, scale = 4): ImageData {
  if (drawing.shape === "none") throw new Error(drawing.problem);
  const across = drawing.shape === "bars" ? drawing.bars.width : drawing.width;
  const down = drawing.shape === "bars" ? 40 : drawing.height;
  const dark =
    drawing.shape === "bars"
      ? drawing.bars.bars.map((bar) => ({ x: bar.x, y: 0, width: bar.width, height: down }))
      : [...drawing.path.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)].map((run) => ({
          x: Number(run[1]),
          y: Number(run[2]),
          width: Number(run[3]),
          height: 1,
        }));
  const width = across * scale;
  const height = down * scale;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const run of dark)
    for (let y = run.y * scale; y < (run.y + run.height) * scale; y++)
      for (let x = run.x * scale; x < (run.x + run.width) * scale; x++)
        data.set([0, 0, 0], (y * width + x) * 4);
  return { data, width, height, colorSpace: "srgb" } as ImageData;
}
