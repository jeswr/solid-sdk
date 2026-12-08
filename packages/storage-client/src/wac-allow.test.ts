// AUTHORED-BY Claude Sonnet 5.5
import { expect, test } from "vitest";
import { allowOf, wacAllowOf, wacUserAllow } from "./http.js";
import { wacAllowOf as rootWacAllowOf, wacUserAllow as rootWacUserAllow } from "./index.js";

const all = { read: true, write: true, append: true, control: true };
const none = { read: false, write: false, append: false, control: false };

test("wacAllowOf is exported from the package root", () => {
  expect(rootWacAllowOf).toBe(wacAllowOf);
  expect(rootWacUserAllow).toBe(wacUserAllow);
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
  // Whitespace, duplicate groups (unioned) and unknown modes.
  ['  user = "read" ,\tpublic=""  ', { ...none, read: true }],
  ['user="read",user="write",public=""', { ...none, read: true, write: true }],
  ['user="read frobnicate",public=""', { ...none, read: true }],
  // Malformed even though it mentions `user="`.
  ['user="read write" public="read"', null],
  ['user="read",public=read', null],
  // Group names are case-sensitive: `User` is an extension group, not `user`.
  ['User="read write",public=""', null],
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

test.each([
  [null, "absent"],
  [undefined, "absent"],
  ["", "absent"],
  ["malformed", "absent"],
  ['user="read write" public="read"', "absent"],
  ['user="read",public="",ext=x', "absent"],
  ['public="read append"', "absent"],
  ['user="",public="read"', "absent"],
  ['user="",public=""', "absent"],
  ['User="read",public=""', "absent"],
  ['user="read",public="read"', "unknown"],
  ['user="read append",public="read append"', "unknown"],
  ['user="read",public=""', "known"],
  ['user="read write append control",public="read write append control"', "known"],
])("wacUserAllow(%j) is %s", (header, state) => {
  expect(wacUserAllow(header).state).toBe(state);
});

test("wacUserAllow carries the proven modes and agrees with wacAllowOf", () => {
  expect(wacUserAllow('user="read append",public="read"')).toEqual({
    state: "known",
    ...none,
    read: true,
    append: true,
  });
  for (const header of ['user="read write",public="read"', 'user="read",public="read"', null]) {
    const result = wacUserAllow(header);
    const { state: _state, ...modes } = result.state === "known" ? result : { state: "" };
    expect(wacAllowOf(header)).toEqual(result.state === "known" ? modes : null);
  }
});

test("wacAllowOf reads any object with get, not only this realm's Headers", () => {
  const foreign = {
    get: (name: string) => (name === "wac-allow" ? 'user="read write",public="read"' : null),
  };
  expect(wacAllowOf(foreign)).toEqual({ ...none, read: true, write: true });
  expect(wacUserAllow({ get: () => null })).toEqual({ state: "absent" });
  // A value without get() is no header rather than a TypeError.
  expect(wacAllowOf({} as unknown as Headers)).toBeNull();
});
