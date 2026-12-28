// AUTHORED-BY Claude Opus 5.6
/**
 * Rules between the fields of a record, link-or-text fields and counts of one kind of value, from
 * two ontologies as Concord writes them (tools/concord-models/test/fixtures). Each record is also
 * checked by an ordinary SHACL validator, on the shapes this generator emits.
 */
import { readFileSync } from "node:fs";
import {
  defineModel,
  type EntityData,
  type ManifestEntity,
  type ModelEntity,
} from "@jeswr/model-runtime";
import { createRdfEngine } from "@jeswr/rdf-engine/node";
import { DataFactory, Parser, Store } from "n3";
import { afterAll, describe, expect, it } from "vitest";
import { AdmissionError, generateModel } from "../../src/index.js";

const FIXTURES = new URL("../../../../tools/concord-models/test/fixtures/", import.meta.url);
const read = (file: string) => readFileSync(new URL(file, FIXTURES), "utf8");
const URL_ = "https://pod.example/loan";

function generate(
  name: "loans" | "visits" | "sheets",
  entities: string[],
  change = (ttl: string) => ttl,
) {
  const ns = `https://example.org/${name}#`;
  return generateModel({
    ontologyTtl: read(name === "loans" ? "loans.codegen-ontology.ttl" : `${name}.ttl`),
    shapesTtl: change(read(`${name}.codegen.ttl`)),
    config: {
      shapesBase: `https://example.org/${name}/generated#`,
      prefixes: { v: ns },
      entities: entities.map((entity) => ({
        name: entity,
        targetClass: ns + entity,
        subject: { convention: "self" as const },
      })),
    },
    admissionNamespace: ns,
  });
}
const L = "https://example.org/loans#";
const loans = generate("loans", ["Loan", "Person"]);
const Loan = defineModel(loans.manifest).entities.Loan as ModelEntity;
const shapesOf = (made: typeof loans) => made.artifacts["shapes.ttl"] ?? "";
const engine = createRdfEngine();
afterAll(() => engine.dispose());
const record = (says: string) =>
  new Store(
    new Parser().parse(
      `@prefix v: <${L}> . @prefix xsd: <http://www.w3.org/2001/XMLSchema#> .
       <${URL_}> a v:Loan ; v:borrower <https://pod.example/ann> ${says} .`,
    ),
  );

/** What a loan says, and whether every must holds. */
const CASES: [string, string, boolean][] = [
  ["one way to be reached", `; v:email "a"`, false], // signed at isn't given, so open must be no
  ["the least that is right", `; v:email "a" ; v:open false`, true],
  ["yes and no spelt as digits", `; v:email "a" ; v:open "0"^^xsd:boolean`, true],
  ["no way to be reached", `; v:open false`, false],
  ["two of at most one", `; v:phone "1" ; v:post "p" ; v:open false`, false],
  ["one of at most one", `; v:phone "1" ; v:open false`, true],
  [
    "a start before the end",
    `; v:email "a" ; v:open false ; v:startDate "2026-01-01"^^xsd:date ; v:endDate "2026-01-02"^^xsd:date`,
    true,
  ],
  [
    "a start on the day of the end",
    `; v:email "a" ; v:open false ; v:startDate "2026-01-01"^^xsd:date ; v:endDate "2026-01-01"^^xsd:date`,
    false,
  ],
  [
    "a start with no end",
    `; v:email "a" ; v:open false ; v:startDate "2026-01-01"^^xsd:date`,
    true,
  ],
  ["as much as the limit", `; v:email "a" ; v:open false ; v:amount 5.0 ; v:limit 5.00`, true],
  ["more than the limit", `; v:email "a" ; v:open false ; v:amount 5.01 ; v:limit 5.0`, false],
  [
    "a guarantor who borrows",
    `; v:email "a" ; v:open false ; v:guarantor <https://pod.example/ann>`,
    false,
  ],
  [
    "another guarantor",
    `; v:email "a" ; v:open false ; v:guarantor <https://pod.example/bo>`,
    true,
  ],
  ["closed with no date", `; v:email "a" ; v:open false ; v:status v:closed`, false],
  [
    "closed, with a date",
    `; v:email "a" ; v:open false ; v:status v:closed ; v:closedOn "2026-01-01"^^xsd:date`,
    true,
  ],
  ["active with no date", `; v:email "a" ; v:open false ; v:status v:active`, true],
  [
    "open, with a closing date",
    `; v:email "a" ; v:signedAt "2026-01-01T00:00:00Z"^^xsd:dateTime ; v:open true ; v:closedOn "2026-01-01"^^xsd:date`,
    false,
  ],
  ["five and active", `; v:email "a" ; v:open false ; v:count 5 ; v:status v:active`, true],
  ["five, written otherwise", `; v:email "a" ; v:open false ; v:count "+05"^^xsd:integer`, false],
  [
    "five and lapsed",
    `; v:email "a" ; v:open false ; v:count 5 ; v:closedOn "2026-01-01"^^xsd:date ; v:status v:lapsed`,
    false,
  ],
  ["six and no status", `; v:email "a" ; v:open false ; v:count 6`, true],
  // Advice: email the same as post, and exactly one way to be reached.
  ["advice not followed", `; v:email "a" ; v:post "b" ; v:open false`, true],
];

describe("rules between fields", () => {
  it.each(CASES)("reads a loan with %s as SHACL does", async (_, says, right) => {
    const store = record(says);
    expect(Loan.parse(URL_, store) !== undefined).toBe(right);
    const report = await engine.validate([...store], shapesOf(loans));
    const broken = report.results.filter((r) => !/#(Warning|Info)$/.test(r.severity ?? ""));
    expect(broken.length === 0).toBe(right);
  });

  const good: EntityData = { borrower: ["https://pod.example/ann"], email: "a", open: false };
  const day = (n: number) => new Date(Date.UTC(2026, 0, n));
  it("builds what keeps the rules, and throws with the rule's own words for the rest", () => {
    const data = { ...good, startDate: day(1), endDate: day(2) };
    expect(Loan.parse(URL_, Loan.build(URL_, data))).toEqual(data);
    let error: Error | undefined;
    try {
      Loan.build(URL_, { ...data, endDate: day(1) });
    } catch (caught) {
      error = caught as Error;
    }
    expect(error).toBeInstanceOf(TypeError);
    expect(error?.message).toMatch(/^entity Loan violates invariant /);
    expect(error?.cause).toMatchObject({ message: "A loan has to end after it starts." });
    expect(() => Loan.build(URL_, { ...good, status: [`${L}closed`] })).toThrow(/when-status/);
    expect(() => Loan.build(URL_, { ...good, email: undefined })).toThrow(/atLeastOne/);
    // Advice alone never stops a write.
    expect(() => Loan.build(URL_, { ...good, post: "b" })).not.toThrow();
  });

  it("leaves a record as it was when a change to it would break a rule", () => {
    const store = Loan.build(URL_, { ...good, startDate: day(1), endDate: day(2) });
    const before = store.size;
    const loan = new Loan.Wrapper(URL_, store, DataFactory) as unknown as Record<string, unknown>;
    expect(() => {
      loan.endDate = day(1);
    }).toThrow(/violates invariant/);
    expect(store.size).toBe(before);
    expect(loan.endDate).toEqual(day(2));
    loan.endDate = day(5);
    expect(loan.endDate).toEqual(day(5));
  });

  it.each([
    [
      "a comparison mixed with a field's own rules",
      "sh:lessThan v:endDate;",
      "sh:lessThan v:endDate ; sh:minCount 1 ;",
    ],
    ["dates that are compared with numbers", "sh:lessThan v:endDate;", "sh:lessThan v:amount ;"],
    ["a property compared with itself", "sh:lessThan v:endDate;", "sh:lessThan v:startDate ;"],
    ["a property the record doesn't have", "sh:lessThan v:endDate;", "sh:lessThan v:nothing ;"],
    [
      "two comparisons in one",
      "sh:lessThan v:endDate;",
      "sh:lessThan v:endDate ; sh:disjoint v:endDate ;",
    ],
  ])("refuses %s", (_, from, to) => {
    const full = (text: string) => text.replaceAll(/v:(\w+)/g, `<${L}$1>`);
    expect(() =>
      generate("loans", ["Loan", "Person"], (ttl) => {
        expect(ttl).toContain(full(from));
        return ttl.replace(full(from), full(to));
      }),
    ).toThrow(AdmissionError);
  });

  it("reports exactly one of several beside the rest of a shape it can't read", () => {
    const said = () =>
      generate("loans", ["Loan", "Person"], (ttl) =>
        ttl.replaceAll(/sh:xone /g, "sh:closed true ; sh:xone "),
      );
    expect(said).toThrow(/sh:?.*closed: no runtime projection/);
    expect(said).toThrow(/xone: no runtime projection/);
  });

  it("counts values of one kind, and says so about data that has too few", () => {
    const made = generate("loans", ["Loan", "Person"], (ttl) =>
      ttl.replace(
        `<${L.replace("#", "/shapes#")}PersonShape> a sh:NodeShape;`,
        `<${L.replace("#", "/shapes#")}LoanShape> sh:property [ sh:path <${L}guarantor> ;
           sh:qualifiedValueShape [ sh:class <${L}Person> ] ; sh:qualifiedMinCount 1 ] .
         $&`,
      ),
    );
    const Counted = defineModel(made.manifest).entities.Loan as ModelEntity;
    const says = `; v:email "a" ; v:open false ; v:guarantor <https://pod.example/bo>`;
    expect(Counted.parse(URL_, record(says))).toBeUndefined();
    expect(
      Counted.parse(URL_, record(`${says} . <https://pod.example/bo> a v:Person`)),
    ).toBeDefined();
    expect(Loan.parse(URL_, record(says))).toBeDefined();
  });
});

describe("a property that takes a link or text", () => {
  const V = "https://example.org/visits#";
  const visits = generate("visits", ["Event", "Place", "Poster", "Trip", "Visit", "Walk"]);
  const model = defineModel(visits.manifest).entities as Record<string, ModelEntity>;
  const { Event, Trip, Walk } = model as { [name: string]: ModelEntity } & Record<
    "Event" | "Trip" | "Walk",
    ModelEntity
  >;
  const about = (type: string, says: string) =>
    new Store(new Parser().parse(`@prefix v: <${V}> . <${URL_}> a v:${type} ; ${says} .`));

  it("has a typed union in the generated types", () => {
    expect(visits.artifacts["model.d.ts"]).toContain(
      `"location"?: { iri: string } | { text: string };`,
    );
    expect(visits.artifacts["model.d.ts"]).toContain(
      `"location"?: ({ iri: string } | { text: string })[];`,
    );
    expect(visits.artifacts["model.d.ts"]).toContain(
      `readonly "location": Set<{ iri: string } | { text: string }>;`,
    );
  });

  it.each([
    ["a link", { iri: "https://pod.example/hall" }],
    ["text", { text: "The village hall" }],
    ["text that looks like a link", { text: "https://pod.example/hall" }],
  ])("writes and reads %s as what it is", async (_, location) => {
    const store = Event.build(URL_, { location });
    expect(store.getObjects(URL_, `${V}location`, null)[0]?.termType).toBe(
      "iri" in location ? "NamedNode" : "Literal",
    );
    expect(Event.parse(URL_, store)).toEqual({ location });
    const report = await engine.validate([...store], shapesOf(visits));
    expect(report.conforms).toBe(true);
  });

  it.each([
    ["neither", {}],
    ["both", { iri: "https://pod.example/hall", text: "Hall" }],
    ["a bare string", "Hall"],
    ["a link that isn't to the web, where only those are taken", { iri: "javascript:alert(1)" }],
    ["an address that can't be written", { iri: "not an address" }],
  ])("drops %s, like any other value that doesn't fit its field", (_, location) => {
    expect(Event.parse(URL_, Event.build(URL_, { location }))).toEqual({});
  });

  it("reads neither numbers, text in a language, nor nodes without an address", () => {
    for (const value of ["5", `"Halle"@de`, "[]"])
      expect(Event.parse(URL_, about("Event", `v:location ${value}`))).toEqual({});
    // Where one is needed, the record is refused.
    expect(Walk.parse(URL_, about("Walk", "v:location 5"))).toBeUndefined();
    expect(Walk.parse(URL_, about("Walk", `v:location "The hills"`))).toEqual({
      location: [{ text: "The hills" }],
    });
  });

  it("keeps several, compares them by value, and can take one away", () => {
    const both = [{ iri: "https://pod.example/hall" }, { text: "Hall" }];
    const store = Trip.build(URL_, { location: [...both, { text: "Hall" }] });
    expect(Trip.parse(URL_, store)).toEqual({ location: both });
    const trip = new Trip.Wrapper(URL_, store, DataFactory) as unknown as { location: Set<object> };
    expect(trip.location.has({ text: "Hall" })).toBe(true);
    expect(trip.location.has({ iri: "Hall" })).toBe(false);
    expect(trip.location.delete({ text: "Hall" })).toBe(true);
    expect([...trip.location]).toEqual([both[0]]);
    trip.location.add({ text: "Gate" });
    expect(trip.location.size).toBe(2);
  });

  it.each([
    [
      "a third kind",
      "( [ sh:nodeKind sh:IRI ] [ sh:datatype xsd:string ] [ sh:datatype xsd:date ] )",
    ],
    ["dates", "( [ sh:nodeKind sh:IRI ] [ sh:datatype xsd:date ] )"],
    ["two kinds of text", "( [ sh:datatype xsd:string ] [ sh:datatype xsd:date ] )"],
    ["a class", "( [ sh:class <https://example.org/visits#Place> ] [ sh:datatype xsd:string ] )"],
    [
      "another rule on one",
      "( [ sh:nodeKind sh:IRI ] [ sh:datatype xsd:string ; sh:maxLength 4 ] )",
    ],
  ])("refuses alternatives with %s", (_, list) => {
    expect(() =>
      generate("visits", ["Event", "Place", "Poster", "Trip", "Visit", "Walk"], (ttl) =>
        ttl.replace(/\(\[ sh:nodeKind sh:IRI \] \[ sh:datatype xsd:string \]\)/, list),
      ),
    ).toThrow(AdmissionError);
  });
});

describe("a list of datatypes as values", () => {
  const S = "https://example.org/sheets#";
  const Xsd = "http://www.w3.org/2001/XMLSchema#";
  // From an ontology that says it has no licence, with a code list in an order of its own.
  const sheets = generate("sheets", ["Column"]);
  const Column = (defineModel(sheets.manifest).entities as Record<string, ModelEntity>)
    .Column as ModelEntity;

  it("is a closed set of addresses", () => {
    const good = { valueType: `${Xsd}date`, width: `${S}wide` };
    const store = Column.build(URL_, good);
    expect(store.getObjects(URL_, `${S}valueType`, null)[0]).toEqual(
      DataFactory.namedNode(`${Xsd}date`),
    );
    expect(Column.parse(URL_, store)).toEqual(good);
    const of = (value: string) =>
      new Store(new Parser().parse(`<${URL_}> a <${S}Column> ; <${S}valueType> ${value} .`));
    expect(Column.parse(URL_, of(`<${Xsd}date>`))).toBeDefined();
    // Another datatype, and the address as text, are not on the list.
    expect(Column.parse(URL_, of(`<${Xsd}boolean>`))).toBeUndefined();
    expect(Column.parse(URL_, of(`"${Xsd}date"`))).toBeUndefined();
  });

  it("keeps the codes in the order their editors chose", () => {
    const [column] = sheets.manifest.entities as ManifestEntity[];
    const width = column?.fields.find((f) => f.name === "width");
    expect(width?.in).toEqual([`${S}narrow`, `${S}medium`, `${S}wide`]);
  });
});
