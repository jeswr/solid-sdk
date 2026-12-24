// AUTHORED-BY Claude Opus 5.6
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = (path: string) =>
  readFileSync(new URL(`../src/apps/${path}`, import.meta.url), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );
/** Everything the stylesheet says for exactly this selector, wherever it is listed. */
const rules = (sheet: string, selector: string) =>
  [...sheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selectors]) => selectors?.split(",").some((one) => one.trim() === selector))
    .map(([, , body]) => body)
    .join("\n");

it("stretches a mail's link over its whole row, under the checkbox and the star", () => {
  const mail = css("mail/components/mail.css");
  expect(rules(mail, ".mail-row")).toContain("position: relative");
  expect(rules(mail, ".mail-row-copy::after")).toMatch(/position: absolute;\s*inset: 0/);
  const above = mail.match(/\.mail-row :is\(\.mail-row-check, \.mail-row-star\)\s*\{([^}]*)\}/);
  expect(above?.[1]).toContain("z-index: 1");
});

it("keeps the buttons on an event apart", () => {
  const actions = rules(css("events/components/events.css"), ".ev-actions");
  expect(actions).toContain("flex-wrap: wrap");
  expect(actions).toContain("gap: var(--space-2)");
});
