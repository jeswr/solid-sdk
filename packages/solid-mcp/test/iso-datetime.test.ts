// AUTHORED-BY Claude Opus 5.5
// zod 4.6 requires seconds in a zoned ISO datetime; zod 4.4 did not. The tool inputs and the
// pod dateTime bounds keep zod 4.4's grammar, so minute-precision instants still validate.
import { DataFactory as df } from "n3";
import { expect, it } from "vitest";
import { z } from "zod";
import { offsetDateTime } from "../src/iso-datetime.js";
import { temporalRange } from "../src/personal-tools.js";

const XSD_DATETIME = df.namedNode("http://www.w3.org/2001/XMLSchema#dateTime");

it.each([
  "2026-01-01T10:00:00Z",
  "2026-01-01T10:00:00.123456Z",
  "2026-01-01T10:00Z",
  "2026-01-01T11:00:00+01:00",
  "2026-01-01T11:00+01:00",
])("accepts %s", (value) => {
  expect(offsetDateTime().safeParse(value).success).toBe(true);
});

it.each([
  "2026-01-01T10:00",
  "2026-01-01T10:00:00",
  "2026-01-01T10Z",
  "2026-02-30T10:00Z",
  "2026-01-01T10:00+24:00",
])("refuses %s", (value) => {
  expect(offsetDateTime().safeParse(value).success).toBe(false);
});

it("advertises the same JSON Schema pattern as zod 4.4", () => {
  const schema = z.toJSONSchema(offsetDateTime());
  expect(schema).toMatchObject({ type: "string", format: "date-time" });
  expect(new RegExp(String(schema.pattern)).test("2026-01-01T10:00Z")).toBe(true);
});

it("reads minute-precision and second-precision dateTime bounds as the same instant", () => {
  const minute = temporalRange(df.literal("2026-01-01T10:00Z", XSD_DATETIME));
  const second = temporalRange(df.literal("2026-01-01T10:00:00Z", XSD_DATETIME));
  const offset = temporalRange(df.literal("2026-01-01T11:00+01:00", XSD_DATETIME));
  expect(minute).toEqual(second);
  expect(offset).toEqual(second);
});
