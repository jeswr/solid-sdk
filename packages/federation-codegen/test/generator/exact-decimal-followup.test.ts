// AUTHORED-BY Claude Fable 5.2
/**
 * Follow-ups to the exact xsd:decimal mapping and the `^[A-Z]{3}$` pattern (bead
 * sst-gpr1): integer bounds, value ordering, defaults / enumerations checked against
 * the pattern at generation time, and closed codegen-config keys.
 */

import { defineModel } from "@jeswr/model-runtime";
import { describe, expect, it } from "vitest";
import { validateConfig } from "../../src/config.js";
import { type CodegenConfig, type FieldConfig, generateModel } from "../../src/index.js";
import { flat } from "../helpers.js";

const EX = "https://ex.test/";
const DOC = `${EX}doc`;
const H = `@prefix ex: <${EX}> .
@prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .`;

const ontologyTtl = `${H}
ex:Price a owl:Class ; rdfs:label "Price" ; rdfs:comment "A price." .
ex:amount a owl:DatatypeProperty ; rdfs:label "amount" ; rdfs:comment "Amount." ; rdfs:domain ex:Price ; rdfs:range xsd:decimal .
ex:part a owl:DatatypeProperty ; rdfs:label "part" ; rdfs:comment "Part." ; rdfs:domain ex:Price ; rdfs:range xsd:decimal .
ex:currency a owl:DatatypeProperty ; rdfs:label "currency" ; rdfs:comment "Currency." ; rdfs:domain ex:Price ; rdfs:range xsd:string .`;

interface ShapeOpts {
  amountExtra?: string;
  currencyExtra?: string;
}
const shapesTtl = (o: ShapeOpts = {}) => `${H}
ex:PriceShape a sh:NodeShape ; sh:targetClass ex:Price ;
  sh:property [ sh:path ex:amount ; sh:name "amount" ; sh:datatype xsd:decimal ; sh:maxCount 1 ${o.amountExtra ?? ""} ] ;
  sh:property [ sh:path ex:part ; sh:name "parts" ; sh:datatype xsd:decimal ] ;
  sh:property [ sh:path ex:currency ; sh:name "currency" ; sh:datatype xsd:string ; sh:maxCount 1 ;
    sh:pattern "^[A-Z]{3}$" ${o.currencyExtra ?? ""} ] .`;

const config = (fields?: Record<string, FieldConfig>): CodegenConfig => ({
  shapesBase: `${EX}shapes/`,
  prefixes: { ex: EX },
  entities: [
    {
      name: "Price",
      targetClass: `${EX}Price`,
      subject: { convention: "self" },
      ...(fields ? { fields } : {}),
    },
  ],
});
const generate = (cfg: CodegenConfig, o?: ShapeOpts) =>
  generateModel({ ontologyTtl, shapesTtl: shapesTtl(o), config: cfg, admissionNamespace: EX });
const priceOf = (cfg: CodegenConfig, o?: ShapeOpts) => {
  const result = generate(cfg, o);
  const entity = defineModel(result.manifest).entities.Price;
  if (!entity) throw new Error("missing Price");
  const fields = flat(result.manifest.entities[0]).fields;
  return { result, entity, fields };
};
const EXACT = { amount: { decimal: "exact" } } as const;

describe("pr576 F3 — exact decimals project safe-integer bounds", () => {
  const bounds = { amountExtra: "; sh:minInclusive 0 ; sh:maxInclusive 100" };

  it("compiles the bounds into shape-derived guards that pass fidelity", () => {
    const { result, fields } = priceOf(config(EXACT), bounds);
    expect(fields.find((f) => f.name === "amount")).toMatchObject({
      decimal: "exact",
      guards: { minInclusive: 0, maxInclusive: 100 },
    });
    expect(result.artifacts["model.d.ts"]).toContain('"amount"?: string;');
    expect(result.artifacts["shapes.ttl"]).toContain("sh:minInclusive");
  });

  it("the generated model enforces them on exact lexicals", () => {
    const { entity } = priceOf(config(EXACT), bounds);
    for (const v of ["0", "0.00", "100.00", "99.999999999999999999"]) {
      const store = entity.build(DOC, { amount: v });
      expect(store.getQuads(DOC, `${EX}amount`, null, null).map((q) => q.object.value)).toEqual([
        v,
      ]);
      expect(entity.parse(DOC, store)).toMatchObject({ amount: v });
    }
    for (const v of ["-0.01", "-5.00", "100.01", "100.000000000000000000001"])
      expect(entity.build(DOC, { amount: v }).getQuads(DOC, `${EX}amount`, null, null)).toEqual([]);
  });

  it.each([
    "; sh:minInclusive 0.5",
    "; sh:maxInclusive 99.99",
  ])("still rejects the non-integer bound %s", (amountExtra) => {
    expect(() => generate(config(EXACT), { amountExtra })).toThrow(
      /can only project safe-integer numeric bounds/,
    );
  });

  it("leaves the number mapping's fractional bounds alone", () => {
    const { fields } = priceOf(config(), { amountExtra: "; sh:minInclusive 0.5" });
    expect(fields.find((f) => f.name === "amount")?.guards).toMatchObject({ minInclusive: 0.5 });
  });

  it("rejects an exact default outside the bounds", () => {
    expect(() =>
      generate(config({ amount: { decimal: "exact", default: "-1.00" } }), bounds),
    ).toThrow(/default must satisfy the field's bounds/);
  });
});

describe("pr576 F5 — sortOnRead on an exact set orders by value", () => {
  it("sorts numerically, not lexicographically", () => {
    const { entity } = priceOf(config({ parts: { decimal: "exact", sortOnRead: true } }));
    const store = entity.build(DOC, { parts: ["10.00", "9.00", "-1", "+2"] });
    expect(entity.parse(DOC, store)?.parts).toEqual(["-1", "+2", "9.00", "10.00"]);
  });
});

describe("pr576 F4 — the string pattern is checked against default and sh:in", () => {
  it.each(["usd", "US", "USDX"])("rejects the config default %j at generation", (value) => {
    expect(() =>
      generate(config({ currency: { default: value, materializeDefault: true } })),
    ).toThrow(/field.default must match the field's stringPattern/);
  });

  it("rejects a sh:in member outside the pattern", () => {
    expect(() => generate(config(), { currencyExtra: '; sh:in ( "usd" "USD" )' })).toThrow(
      /field.in members must match the field's stringPattern/,
    );
  });

  it("accepts a matching default and enumeration", () => {
    const { entity } = priceOf(config({ currency: { default: "USD", materializeDefault: true } }), {
      currencyExtra: '; sh:in ( "EUR" "USD" )',
    });
    const store = entity.build(DOC, {});
    expect(store.getQuads(DOC, `${EX}currency`, null, null).map((q) => q.object.value)).toEqual([
      "USD",
    ]);
  });
});

describe("pr576 F6 — the codegen config is a closed vocabulary", () => {
  const withField = (fieldConfig: object) =>
    config({ amount: fieldConfig } as Record<string, FieldConfig>);

  it.each([
    "decimals",
    "Decimal",
    "sort",
    "rename",
  ])("rejects the unknown field key %j instead of ignoring it", (key) => {
    const cfg = withField({ [key]: "exact" });
    expect(() => validateConfig(cfg)).toThrow(
      new RegExp(`entity Price field amount has unknown key "${key}"`),
    );
    expect(() => generate(cfg)).toThrow(TypeError);
  });

  it("rejects unknown top-level, entity and subject keys", () => {
    const base = config(EXACT);
    expect(() => validateConfig({ ...base, shapeBase: "x" } as unknown as CodegenConfig)).toThrow(
      /codegen config has unknown key "shapeBase"/,
    );
    const entity = base.entities[0] as object;
    expect(() =>
      validateConfig({
        ...base,
        entities: [{ ...entity, feilds: {} }],
      } as unknown as CodegenConfig),
    ).toThrow(/entity Price has unknown key "feilds"/);
    expect(() =>
      validateConfig({
        ...base,
        entities: [{ ...entity, subject: { convention: "self", fragment: "it" } }],
      } as unknown as CodegenConfig),
    ).toThrow(/entity Price subject has unknown key "fragment"/);
  });

  it("rejects unknown composite, node and node-field keys", () => {
    const composite = (extra: object, node: object = {}, field: object = {}) =>
      ({
        ...config(),
        entities: [
          {
            name: "Doc",
            kind: "composite",
            root: "price",
            nodes: {
              price: {
                targetClass: `${EX}Price`,
                fragment: "it",
                fields: { amount: { rename: "total", decimal: "exact", ...field } },
                ...node,
              },
            },
            ...extra,
          },
        ],
      }) as unknown as CodegenConfig;
    expect(() => validateConfig(composite({}))).not.toThrow();
    expect(() => validateConfig(composite({ subject: {} }))).toThrow(
      /entity Doc has unknown key "subject"/,
    );
    expect(() => validateConfig(composite({}, { link: {} }))).toThrow(
      /entity Doc node price has unknown key "link"/,
    );
    expect(() => validateConfig(composite({}, {}, { decimals: "exact" }))).toThrow(
      /entity Doc node price field amount has unknown key "decimals"/,
    );
  });

  it("accepts every documented key and the top-level $comment", () => {
    const cfg = {
      ...config({
        amount: { decimal: "exact", default: "0.00", materializeDefault: true },
        parts: { decimal: "exact", sortOnRead: true },
        currency: { requiredFailClosed: false },
      }),
      ...Object.fromEntries([["$comment", "free text"]]),
    } as unknown as CodegenConfig;
    expect(() => generate(cfg)).not.toThrow();
  });

  it("rejects a value of the wrong shape where an object belongs", () => {
    const base = config();
    const flat = { name: "X", targetClass: `${EX}Price`, subject: { convention: "self" } };
    const node = { targetClass: `${EX}Price`, fragment: "it" };
    const composite = { name: "X", kind: "composite", root: "a" };
    for (const [entities, message] of [
      [undefined, "entities must be an array"],
      [{}, "entities must be an array"],
      [[null], "entity 0 must be an object"],
      [[[]], "entity 0 must be an object"],
      [[{ ...flat, subject: "self" }], "entity X subject must be an object"],
      [[{ ...flat, subject: undefined }], "entity X subject must be an object"],
      [[{ ...flat, subject: ["self"] }], "entity X subject must be an object"],
      [[{ ...flat, fields: [] }], "entity X fields must be an object"],
      [[{ ...flat, fields: null }], "entity X fields must be an object"],
      [[{ ...flat, fields: { a: 1 } }], "entity X field a must be an object"],
      [[{ ...flat, fields: { a: null } }], "entity X field a must be an object"],
      // The array form would otherwise generate the lossy number mapping silently.
      [[{ ...flat, fields: { amount: [{ decimal: "exact" }] } }], "field amount must be an object"],
      [[composite], "entity X nodes must be an object"],
      [[{ ...composite, nodes: [] }], "entity X nodes must be an object"],
      [[{ ...composite, nodes: { a: null } }], "entity X node a must be an object"],
      [[{ ...composite, nodes: { a: [node] } }], "entity X node a must be an object"],
      [
        [{ ...composite, nodes: { a: { ...node, fields: [] } } }],
        "node a fields must be an object",
      ],
      [
        [{ ...composite, nodes: { a: { ...node, fields: { t: [{ rename: "u" }] } } } }],
        "node a field t must be an object",
      ],
      [
        [{ ...composite, nodes: { a: { ...node, links: ["b"] } } }],
        "node a links must be an object",
      ],
      [
        [{ ...composite, nodes: { a: { ...node, links: { x: 5 } } } }],
        'node a links "x" must be a string',
      ],
    ] as const)
      expect(
        () => validateConfig({ ...base, entities } as unknown as CodegenConfig),
        message,
      ).toThrow(message);
  });

  it("refuses prefixes that are not a map of strings", () => {
    for (const [prefixes, message] of [
      [[1], "prefixes must be an object"],
      [{ ex: 1 }, 'prefixes "ex" must be a string'],
    ] as const)
      expect(
        () => validateConfig({ ...config(), prefixes } as unknown as CodegenConfig),
        message,
      ).toThrow(message);
  });

  it("admits absent optional objects and an undefined field config", () => {
    const base = config();
    for (const entities of [
      [{ name: "X", targetClass: `${EX}Price`, subject: { convention: "self" } }],
      [
        {
          name: "X",
          targetClass: `${EX}Price`,
          subject: { convention: "self" },
          fields: { a: undefined },
        },
      ],
      [
        {
          name: "X",
          kind: "composite",
          root: "a",
          nodes: { a: { targetClass: `${EX}Price`, fragment: "it", links: {} } },
        },
      ],
    ])
      expect(() => validateConfig({ ...base, entities } as unknown as CodegenConfig)).not.toThrow();
  });

  it("generates nothing for an array-valued field config", () => {
    const cfg = config();
    (cfg.entities[0] as unknown as { fields: Record<string, unknown> }).fields = {
      amount: [{ decimal: "exact" }],
    };
    expect(() => generate(cfg)).toThrow("field amount must be an object");
  });
});
