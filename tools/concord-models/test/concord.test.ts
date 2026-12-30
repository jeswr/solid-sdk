// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DataFactory, Parser, Store } from "n3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { check, pull, sync } from "../src/release.ts";
import { type Bindings, type FieldBinding, toCodegenShapes } from "../src/shapes.ts";

const PREFIXES = `@prefix sh: <http://www.w3.org/ns/shacl#> . @prefix x: <https://example.org/x#> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> . @prefix owl: <http://www.w3.org/2002/07/owl#> .`;
const shape = (rules: string) =>
  `${PREFIXES} x:S a sh:NodeShape ; sh:targetClass x:A ; sh:property [ sh:path x:p ; sh:codeIdentifier "p" ; ${rules} ] .`;
const X = "https://example.org/x#";
const RDFS = "http://www.w3.org/2000/01/rdf-schema#";
const nodeShapes = (turtle: string) => {
  const store = new Store(new Parser().parse(turtle));
  const target = DataFactory.namedNode("http://www.w3.org/ns/shacl#targetClass");
  return {
    subjects: store.getSubjects(target, null, null).length,
    targets: store
      .getObjects(null, target, null)
      .map((t) => t.value)
      .sort(),
  };
};
const convert = (rules: string, bindings: Bindings = {}) =>
  toCodegenShapes(shape(rules), bindings, "");

describe("shapes", () => {
  it("makes a shape without rules for a declared class with an empty entry", () => {
    const rules = shape("sh:datatype xsd:string ; sh:maxCount 1");
    const made = (fields: Bindings, older = {}) =>
      toCodegenShapes(rules, fields, "", older, new Set([`${X}A`, `${X}B`, `${X}Unused`]));
    const { subjects, targets } = nodeShapes(made({ [`${X}B`]: {} }));
    expect(targets).toEqual([`${X}A`, `${X}B`]);
    expect(subjects).toBe(2);
    expect(made({ [`${X}B`]: {} }).match(/sh:property/g)).toHaveLength(1);
    // The same text every time, as `check` compares it.
    expect(made({ [`${X}B`]: {} })).toBe(made({ [`${X}B`]: {} }));
    // One that has a shape already keeps it, and one that nobody asks for gets none.
    expect(made({ [`${X}A`]: {} })).toBe(made({}));
    expect(nodeShapes(made({}, { [`${X}A`]: [`${X}Old`] })).subjects).toBe(1);
    expect(nodeShapes(made({ [`${X}B`]: {} }, { [`${X}B`]: [`${X}Old`] })).targets).toEqual([
      `${X}A`,
      `${X}B`,
      `${X}Old`,
    ]);
    expect(() => made({ [`${X}C`]: {} })).toThrow(/entry for .*#C, which .* doesn't declare/);
    // It is a shape like any other, so a nested record can be checked against it.
    const linked = toCodegenShapes(
      shape("sh:class x:B"),
      { [`${X}A`]: { [`${X}p`]: { name: "p", nested: "typed" } }, [`${X}B`]: {} },
      "",
      {},
      new Set([`${X}B`]),
    );
    expect(linked).toContain(`sh:node <${X}BShape>`);
    expect(linked).toContain(`<${X}BShape> a sh:NodeShape`);
    const taken = shape("sh:maxCount 1 ; sh:datatype xsd:string").replaceAll("x:S", "x:BShape");
    expect(() => toCodegenShapes(taken, { [`${X}B`]: {} }, "", {}, new Set([`${X}B`]))).toThrow(
      /already has a shape named/,
    );
    // Fields need the release to say something about them.
    expect(() => made({ [`${X}B`]: { [`${X}p`]: "p" } })).toThrow(/doesn't have/);
  });

  it("checks a nested record against the shape of the narrower class it is", () => {
    const made = (field: object) =>
      toCodegenShapes(
        shape("sh:class x:Thing"),
        { [`${X}A`]: { [`${X}p`]: { name: "p", ...field } as FieldBinding }, [`${X}B`]: {} },
        "",
        {},
        new Set([`${X}B`]),
      );
    const linked = made({ nested: "typed", kind: `${X}B` });
    expect(linked).toContain(`sh:class <${X}Thing>`);
    expect(linked).toContain(`sh:node <${X}BShape>`);
    expect(() => made({ nested: "typed" })).toThrow(/has no shape/);
    expect(() => made({ nested: "typed", kind: `${X}Other` })).toThrow(/has no shape/);
    expect(() => made({ kind: `${X}B` })).toThrow(/should be a name/);
    expect(() => made({ nested: true, kind: "B" })).toThrow(/should be a name/);
  });

  it("reads a value every record has as a list of one", () => {
    const code = convert("sh:hasValue x:v ; sh:maxCount 1");
    expect(code).toMatch(/sh:in \(<https:\/\/example.org\/x#v>\)/);
    expect(code).toContain("sh:nodeKind sh:IRI");
    expect(code).toContain("sh:minCount 1");
    expect(code).not.toContain("sh:hasValue");
    const text = convert('sh:hasValue "v" ; sh:maxCount 1');
    expect(text).toMatch(/sh:in \("v"\)/);
    expect(text).toContain("sh:datatype xsd:string");
    expect(() => convert("sh:hasValue x:v")).toThrow(/may have others/);
    expect(() => convert("sh:hasValue x:v ; sh:maxCount 1 ; sh:in ( x:v x:w )")).toThrow(/a list/);
    expect(() => convert("sh:hasValue x:v, x:w ; sh:maxCount 1")).toThrow(/more than one/);
    expect(() => convert("sh:hasValue [] ; sh:maxCount 1")).toThrow(/neither/);
  });

  it("names a field as the app does, or as Concord does", () => {
    expect(convert("sh:datatype xsd:string ; sh:maxCount 1")).toContain('sh:name "p"');
    expect(
      convert("sh:datatype xsd:string ; sh:maxCount 1", { [`${X}A`]: { [`${X}p`]: "title" } }),
    ).toContain('sh:name "title"');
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
    ["repeated", "sh:datatype xsd:string ; sh:or ( [ sh:datatype xsd:date ] )", /a datatype twice/],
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
    ["^([\\s\\S]*a|b[\\s\\S]*)$", "^([\\s\\S]*a|b[\\s\\S]*)$"],
    ["^([A-Z]+)$", "^([A-Z]+)$"],
  ])("reads the pattern %s as %s", (from, to) => {
    expect(convert(`sh:datatype xsd:string ; sh:pattern ${JSON.stringify(from)}`)).toContain(
      `sh:pattern ${JSON.stringify(to)}`,
    );
  });

  it("reads a bounded whole number as an integer", () => {
    const pattern = String.raw`sh:pattern "^[+-]?([0-9]+(\\.0*)?|\\.0+)$" ; sh:minInclusive 0`;
    const numbers = "sh:or ( [ sh:datatype xsd:decimal ] [ sh:datatype xsd:integer ] )";
    const made = convert(`${numbers} ; ${pattern}`);
    expect(made).toMatch(/sh:datatype xsd:integer;/);
    expect(made).toContain("sh:minInclusive 0");
    expect(made).not.toContain("sh:pattern");
    expect(convert(numbers)).toMatch(/sh:datatype xsd:decimal/);
    expect(() => convert(pattern)).toThrow(/no datatypes/);
    expect(() => convert(`sh:or ( [ sh:datatype xsd:string ] ) ; ${pattern}`)).toThrow(/on string/);
  });

  it("reads older addresses of a property and a class", () => {
    const older = { [`${X}A`]: ["https://example.org/old#A"] };
    const fields = { [`${X}A`]: { [`${X}p`]: { name: "p", also: ["https://example.org/old#p"] } } };
    const made = toCodegenShapes(
      shape("sh:datatype xsd:string ; sh:maxCount 1"),
      fields,
      "",
      older,
    );
    expect(made).toMatch(
      /sh:alternativePath \(<https:\/\/example.org\/x#p> <https:\/\/example.org\/old#p>\)/,
    );
    expect(made).toMatch(
      /sh:targetClass <https:\/\/example.org\/x#A>, <https:\/\/example.org\/old#A>/,
    );
    expect(() =>
      toCodegenShapes(shape("sh:datatype xsd:string ; sh:maxCount 1"), {}, "", { [`${X}B`]: [X] }),
    ).toThrow(/doesn't have/);
  });

  it("reads a link to a class as an IRI, and refuses a property that could hold anything", () => {
    expect(convert("sh:class x:B")).toContain("sh:nodeKind sh:IRI");
    expect(convert("sh:class x:B ; sh:nodeKind sh:IRI").match(/nodeKind/g)).toHaveLength(1);
    expect(() => convert("sh:maxCount 1")).toThrow(/neither what datatype/);
  });

  it("doesn't check the class of something kept in its own file, when told so", () => {
    const fields = { [`${X}A`]: { [`${X}p`]: { name: "p", separate: true as const } } };
    expect(convert("sh:class x:B")).toContain("sh:class <https://example.org/x#B>");
    expect(convert("sh:class x:B", fields)).toContain("sh:nodeKind sh:IRI");
    expect(convert("sh:class x:B", fields)).not.toContain("sh:class");
    expect(() => convert("sh:datatype xsd:string ; sh:maxCount 1", fields)).toThrow(/has no class/);
  });

  it("checks something kept in the same file against its own shape, when told so", () => {
    const bound = (nested: true | "typed") => ({ [`${X}A`]: { [`${X}p`]: { name: "p", nested } } });
    const fields = bound(true);
    const inner = "x:T a sh:NodeShape ; sh:targetClass x:B .";
    const made = toCodegenShapes(`${shape("sh:class x:B")} ${inner}`, fields, "");
    expect(made).toContain("sh:node <https://example.org/x#T>");
    expect(made).not.toContain("sh:class");
    expect(toCodegenShapes(`${shape("sh:class x:B")} ${inner}`, bound("typed"), "")).toContain(
      "sh:class <https://example.org/x#B>",
    );
    expect(made).toContain("sh:nodeKind sh:IRI");
    expect(() => convert("sh:class x:B", fields)).toThrow(/class has no shape/);
    expect(() => convert("sh:datatype xsd:string ; sh:maxCount 1", fields)).toThrow(
      /class has no shape/,
    );
  });

  it("makes the rules on a property advice, when told so", () => {
    const fields = { [`${X}A`]: { [`${X}p`]: { name: "p", severity: "info" as const } } };
    expect(convert("sh:datatype xsd:string ; sh:minCount 1")).not.toContain("sh:severity");
    expect(convert("sh:datatype xsd:string ; sh:minCount 1", fields)).toContain(
      "sh:severity sh:Info",
    );
    expect(() => convert("sh:datatype xsd:string ; sh:severity sh:Warning", fields)).toThrow(
      /already has a severity/,
    );
  });

  it("reads a list of codes as links, and a list of words as text", () => {
    expect(convert("sh:in ( x:a x:b )")).toContain("sh:nodeKind sh:IRI");
    expect(convert("sh:in ( x:a ) ; sh:nodeKind sh:IRI").match(/nodeKind/g)).toHaveLength(1);
    expect(convert('sh:in ( "a" )')).not.toContain("sh:nodeKind");
  });

  it("reads older addresses of the codes in a list", () => {
    const alsoValues = ["https://example.org/old#a"];
    const fields = { [`${X}A`]: { [`${X}p`]: { name: "p", alsoValues } } };
    expect(convert("sh:in ( x:a )", fields)).toMatch(/sh:in \(<\S+x#a> <\S+old#a>\)/);
    expect(() => convert("sh:in ( <https://example.org/old#a> )", fields)).toThrow(
      /same code twice/,
    );
    expect(() => convert('sh:in ( "a" )', fields)).toThrow(/not of codes/);
    expect(() => convert("sh:datatype xsd:string ; sh:maxCount 1", fields)).toThrow(/no list/);
  });

  it("refuses shapes that Concord says are incomplete", () => {
    const text = `# Note: x:p values must be in x:Short. The shapes don't check that.\n${shape("sh:datatype xsd:string ; sh:maxCount 1")}`;
    expect(() => toCodegenShapes(text, {}, "")).toThrow(/incomplete.*x:Short/);
  });

  it.each([
    { name: "p", link: "http" },
    { name: "p", links: "https" },
    { links: "http" },
    { name: "p", separate: false },
    { name: "p", nested: false },
    { name: "p", nested: true, separate: true },
    { name: "p", severity: "Info" },
    { name: "p", severity: "toString" },
    { name: "p", also: [] },
    { name: "p", also: "https://example.org/old#p" },
    { name: "p", also: ["sdo:name"] },
  ])("refuses the misspelt binding %j", (bound) => {
    const fields = { [`${X}A`]: { [`${X}p`]: bound } } as unknown as Bindings;
    expect(() => convert("sh:nodeKind sh:IRI", fields)).toThrow(/The binding of/);
  });

  it.each([
    ["x:T sh:targetClass x:A ; sh:property [ sh:path x:p ; sh:maxCount 1 ] .", /not part of/],
    ["x:T a sh:PropertyShape ; sh:targetClass x:A ; sh:path x:p ; sh:maxCount 1 .", /not part of/],
    ["x:S a owl:Class .", /can't take/],
  ])("refuses rules outside a plain node shape: %s", (extra, message) => {
    expect(() =>
      toCodegenShapes(`${shape("sh:datatype xsd:string ; sh:maxCount 1")} ${extra}`, {}, ""),
    ).toThrow(message);
  });

  it("refuses a field name for a property the release doesn't have", () => {
    expect(() =>
      convert("sh:datatype xsd:string ; sh:maxCount 1", { [`${X}A`]: { [`${X}gone`]: "gone" } }),
    ).toThrow(/doesn't have.*gone/);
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
    (
      version: string,
      rules = "sh:datatype xsd:string ; sh:maxCount 1",
      iri = "https://example.org/x",
    ) =>
    async (ending: string) =>
      ending === ".ttl"
        ? `${PREFIXES} <${iri}> a owl:Ontology ; owl:versionInfo "${version}" ; owl:versionIRI <${iri}/${version}> .`
        : `${shape(rules)} <${iri}/shapes> <http://purl.org/dc/terms/source> <${iri}/${version}> .`;
  const file = (name: string) => join(dir, "codegen", name);

  it("rejects a mixed release even when both hashes have been replaced", async () => {
    await pull(dir, release("1.0.0"));
    const shapes = await release("2.0.0")(".shacl.ttl");
    const config = JSON.parse(readFileSync(file("concord.json"), "utf8"));
    config.release.sha256["ontology.shacl.ttl"] = createHash("sha256").update(shapes).digest("hex");
    writeFileSync(file("concord.json"), JSON.stringify(config));
    writeFileSync(file("concord/ontology.shacl.ttl"), shapes);
    expect(() => check(dir)).toThrow(/derived from .*2.0.0, not from .*1.0.0/);
  });

  describe("the SDK model", () => {
    const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
    const run = (...args: string[]) =>
      spawnSync(process.execPath, [cli, "federation-codegen", "--out", "src/generated", ...args], {
        cwd: dir,
        encoding: "utf8",
      });
    const model = () => join(dir, "src/generated/model.js");
    beforeEach(async () => {
      await pull(dir, release("1.0.0"));
      writeFileSync(join(dir, "codegen.config.json"), "{}");
      // Each consumer supplies its own generator. Record what it was given, without a tool dependency.
      const bin = join(dir, "node_modules/@jeswr/federation-codegen/dist");
      mkdirSync(bin, { recursive: true });
      writeFileSync(
        join(bin, "cli.js"),
        `
        const fs = require("node:fs");
        const args = process.argv.slice(2);
        const arg = name => args[args.indexOf(name) + 1];
        const read = name => fs.readFileSync(arg(name), "utf8");
        if (args[0] !== "gen") process.exit(1);
        const out = arg("--out");
        fs.mkdirSync(out, { recursive: true });
        fs.writeFileSync(out + "/model.js", read("--ontology") + read("--shapes") + read("--config"));
        fs.writeFileSync(args.includes("--lock") ? arg("--lock") : out + "/codegen.lock.json",
          args.includes("--update-lock") ? "updated" : "locked");
      `,
      );
    });

    it("uses the package's generator, respects a second output and passes on a lock update", () => {
      expect(run("--out", "other", "--lock", "custom.lock", "--update-lock").status).toBe(0);
      expect(existsSync(model())).toBe(false);
      expect(readFileSync(join(dir, "custom.lock"), "utf8")).toBe("updated");
      expect(readFileSync(join(dir, "other/model.js"), "utf8")).toBe(
        [
          readFileSync(file("concord/ontology.ttl"), "utf8"),
          readFileSync(file("shapes.ttl"), "utf8"),
          "{}",
        ].join(""),
      );
      writeFileSync(file("shapes.ttl"), "");
      expect(run().stderr).toMatch(/shapes.ttl is out of date/);
      expect(existsSync(model())).toBe(false);
    });

    it("checks the whole output without rewriting an edited file, extra file or lock", () => {
      rmSync(join(dir, "codegen.config.json"));
      writeFileSync(file("codegen.config.json"), "{}");
      expect(run().status).toBe(0);
      expect(run("--check").status).toBe(0);
      expect(run("--check", "--update-lock").status).toBe(1);
      expect(run("--check", "--lock", "other.lock").status).toBe(1);
      expect(existsSync(join(dir, "other.lock"))).toBe(false);
      const extra = join(dir, "src/generated/extra");
      writeFileSync(extra, "");
      expect(run("--check").stderr).toMatch(/extra/);
      rmSync(extra);
      writeFileSync(model(), "edited");
      expect(run("--check").stderr).toMatch(/model.js/);
      expect(readFileSync(model(), "utf8")).toBe("edited");
      rmSync(model());
      expect(run("--check").stderr).toMatch(/model.js/);
      expect(existsSync(model())).toBe(false);
    });

    it("distinguishes a different release from a changed file under the same version", async () => {
      const upstream = async (version: string) => {
        for (const suffix of [".ttl", ".shacl.ttl"])
          writeFileSync(join(dir, `latest${suffix}`), await release(version)(suffix));
      };
      await upstream("1.0.0");
      expect(run("--release", "latest").status).toBe(0);
      const original = readFileSync(model());
      writeFileSync(join(dir, "latest.shacl.ttl"), "changed");
      expect(run("--release", "latest", "--check").stderr).toMatch(/ontology.shacl.ttl/);
      await upstream("1.1.0");
      expect(run("--release", "latest").stderr).toMatch(/pins .*1.0.0.*1.1.0/);
      expect(readFileSync(model())).toEqual(original);
      expect(readFileSync(file("concord/ontology.ttl"), "utf8")).toBe(
        await release("1.0.0")(".ttl"),
      );
    });
  });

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
    await pull(dir, release("1.1.0", "sh:datatype xsd:string ; sh:maxCount 3"));
    expect(readFileSync(file("shapes.ttl"), "utf8")).toMatch(/sh:name "title";[^\]]*sh:maxCount 3/);
    check(dir);
  });

  it("keeps older types through a pull, and refuses a misspelt entry", async () => {
    const old = "https://example.org/old#A";
    const config = (value: object) => writeFileSync(file("concord.json"), JSON.stringify(value));
    config({ olderTypes: { [`${X}A`]: [old] }, fields: {} });
    await pull(dir, release("1.0.0"));
    await pull(dir, release("1.1.0", "sh:datatype xsd:string ; sh:maxCount 3"));
    expect(JSON.parse(readFileSync(file("concord.json"), "utf8")).olderTypes).toEqual({
      [`${X}A`]: [old],
    });
    expect(readFileSync(file("shapes.ttl"), "utf8")).toContain(`<${old}>`);
    check(dir);

    config({ ...JSON.parse(readFileSync(file("concord.json"), "utf8")), olderType: {} });
    expect(() => check(dir)).toThrow(/unknown entry: olderType/);
    config({ olderTypes: { [`${X}A`]: [] } });
    await expect(pull(dir, release("1.2.0"))).rejects.toThrow(/should be addresses/);
  });

  it("makes a shape for a class only the ontology declares", async () => {
    const config = (fields: Bindings) =>
      writeFileSync(file("concord.json"), JSON.stringify({ fields }));
    const source = async (ending: string) =>
      (await release("1.0.0")(ending)) + (ending === ".ttl" ? " x:B a owl:Class ." : "");
    config({ [`${X}C`]: {} });
    await expect(pull(dir, source)).rejects.toThrow(/doesn't declare/);
    config({ [`${X}B`]: {} });
    await pull(dir, source);
    check(dir);
    expect(nodeShapes(readFileSync(file("shapes.ttl"), "utf8")).targets).toContain(`${X}B`);
  });

  it("keeps a profile's rule classes from the generator, and their advice in the shapes", async () => {
    const holder = (name: string, extra = "") =>
      `x:A-${name} a owl:Class ; <${RDFS}subClassOf> x:A , [ a owl:Restriction ; owl:onProperty x:p ; owl:allValuesFrom [ owl:unionOf ( x:A x:B ) ] ] ; sh:targetClass x:A ${extra} .`;
    const rules = "sh:datatype xsd:string ; sh:maxCount 1 ; sh:severity sh:Warning";
    // x:C has a sh:targetClass too, but it has a shape, so it is a class like any other.
    const profile = async (ending: string) =>
      (await release("1.0.0", rules)(ending)) +
      (ending === ".ttl"
        ? ` x:A a owl:Class . x:C a owl:Class ; sh:targetClass x:A ; <${RDFS}subClassOf> [ a owl:Restriction ; owl:onProperty x:p ; owl:maxCardinality 2 ] . [] a owl:AllDisjointClasses ; owl:members ( x:A x:C ) . ${holder("rules")} ${holder("should", "; sh:severity sh:Warning")}`
        : " x:CShape a sh:NodeShape ; sh:targetClass x:C .");
    await pull(dir, profile);
    const text = readFileSync(file("ontology.ttl"), "utf8");
    const made = new Store(new Parser().parse(text));
    const subjects = made.getSubjects(null, null, null).filter((s) => s.termType === "NamedNode");
    expect(subjects.map((s) => s.value).sort()).toEqual([X.slice(0, -1), `${X}A`, `${X}C`]);
    // The rules went with their classes, and x:C kept its own.
    expect(made.countQuads(null, `${RDFS}subClassOf`, null, null)).toBe(1);
    expect(made.countQuads(null, "http://www.w3.org/2002/07/owl#maxCardinality", null, null)).toBe(
      1,
    );
    expect(text).not.toContain("allValuesFrom");
    expect(text).toMatch(/a owl:AllDisjointClasses;\s+owl:members \(\S+#A> \S+#C>\)/);
    expect(readFileSync(file("shapes.ttl"), "utf8")).toContain("sh:severity sh:Warning");
    expect(readFileSync(file("concord/ontology.ttl"), "utf8")).toContain("x:A-rules");
    check(dir);

    writeFileSync(file("ontology.ttl"), text.replace("x#C", "x#D"));
    expect(() => check(dir)).toThrow(/ontology.ttl is out of date/);
    rmSync(file("ontology.ttl"));
    expect(() => check(dir)).toThrow(/ontology.ttl is out of date/);
    sync(dir);
    check(dir);

    // Nor is a class of the ontology's own taken for a rule class, though it has a sh:targetClass and no shape.
    const own = async (name: string, more: string) => {
      writeFileSync(file("concord.json"), JSON.stringify({ fields: {} }));
      await pull(
        dir,
        async (ending) =>
          (await release("1.0.0", rules)(ending)) +
          (ending === ".ttl"
            ? ` x:A a owl:Class . ${holder("rules")} ${holder(name)} x:q a owl:ObjectProperty ${more} .`
            : ""),
      );
      return readFileSync(file("ontology.ttl"), "utf8");
    };
    expect(await own("kind", "")).toContain("#A-kind>");
    expect(await own("may", `; <${RDFS}range> x:A-may`)).toMatch(/#A-may> a owl:Class/);
    expect(await own("may", "")).not.toContain("A-may");

    // A rule class is no record, so it can't be given a shape. Without any, the release's own file will do.
    writeFileSync(file("concord.json"), JSON.stringify({ fields: { [`${X}A-rules`]: {} } }));
    await expect(pull(dir, profile)).rejects.toThrow(/doesn't declare/);
    writeFileSync(file("concord.json"), JSON.stringify({ fields: {} }));
    await pull(dir, release("1.1.0"));
    expect(existsSync(file("ontology.ttl"))).toBe(false);
    check(dir);
    writeFileSync(file("ontology.ttl"), text);
    expect(() => check(dir)).toThrow(/ontology.ttl is out of date/);
  });

  it("refuses other files under a pinned version, another ontology, or a release that doesn't fit", async () => {
    await pull(dir, release("1.0.0"));
    const before = readFileSync(file("concord.json"), "utf8");
    await expect(pull(dir, release("1.0.0", "sh:maxCount 9"))).rejects.toThrow(/already pinned/);
    await expect(pull(dir, release("2.0.0", undefined, "https://example.org/y"))).rejects.toThrow(
      /This package uses/,
    );
    await expect(pull(dir, release("2.0.0", "sh:not [ ]"))).rejects.toThrow(/can't take/);
    // Easy to do when taking local files by path.
    const mixed = (ending: string) => release(ending === ".ttl" ? "2.0.0" : "1.0.0")(ending);
    await expect(pull(dir, mixed)).rejects.toThrow(/derived from .*1.0.0, not from .*2.0.0/);
    expect(readFileSync(file("concord.json"), "utf8")).toBe(before);
    check(dir);
  });
});
