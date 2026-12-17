// AUTHORED-BY Claude Opus 5.5
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DataFactory, Parser, Store } from "n3";
import { describe, expect, it } from "vitest";
import { build, compileForm, compileShape, FormAdmissionError } from "../src/index.js";
import { EX, graph, SHAPE, SUBJECT } from "./helpers.js";

const { namedNode, quad } = DataFactory;
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";

const FORM = `ex:Form a sh:NodeShape; sh:targetClass ex:R; rdfs:label "Form"@en;
  sh:property [ sh:path ex:name; sh:datatype xsd:string; sh:minCount 1; sh:group ex:G ],
    [ sh:path ex:kind; sh:in (ex:A ex:B); sh:maxCount 1 ],
    [ sh:path ex:child; sh:node ex:Child; sh:maxCount 1 ].
  ex:G a sh:PropertyGroup; rdfs:label "Group"; sh:order 1.
  ex:A rdfs:label "Option A". ex:B rdfs:label "Option B".
  ex:Child a sh:NodeShape; sh:property [ sh:path ex:zip; sh:datatype xsd:string ].`;
const UNSUPPORTED = `ex:Other a sh:NodeShape; sh:targetClass ex:Unrelated;
  sh:property [ sh:path ex:code; sh:pattern "^[A-Z]+$"; sh:or ( [ sh:datatype xsd:string ] ) ].`;
const construct = (run: () => unknown): string | undefined => {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(FormAdmissionError);
    return (error as FormAdmissionError).construct;
  }
  return undefined;
};

describe("compileShape: one shape of a larger graph (pr549 F12)", () => {
  it("compiles the shape's own description exactly as compileForm does", () => {
    expect(compileShape(graph(FORM), SHAPE)).toEqual(compileForm(graph(FORM), SHAPE));
  });
  it.each(["ex:head", "_:head"])("follows named list cells after %s", (head) => {
    const ttl =
      FORM.replace("(ex:A ex:B)", head) +
      `
      ${head} rdf:first ex:A; rdf:rest ex:tail.
      ex:tail rdf:first ex:B; rdf:rest rdf:nil.`;
    const model = compileShape(graph(`${ttl} ${UNSUPPORTED}`), SHAPE);
    expect(model).toEqual(compileForm(graph(ttl), SHAPE));
    expect(model.fields.find((f) => f.key === "kind")?.options?.map((o) => o.label)).toEqual([
      "Option A",
      "Option B",
    ]);
  });
  it.each([
    "sh:class ex:P",
    "sh:node ex:Child",
  ])("ignores targets on disabled fields with %s", (kind) => {
    const ttl = `ex:Form a sh:NodeShape; sh:property [sh:path ex:x; sh:maxCount 0; ${kind}].
      ex:Child a sh:NodeShape; sh:targetClass ex:P.
      ex:Extra a sh:NodeShape; sh:targetClass ex:P.`;
    const targets =
      "ex:Other a sh:NodeShape; sh:targetSubjectsOf rdf:type; sh:targetObjectsOf ex:x.";
    const model = compileShape(graph(`${ttl} ${targets}`), SHAPE);
    expect(model).toEqual(compileForm(graph(ttl), SHAPE));
  });
  it("distinguishes linked external resources from nested nodes when considering class targets", () => {
    const ttl = `ex:Form a sh:NodeShape; sh:property [sh:path ex:creator; sh:class ex:P].
      ex:External a sh:NodeShape; sh:targetClass ex:P; sh:property [sh:path ex:name; sh:datatype xsd:string; sh:minCount 1].`;
    expect(compileShape(graph(ttl), SHAPE)).toEqual(compileForm(graph(ttl), SHAPE));
    const child = `${ttl.replace("sh:class ex:P", "sh:class ex:P; sh:node ex:Child")} ex:Child a sh:NodeShape.`;
    expect(construct(() => compileShape(graph(child), SHAPE))).toBe("competing class target");
  });
  it("types a plain IRI link without checking shapes that target its class (sdk-followups B-3)", () => {
    const ttl = `ex:Form a sh:NodeShape; sh:property [sh:path ex:knows; sh:nodeKind sh:IRI; sh:class ex:P; sh:maxCount 1].
      ex:Other a sh:NodeShape; sh:targetClass ex:P; sh:property [sh:path ex:name; sh:minCount 1].`;
    const model = compileForm(graph(ttl), SHAPE);
    const out = build(model, SUBJECT, { knows: `${EX}bob` });
    expect(out.has(quad(namedNode(`${EX}bob`), namedNode(RDF_TYPE), namedNode(`${EX}P`)))).toBe(
      true,
    );
    // The rejection names the nodes it does check: the form's own root and nested nodes.
    const nested = `${ttl.replace("sh:maxCount 1", "sh:maxCount 1; sh:node ex:Child")} ex:Child a sh:NodeShape.`;
    expect(() => compileForm(graph(nested), SHAPE)).toThrow(/own root or nested node/);
  });
  it("only treats rdf:type as a written path for forms that write types", () => {
    const target = "ex:Outside a sh:NodeShape; sh:targetSubjectsOf rdf:type.";
    const untyped = FORM.replace("sh:targetClass ex:R;", "");
    expect(compileShape(graph(untyped + target), SHAPE)).toEqual(
      compileForm(graph(untyped), SHAPE),
    );
    const linked = untyped.replace("sh:node ex:Child;", "sh:node ex:Child; sh:class ex:R;");
    expect(construct(() => compileShape(graph(linked + target), SHAPE))).toBe(
      "competing class target",
    );
  });
  it("ignores unsupported shapes the form does not use", () => {
    expect(construct(() => compileForm(graph(FORM + UNSUPPORTED), SHAPE))).toMatch(/pattern|or/);
    expect(compileShape(graph(FORM + UNSUPPORTED), SHAPE)).toEqual(compileForm(graph(FORM), SHAPE));
  });
  it("still rejects unsupported constructs the form uses", () => {
    const ttl = FORM.replace("sh:minCount 1;", 'sh:minCount 1; sh:pattern "^[A-Z]+$";');
    expect(construct(() => compileShape(graph(ttl), SHAPE))).toMatch(/pattern/);
    const nested = `${FORM} ex:Child sh:property [ sh:path ex:x; sh:or ( [ sh:datatype xsd:string ] ) ].`;
    expect(construct(() => compileShape(graph(nested), SHAPE))).toMatch(/or/);
  });
  it("keeps the class hierarchy for the implicit class-target check", () => {
    const meta = `${FORM} ex:Form a ex:Meta. ex:Meta rdfs:subClassOf ex:Meta2. ex:Meta2 rdfs:subClassOf rdfs:Class.`;
    expect(construct(() => compileShape(graph(meta), SHAPE))).toBe("implicit class target");
  });
  it.each([
    ["sh:targetClass ex:R", true],
    ["sh:targetSubjectsOf ex:name", true],
    ["sh:targetObjectsOf ex:zip", true],
    ["sh:targetSubjectsOf rdf:type", true],
    ["sh:targetObjectsOf rdf:type", true],
    ["sh:targetNode ex:anything", true],
    // SHACL-AF custom/SPARQL targets and sh:targetWhere can select what the form writes.
    ['sh:target [ a sh:SPARQLTarget; sh:select "SELECT ?this WHERE { ?this ?p ?o }" ]', true],
    ["sh:target ex:CustomTarget", true],
    ["sh:targetWhere [ sh:path ex:name ]", true],
    ["sh:targetClass ex:Elsewhere", false],
    ["sh:targetSubjectsOf ex:elsewhere", false],
  ])("treats an outside shape with %s as competing: %s", (target, competing) => {
    const ttl = `${FORM} ex:Extra a sh:NodeShape; ${target}; sh:property [ sh:path ex:consent; sh:minCount 1 ].`;
    const result = construct(() => compileShape(graph(ttl), SHAPE));
    expect(result).toBe(competing ? "competing class target" : undefined);
  });
  it("rejects a written class that is itself an outside shape", () => {
    const ttl = `${FORM} ex:R a sh:NodeShape; sh:property [ sh:path ex:consent; sh:minCount 1 ].`;
    expect(construct(() => compileShape(graph(ttl), SHAPE))).toBe("competing class target");
  });
  it("rejects a sliced quad in a named graph and an unsafe shape IRI", () => {
    const store = graph(FORM);
    store.addQuad(
      DataFactory.namedNode(SHAPE),
      DataFactory.namedNode("http://www.w3.org/ns/shacl#description"),
      DataFactory.literal("elsewhere"),
      DataFactory.namedNode("https://example.org/g"),
    );
    expect(construct(() => compileShape(store, SHAPE))).toBe("named graph");
    expect(construct(() => compileShape(graph(FORM), "not an iri"))).toBe("shape");
  });
  it("bounds the slice by the shapes quad limit", () => {
    const store = graph(FORM);
    for (let i = 0; i < 10001; i++)
      store.addQuad(
        DataFactory.namedNode(SHAPE),
        DataFactory.namedNode("http://www.w3.org/2000/01/rdf-schema#comment"),
        DataFactory.literal(`c${i}`),
      );
    expect(construct(() => compileShape(store, SHAPE))).toBe("graph limit");
  });
  it("compiles most federation sector shapes that whole-graph admission rejects", () => {
    const root = fileURLToPath(new URL("../../solid-federation-vocab/sectors/", import.meta.url));
    let whole = 0;
    let sliced = 0;
    for (const sector of readdirSync(root))
      for (const file of readdirSync(`${root}${sector}`).filter((f) => f.endsWith(".shacl.ttl"))) {
        const store = new Store(
          new Parser().parse(readFileSync(`${root}${sector}/${file}`, "utf8")),
        );
        for (const shape of store.getSubjects(
          "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
          "http://www.w3.org/ns/shacl#NodeShape",
          null,
        )) {
          if (shape.termType !== "NamedNode") continue;
          if (construct(() => compileForm(store, shape.value)) === undefined) whole++;
          if (construct(() => compileShape(store, shape.value)) === undefined) sliced++;
        }
      }
    expect(sliced).toBeGreaterThan(whole * 5);
  });
});
