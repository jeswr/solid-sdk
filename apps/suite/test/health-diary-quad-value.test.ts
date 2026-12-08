// AUTHORED-BY Claude Fable 5.2
import type { Quad, Term } from "@rdfjs/types";
import { DataFactory as df } from "n3";
import { expect, it } from "vitest";
import { sameQuadsByValue } from "../src/apps/health/lib/data/quad-value";

const XSD = "http://www.w3.org/2001/XMLSchema#";
const subject = df.namedNode("https://example.org/fictional/entry#it");
const predicate: Quad["predicate"] = df.namedNode("https://example.org/fictional/p");
const one = (object: Term, p: Quad["predicate"] = predicate): Quad =>
  df.quad(subject, p, object as Quad["object"]);
const typed = (value: string, kind: string) => df.literal(value, df.namedNode(XSD + kind));
const same = (a: Term, b: Term) => sameQuadsByValue([one(a)], [one(b)]);

it.each([
  // dateTime: fraction zeros, offsets naming the same instant, dateTimeStamp.
  ["dateTime", "2026-11-01T12:00:00.000Z", "2026-11-01T12:00:00Z"],
  ["dateTime", "2026-11-01T12:00:00Z", "2026-11-01T12:00:00+00:00"],
  ["dateTime", "2026-11-01T12:00:00Z", "2026-11-01T14:30:00+02:30"],
  ["dateTime", "2026-11-01T12:00:00Z", "2026-11-01T07:00:00-05:00"],
  ["dateTime", "2026-11-01T12:00:00.250Z", "2026-11-01T12:00:00.25Z"],
  ["dateTime", "2026-11-01T12:00:00.0", "2026-11-01T12:00:00"],
  ["dateTimeStamp", "2026-11-01T12:00:00.000Z", "2026-11-01T12:00:00Z"],
  ["date", "2026-11-01Z", "2026-11-01+00:00"],
  ["date", "2026-11-01", "2026-11-01"],
  ["integer", "5", "+05"],
  ["integer", "0", "-0"],
  ["nonNegativeInteger", "007", "7"],
  ["integer", "123456789012345678901234567890", "0123456789012345678901234567890"],
  ["decimal", "1.50", "1.5"],
  ["decimal", "1.0", "1"],
  ["decimal", ".5", "0.5"],
  ["decimal", "-0.0", "0"],
  ["decimal", "2.", "2"],
  ["double", "1.0E1", "10"],
  ["double", "+INF", "INF"],
  ["float", "NaN", "NaN"],
  ["float", ".5e0", "0.5"],
  ["boolean", "true", "1"],
  ["boolean", "false", "0"],
] as const)("%s %s equals %s by value", (kind, a, b) => {
  expect(same(typed(a, kind), typed(b, kind))).toBe(true);
  expect(same(typed(b, kind), typed(a, kind))).toBe(true);
});

it.each([
  // Different values.
  ["dateTime", "2026-11-01T12:00:00Z", "2026-11-01T12:00:01Z"],
  ["dateTime", "2026-11-01T12:00:00.001Z", "2026-11-01T12:00:00Z"],
  ["dateTime", "2026-11-01T12:00:00.0001Z", "2026-11-01T12:00:00.0002Z"],
  // A zone-less value is not the same value as a zoned one.
  ["dateTime", "2026-11-01T12:00:00", "2026-11-01T12:00:00Z"],
  ["date", "2026-11-01", "2026-11-01Z"],
  ["date", "2026-11-01Z", "2026-11-01+01:00"],
  ["date", "2026-11-01", "2026-11-02"],
  ["integer", "5", "6"],
  ["integer", "5", "-5"],
  ["decimal", "1.5", "1.51"],
  ["double", "1", "2"],
  ["double", "INF", "-INF"],
  ["boolean", "true", "false"],
  // Forms that are not valid for the datatype are compared exactly, never interpreted.
  ["dateTime", "2026-02-30T00:00:00Z", "2026-03-02T00:00:00Z"],
  ["dateTime", "2026-13-01T00:00:00Z", "2027-01-01T00:00:00Z"],
  ["dateTime", "not a time", "also not a time"],
  ["date", "2026-02-30", "2026-03-02"],
  ["date", "1 Nov 2026", "2026-11-01"],
  ["integer", "5.0", "5"],
  ["integer", "five", "5"],
  ["decimal", ".", "0"],
  ["decimal", "1e0", "1"],
  ["double", "ten", "10"],
  ["boolean", "TRUE", "true"],
  ["boolean", "yes", "true"],
  // Types outside the value comparison stay lexical.
  ["string", "1", "01"],
  ["gYear", "2026", "2026Z"],
  ["duration", "PT90M", "PT1H30M"],
] as const)("%s %s differs from %s", (kind, a, b) => {
  expect(same(typed(a, kind), typed(b, kind))).toBe(false);
  // Each form still equals itself.
  expect(same(typed(a, kind), typed(a, kind))).toBe(true);
});

it("stays strict about datatypes, languages, term kinds, graphs and statement counts", () => {
  expect(same(typed("1", "integer"), typed("1", "decimal"))).toBe(false);
  expect(same(typed("1", "integer"), df.literal("1"))).toBe(false);
  expect(same(df.literal("chat", "en"), df.literal("chat", "fr"))).toBe(false);
  expect(same(df.literal("chat", "en"), df.literal("chat", "en"))).toBe(true);
  expect(same(df.literal("https://example.org/a"), df.namedNode("https://example.org/a"))).toBe(
    false,
  );
  expect(same(df.blankNode("a"), df.blankNode("b"))).toBe(false);
  // A datatype outside XSD is never interpreted, whatever its local name.
  const foreign = (value: string) =>
    df.literal(value, df.namedNode("https://example.org/types#integer"));
  expect(same(foreign("1"), foreign("01"))).toBe(false);
  // An uninterpreted form never equals an interpreted value that happens to print the same.
  expect(same(typed("true", "boolean"), typed("true", "string"))).toBe(false);
  const other = df.namedNode("https://example.org/fictional/q");
  expect(sameQuadsByValue([one(typed("1", "integer"))], [one(typed("1", "integer"), other)])).toBe(
    false,
  );
  // An added statement fails, including one that only repeats a value in another form.
  expect(
    sameQuadsByValue(
      [one(typed("1", "integer"))],
      [one(typed("1", "integer")), one(typed("01", "integer"))],
    ),
  ).toBe(false);
  expect(
    sameQuadsByValue(
      [one(typed("1", "integer")), one(typed("2", "integer"))],
      [one(typed("01", "integer")), one(typed("01", "integer"))],
    ),
  ).toBe(false);
  // Order does not matter.
  expect(
    sameQuadsByValue(
      [one(typed("1", "integer")), one(typed("2", "integer"))],
      [one(typed("02", "integer")), one(typed("01", "integer"))],
    ),
  ).toBe(true);
  expect(sameQuadsByValue([], [])).toBe(true);
  const graphed = (graph: string) =>
    df.quad(subject, predicate, typed("1", "integer"), df.namedNode(graph));
  expect(
    sameQuadsByValue([graphed("https://example.org/g1")], [graphed("https://example.org/g2")]),
  ).toBe(false);
});
