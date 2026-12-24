// AUTHORED-BY Claude Opus 5.6
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

/**
 * A blob: URL opened on its own is a page of the Suite's origin. Code may publish text it wrote
 * itself under a literal, inert type; everything else goes through `@jeswr/suite-ui/blob-url`,
 * which decides the type.
 */
const INERT =
  /^(?:text\/(?:plain|markdown|csv|calendar|vcard)|application\/[a-z+]*json|message\/rfc822)$/;

/** The argument text of every direct call, by matching brackets. */
function calls(source: string): string[] {
  return [...source.matchAll(/createObjectURL\s*\(/g)].map((match) => {
    const start = match.index + match[0].length;
    let depth = 1;
    let end = start;
    while (depth > 0 && end < source.length) {
      if (source[end] === "(") depth += 1;
      if (source[end] === ")") depth -= 1;
      end += 1;
    }
    return source.slice(start, end - 1).trim();
  });
}
function allowed(argument: string): boolean {
  const type = /^new Blob\([\s\S]*type:\s*"([^"]*)",?\s*\}\s*,?\s*\)\s*,?$/.exec(argument)?.[1];
  return type !== undefined && INERT.test(type.split(";")[0] ?? "");
}

it("recognises which direct calls are inert", () => {
  const [remote, html, note] = calls(
    `URL.createObjectURL(await response.blob()); URL.createObjectURL(new Blob([x], { type: "text/html" }));
     URL.createObjectURL(new Blob([a(b)], { type: "text/plain;charset=utf-8" }),);`,
  );
  expect(allowed(remote as string)).toBe(false);
  expect(allowed(html as string)).toBe(false);
  expect(allowed(note as string)).toBe(true);
});

it.each([
  "apps/suite/src",
  "packages/suite-ui/src",
])("%s publishes file bytes only through the shared blob URL helper", (root) => {
  const directory = fileURLToPath(new URL(`../../../${root}`, import.meta.url));
  const direct = readdirSync(directory, { recursive: true, encoding: "utf8" })
    .filter((path) => /\.tsx?$/.test(path) && path !== "blob-url.ts")
    .flatMap((path) =>
      calls(readFileSync(join(directory, path), "utf8"))
        .filter((argument) => !allowed(argument))
        .map((argument) => `${path}: ${argument}`),
    );
  expect(direct).toEqual([]);
});
