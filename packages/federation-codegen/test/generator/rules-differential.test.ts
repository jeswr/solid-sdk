// AUTHORED-BY Claude Opus 5.6
/**
 * Rules between fields and counts of values, on random records: the generated model has to refuse
 * exactly the records that an ordinary SHACL validator refuses for the ORIGINAL rule. The fields
 * have no cardinality, so a rule is the only thing that can refuse a record.
 */
import { defineModel } from "@jeswr/model-runtime";
import env from "@zazuko/env-node";
import { Parser, Store } from "n3";
import SHACLValidator from "rdf-validate-shacl";
import { describe, expect, it } from "vitest";
import { AdmissionError, type CodegenConfig, generateModel } from "../../src/index.js";

const EX = "https://example.org/t#";
const PREFIXES = `@prefix e: <${EX}> . @prefix sh: <http://www.w3.org/ns/shacl#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> . @prefix owl: <http://www.w3.org/2002/07/owl#> .
@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .\n`;
const date = (text: string) => `"${text}"^^xsd:date`;
const time = (text: string) => `"${text}"^^xsd:dateTime`;
const zeros = "0".repeat(80);

// The validator has no order for INF, years before 0, or a dateTime beside a dateTimeStamp, and
// guesses between times with and without a zone. model-runtime's own tests cover those.
const DATES = ["2026-01-01", "2026-01-02", "2025-12-31"].map(date);
const TIMES = [
  ...["2026-01-01T00:00:00Z", "2026-01-01T02:00:00+02:00", "2025-12-31T24:00:00Z"].map(time),
  ...["2026-01-01T00:00:00.5Z", "2026-01-01T00:00:00.500Z", "2026-01-02T00:00:00-05:00"].map(time),
];
const NUMBERS = [
  ...["1", "1.0", "1.00", "2", "-1.5", "5", "5e0", "0.1", `"5"^^xsd:float`, `"+1.0"^^xsd:decimal`],
  ...[`".5"^^xsd:decimal`, `"05"^^xsd:integer`, `"5"^^xsd:positiveInteger`, `"0.1"^^xsd:double`],
  `"5.${zeros}"^^xsd:decimal`,
  `"99999999999999999999"^^xsd:positiveInteger`,
];
const TEXTS = [`"x"`, `"y"`, `"x"@en`, `"x"@fr`, "5", "<https://example.org/a>", `""`];
const LINKS = ["e:A", "e:B", "e:C", "e:D", "_:z", `"e:A"`];
/** What the links are to: A and the nameless one directly, B through a subclass, D of another class. */
const TYPES = `e:A a e:Kind . e:B a e:Narrow . e:Narrow rdfs:subClassOf e:Kind .
  e:D a e:Other . _:z a e:Kind .`;
/** Field: what its shape asks for, and the values that records are made of (some of other kinds). */
const FIELDS: Record<string, [string, string[]]> = {
  from: ["sh:datatype xsd:date", DATES],
  to: ["sh:datatype xsd:date", DATES],
  zoned: ["sh:datatype xsd:date", [...DATES, date("2026-01-01+14:00"), date("2026-01-01Z")]],
  start: ["sh:datatype xsd:dateTime", TIMES],
  end: ["sh:datatype xsd:dateTime", TIMES],
  least: ["sh:datatype xsd:decimal", NUMBERS],
  most: ["sh:datatype xsd:decimal", NUMBERS],
  size: ["sh:datatype xsd:double", NUMBERS],
  title: ["sh:datatype xsd:string", TEXTS],
  label: ["sh:datatype xsd:string", TEXTS],
  yes: ["sh:datatype xsd:boolean", ["true", "false", `"1"^^xsd:boolean`, `"0"^^xsd:boolean`]],
  link: ["sh:nodeKind sh:IRI", LINKS],
  other: ["sh:nodeKind sh:IRI", LINKS],
};
const ONTOLOGY = `${PREFIXES} e:T a owl:Class ; rdfs:label "T" ; rdfs:comment "T" .
${Object.keys(FIELDS)
  .map(
    (f) => `e:${f} a rdf:Property ; rdfs:label "${f}" ; rdfs:comment "${f}" ; rdfs:domain e:T ;
      rdfs:range rdfs:Resource .`,
  )
  .join("\n")}`;
const SHAPE = `${PREFIXES} e:TShape a sh:NodeShape ; sh:targetClass e:T .
${Object.entries(FIELDS)
  .map(([f, [asks]]) => `e:TShape sh:property [ sh:path e:${f} ; ${asks} ] .`)
  .join("\n")}`;
const config: CodegenConfig = {
  shapesBase: `${EX}generated-`,
  prefixes: { e: EX },
  entities: [{ name: "T", targetClass: `${EX}T`, subject: { convention: "self" } }],
};
const generate = (rule: string) =>
  generateModel({
    ontologyTtl: ONTOLOGY,
    shapesTtl: SHAPE + rule,
    config,
    admissionNamespace: EX,
  });

const property = (says: string) => `e:TShape sh:property [ ${says} ] .`;
const node = (says: string) => `e:Rule a sh:NodeShape ; sh:targetClass e:T ; ${says} .`;
const given = (f: string) => `[ sh:path e:${f} ; sh:minCount 1 ]`;
const absent = (f: string) => `[ sh:path e:${f} ; sh:maxCount 0 ]`;
const is = (n: string) => `sh:minInclusive ${n} ; sh:maxInclusive ${n}`;

const RULES: [string, string][] = [
  ...["lessThan", "lessThanOrEquals"].flatMap((relation) =>
    ["from to", "start end", "least most", "least size"].map((pair): [string, string] => {
      const [a, b] = pair.split(" ");
      return [`${a} ${relation} ${b}`, property(`sh:path e:${a} ; sh:${relation} e:${b}`)];
    }),
  ),
  ...["equals", "disjoint"].flatMap((relation) =>
    ["from to", "least most", "title label", "link other"].map((pair): [string, string] => {
      const [a, b] = pair.split(" ");
      return [`${a} ${relation} ${b}`, property(`sh:path e:${a} ; sh:${relation} e:${b}`)];
    }),
  ),
  ...[
    ...["link|sh:class e:Kind", "link|sh:nodeKind sh:IRI", "link|sh:nodeKind sh:BlankNodeOrIRI"],
    ...["least|sh:datatype xsd:decimal", "least|sh:datatype xsd:positiveInteger"],
    ...[
      "zoned|sh:datatype xsd:date",
      "start|sh:datatype xsd:dateTime",
      "title|sh:datatype xsd:string",
    ],
  ].flatMap((kind) =>
    ["sh:qualifiedMinCount 1", "sh:qualifiedMinCount 1 ; sh:qualifiedMaxCount 1"].map(
      (count): [string, string] => {
        const [f, test] = kind.split("|");
        return [
          `${f} counts ${test} ${count}`,
          property(`sh:path e:${f} ; sh:qualifiedValueShape [ ${test} ] ; ${count}`),
        ];
      },
    ),
  ),
  ["exactly one", node(`sh:xone ( ${given("from")} ${given("least")} ${given("link")} )`)],
  [
    "at most one",
    node(`sh:or ( [ sh:property ${absent("from")}, ${absent("least")} ]
      [ sh:property ${absent("from")}, ${absent("link")} ]
      [ sh:property ${absent("least")}, ${absent("link")} ] )`),
  ],
  ...["least", "size"].flatMap((f): [string, string][] => [
    [
      `when ${f} is 5`,
      node(`sh:or ( [ sh:not [ sh:path e:${f} ; sh:qualifiedMinCount 1 ;
        sh:qualifiedValueShape [ ${is("5")} ] ] ] ${given("from")} )`),
    ],
    [
      `${f} is 5 or 1`,
      node(`sh:or ( [ sh:path e:${f} ; sh:minCount 1 ;
        sh:or ( [ ${is("5")} ] [ ${is("1")} ] ) ] ${given("from")} )`),
    ],
  ]),
  [
    "a list of terms, however a boolean is written",
    node(`sh:xone ( [ sh:path e:yes ; sh:minCount 1 ; sh:in ( true "1"^^xsd:boolean ) ]
      [ sh:path e:link ; sh:minCount 1 ; sh:in ( e:A e:B ) ]
      [ sh:not [ sh:path e:title ; sh:maxCount 1 ; sh:datatype xsd:string ] ] )`),
  ],
];

/** The same numbers in every run. */
function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((state / 0x80000000) * below);
  };
}

describe("rules agree with a SHACL validator on random records", () => {
  it.each(RULES)("%s", async (_, rule) => {
    const T = defineModel(generate(rule).manifest).entities.T;
    const factory = env as unknown as { dataset(quads: unknown[]): never };
    const target = "e:TShape a sh:NodeShape ; sh:targetClass e:T .";
    const original = factory.dataset(new Parser().parse(`${PREFIXES} ${target} ${rule}`));
    const validator = new SHACLValidator(original, { factory: env as never });
    const fields = Object.keys(FIELDS).filter((f) => new RegExp(`e:${f}\\b`).test(rule));
    const next = random(rule.length);
    let refused = 0;
    for (let i = 0; i < 200; i++) {
      const says = fields.map((f) => {
        const values = FIELDS[f]?.[1] ?? [];
        const some = new Set(
          Array.from(
            { length: [0, 1, 1, 1, 2, 3][next(6)] ?? 0 },
            () => values[next(values.length)],
          ),
        );
        return some.size ? `; e:${f} ${[...some].join(", ")}` : "";
      });
      const record = `e:r a e:T ${says.join(" ")} .`;
      const quads = new Parser().parse(`${PREFIXES} ${record} ${TYPES}`);
      const { conforms } = await validator.validate(factory.dataset(quads));
      if (!conforms) refused++;
      expect(T?.parse(`${EX}r`, new Store(quads)) !== undefined, record).toBe(conforms);
    }
    expect(refused).toBeGreaterThan(0);
    expect(refused).toBeLessThan(200);
  });
});

describe("a test of a value that asks for more than one thing", () => {
  // An upper bound without a lower one used to be read as no test at all, or lost beside another.
  it.each([
    ["a bound beside a count", "sh:minCount 1 ; sh:maxInclusive 5"],
    ["a bound beside a list", "sh:minCount 1 ; sh:in ( 5.5 6.5 ) ; sh:maxInclusive 6"],
    ["a bound beside a datatype", "sh:minCount 1 ; sh:datatype xsd:decimal ; sh:maxInclusive 6"],
    [
      "a bound beside a list, in a count",
      "sh:qualifiedMinCount 1 ; sh:qualifiedValueShape [ sh:in ( 5.5 6.5 ) ; sh:maxInclusive 6 ]",
    ],
  ])("is refused: %s", (_, says) => {
    const rule = node(`sh:or ( [ sh:path e:least ; ${says} ] ${given("from")} )`);
    expect(() => generate(rule)).toThrow(AdmissionError);
  });

  it("is refused in a count of its own", () => {
    const rule = property(
      "sh:path e:least ; sh:qualifiedMinCount 1 ; sh:qualifiedValueShape [ sh:datatype xsd:decimal ; sh:maxInclusive 6 ]",
    );
    expect(() => generate(rule)).toThrow(AdmissionError);
  });
});
