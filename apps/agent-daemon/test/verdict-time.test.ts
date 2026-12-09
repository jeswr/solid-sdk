// AUTHORED-BY Claude Opus 5.5
// zod 4.6 requires seconds in a zoned ISO datetime (RFC 3339); zod 4.4 did not. Stored
// verdict times are only ever written by `Date#toISOString`, so the daemon takes the
// stricter grammar: a minute-precision time is a malformed verdict file.
import { expect, it } from "vitest";
import { storedVerdict } from "../src/gate.js";

it.each([
  "2026-11-13T10:00:00.000Z",
  "2026-11-13T10:00:00Z",
])("reads a checking verdict stamped %s", (time) => {
  expect(storedVerdict.parse({ outcome: "checking", time })).toEqual({ outcome: "checking", time });
});

it.each([
  "2026-11-13T10:00Z",
  "2026-11-13T10:00",
  "2026-11-13T11:00:00+01:00",
])("refuses a checking verdict stamped %s", (time) => {
  expect(storedVerdict.safeParse({ outcome: "checking", time }).success).toBe(false);
});
