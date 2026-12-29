// AUTHORED-BY Claude Opus 5.5
/**
 * The exact mapping on a plain `xsd:integer` field (bead sst-342a): the value is its
 * lexical string, so an integer beyond `Number.MAX_SAFE_INTEGER` keeps every digit,
 * while the integer grammar, datatype identity, bounds and the existing exact-decimal
 * restrictions all still apply.
 */
import { DataFactory, Parser, Store } from "n3";
import { describe, expect, it } from "vitest";
import {
  defineModel,
  EXACT_DECIMAL_MAX_LENGTH,
  exactDecimalMapper,
  fieldLiteralMapper,
  isExactDecimalLexical,
  isExactIntegerLexical,
  type ManifestField,
  type ModelManifest,
  validateManifest,
  XSD,
} from "./index.js";

const EX = "https://ex.test/";
const DOC = `${EX}doc`;
const INT = `${XSD}integer`;

const manifest = (fields: ManifestField[]): ModelManifest => ({
  manifestVersion: 1,
  runtime: { name: "@jeswr/model-runtime", major: 0 },
  prefixes: { ex: EX, xsd: XSD },
  entities: [{ name: "Play", typeIris: [`${EX}Play`], subject: { convention: "self" }, fields }],
});
const ms = (extra: Partial<ManifestField> = {}): ManifestField => ({
  name: "ms",
  predicate: `${EX}ms`,
  kind: "literal",
  datatype: INT,
  decimal: "exact",
  maxCount: 1,
  guards: { minInclusive: 0 },
  ...extra,
});
const entity = (fields: ManifestField[]) => {
  const model = defineModel(manifest(fields));
  return model.entities.Play as NonNullable<(typeof model.entities)["Play"]>;
};
const doc = (body: string) =>
  new Store(
    new Parser().parse(
      `@prefix ex: <${EX}> . @prefix xsd: <${XSD}> . <${DOC}> a ex:Play ; ${body} .`,
    ),
  );
const terms = (store: Store, p: string) =>
  store.getQuads(DOC, `${EX}${p}`, null, null).map((q) => q.object);

describe("isExactIntegerLexical", () => {
  it.each([
    "0",
    "-0",
    "+7",
    "007",
    "9007199254740993",
    "1".repeat(EXACT_DECIMAL_MAX_LENGTH),
  ])("accepts %s", (v) => {
    expect(isExactIntegerLexical(v)).toBe(true);
    expect(isExactDecimalLexical(v)).toBe(true);
  });
  it.each([
    "",
    "1.0",
    "1.",
    ".5",
    "1e3",
    " 1",
    "1 ",
    "+",
    "-",
    "١",
    "1".repeat(EXACT_DECIMAL_MAX_LENGTH + 1),
    5,
    undefined,
  ])("rejects %j", (v) => {
    expect(isExactIntegerLexical(v)).toBe(false);
  });
});

describe("exact mapper on xsd:integer", () => {
  it("reads only Literals typed exactly xsd:integer and writes them unchanged", () => {
    const m = exactDecimalMapper("xsd:integer");
    expect(fieldLiteralMapper(INT, "exact").lexicalValid).toBe(isExactIntegerLexical);
    expect(m.jsType).toBe("string");
    expect(m.numericValid).toBeUndefined();
    const lit = (v: string, dt: string) => DataFactory.literal(v, DataFactory.namedNode(dt));
    expect(m.as(lit("12", INT) as never)).toBe("12");
    expect(() => m.as(lit("12", `${XSD}decimal`) as never)).toThrow();
    expect(() => m.as(lit("12", `${XSD}long`) as never)).toThrow();
    const out = m.from("+0012" as never, DataFactory) as {
      value: string;
      datatype: { value: string };
    };
    expect(out.value).toBe("+0012");
    expect(out.datatype.value).toBe(INT);
  });

  it("keeps the default number mapping when exact is not configured", () => {
    expect(fieldLiteralMapper(INT).jsType).toBe("number");
  });
});

describe("exact xsd:integer fields", () => {
  const play = entity([ms()]);

  it.each([
    "0",
    "007",
    "9007199254740993",
    "123456789012345678901234567890",
  ])("round trips %s byte-for-byte", (v) => {
    const store = play.build(DOC, { ms: v });
    expect(terms(store, "ms").map((t) => t.value)).toEqual([v]);
    expect(play.parse(DOC, store)?.ms).toBe(v);
  });

  it("drops a fractional, malformed or out-of-range lexical on build, setter and read", () => {
    for (const v of ["1.0", "1e3", "-1", "-9007199254740993"]) {
      expect(terms(play.build(DOC, { ms: v }), "ms")).toHaveLength(0);
      const store = play.build(DOC, { ms: "5" });
      const w = new play.Wrapper(DOC, store, DataFactory) as unknown as { ms?: unknown };
      w.ms = v;
      expect(terms(store, "ms")).toHaveLength(0);
    }
    expect(play.parse(DOC, doc(`ex:ms "1.0"^^xsd:integer`))).not.toHaveProperty("ms");
    expect(play.parse(DOC, doc(`ex:ms "-3"^^xsd:integer`))).not.toHaveProperty("ms");
    // Datatype identity: a decimal-typed value is not an integer.
    expect(play.parse(DOC, doc(`ex:ms "3"^^xsd:decimal`))).not.toHaveProperty("ms");
    expect(play.parse(DOC, doc(`ex:ms "18446744073709551616"^^xsd:integer`))?.ms).toBe(
      "18446744073709551616",
    );
  });

  it("throws on a number instead of clearing the stored value", () => {
    expect(() => play.build(DOC, { ms: 5 })).toThrow(TypeError);
    const store = play.build(DOC, { ms: "5" });
    const w = new play.Wrapper(DOC, store, DataFactory) as unknown as { ms?: unknown };
    expect(() => {
      w.ms = 6;
    }).toThrow(TypeError);
    expect(terms(store, "ms").map((t) => t.value)).toEqual(["5"]);
  });

  it("sorts a set by integer value on read", () => {
    const counts = entity([
      ms({
        name: "counts",
        predicate: `${EX}count`,
        collection: "set",
        maxCount: undefined,
        guards: { sortOnRead: true },
      }),
    ]);
    const store = counts.build(DOC, { counts: ["10", "9", "-2", "100000000000000000001"] });
    expect(counts.parse(DOC, store)?.counts).toEqual(["-2", "9", "10", "100000000000000000001"]);
  });
});

describe("manifest validation of exact xsd:integer", () => {
  it("admits plain xsd:integer and rejects every other integer type", () => {
    expect(() => validateManifest(manifest([ms()]))).not.toThrow();
    for (const local of ["long", "int", "nonNegativeInteger", "positiveInteger", "unsignedLong"])
      expect(() => validateManifest(manifest([ms({ datatype: `${XSD}${local}` })]))).toThrow(
        /requires an xsd:decimal or xsd:integer literal field/,
      );
  });

  it("requires an integer lexical default inside the bounds", () => {
    expect(() => validateManifest(manifest([ms({ default: "0" })]))).not.toThrow();
    expect(() => validateManifest(manifest([ms({ default: "1.5" })]))).toThrow(
      /exact integer lexical string/,
    );
    expect(() => validateManifest(manifest([ms({ default: 1 })]))).toThrow(
      /exact integer lexical string/,
    );
    expect(() => validateManifest(manifest([ms({ default: "-1" })]))).toThrow(
      /default must satisfy the field's bounds/,
    );
  });

  it("keeps the exact-decimal restrictions: no sh:in, hasValue, fractional bound or ordering", () => {
    expect(() => validateManifest(manifest([ms({ in: ["1"] })]))).toThrow(/field.in/);
    expect(() => validateManifest(manifest([ms({ guards: { minInclusive: 0.5 } })]))).toThrow(
      /must be a safe integer/,
    );
    expect(() =>
      validateManifest(
        manifest([
          ms({
            hasValue: {
              term: { kind: "literal", value: "1", datatype: INT },
              severity: "Violation",
            },
          } as Partial<ManifestField>),
        ]),
      ),
    ).toThrow(/hasValue is not supported/);
  });
});
