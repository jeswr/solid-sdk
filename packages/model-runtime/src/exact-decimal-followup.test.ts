// AUTHORED-BY Claude Fable 5.2
/**
 * Follow-ups to the exact `xsd:decimal` mapping and the `upper-alpha-3` pattern
 * (bead sst-gpr1): value bounds, value ordering, defaults / enum members checked
 * against the pattern, and `hasValue` invariant atoms.
 */
import { DataFactory, Parser, Store } from "n3";
import { describe, expect, it } from "vitest";
import {
  applyScalarGuards,
  compareExactDecimals,
  defineModel,
  exactDecimalWithinBounds,
  ManifestError,
  type ManifestField,
  type ModelManifest,
  validateManifest,
  XSD,
} from "./index.js";

const EX = "https://ex.test/";
const DOC = `${EX}doc`;
const DEC = `${XSD}decimal`;
const STR = `${XSD}string`;

const manifest = (fields: ManifestField[], extra: object = {}): ModelManifest =>
  ({
    manifestVersion: 1,
    runtime: { name: "@jeswr/model-runtime", major: 0 },
    prefixes: { ex: EX, xsd: XSD },
    entities: [
      {
        name: "Price",
        typeIris: [`${EX}Price`],
        subject: { convention: "self" },
        fields,
        ...extra,
      },
    ],
  }) as ModelManifest;
const exact = (extra: Partial<ManifestField> = {}): ManifestField => ({
  name: "amount",
  predicate: `${EX}amount`,
  kind: "literal",
  datatype: DEC,
  decimal: "exact",
  maxCount: 1,
  ...extra,
});
const entity = (fields: ManifestField[]) => {
  const model = defineModel(manifest(fields));
  return model.entities.Price as NonNullable<(typeof model.entities)["Price"]>;
};
const doc = (body: string) =>
  new Store(
    new Parser().parse(
      `@prefix ex: <${EX}> . @prefix xsd: <${XSD}> . <${DOC}> a ex:Price ; ${body} .`,
    ),
  );
const objects = (store: Store, p: string) =>
  store.getQuads(DOC, `${EX}${p}`, null, null).map((q) => q.object.value);

describe("compareExactDecimals — value order without a JS number", () => {
  it.each([
    ["0", "0", 0],
    ["-0", "+0.00", 0],
    ["1.0", "1.00", 0],
    ["007.50", "7.5", 0],
    ["-1", "1", -1],
    ["1", "-1", 1],
    ["-0.01", "0", -1],
    ["0", "-0.01", 1],
    ["9", "10", -1],
    ["10.00", "9.00", 1],
    ["12", "13", -1],
    ["13", "12", 1],
    ["1.5", "1.49", 1],
    ["1.49", "1.5", -1],
    ["1.5", "1.51", -1],
    ["1.51", "1.5", 1],
    ["-9", "-10", 1],
    ["-10", "-9", -1],
    ["-1.5", "-1.49", -1],
    ["-1.49", "-1.5", 1],
    ["+2", "2", 0],
    ["-1.00", "-1.0", 0],
    ["0.5", "1", -1],
    // Beyond the safe-integer range and float precision.
    ["9007199254740993", "9007199254740992", 1],
    ["9007199254740992", "9007199254740993", -1],
    ["0.1000000000000000000000000001", "0.1", 1],
    ["0.1", "0.1000000000000000000000000001", -1],
  ] as const)("%s vs %s", (a, b, expected) => {
    expect(compareExactDecimals(a, b)).toBe(expected);
  });

  it.each([
    ["1e3", "1"],
    ["1", ".5"],
    ["", "1"],
    [1 as unknown as string, "1"],
  ])("throws outside the exact grammar (%j, %j)", (a, b) => {
    expect(() => compareExactDecimals(a, b)).toThrow(TypeError);
  });
});

describe("exactDecimalWithinBounds", () => {
  it("is inclusive, exact, and fails closed", () => {
    expect(exactDecimalWithinBounds("0", 0, 0)).toBe(true);
    expect(exactDecimalWithinBounds("-0.00", 0)).toBe(true);
    expect(exactDecimalWithinBounds("-0.01", 0)).toBe(false);
    expect(exactDecimalWithinBounds("100.00", undefined, 100)).toBe(true);
    expect(exactDecimalWithinBounds("100.01", undefined, 100)).toBe(false);
    expect(exactDecimalWithinBounds("5")).toBe(true);
    expect(exactDecimalWithinBounds("5", -0)).toBe(true);
    // 2^53 + 1 is not representable as a number, yet it is above the 2^53 - 1 bound.
    expect(exactDecimalWithinBounds("9007199254740993", 0, Number.MAX_SAFE_INTEGER)).toBe(false);
    expect(exactDecimalWithinBounds("9007199254740991", 0, Number.MAX_SAFE_INTEGER)).toBe(true);
    for (const value of [5, "1e3", ".5", "", undefined, null])
      expect(exactDecimalWithinBounds(value, 0, 10)).toBe(false);
    for (const bound of [0.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
      expect(exactDecimalWithinBounds("1", bound)).toBe(false);
      expect(exactDecimalWithinBounds("1", undefined, bound)).toBe(false);
    }
  });
});

describe("pr576 F3 — numeric bounds on an exact decimal field", () => {
  const bounded = exact({ guards: { minInclusive: 0, maxInclusive: 100 } });
  const price = entity([
    bounded,
    exact({
      name: "parts",
      predicate: `${EX}part`,
      collection: "set",
      maxCount: undefined,
      guards: { minInclusive: 0 },
    }),
  ]);

  it("accepts safe-integer bounds and rejects any other bound", () => {
    expect(() => validateManifest(manifest([bounded]))).not.toThrow();
    for (const [key, value] of [
      ["minInclusive", 0.5],
      ["maxInclusive", 99.99],
      ["minInclusive", -(2 ** 53)],
    ] as const)
      expect(() => validateManifest(manifest([exact({ guards: { [key]: value } })]))).toThrow(
        new RegExp(`${key} on an exact decimal field must be a safe integer`),
      );
    // The number mapping is unchanged: fractional bounds stay legal there.
    expect(() =>
      validateManifest(
        manifest([exact({ decimal: undefined, guards: { minInclusive: 0.5, maxInclusive: 1.5 } })]),
      ),
    ).not.toThrow();
    // A string-valued field that is not an exact decimal still cannot carry a bound.
    expect(() =>
      validateManifest(
        manifest([exact({ decimal: undefined, datatype: STR, guards: { minInclusive: 0 } })]),
      ),
    ).toThrow(/minInclusive requires numeric values/);
  });

  it("rejects a default outside the bounds", () => {
    expect(() =>
      validateManifest(manifest([exact({ default: "-1.00", guards: { minInclusive: 0 } })])),
    ).toThrow(/default must satisfy the field's bounds/);
    expect(() =>
      validateManifest(manifest([exact({ default: "0.00", guards: { minInclusive: 0 } })])),
    ).not.toThrow();
  });

  it.each([
    "0",
    "-0",
    "0.00",
    "+100",
    "100.000",
    "99.999999999999999999999",
    "007.5",
  ])("round trips %s byte-for-byte", (v) => {
    const store = price.build(DOC, { amount: v });
    expect(objects(store, "amount")).toEqual([v]);
    expect(price.parse(DOC, store)?.amount).toBe(v);
  });

  it.each([
    "-0.01",
    "-5.00",
    "100.01",
    "100.000000000000000000001",
    "9007199254740993",
  ])("drops the out-of-range %s on build, setter and read", (v) => {
    expect(objects(price.build(DOC, { amount: v }), "amount")).toHaveLength(0);
    const store = price.build(DOC, { amount: "1.00" });
    const w = new price.Wrapper(DOC, store, DataFactory) as unknown as { amount?: unknown };
    w.amount = v;
    expect(objects(store, "amount")).toHaveLength(0);
    const read = price.parse(DOC, doc(`ex:amount "${v}"^^xsd:decimal`));
    expect(read).not.toHaveProperty("amount");
  });

  it("filters set members on build, add and read", () => {
    const store = price.build(DOC, { parts: ["1.50", "-1.50", "0"] });
    expect(objects(store, "part").sort()).toEqual(["0", "1.50"]);
    const w = new price.Wrapper(DOC, store, DataFactory) as unknown as { parts: Set<unknown> };
    w.parts.add("-0.5");
    w.parts.add("2.0");
    expect(objects(store, "part").sort()).toEqual(["0", "1.50", "2.0"]);
    expect(price.parse(DOC, doc("ex:part 3.0, -3.0"))?.parts).toEqual(["3.0"]);
  });

  it("a required bounded amount fails closed when out of range", () => {
    const required = entity([
      exact({ minCount: 1, guards: { requiredFailClosed: true, minInclusive: 0 } }),
    ]);
    expect(required.parse(DOC, doc("ex:amount -5.00"))).toBeUndefined();
    expect(required.parse(DOC, doc("ex:amount 5.00"))).toMatchObject({ amount: "5.00" });
  });

  it("applyScalarGuards never compares a non-lexical against an exact bound", () => {
    for (const value of [5, "1e3", undefined])
      expect(applyScalarGuards(bounded, value)).toBeUndefined();
    expect(applyScalarGuards(bounded, "5.0")).toBe("5.0");
    expect(applyScalarGuards(exact({ guards: {} }), "5.0")).toBe("5.0");
  });
});

describe("pr576 F5 — sortOnRead on an exact decimal set sorts by value", () => {
  const parts = (sortOnRead: boolean) =>
    entity([
      exact({
        name: "parts",
        predicate: `${EX}part`,
        collection: "set",
        maxCount: undefined,
        guards: { sortOnRead },
      }),
    ]);

  it("orders by decimal value, ties by spelling", () => {
    const store = parts(true).build(DOC, {
      parts: ["10.00", "9.00", "-1", "+2", "1.00", "1.0", "-10", "9007199254740993"],
    });
    expect(parts(true).parse(DOC, store)?.parts).toEqual([
      "-10",
      "-1",
      "1.0",
      "1.00",
      "+2",
      "9.00",
      "10.00",
      "9007199254740993",
    ]);
  });

  it("leaves text sets on the existing locale order", () => {
    const text = entity([
      {
        name: "tags",
        predicate: `${EX}tag`,
        kind: "literal",
        datatype: STR,
        collection: "set",
        guards: { sortOnRead: true },
      },
    ]);
    expect(text.parse(DOC, text.build(DOC, { tags: ["10", "9", "b", "a"] }))?.tags).toEqual([
      "10",
      "9",
      "a",
      "b",
    ]);
  });
});

describe("pr576 F4 — stringPattern is checked against default and in", () => {
  const code = (extra: Partial<ManifestField>): ManifestField => ({
    name: "currency",
    predicate: `${EX}currency`,
    kind: "literal",
    datatype: STR,
    maxCount: 1,
    guards: { stringPattern: "upper-alpha-3" },
    ...extra,
  });
  const check = (field: ManifestField) => () => validateManifest(manifest([field]));

  it.each(["usd", "US", "USDX", "Usd", " USD"])("rejects the default %j", (value) => {
    expect(check(code({ default: value }))).toThrow(ManifestError);
    expect(check(code({ default: value, materializeDefault: true }))).toThrow(
      /field.default must match the field's stringPattern/,
    );
  });

  it("rejects a non-string default", () => {
    expect(check(code({ default: 5 }))).toThrow(/stringPattern/);
  });

  it("rejects an enum with a member outside the pattern", () => {
    expect(check(code({ in: ["usd", "USD"] }))).toThrow(
      /field.in members must match the field's stringPattern/,
    );
    expect(check(code({ in: ["USD", 5] }))).toThrow(/stringPattern/);
  });

  it("accepts a matching default and enum, which then apply", () => {
    const field = code({ default: "USD", materializeDefault: true, in: ["USD", "EUR"] });
    expect(check(field)).not.toThrow();
    const price = entity([field]);
    expect(objects(price.build(DOC, {}), "currency")).toEqual(["USD"]);
    expect(price.parse(DOC, doc('ex:other "x"'))?.currency).toBe("USD");
  });
});

describe("delta D7 — hasValue invariant atoms on an exact decimal field", () => {
  const atom = (value: string) => ({
    invariants: [
      {
        shape: `${EX}shapes/inv`,
        severity: "Violation",
        expression: {
          op: "hasValue",
          path: `${EX}amount`,
          term: { kind: "literal", value, datatype: DEC },
        },
      },
    ],
  });

  it.each(["1.5", "1.50", "1"])("rejects the atom term %s", (value) => {
    expect(() => validateManifest(manifest([exact()], atom(value)))).toThrow(
      /hasValue is not supported on an exact decimal field/,
    );
  });

  it("rejects the atom nested in a logical expression", () => {
    const nested = atom("1.5");
    const expression = { op: "not", expression: nested.invariants[0]?.expression };
    expect(() =>
      validateManifest(
        manifest([exact()], { invariants: [{ ...nested.invariants[0], expression }] }),
      ),
    ).toThrow(/hasValue is not supported on an exact decimal field/);
  });

  it("still accepts the same atom on the default number mapping", () => {
    expect(() =>
      validateManifest(manifest([exact({ decimal: undefined })], atom("1.5"))),
    ).not.toThrow();
  });
});
