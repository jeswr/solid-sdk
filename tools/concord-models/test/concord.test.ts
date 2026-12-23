// AUTHORED-BY Claude Opus 5.6
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { check, pull, sync } from "../src/release.ts";
import { type Bindings, toCodegenShapes } from "../src/shapes.ts";

const PREFIXES = `@prefix sh: <http://www.w3.org/ns/shacl#> . @prefix x: <https://example.org/x#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> . @prefix owl: <http://www.w3.org/2002/07/owl#> .`;
const shape = (rules: string) =>
  `${PREFIXES} x:S a sh:NodeShape ; sh:targetClass x:A ; sh:property [ sh:path x:p ; sh:codeIdentifier "p" ; ${rules} ] .`;
const X = "https://example.org/x#";
const convert = (rules: string, bindings: Bindings = {}) =>
  toCodegenShapes(shape(rules), bindings, "");

describe("shapes", () => {
  it("names a field as the app does, or as Concord does", () => {
    expect(convert("sh:maxCount 1")).toContain('sh:name "p"');
    expect(convert("sh:maxCount 1", { [`${X}A`]: { [`${X}p`]: "title" } })).toContain(
      'sh:name "title"',
    );
  });

  it("takes the datatype the others are derived from", () => {
    const types = "sh:or ( [ sh:datatype xsd:dateTime ] [ sh:datatype xsd:dateTimeStamp ] )";
    expect(convert(types)).toMatch(/sh:datatype xsd:dateTime\s/);
    expect(convert(types)).not.toContain("sh:or");
  });

  it.each([
    ["unrelated", "sh:or ( [ sh:datatype xsd:string ] [ sh:datatype xsd:date ] )", /unrelated/],
    ["class", "sh:or ( [ sh:class x:B ] [ sh:class x:C ] )", /not plain datatypes/],
    ["unknown rule", "sh:not [ sh:datatype xsd:string ]", /can't take/],
    ["literal node kind", "sh:nodeKind sh:Literal", /not a link/],
    ["empty", "sh:in ()", /empty sh:in/],
  ])("refuses %s alternatives instead of dropping them", (_, rules, message) => {
    expect(() => convert(rules)).toThrow(message);
  });

  it("asks for an IRI, on the web when the app says so", () => {
    const fields = { [`${X}A`]: { [`${X}p`]: { name: "p", links: "http" as const } } };
    expect(convert("sh:nodeKind sh:BlankNodeOrIRI")).toContain("sh:nodeKind sh:IRI");
    expect(convert("sh:nodeKind sh:IRI", fields)).toContain('sh:pattern "^https?://"');
    expect(() => convert("sh:datatype xsd:string", fields)).toThrow(/bound as a link/);
  });

  it.each([
    ["^([\\s\\S]*\\S[\\s\\S]*)$", "\\S"],
    // Not the same when unwrapped: the | would split the whole pattern.
    ["^([\\s\\S]*a|b[\\s\\S]*)$", "^([\\s\\S]*a|b[\\s\\S]*)$"],
    ["^([A-Z]+)$", "^([A-Z]+)$"],
  ])("reads the pattern %s as %s", (from, to) => {
    expect(convert(`sh:pattern ${JSON.stringify(from)}`)).toContain(
      `sh:pattern ${JSON.stringify(to)}`,
    );
  });

  it("refuses a field name for a property the release doesn't have", () => {
    expect(() => convert("sh:maxCount 1", { [`${X}A`]: { [`${X}gone`]: "gone" } })).toThrow(
      /doesn't have.*gone/,
    );
  });
});

describe("release", () => {
  let dir = "";
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "concord-models-"));
    mkdirSync(join(dir, "codegen"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const release =
    (version: string, rules = "sh:maxCount 1", iri = "https://example.org/x") =>
    async (ending: string) =>
      ending === ".ttl"
        ? `${PREFIXES} <${iri}> a owl:Ontology ; owl:versionInfo "${version}" .`
        : shape(rules);
  const file = (name: string) => join(dir, "codegen", name);

  it("pins a release, and notices an edited copy or shapes file", async () => {
    await pull(dir, release("1.0.0"));
    expect(() => check(dir)).not.toThrow();
    writeFileSync(file("shapes.ttl"), "");
    expect(() => check(dir)).toThrow(/out of date/);
    sync(dir);
    writeFileSync(file("concord/ontology.shacl.ttl"), shape("sh:maxCount 2"));
    expect(() => check(dir)).toThrow(/not the file of https:\/\/example.org\/x 1.0.0/);
  });

  it("moves to a new version, keeping the field names", async () => {
    writeFileSync(
      file("concord.json"),
      JSON.stringify({ fields: { [`${X}A`]: { [`${X}p`]: "title" } } }),
    );
    await pull(dir, release("1.0.0"));
    await pull(dir, release("1.1.0", "sh:maxCount 3"));
    expect(readFileSync(file("shapes.ttl"), "utf8")).toMatch(/sh:name "title";[^\]]*sh:maxCount 3/);
    check(dir);
  });

  it("refuses other files under a pinned version, another ontology, or a release that doesn't fit", async () => {
    await pull(dir, release("1.0.0"));
    const before = readFileSync(file("concord.json"), "utf8");
    await expect(pull(dir, release("1.0.0", "sh:maxCount 9"))).rejects.toThrow(/already pinned/);
    await expect(pull(dir, release("2.0.0", undefined, "https://example.org/y"))).rejects.toThrow(
      /This package uses/,
    );
    await expect(pull(dir, release("2.0.0", "sh:not [ ]"))).rejects.toThrow(/can't take/);
    expect(readFileSync(file("concord.json"), "utf8")).toBe(before);
    check(dir);
  });
});
