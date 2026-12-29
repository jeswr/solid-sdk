// AUTHORED-BY Claude Opus 5.6
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";

const root = join(import.meta.dirname, "../src/app/(suite)");
const pages = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((file) =>
  /(^|[\\/])page\.tsx$/u.test(file),
);
const named = (file: string) =>
  existsSync(file) &&
  /export (?:const metadata|(?:async )?function generateMetadata)\b/u.test(
    readFileSync(file, "utf8"),
  );

it("gives every page a tab title of its own, also when it is opened directly", () => {
  expect(pages.length).toBeGreaterThan(100);
  const unnamed = pages.filter((page) => {
    if (named(join(root, page))) return false;
    for (let folder = dirname(page); ; folder = dirname(folder)) {
      if (named(join(root, folder, "layout.tsx"))) return false;
      if (folder === ".") return true;
    }
  });
  expect(unnamed).toEqual([]);
});
