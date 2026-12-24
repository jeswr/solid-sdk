// AUTHORED-BY Claude Opus 5.6
/** The order of raw literals, and what a manifest may ask for in rules between fields. */
import { DataFactory } from "n3";
import { describe, expect, it } from "vitest";
import { wellFormedLiteral } from "./compare.js";
import {
  compareTerms,
  defineModel,
  type InvariantExpression,
  type ManifestField,
  type ModelManifest,
  XSD,
} from "./index.js";

const EX = "https://ex.test/";
const DOC = `${EX}doc`;
const term = (text: string) => {
  const [value = "", type = ""] = text.split("^^");
  return DataFactory.literal(value, DataFactory.namedNode(XSD + type));
};

describe("compareTerms", () => {
  it.each([
    ["2026-01-01^^date", "2026-01-02^^date", -1],
    ["2026-01-01^^date", "2026-01-01^^date", 0],
    ["-0001-12-31^^date", "0001-01-01^^date", -1],
    ["2024-02-29^^date", "2024-03-01^^date", -1],
    // 23:00 in Honolulu is after 08:00 the next day in Tokyo.
    ["2026-01-01T23:00:00-10:00^^dateTime", "2026-01-02T08:00:00+09:00^^dateTime", 1],
    ["2026-01-01T12:00:00Z^^dateTime", "2026-01-01T13:00:00+01:00^^dateTime", 0],
    ["2026-01-01T12:00:00.1Z^^dateTime", "2026-01-01T12:00:00.09Z^^dateTime", 1],
    ["2026-01-01T12:00:00.10Z^^dateTime", "2026-01-01T12:00:00.1Z^^dateTimeStamp", 0],
    // More than 14 hours apart, so the missing zone can't change the order.
    ["2026-01-01T00:00:00^^dateTime", "2026-01-02T00:00:00Z^^dateTime", -1],
    ["2026-01-03T00:00:00^^dateTime", "2026-01-02T00:00:00Z^^dateTime", 1],
    ["9007199254740993^^integer", "9007199254740992^^integer", 1],
    ["0.1^^decimal", "0.10^^decimal", 0],
    ["5^^integer", "5.0^^decimal", 0],
    [".5^^decimal", "1^^integer", -1],
    ["-INF^^double", "-1^^integer", -1],
    ["1.5e0^^double", "1.5^^decimal", 0],
  ])("%s and %s: %s", (a, b, order) => {
    expect(compareTerms(term(a), term(b))).toBe(order);
    expect(compareTerms(term(b), term(a))).toBe(order === 0 ? 0 : -order);
  });

  it.each([
    ["a date and a dateTime", "2026-01-01^^date", "2027-01-01T00:00:00Z^^dateTime"],
    [
      "close times, one without a zone",
      "2026-01-01T12:00:00^^dateTime",
      "2026-01-01T20:00:00Z^^dateTime",
    ],
    [
      "times 14 hours apart, one without a zone",
      "2026-01-01T00:00:00^^dateTime",
      "2026-01-01T14:00:00Z^^dateTime",
    ],
    ["NaN and a number", "NaN^^double", "1^^integer"],
    ["NaN and itself", "NaN^^double", "NaN^^double"],
    ["a day that doesn't exist", "2026-02-30^^date", "2026-03-01^^date"],
    ["a number that isn't one", "five^^integer", "6^^integer"],
    ["a number outside its datatype", "-1^^positiveInteger", "6^^integer"],
    ["a number and a date", "5^^integer", "2026-01-01^^date"],
    ["two strings", "a^^string", "b^^string"],
  ])("finds no order between %s", (_, a, b) => {
    expect(compareTerms(term(a), term(b))).toBeUndefined();
    expect(compareTerms(term(b), term(a))).toBeUndefined();
  });

  it("reads a number however long its spelling is", () => {
    // A cap on the length would let a long spelling of 5 escape "when the size is 5".
    const long = `5.${"0".repeat(80)}^^decimal`;
    expect(compareTerms(term(long), term("5^^integer"))).toBe(0);
    expect(compareTerms(term(long), term(`5.${"0".repeat(80)}1^^decimal`))).toBe(-1);
    expect(compareTerms(term(`${"0".repeat(80)}5^^integer`), term("5^^integer"))).toBe(0);
    expect(
      compareTerms(term(`-${"9".repeat(80)}^^integer`), term(`-${"9".repeat(81)}^^integer`)),
    ).toBe(1);
    expect(compareTerms(term("-0.0^^decimal"), term("0^^integer"))).toBe(0);
  });

  it("reads long runs of zeros in a time that grows with their length", () => {
    // `/0+$/` took seconds for each of these.
    const zeros = `${"0".repeat(100_000)}1`;
    const started = performance.now();
    const time = `2026-01-01T00:00:00.${zeros}Z^^dateTime`;
    expect(compareTerms(term(time), term(time))).toBe(0);
    expect(compareTerms(term(`1.${zeros}^^decimal`), term("1^^integer"))).toBe(1);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  it("finds none between things that aren't literals", () => {
    const link = DataFactory.namedNode(EX);
    expect(compareTerms(link, link)).toBeUndefined();
    expect(compareTerms(term("1^^integer"), link)).toBeUndefined();
  });
});

const field = (name: string, more: Partial<ManifestField> = {}): ManifestField => ({
  name,
  predicate: EX + name,
  kind: "literal",
  datatype: `${XSD}date`,
  maxCount: 1,
  ...more,
});
const FIELDS = [
  field("from"),
  field("to"),
  field("at", { datatype: `${XSD}dateTime` }),
  field("size", { datatype: `${XSD}integer` }),
  field("title", { datatype: `${XSD}string` }),
  { name: "link", predicate: `${EX}link`, kind: "iri", maxCount: 1 },
  { name: "place", predicate: `${EX}place`, kind: "either", maxCount: 1 },
  field("older", { aliasPredicates: [`${EX}oldest`] }),
] as ManifestField[];
const model = (expression: unknown, fields = FIELDS) =>
  defineModel({
    manifestVersion: 1,
    runtime: { name: "@jeswr/model-runtime", major: 0 },
    prefixes: { ex: EX, xsd: XSD },
    entities: [
      {
        name: "Thing",
        typeIris: [`${EX}Thing`],
        subject: { convention: "self" },
        fields,
        invariants: [
          { shape: `${EX}Rule`, severity: "Violation", message: "No.", expression },
        ] as never,
      },
    ],
  } as unknown as ModelManifest).entities.Thing;
const compare = (path: string, relation: string, other: string) => ({
  op: "compare",
  path: EX + path,
  relation,
  other: EX + other,
});
const values = (path: string, more: object) => ({ op: "values", path: EX + path, ...more });

describe("wellFormedLiteral", () => {
  it.each([
    // The field reader has no JS value for these, but they are what their datatype says.
    ["99999999999999999999^^positiveInteger", true],
    ["18446744073709551615^^unsignedLong", true],
    ["18446744073709551616^^unsignedLong", false],
    ["-9223372036854775808^^long", true],
    ["-9223372036854775809^^long", false],
    ["-0^^nonNegativeInteger", true],
    ["0^^positiveInteger", false],
    ["+127^^byte", true],
    ["128^^byte", false],
    ["1.0^^integer", false],
    ["2026-01-01+14:00^^date", true],
    ["2026-01-01+14:01^^date", false],
    ["2026-02-30^^date", false],
    ["2026-01-01T00:00:00^^dateTimeStamp", false],
    // The field reader still takes this older spelling, which SHACL doesn't.
    ["-000001-01-01T00:00:00Z^^dateTime", false],
  ])("%s: %s", (literal, right) => {
    expect(wellFormedLiteral(term(literal))).toBe(right);
  });
});

describe("a manifest's rules between fields", () => {
  it.each<[string, unknown]>([
    ["a relation nobody knows", compare("from", "before", "to")],
    ["a field and itself", compare("from", "lessThan", "from")],
    ["a date and a dateTime", compare("from", "lessThan", "at")],
    ["the order of text", compare("title", "lessThan", "title2")],
    ["text and a number", compare("title", "equals", "size")],
    ["a link and text", compare("title", "disjoint", "link")],
    ["a field that isn't there", compare("from", "lessThan", "nothing")],
    ["a field with an older address", compare("from", "lessThan", "older")],
    ["more than a comparison", { ...compare("from", "lessThan", "to"), min: 1 }],
    ["values without a question", values("from", {})],
    ["an impossible count", values("from", { min: 2, max: 1 })],
    ["a count of less than nothing", values("from", { min: -1 })],
    ["half a value", values("from", { min: 0.5 })],
    ["every without a test", values("from", { every: true })],
    ["an empty list of terms", values("from", { every: true, where: { terms: [] } })],
    ["two tests", values("size", { min: 1, where: { numbers: ["1"], nodeKind: "Literal" } })],
    ["a number that isn't plain", values("size", { min: 1, where: { numbers: ["1e3"] } })],
    ["numbers of a date", values("from", { min: 1, where: { numbers: ["1"] } })],
    ["the class of a literal", values("from", { min: 1, where: { hasClass: `${EX}A` } })],
    ["the datatype of a link", values("link", { min: 1, where: { datatype: `${XSD}date` } })],
    [
      "a term of another datatype",
      values("size", {
        min: 1,
        where: { terms: [{ kind: "literal", value: "a", datatype: `${XSD}string` }] },
      }),
    ],
    [
      "a date that this runtime would write another way",
      values("from", {
        min: 1,
        where: { terms: [{ kind: "literal", value: "2026-01-01+01:00", datatype: `${XSD}date` }] },
      }),
    ],
    ["exactly one of nothing", { op: "xone", expressions: [] }],
    [
      "more questions than it will answer",
      { op: "or", expressions: Array.from({ length: 129 }, () => values("from", { min: 1 })) },
    ],
  ])("refuses %s", (_, expression) => {
    expect(() => model(expression)).toThrow();
  });

  const given = (name: string): InvariantExpression => ({ op: "values", path: EX + name, min: 1 });
  const day = (n: number) => new Date(Date.UTC(2026, 0, n));

  it("holds exactly one of several, and says which rule was broken", () => {
    const Thing = model({ op: "xone", expressions: [given("from"), given("to"), given("title")] });
    const write = (data: object) => () => Thing?.build(DOC, data as never);
    expect(write({ from: day(1) })).not.toThrow();
    expect(write({})).toThrow(/violates invariant/);
    expect(write({ from: day(1), title: "a" })).toThrow(/violates invariant/);
    expect(write({ from: day(1), to: day(2), title: "a" })).toThrow(/violates invariant/);
    try {
      write({})();
    } catch (error) {
      expect((error as Error).cause).toEqual({ shape: `${EX}Rule`, message: "No." });
    }
  });

  it("compares every value with every value, and nothing with anything", () => {
    const many = FIELDS.map(({ maxCount, ...rest }) => ({
      ...rest,
      collection: "set",
    })) as ManifestField[];
    const Thing = model(compare("from", "lessThan", "to"), many);
    const write = (data: object) => () => Thing?.build(DOC, data as never);
    expect(write({ from: [day(1), day(2)], to: [day(3), day(4)] })).not.toThrow();
    expect(write({ from: [day(1), day(3)], to: [day(3), day(4)] })).toThrow();
    expect(write({ from: [day(9)] })).not.toThrow();
    expect(write({ to: [day(9)] })).not.toThrow();
  });

  it("never applies advice", () => {
    const rule = compare("from", "lessThan", "to");
    for (const severity of ["Warning", "Info"]) {
      const { entities } = defineModel({
        manifestVersion: 1,
        runtime: { name: "@jeswr/model-runtime", major: 0 },
        prefixes: { ex: EX, xsd: XSD },
        entities: [
          {
            name: "Thing",
            typeIris: [`${EX}Thing`],
            subject: { convention: "self" },
            fields: FIELDS,
            invariants: [{ shape: `${EX}Rule`, severity, expression: rule }],
          },
        ],
      } as unknown as ModelManifest);
      const data = { from: day(2), to: day(1) };
      const store = entities.Thing?.build(DOC, data as never);
      expect(entities.Thing?.parse(DOC, store as never)).toEqual(data);
    }
  });
});

describe("a manifest's link-or-text field", () => {
  const either = (more: object) => () =>
    model(given0, [
      field("from"),
      { name: "place", predicate: `${EX}place`, kind: "either", ...more } as never,
    ]);
  const given0 = { op: "values", path: `${EX}from`, max: 1 };
  it.each([
    ["a datatype", { datatype: `${XSD}string` }],
    ["a list of values", { in: ["a"] }],
    ["an order", { collection: "ordered" }],
    ["a nested record", { ref: "Thing" }],
  ])("refuses %s", (_, more) => {
    expect(either({})).not.toThrow();
    expect(either(more)).toThrow();
  });
});
