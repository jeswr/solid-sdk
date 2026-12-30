// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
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

it("leaves the width of the font size field for the digits, including half points", () => {
  const docs = css("docs/components/docs.css");
  expect(rules(docs, ".docs-font-size input")).toContain("padding-inline: 2px");
});

it("stretches a mail's link over its whole row, under the checkbox and the star", () => {
  const mail = css("mail/components/mail.css");
  expect(rules(mail, ".mail-row")).toContain("position: relative");
  expect(rules(mail, ".mail-row-copy::after")).toMatch(/position: absolute;\s*inset: 0/);
  const above = mail.match(/\.mail-row :is\(\.mail-row-check, \.mail-row-star\)\s*\{([^}]*)\}/);
  expect(above?.[1]).toContain("z-index: 1");
});

it("lets a long description shrink within the event dialog and each nested form", () => {
  const events = css("events/components/events.css");
  for (const selector of [".ev-dialog.ev-form-dialog", ".ev-form"]) {
    expect(rules(events, selector)).toContain("grid-template-columns: minmax(0, 1fr)");
  }
});

it("gives dates and times the whole row on narrow phones so the year is visible", () => {
  const events = css("events/components/events.css");
  expect(rules(events, ".ev-when > span")).toContain("grid-column: 1 / -1");
});

it("keeps the buttons on an event apart", () => {
  const actions = rules(css("events/components/events.css"), ".ev-actions");
  expect(actions).toContain("flex-wrap: wrap");
  expect(actions).toContain("gap: var(--space-2)");
});

it("gives a finger's 44px tick box in Contacts a column as wide, and draws it in the middle", () => {
  // Used to sit in a 40px column: cut off on the right, with the tick in its corner.
  const contacts = css("contacts/components/contacts.css");
  expect(rules(contacts, ".con-table tr")).toContain(
    "grid-template-columns: var(--con-columns) !important",
  );
  const columns = [
    ...contacts.matchAll(/grid-template-columns: (\S+) minmax[^;]*!important/g),
    ...contacts.matchAll(/--con-columns: (\S+) minmax[^;]*;/g),
  ];
  expect(columns.length).toBeGreaterThan(3);
  for (const [, first] of columns.filter(([rule]) => !rule.includes(": minmax")))
    expect(first).toBe("var(--con-tick)");
  const coarse = contacts.match(/@media \(pointer: coarse\) \{([\s\S]*?)\n\}/)?.[1] ?? "";
  expect(coarse).toContain("--con-tick: 44px");
  expect(coarse).toMatch(/checkbox \{\s*border: 10px solid transparent;[^}]*padding-box/);
});
