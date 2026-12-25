// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { isPicture, scanColours, scanDirectory } from "../scripts/check-tokens.mjs";

const fixture = (name) =>
  readFileSync(new URL(`./fixtures/token-scanner/${name}`, import.meta.url), "utf8");
test("scanner ignores comments, retains literals inside quoted CSS/JS and URLs", () => {
  expect(scanColours(fixture("valid.tsx"), ".tsx")).toEqual([]);
  expect(scanColours(fixture("invalid.css")).map((x) => x.literal)).toEqual([
    "#ffffff",
    "oklch(",
    "rgb(",
    "hsl(",
  ]);
  expect(scanColours('const x = "#abc"; const y = `rgba(1,2,3,.5)`; // #123')).toHaveLength(2);
  expect(scanColours('<!-- #abc -->\n<div style="color: #abcd"/>', ".html")).toEqual([
    { literal: "#abcd", line: 2 },
  ]);
  expect(
    scanDirectory(fileURLToPath(new URL("./fixtures/token-scanner", import.meta.url))),
  ).toHaveLength(4);
});

test.each([
  '<><p>https://example.test</p><div style={{ color: "#fff" }} /></>',
  '<><p>// /* JSX text */</p><div style={{ color: "#fff" }} /></>',
  'const url = "https://example.test"; const colour = "#fff";',
  "const url = 'https://example.test'; const colour = '#fff';",
  'const url = `https://example.test`; const colour = "#fff";',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: Test source includes a template expression.
  'const url = `https://${host}/path`; const colour = "#fff";',
  'const pattern = /[//]/; const colour = "#fff";',
  'const pattern = /https?:\\/\\//; const colour = "#fff";',
])("script literals and JSX cannot hide same-line raw colours: %s", (source) => {
  expect(scanColours(source, ".tsx")).toEqual([{ literal: "#fff", line: 1 }]);
});

test("only real script comments are blanked, preserving line numbers", () => {
  const source = [
    "// #abc rgb(1 2 3)",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: Test source includes template trivia.
    "const template = `https://${/* #123 */ host /* #456 */}/#fff`; // #def",
    "const jsx = <p>{/* #789 */}https://example.test</p>; /* #abc */",
    'const pattern = /[//]/; /* #abc */ const colour = "#123";',
    "/* #abc",
    "oklch(1 0 0) */",
  ].join("\n");
  expect(scanColours(source, ".tsx")).toEqual([
    { literal: "#fff", line: 2 },
    { literal: "#123", line: 4 },
  ]);
});

test("CSS URLs cannot hide subsequent literals behind false line comments", () => {
  expect(
    scanColours("a { background: url(https://example.test/image); color: #fff; }", ".css"),
  ).toEqual([{ literal: "#fff", line: 1 }]);
  expect(scanColours('<!-- #abc -->\n<svg fill="#fff"/>', ".svg")).toEqual([
    { literal: "#fff", line: 2 },
  ]);
});

test("native staging and export output are excluded while suite source remains checked", () => {
  const root = mkdtempSync(join(tmpdir(), "native-token-scan-"));
  try {
    for (const directory of [".native-stage", "www", "src"]) {
      mkdirSync(join(root, directory));
      writeFileSync(join(root, directory, "index.html"), '<div style="color:#fff"/>');
    }
    expect(scanDirectory(root)).toEqual([
      { path: join(root, "src/index.html"), literal: "#fff", line: 1 },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("only sample files and the listed cover palettes may hold their own colours", () => {
  expect(isPicture("public/samples/drive/floor-plan.svg")).toBe(true);
  expect(isPicture("src/apps/music/lib/cover.ts")).toBe(true);
  expect(isPicture("src/apps/sheets/lib/templates/colours.ts")).toBe(true);
  expect(isPicture("src/apps/sheets/lib/templates/index.ts")).toBe(false);
  expect(isPicture("src/apps/music/lib/cover.ts.css")).toBe(false);
  expect(isPicture("src/apps/music/components/music.css")).toBe(false);
  expect(isPicture("src/public/samples/a.css")).toBe(false);
});
