// AUTHORED-BY Claude Fable 5.2
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

/**
 * specs/mobile P3-BUNDLED-EXPORT E5: the suite never builds `_capacitor_file_` or
 * `_capacitor_content_` URLs. On iOS, Capacitor's scheme handler serves native files for those
 * prefixes to any subresource load, so a URL built here could run a native file as page content.
 * Native files reach the page only through bridge calls (`readChunk`, the PDF handoff).
 */
const root = fileURLToPath(new URL("..", import.meta.url));
const banned = /convertFileSrc|_capacitor_(?:file|content)_/u;

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sources(path);
    return /\.(?:ts|tsx|mts|js|mjs|jsx)$/u.test(entry.name) ? [path] : [];
  });
}

test("the suite never builds a Capacitor native-file URL", () => {
  const files = sources(join(root, "src"));
  // A scan that reads nothing would pass for the wrong reason.
  expect(files.length).toBeGreaterThan(500);
  const offenders = files
    .filter((file) => banned.test(readFileSync(file, "utf8")))
    .map((file) => relative(root, file));
  expect(offenders).toEqual([]);
});

test("the pattern catches the call, the property and both URL prefixes", () => {
  for (const text of [
    "Capacitor.convertFileSrc(path)",
    'window.Capacitor["convertFileSrc"](path)',
    "const { convertFileSrc } = Capacitor;",
    'origin + "/_capacitor_file_" + path',
    '"/_capacitor_content_/media/1"',
  ])
    expect(banned.test(text)).toBe(true);
  expect(banned.test("SuiteFiles.readChunk({ id, offset })")).toBe(false);
});
