// AUTHORED-BY Claude Sonnet 5.5
import { expect, test } from "vitest";
import { allowOf, wacAllowOf, wacAllowView } from "./http.js";
import { wacAllowOf as rootWacAllowOf, wacAllowView as rootWacAllowView } from "./index.js";

const all = { read: true, write: true, append: true, control: true };
const none = { read: false, write: false, append: false, control: false };

test("wacAllowOf is exported from the package root", () => {
  expect(rootWacAllowOf).toBe(wacAllowOf);
  expect(rootWacAllowView).toBe(wacAllowView);
});

test.each([
  [null, null],
  [undefined, null],
  ["", null],
  // Unparseable per the shared WAC-Allow parser: missing comma between groups, bare token.
  ['user="read" public="read"', null],
  ['user="read",public=read', null],
  ['user="read",public="",ext=x', null],
  // Parseable but with no usable user group: all-false, not identified.
  ['public="read"', { user: none, identified: false }],
  ['User="read write"', { user: none, identified: false }],
  ['user="",public="read"', { user: none, identified: false }],
  ['user="",public=""', { user: none, identified: false }],
  // Anonymous-looking versus identified.
  ['user="read",public="read"', { user: { ...none, read: true }, identified: false }],
  [
    'user="read write",public="read write"',
    { user: { ...none, read: true, write: true }, identified: false },
  ],
  ['user="read",public=""', { user: { ...none, read: true }, identified: true }],
  [
    'user="read",user="write",public="read"',
    { user: { ...none, read: true, write: true }, identified: true },
  ],
  [
    'user="read write append control",public="read write append control"',
    { user: all, identified: false },
  ],
])("wacAllowView(%j)", (header, expected) => {
  expect(wacAllowView(header)).toEqual(expected);
});

test("wacAllowView and wacAllowOf accept any object with get (cross-realm Headers)", () => {
  const foreign = (value: string | null) => ({
    get: (name: string) => (name === "wac-allow" ? value : null),
  });
  expect(wacAllowView(foreign('user="read write",public="read"'))).toEqual({
    user: { ...none, read: true, write: true },
    identified: true,
  });
  expect(wacAllowOf(foreign('user="read write",public="read"'))).toEqual({
    ...none,
    read: true,
    write: true,
  });
  expect(wacAllowOf(foreign('user="read",public="read"'))).toBeNull();
  expect(wacAllowOf(foreign(null))).toBeNull();
});

test.each([
  // Absent or malformed: nothing to say.
  [null, null],
  [undefined, null],
  ["", null],
  ["user=read", null],
  ['public="read"', null],
  // Anonymous-looking: `user` is no wider than `public`, so withheld modes are unknown.
  ['user="read",public="read"', null],
  ['user="read write",public="read write"', null],
  ['user="",public="read"', null],
  ['user="",public=""', null],
  // Proven identified requester: `user` grants something beyond `public`.
  ['user="read",public=""', { ...none, read: true }],
  ['user="read"', { ...none, read: true }],
  ['user="read append",public="read"', { ...none, read: true, append: true }],
  ['user="read write",public="read"', { ...none, read: true, write: true }],
  ['user="Read Write", public="read"', { ...none, read: true, write: true }],
  // Every mode granted is complete regardless of `public`.
  ['user="read write append control",public="read write append control"', all],
])("wacAllowOf(%j)", (header, expected) => {
  expect(wacAllowOf(header)).toEqual(expected);
});

test("wacAllowOf reads a Headers object and allowOf delegates to it", () => {
  const headers = new Headers({ "WAC-Allow": 'user="read",public=""' });
  expect(wacAllowOf(headers)).toEqual({ ...none, read: true });
  expect(allowOf(new Response(null, { headers }))).toEqual({ ...none, read: true });
  expect(wacAllowOf(new Headers())).toBeNull();
  expect(
    allowOf(new Response(null, { headers: { "wac-allow": 'user="read",public="read"' } })),
  ).toBeNull();
});
