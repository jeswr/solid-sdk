// AUTHORED-BY Claude Opus 5.6
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync("src/styles/shell.css", "utf8");

// apps/suite/e2e/page-height.spec.ts measures the result in a browser.
it.each([
  ".suite-main",
  ".suite-sidebar-nav",
  ".suite-details-slot",
])("%s contains its visually hidden labels, so they never stretch the page", (region) => {
  const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)];
  expect(
    rules.some(
      ([, selectors, body]) =>
        selectors
          ?.replace(/\/\*[\s\S]*?\*\//gu, "")
          .split(",")
          .some((selector) => selector.trim() === region) && body?.includes("position: relative"),
    ),
  ).toBe(true);
});
