// AUTHORED-BY Codex GPT-6
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { FILE_ADAPTERS } from "./file-adapters.js";
import { allCatalogEntries } from "./registry.js";

const catalog = readFileSync(
  new URL("../../../docs/integrations-catalog.md", import.meta.url),
  "utf8",
);

function tableIds(tier: string) {
  const section = catalog.split(/^## /m).find((part) => part.startsWith(`Tier ${tier} —`));
  if (!section) throw new Error(`Missing Tier ${tier} section`);

  // The first two table lines are the header and separator. Only the id column is significant.
  return section
    .split(/\r?\n/)
    .filter((line) => line.startsWith("|"))
    .slice(2)
    .map((line) =>
      line
        .split("|")[2]
        .trim()
        .replace(/^`(.*)`$/, "$1"),
    )
    .sort();
}

const entries = allCatalogEntries();
for (const tier of ["A", "B"]) {
  it(`lists every Tier ${tier} catalog id once`, () => {
    expect(tableIds(tier)).toEqual(
      entries
        .filter((entry) => entry.tier === tier)
        .map((entry) => entry.id)
        .sort(),
    );
  });
}

it("lists every file adapter once, including hybrids", () => {
  expect(tableIds("C")).toEqual(FILE_ADAPTERS.map((adapter) => adapter.metadata.id).sort());
});

it("covers exactly the new-connection catalog across all three tables", () => {
  const ids = new Set(["A", "B", "C"].flatMap(tableIds));
  expect([...ids].sort()).toEqual(entries.map((entry) => entry.id).sort());
});
