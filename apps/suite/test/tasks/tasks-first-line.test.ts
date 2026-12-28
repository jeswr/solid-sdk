// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { firstLine } from "../../src/apps/tasks/lib/views/first-line";

it.each([
  [undefined, ""],
  ["", ""],
  ["\n\n  Call first  \nthen email", "Call first"],
  ["## **Paint** and `rollers`", "Paint and rollers"],
  ["- [ ] ladder", "ladder"],
  ["> 1) quoted", "1) quoted"],
  ["2. second", "second"],
  ["---\nafter a rule", "after a rule"],
  ["```ts\ncode()", "code()"],
  ["See [the shop](https://shop.test/a)", "See the shop"],
  ["snake_case stays", "snake_case stays"],
])("previews %j", (text, line) => expect(firstLine(text)).toBe(line));
