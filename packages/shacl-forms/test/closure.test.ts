// AUTHORED-BY Claude Opus 5.5
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DataFactory, Parser, Store } from "n3";
import { describe, expect, it } from "vitest";
import { compileForm, compileShape, FormAdmissionError } from "../src/index.js";
import { graph, SHAPE } from "./helpers.js";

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
