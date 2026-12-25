// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import {
  applyStyle,
  continueLine,
  type TextEdit,
  type TextStyle,
} from "../src/apps/journal/lib/format";

/** `{` and `}` mark the selection, `|` a cursor. */
function run(marked: string, edit: (text: string, start: number, end: number) => TextEdit) {
  const start = marked.search(/[{|]/);
  const text = marked.replace(/[{|]/, "").replace("}", "");
  const end = marked.includes("}") ? marked.indexOf("}") - 1 : start;
  const { from, to, insert, start: a, end: b } = edit(text, start, end);
  const next = text.slice(0, from) + insert + text.slice(to);
  return a === b
    ? `${next.slice(0, a)}|${next.slice(a)}`
    : `${next.slice(0, a)}{${next.slice(a, b)}}${next.slice(b)}`;
}
const styled = (marked: string, style: TextStyle) =>
  run(marked, (text, start, end) => applyStyle(text, start, end, style));

it.each<[TextStyle, string, string]>([
  ["bold", "a {quiet} walk", "a **{quiet}** walk"],
  ["bold", "a **{quiet}** walk", "a {quiet} walk"],
  ["bold", "a |", "a **|**"],
  ["bold", "a **|**", "a |"],
  // Marks beside a space would show as asterisks.
  ["bold", "a{ quiet }walk", "a **{quiet}** walk"],
  ["italic", "a {quiet} walk", "a *{quiet}* walk"],
  ["italic", "a *{quiet}* walk", "a {quiet} walk"],
  ["italic", "a **{quiet}** walk", "a ***{quiet}*** walk"],
  ["italic", "a ***{quiet}*** walk", "a **{quiet}** walk"],
  ["heading", "one\ntw|o\nthree", "one\n## tw|o\nthree"],
  ["heading", "one\n## tw|o", "one\ntw|o"],
  ["heading", "- tw|o", "## tw|o"],
  ["list", "|", "- |"],
  ["list", "{one\ntwo}\nthree", "{- one\n- two}\nthree"],
  ["list", "{- one\n- two}", "{one\ntwo}"],
  ["list", "{- one\ntwo}", "{- one\n- two}"],
  ["quote", "## wo|rds", "> wo|rds"],
  ["heading", "#|# two", "|two"],
])("%s: %s becomes %s", (style, before, after) => {
  expect(styled(before, style)).toBe(after);
});
it.each([
  ["- milk|", "- milk\n- |"],
  ["  * milk|", "  * milk\n  * |"],
  ["9. milk|", "9. milk\n10. |"],
  ["- [x] milk|", "- [x] milk\n- [ ] |"],
  ["> said|", "> said\n> |"],
  ["- milk\n- |", "- milk\n|"],
])("Enter after %s", (before, after) => {
  expect(run(before, (text, at) => continueLine(text, at) as TextEdit)).toBe(after);
});
it("leaves Enter alone outside a list", () => {
  expect(continueLine("- one\nplain", 11)).toBeUndefined();
});
