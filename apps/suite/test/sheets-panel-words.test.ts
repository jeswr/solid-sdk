// AUTHORED-BY Claude Opus 5.6

import formats from "@univerjs/preset-sheets-conditional-formatting/locales/en-US";
import validation from "@univerjs/preset-sheets-data-validation/locales/en-US";
import filter from "@univerjs/preset-sheets-filter/locales/en-US";
import { expect, it } from "vitest";
import { plainPanels } from "../src/apps/sheets/lib/engine/messages";

const texts = (value: unknown, path = ""): [string, string][] =>
  typeof value === "string"
    ? [[path, value]]
    : Object.entries(value as object).flatMap(([key, part]) => texts(part, `${path}/${key}`));

// They said "Advance options", "Ranges are not legal" and "length must be after 5", and told
// people to ask "the creator" of a range for leave.
it("says what the rule, format and filter panels do in plain words", () => {
  const before = { ...validation, ...formats, ...filter } as unknown as Record<string, object>;
  const panels = plainPanels(validation, formats, filter);
  const said = texts(panels);
  // Nothing is lost, and nothing that is filled in later either.
  expect(said.map(([path]) => path)).toEqual(
    Object.keys(panels).flatMap((name) => texts(before[name], `/${name}`).map(([path]) => path)),
  );
  const blanks = (all: [string, string][]) => all.map(([, text]) => text.match(/\{\w+\}/g));
  expect(blanks(said)).toEqual(
    blanks(Object.keys(panels).flatMap((name) => texts(before[name], `/${name}`))),
  );
  for (const [, text] of said)
    expect(text).not.toMatch(/please|legal|illegal|color|advance |creator|dropdown|must be not/i);
  const words = Object.fromEntries(said);
  expect(words).toMatchObject({
    "/sheets-data-validation-ui/list/title": "Drop-down list",
    "/sheets-data-validation-ui/panel/options": "More options",
    "/sheets-data-validation/validFail/list": "Add the options",
    "/sheets-data-validation/validFail/number": "Enter a number or formula",
    "/sheets-data-validation/textLength/errorMsg/greaterThanOrEqual":
      "Text length must be at least {FORMULA1}",
    "/sheets-conditional-formatting-ui/ruleType/colorScale": "Colour scale",
    "/sheets-filter-ui/conditions/greater-than-or-equal": "Greater than or equal to",
    "/sheets-filter-ui/date/5": "May",
    "/sheets-filter-ui/panel/and": "AND",
  });
  expect(words["/sheets-filter-ui/permission/filterErr"]).toMatch(/view only/);
});
