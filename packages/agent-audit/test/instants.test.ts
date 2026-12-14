// AUTHORED-BY Claude Opus 5.5
// zod 4.6 requires seconds in a zoned ISO datetime; zod 4.4 did not. Record-anchor witness
// receipts keep zod 4.4's grammar (the reference runtime signs minute-precision instants),
// while audit record instants were always millisecond-precision.
import { expect, it } from "vitest";
import { type AuditRecord, checkedRecord, instantSchema } from "../src/records.js";
import { witnessFixture } from "./fixture.js";

const identity = { id: "urn:anchor", agent: "urn:agent", owner: "urn:owner" };
const point = { seq: 1, hash: `sha-256:${"a".repeat(64)}` };
const anchor = (at: string): AuditRecord => ({
  ...identity,
  type: "record-anchor",
  ...point,
  jws: witnessFixture(identity, point, at),
});

it.each([
  "2026-10-26T12:00:00.000Z",
  "2026-10-26T12:00:00Z",
  "2026-10-26T12:00Z",
])("admits a record-anchor witnessed at %s", (at) => {
  expect(checkedRecord(anchor(at))).toEqual(anchor(at));
});

it.each([
  "2026-10-26T12:00",
  "2026-10-26T12:00:00",
  "2026-10-26T13:00:00+01:00",
  "2026-10-26T13:00+01:00",
])("refuses a record-anchor witnessed at %s", (at) => {
  expect(() => checkedRecord(anchor(at))).toThrow();
});

it("keeps audit record instants at millisecond precision", () => {
  expect(instantSchema.safeParse("2026-10-26T12:00:00.000Z").success).toBe(true);
  for (const value of ["2026-10-26T12:00:00Z", "2026-10-26T12:00Z", "2026-10-26T12:00:00.0Z"])
    expect(instantSchema.safeParse(value).success).toBe(false);
});
