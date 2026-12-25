// AUTHORED-BY Claude Opus 5.6
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const folder = join(import.meta.dirname, "../src/apps/sheets/components");

// The toolbar's buttons and the data panels were both "sht-tool", which left the panels 30 px high.
it("styles each class in one file, so that two parts never share one by accident", () => {
  const files = new Map<string, string[]>();
  for (const file of readdirSync(folder).filter((name) => name.endsWith(".css"))) {
    const css = readFileSync(join(folder, file), "utf8");
    // Only a rule that starts with the class makes it that file's own.
    const own = [...css.matchAll(/^\s*\.(sht-[\w-]+)(?=[^{}]*[{,]$)/gm)].map(([, name]) => name);
    for (const name of new Set(own as string[]))
      files.set(name, [...(files.get(name) ?? []), file]);
  }
  expect(files.size).toBeGreaterThan(100);
  expect([...files].filter(([, own]) => own.length > 1)).toEqual([]);
});
