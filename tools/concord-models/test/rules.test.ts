// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.6
/** The kinds of rules Concord has had since 0.71 and 0.72, from files it wrote (test/fixtures). */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { check, pull } from "../src/release.ts";
import { type Bindings, toCodegenShapes } from "../src/shapes.ts";

const read = (file: string) => readFileSync(new URL(`fixtures/${file}`, import.meta.url), "utf8");
const [L, V, S] = ["loans", "visits", "sheets"].map((name) => `https://example.org/${name}#`);
const people = (also?: string) => ({
  [`${L}borrower`]: { name: "borrower", separate: true as const, ...(also && { also: [also] }) },
  [`${L}guarantor`]: { name: "guarantor", separate: true as const },
});
const place = (more = {}) => ({ [`${V}location`]: { name: "location", ...more } });
const BINDINGS: Record<string, Bindings> = {
  loans: { [`${L}Loan`]: people() },
  visits: {
    [`${V}Event`]: place({ separate: true, links: "http" }),
    [`${V}Trip`]: place({ separate: true }),
    [`${V}Visit`]: place({ separate: true }),
  },
  sheets: { [`${S}Column`]: { [`${S}width`]: "width" } },
};
const convert = (name: string, bindings = BINDINGS[name] ?? {}, change = (ttl: string) => ttl) =>
  toCodegenShapes(change(read(`${name}.shacl.ttl`)), bindings, "");

describe("a release with rules between fields", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "concord-models-"));
    mkdirSync(join(dir, "codegen"));
  });
  afterEach(() => rmSync(dir, { recursive: true }));

  it.each(["loans", "visits", "sheets"])("is pulled and stays checked: %s", async (name) => {
    writeFileSync(
      join(dir, "codegen/concord.json"),
      JSON.stringify({ fields: BINDINGS[name] ?? {} }),
    );
    await pull(dir, async (ending) => read(name + ending));
    expect(() => check(dir)).not.toThrow();
    expect(readFileSync(join(dir, "codegen/shapes.ttl"), "utf8")).toBe(read(`${name}.codegen.ttl`));
    if (name === "loans")
      expect(readFileSync(join(dir, "codegen/ontology.ttl"), "utf8")).toBe(
        read("loans.codegen-ontology.ttl"),
      );
  });

  it("leaves out the classes made for advice, and the notes on them", () => {
    expect(read("loans.ttl")).toContain("v:Loan-should");
    expect(read("loans.codegen-ontology.ttl")).not.toMatch(/Loan-(should|may)/);
  });

  it("keeps every rule between fields, with one message and its strength", () => {
    const made = convert("loans");
    for (const kind of ["lessThan", "lessThanOrEquals", "equals", "disjoint", "xone"])
      expect(made).toContain(`sh:${kind} `);
    expect(made).toContain('sh:message "A loan has to end after it starts."@en');
    expect(made).not.toContain("Ende nach Anfang");
    expect(made).toMatch(/sh:severity sh:Warning/);
  });

  it("says which advice it leaves out", () => {
    expect(convert("loans")).toContain(
      `# Advice beside a must about the same property is not here: ${L}amount on ${L}Loan.`,
    );
  });

  it("refuses a rule about a property with older addresses", () => {
    expect(() => convert("loans", { [`${L}Loan`]: people(`${L}lender`) })).toThrow(/older/);
  });
});

const PREFIXES = `@prefix sh: <http://www.w3.org/ns/shacl#> . @prefix x: <https://example.org/x#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .`;
const X = "https://example.org/x#";
const shape = (body: string, field: object = {}) =>
  toCodegenShapes(
    `${PREFIXES} x:S a sh:NodeShape ; sh:targetClass x:A ; ${body} .`,
    { [`${X}A`]: { [`${X}p`]: { name: "p", ...field } } },
    "",
  );
const property = (rules: string) =>
  `sh:property [ sh:path x:p ; sh:codeIdentifier "p" ; ${rules} ]`;

describe("rules of one property in several shapes", () => {
  it("keeps the shortest maximum length when Concord splits text rules by message", () => {
    const text = property("sh:datatype xsd:string ; sh:maxCount 1 ; sh:maxLength 2000");
    expect(shape(text)).toContain("sh:maxLength 2000");
    const short = property('sh:maxLength 0 ; sh:message "Leave empty."');
    for (const rules of [
      [text, short],
      [short, text],
    ]) {
      const made = shape(rules.join(" ; "));
      expect(made).toContain("sh:maxLength 0");
      expect(made).not.toContain("sh:maxLength 2000");
    }
  });

  it.each([
    '"bogus"',
    '"3000"',
    '"3000"^^xsd:nonNegativeInteger',
    '"3e3"^^xsd:integer',
    '"3000.0"^^xsd:integer',
    '""^^xsd:integer',
    "x:limit",
    "-1",
    "9007199254740992",
  ])("rejects a malformed sh:maxLength %s in either order before combining limits", (value) => {
    const text = property("sh:datatype xsd:string ; sh:maxCount 1 ; sh:maxLength 2000");
    const other = `sh:property [ sh:path x:p ; sh:maxLength ${value} ]`;
    for (const parts of [
      [text, other],
      [other, text],
    ]) {
      expect(() => shape(parts.join(" ; "))).toThrow(/sh:maxLength/);
    }
  });

  it.each([
    "minCount",
    "maxCount",
    "minLength",
    "maxLength",
  ])("rejects multiple sh:%s values on one source even when another supplies a bound", (name) => {
    const repeated = property(`sh:datatype xsd:string ; sh:${name} 5, 20`);
    const other = property(`sh:${name} 8`);
    for (const body of [`${repeated} ; ${other}`, `${other} ; ${repeated}`, repeated]) {
      expect(() => shape(body)).toThrow(`sh:${name}`);
    }
  });

  it("keeps a valid signed integer with leading zeroes when it is the tighter limit", () => {
    const text = property("sh:datatype xsd:string ; sh:maxCount 1 ; sh:maxLength 8");
    const short = property('sh:maxLength "+005"^^xsd:integer');
    expect(shape(`${text} ; ${short}`)).toContain("sh:maxLength +005");
  });

  it("puts the musts together, taking the narrower of two", () => {
    const made = shape(
      [
        property('sh:datatype xsd:string ; sh:minCount 1 ; sh:message "One."'),
        property('sh:maxCount 3 ; sh:message "Three."'),
        property('sh:minCount 2 ; sh:maxCount 5 ; sh:in ( "a" "b" ) ; sh:message "Two."'),
        property('sh:in ( "a" "b" "c" )'),
      ].join(" ; "),
    );
    expect(made.match(/sh:path/g)).toHaveLength(1);
    expect(made).toContain("sh:minCount 2");
    expect(made).toContain("sh:maxCount 3");
    expect(made).toContain('sh:in ("a" "b")');
    expect(made).not.toContain("sh:message");
  });

  it.each([
    ["lists that overlap", 'sh:in ( "a" "b" )', 'sh:in ( "b" "c" )', /neither is part/],
    ["two datatypes", "sh:datatype xsd:string", "sh:datatype xsd:date", /can't be put together/],
  ])("refuses %s", (_, one, other, message) => {
    expect(() => shape(`${property(one)} ; ${property(other)}`)).toThrow(message);
  });

  it("never takes a must for advice beside a strength it doesn't know", () => {
    expect(() =>
      shape(
        `${property("sh:datatype xsd:string ; sh:maxCount 1")} ; ${property("sh:datatype xsd:string ; sh:severity x:Fatal")}`,
      ),
    ).toThrow(/strength/);
  });

  it("keeps advice about a property that has nothing else", () => {
    const made = shape(property("sh:datatype xsd:string ; sh:severity sh:Info"));
    expect(made).toContain("sh:severity sh:Info");
    expect(made).not.toContain("# Advice");
  });
});

describe("values of one kind", () => {
  const some = (kind: string, count: string) =>
    `${property("sh:nodeKind sh:IRI")} ; ${property(`sh:qualifiedValueShape [ ${kind} ] ; ${count}`)}`;

  it("counts them", () => {
    const made = shape(some("sh:class x:B", "sh:qualifiedMinCount 1"));
    expect(made).toMatch(/sh:qualifiedValueShape \[ sh:class <[^>]*#B> \]/);
    expect(made).toContain("sh:qualifiedMinCount 1");
  });

  it("counts links when the things they are to are in other files, but only at least", () => {
    const at = (count: string) => () => shape(some("sh:class x:B", count), { separate: true });
    expect(at("sh:qualifiedMinCount 1")).toThrow(/has no class/);
    expect(() =>
      shape(
        `${property("sh:class x:C")} ; ${property("sh:qualifiedValueShape [ sh:class x:B ] ; sh:qualifiedMaxCount 1")}`,
        { separate: true },
      ),
    ).toThrow(/can't be seen/);
    expect(
      shape(
        `${property("sh:class x:C")} ; ${property("sh:qualifiedValueShape [ sh:class x:B ] ; sh:qualifiedMinCount 1")}`,
        { separate: true },
      ),
    ).toMatch(/sh:qualifiedValueShape \[ sh:nodeKind sh:IRI \]/);
  });

  it("refuses a rule that says one thing twice, instead of keeping the last", () => {
    const dated = (rule: string) =>
      shape(`${property("sh:datatype xsd:date")} ; ${property(rule)}`);
    expect(dated("sh:lessThan x:q")).toContain("sh:lessThan <https://example.org/x#q>");
    expect(() => dated("sh:lessThan x:q, x:r")).toThrow(/more than one lessThan/);
    expect(() => dated("sh:lessThan x:q ; sh:severity sh:Info, sh:Violation")).toThrow(/severity/);
    // A count of nothing in particular says nothing, so it would be lost beside a comparison.
    expect(() => dated("sh:lessThan x:q ; sh:qualifiedMinCount 1")).toThrow(/more than one thing/);
    expect(() => shape(some("sh:class x:B", "sh:qualifiedMaxCount 1, 5"))).toThrow(/MaxCount/);
  });

  it("refuses a kind it can't tell", () => {
    expect(() => shape(some("sh:pattern 'a'", "sh:qualifiedMinCount 1"))).toThrow(/of a kind/);
    expect(() =>
      shape(some("sh:class x:B ; sh:nodeKind sh:IRI", "sh:qualifiedMinCount 1")),
    ).toThrow(/of a kind/);
  });
});

describe("a property that takes a link or text", () => {
  const list = (...parts: string[]) => property(`sh:or ( ${parts.join(" ")} )`);
  const [Link, Class, Text] = [
    "[ sh:nodeKind sh:IRI ]",
    "[ sh:class x:B ]",
    "[ sh:datatype xsd:string ]",
  ] as const;

  it("asks for web addresses on the link only", () => {
    expect(shape(list(Link, Text), { links: "http" })).toMatch(
      /sh:nodeKind sh:IRI;?\s+sh:pattern "\^https\?:\/\/"[^\]]*\] \[ sh:datatype xsd:string \]/,
    );
  });

  it("says what it can't check", () => {
    expect(() => shape(list(Class, Text))).toThrow(/"separate": true/);
    expect(shape(list(Class, Text), { separate: true })).not.toContain("sh:class");
    expect(() => shape(list(Link, "[ sh:datatype xsd:date ]"))).toThrow(/only xsd:string/);
    expect(() => shape(list(Link, Text), { nested: "typed" })).toThrow();
  });
});
